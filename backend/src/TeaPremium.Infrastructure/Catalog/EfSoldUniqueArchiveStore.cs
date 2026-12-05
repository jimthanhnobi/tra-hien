using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Outbox;
using TeaPremium.Application.Time;
using TeaPremium.Domain.Catalog;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.Infrastructure.Catalog;

// BR-SEO-21 / BR-SEO-22 / AC-P3-12:
// Executes inside an independent IUnitOfWork transaction per product, following the shared Catalog/Content lock order:
// reference SHARE + product routing lock (8104, 4) -> product FOR NO KEY UPDATE -> target FOR SHARE NOWAIT
// -> redirect graph lock (8104, 100) -> writes + system audit + StorefrontInvalidate.
public sealed class EfSoldUniqueArchiveStore(
    AppDbContext db,
    ICatalogStore routing,
    IOutboxWriter outbox,
    IClock clock) : ISoldUniqueArchiveStore
{
    private sealed record TargetCandidate(string Kind, Guid? EntityId, string Path);

    public async Task<ArchiveSoldUniqueProductOutcome> ArchiveIfEligibleAsync(
        Guid productId,
        int keepDays,
        CancellationToken ct)
    {
        if (db.Database.CurrentTransaction is null)
            throw new InvalidOperationException("Sold-unique archive requires an active transaction.");

        // 1. Acquire reference SHARE + product routing lock matching EfProductStore.LockAsync(true).
        await db.Database.ExecuteSqlRawAsync(
            "LOCK TABLE catalog.product_types, catalog.attribute_definitions, catalog.attribute_options, catalog.materials IN SHARE MODE",
            ct);
        await db.Database.ExecuteSqlRawAsync("SELECT pg_advisory_xact_lock(8104,4)", ct);

        // 2. Lock product row and re-verify eligibility under lock.
        var product = await EfProductStore.LockProductAsync(db, productId, ct);
        var nowUtc = clock.UtcNow.UtcDateTime;
        if (product is null || !SoldUniqueLifecycleRules.IsEligibleForArchive(
                product.Status,
                product.SoldOutAt,
                product.SeoKeepAfterSold,
                nowUtc,
                keepDays))
        {
            return new ArchiveSoldUniqueProductOutcome(productId, ArchiveSoldUniqueProductStatus.Skipped);
        }

        // 3. Resolve and protect BR-SEO-22 fallback target BEFORE acquiring redirect graph lock.
        // Priority: published artisan -> published material -> visible primary category (visible ancestor chain) -> "/".
        TargetCandidate candidate;
        try
        {
            candidate = await ResolveAndProtectFallbackTargetAsync(product, ct);
        }
        catch (PostgresException ex) when (ex.SqlState == PostgresErrorCodes.LockNotAvailable)
        {
            return new ArchiveSoldUniqueProductOutcome(productId, ArchiveSoldUniqueProductStatus.Conflict);
        }
        catch (InvalidOperationException ex) when (ex.InnerException is PostgresException { SqlState: PostgresErrorCodes.LockNotAvailable })
        {
            return new ArchiveSoldUniqueProductOutcome(productId, ArchiveSoldUniqueProductStatus.Conflict);
        }

        // 4. Acquire shared redirect graph lock (8104, 100), re-verify target, collapse chains and guard cycles.
        var sourcePath = "/san-pham/" + product.Slug;
        var graph = await routing.RedirectsAsync(ct);

        var targetPath = await ResolveFinalTargetUnderGraphLockAsync(graph, sourcePath, candidate, ct);
        var next = TaxonomyRules.Redirects(graph, sourcePath, targetPath);

        if (next.Any(x => string.Equals(x.Key, x.Value, StringComparison.Ordinal) || next.ContainsKey(x.Value)))
        {
            targetPath = "/";
            next = TaxonomyRules.Redirects(graph, sourcePath, targetPath);
        }

        await routing.SaveRedirectsAsync(graph, next, ct);

        // 5. Archive product and record system audit row.
        var beforeStatus = product.Status;
        var beforeRedirect = product.ArchivedRedirectPath;
        product.Status = "archived";
        product.ArchivedRedirectPath = targetPath;
        product.UpdatedAt = nowUtc;

        db.AuditLogs.Add(new AuditLog
        {
            Id = Guid.CreateVersion7(),
            OccurredAt = nowUtc,
            ActorType = "system",
            ActorId = null,
            EntityType = "catalog.products",
            EntityId = product.Id,
            EntityKey = null,
            Action = "state_change",
            CorrelationId = null,
            Changes = JsonSerializer.Serialize(new
            {
                status = new { before = beforeStatus, after = "archived" },
                archived_redirect_path = new { before = beforeRedirect, after = targetPath },
                sold_out_at = product.SoldOutAt,
                keep_days = keepDays,
                trigger = "archive_sold_unique_job"
            })
        });

        // 6. Emit StorefrontInvalidate covering redirects, product, catalog, sitemap, feed, and related taxonomies.
        var categorySlugs = await (
            from link in db.Set<ProductCategory>().AsNoTracking()
            join cat in db.Set<Category>().AsNoTracking() on link.CategoryId equals cat.Id
            where link.ProductId == product.Id
            select cat.Slug).ToArrayAsync(ct);

        var extraTags = new List<string>();
        if (product.ArtisanId is { } artisanId)
        {
            var artisanSlug = await db.Set<Artisan>().AsNoTracking()
                .Where(a => a.Id == artisanId)
                .Select(a => a.Slug)
                .SingleOrDefaultAsync(ct);
            if (!string.IsNullOrWhiteSpace(artisanSlug))
                extraTags.Add("artisan:" + artisanSlug);
        }

        if (product.MaterialId is { } materialId)
        {
            var materialSlug = await db.Set<Material>().AsNoTracking()
                .Where(m => m.Id == materialId)
                .Select(m => m.Slug)
                .SingleOrDefaultAsync(ct);
            if (!string.IsNullOrWhiteSpace(materialSlug))
                extraTags.Add("material:" + materialSlug);
        }

        ProductInvalidation.Enqueue(
            outbox,
            product.Slug,
            categorySlugs,
            includeRedirects: true,
            extraTags: extraTags);

        await db.SaveChangesAsync(ct);
        return new ArchiveSoldUniqueProductOutcome(product.Id, ArchiveSoldUniqueProductStatus.Archived, targetPath);
    }

    private async Task<TargetCandidate> ResolveAndProtectFallbackTargetAsync(Product product, CancellationToken ct)
    {
        if (product.ArtisanId is { } artisanId)
        {
            var slugs = await db.Database.SqlQueryRaw<string>(
                "SELECT slug AS \"Value\" FROM catalog.artisans WHERE id = @id AND status = 'published' FOR SHARE NOWAIT",
                new NpgsqlParameter("id", artisanId)).ToArrayAsync(ct);
            if (slugs.Length == 1 && TaxonomyRules.ValidSlug(slugs[0]))
                return new TargetCandidate("artisan", artisanId, "/nghe-nhan/" + slugs[0]);
        }

        if (product.MaterialId is { } materialId)
        {
            // catalog.materials already has table SHARE lock acquired at step 1.
            var slug = await db.Set<Material>().AsNoTracking()
                .Where(m => m.Id == materialId && m.Status == "published")
                .Select(m => m.Slug)
                .SingleOrDefaultAsync(ct);
            if (slug is not null && TaxonomyRules.ValidSlug(slug))
                return new TargetCandidate("material", materialId, "/chat-lieu/" + slug);
        }

        if (product.PrimaryCategoryId is { } categoryId)
        {
            var slugs = await db.Database.SqlQueryRaw<string>("""
                SELECT c.slug AS "Value"
                FROM catalog.categories c
                WHERE c.id = @id
                  AND c.status = 'visible'
                  AND (c.parent_id IS NULL OR EXISTS (
                    SELECT 1 FROM catalog.categories p
                    WHERE p.id = c.parent_id AND p.status = 'visible'
                      AND (p.parent_id IS NULL OR EXISTS (
                        SELECT 1 FROM catalog.categories gp
                        WHERE gp.id = p.parent_id AND gp.status = 'visible' AND gp.parent_id IS NULL
                      ))
                  ))
                FOR SHARE NOWAIT
                """, new NpgsqlParameter("id", categoryId)).ToArrayAsync(ct);
            if (slugs.Length == 1 && TaxonomyRules.ValidSlug(slugs[0]))
                return new TargetCandidate("category", categoryId, "/danh-muc/" + slugs[0]);
        }

        return new TargetCandidate("home", null, "/");
    }

    private async Task<string> ResolveFinalTargetUnderGraphLockAsync(
        IReadOnlyDictionary<string, string> graph,
        string sourcePath,
        TargetCandidate candidate,
        CancellationToken ct)
    {
        if (candidate.Kind == "home")
            return "/";

        // Re-verify destination stays public without taking any new row lock under graph lock.
        var stillPublic = candidate.Kind switch
        {
            "artisan" => await db.Set<Artisan>().AsNoTracking()
                .AnyAsync(a => a.Id == candidate.EntityId && a.Status == "published" && ("/nghe-nhan/" + a.Slug) == candidate.Path, ct),
            "material" => await db.Set<Material>().AsNoTracking()
                .AnyAsync(m => m.Id == candidate.EntityId && m.Status == "published" && ("/chat-lieu/" + m.Slug) == candidate.Path, ct),
            "category" => await db.Database.SqlQueryRaw<int>("""
                SELECT 1 AS "Value"
                FROM catalog.categories c
                WHERE c.id = @id
                  AND c.status = 'visible'
                  AND ('/danh-muc/' || c.slug) = @path
                  AND (c.parent_id IS NULL OR EXISTS (
                    SELECT 1 FROM catalog.categories p
                    WHERE p.id = c.parent_id AND p.status = 'visible'
                      AND (p.parent_id IS NULL OR EXISTS (
                        SELECT 1 FROM catalog.categories gp
                        WHERE gp.id = p.parent_id AND gp.status = 'visible' AND gp.parent_id IS NULL
                      ))
                  ))
                """,
                new NpgsqlParameter("id", candidate.EntityId!.Value),
                new NpgsqlParameter("path", candidate.Path)).AnyAsync(ct),
            _ => false
        };

        if (!stillPublic)
            return "/";

        // Follow any existing redirect chain safely to a leaf, guarding against cycles or self-target.
        var current = candidate.Path;
        var seen = new HashSet<string>(StringComparer.Ordinal) { sourcePath };
        while (true)
        {
            if (!seen.Add(current))
                return "/";
            if (!graph.TryGetValue(current, out var next))
                return current;
            current = next;
        }
    }
}
