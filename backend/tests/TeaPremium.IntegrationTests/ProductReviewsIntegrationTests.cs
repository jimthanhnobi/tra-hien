using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Npgsql;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Media;
using TeaPremium.Application.Notifications;
using TeaPremium.Application.Outbox;
using TeaPremium.Application.Time;
using TeaPremium.Domain.Catalog;
using TeaPremium.Domain.Orders;
using TeaPremium.Infrastructure.Jobs;
using TeaPremium.Infrastructure.Media;
using TeaPremium.Infrastructure.Notifications;
using TeaPremium.Infrastructure.Outbox;
using TeaPremium.Infrastructure.Persistence;
using static TeaPremium.IntegrationTests.CustomersApiTests;
using PersistenceOrder = TeaPremium.Infrastructure.Persistence.Order;

namespace TeaPremium.IntegrationTests;

[System.Diagnostics.CodeAnalysis.SuppressMessage("Naming", "CA1707", Justification = "Preserve required BR/AC/GAP identifiers in test names.")]
public sealed class ProductReviewsIntegrationTests(PlatformDatabaseFixture fixture) : IClassFixture<PlatformDatabaseFixture>
{
    private static readonly JsonSerializerOptions WebJson = new(JsonSerializerDefaults.Web);

    // Valid 1x1 PNG bytes (magic bytes + IHDR + IDAT + IEND) decoded cleanly by ffmpeg/ffprobe.
    private static readonly byte[] ValidPngBytes = Convert.FromBase64String(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=");

    // The same picture with the text block a phone or editing app would add before the end marker.
    private static readonly byte[] PhotoWithLocation =
        [.. ValidPngBytes[..^12], 0, 0, 0, 12, .. "tEXtA\0GPS 21,105"u8, 0, 0, 0, 0, .. ValidPngBytes[^12..]];

    private sealed class MutableTestClock(DateTimeOffset initialUtc) : TimeProvider, IClock
    {
        private DateTimeOffset _utcNow = initialUtc;
        public DateTimeOffset UtcNow => _utcNow;
        public override DateTimeOffset GetUtcNow() => _utcNow;
        public void Advance(TimeSpan delta) => _utcNow = _utcNow.Add(delta);
    }

    private sealed class CapturingSmtpTransport : ISmtpTransport
    {
        public ConcurrentQueue<SmtpEnvelope> Sent { get; } = new();

        public Task SendAsync(SmtpEnvelope envelope, CancellationToken cancellationToken)
        {
            Sent.Enqueue(envelope);
            return Task.CompletedTask;
        }
    }

    private sealed class DeterministicMediaValidator : IMediaContentValidator
    {
        public Task<MediaDimensions?> ValidateAsync(StoredMedia content, CancellationToken ct)
        {
            if (content.MimeType is "image/png" && content.Bytes.Length >= 8
                && content.Bytes[0] == 137 && content.Bytes[1] == 80 && content.Bytes[2] == 78 && content.Bytes[3] == 71)
            {
                return Task.FromResult<MediaDimensions?>(new MediaDimensions(800, 600));
            }
            if (content.MimeType is "image/jpeg" && content.Bytes.Length >= 4
                && content.Bytes[0] == 0xFF && content.Bytes[1] == 0xD8)
            {
                return Task.FromResult<MediaDimensions?>(new MediaDimensions(800, 600));
            }
            return Task.FromResult<MediaDimensions?>(null);
        }
    }

    [Fact]
    public void AuditValuePolicyRedactsReviewContentDisplayNameAndRejectReason()
    {
        var id = Guid.CreateVersion7();
        Assert.Equal(id, AuditValuePolicy.Filter("catalog.product_reviews", null, "ProductId", id));
        Assert.Equal((short)5, AuditValuePolicy.Filter("catalog.product_reviews", null, "Rating", (short)5));
        Assert.Equal("approved", AuditValuePolicy.Filter("catalog.product_reviews", null, "Status", "approved"));
        Assert.Equal(AuditValuePolicy.Redacted, AuditValuePolicy.Filter("catalog.product_reviews", null, "Content", "Nội dung có SĐT 0901234567"));
        Assert.Equal(AuditValuePolicy.Redacted, AuditValuePolicy.Filter("catalog.product_reviews", null, "DisplayName", "Anh T."));
        Assert.Equal(AuditValuePolicy.Redacted, AuditValuePolicy.Filter("catalog.product_reviews", null, "RejectReason", "Chứa SĐT khách"));
    }

    [Fact]
    public async Task Migration15_UpDownReUp_GrantsAnd80TablesAcross11Schemas()
    {
        var clock = new MutableTestClock(new DateTimeOffset(2026, 12, 10, 4, 0, 0, TimeSpan.Zero));
        await using var app = await CreateHarnessAsync(clock);

        await using (var db = app.OwnerContext())
        {
            Assert.False(db.Database.HasPendingModelChanges());
            var applied = (await db.Database.GetAppliedMigrationsAsync()).ToArray();
            Assert.Equal(ExpectedMigrationHistory.UpToProductReviews, applied.Take(15).ToArray());
            Assert.Equal(ExpectedMigrationHistory.Latest, applied);

            // Down to Migration #14 and re-apply everything after it cleanly.
            var migrator = db.GetService<IMigrator>();
            await migrator.MigrateAsync(ExpectedMigrationHistory.MarketingFoundation);
            await using var connDown = new NpgsqlConnection(app.OwnerConnection);
            await connDown.OpenAsync();
            await using (var cmd = new NpgsqlCommand("SELECT count(*)::int FROM pg_tables WHERE schemaname = 'catalog' AND tablename IN ('product_reviews','review_media')", connDown))
            {
                Assert.Equal(0, Convert.ToInt32(await cmd.ExecuteScalarAsync(), System.Globalization.CultureInfo.InvariantCulture));
            }

            await migrator.MigrateAsync();
            Assert.Equal(ExpectedMigrationHistory.Latest, await db.Database.GetAppliedMigrationsAsync());
        }

        // Verify 80 non-IAM tables (+ 7 IAM tables across 11 schemas) and tp_app / tp_readonly least privilege on product_reviews & review_media.
        await using var ownerConn = new NpgsqlConnection(app.OwnerConnection);
        await ownerConn.OpenAsync();
        await using (var cmd = new NpgsqlCommand("SELECT count(*)::int FROM pg_tables WHERE schemaname IN ('platform','media','catalog','inventory','pricing','crm','sales','marketing','content','finance')", ownerConn))
        {
            Assert.Equal(80, Convert.ToInt32(await cmd.ExecuteScalarAsync(), System.Globalization.CultureInfo.InvariantCulture));
        }
        await using (var cmd = new NpgsqlCommand("SELECT count(DISTINCT schemaname)::int FROM pg_tables WHERE schemaname IN ('platform','media','catalog','inventory','pricing','crm','sales','marketing','content','finance','iam')", ownerConn))
        {
            Assert.Equal(11, Convert.ToInt32(await cmd.ExecuteScalarAsync(), System.Globalization.CultureInfo.InvariantCulture));
        }

        await using var roConn = new NpgsqlConnection(DatabaseProvisioning.Login(app.OwnerConnection, "tp_readonly"));
        await roConn.OpenAsync();
        await using (var cmd = new NpgsqlCommand("SELECT count(*)::int FROM catalog.product_reviews", roConn))
        {
            Assert.Equal(0, Convert.ToInt32(await cmd.ExecuteScalarAsync(), System.Globalization.CultureInfo.InvariantCulture));
        }
        await using (var cmd = new NpgsqlCommand("DELETE FROM catalog.product_reviews", roConn))
        {
            var ex = await Assert.ThrowsAsync<PostgresException>(() => cmd.ExecuteNonQueryAsync());
            Assert.Equal("42501", ex.SqlState);
        }

        await using var appConn = new NpgsqlConnection(DatabaseProvisioning.Login(app.OwnerConnection, "tp_app"));
        await appConn.OpenAsync();
        await using (var cmd = new NpgsqlCommand("TRUNCATE catalog.product_reviews", appConn))
        {
            var ex = await Assert.ThrowsAsync<PostgresException>(() => cmd.ExecuteNonQueryAsync());
            Assert.Equal("42501", ex.SqlState);
        }
    }

    [Fact]
    public async Task BR_SEO_90_91_GAP_P5_10_11_FullReviewLifecycle_UploadIdor_Moderation_Invalidate_And_G20Erase()
    {
        var clock = new MutableTestClock(new DateTimeOffset(2026, 12, 10, 4, 0, 0, TimeSpan.Zero));
        await using var app = await CreateHarnessAsync(clock);
        await app.LoginAsync();

        var seeded = await SeedCatalogAndDeliveredOrdersAsync(app, clock.UtcNow.UtcDateTime);
        var fakeMedia = app.Factory.Services.GetRequiredService<FakeMediaStorage>();

        // 1. RBAC: content staff cannot call admin/order-lines/{id}/review-link (requires orders.write).
        using var contentClient = await CreateRoleClientAsync(app, "content");
        using (var forbiddenLink = await MutateWithClientAsync(contentClient, HttpMethod.Post, $"/api/v1/admin/order-lines/{seeded.OrderLineAId:D}/review-link", new { }))
        {
            Assert.Equal(HttpStatusCode.Forbidden, forbiddenLink.StatusCode);
        }

        // Ineligible lines (pending order, backfilled order, fully returned line) -> 422 review_not_eligible.
        using (var res = await app.MutateAsync(HttpMethod.Post, $"/api/v1/admin/order-lines/{seeded.PendingLineId:D}/review-link", new { }))
            await AssertProblemAsync(res, HttpStatusCode.UnprocessableEntity, "review_not_eligible");
        using (var res = await app.MutateAsync(HttpMethod.Post, $"/api/v1/admin/order-lines/{seeded.BackfilledLineId:D}/review-link", new { }))
            await AssertProblemAsync(res, HttpStatusCode.UnprocessableEntity, "review_not_eligible");
        using (var res = await app.MutateAsync(HttpMethod.Post, $"/api/v1/admin/order-lines/{seeded.FullyReturnedLineId:D}/review-link", new { }))
            await AssertProblemAsync(res, HttpStatusCode.UnprocessableEntity, "review_not_eligible");

        // 2. Owner generates review links for OrderLine A and OrderLine B.
        OrderLineReviewLinkView linkA;
        using (var res = await app.MutateAsync(HttpMethod.Post, $"/api/v1/admin/order-lines/{seeded.OrderLineAId:D}/review-link", new { }))
        {
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
            linkA = (await res.Content.ReadFromJsonAsync<OrderLineReviewLinkView>(WebJson))!;
            Assert.Contains("/danh-gia/", linkA.ReviewUrl, StringComparison.Ordinal);
            Assert.Equal(seeded.OrderLineAId, linkA.OrderLineId);
        }

        OrderLineReviewLinkView linkB;
        using (var res = await app.MutateAsync(HttpMethod.Post, $"/api/v1/admin/order-lines/{seeded.OrderLineBId:D}/review-link", new { }))
        {
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
            linkB = (await res.Content.ReadFromJsonAsync<OrderLineReviewLinkView>(WebJson))!;
        }

        // 3. Buyer fetches GET store/reviews/request/{token} (no PII leaked), also for a product with a photo while photo storage is down.
        var coverId = Guid.CreateVersion7();
        await using (var db = app.OwnerContext())
            await db.Database.ExecuteSqlAsync($"""
                INSERT INTO media.assets(id, storage_key, purpose, mime_type, byte_size)
                VALUES ({coverId}, 'catalog/cover.webp', 'catalog', 'image/webp', 1024);
                INSERT INTO catalog.product_media(id, product_id, asset_id, alt_text, is_cover)
                VALUES ({Guid.CreateVersion7()}, {seeded.ProductId}, {coverId}, 'Ảnh bìa', true)
                """);
        fakeMedia.Fail = true;
        using var storeClient = CreateStoreClient(app);
        using (var reqRes = await storeClient.GetAsync($"/api/v1/store/reviews/request/{Uri.EscapeDataString(linkA.Token)}"))
        {
            Assert.Equal(HttpStatusCode.OK, reqRes.StatusCode);
            var rawJson = await reqRes.Content.ReadAsStringAsync();
            Assert.DoesNotContain("0901111111", rawJson, StringComparison.Ordinal);
            Assert.DoesNotContain("buyer-a@example.invalid", rawJson, StringComparison.Ordinal);
            Assert.DoesNotContain("Nguyễn Văn Tuấn", rawJson, StringComparison.Ordinal);
            var view = JsonSerializer.Deserialize<StoreReviewRequestView>(rawJson, WebJson)!;
            Assert.False(view.AlreadySubmitted);
            Assert.Equal(3, view.MaxMediaCount);
            Assert.Equal(5 * 1024 * 1024L, view.MaxMediaBytes);
        }
        fakeMedia.Fail = false;

        // 4. CSRF enforced on review upload-intents and submit.
        using (var noCsrf = await storeClient.PostAsJsonAsync("/api/v1/store/reviews/upload-intents", new
        {
            token = linkA.Token,
            fileName = "review.png",
            mimeType = "image/png",
            byteSize = ValidPngBytes.Length
        }))
        {
            await AssertProblemAsync(noCsrf, HttpStatusCode.BadRequest, "csrf_invalid");
        }

        var csrf = await GetStoreCsrfAsync(storeClient);

        // Upload 3 valid review images for OrderLine A (3 intents + 3 completes + 1 IDOR complete = 7 POSTs < 10/min/IP).
        var uploadedAssetIds = new List<Guid>();
        for (var i = 0; i < 3; i++)
        {
            UploadIntent intent;
            using (var intentRes = await PostStoreJsonAsync(storeClient, csrf, "/api/v1/store/reviews/upload-intents", new
            {
                token = linkA.Token,
                fileName = $"photo-{i + 1}.png",
                mimeType = "image/png",
                byteSize = (long)PhotoWithLocation.Length
            }))
            {
                Assert.Equal(HttpStatusCode.OK, intentRes.StatusCode);
                intent = (await intentRes.Content.ReadFromJsonAsync<UploadIntent>(WebJson))!;
            }

            // Stage bytes in FakeMediaStorage.
            string stagingKey;
            await using (var db = app.OwnerContext())
            {
                var session = await db.Set<UploadSession>().SingleAsync(s => s.Id == intent.UploadId);
                Assert.Equal("review", session.Purpose);
                Assert.Equal(seeded.OrderLineAId, session.CreatedBy);
                stagingKey = MediaKeys.Staging(session);
            }
            fakeMedia.Staging[stagingKey] = new StoredMedia(PhotoWithLocation, "image/png");

            // Anti-IDOR: OrderLine B's token CANNOT complete OrderLine A's upload session -> 403 forbidden.
            if (i == 0)
            {
                using var idorComplete = await PostStoreJsonAsync(storeClient, csrf, $"/api/v1/store/reviews/upload-intents/{intent.UploadId:D}/complete", new
                {
                    token = linkB.Token
                });
                await AssertProblemAsync(idorComplete, HttpStatusCode.Forbidden, "forbidden");
            }

            using var completeRes = await PostStoreJsonAsync(storeClient, csrf, $"/api/v1/store/reviews/upload-intents/{intent.UploadId:D}/complete", new
            {
                token = linkA.Token
            });
            Assert.Equal(HttpStatusCode.OK, completeRes.StatusCode);
            var asset = (await completeRes.Content.ReadFromJsonAsync<AssetView>(WebJson))!;
            Assert.Equal("review", asset.Purpose);
            Assert.Equal(800, asset.Width);
            Assert.Equal(600, asset.Height);
            Assert.DoesNotContain("GPS", Encoding.Latin1.GetString(Assert.Single(fakeMedia.Assets, x => asset.Url!.EndsWith(x.Key["review:".Length..], StringComparison.Ordinal)).Value.Bytes), StringComparison.Ordinal);
            uploadedAssetIds.Add(asset.Id);
        }

        // 4th upload intent for OrderLine A rejected (max 3 images/review) — POST #8.
        using (var fourthRes = await PostStoreJsonAsync(storeClient, csrf, "/api/v1/store/reviews/upload-intents", new
        {
            token = linkA.Token,
            fileName = "photo-4.png",
            mimeType = "image/png",
            byteSize = (long)PhotoWithLocation.Length
        }))
            await AssertProblemAsync(fourthRes, HttpStatusCode.UnprocessableEntity, "review_media_limit_exceeded");

        // Anti-IDOR on submit: OrderLine B cannot attach OrderLine A's assetId -> 422 invalid_review_media (POST #9).
        using (var idorSubmit = await PostStoreJsonAsync(storeClient, csrf, "/api/v1/store/reviews", new
        {
            token = linkB.Token,
            rating = (short)5,
            content = "Ấm tử sa tuyệt đẹp, tôi muốn thử gắn nhầm ảnh của đơn hàng khác.",
            assetIds = new[] { uploadedAssetIds[0] }
        }))
            await AssertProblemAsync(idorSubmit, HttpStatusCode.UnprocessableEntity, "invalid_review_media");

        // 5. Buyer A submits review with 2 images (POST #10 — last permit in the 10/min/IP window).
        SubmittedProductReviewView submitted;
        using (var submitRes = await PostStoreJsonAsync(storeClient, csrf, "/api/v1/store/reviews", new
        {
            token = linkA.Token,
            rating = (short)5,
            content = "Ấm tử sa chu nê hoàn thiện rất tinh xảo, nắp khít và rót nước rất êm tay.",
            assetIds = new[] { uploadedAssetIds[0], uploadedAssetIds[1] }
        }))
        {
            Assert.Equal(HttpStatusCode.Created, submitRes.StatusCode);
            submitted = (await submitRes.Content.ReadFromJsonAsync<SubmittedProductReviewView>(WebJson))!;
            Assert.Equal("pending", submitted.Status);
            Assert.Equal("Nguyễn T.", submitted.DisplayName);
            Assert.Equal(2, submitted.MediaCount);
        }

        // POST #11 in the same 1-minute window MUST be rate-limited (429 rate_limited).
        using (var rateLimitedRes = await PostStoreJsonAsync(storeClient, csrf, "/api/v1/store/reviews", new
        {
            token = linkA.Token,
            rating = (short)4,
            content = "Gửi vượt ngưỡng 10 yêu cầu mỗi phút phải bị chặn bằng mã 429 rate_limited."
        }))
            await AssertProblemAsync(rateLimitedRes, HttpStatusCode.TooManyRequests, "rate_limited");

        // Verify duplicate review on same order line returns 409 review_already_submitted via application command handler.
        await using (var dupScope = app.Factory.Services.CreateAsyncScope())
        {
            var dupHandler = dupScope.ServiceProvider.GetRequiredService<TeaPremium.Application.UseCases.ICommandHandler<SubmitProductReviewCommand, SubmittedProductReviewView>>();
            var dupResult = await dupHandler.Handle(
                new SubmitProductReviewCommand(linkA.Token, 4, "Gửi lại lần hai cùng dòng đơn hàng phải bị từ chối bằng mã 409 conflict.", null),
                CancellationToken.None);
            Assert.False(dupResult.IsSuccess);
            Assert.Equal("review_already_submitted", dupResult.Error.Code);
        }

        // Pending review must NOT appear in storefront GET reviews.
        var beforeApprove = (await storeClient.GetFromJsonAsync<StoreProductReviewsView>($"/api/v1/store/products/{seeded.ProductSlug}/reviews", WebJson))!;
        Assert.Equal(0, beforeApprove.Aggregate.Count);
        Assert.Null(beforeApprove.Aggregate.Average);
        Assert.Empty(beforeApprove.Items);

        // 6. Moderation RBAC: sales cannot list or moderate reviews (requires content.write).
        using var salesClient = await CreateRoleClientAsync(app, "sales");
        using (var salesGet = await salesClient.GetAsync("/api/v1/admin/reviews"))
            Assert.Equal(HttpStatusCode.Forbidden, salesGet.StatusCode);
        using (var salesApprove = await MutateWithClientAsync(salesClient, HttpMethod.Post, $"/api/v1/admin/reviews/{submitted.Id:D}/approve", new { }))
            Assert.Equal(HttpStatusCode.Forbidden, salesApprove.StatusCode);

        // Content staff approves review -> StorefrontInvalidate(["product:{slug}"]) emitted!
        using (var approveRes = await MutateWithClientAsync(contentClient, HttpMethod.Post, $"/api/v1/admin/reviews/{submitted.Id:D}/approve", new { }))
        {
            Assert.Equal(HttpStatusCode.OK, approveRes.StatusCode);
            var approved = (await approveRes.Content.ReadFromJsonAsync<AdminProductReviewItem>(WebJson))!;
            Assert.Equal("approved", approved.Status);
            Assert.Equal(2, approved.Media.Count);
        }

        await using (var db = app.OwnerContext())
        {
            var invalidations = await db.OutboxMessages.AsNoTracking()
                .Where(m => m.Type == StorefrontInvalidate.Message)
                .Select(m => m.Payload)
                .ToArrayAsync();
            Assert.Contains(invalidations, p => p.Contains($"\"product:{seeded.ProductSlug}\"", StringComparison.Ordinal));
        }

        // Storefront GET reviews now returns approved review + aggregateRating (1, 5.0) + 2 images.
        var afterApprove = (await storeClient.GetFromJsonAsync<StoreProductReviewsView>($"/api/v1/store/products/{seeded.ProductSlug}/reviews", WebJson))!;
        Assert.Equal(1, afterApprove.Aggregate.Count);
        Assert.Equal(5m, afterApprove.Aggregate.Average);
        Assert.Single(afterApprove.Items);
        Assert.Equal("Nguyễn T.", afterApprove.Items[0].DisplayName);
        Assert.True(afterApprove.Items[0].VerifiedPurchase);
        Assert.Equal(2, afterApprove.Items[0].Media.Count);

        // Rejecting an approved review hides it and emits StorefrontInvalidate again.
        int outboxBeforeReject;
        await using (var db = app.OwnerContext())
            outboxBeforeReject = await db.OutboxMessages.CountAsync(m => m.Type == StorefrontInvalidate.Message);

        using (var rejectRes = await MutateWithClientAsync(contentClient, HttpMethod.Post, $"/api/v1/admin/reviews/{submitted.Id:D}/reject", new
        {
            reason = "Kiểm tra ẩn tạm thời"
        }))
        {
            Assert.Equal(HttpStatusCode.OK, rejectRes.StatusCode);
            var rejected = (await rejectRes.Content.ReadFromJsonAsync<AdminProductReviewItem>(WebJson))!;
            Assert.Equal("rejected", rejected.Status);
            Assert.Equal("Kiểm tra ẩn tạm thời", rejected.RejectReason);
        }

        await using (var db = app.OwnerContext())
            Assert.True(await db.OutboxMessages.CountAsync(m => m.Type == StorefrontInvalidate.Message) > outboxBeforeReject);

        var afterReject = (await storeClient.GetFromJsonAsync<StoreProductReviewsView>($"/api/v1/store/products/{seeded.ProductSlug}/reviews", WebJson))!;
        Assert.Equal(0, afterReject.Aggregate.Count);
        Assert.Null(afterReject.Aggregate.Average);

        // Re-approve so we verify G20 Customer Erase on an approved review!
        using (var reapprove = await MutateWithClientAsync(contentClient, HttpMethod.Post, $"/api/v1/admin/reviews/{submitted.Id:D}/approve", new { }))
            Assert.Equal(HttpStatusCode.OK, reapprove.StatusCode);

        // 7. G20 Customer Erase -> anonymizes display_name, deletes review_media, preserves approved text + rating, emits StorefrontInvalidate!
        int outboxBeforeErase;
        await using (var db = app.OwnerContext())
            outboxBeforeErase = await db.OutboxMessages.CountAsync(m => m.Type == StorefrontInvalidate.Message);

        using (var eraseRes = await app.MutateAsync(HttpMethod.Post, $"/api/v1/admin/customers/{seeded.CustomerAId:D}/erase", new
        {
            reason = "Khách hàng yêu cầu xóa dữ liệu cá nhân theo NĐ 13",
            requestChannel = "email"
        }))
        {
            var body = await eraseRes.Content.ReadAsStringAsync();
            Assert.True(eraseRes.StatusCode == HttpStatusCode.OK, $"Erase failed {(int)eraseRes.StatusCode}: {body}");
        }

        var afterErase = (await storeClient.GetFromJsonAsync<StoreProductReviewsView>($"/api/v1/store/products/{seeded.ProductSlug}/reviews", WebJson))!;
        Assert.Equal(1, afterErase.Aggregate.Count);
        Assert.Equal(5m, afterErase.Aggregate.Average);
        Assert.Single(afterErase.Items);
        Assert.Equal(ProductReviewRules.AnonymizedDisplayName, afterErase.Items[0].DisplayName);
        Assert.Contains("Ấm tử sa chu nê", afterErase.Items[0].Content, StringComparison.Ordinal);
        Assert.Empty(afterErase.Items[0].Media);

        await using (var db = app.OwnerContext())
        {
            Assert.Equal(0, await db.Set<ReviewMedia>().CountAsync(m => m.ReviewId == submitted.Id));
            Assert.True(await db.OutboxMessages.CountAsync(m => m.Type == StorefrontInvalidate.Message) > outboxBeforeErase);

            // All 3 uploads are gone, including the one never attached to the review; the private originals are due for cleanup.
            Assert.Equal(0, await db.Set<MediaAsset>().CountAsync(a => uploadedAssetIds.Contains(a.Id)));
            var sessions = await db.Set<UploadSession>().Where(s => s.CreatedBy == seeded.OrderLineAId).ToArrayAsync();
            Assert.Equal(3, sessions.Length);
            Assert.All(sessions, s => Assert.Equal(("failed", "erased"), (s.Status, s.OriginalName)));
        }

        Assert.Equal(3, fakeMedia.Assets.Count);
        await using (var scope = app.Factory.Services.CreateAsyncScope())
            await scope.ServiceProvider.GetRequiredService<OutboxBatchProcessor>().ProcessAsync(100, default);
        Assert.Empty(fakeMedia.Assets);
        await using (var db = app.OwnerContext())
            Assert.Equal("processed", (await db.OutboxMessages.SingleAsync(m => m.Type == DeleteMediaFiles.Message)).Status);

        clock.Advance(TimeSpan.FromHours(25));
        await using (var scope = app.Factory.Services.CreateAsyncScope())
            Assert.Equal(3, await scope.ServiceProvider.GetRequiredService<UploadCleanup>().RunAsync(default));
        Assert.Empty(fakeMedia.Staging);
    }

    [Fact]
    public async Task UnusedReviewPhotoIsRemovedAfterOneDayAndShopContentCannotPickCustomerPhotos()
    {
        var clock = new MutableTestClock(new DateTimeOffset(2026, 12, 10, 4, 0, 0, TimeSpan.Zero));
        await using var app = await CreateHarnessAsync(clock);
        await app.LoginAsync();
        var seeded = await SeedCatalogAndDeliveredOrdersAsync(app, clock.UtcNow.UtcDateTime);
        var fakeMedia = app.Factory.Services.GetRequiredService<FakeMediaStorage>();
        using var linkResponse = await app.MutateAsync(HttpMethod.Post, $"/api/v1/admin/order-lines/{seeded.OrderLineAId:D}/review-link", new { });
        var token = (await linkResponse.Content.ReadFromJsonAsync<OrderLineReviewLinkView>(WebJson))!.Token;
        using var client = CreateStoreClient(app);
        var csrf = await GetStoreCsrfAsync(client);

        using var intentResponse = await PostStoreJsonAsync(client, csrf, "/api/v1/store/reviews/upload-intents", new
        {
            token,
            fileName = "photo.png",
            mimeType = "image/png",
            byteSize = (long)PhotoWithLocation.Length
        });
        var intent = (await intentResponse.Content.ReadFromJsonAsync<UploadIntent>(WebJson))!;
        await using (var db = app.OwnerContext())
            fakeMedia.Staging[MediaKeys.Staging(await db.Set<UploadSession>().SingleAsync(s => s.Id == intent.UploadId))] = new(PhotoWithLocation, "image/png");
        using (var completed = await PostStoreJsonAsync(client, csrf, $"/api/v1/store/reviews/upload-intents/{intent.UploadId:D}/complete", new { token }))
            Assert.Equal(HttpStatusCode.OK, completed.StatusCode);

        await using (var scope = app.Factory.Services.CreateAsyncScope())
        {
            Assert.False(await scope.ServiceProvider.GetRequiredService<IPublicImageAssets>().ExistsAsync(intent.UploadId, default));
            Assert.Equal(0, await scope.ServiceProvider.GetRequiredService<UploadCleanup>().RunAsync(default));
        }

        clock.Advance(TimeSpan.FromHours(25));
        await using (var scope = app.Factory.Services.CreateAsyncScope())
        {
            Assert.Equal(1, await scope.ServiceProvider.GetRequiredService<UploadCleanup>().RunAsync(default));
            await scope.ServiceProvider.GetRequiredService<OutboxBatchProcessor>().ProcessAsync(100, default);
        }

        Assert.Empty(fakeMedia.Assets);
        Assert.Empty(fakeMedia.Staging);
        await using (var db = app.OwnerContext())
            Assert.False(await db.Set<MediaAsset>().AnyAsync(a => a.Id == intent.UploadId));

        await app.LoginAsync(); // The staff session ended while the clock moved.
        using (var eraseRes = await app.MutateAsync(HttpMethod.Post, $"/api/v1/admin/customers/{seeded.CustomerAId:D}/erase", new
        {
            reason = "Khách hàng yêu cầu xóa dữ liệu cá nhân theo NĐ 13",
            requestChannel = "email"
        }))
        {
            var body = await eraseRes.Content.ReadAsStringAsync();
            Assert.True(eraseRes.StatusCode == HttpStatusCode.OK, $"Erase failed {(int)eraseRes.StatusCode}: {body}");
        }

        // The old review link cannot upload again for an erased customer.
        using var afterEraseUpload = await PostStoreJsonAsync(client, csrf, "/api/v1/store/reviews/upload-intents", new
        {
            token,
            fileName = "again.png",
            mimeType = "image/png",
            byteSize = (long)PhotoWithLocation.Length
        });
        await AssertProblemAsync(afterEraseUpload, HttpStatusCode.UnprocessableEntity, "review_not_eligible");
    }

    [Fact]
    public async Task GAP_P5_10_ReviewUploadRejectsSvgVideoAndOversizeFiles()
    {
        var clock = new MutableTestClock(new DateTimeOffset(2026, 12, 10, 4, 0, 0, TimeSpan.Zero));
        await using var app = await CreateHarnessAsync(clock);
        await app.LoginAsync();
        var seeded = await SeedCatalogAndDeliveredOrdersAsync(app, clock.UtcNow.UtcDateTime);

        OrderLineReviewLinkView linkA;
        using (var res = await app.MutateAsync(HttpMethod.Post, $"/api/v1/admin/order-lines/{seeded.OrderLineAId:D}/review-link", new { }))
        {
            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
            linkA = (await res.Content.ReadFromJsonAsync<OrderLineReviewLinkView>(WebJson))!;
        }

        using var storeClient = CreateStoreClient(app);
        var csrf = await GetStoreCsrfAsync(storeClient);

        using (var svgRes = await PostStoreJsonAsync(storeClient, csrf, "/api/v1/store/reviews/upload-intents", new
        {
            token = linkA.Token,
            fileName = "evil.svg",
            mimeType = "image/svg+xml",
            byteSize = 200L
        }))
            await AssertProblemAsync(svgRes, HttpStatusCode.BadRequest, "validation_failed");

        using (var vidRes = await PostStoreJsonAsync(storeClient, csrf, "/api/v1/store/reviews/upload-intents", new
        {
            token = linkA.Token,
            fileName = "clip.mp4",
            mimeType = "video/mp4",
            byteSize = 200L
        }))
            await AssertProblemAsync(vidRes, HttpStatusCode.BadRequest, "validation_failed");

        using (var bigRes = await PostStoreJsonAsync(storeClient, csrf, "/api/v1/store/reviews/upload-intents", new
        {
            token = linkA.Token,
            fileName = "huge.png",
            mimeType = "image/png",
            byteSize = 5 * 1024 * 1024L + 1
        }))
            await AssertProblemAsync(bigRes, HttpStatusCode.BadRequest, "validation_failed");
    }

    [Fact]
    public async Task GAP_P5_11_SendReviewRequestsJob_7DayWindow_FiltersInSql_Idempotent_And_60DayTokenExpiry()
    {
        var start = new DateTimeOffset(2026, 12, 20, 4, 0, 0, TimeSpan.Zero);
        var clock = new MutableTestClock(start);
        var smtp = new CapturingSmtpTransport();
        await using var app = await CreateHarnessAsync(clock, smtp);

        var seeded = await SeedCatalogAndDeliveredOrdersAsync(app, start.UtcDateTime);

        // Execute SendReviewRequestsJob directly using the harness DI container (matching ReferralsAndVouchersTests).
        using var job = new SendReviewRequestsJob(
            app.Factory.Services.GetRequiredService<IServiceScopeFactory>(),
            app.Configuration,
            app.Factory.Services.GetRequiredService<IHostEnvironment>(),
            clock,
            clock,
            app.Factory.Services.GetRequiredService<ILogger<SendReviewRequestsJob>>());
        Assert.True(await job.RunOnceAsync(CancellationToken.None));

        Assert.NotNull(job.LastCommittedSummary);
        // Only OrderLine A (web, !backfilled, delivered 8d ago, returned=0, valid email) and OrderLine B (same, 8d ago) are eligible!
        Assert.Equal(2, job.LastCommittedSummary!.CandidateCount);
        Assert.Equal(2, job.LastCommittedSummary.SentCount);
        Assert.Equal(0, job.LastCommittedSummary.FailedCount);

        // Dispatch pending outbox notifications through OutboxBatchProcessor to verify SMTP delivery.
        await using (var scope = app.Factory.Services.CreateAsyncScope())
        {
            var processor = scope.ServiceProvider.GetRequiredService<OutboxBatchProcessor>();
            var processed = await processor.ProcessAsync(50, CancellationToken.None);
            Assert.True(processed >= 2);
        }

        var sentEmails = smtp.Sent.ToArray();
        if (sentEmails.Length != 2)
        {
            await using var diagDb = app.OwnerContext();
            var msgs = await diagDb.OutboxMessages.AsNoTracking()
                .Select(m => $"{m.Type}:{m.Status}:{m.Attempts}:{m.LastError}")
                .ToArrayAsync();
            var logs = await diagDb.NotificationLogs.AsNoTracking()
                .Select(l => $"{l.Template}:{l.Status}:{l.Error}")
                .ToArrayAsync();
            Assert.Fail($"Expected 2 SMTP emails, got {sentEmails.Length}. Outbox=[{string.Join(" | ", msgs)}], Logs=[{string.Join(" | ", logs)}]");
        }
        Assert.Equal(2, sentEmails.Length);
        var emailA = Assert.Single(sentEmails, e => e.ToEmail == "buyer-a@example.invalid");
        Assert.Contains("/danh-gia/", emailA.PlainTextBody, StringComparison.Ordinal);
        Assert.DoesNotContain("Nguyễn Văn Tuấn", emailA.PlainTextBody, StringComparison.Ordinal);
        Assert.DoesNotContain("0901111111", emailA.PlainTextBody, StringComparison.Ordinal);

        // Re-running job must be idempotent (0 candidates because review_requested_at is now set).
        await job.RunOnceAsync(CancellationToken.None);
        Assert.Equal(0, job.LastCommittedSummary!.CandidateCount);
        Assert.Equal(2, smtp.Sent.Count);

        // Extract token from emailA link and verify 60-day TTL via MutableTestClock.
        var marker = "https://shop.trahien.vn/danh-gia/";
        var idx = emailA.PlainTextBody.IndexOf(marker, StringComparison.Ordinal);
        Assert.True(idx >= 0);
        var tokenStart = idx + marker.Length;
        var tokenEnd = emailA.PlainTextBody.IndexOfAny(['\r', '\n', ' '], tokenStart);
        var rawToken = Uri.UnescapeDataString(tokenEnd > tokenStart ? emailA.PlainTextBody[tokenStart..tokenEnd] : emailA.PlainTextBody[tokenStart..]);

        using var storeClient = CreateStoreClient(app);
        using (var okRes = await storeClient.GetAsync($"/api/v1/store/reviews/request/{Uri.EscapeDataString(rawToken)}"))
            Assert.Equal(HttpStatusCode.OK, okRes.StatusCode);

        // Advance clock past 60-day TTL -> 422 review_token_invalid!
        clock.Advance(TimeSpan.FromDays(60).Add(TimeSpan.FromSeconds(1)));
        using (var expiredRes = await storeClient.GetAsync($"/api/v1/store/reviews/request/{Uri.EscapeDataString(rawToken)}"))
            await AssertProblemAsync(expiredRes, HttpStatusCode.UnprocessableEntity, "review_token_invalid");
    }

    [Fact]
    public async Task ReviewInvitationIsOneEmailPerOrderAndSkipsCustomersWhoAskedNotToBeContacted()
    {
        var start = new DateTimeOffset(2026, 12, 20, 4, 0, 0, TimeSpan.Zero);
        var clock = new MutableTestClock(start);
        var smtp = new CapturingSmtpTransport();
        await using var app = await CreateHarnessAsync(clock, smtp);
        var seeded = await SeedCatalogAndDeliveredOrdersAsync(app, start.UtcDateTime);

        var secondLineId = Guid.CreateVersion7();
        var variantId = Guid.CreateVersion7();
        await using (var db = app.OwnerContext())
        {
            var first = await db.Set<OrderLine>().AsNoTracking().SingleAsync(x => x.Id == seeded.OrderLineAId);
            db.Set<Variant>().Add(new Variant
            {
                Id = variantId,
                ProductId = first.ProductId,
                Sku = "AT-RV-0001-250",
                Name = "250ml",
                PriceVnd = 3_500_000L,
                Status = "active",
                CreatedAt = start.UtcDateTime,
                UpdatedAt = start.UtcDateTime
            });
            var second = MakeOrderLine(secondLineId, first.OrderId, variantId, first.ProductId, 1, 0);
            second.Sku = "AT-RV-0001-250";
            second.ProductName = "Ấm Thứ Hai Review";
            db.Set<OrderLine>().Add(second);
            await db.SaveChangesAsync();
        }

        // Customer B asked not to be contacted: the job must not even queue a message.
        await app.ExecuteAsync("UPDATE crm.customers SET contact_status = 'do_not_contact' WHERE code = 'KH900002';");

        using var job = new SendReviewRequestsJob(
            app.Factory.Services.GetRequiredService<IServiceScopeFactory>(),
            app.Configuration,
            app.Factory.Services.GetRequiredService<IHostEnvironment>(),
            clock,
            clock,
            app.Factory.Services.GetRequiredService<ILogger<SendReviewRequestsJob>>());
        Assert.True(await job.RunOnceAsync(CancellationToken.None));
        Assert.Equal(new SendReviewRequestsRunSummary(1, 1, 0, 0), job.LastCommittedSummary);

        await using (var db = app.OwnerContext())
        {
            Assert.Equal(1, await db.OutboxMessages.CountAsync(x => x.Type == NotificationContracts.DeliveryMessageType));
            Assert.All(
                await db.Set<OrderLine>().AsNoTracking().Where(x => x.Id == seeded.OrderLineAId || x.Id == secondLineId).ToArrayAsync(),
                x => Assert.NotNull(x.ReviewRequestedAt));
            Assert.Null((await db.Set<OrderLine>().AsNoTracking().SingleAsync(x => x.Id == seeded.OrderLineBId)).ReviewRequestedAt);
        }

        await using (var scope = app.Factory.Services.CreateAsyncScope())
            await scope.ServiceProvider.GetRequiredService<OutboxBatchProcessor>().ProcessAsync(50, CancellationToken.None);

        var email = Assert.Single(smtp.Sent);
        Assert.Equal("buyer-a@example.invalid", email.ToEmail);
        Assert.Contains("Ấm Văn Lộ Chu Nê Review", email.PlainTextBody, StringComparison.Ordinal);
        Assert.Contains("Ấm Thứ Hai Review", email.PlainTextBody, StringComparison.Ordinal);
        Assert.Equal(3, email.PlainTextBody.Split("/danh-gia/").Length);
        Assert.True(await job.RunOnceAsync(CancellationToken.None));
        Assert.Equal(0, job.LastCommittedSummary!.CandidateCount);
    }

    [Fact]
    public async Task QueuedReviewInvitationIsNotSentOnceTheCustomerAsksNotToBeContacted()
    {
        var start = new DateTimeOffset(2026, 12, 20, 4, 0, 0, TimeSpan.Zero);
        var clock = new MutableTestClock(start);
        var smtp = new CapturingSmtpTransport();
        await using var app = await CreateHarnessAsync(clock, smtp);
        await SeedCatalogAndDeliveredOrdersAsync(app, start.UtcDateTime);
        using var job = new SendReviewRequestsJob(
            app.Factory.Services.GetRequiredService<IServiceScopeFactory>(),
            app.Configuration,
            app.Factory.Services.GetRequiredService<IHostEnvironment>(),
            clock,
            clock,
            app.Factory.Services.GetRequiredService<ILogger<SendReviewRequestsJob>>());
        Assert.True(await job.RunOnceAsync(CancellationToken.None));
        Assert.Equal(2, job.LastCommittedSummary!.SentCount);

        await app.ExecuteAsync("UPDATE crm.customers SET contact_status = 'do_not_contact' WHERE code = 'KH900002';");
        await using (var scope = app.Factory.Services.CreateAsyncScope())
            await scope.ServiceProvider.GetRequiredService<OutboxBatchProcessor>().ProcessAsync(50, CancellationToken.None);

        Assert.Equal("buyer-a@example.invalid", Assert.Single(smtp.Sent).ToEmail);
    }

    private sealed record SeededReviewScenario(
        Guid ProductId,
        string ProductSlug,
        Guid CustomerAId,
        Guid OrderLineAId,
        Guid OrderLineBId,
        Guid PendingLineId,
        Guid BackfilledLineId,
        Guid FullyReturnedLineId);

    private static async Task<SeededReviewScenario> SeedCatalogAndDeliveredOrdersAsync(P009Harness app, DateTime nowUtc)
    {
        var typeId = Guid.CreateVersion7();
        var productId = Guid.CreateVersion7();
        var variantId = Guid.CreateVersion7();
        var slug = "am-van-lo-review-" + productId.ToString("N")[..6];

        var customerAId = Guid.CreateVersion7();
        var customerBId = Guid.CreateVersion7();
        var orderAId = Guid.CreateVersion7();
        var lineAId = Guid.CreateVersion7();
        var orderBId = Guid.CreateVersion7();
        var lineBId = Guid.CreateVersion7();
        var pendingOrderId = Guid.CreateVersion7();
        var pendingLineId = Guid.CreateVersion7();
        var backfilledOrderId = Guid.CreateVersion7();
        var backfilledLineId = Guid.CreateVersion7();
        var returnedOrderId = Guid.CreateVersion7();
        var returnedLineId = Guid.CreateVersion7();
        var recentOrderId = Guid.CreateVersion7();
        var recentLineId = Guid.CreateVersion7();

        await using var db = app.OwnerContext();
        db.Provinces.Add(new Province { Code = "79", Name = "TP. HCM", IsActive = true, SortOrder = 1 });
        db.Wards.Add(new Ward { Code = "26734", ProvinceCode = "79", Name = "Bến Nghé", IsActive = true });
        db.Set<ProductType>().Add(new ProductType { Id = typeId, Code = "am_tra_rv", Name = "Ấm trà", SkuPrefix = "AT", IsActive = true, CreatedAt = nowUtc, UpdatedAt = nowUtc });
        db.Set<Product>().Add(new Product
        {
            Id = productId,
            ProductTypeId = typeId,
            SkuBase = "AT-RV-0001",
            Slug = slug,
            Name = "Ấm Văn Lộ Chu Nê Review",
            Status = "active",
            PublishedAt = nowUtc.AddDays(-30),
            FirstPublishedAt = nowUtc.AddDays(-30),
            CreatedAt = nowUtc.AddDays(-30),
            UpdatedAt = nowUtc.AddDays(-30)
        });
        db.Set<Variant>().Add(new Variant
        {
            Id = variantId,
            ProductId = productId,
            Sku = "AT-RV-0001-180",
            Name = "180ml",
            PriceVnd = 3_500_000L,
            Status = "active",
            CreatedAt = nowUtc.AddDays(-30),
            UpdatedAt = nowUtc.AddDays(-30)
        });
        db.Set<StockLevel>().Add(new StockLevel { VariantId = variantId, OnHand = 10, Reserved = 0, UpdatedAt = nowUtc });

        db.Set<Customer>().AddRange(
            new Customer
            {
                Id = customerAId,
                Code = "KH900001",
                FullName = "Nguyễn Văn Tuấn",
                PhoneE164 = "+84901111111",
                Email = "buyer-a@example.invalid",
                CustomerGroup = "retail",
                Origin = "web",
                AcquisitionSource = "direct",
                ContactStatus = "active",
                SearchText = "nguyen van tuan",
                CreatedAt = nowUtc.AddDays(-20),
                UpdatedAt = nowUtc.AddDays(-20)
            },
            new Customer
            {
                Id = customerBId,
                Code = "KH900002",
                FullName = "Trần Thị Lan",
                PhoneE164 = "+84902222222",
                Email = "buyer-b@example.invalid",
                CustomerGroup = "retail",
                Origin = "web",
                AcquisitionSource = "direct",
                ContactStatus = "active",
                SearchText = "tran thi lan",
                CreatedAt = nowUtc.AddDays(-20),
                UpdatedAt = nowUtc.AddDays(-20)
            });

        // Order A: web, delivered 8 days ago, valid email -> eligible for both manual link and 7-day email job.
        db.Set<PersistenceOrder>().Add(MakeOrder(orderAId, "TP261201RV01", customerAId, OrderStatus.Delivered, "buyer-a@example.invalid", false, nowUtc.AddDays(-8)));
        db.Set<OrderLine>().Add(MakeOrderLine(lineAId, orderAId, variantId, productId, 1, 0));

        // Order B: web, delivered 8 days ago, valid email -> eligible for anti-IDOR & 7-day email job.
        db.Set<PersistenceOrder>().Add(MakeOrder(orderBId, "TP261201RV02", customerBId, OrderStatus.Delivered, "buyer-b@example.invalid", false, nowUtc.AddDays(-8)));
        db.Set<OrderLine>().Add(MakeOrderLine(lineBId, orderBId, variantId, productId, 1, 0));

        // Pending order (on customer B so customer A has no active orders blocking G20 erase) -> ineligible.
        db.Set<PersistenceOrder>().Add(MakeOrder(pendingOrderId, "TP261201RV03", customerBId, OrderStatus.Pending, "buyer-b@example.invalid", false, null));
        db.Set<OrderLine>().Add(MakeOrderLine(pendingLineId, pendingOrderId, variantId, productId, 1, 0));

        // Backfilled delivered order -> ineligible.
        db.Set<PersistenceOrder>().Add(MakeOrder(backfilledOrderId, "TP261201RV04", customerAId, OrderStatus.Delivered, "buyer-a@example.invalid", true, nowUtc.AddDays(-10)));
        db.Set<OrderLine>().Add(MakeOrderLine(backfilledLineId, backfilledOrderId, variantId, productId, 1, 0));

        // Fully returned delivered order -> ineligible.
        db.Set<PersistenceOrder>().Add(MakeOrder(returnedOrderId, "TP261201RV05", customerAId, OrderStatus.Delivered, "buyer-a@example.invalid", false, nowUtc.AddDays(-10)));
        db.Set<OrderLine>().Add(MakeOrderLine(returnedLineId, returnedOrderId, variantId, productId, 1, 1));

        // Recent delivered order (6 days ago) -> skipped by 7-day email job.
        db.Set<PersistenceOrder>().Add(MakeOrder(recentOrderId, "TP261201RV06", customerAId, OrderStatus.Delivered, "buyer-a@example.invalid", false, nowUtc.AddDays(-6)));
        db.Set<OrderLine>().Add(MakeOrderLine(recentLineId, recentOrderId, variantId, productId, 1, 0));

        await db.SaveChangesAsync();
        return new SeededReviewScenario(productId, slug, customerAId, lineAId, lineBId, pendingLineId, backfilledLineId, returnedLineId);
    }

    private static PersistenceOrder MakeOrder(Guid id, string code, Guid customerId, string status, string? email, bool isBackfilled, DateTime? deliveredAt) => new()
    {
        Id = id,
        Code = code,
        Origin = OrderOrigin.Web,
        SalesChannel = SalesChannel.Web,
        CustomerId = customerId,
        Status = status,
        PaymentMethod = OrderPaymentMethod.Cod,
        PaymentStatus = status == OrderStatus.Delivered ? OrderPaymentStatus.Paid : OrderPaymentStatus.Unpaid,
        IsBackfilled = isBackfilled,
        ContactName = "Khách",
        ContactPhone = "+84901111111",
        ContactEmail = email,
        ReceiverName = "Khách",
        ReceiverPhone = "+84901111111",
        ProvinceCode = "79",
        ProvinceName = "TP. HCM",
        WardCode = "26734",
        WardName = "Bến Nghé",
        AddressLine = "12 Nguyễn Huệ",
        SubtotalVnd = 3_500_000L,
        DiscountVnd = 0L,
        ShippingFeeVnd = 0L,
        TotalVnd = 3_500_000L,
        AcquisitionSource = OrderAcquisitionSource.Direct,
        IsFirstPurchase = true,
        PlacedAt = (deliveredAt ?? DateTime.UtcNow).AddDays(-2),
        ConfirmedAt = status == OrderStatus.Delivered ? (deliveredAt ?? DateTime.UtcNow).AddDays(-2) : null,
        ShippedAt = status == OrderStatus.Delivered ? (deliveredAt ?? DateTime.UtcNow).AddDays(-1) : null,
        DeliveredAt = deliveredAt,
        CreatedAt = (deliveredAt ?? DateTime.UtcNow).AddDays(-2),
        UpdatedAt = deliveredAt ?? DateTime.UtcNow
    };

    private static OrderLine MakeOrderLine(Guid id, Guid orderId, Guid variantId, Guid productId, int qty, int returnedQty) => new()
    {
        Id = id,
        OrderId = orderId,
        VariantId = variantId,
        ProductId = productId,
        Sku = "AT-RV-0001-180",
        ProductName = "Ấm Văn Lộ Chu Nê Review",
        VariantName = "180ml",
        Quantity = qty,
        ListPriceVnd = 3_500_000L,
        UnitPriceVnd = 3_500_000L,
        PriceSource = "list",
        LineTotalVnd = 3_500_000L * qty,
        ReturnedQuantity = returnedQty
    };

    private Task<P009Harness> CreateHarnessAsync(MutableTestClock clock, CapturingSmtpTransport? smtp = null) =>
        P009Harness.CreateAsync(fixture, services =>
        {
            services.RemoveAll<TimeProvider>();
            services.RemoveAll<IClock>();
            services.AddSingleton<TimeProvider>(clock);
            services.AddSingleton<IClock>(clock);
            services.RemoveAll<IMediaStorage>();
            services.AddSingleton<IMediaStorage>(sp => sp.GetRequiredService<FakeMediaStorage>());
            services.RemoveAll<IMediaContentValidator>();
            services.AddSingleton<IMediaContentValidator, DeterministicMediaValidator>();
            services.RemoveAll<NotificationOptions>();
            services.AddSingleton(new NotificationOptions
            {
                SmtpHost = smtp is not null ? "127.0.0.1" : "",
                SmtpFromEmail = smtp is not null ? "sender@example.invalid" : "",
                StoreBaseUrl = "https://shop.trahien.vn"
            });
            if (smtp is not null)
            {
                services.RemoveAll<ISmtpTransport>();
                services.AddSingleton<ISmtpTransport>(smtp);
            }
        });

    private static HttpClient CreateStoreClient(P009Harness app) =>
        app.Factory.CreateClient(new WebApplicationFactoryClientOptions
        {
            BaseAddress = new Uri("https://localhost"),
            AllowAutoRedirect = false,
            HandleCookies = true
        });

    private static async Task<string> GetStoreCsrfAsync(HttpClient client)
    {
        using var res = await client.GetAsync("/api/v1/store/auth/csrf");
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        using var doc = JsonDocument.Parse(await res.Content.ReadAsStringAsync());
        return doc.RootElement.GetProperty("token").GetString()!;
    }

    private static async Task<HttpResponseMessage> PostStoreJsonAsync(HttpClient client, string csrf, string path, object body)
    {
        using var req = new HttpRequestMessage(HttpMethod.Post, path)
        {
            Content = new StringContent(JsonSerializer.Serialize(body, WebJson), Encoding.UTF8, "application/json")
        };
        req.Headers.Add("X-CSRF-TOKEN", csrf);
        return await client.SendAsync(req);
    }

    private static async Task<HttpClient> CreateRoleClientAsync(P009Harness app, string role)
    {
        var email = $"{role}-{Guid.NewGuid():N}@example.invalid";
        var created = await app.MutateAsync(HttpMethod.Post, "/api/v1/admin/staff", new
        {
            email,
            displayName = $"Test {role}",
            initialPassword = "RolePassword123!",
            roles = new[] { role }
        });
        Assert.True(created.StatusCode is HttpStatusCode.Created or HttpStatusCode.OK, $"Unexpected staff create status {(int)created.StatusCode}");
        created.Dispose();

        var client = app.Factory.CreateClient(new WebApplicationFactoryClientOptions
        {
            BaseAddress = new Uri("https://localhost"),
            AllowAutoRedirect = false,
            HandleCookies = true
        });

        var csrf = await GetAdminCsrfAsync(client);
        using (var login = new HttpRequestMessage(HttpMethod.Post, "/api/v1/admin/auth/login")
        {
            Content = JsonContent.Create(new { email, password = "RolePassword123!" })
        })
        {
            login.Headers.Add("X-CSRF-TOKEN", csrf);
            using var loginRes = await client.SendAsync(login);
            Assert.Equal(HttpStatusCode.OK, loginRes.StatusCode);
        }

        csrf = await GetAdminCsrfAsync(client);
        using (var change = new HttpRequestMessage(HttpMethod.Post, "/api/v1/admin/auth/change-password")
        {
            Content = JsonContent.Create(new { currentPassword = "RolePassword123!", newPassword = "NewRolePassword123!" })
        })
        {
            change.Headers.Add("X-CSRF-TOKEN", csrf);
            using var changeRes = await client.SendAsync(change);
            Assert.Equal(HttpStatusCode.NoContent, changeRes.StatusCode);
        }

        csrf = await GetAdminCsrfAsync(client);
        using (var relogin = new HttpRequestMessage(HttpMethod.Post, "/api/v1/admin/auth/login")
        {
            Content = JsonContent.Create(new { email, password = "NewRolePassword123!" })
        })
        {
            relogin.Headers.Add("X-CSRF-TOKEN", csrf);
            using var reloginRes = await client.SendAsync(relogin);
            Assert.Equal(HttpStatusCode.OK, reloginRes.StatusCode);
        }

        return client;
    }

    private static async Task<string> GetAdminCsrfAsync(HttpClient client)
    {
        using var res = await client.GetAsync("/api/v1/admin/auth/csrf");
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        using var doc = JsonDocument.Parse(await res.Content.ReadAsStringAsync());
        return doc.RootElement.GetProperty("token").GetString()!;
    }

    private static async Task<HttpResponseMessage> MutateWithClientAsync(HttpClient client, HttpMethod method, string path, object body)
    {
        var csrf = await GetAdminCsrfAsync(client);
        using var req = new HttpRequestMessage(method, path)
        {
            Content = new StringContent(JsonSerializer.Serialize(body, WebJson), Encoding.UTF8, "application/json")
        };
        req.Headers.Add("X-CSRF-TOKEN", csrf);
        return await client.SendAsync(req);
    }

    private static async Task AssertProblemAsync(HttpResponseMessage response, HttpStatusCode expectedStatus, string expectedCode)
    {
        var body = await response.Content.ReadAsStringAsync();
        Assert.True(response.StatusCode == expectedStatus, $"Expected {(int)expectedStatus} {expectedCode} but got {(int)response.StatusCode}: {body}");
        using var doc = JsonDocument.Parse(body);
        Assert.Equal(expectedCode, doc.RootElement.GetProperty("code").GetString());
    }
}
