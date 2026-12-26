using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Media;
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
        // Same lock as review submission, taken first: a review being sent right now is either seen below or waits and is stored under the anonymised name.
        var lineIds = await db.Database.SqlQuery<Guid>($"""
            SELECT l.id AS "Value" FROM sales.order_lines l JOIN sales.orders o ON o.id = l.order_id
            WHERE o.customer_id = ANY({ids}) ORDER BY l.id FOR UPDATE OF l
            """).ToArrayAsync(ct);
        var reviews = await db.Set<ProductReview>()
            .FromSqlInterpolated($"SELECT * FROM catalog.product_reviews WHERE customer_id = ANY({ids}) ORDER BY id ASC FOR UPDATE")
            .ToArrayAsync(ct);

        if (reviews.Length == 0)
        {
            await DeleteReviewPhotosAsync(lineIds, ct); // Photos may have been uploaded without ever sending the review.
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
        await DeleteReviewPhotosAsync(lineIds, ct);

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

    // Unlinking a photo leaves it public at its URL, so the asset rows go now and the files right after commit.
    private async Task DeleteReviewPhotosAsync(Guid[] lineIds, CancellationToken ct)
    {
        if (lineIds.Length == 0) return;

        // Uploads in progress wait here or fail afterwards. 'failed' also makes UploadCleanup remove the private original.
        var sessions = await db.Set<UploadSession>().FromSqlInterpolated($"""
            SELECT * FROM media.upload_sessions
            WHERE purpose = {ProductReviewRules.MediaPurpose} AND created_by = ANY({lineIds}) ORDER BY id FOR UPDATE
            """).ToArrayAsync(ct);
        foreach (var session in sessions)
        {
            session.OriginalName = "erased";
            session.AssetId = null;
            if (session.Status is "pending" or "completed")
            {
                session.Status = "failed";
                session.CompletedAt = null;
            }
        }

        await db.SaveChangesAsync(ct);

        var assets = await db.Set<MediaAsset>()
            .Where(x => x.Purpose == ProductReviewRules.MediaPurpose && x.CreatedBy != null && lineIds.Contains(x.CreatedBy.Value))
            .ToArrayAsync(ct);
        if (assets.Length == 0) return;
        db.RemoveRange(assets);
        await db.SaveChangesAsync(ct);
        foreach (var keys in assets.Select(x => x.StorageKey).Chunk(200))
            outbox.Enqueue(DeleteMediaFiles.Message, JsonSerializer.Serialize(new DeleteMediaFiles(ProductReviewRules.MediaPurpose, keys)));
    }
}
