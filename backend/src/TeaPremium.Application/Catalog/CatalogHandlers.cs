using System.Reflection;
using System.Text.Json;
using System.Text.RegularExpressions;
using TeaPremium.Application.Outbox;
using TeaPremium.Application.Results;
using TeaPremium.Application.Time;
using TeaPremium.Application.UseCases;
using TeaPremium.Domain.Catalog;

namespace TeaPremium.Application.Catalog;

public sealed class CatalogPersistenceException(Error error) : Exception("Catalog write rejected.")
{
    public Error Error { get; } = error;
}

public sealed partial class CatalogWorkflow(ICatalogStore store, ICatalogContent content, IClock clock, IOutboxWriter outbox)
{
    private static readonly string[] Common = ["name", "slug", "status", "focusKeyword", "seoTitle", "seoDescription", "robotsNoindex", "rowVersion", "noindexReason"];
    private static readonly string[] Kinds = ["clay", "metal", "glass", "ceramic", "porcelain", "wood", "stone", "other"];
    private static Error Bad(string field) => new("validation_failed", "Dữ liệu không hợp lệ.", ErrorType.Validation,
        new Dictionary<string, string[]> { [field] = ["Giá trị không hợp lệ."] });
    private static Error Missing => new("not_found", "Không tìm thấy dữ liệu.", ErrorType.NotFound);
    private static Error Stale => new("concurrency_conflict", "Dữ liệu đã thay đổi, vui lòng tải lại.", ErrorType.Conflict);
    private static Error Forbidden => new("forbidden", "Bạn không có quyền thực hiện thao tác này.", ErrorType.Forbidden);

