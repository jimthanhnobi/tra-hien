using System.Text.Json;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Results;
using TeaPremium.Application.Time;
using TeaPremium.Domain.Catalog;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.Infrastructure.Catalog;

public sealed class EfCatalogStore(AppDbContext db, IClock clock, IAuditContext audit, IDataProtectionProvider protection) : ICatalogStore
{
    private readonly Dictionary<(CatalogKind Kind, Guid Id), (ITaxonomyRecord Row, CatalogEntry Entry)> pending = [];
    private Guid? redirectSnapshotTransaction;
    public async Task LockNamespaceAsync(CatalogKind kind, CancellationToken ct)
    {
        await PrepareWriteAsync(kind, ct);
        // Transaction scoped, per taxonomy namespace; no process/global catalog lock.
        await db.Database.ExecuteSqlInterpolatedAsync($"SELECT pg_advisory_xact_lock(8104, {(int)kind})", ct);
    }
    public Task PrepareWriteAsync(CatalogKind kind, CancellationToken ct)
        // P1-05: acquire the eventual UPDATE table lock BEFORE row/graph locks.
        // Otherwise a product's reference SHARE -> graph and material graph -> UPDATE form a cycle.
        => kind == CatalogKind.Material
            ? db.Database.ExecuteSqlRawAsync("LOCK TABLE catalog.materials IN ROW EXCLUSIVE MODE", ct)
            : Task.CompletedTask;
    public Task<CatalogEntry?> LoadAsync(CatalogKind kind, Guid id, bool forUpdate, CancellationToken ct) => kind switch
    {
        CatalogKind.Category => LoadAsync<Category>(kind, "categories", id, forUpdate, ct),
        CatalogKind.Collection => LoadAsync<CollectionRecord>(kind, "collections", id, forUpdate, ct),
        CatalogKind.Material => LoadAsync<Material>(kind, "materials", id, forUpdate, ct),
        CatalogKind.Artisan => LoadAsync<Artisan>(kind, "artisans", id, forUpdate, ct),
        _ => throw new ArgumentOutOfRangeException(nameof(kind))
    };
    private async Task<CatalogEntry?> LoadAsync<T>(CatalogKind kind, string table, Guid id, bool update, CancellationToken ct) where T : class, ITaxonomyRecord
    {
        var sql = table switch
        {
            "categories" => "SELECT *, xmin FROM catalog.categories WHERE id = @id FOR UPDATE",
            "collections" => "SELECT *, xmin FROM catalog.collections WHERE id = @id FOR UPDATE",
            "materials" => "SELECT *, xmin FROM catalog.materials WHERE id = @id FOR UPDATE",
            "artisans" => "SELECT *, xmin FROM catalog.artisans WHERE id = @id FOR UPDATE",
            _ => throw new ArgumentOutOfRangeException(nameof(table))
        };
        var row = update
            ? (await db.Set<T>().FromSqlRaw(sql, new NpgsqlParameter("id", id)).ToArrayAsync(ct)).SingleOrDefault()
            : await db.Set<T>().AsNoTracking().SingleOrDefaultAsync(x => x.Id == id, ct);
        if (row is null) return null;
        var entry = ToEntry(row);
        if (update) pending[(kind, id)] = (row, entry);
        return entry;
    }
    public Task<(IReadOnlyList<CatalogEntry> Items, long Total)> ListAsync(ListCatalog query, CancellationToken ct) => query.Kind switch
    {
        CatalogKind.Category => ListAsync<Category>(query, ct),
        CatalogKind.Collection => ListAsync<CollectionRecord>(query, ct),
        CatalogKind.Material => ListAsync<Material>(query, ct),
        CatalogKind.Artisan => ListAsync<Artisan>(query, ct),
        _ => throw new ArgumentOutOfRangeException(nameof(query))
    };
    private async Task<(IReadOnlyList<CatalogEntry> Items, long Total)> ListAsync<T>(ListCatalog query, CancellationToken ct) where T : class, ITaxonomyRecord
    {
        var rows = db.Set<T>().AsNoTracking();
        if (query.Status is not null) rows = rows.Where(x => x.Status == query.Status);
        if (!string.IsNullOrWhiteSpace(query.Q)) rows = rows.Where(x => x.Name.Contains(query.Q));
        var total = await rows.LongCountAsync(ct);
        var ordered = typeof(T) == typeof(Artisan) ? rows.OrderBy(x => x.Name).ThenBy(x => x.Id)
            : rows.OrderBy(x => EF.Property<int>(x, "SortOrder")).ThenBy(x => x.Name).ThenBy(x => x.Id);
        var page = await ordered.Skip((query.Page - 1) * query.PageSize).Take(query.PageSize).ToArrayAsync(ct);
        return (page.Select(ToEntry).ToArray(), total);
    }
    public async Task<IReadOnlyDictionary<Guid, Guid?>> ParentsAsync(CancellationToken ct) => await db.Set<Category>().AsNoTracking().ToDictionaryAsync(x => x.Id, x => x.ParentId, ct);
    public Task<bool> SlugExistsAsync(CatalogKind kind, string slug, Guid id, CancellationToken ct) => kind switch
    {
        CatalogKind.Category => db.Set<Category>().AnyAsync(x => x.Slug == slug && x.Id != id, ct),
        CatalogKind.Collection => db.Set<CollectionRecord>().AnyAsync(x => x.Slug == slug && x.Id != id, ct),
        CatalogKind.Material => db.Set<Material>().AnyAsync(x => x.Slug == slug && x.Id != id, ct),
        CatalogKind.Artisan => db.Set<Artisan>().AnyAsync(x => x.Slug == slug && x.Id != id, ct),
        _ => throw new ArgumentOutOfRangeException(nameof(kind))
    };
    public Task<bool> SkuExistsAsync(string code, Guid id, CancellationToken ct) => db.Set<Material>().AnyAsync(x => x.SkuCode == code && x.Id != id, ct);
    public Task<bool> PublicImageAsync(Guid id, CancellationToken ct) => db.Set<MediaAsset>().AnyAsync(x => x.Id == id && x.Purpose != "evidence" && x.Purpose != "review"
        && (x.MimeType == "image/jpeg" || x.MimeType == "image/png" || x.MimeType == "image/webp" || x.MimeType == "image/avif"), ct);
    public async Task<string?> BrandAsync(CancellationToken ct)
    {
        var value = await db.Settings.Where(x => x.Key == "seo.brand_name").Select(x => x.Value).SingleOrDefaultAsync(ct);
        if (value is null) return null;
        using var json = JsonDocument.Parse(value);
        return json.RootElement.ValueKind == JsonValueKind.String ? json.RootElement.GetString() : null;
    }
    public Task PersistAsync(CatalogKind kind, CatalogEntry entry, bool create, CancellationToken ct)
    {
        ITaxonomyRecord row;
        if (create)
        {
            row = kind switch { CatalogKind.Category => new Category(), CatalogKind.Collection => new CollectionRecord(), CatalogKind.Material => new Material(), CatalogKind.Artisan => new Artisan(), _ => throw new ArgumentOutOfRangeException(nameof(kind)) };
            db.Add(row);
            pending[(kind, entry.Id)] = (row, entry);
        }
        else row = pending[(kind, entry.Id)].Row;
        row.Id = entry.Id; row.Name = entry.Name; row.Slug = entry.Slug; row.Status = entry.Status;
        row.FocusKeyword = entry.FocusKeyword; row.SeoTitle = entry.SeoTitle; row.SeoDescription = entry.SeoDescription;
        row.RobotsNoindex = entry.RobotsNoindex; row.FirstPublishedAt = entry.FirstPublishedAt;
        row.CreatedAt = entry.CreatedAt; row.UpdatedAt = entry.UpdatedAt;
        switch (row)
        {
            case Material m:
                m.Kind = entry.Kind!; m.SkuCode = entry.SkuCode; m.Summary = entry.Summary; m.SortOrder = entry.SortOrder;
                m.DescriptionHtml = entry.DescriptionHtml; m.DescriptionJson = entry.DescriptionJson; m.CoverMediaId = entry.CoverMediaId; break;
            case Artisan a:
                a.Title = entry.Title; a.BioHtml = entry.BioHtml; a.BioJson = entry.BioJson; a.PortraitMediaId = entry.PortraitMediaId; break;
            case Category c:
                c.ParentId = entry.ParentId; c.DescriptionHtml = entry.DescriptionHtml; c.BodyHtml = entry.BodyHtml; c.BodyJson = entry.BodyJson;
                c.CoverMediaId = entry.CoverMediaId; c.SortOrder = entry.SortOrder; break;
            case CollectionRecord c:
                c.DescriptionHtml = entry.DescriptionHtml; c.BodyHtml = entry.BodyHtml; c.BodyJson = entry.BodyJson;
                c.CoverMediaId = entry.CoverMediaId; c.SortOrder = entry.SortOrder; break;
        }
        if (!create) db.Entry(row).Property(nameof(ITaxonomyRecord.UpdatedAt)).IsModified = true;
        return Task.CompletedTask;
    }
    private static CatalogEntry ToEntry(ITaxonomyRecord row)
    {
        var entry = new CatalogEntry
        {
            Id = row.Id,
            Name = row.Name,
            Slug = row.Slug,
            Status = row.Status,
            FocusKeyword = row.FocusKeyword,
            SeoTitle = row.SeoTitle,
            SeoDescription = row.SeoDescription,
            RobotsNoindex = row.RobotsNoindex,
            FirstPublishedAt = row.FirstPublishedAt,
            CreatedAt = row.CreatedAt,
            UpdatedAt = row.UpdatedAt,
            Version = row.Version
        };
        switch (row)
        {
            case Material m:
                entry.Kind = m.Kind; entry.SkuCode = m.SkuCode; entry.Summary = m.Summary; entry.SortOrder = m.SortOrder;
                entry.DescriptionHtml = m.DescriptionHtml; entry.DescriptionJson = m.DescriptionJson; entry.CoverMediaId = m.CoverMediaId; break;
            case Artisan a:
                entry.Title = a.Title; entry.BioHtml = a.BioHtml; entry.BioJson = a.BioJson; entry.PortraitMediaId = a.PortraitMediaId; break;
            case Category c:
                entry.ParentId = c.ParentId; entry.DescriptionHtml = c.DescriptionHtml; entry.BodyHtml = c.BodyHtml; entry.BodyJson = c.BodyJson;
                entry.CoverMediaId = c.CoverMediaId; entry.SortOrder = c.SortOrder; break;
            case CollectionRecord c:
                entry.DescriptionHtml = c.DescriptionHtml; entry.BodyHtml = c.BodyHtml; entry.BodyJson = c.BodyJson;
                entry.CoverMediaId = c.CoverMediaId; entry.SortOrder = c.SortOrder; break;
        }
        return entry;
    }
    public async Task<IReadOnlyDictionary<string, string>> RedirectsAsync(CancellationToken ct)
    {
        var transaction = db.Database.CurrentTransaction ?? throw new InvalidOperationException("Redirect graph reads for mutation require a transaction.");
        // Shared graph, shared lock across ALL prefixes. Order is namespace (when
        // needed) -> owning aggregate row -> graph -> redirect rows. Graph writers
        // never acquire another aggregate/namespace after this point. No external IO.
        await db.Database.ExecuteSqlRawAsync("SELECT pg_advisory_xact_lock(8104, 100)", ct);
        redirectSnapshotTransaction = transaction.TransactionId;
        return await db.Set<Redirect>().AsNoTracking().ToDictionaryAsync(x => x.SourcePath, x => x.TargetPath, StringComparer.Ordinal, ct);
    }
    public async Task SaveRedirectsAsync(IReadOnlyDictionary<string, string> before, IReadOnlyDictionary<string, string> after, CancellationToken ct)
    {
        if (redirectSnapshotTransaction is null || redirectSnapshotTransaction != db.Database.CurrentTransaction?.TransactionId)
            throw new InvalidOperationException("Redirect graph writes require the shared lock and snapshot in the same transaction.");
        var changed = before.Keys.Union(after.Keys, StringComparer.Ordinal).Where(k => !before.TryGetValue(k, out var a) || !after.TryGetValue(k, out var b) || a != b).ToArray();
        if (changed.Length == 0) return;
        db.RedirectMutationTransaction = redirectSnapshotTransaction;
        var rows = await db.Set<Redirect>().Where(x => changed.Contains(x.SourcePath)).ToDictionaryAsync(x => x.SourcePath, ct);
        foreach (var source in changed)
        {
            if (!after.TryGetValue(source, out var target)) { if (rows.TryGetValue(source, out var removed)) db.Remove(removed); }
            else if (rows.TryGetValue(source, out var row)) row.TargetPath = target;
            else db.Add(new Redirect { SourcePath = source, TargetPath = target, CreatedAt = clock.UtcNow.UtcDateTime });
        }
    }
    public async Task<bool> IsManualRedirectAsync(string source, CancellationToken ct)
    {
        // Only redirects made by hand are audited under their own path. The row must be the one that entry created.
        var created = await db.Set<Redirect>().Where(x => x.SourcePath == source).Select(x => (DateTime?)x.CreatedAt).SingleOrDefaultAsync(ct);
        var last = await db.AuditLogs.Where(x => x.EntityType == "content.redirects" && x.EntityKey == source)
            .OrderByDescending(x => x.OccurredAt).Select(x => new { x.Action, x.OccurredAt }).FirstOrDefaultAsync(ct);
        return created is not null && last is { Action: "create" } && last.OccurredAt >= created;
    }
    public async Task<IReadOnlyList<CollectionProductView>> ProductsAsync(Guid id, CancellationToken ct) => await db.Set<CollectionProduct>().AsNoTracking().Where(x => x.CollectionId == id)
        .OrderBy(x => x.SortOrder).ThenBy(x => x.ProductId).Select(x => new CollectionProductView(x.ProductId, x.SortOrder)).ToArrayAsync(ct);
    public async Task<bool> ProductsExistAsync(IReadOnlyList<Guid> ids, CancellationToken ct) => await db.Set<Product>().CountAsync(x => ids.Contains(x.Id), ct) == ids.Count;
    public async Task ReplaceProductsAsync(Guid id, IReadOnlyList<CollectionProductView> items, CancellationToken ct)
    {
        var old = await db.Set<CollectionProduct>().Where(x => x.CollectionId == id).ToDictionaryAsync(x => x.ProductId, ct);
        var ids = items.Select(i => i.ProductId).ToHashSet();
        foreach (var row in old.Values.Where(x => !ids.Contains(x.ProductId))) db.Remove(row);
        foreach (var item in items)
            if (old.TryGetValue(item.ProductId, out var row)) row.SortOrder = item.SortOrder;
            else db.Add(new CollectionProduct { CollectionId = id, ProductId = item.ProductId, SortOrder = item.SortOrder });
    }
    public async Task<IReadOnlyList<Guid>> ReferencingProductsAsync(CatalogKind kind, Guid id, CancellationToken ct) => kind == CatalogKind.Material
        ? await db.Set<Product>().Where(x => x.MaterialId == id).Select(x => x.Id).ToArrayAsync(ct)
        : await db.Set<Product>().Where(x => x.ArtisanId == id).Select(x => x.Id).ToArrayAsync(ct);
    public async Task LockProductsAsync(CatalogKind kind, Guid id, CancellationToken ct)
    {
        // Same order as a product save: product rows -> taxonomy row -> redirect graph.
        if (kind == CatalogKind.Category)
            await db.Database.ExecuteSqlInterpolatedAsync($"SELECT p.id FROM catalog.products p WHERE p.primary_category_id = {id} OR EXISTS (SELECT 1 FROM catalog.product_categories pc WHERE pc.product_id = p.id AND pc.category_id = {id}) ORDER BY p.id FOR NO KEY UPDATE OF p", ct);
    }
    public async Task<CatalogUsage> UsageAsync(CatalogKind kind, Guid id, CancellationToken ct)
    {
        var products = db.Set<Product>().AsNoTracking();
        var used = kind switch
        {
            CatalogKind.Category => products.Where(x => x.PrimaryCategoryId == id || db.Set<ProductCategory>().Any(link => link.ProductId == x.Id && link.CategoryId == id)),
            CatalogKind.Material => products.Where(x => x.MaterialId == id),
            CatalogKind.Artisan => products.Where(x => x.ArtisanId == id),
            _ => products.Where(x => db.Set<CollectionProduct>().Any(link => link.ProductId == x.Id && link.CollectionId == id))
        };
        // Landing page filters keep ids inside JSON, where no foreign key can protect them. There are only a handful of pages.
        var text = id.ToString();
        var linkType = kind == CatalogKind.Collection ? null : LinkType(kind); // articles cannot link to a collection
        var filters = await db.Set<LandingPage>().AsNoTracking().Select(x => x.Filter).ToArrayAsync(ct);
        return new(
            kind == CatalogKind.Category ? await db.Set<Category>().CountAsync(x => x.ParentId == id, ct) : 0,
            await used.CountAsync(ct),
            kind == CatalogKind.Category ? await products.CountAsync(x => x.PrimaryCategoryId == id, ct) : 0,
            await used.CountAsync(x => x.Status == "active", ct),
            filters.Count(x => x.Contains(text, StringComparison.OrdinalIgnoreCase)),
            await db.Set<ArticleLink>().CountAsync(x => x.TargetType == linkType && x.TargetId == id, ct),
            kind == CatalogKind.Category ? await MainProductTypeAsync(id, ct) : null);
    }
    /// <summary>The product type most products of a category, or of its descendants, belong to.</summary>
    private async Task<Guid?> MainProductTypeAsync(Guid id, CancellationToken ct)
    {
        var categories = db.Set<Category>().AsNoTracking();
        var ids = await categories.Where(x => x.Id == id || x.ParentId == id || categories.Any(parent => parent.Id == x.ParentId && parent.ParentId == id))
            .Select(x => x.Id).ToArrayAsync(ct);
        return await db.Set<Product>().AsNoTracking()
            .Where(x => x.PrimaryCategoryId != null && ids.Contains(x.PrimaryCategoryId.Value) || db.Set<ProductCategory>().Any(link => link.ProductId == x.Id && ids.Contains(link.CategoryId)))
            .GroupBy(x => x.ProductTypeId).OrderByDescending(x => x.Count()).ThenBy(x => x.Key).Select(x => (Guid?)x.Key).FirstOrDefaultAsync(ct);
    }
    public async Task MoveProductsAsync(Guid categoryId, Guid? replacementId, CancellationToken ct)
    {
        var now = clock.UtcNow.UtcDateTime;
        await db.Database.ExecuteSqlInterpolatedAsync($"UPDATE catalog.products p SET primary_category_id = CASE WHEN p.primary_category_id = {categoryId} THEN {replacementId}::uuid ELSE p.primary_category_id END, updated_at = {now} WHERE p.primary_category_id = {categoryId} OR EXISTS (SELECT 1 FROM catalog.product_categories pc WHERE pc.product_id = p.id AND pc.category_id = {categoryId})", ct);
        if (replacementId is { } target)
            await db.Database.ExecuteSqlInterpolatedAsync($"INSERT INTO catalog.product_categories (product_id, category_id) SELECT product_id, {target} FROM catalog.product_categories WHERE category_id = {categoryId} ON CONFLICT DO NOTHING", ct);
        await db.Database.ExecuteSqlInterpolatedAsync($"DELETE FROM catalog.product_categories WHERE category_id = {categoryId}", ct);
    }
    private static string LinkType(CatalogKind kind) => kind switch
    {
        CatalogKind.Category => "category",
        CatalogKind.Material => "material",
        CatalogKind.Artisan => "artisan",
        _ => throw new ArgumentOutOfRangeException(nameof(kind))
    };
    // The editorial write lock of ContentWriter. Taken before any catalog lock, as an article save takes it first too,
    // so no article can start linking to a row that is being deleted.
    public Task LockArticleLinksAsync(CancellationToken ct)
        => db.Database.ExecuteSqlRawAsync("SELECT pg_advisory_xact_lock(8104, 101)", ct);
    public async Task<IReadOnlyList<string>> MoveArticleLinksAsync(CatalogKind kind, Guid id, Guid? replacementId, CancellationToken ct)
    {
        // article_links is polymorphic, so no foreign key clears it when the target goes.
        var type = LinkType(kind);
        var slugs = await db.Set<Article>().AsNoTracking()
            .Where(x => x.Status == "published" && db.Set<ArticleLink>().Any(link => link.ArticleId == x.Id && link.TargetType == type && link.TargetId == id))
            .Select(x => x.Slug).ToArrayAsync(ct);
        if (replacementId is { } target)
            await db.Database.ExecuteSqlInterpolatedAsync($"INSERT INTO content.article_links (article_id, target_type, target_id, sort_order) SELECT article_id, target_type, {target}, sort_order FROM content.article_links WHERE target_type = {type} AND target_id = {id} ON CONFLICT DO NOTHING", ct);
        await db.Database.ExecuteSqlInterpolatedAsync($"DELETE FROM content.article_links WHERE target_type = {type} AND target_id = {id}", ct);
        return slugs;
    }
    public void Remove(CatalogKind kind, CatalogEntry entry, Guid? replacementId, int movedProducts)
    {
        var row = pending[(kind, entry.Id)].Row;
        pending.Remove((kind, entry.Id));
        db.Remove(row); // the [Audited] interceptor records the deleted row itself
        if (movedProducts == 0) return;
        db.AuditLogs.Add(new AuditLog
        {
            Id = Guid.CreateVersion7(),
            EntityType = "catalog.categories",
            EntityId = entry.Id,
            Action = "state_change",
            ActorType = audit.ActorType,
            ActorId = audit.ActorId,
            OccurredAt = clock.UtcNow.UtcDateTime,
            CorrelationId = audit.CorrelationId,
            Changes = JsonSerializer.Serialize(new { deleted_with_products = true, moved_products = movedProducts, replacement_id = replacementId })
        });
    }
    public void NoindexReason(Guid id, CatalogKind kind, string reason)
    {
        // Retain the actual reason, protected by the existing key repository/certificate.
        // Free text can contain PII; the ordinary audit response must not expose it in plaintext.
        db.AuditLogs.Add(new AuditLog
        {
            Id = Guid.CreateVersion7(),
            EntityType = "catalog." + (kind == CatalogKind.Category ? "categories" : "collections"),
            EntityId = id,
            Action = "state_change",
            ActorType = audit.ActorType,
            ActorId = audit.ActorId,
            OccurredAt = clock.UtcNow.UtcDateTime,
            CorrelationId = audit.CorrelationId,
            Changes = JsonSerializer.Serialize(new
            {
                robots_noindex = true,
                reason = protection.CreateProtector("teapremium.catalog.noindex-reason.v1").Protect(reason),
                reason_format = "data_protection_v1"
            })
        });
    }
    public async Task FlushAsync(CancellationToken ct)
    {
        try { await db.SaveChangesAsync(ct); }
        catch (DbUpdateConcurrencyException) { throw new CatalogPersistenceException(new("concurrency_conflict", "Dữ liệu đã thay đổi.", ErrorType.Conflict)); }
        catch (DbUpdateException exception) when (exception.InnerException is PostgresException { SqlState: "23505" or "23503" or "23514" })
        {
            var state = ((PostgresException)exception.InnerException).SqlState;
            throw new CatalogPersistenceException(new(state == "23505" ? "catalog_unique_conflict" : "validation_failed", "Dữ liệu không hợp lệ hoặc đã tồn tại.", state == "23505" ? ErrorType.Conflict : ErrorType.Validation));
        }
        foreach (var (row, entry) in pending.Values) entry.Version = row.Version;
    }
}
