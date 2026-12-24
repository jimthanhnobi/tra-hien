using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Media;
using TeaPremium.Application.Notifications;
using TeaPremium.Application.Outbox;
using TeaPremium.Application.Results;
using TeaPremium.Application.Time;
using TeaPremium.Domain.Catalog;
using TeaPremium.Domain.Orders;
using TeaPremium.Infrastructure.Media;
using TeaPremium.Infrastructure.Notifications;
using TeaPremium.Infrastructure.Persistence;
using OrderRow = TeaPremium.Infrastructure.Persistence.Order;

namespace TeaPremium.Infrastructure.Catalog;

public sealed class EfProductReviewStore(
    AppDbContext db,
    IReviewRequestTokenService tokenService,
    IServiceProvider services,
    IMediaContentValidator mediaValidator,
    IOutboxWriter outbox,
    NotificationOptions notificationOptions,
    IClock clock) : IProductReviewStore
{
    private IMediaStorage Storage => services.GetRequiredService<IMediaStorage>();
    public async Task<Result<StoreProductReviewsView>> ListStoreProductReviewsAsync(
        GetStoreProductReviewsQuery query,
        CancellationToken ct)
    {
        var product = await db.Set<Product>().AsNoTracking()
            .Where(p => p.Slug == query.ProductSlug && p.Status == "active")
            .Select(p => new { p.Id, p.Name })
            .SingleOrDefaultAsync(ct);

        if (product is null)
        {
            return Result.Failure<StoreProductReviewsView>(NotFoundError("not_found", "Không tìm thấy sản phẩm."));
        }

        var approvedQuery = db.Set<ProductReview>().AsNoTracking()
            .Where(r => r.ProductId == product.Id && r.Status == ProductReviewRules.StatusApproved);

        var stats = await approvedQuery
            .GroupBy(_ => 1)
            .Select(g => new { Count = g.Count(), Sum = g.Sum(x => (long)x.Rating) })
            .SingleOrDefaultAsync(ct);

        var totalCount = stats?.Count ?? 0;
        decimal? average = totalCount > 0
            ? Math.Round((decimal)stats!.Sum / totalCount, 2, MidpointRounding.AwayFromZero)
            : null;

        var rows = await approvedQuery
            .OrderByDescending(r => r.CreatedAt)
            .ThenByDescending(r => r.Id)
            .Skip(checked((query.Page - 1) * query.PageSize))
            .Take(query.PageSize)
            .Select(r => new
            {
                r.Id,
                r.Rating,
                r.Content,
                r.DisplayName,
                r.CreatedAt
            })
            .ToArrayAsync(ct);

        var mediaByReview = await LoadReviewMediaMapAsync(rows.Select(r => r.Id).ToArray(), product.Name, ct);

        var items = rows.Select(r => new StoreProductReviewItem(
            r.Id,
            r.Rating,
            r.Content,
            r.DisplayName,
            VerifiedPurchase: true,
            new DateTimeOffset(DateTime.SpecifyKind(r.CreatedAt, DateTimeKind.Utc)),
            mediaByReview.GetValueOrDefault(r.Id) ?? [])).ToArray();

        return Result.Success(new StoreProductReviewsView(
            new StoreReviewAggregate(totalCount, average),
            items,
            query.Page,
            query.PageSize,
            totalCount));
    }

    public async Task<Result<StoreReviewRequestView>> GetReviewRequestAsync(
        GetStoreReviewRequestQuery query,
        CancellationToken ct)
    {
        if (!tokenService.TryValidateToken(query.Token, out var payload))
        {
            return Result.Failure<StoreReviewRequestView>(InvalidTokenError());
        }

        var row = await (
            from ol in db.Set<OrderLine>().AsNoTracking()
            join o in db.Set<OrderRow>().AsNoTracking() on ol.OrderId equals o.Id
            join p in db.Set<Product>().AsNoTracking() on ol.ProductId equals p.Id
            where ol.Id == payload.OrderLineId && o.Id == payload.OrderId && p.Id == payload.ProductId
            select new
            {
                ol.Id,
                ol.ProductId,
                ol.ProductName,
                ol.VariantName,
                ol.Quantity,
                ol.ReturnedQuantity,
                OrderCode = o.Code,
                OrderStatus = o.Status,
                o.IsBackfilled,
                o.DeliveredAt,
                ProductSlug = p.Slug
            })
            .SingleOrDefaultAsync(ct);

        if (row is null
            || row.OrderStatus != OrderStatus.Delivered
            || row.DeliveredAt is null
            || row.IsBackfilled
            || row.ReturnedQuantity >= row.Quantity)
        {
            return Result.Failure<StoreReviewRequestView>(NotEligibleError());
        }

        var alreadySubmitted = await db.Set<ProductReview>().AsNoTracking()
            .AnyAsync(r => r.OrderLineId == row.Id, ct);

        var coverAsset = await (
            from pm in db.Set<ProductMedia>().AsNoTracking()
            join a in db.Set<MediaAsset>().AsNoTracking() on pm.AssetId equals a.Id
            where pm.ProductId == row.ProductId
            orderby pm.IsCover descending, pm.SortOrder, pm.Id
            select new { a.StorageKey, a.Purpose })
            .FirstOrDefaultAsync(ct);

        string? productImageUrl = null;
        if (coverAsset is not null)
        {
            productImageUrl = await Storage.AssetUrlAsync(
                coverAsset.StorageKey,
                coverAsset.Purpose,
                clock.UtcNow.AddMinutes(10),
                ct);
        }

        return Result.Success(new StoreReviewRequestView(
            row.Id,
            row.OrderCode,
            row.ProductName,
            row.ProductSlug,
            row.VariantName,
            productImageUrl,
            new DateTimeOffset(DateTime.SpecifyKind(row.DeliveredAt.Value, DateTimeKind.Utc)),
            payload.ExpiresAtUtc,
            alreadySubmitted,
            ProductReviewRules.MaxMediaCount,
            ProductReviewRules.MaxMediaBytes));
    }

    public async Task<Result<UploadIntent>> CreateReviewUploadIntentAsync(
        CreateReviewUploadIntentCommand command,
        CancellationToken ct)
    {
        if (!tokenService.TryValidateToken(command.Token, out var payload))
        {
            return Result.Failure<UploadIntent>(InvalidTokenError());
        }

        if (!ProductReviewRules.IsAllowedMedia(command.MimeType, command.ByteSize))
        {
            return Result.Failure<UploadIntent>(Error.BusinessRule(
                "review_media_invalid",
                "Chỉ chấp nhận ảnh JPEG, PNG, WebP hoặc AVIF tối đa 5 MiB."));
        }

        var eligibility = await VerifyEligibleOrderLineForWriteAsync(payload, ct);
        if (!eligibility.IsSuccess)
        {
            return Result.Failure<UploadIntent>(eligibility.Error);
        }

        var completedCount = await db.Set<MediaAsset>().AsNoTracking()
            .CountAsync(a => a.Purpose == ProductReviewRules.MediaPurpose && a.CreatedBy == payload.OrderLineId, ct);
        if (completedCount >= ProductReviewRules.MaxMediaCount)
        {
            return Result.Failure<UploadIntent>(Error.BusinessRule(
                "review_media_limit_exceeded",
                "Mỗi đánh giá chỉ được tải lên tối đa 3 ảnh."));
        }

        var sessionCount = await db.Set<UploadSession>().AsNoTracking()
            .CountAsync(s => s.Purpose == ProductReviewRules.MediaPurpose && s.CreatedBy == payload.OrderLineId, ct);
        if (sessionCount >= ProductReviewRules.MaxUploadSessionsPerOrderLine)
        {
            return Result.Failure<UploadIntent>(Error.BusinessRule(
                "review_media_limit_exceeded",
                "Đã vượt quá số lượt tải ảnh cho phép cho đánh giá này."));
        }

        var id = Guid.CreateVersion7();
        var now = clock.UtcNow;
        var slug = SanitizeSlugHint(eligibility.Value.ProductSlug);
        var suffix = RandomNumberGenerator.GetString("abcdefghijklmnopqrstuvwxyz0123456789", 6);
        var extension = command.MimeType switch
        {
            "image/jpeg" => "jpg",
            "image/png" => "png",
            "image/webp" => "webp",
            "image/avif" => "avif",
            _ => throw new InvalidOperationException("Unvalidated review image mime type.")
        };
        var key = $"{ProductReviewRules.MediaPurpose}/{slug}/{slug}-{suffix}.{extension}";

        var session = new UploadSession
        {
            Id = id,
            StorageKey = key,
            OriginalName = command.FileName,
            MimeType = command.MimeType,
            ExpectedBytes = command.ByteSize,
            Purpose = ProductReviewRules.MediaPurpose,
            Status = "pending",
            CreatedBy = payload.OrderLineId,
            CreatedAt = now.UtcDateTime,
            ExpiresAt = now.AddMinutes(10).UtcDateTime
        };

        db.Set<UploadSession>().Add(session);
        await db.SaveChangesAsync(ct);

        var url = await Storage.PresignPutAsync(MediaKeys.Staging(session), session.MimeType, session.ExpiresAt, ct);
        return Result.Success(new UploadIntent(
            id,
            url,
            new Dictionary<string, string>(StringComparer.Ordinal) { ["Content-Type"] = session.MimeType },
            session.ExpiresAt));
    }

    public async Task<Result<AssetView>> CompleteReviewUploadIntentAsync(
        CompleteReviewUploadIntentCommand command,
        CancellationToken ct)
    {
        if (!tokenService.TryValidateToken(command.Token, out var payload))
        {
            return Result.Failure<AssetView>(InvalidTokenError());
        }

        var session = await db.Set<UploadSession>()
            .FromSqlInterpolated($"SELECT * FROM media.upload_sessions WHERE id = {command.UploadId} FOR UPDATE")
            .SingleOrDefaultAsync(ct);

        if (session is null)
        {
            var existingAsset = await db.Set<MediaAsset>().AsNoTracking()
                .SingleOrDefaultAsync(a => a.Id == command.UploadId, ct);
            if (existingAsset is null)
            {
                return Result.Failure<AssetView>(NotFoundError("media_not_found", "Không tìm thấy phiên tải ảnh."));
            }

            if (existingAsset.Purpose != ProductReviewRules.MediaPurpose || existingAsset.CreatedBy != payload.OrderLineId)
            {
                return Result.Failure<AssetView>(new("forbidden", "Không có quyền truy cập ảnh đánh giá này.", ErrorType.Forbidden));
            }

            return Result.Success(await ToAssetViewAsync(existingAsset, ct));
        }

        if (session.Purpose != ProductReviewRules.MediaPurpose || session.CreatedBy != payload.OrderLineId)
        {
            return Result.Failure<AssetView>(new("forbidden", "Không có quyền truy cập ảnh đánh giá này.", ErrorType.Forbidden));
        }

        if (session.Status == "completed")
        {
            var existingAsset = await db.Set<MediaAsset>().SingleAsync(a => a.Id == session.AssetId, ct);
            return Result.Success(await ToAssetViewAsync(existingAsset, ct));
        }

        var eligibility = await VerifyEligibleOrderLineForWriteAsync(payload, ct);
        if (!eligibility.IsSuccess)
        {
            return Result.Failure<AssetView>(eligibility.Error);
        }

        if (session.Status != "pending" || clock.UtcNow.UtcDateTime >= session.ExpiresAt)
        {
            return Result.Failure<AssetView>(Error.BusinessRule("upload_expired", "Phiên tải ảnh đã hết hạn."));
        }

        if (!ProductReviewRules.IsAllowedMedia(session.MimeType, session.ExpectedBytes))
        {
            return Result.Failure<AssetView>(Error.BusinessRule("upload_content_invalid", "Định dạng hoặc dung lượng ảnh không hợp lệ."));
        }

        var completedCount = await db.Set<MediaAsset>().AsNoTracking()
            .CountAsync(a => a.Purpose == ProductReviewRules.MediaPurpose && a.CreatedBy == payload.OrderLineId, ct);
        if (completedCount >= ProductReviewRules.MaxMediaCount)
        {
            return Result.Failure<AssetView>(Error.BusinessRule("review_media_limit_exceeded", "Mỗi đánh giá chỉ được tải lên tối đa 3 ảnh."));
        }

        var content = await Storage.ReadStagingAsync(MediaKeys.Staging(session), session.ExpectedBytes, session.MimeType, ct);
        if (content is null)
        {
            return Result.Failure<AssetView>(NotFoundError("media_not_found", "Không tìm thấy tệp ảnh đã tải lên."));
        }

        if (content.Bytes.LongLength != session.ExpectedBytes || content.MimeType != session.MimeType)
        {
            return Result.Failure<AssetView>(Error.BusinessRule("upload_content_mismatch", "Tệp tải lên không khớp với khai báo."));
        }

        // Phone photos carry GPS position, device and time. Clean first, then validate exactly what will be published.
        var published = ImageMetadataSanitizer.Sanitize(content);
        var dimensions = published is null ? null : await mediaValidator.ValidateAsync(published, ct);
        if (published is null || dimensions is null)
        {
            return Result.Failure<AssetView>(Error.BusinessRule("upload_content_invalid", "Nội dung tệp không phải ảnh hợp lệ."));
        }

        await Storage.WriteAssetAsync(session.StorageKey, session.Purpose, published, ct);

        var nowUtc = clock.UtcNow.UtcDateTime;
        var asset = new MediaAsset
        {
            Id = session.Id,
            StorageKey = session.StorageKey,
            MimeType = session.MimeType,
            ByteSize = published.Bytes.LongLength,
            Width = dimensions.Width,
            Height = dimensions.Height,
            ChecksumSha256 = Convert.ToHexStringLower(SHA256.HashData(published.Bytes)),
            Purpose = session.Purpose,
            CreatedBy = session.CreatedBy,
            CreatedAt = nowUtc
        };

        db.Set<MediaAsset>().Add(asset);
        session.Status = "completed";
        session.CompletedAt = nowUtc;
        session.AssetId = asset.Id;
        await db.SaveChangesAsync(ct);
        await db.Entry(asset).ReloadAsync(ct);

        return Result.Success(await ToAssetViewAsync(asset, ct));
    }

    public async Task<Result<SubmittedProductReviewView>> SubmitReviewAsync(
        SubmitProductReviewCommand command,
        CancellationToken ct)
    {
        if (!tokenService.TryValidateToken(command.Token, out var payload))
        {
            return Result.Failure<SubmittedProductReviewView>(InvalidTokenError());
        }

        // Lock order_line FOR UPDATE to serialize concurrent submissions for the same order line.
        var orderLine = await db.Set<OrderLine>()
            .FromSqlInterpolated($"SELECT * FROM sales.order_lines WHERE id = {payload.OrderLineId} FOR UPDATE")
            .SingleOrDefaultAsync(ct);

        if (orderLine is null || orderLine.OrderId != payload.OrderId || orderLine.ProductId != payload.ProductId)
        {
            return Result.Failure<SubmittedProductReviewView>(NotEligibleError());
        }

        var order = await db.Set<OrderRow>().AsNoTracking()
            .Where(o => o.Id == orderLine.OrderId)
            .Select(o => new { o.Id, o.CustomerId, o.Status, o.IsBackfilled, o.ContactName })
            .SingleOrDefaultAsync(ct);

        if (order is null
            || order.Status != OrderStatus.Delivered
            || order.IsBackfilled
            || orderLine.ReturnedQuantity >= orderLine.Quantity)
        {
            return Result.Failure<SubmittedProductReviewView>(NotEligibleError());
        }

        var alreadyExists = await db.Set<ProductReview>().AsNoTracking()
            .AnyAsync(r => r.OrderLineId == orderLine.Id, ct);
        if (alreadyExists)
        {
            return Result.Failure<SubmittedProductReviewView>(AlreadySubmittedError());
        }

        var product = await db.Set<Product>().AsNoTracking()
            .Where(p => p.Id == orderLine.ProductId)
            .Select(p => new { p.Id, p.Slug })
            .SingleOrDefaultAsync(ct);
        if (product is null)
        {
            return Result.Failure<SubmittedProductReviewView>(NotEligibleError());
        }

        // Verify ownership of every submitted assetId against this exact order_line_id (anti-IDOR).
        var assetIds = command.AssetIds is { Count: > 0 } rawIds ? rawIds.ToArray() : [];
        if (assetIds.Length > 0)
        {
            var ownedAssets = await db.Set<MediaAsset>().AsNoTracking()
                .Where(a => assetIds.Contains(a.Id)
                    && a.Purpose == ProductReviewRules.MediaPurpose
                    && a.CreatedBy == orderLine.Id
                    && a.ByteSize > 0
                    && a.ByteSize <= ProductReviewRules.MaxMediaBytes)
                .Select(a => new { a.Id, a.MimeType })
                .ToArrayAsync(ct);

            if (ownedAssets.Length != assetIds.Length
                || ownedAssets.Any(a => !ProductReviewRules.AllowedImageMimeTypes.Contains(a.MimeType)))
            {
                return Result.Failure<SubmittedProductReviewView>(Error.BusinessRule(
                    "invalid_review_media",
                    "Ảnh đính kèm không hợp lệ hoặc không thuộc phiên đánh giá này."));
            }
        }

        var customer = await ResolveSurvivingCustomerAsync(order.CustomerId, ct);
        var effectiveCustomerId = customer?.Id ?? order.CustomerId;
        var isErased = customer is null || string.Equals(customer.Value.ContactStatus, "erased", StringComparison.Ordinal);
        var displayName = ProductReviewRules.FormatDisplayName(customer?.FullName ?? order.ContactName, isErased);

        var nowUtc = clock.UtcNow.UtcDateTime;
        var review = new ProductReview
        {
            Id = Guid.CreateVersion7(),
            ProductId = product.Id,
            OrderLineId = orderLine.Id,
            CustomerId = effectiveCustomerId,
            Rating = command.Rating,
            Content = command.Content.Trim(),
            DisplayName = displayName,
            Status = ProductReviewRules.StatusPending,
            RejectReason = null,
            CreatedAt = nowUtc,
            ModeratedBy = null,
            ModeratedAt = null
        };

        db.Set<ProductReview>().Add(review);
        foreach (var assetId in assetIds)
        {
            db.Set<ReviewMedia>().Add(new ReviewMedia
            {
                ReviewId = review.Id,
                AssetId = assetId
            });
        }

        try
        {
            await db.SaveChangesAsync(ct);
        }
        catch (DbUpdateException ex) when (ex.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation })
        {
            return Result.Failure<SubmittedProductReviewView>(AlreadySubmittedError());
        }

        return Result.Success(new SubmittedProductReviewView(
            review.Id,
            review.ProductId,
            product.Slug,
            review.Rating,
            review.DisplayName,
            review.Status,
            new DateTimeOffset(DateTime.SpecifyKind(review.CreatedAt, DateTimeKind.Utc)),
            assetIds.Length));
    }

    public async Task<Result<AdminProductReviewsPage>> ListAdminReviewsAsync(
        ListAdminReviewsQuery query,
        CancellationToken ct)
    {
        var baseQuery =
            from r in db.Set<ProductReview>().AsNoTracking()
            join p in db.Set<Product>().AsNoTracking() on r.ProductId equals p.Id
            join ol in db.Set<OrderLine>().AsNoTracking() on r.OrderLineId equals ol.Id
            join o in db.Set<OrderRow>().AsNoTracking() on ol.OrderId equals o.Id
            select new
            {
                r.Id,
                r.ProductId,
                ProductName = p.Name,
                ProductSlug = p.Slug,
                r.OrderLineId,
                OrderCode = o.Code,
                r.CustomerId,
                r.DisplayName,
                r.Rating,
                r.Content,
                r.Status,
                r.RejectReason,
                r.CreatedAt,
                r.ModeratedBy,
                r.ModeratedAt
            };

        if (!string.IsNullOrEmpty(query.Status))
        {
            baseQuery = baseQuery.Where(x => x.Status == query.Status);
        }

        if (query.ProductId is { } productId)
        {
            baseQuery = baseQuery.Where(x => x.ProductId == productId);
        }

        var total = await baseQuery.LongCountAsync(ct);
        var rows = await baseQuery
            .OrderByDescending(x => x.CreatedAt)
            .ThenByDescending(x => x.Id)
            .Skip(checked((query.Page - 1) * query.PageSize))
            .Take(query.PageSize)
            .ToArrayAsync(ct);

        var mediaByReview = await LoadReviewMediaMapAsync(rows.Select(r => r.Id).ToArray(), null, ct);

        var items = rows.Select(r => new AdminProductReviewItem(
            r.Id,
            r.ProductId,
            r.ProductName,
            r.ProductSlug,
            r.OrderLineId,
            r.OrderCode,
            r.CustomerId,
            r.DisplayName,
            r.Rating,
            r.Content,
            r.Status,
            r.RejectReason,
            new DateTimeOffset(DateTime.SpecifyKind(r.CreatedAt, DateTimeKind.Utc)),
            r.ModeratedBy,
            r.ModeratedAt.HasValue ? new DateTimeOffset(DateTime.SpecifyKind(r.ModeratedAt.Value, DateTimeKind.Utc)) : null,
            mediaByReview.GetValueOrDefault(r.Id) ?? [])).ToArray();

        return Result.Success(new AdminProductReviewsPage(items, query.Page, query.PageSize, total));
    }

    public async Task<Result<AdminProductReviewItem>> ApproveReviewAsync(
        ApproveProductReviewCommand command,
        CancellationToken ct)
    {
        var review = await db.Set<ProductReview>()
            .FromSqlInterpolated($"SELECT * FROM catalog.product_reviews WHERE id = {command.ReviewId} FOR UPDATE")
            .SingleOrDefaultAsync(ct);

        if (review is null)
        {
            return Result.Failure<AdminProductReviewItem>(NotFoundError("not_found", "Không tìm thấy đánh giá."));
        }

        var wasApproved = string.Equals(review.Status, ProductReviewRules.StatusApproved, StringComparison.Ordinal);
        review.Status = ProductReviewRules.StatusApproved;
        review.RejectReason = null;
        review.ModeratedBy = command.StaffId;
        review.ModeratedAt = clock.UtcNow.UtcDateTime;

        await db.SaveChangesAsync(ct);

        var detail = await LoadAdminReviewDetailAsync(review.Id, ct);
        if (!wasApproved)
        {
            EnqueueProductInvalidation(detail.ProductSlug);
        }

        return Result.Success(detail);
    }

    public async Task<Result<AdminProductReviewItem>> RejectReviewAsync(
        RejectProductReviewCommand command,
        CancellationToken ct)
    {
        var review = await db.Set<ProductReview>()
            .FromSqlInterpolated($"SELECT * FROM catalog.product_reviews WHERE id = {command.ReviewId} FOR UPDATE")
            .SingleOrDefaultAsync(ct);

        if (review is null)
        {
            return Result.Failure<AdminProductReviewItem>(NotFoundError("not_found", "Không tìm thấy đánh giá."));
        }

        var wasApproved = string.Equals(review.Status, ProductReviewRules.StatusApproved, StringComparison.Ordinal);
        review.Status = ProductReviewRules.StatusRejected;
        review.RejectReason = command.Reason.Trim();
        review.ModeratedBy = command.StaffId;
        review.ModeratedAt = clock.UtcNow.UtcDateTime;

        await db.SaveChangesAsync(ct);

        var detail = await LoadAdminReviewDetailAsync(review.Id, ct);
        if (wasApproved)
        {
            EnqueueProductInvalidation(detail.ProductSlug);
        }

        return Result.Success(detail);
    }

    public async Task<Result<OrderLineReviewLinkView>> CreateOrderLineReviewLinkAsync(
        CreateOrderLineReviewLinkCommand command,
        CancellationToken ct)
    {
        var orderLine = await db.Set<OrderLine>()
            .FromSqlInterpolated($"SELECT * FROM sales.order_lines WHERE id = {command.OrderLineId} FOR UPDATE")
            .SingleOrDefaultAsync(ct);

        if (orderLine is null)
        {
            return Result.Failure<OrderLineReviewLinkView>(NotFoundError("not_found", "Không tìm thấy dòng đơn hàng."));
        }

        var order = await db.Set<OrderRow>().AsNoTracking()
            .Where(o => o.Id == orderLine.OrderId)
            .Select(o => new { o.Id, o.Code, o.CustomerId, o.Status, o.IsBackfilled })
            .SingleOrDefaultAsync(ct);

        if (order is null
            || order.Status != OrderStatus.Delivered
            || order.IsBackfilled
            || orderLine.ReturnedQuantity >= orderLine.Quantity)
        {
            return Result.Failure<OrderLineReviewLinkView>(NotEligibleError());
        }

        var alreadyExists = await db.Set<ProductReview>().AsNoTracking()
            .AnyAsync(r => r.OrderLineId == orderLine.Id, ct);
        if (alreadyExists)
        {
            return Result.Failure<OrderLineReviewLinkView>(AlreadySubmittedError());
        }

        var nowUtc = clock.UtcNow;
        orderLine.ReviewRequestedAt ??= nowUtc.UtcDateTime;
        await db.SaveChangesAsync(ct);

        var token = tokenService.CreateToken(orderLine.Id, order.Id, order.CustomerId, orderLine.ProductId);
        var expiresAt = nowUtc.Add(ProductReviewRules.TokenLifetime);
        var relativePath = $"/danh-gia/{Uri.EscapeDataString(token)}";
        var reviewUrl = NotificationTemplates.BuildSafeStoreLink(notificationOptions.StoreBaseUrl, relativePath) ?? relativePath;

        return Result.Success(new OrderLineReviewLinkView(
            orderLine.Id,
            order.Id,
            order.Code,
            orderLine.ProductId,
            orderLine.ProductName,
            token,
            reviewUrl,
            expiresAt,
            new DateTimeOffset(DateTime.SpecifyKind(orderLine.ReviewRequestedAt.Value, DateTimeKind.Utc))));
    }

    public async Task<Result<SendReviewRequestOutcome>> SendReviewRequestEmailAsync(
        SendReviewRequestEmailCommand command,
        CancellationToken ct)
    {
        // NOWAIT: several rows are locked at once, so give way to a return or edit in progress; the next run retries.
        var lockedLines = await db.Set<OrderLine>()
            .FromSqlInterpolated($"SELECT * FROM sales.order_lines WHERE order_id = {command.OrderId} FOR UPDATE NOWAIT")
            .ToListAsync(ct);
        var lineIds = lockedLines.Select(x => x.Id).ToArray();
        var reviewedLineIds = await db.Set<ProductReview>().AsNoTracking()
            .Where(r => lineIds.Contains(r.OrderLineId))
            .Select(r => r.OrderLineId)
            .ToArrayAsync(ct);
        var orderLines = lockedLines
            .Where(x => x.ReviewRequestedAt is null
                && x.ReturnedQuantity < x.Quantity
                && !reviewedLineIds.Contains(x.Id))
            .OrderBy(x => x.Id)
            .ToArray();

        if (orderLines.Length == 0)
        {
            return Result.Success(new SendReviewRequestOutcome(SendReviewRequestStatus.Skipped));
        }

        var nowUtc = clock.UtcNow;
        var deliveredCutoffUtc = nowUtc.Subtract(ProductReviewRules.RequestEmailDelay).UtcDateTime;

        var order = await (
            from o in db.Set<OrderRow>().AsNoTracking()
            join c in db.Set<Customer>().AsNoTracking() on o.CustomerId equals c.Id
            where o.Id == command.OrderId
            select new
            {
                o.Id,
                o.CustomerId,
                o.Origin,
                o.IsBackfilled,
                o.Status,
                o.DeliveredAt,
                o.ContactEmail,
                c.ContactStatus,
                c.MergedIntoCustomerId
            })
            .SingleOrDefaultAsync(ct);

        if (order is null
            || order.Origin != OrderOrigin.Web
            || order.IsBackfilled
            || order.Status != OrderStatus.Delivered
            || order.DeliveredAt is null
            || order.DeliveredAt > deliveredCutoffUtc
            || !EmailSecurity.IsValidEmailAddress(order.ContactEmail)
            || !string.Equals(order.ContactStatus, "active", StringComparison.Ordinal)
            || order.MergedIntoCustomerId is not null)
        {
            return Result.Success(new SendReviewRequestOutcome(SendReviewRequestStatus.Skipped));
        }

        foreach (var line in orderLines)
        {
            line.ReviewRequestedAt = nowUtc.UtcDateTime;
        }

        var items = orderLines
            .Select(x => new ReviewRequestItem(x.Id, tokenService.CreateToken(x.Id, order.Id, order.CustomerId, x.ProductId)))
            .ToArray();
        var first = items[0];

        var recipientHash = NotificationContracts.HashRecipient(NotificationContracts.NormalizeEmail(order.ContactEmail!));
        var delivery = new NotificationDeliveryPayload(
            NotificationChannels.Email,
            NotificationTemplateNames.ReviewRequestCustomer,
            NotificationRefTypes.OrderLine,
            first.OrderLineId,
            recipientHash,
            Subject: null,
            TextBody: "",
            HtmlBody: null,
            ReviewRequest: new ReviewRequestDelivery(
                first.OrderLineId, order.Id, first.ProtectedToken, items.Length > 1 ? items[1..] : null));

        var messageId = NotificationContracts.ReviewRequestDeliveryId(first.OrderLineId);
        var json = NotificationDeliveryPayload.Serialize(delivery);

        await db.SaveChangesAsync(ct);
        await db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO platform.outbox_messages (id, type, payload, occurred_at, available_at, attempts, status)
            VALUES ({messageId}, {NotificationContracts.DeliveryMessageType}, CAST({json} AS jsonb), {nowUtc.UtcDateTime}, {nowUtc.UtcDateTime}, 0, 'pending')
            ON CONFLICT (id) DO NOTHING
            """, ct);

        return Result.Success(new SendReviewRequestOutcome(SendReviewRequestStatus.Sent));
    }

    private async Task<Result<(Guid OrderLineId, string ProductSlug)>> VerifyEligibleOrderLineForWriteAsync(
        ReviewTokenPayload payload,
        CancellationToken ct)
    {
        var row = await (
            from ol in db.Set<OrderLine>().AsNoTracking()
            join o in db.Set<OrderRow>().AsNoTracking() on ol.OrderId equals o.Id
            join p in db.Set<Product>().AsNoTracking() on ol.ProductId equals p.Id
            join c in db.Set<Customer>().AsNoTracking() on o.CustomerId equals c.Id
            where ol.Id == payload.OrderLineId && o.Id == payload.OrderId && p.Id == payload.ProductId
            select new
            {
                ol.Id,
                ol.Quantity,
                ol.ReturnedQuantity,
                o.Status,
                o.IsBackfilled,
                CustomerErased = c.ContactStatus == "erased",
                ProductSlug = p.Slug
            })
            .SingleOrDefaultAsync(ct);

        if (row is null
            || row.Status != OrderStatus.Delivered
            || row.IsBackfilled
            || row.CustomerErased
            || row.ReturnedQuantity >= row.Quantity)
        {
            return Result.Failure<(Guid, string)>(NotEligibleError());
        }

        var alreadyExists = await db.Set<ProductReview>().AsNoTracking()
            .AnyAsync(r => r.OrderLineId == row.Id, ct);
        if (alreadyExists)
        {
            return Result.Failure<(Guid, string)>(AlreadySubmittedError());
        }

        return Result.Success((row.Id, row.ProductSlug));
    }

    private async Task<Dictionary<Guid, IReadOnlyList<StoreReviewMediaView>>> LoadReviewMediaMapAsync(
        Guid[] reviewIds,
        string? productNameHint,
        CancellationToken ct)
    {
        if (reviewIds.Length == 0)
        {
            return [];
        }

        var rows = await (
            from rm in db.Set<ReviewMedia>().AsNoTracking()
            join a in db.Set<MediaAsset>().AsNoTracking() on rm.AssetId equals a.Id
            where reviewIds.Contains(rm.ReviewId)
            orderby a.CreatedAt, a.Id
            select new
            {
                rm.ReviewId,
                a.Id,
                a.StorageKey,
                a.Purpose,
                a.Width,
                a.Height
            })
            .ToArrayAsync(ct);

        var expiry = clock.UtcNow.AddMinutes(10);
        var alt = string.IsNullOrWhiteSpace(productNameHint)
            ? "Ảnh đánh giá sản phẩm"
            : $"Ảnh đánh giá sản phẩm {productNameHint}";

        var result = new Dictionary<Guid, List<StoreReviewMediaView>>();
        if (rows.Length > 0)
        {
            var mediaStorage = Storage;
            foreach (var row in rows)
            {
                var url = await mediaStorage.AssetUrlAsync(row.StorageKey, row.Purpose, expiry, ct);
                if (!result.TryGetValue(row.ReviewId, out var list))
                {
                    list = [];
                    result[row.ReviewId] = list;
                }
                list.Add(new StoreReviewMediaView(row.Id, url, row.Width, row.Height, alt));
            }
        }

        return result.ToDictionary(kv => kv.Key, kv => (IReadOnlyList<StoreReviewMediaView>)kv.Value);
    }

    private async Task<AdminProductReviewItem> LoadAdminReviewDetailAsync(Guid reviewId, CancellationToken ct)
    {
        var row = await (
            from r in db.Set<ProductReview>().AsNoTracking()
            join p in db.Set<Product>().AsNoTracking() on r.ProductId equals p.Id
            join ol in db.Set<OrderLine>().AsNoTracking() on r.OrderLineId equals ol.Id
            join o in db.Set<OrderRow>().AsNoTracking() on ol.OrderId equals o.Id
            where r.Id == reviewId
            select new
            {
                r.Id,
                r.ProductId,
                ProductName = p.Name,
                ProductSlug = p.Slug,
                r.OrderLineId,
                OrderCode = o.Code,
                r.CustomerId,
                r.DisplayName,
                r.Rating,
                r.Content,
                r.Status,
                r.RejectReason,
                r.CreatedAt,
                r.ModeratedBy,
                r.ModeratedAt
            })
            .SingleAsync(ct);

        var mediaByReview = await LoadReviewMediaMapAsync([row.Id], row.ProductName, ct);

        return new AdminProductReviewItem(
            row.Id,
            row.ProductId,
            row.ProductName,
            row.ProductSlug,
            row.OrderLineId,
            row.OrderCode,
            row.CustomerId,
            row.DisplayName,
            row.Rating,
            row.Content,
            row.Status,
            row.RejectReason,
            new DateTimeOffset(DateTime.SpecifyKind(row.CreatedAt, DateTimeKind.Utc)),
            row.ModeratedBy,
            row.ModeratedAt.HasValue ? new DateTimeOffset(DateTime.SpecifyKind(row.ModeratedAt.Value, DateTimeKind.Utc)) : null,
            mediaByReview.GetValueOrDefault(row.Id) ?? []);
    }

    private async Task<(Guid Id, string FullName, string ContactStatus)?> ResolveSurvivingCustomerAsync(
        Guid customerId,
        CancellationToken ct)
    {
        var currentId = customerId;
        for (var depth = 0; depth < 8; depth++)
        {
            var row = await db.Set<Customer>().AsNoTracking()
                .Where(c => c.Id == currentId)
                .Select(c => new { c.Id, c.FullName, c.ContactStatus, c.MergedIntoCustomerId })
                .SingleOrDefaultAsync(ct);

            if (row is null)
            {
                return null;
            }

            if (row.MergedIntoCustomerId is not { } nextId)
            {
                return (row.Id, row.FullName, row.ContactStatus);
            }

            currentId = nextId;
        }

        return null;
    }

    private async Task<AssetView> ToAssetViewAsync(MediaAsset asset, CancellationToken ct)
    {
        var expiry = clock.UtcNow.AddMinutes(10);
        return new AssetView(
            asset.Id,
            asset.MimeType,
            asset.ByteSize,
            asset.Width,
            asset.Height,
            asset.ChecksumSha256,
            asset.DefaultAlt,
            asset.Purpose,
            new DateTimeOffset(DateTime.SpecifyKind(asset.CreatedAt, DateTimeKind.Utc)),
            await Storage.AssetUrlAsync(asset.StorageKey, asset.Purpose, expiry, ct),
            null);
    }

    private void EnqueueProductInvalidation(string productSlug)
    {
        outbox.Enqueue(
            StorefrontInvalidate.Message,
            JsonSerializer.Serialize(new StorefrontInvalidate([$"product:{productSlug}"])));
    }

    private static string SanitizeSlugHint(string slug)
    {
        if (string.IsNullOrWhiteSpace(slug)) return ProductReviewRules.MediaPurpose;
        return slug.Length <= 80 ? slug : slug[..80];
    }

    private static Error InvalidTokenError() =>
        Error.BusinessRule("review_token_invalid", "Liên kết đánh giá không hợp lệ hoặc đã hết hạn.");

    private static Error NotEligibleError() =>
        Error.BusinessRule("review_not_eligible", "Đơn hàng này không đủ điều kiện đánh giá.");

    private static Error NotFoundError(string code, string message) =>
        new(code, message, ErrorType.NotFound);

    private static Error AlreadySubmittedError() =>
        new("review_already_submitted", "Sản phẩm trong đơn hàng này đã được đánh giá.", ErrorType.Conflict);
}