    public async Task<Result<CatalogView>> SaveAsync(SaveCatalog command, CancellationToken ct)
    {
        if (!command.Actor.Has("catalog.write")) return Result.Failure<CatalogView>(Forbidden);
        var create = command.Id is null;
        var fields = command.Fields;
        if (!AllowedFields(command.Kind, fields)) return Result.Failure<CatalogView>(Bad("fields"));
        var version = 0u;
        if (!create && (!fields.TryGetProperty("rowVersion", out var rv) || rv.ValueKind != JsonValueKind.String || !CatalogVersions.TryDecode(rv.GetString(), out version)))
            return Result.Failure<CatalogView>(Bad("rowVersion"));
        await store.PrepareWriteAsync(command.Kind, ct);
        // Namespace lock is only needed by routing/hierarchy/state mutations; pure metadata edits lock their aggregate row.
        if (create || fields.TryGetProperty("slug", out _) || fields.TryGetProperty("parentId", out _) || fields.TryGetProperty("status", out _))
            await store.LockNamespaceAsync(command.Kind, ct);
        var entry = create ? new CatalogEntry
        {
            Id = Guid.CreateVersion7(),
            Status = command.Kind is CatalogKind.Category or CatalogKind.Collection ? "hidden" : "draft",
            CreatedAt = clock.UtcNow.UtcDateTime
        } : await store.LoadAsync(command.Kind, command.Id!.Value, true, ct);
        if (entry is null) return Result.Failure<CatalogView>(Missing);
        if (!create && entry.Version != version) return Result.Failure<CatalogView>(Stale);
        var oldSlug = entry.Slug; var oldName = entry.Name; var oldStatus = entry.Status; var oldNoindex = entry.RobotsNoindex;
        if (!create && entry.FirstPublishedAt is null && TaxonomyRules.IsPublic(oldStatus))
            return Result.Failure<CatalogView>(new("publication_history_unverified", "Cần xác minh lịch sử công khai trước khi sửa.", ErrorType.Conflict));
        if (!Apply(entry, fields)) return Result.Failure<CatalogView>(Bad("fields"));
        if (string.IsNullOrWhiteSpace(entry.Name)) return Result.Failure<CatalogView>(Bad("name"));
        if (command.Kind is CatalogKind.Material or CatalogKind.Artisan)
        {
            if (entry.Status is not ("draft" or "published" or "archived")) return Result.Failure<CatalogView>(Bad("status"));
            if (entry.Status == "published" && (create || oldStatus != "published")) return Result.Failure<CatalogView>(Forbidden);
        }
        else if (entry.Status is not ("hidden" or "visible")) return Result.Failure<CatalogView>(Bad("status"));
        if (command.Kind == CatalogKind.Material && (!Kinds.Contains(entry.Kind, StringComparer.Ordinal) || entry.SkuCode is not null && (!SkuPattern().IsMatch(entry.SkuCode) || entry.SkuCode == "XX")))
            return Result.Failure<CatalogView>(Bad("kind/skuCode"));
        if (entry.SkuCode is not null && await store.SkuExistsAsync(entry.SkuCode, entry.Id, ct))
            return Result.Failure<CatalogView>(new("sku_code_exists", "Mã chất liệu đã tồn tại.", ErrorType.Conflict));
        if (create && !fields.TryGetProperty("slug", out _))
        {
            var basis = TaxonomyRules.Slug(entry.Name);
            if (!TaxonomyRules.ValidSlug(basis)) return Result.Failure<CatalogView>(Bad("slug"));
            var found = false;
            for (var i = 1; i <= 1000; i++)
            {
                entry.Slug = TaxonomyRules.Candidate(basis, i);
                if (!await store.SlugExistsAsync(command.Kind, entry.Slug, entry.Id, ct)) { found = true; break; }
            }
            if (!found) return Result.Failure<CatalogView>(new("slug_allocation_exhausted", "Không thể cấp đường dẫn duy nhất.", ErrorType.Conflict));
        }
        if (!TaxonomyRules.ValidSlug(entry.Slug)) return Result.Failure<CatalogView>(Bad("slug"));
        if (await store.SlugExistsAsync(command.Kind, entry.Slug, entry.Id, ct)) return Result.Failure<CatalogView>(new("slug_exists", "Đường dẫn đã tồn tại.", ErrorType.Conflict));
        if (command.Kind == CatalogKind.Category)
        {
            var parents = new Dictionary<Guid, Guid?>(await store.ParentsAsync(ct)) { [entry.Id] = entry.ParentId };
            if (!TaxonomyRules.ValidTree(parents)) return Result.Failure<CatalogView>(Bad("parentId"));
        }
        var media = entry.CoverMediaId ?? entry.PortraitMediaId;
        if (media is { } asset && !await store.PublicImageAsync(asset, ct)) return Result.Failure<CatalogView>(Bad("mediaId"));
        var reason = fields.TryGetProperty("noindexReason", out var why) && why.ValueKind == JsonValueKind.String ? why.GetString() : null;
        if (entry.RobotsNoindex && !oldNoindex && command.Kind == CatalogKind.Category && string.IsNullOrWhiteSpace(reason))
            return Result.Failure<CatalogView>(Bad("noindexReason"));
        try
        {
            Sanitize(entry);
            var returning = entry.FirstPublishedAt is not null;
            if (TaxonomyRules.IsPublic(entry.Status)) entry.FirstPublishedAt ??= clock.UtcNow.UtcDateTime;
            entry.UpdatedAt = clock.UtcNow.UtcDateTime;
            var redirectTag = await RoutingAsync(command.Kind, create ? null : oldSlug, entry, returning, ct);
            await store.PersistAsync(command.Kind, entry, create, ct);
            if (entry.RobotsNoindex && !oldNoindex && command.Kind == CatalogKind.Category) store.NoindexReason(entry.Id, command.Kind, reason!);
            if (!create && oldName != entry.Name && command.Kind is CatalogKind.Material or CatalogKind.Artisan)
            {
                var ids = await store.ReferencingProductsAsync(command.Kind, entry.Id, ct);
                foreach (var batch in ids.Distinct().Order().Chunk(200))
                    outbox.Enqueue(RebuildProductSearchText.Message, JsonSerializer.Serialize(new RebuildProductSearchText(batch)));
            }
            if (TaxonomyRules.IsPublic(entry.Status) || TaxonomyRules.IsPublic(oldStatus))
                EnqueueTaxonomyInvalidation(command.Kind, entry.Slug, create ? null : oldSlug, redirectTag);
            else if (redirectTag is not null)
                EnqueueInvalidation([redirectTag]);
            await store.FlushAsync(ct);
            return Result.Success(await ViewAsync(entry, command.Kind, ct));
        }
        catch (CatalogPersistenceException exception) { return Result.Failure<CatalogView>(exception.Error); }
        catch (ArgumentException) { return Result.Failure<CatalogView>(Bad("content")); }
        catch (JsonException) { return Result.Failure<CatalogView>(Bad("content")); }
    }

