using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Outbox;
using TeaPremium.Domain.Catalog;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.Infrastructure.Catalog;

/// <summary>
/// GAP-P5-11 / G20 cross-module privacy implementation owned by Catalog.
/// Strictly respects CrmModuleBoundaryRule (Infrastructure.Crm never touches catalog.* entities).
/// </summary>
public sealed class EfReviewCustomerPrivacyPort(
    AppDbContext db,
    IOutboxWriter outbox) : IReviewCustomerPrivacyPort
{
    public async Task<int> ReassignCustomerReviewsAsync(
        Guid sourceCustomerId,
        Guid targetCustomerId,
        CancellationToken ct)
    {
        if (db.Database.CurrentTransaction is null)
        {
            throw new InvalidOperationException("Review customer reassignment requires an active command transaction.");
        }

        var reviews = await db.Set<ProductReview>()
            .FromSqlInterpolated($"SELECT * FROM catalog.product_reviews WHERE customer_id = {sourceCustomerId} ORDER BY id ASC FOR UPDATE")
            .ToArrayAsync(ct);

        if (reviews.Length == 0)
        {
            return 0;
        }

        foreach (var review in reviews)
        {
            review.CustomerId = targetCustomerId;
        }

        await db.SaveChangesAsync(ct);
        return reviews.Length;
    }

    public async Task<ReviewCustomerEraseResult> AnonymizeCustomerReviewsAsync(
        IReadOnlyList<Guid> customerIds,
        CancellationToken ct)
    {
        if (db.Database.CurrentTransaction is null)
        {
            throw new InvalidOperationException("Review customer anonymization requires an active command transaction.");
        }

        if (customerIds.Count == 0)
        {
            return new ReviewCustomerEraseResult(0, 0, 0);
        }

        var ids = customerIds.Distinct().ToArray();
        var reviews = await db.Set<ProductReview>()
            .FromSqlInterpolated($"SELECT * FROM catalog.product_reviews WHERE customer_id = ANY({ids}) ORDER BY id ASC FOR UPDATE")
            .ToArrayAsync(ct);

        if (reviews.Length == 0)
        {
            return new ReviewCustomerEraseResult(0, 0, 0);
        }

        // G20 / GAP-P5-11: anonymize display_name, preserve approved text content and rating for aggregateRating.
        foreach (var review in reviews)
        {
            review.DisplayName = ProductReviewRules.AnonymizedDisplayName;
        }

        var reviewIds = reviews.Select(r => r.Id).ToArray();
        var mediaRows = await db.Set<ReviewMedia>()
            .Where(m => reviewIds.Contains(m.ReviewId))
            .ToArrayAsync(ct);

        if (mediaRows.Length > 0)
        {
            db.Set<ReviewMedia>().RemoveRange(mediaRows);
        }

        await db.SaveChangesAsync(ct);

        // Emit StorefrontInvalidate(["product:{slug}"]) in the same transaction for all affected products.
        var affectedProductIds = reviews.Select(r => r.ProductId).Distinct().ToArray();
        var slugs = await db.Set<Product>().AsNoTracking()
            .Where(p => affectedProductIds.Contains(p.Id))
            .Select(p => p.Slug)
            .Distinct()
            .ToArrayAsync(ct);

        if (slugs.Length > 0)
        {
            var tags = slugs.Select(slug => $"product:{slug}").ToArray();
            foreach (var batch in tags.Chunk(200))
            {
                outbox.Enqueue(StorefrontInvalidate.Message, JsonSerializer.Serialize(new StorefrontInvalidate(batch)));
            }
        }

        return new ReviewCustomerEraseResult(
            AnonymizedReviewsCount: reviews.Length,
            RemovedMediaCount: mediaRows.Length,
            InvalidatedProductsCount: slugs.Length);
    }
}