    public async Task<Result<CatalogPublication>> PublishAsync(PublishCatalog command, CancellationToken ct)
    {
        if (!command.Actor.Has("catalog.publish")) return Result.Failure<CatalogPublication>(Forbidden);
        await store.LockNamespaceAsync(command.Kind, ct);
        var entry = await store.LoadAsync(command.Kind, command.Id, true, ct);
        if (entry is null) return Result.Failure<CatalogPublication>(Missing);
        if (!CatalogVersions.TryDecode(command.RowVersion, out var version)) return Result.Failure<CatalogPublication>(Bad("rowVersion"));
        if (entry.Version != version) return Result.Failure<CatalogPublication>(Stale);
        if (entry.Status == "published" && entry.FirstPublishedAt is null)
            return Result.Failure<CatalogPublication>(new("publication_history_unverified", "Cần xác minh lịch sử công khai.", ErrorType.Conflict));
        if (string.IsNullOrWhiteSpace(entry.Name) || !TaxonomyRules.ValidSlug(entry.Slug)
            || command.Kind == CatalogKind.Material && (!Kinds.Contains(entry.Kind, StringComparer.Ordinal)
                || entry.SkuCode is not null && (!SkuPattern().IsMatch(entry.SkuCode) || entry.SkuCode == "XX")))
            return Result.Failure<CatalogPublication>(Bad("fields"));
        var media = entry.CoverMediaId ?? entry.PortraitMediaId;
        if (media is { } asset && !await store.PublicImageAsync(asset, ct)) return Result.Failure<CatalogPublication>(Bad("mediaId"));
        try
        {
            Sanitize(entry);
            var returning = entry.FirstPublishedAt is not null;
            entry.Status = "published"; entry.FirstPublishedAt ??= clock.UtcNow.UtcDateTime; entry.UpdatedAt = clock.UtcNow.UtcDateTime;
            var redirectTag = await RoutingAsync(command.Kind, null, entry, returning, ct);
            await store.PersistAsync(command.Kind, entry, false, ct);
            EnqueueTaxonomyInvalidation(command.Kind, entry.Slug, null, redirectTag);
            await store.FlushAsync(ct);
            var words = content.Sanitize(null, command.Kind == CatalogKind.Material ? entry.DescriptionHtml : entry.BioHtml).Words;
            ContentWarning[] warnings = words >= 400 ? [] : [new("content_below_recommended_words", command.Kind == CatalogKind.Material ? "descriptionHtml" : "bioHtml", words, 400)];
            return Result.Success(new CatalogPublication(entry.Id, entry.Status, CatalogVersions.Encode(entry.Version), warnings));
        }
        catch (CatalogPersistenceException exception) { return Result.Failure<CatalogPublication>(exception.Error); }
        catch (ArgumentException) { return Result.Failure<CatalogPublication>(Bad("content")); }
        catch (JsonException) { return Result.Failure<CatalogPublication>(Bad("content")); }
    }
    // BR-CAT-06 (Owner 24/12/2026): products are never deleted here. An empty category, material or artisan may go;
    // a category that still holds products needs the shop owner, the typed name and a new home for those products.
    public static string? BlockedBy(CatalogKind kind, CatalogUsage usage) =>
        usage.ChildCount > 0 ? "has_children"
        : usage.LandingPageCount > 0 ? "used_by_landing_page"
        : kind != CatalogKind.Category && usage.ProductCount > 0 ? "has_products" : null;
    public async Task<Result<CatalogUsageView>> UsageAsync(GetCatalogUsage query, CancellationToken ct)
    {
        var entry = await store.LoadAsync(query.Kind, query.Id, false, ct);
        if (entry is null) return Result.Failure<CatalogUsageView>(Missing);
        var usage = await store.UsageAsync(query.Kind, query.Id, ct);
        var blocked = BlockedBy(query.Kind, usage);
        return Result.Success(new CatalogUsageView(entry.Id, CatalogVersions.Encode(entry.Version), entry.Name, usage,
            usage.ProductCount > 0, blocked is null, blocked));
    }
    public async Task<Result<CatalogDeletion>> DeleteAsync(DeleteCatalog command, CancellationToken ct)
    {
        if (!command.Actor.Has("catalog.write") || command.Kind == CatalogKind.Collection) return Result.Failure<CatalogDeletion>(Forbidden);
        await store.LockArticleLinksAsync(ct);
        await store.PrepareWriteAsync(command.Kind, ct);
        await store.LockNamespaceAsync(command.Kind, ct);
        await store.LockProductsAsync(command.Kind, command.Id, ct);
        var entry = await store.LoadAsync(command.Kind, command.Id, true, ct);
        if (entry is null) return Result.Failure<CatalogDeletion>(Missing);
        if (!CatalogVersions.TryDecode(command.RowVersion, out var version)) return Result.Failure<CatalogDeletion>(Bad("rowVersion"));
        if (entry.Version != version) return Result.Failure<CatalogDeletion>(Stale);
        var usage = await store.UsageAsync(command.Kind, command.Id, ct);
        if (BlockedBy(command.Kind, usage) is { } reason)
            return Result.Failure<CatalogDeletion>(new("catalog_" + reason, reason switch
            {
                "has_children" => "Danh mục còn danh mục con, cần chuyển hoặc xóa danh mục con trước.",
                "used_by_landing_page" => "Mục này đang được một trang chủ đề sử dụng.",
                _ => "Vẫn còn sản phẩm dùng mục này nên chưa xóa được."
            }, ErrorType.Conflict));
        CatalogEntry? replacement = null;
        if (command.ReplacementId is { } target)
        {
            replacement = await store.LoadAsync(CatalogKind.Category, target, false, ct);
            if (replacement is null) return Result.Failure<CatalogDeletion>(Bad("replacementId"));
        }
        if (usage.ProductCount > 0)
        {
            if (!command.Actor.IsOwner)
                return Result.Failure<CatalogDeletion>(new("owner_required", "Danh mục còn sản phẩm, chỉ chủ cửa hàng mới được xóa.", ErrorType.Forbidden));
            if (!string.Equals(command.ConfirmName?.Trim(), entry.Name.Trim(), StringComparison.Ordinal)) return Result.Failure<CatalogDeletion>(Bad("confirmName"));
            // An active product must keep a visible primary category (BR-CAT-05).
            if (usage.PrimaryProductCount > 0 && (replacement is null || usage.ActiveProductCount > 0 && replacement.Status != "visible"))
                return Result.Failure<CatalogDeletion>(Bad("replacementId"));
        }
        try
        {
            string? redirectTo = null;
            if (entry.FirstPublishedAt is not null)
            {
                var prefix = TaxonomyRules.Prefix(command.Kind);
                var heir = replacement ?? (entry.ParentId is { } parent ? await store.LoadAsync(CatalogKind.Category, parent, false, ct) : null);
                redirectTo = heir is { FirstPublishedAt: not null } && TaxonomyRules.IsPublic(heir.Status) ? prefix + heir.Slug
                    : command.Kind == CatalogKind.Category ? "/cua-hang" : prefix.TrimEnd('/');
                var before = await store.RedirectsAsync(ct);
                await store.SaveRedirectsAsync(before, TaxonomyRules.Redirects(before, prefix + entry.Slug, redirectTo), ct);
                EnqueueTaxonomyInvalidation(command.Kind, entry.Slug, replacement?.Slug, "redirects");
            }
            if (usage.ProductCount > 0) await store.MoveProductsAsync(entry.Id, replacement?.Id, ct);
            var articles = await store.MoveArticleLinksAsync(command.Kind, entry.Id, command.Kind == CatalogKind.Category ? replacement?.Id : null, ct);
            if (articles.Count > 0)
                EnqueueInvalidation(["articles", .. articles.Select(slug => "article:" + slug), .. replacement is null ? Array.Empty<string>() : ["category:" + replacement.Slug]]);
            store.Remove(command.Kind, entry, replacement?.Id, usage.ProductCount);
            await store.FlushAsync(ct);
            return Result.Success(new CatalogDeletion(entry.Id, entry.Name, usage.ProductCount, redirectTo));
        }
        catch (CatalogPersistenceException exception) { return Result.Failure<CatalogDeletion>(exception.Error); }
    }
    private void Sanitize(CatalogEntry entry)
    {
        if (entry.DescriptionJson is not null || entry.DescriptionHtml is not null)
        { var description = content.Sanitize(entry.DescriptionJson, entry.DescriptionHtml); entry.DescriptionJson = description.Json; entry.DescriptionHtml = description.Html; }
        if (entry.BioJson is not null || entry.BioHtml is not null)
        { var bio = content.Sanitize(entry.BioJson, entry.BioHtml); entry.BioJson = bio.Json; entry.BioHtml = bio.Html; }
        if (entry.BodyJson is not null || entry.BodyHtml is not null)
        { var body = content.Sanitize(entry.BodyJson, entry.BodyHtml); entry.BodyJson = body.Json; entry.BodyHtml = body.Html; }
    }
    /// <summary>
    /// Returns the cache tag to clear when the redirects of a material or artisan changed.
    /// <paramref name="returning"/>: the entry had been public before this save.
    /// </summary>
    private async Task<string?> RoutingAsync(CatalogKind kind, string? oldSlug, CatalogEntry entry, bool returning, CancellationToken ct)
    {
        if (entry.FirstPublishedAt is null) return null;
        var prefix = TaxonomyRules.Prefix(kind);
        var path = prefix + entry.Slug;
        var oldPath = oldSlug is not null && oldSlug != entry.Slug ? prefix + oldSlug : null;
        var before = await store.RedirectsAsync(ct);
        if (kind is not (CatalogKind.Material or CatalogKind.Artisan))
        {
            await store.SaveRedirectsAsync(before, TaxonomyRules.Redirects(before, oldPath, path), ct);
            return null;
        }

        IReadOnlyDictionary<string, string> after = before;
        if (entry.Status == "archived")
        {
            // BR-CAT-08 item 5 (Owner 25/12/2026): the page is gone, so its addresses lead to the list page until it returns.
            foreach (var source in oldPath is null ? new[] { path } : [oldPath, path])
                if (!before.ContainsKey(source) || !await store.IsManualRedirectAsync(source, ct))
                    after = TaxonomyRules.Redirects(after, source, prefix.TrimEnd('/'));
        }
        else if (oldPath is not null || entry.Status == "published" && before.ContainsKey(path)
            && !(returning && await store.IsManualRedirectAsync(path, ct)))
            after = TaxonomyRules.Redirects(before, oldPath, path);
        await store.SaveRedirectsAsync(before, after, ct);
        return before.Count == after.Count && before.All(x => after.TryGetValue(x.Key, out var target) && target == x.Value) ? null : "redirects";
    }
    public async Task<CatalogView> ViewAsync(CatalogEntry entry, CatalogKind kind, CancellationToken ct)
    {
        var plain = content.Sanitize(null, kind == CatalogKind.Artisan ? entry.BioHtml : entry.DescriptionHtml).Text;
        var seo = CatalogSeo.Resolve(entry, kind, plain, await store.BrandAsync(ct));
        return new(entry.Id, CatalogVersions.Encode(entry.Version), entry.Name, entry.Slug, entry.Status, entry.FirstPublishedAt,
            entry.ParentId, entry.SortOrder, entry.Kind, entry.SkuCode, entry.Summary, entry.Title, entry.DescriptionHtml, entry.DescriptionJson,
            entry.BioHtml, entry.BioJson, entry.BodyHtml, entry.BodyJson, entry.CoverMediaId, entry.PortraitMediaId,
            entry.FocusKeyword, entry.SeoTitle, entry.SeoDescription, entry.RobotsNoindex, seo.Title, seo.Description);
    }
    public async Task<Result<CollectionProductList>> PutProductsAsync(PutCollectionProducts command, CancellationToken ct)
    {
        if (!command.Actor.Has("catalog.write")) return Result.Failure<CollectionProductList>(Forbidden);
        var entry = await store.LoadAsync(CatalogKind.Collection, command.Id, true, ct);
        if (entry is null) return Result.Failure<CollectionProductList>(Missing);
        if (!CatalogVersions.TryDecode(command.RowVersion, out var version)) return Result.Failure<CollectionProductList>(Bad("rowVersion"));
        if (entry.Version != version) return Result.Failure<CollectionProductList>(Stale);
        if (!await store.ProductsExistAsync(command.Items.Select(i => i.ProductId).ToArray(), ct)) return Result.Failure<CollectionProductList>(Bad("items"));
        try
        {
            await store.ReplaceProductsAsync(entry.Id, command.Items, ct);
            entry.UpdatedAt = clock.UtcNow.UtcDateTime;
            await store.PersistAsync(CatalogKind.Collection, entry, false, ct);
            if (TaxonomyRules.IsPublic(entry.Status))
                EnqueueTaxonomyInvalidation(CatalogKind.Collection, entry.Slug, null);
            await store.FlushAsync(ct);
            return Result.Success(new CollectionProductList(entry.Id, CatalogVersions.Encode(entry.Version), command.Items.OrderBy(i => i.SortOrder).ThenBy(i => i.ProductId).ToArray()));
        }
        catch (CatalogPersistenceException exception) { return Result.Failure<CollectionProductList>(exception.Error); }
    }
    private static bool AllowedFields(CatalogKind kind, JsonElement fields)
    {
        if (fields.ValueKind != JsonValueKind.Object) return false;
        string[] extra = kind switch
        {
            CatalogKind.Category => ["parentId", "sortOrder", "coverMediaId", "descriptionHtml", "bodyHtml", "bodyJson"],
            CatalogKind.Collection => ["sortOrder", "coverMediaId", "descriptionHtml", "bodyHtml", "bodyJson"],
            CatalogKind.Material => ["skuCode", "kind", "summary", "sortOrder", "coverMediaId", "descriptionHtml", "descriptionJson"],
            CatalogKind.Artisan => ["title", "portraitMediaId", "bioHtml", "bioJson"],
            _ => []
        };
        var seen = new HashSet<string>(StringComparer.Ordinal);
        return fields.EnumerateObject().All(p => seen.Add(p.Name) && (Common.Contains(p.Name, StringComparer.Ordinal) || extra.Contains(p.Name, StringComparer.Ordinal)));
    }
    private static bool Apply(CatalogEntry entry, JsonElement fields)
    {
        foreach (var field in fields.EnumerateObject())
        {
            if (field.Name is "rowVersion" or "noindexReason") continue;
            var property = typeof(CatalogEntry).GetProperty(char.ToUpperInvariant(field.Name[0]) + field.Name[1..], BindingFlags.Public | BindingFlags.Instance)!;
            object? value;
            if (field.Value.ValueKind == JsonValueKind.Null)
            {
                if (property.PropertyType.IsValueType && Nullable.GetUnderlyingType(property.PropertyType) is null) return false;
                value = null;
            }
            else if (field.Name.EndsWith("Json", StringComparison.Ordinal))
            {
                if (field.Value.ValueKind != JsonValueKind.Object) return false;
                value = field.Value.GetRawText();
            }
            else if (property.PropertyType == typeof(string))
            {
                if (field.Value.ValueKind != JsonValueKind.String) return false;
                value = field.Value.GetString();
                if (field.Name is "name" or "slug" or "skuCode" or "kind" or "seoTitle" or "seoDescription" or "focusKeyword" && ((string?)value)?.Any(char.IsControl) == true) return false;
            }
            else if (property.PropertyType == typeof(Guid?))
            {
                if (field.Value.ValueKind != JsonValueKind.String || !field.Value.TryGetGuid(out var id)) return false;
                value = id;
            }
            else if (property.PropertyType == typeof(int))
            {
                if (field.Value.ValueKind != JsonValueKind.Number || !field.Value.TryGetInt32(out var number)) return false;
                value = number;
            }
            else
            {
                if (field.Value.ValueKind is not (JsonValueKind.True or JsonValueKind.False)) return false;
                value = field.Value.GetBoolean();
            }
            property.SetValue(entry, value);
        }
        // HTML-only edits replace the corresponding JSON source; omitted fields remain untouched.
        if (fields.TryGetProperty("descriptionHtml", out _) && !fields.TryGetProperty("descriptionJson", out _)) entry.DescriptionJson = null;
        if (fields.TryGetProperty("bioHtml", out _) && !fields.TryGetProperty("bioJson", out _)) entry.BioJson = null;
        if (fields.TryGetProperty("bodyHtml", out _) && !fields.TryGetProperty("bodyJson", out _)) entry.BodyJson = null;
        return true;
    }
    private void EnqueueTaxonomyInvalidation(CatalogKind kind, string slug, string? oldSlug, string? extraTag = null)
    {
        var prefix = kind switch
        {
            CatalogKind.Category => "category:",
            CatalogKind.Collection => "collection:",
            CatalogKind.Material => "material:",
            CatalogKind.Artisan => "artisan:",
            _ => throw new ArgumentOutOfRangeException(nameof(kind))
        };
        List<string> tags = [prefix + slug, "catalog", "sitemap", "feed"];
        if (!string.IsNullOrWhiteSpace(oldSlug) && oldSlug != slug)
            tags.Add(prefix + oldSlug);
        if (kind is CatalogKind.Category or CatalogKind.Collection)
            tags.Add("navigation");
        if (extraTag is not null) tags.Add(extraTag);
        EnqueueInvalidation(tags);
    }
    private void EnqueueInvalidation(IEnumerable<string> tags)
    {
        var distinct = tags.Distinct(StringComparer.Ordinal).Order(StringComparer.Ordinal).ToArray();
        foreach (var batch in distinct.Chunk(200))
            outbox.Enqueue(StorefrontInvalidate.Message, JsonSerializer.Serialize(new StorefrontInvalidate(batch)));
    }

    [GeneratedRegex("\\A[A-Z]{2,3}\\z", RegexOptions.CultureInvariant)] private static partial Regex SkuPattern();
}

public sealed class SaveCatalogHandler(CatalogWorkflow flow) : ICommandHandler<SaveCatalog, CatalogView>
{ public Task<Result<CatalogView>> Handle(SaveCatalog command, CancellationToken cancellationToken) => flow.SaveAsync(command, cancellationToken); }
public sealed class PublishCatalogHandler(CatalogWorkflow flow) : ICommandHandler<PublishCatalog, CatalogPublication>
{ public Task<Result<CatalogPublication>> Handle(PublishCatalog command, CancellationToken cancellationToken) => flow.PublishAsync(command, cancellationToken); }
public sealed class DeleteCatalogHandler(CatalogWorkflow flow) : ICommandHandler<DeleteCatalog, CatalogDeletion>
{ public Task<Result<CatalogDeletion>> Handle(DeleteCatalog command, CancellationToken cancellationToken) => flow.DeleteAsync(command, cancellationToken); }
public sealed class GetCatalogUsageHandler(CatalogWorkflow flow) : IQueryHandler<GetCatalogUsage, CatalogUsageView>
{ public Task<Result<CatalogUsageView>> Handle(GetCatalogUsage query, CancellationToken cancellationToken) => flow.UsageAsync(query, cancellationToken); }
public sealed class PutCollectionProductsHandler(CatalogWorkflow flow) : ICommandHandler<PutCollectionProducts, CollectionProductList>
{ public Task<Result<CollectionProductList>> Handle(PutCollectionProducts command, CancellationToken cancellationToken) => flow.PutProductsAsync(command, cancellationToken); }
public sealed class GetCatalogHandler(ICatalogStore store, CatalogWorkflow flow) : IQueryHandler<GetCatalog, CatalogView>
{
    public async Task<Result<CatalogView>> Handle(GetCatalog query, CancellationToken cancellationToken)
    {
        var entry = await store.LoadAsync(query.Kind, query.Id, false, cancellationToken);
        return entry is null ? Result.Failure<CatalogView>(new("not_found", "Không tìm thấy dữ liệu.", ErrorType.NotFound)) : Result.Success(await flow.ViewAsync(entry, query.Kind, cancellationToken));
    }
}
public sealed class ListCatalogHandler(ICatalogStore store, CatalogWorkflow flow) : IQueryHandler<ListCatalog, CatalogPage>
{
    public async Task<Result<CatalogPage>> Handle(ListCatalog query, CancellationToken cancellationToken)
    {
        var (items, total) = await store.ListAsync(query, cancellationToken);
        var views = new List<CatalogView>(); foreach (var entry in items) views.Add(await flow.ViewAsync(entry, query.Kind, cancellationToken));
        return Result.Success(new CatalogPage(views, query.Page, query.PageSize, total));
    }
}
public sealed class GetCollectionProductsHandler(ICatalogStore store) : IQueryHandler<GetCollectionProducts, CollectionProductList>
{
    public async Task<Result<CollectionProductList>> Handle(GetCollectionProducts query, CancellationToken cancellationToken)
    {
        var entry = await store.LoadAsync(CatalogKind.Collection, query.Id, false, cancellationToken);
        return entry is null ? Result.Failure<CollectionProductList>(new("not_found", "Không tìm thấy dữ liệu.", ErrorType.NotFound))
            : Result.Success(new CollectionProductList(entry.Id, CatalogVersions.Encode(entry.Version), await store.ProductsAsync(entry.Id, cancellationToken)));
    }
}
