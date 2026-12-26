using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Crm;
using TeaPremium.Application.Marketing;
using TeaPremium.Application.Marketing.Contracts;
using TeaPremium.Application.Notifications;
using TeaPremium.Application.Orders;
using TeaPremium.Application.Pricing;
using TeaPremium.Application.Time;
using TeaPremium.Application.UseCases;
using TeaPremium.Domain.Marketing;
using TeaPremium.Domain.Orders;
using TeaPremium.Infrastructure.Jobs;
using TeaPremium.Infrastructure.Notifications;
using TeaPremium.Infrastructure.Outbox;
using TeaPremium.Infrastructure.Persistence;
using static TeaPremium.IntegrationTests.CustomersApiTests;
using static TeaPremium.IntegrationTests.OrderConcurrencyTests;
using static TeaPremium.IntegrationTests.PaymentRecordingAndIdempotencyTests;
using PersistenceOrder = TeaPremium.Infrastructure.Persistence.Order;

namespace TeaPremium.IntegrationTests;

[System.Diagnostics.CodeAnalysis.SuppressMessage("Naming", "CA1707", Justification = "Preserve required BR/AC/GAP identifiers in test names.")]
public sealed class ReferralsAndVouchersTests(PlatformDatabaseFixture fixture) : IClassFixture<PlatformDatabaseFixture>
{
    private static readonly JsonSerializerOptions WebJson = new(JsonSerializerDefaults.Web);

    private sealed class MutableTestClock(DateTimeOffset initialUtc) : TimeProvider, IClock
    {
        private DateTimeOffset _utcNow = initialUtc;
        public DateTimeOffset UtcNow => _utcNow;
        public override DateTimeOffset GetUtcNow() => _utcNow;
        public void Set(DateTimeOffset nextUtc) => _utcNow = nextUtc;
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

    [Fact]
    public async Task BR_MKT_05_G10_QuoteVsOrderSelfReferralThreePointsAndLegacyEligibility()
    {
        var clock = new MutableTestClock(new DateTimeOffset(2026, 12, 10, 4, 0, 0, TimeSpan.Zero));
        await using var app = await CreateHarnessAsync(clock);
        await app.LoginAsync();

        var seeded = await SeedStoreCatalogAndLocationAsync(app, clock, priceVnd: 600_000L, onHand: 50, suffix: "ref1");

        // 1. Register referrer customer account (phone 0901111111) and issue referral code manually (BR-MKT-06).
        using var referrerClient = CreateStoreClient(app);
        var referrerCsrf = await GetStoreCsrfAsync(referrerClient);
        await RegisterCustomerAccountAsync(referrerClient, referrerCsrf, "0901111111", "Người Giới Thiệu", "Pass1234!", "referrer@example.invalid");
        referrerCsrf = await GetStoreCsrfAsync(referrerClient);

        Guid referrerCustomerId;
        await using (var db = app.OwnerContext())
        {
            referrerCustomerId = await db.Set<Customer>()
                .Where(c => c.PhoneE164 == "+84901111111")
                .Select(c => c.Id)
                .SingleAsync();
        }

        string referralCode;
        using (var issueRes = await app.MutateAsync(HttpMethod.Post, $"/api/v1/admin/customers/{referrerCustomerId:D}/referral-code", new { }))
        {
            Assert.Equal(HttpStatusCode.Created, issueRes.StatusCode);
            var issued = (await issueRes.Content.ReadFromJsonAsync<CustomerReferralCodeView>(WebJson))!;
            Assert.True(issued.Created);
            Assert.True(issued.IsActive);
            Assert.True(ReferralRules.IsValidCodeFormat(issued.Code));
            referralCode = issued.Code;
        }

        // Idempotent second call returns 200 OK with same code and Created = false.
        using (var issueAgain = await app.MutateAsync(HttpMethod.Post, $"/api/v1/admin/customers/{referrerCustomerId:D}/referral-code", new { }))
        {
            Assert.Equal(HttpStatusCode.OK, issueAgain.StatusCode);
            var issued2 = (await issueAgain.Content.ReadFromJsonAsync<CustomerReferralCodeView>(WebJson))!;
            Assert.False(issued2.Created);
            Assert.Equal(referralCode, issued2.Code);
        }

        // 2. Guest checkout quote (G10: no phone allowed; valid referral code applies 100k welcome discount).
        using var guestClient = CreateStoreClient(app);
        var guestCsrf = await GetStoreCsrfAsync(guestClient);
        await PutCartItemAsync(guestClient, guestCsrf, seeded.VariantId, 1);

        using (var oracleReq = CreatePostJson("/api/v1/store/checkout/quote", guestCsrf, """{"provinceCode":"79","phone":"0902222222"}"""))
        using (var oracleRes = await guestClient.SendAsync(oracleReq))
            await AssertProblemAsync(oracleRes, HttpStatusCode.BadRequest, "validation_failed");

        using (var quoteReq = CreatePostJson("/api/v1/store/checkout/quote", guestCsrf, new { provinceCode = "79", referralCode = referralCode.ToLowerInvariant() }))
        using (var quoteRes = await guestClient.SendAsync(quoteReq))
        {
            var quoteBody = await quoteRes.Content.ReadAsStringAsync();
            Assert.True(quoteRes.StatusCode == HttpStatusCode.OK, $"Expected 200 OK but got {(int)quoteRes.StatusCode}: {quoteBody}");
            var quote = JsonSerializer.Deserialize<StoreCheckoutQuoteView>(quoteBody, WebJson)!;
            Assert.Equal(600_000L, quote.MerchandiseVnd);
            Assert.Equal(100_000L, quote.DiscountVnd);
            Assert.Equal(30_000L, quote.ShippingFeeVnd);
            Assert.Equal(530_000L, quote.TotalVnd);
        }

        // 3. Self-referral 3-point checks (GAP-P5-09):
        // (a) contact_phone == referrer.phone
        using (var selfContactReq = CreatePostJson("/api/v1/store/checkout/orders", guestCsrf,
            BuildOrderPayload("0901111111", "0903333333", 530_000L, referralCode), Guid.NewGuid().ToString("D")))
        using (var selfContactRes = await guestClient.SendAsync(selfContactReq))
            await AssertProblemAsync(selfContactRes, HttpStatusCode.UnprocessableEntity, "referral_self_not_allowed");

        // (b) receiver_phone == referrer.phone (different contact_phone!)
        using (var selfReceiverReq = CreatePostJson("/api/v1/store/checkout/orders", guestCsrf,
            BuildOrderPayload("0902222222", "0901111111", 530_000L, referralCode), Guid.NewGuid().ToString("D")))
        using (var selfReceiverRes = await guestClient.SendAsync(selfReceiverReq))
            await AssertProblemAsync(selfReceiverRes, HttpStatusCode.UnprocessableEntity, "referral_self_not_allowed");

        // (c) Authenticated as referrer account (even with different contact_phone AND receiver_phone!)
        await PutCartItemAsync(referrerClient, referrerCsrf, seeded.VariantId, 1);
        using (var selfAcctQuote = CreatePostJson("/api/v1/store/checkout/quote", referrerCsrf, new { provinceCode = "79", referralCode }))
        using (var selfAcctQuoteRes = await referrerClient.SendAsync(selfAcctQuote))
            await AssertProblemAsync(selfAcctQuoteRes, HttpStatusCode.UnprocessableEntity, "referral_self_not_allowed");

        using (var selfAcctOrder = CreatePostJson("/api/v1/store/checkout/orders", referrerCsrf,
            BuildOrderPayload("0904444444", "0905555555", 530_000L, referralCode), Guid.NewGuid().ToString("D")))
        using (var selfAcctOrderRes = await referrerClient.SendAsync(selfAcctOrder))
            await AssertProblemAsync(selfAcctOrderRes, HttpStatusCode.UnprocessableEntity, "referral_self_not_allowed");

        // 4. AC-P5-03: Legacy customer (origin='legacy_import', had_legacy_purchase=true) -> 422 referral_not_eligible.
        await app.ExecuteAsync($"""
            INSERT INTO crm.customers(id, code, full_name, phone_e164, customer_group, origin, acquisition_source, contact_status, had_legacy_purchase, search_text)
            VALUES ('{Guid.CreateVersion7()}', 'KH505LEG', 'Khách Cũ Legacy', '+84906666666', 'retail', 'legacy_import', 'legacy', 'active', true, 'khach cu legacy');
            """);

        using (var legacyReq = CreatePostJson("/api/v1/store/checkout/orders", guestCsrf,
            BuildOrderPayload("0906666666", "0906666666", 530_000L, referralCode), Guid.NewGuid().ToString("D")))
        using (var legacyRes = await guestClient.SendAsync(legacyReq))
            await AssertProblemAsync(legacyRes, HttpStatusCode.UnprocessableEntity, "referral_not_eligible");

        // 5. Happy path: new referee places order -> 201 Created + referral pending + acquisition_source = 'referral'.
        using (var okReq = CreatePostJson("/api/v1/store/checkout/orders", guestCsrf,
            BuildOrderPayload("0907777777", "0907777777", 530_000L, referralCode), Guid.NewGuid().ToString("D")))
        using (var okRes = await guestClient.SendAsync(okReq))
        {
            Assert.Equal(HttpStatusCode.Created, okRes.StatusCode);
            var created = (await okRes.Content.ReadFromJsonAsync<StoreOrderCreatedView>(WebJson))!;
            Assert.Equal(530_000L, created.TotalVnd);

            await using var db = app.OwnerContext();
            var order = await db.Set<PersistenceOrder>().SingleAsync(o => o.Code == created.OrderCode);
            Assert.Equal(referralCode, order.ReferralCode);
            Assert.Equal("referral", order.AcquisitionSource);
            Assert.Equal(100_000L, order.DiscountVnd);

            var referee = await db.Set<Customer>().SingleAsync(c => c.Id == order.CustomerId);
            Assert.Equal("referral", referee.AcquisitionSource);
            Assert.Equal(referrerCustomerId, referee.ReferredByCustomerId);

            var referral = await db.Set<Referral>().SingleAsync(r => r.FirstOrderId == order.Id);
            Assert.Equal(referrerCustomerId, referral.ReferrerCustomerId);
            Assert.Equal(referee.Id, referral.RefereeCustomerId);
            Assert.Equal(100_000L, referral.WelcomeDiscountVnd);
            Assert.Equal(ReferralRules.StatusPending, referral.Status);
        }

        // 6. Second order by same referee trying to reuse referral code -> 422 referral_not_eligible.
        await PutCartItemAsync(guestClient, guestCsrf, seeded.VariantId, 1);
        using (var repeatReq = CreatePostJson("/api/v1/store/checkout/orders", guestCsrf,
            BuildOrderPayload("0907777777", "0907777777", 530_000L, referralCode), Guid.NewGuid().ToString("D")))
        using (var repeatRes = await guestClient.SendAsync(repeatReq))
            await AssertProblemAsync(repeatRes, HttpStatusCode.UnprocessableEntity, "referral_not_eligible");

        // 7. GET /api/v1/account/referral returns code + summary + zero referee PII, once staff verified the phone (BR-IAM-04).
        await AssertProblemAsync(await referrerClient.GetAsync("/api/v1/account/referral"), HttpStatusCode.Forbidden, "phone_verification_required");
        using (var verified = await app.MutateAsync(HttpMethod.Post, $"/api/v1/admin/customers/{referrerCustomerId:D}/verify-account-phone", new { note = "Đã gọi xác minh" }))
            Assert.Equal(HttpStatusCode.OK, verified.StatusCode);
        using (var acctRefRes = await referrerClient.GetAsync("/api/v1/account/referral"))
        {
            Assert.Equal(HttpStatusCode.OK, acctRefRes.StatusCode);
            var rawJson = await acctRefRes.Content.ReadAsStringAsync();
            Assert.DoesNotContain("0907777777", rawJson, StringComparison.Ordinal);
            Assert.DoesNotContain("+84907777777", rawJson, StringComparison.Ordinal);

            var view = JsonSerializer.Deserialize<AccountReferralView>(rawJson, WebJson)!;
            Assert.Equal(referralCode, view.ReferralCode);
            Assert.True(view.IsCodeActive);
            Assert.Equal(1, view.Summary.TotalReferrals);
            Assert.Equal(1, view.Summary.PendingCount);
            Assert.Single(view.Referrals);
        }

        // 8. GET /api/v1/admin/referrals lists the referral for marketing.write.
        using (var adminListRes = await app.Client.GetAsync("/api/v1/admin/referrals?status=pending"))
        {
            Assert.Equal(HttpStatusCode.OK, adminListRes.StatusCode);
            var page = (await adminListRes.Content.ReadFromJsonAsync<AdminReferralPage>(WebJson))!;
            Assert.Equal(1L, page.TotalItems);
            Assert.Equal(referrerCustomerId, page.Items[0].ReferrerCustomerId);
        }
    }

    [Fact]
    public async Task BR_MKT_06_07_AutoCodeOnDeliveryCommercialRefundRejectVsOverpaymentImmune()
    {
        var clock = new MutableTestClock(new DateTimeOffset(2026, 12, 10, 4, 0, 0, TimeSpan.Zero));
        var smtp = new CapturingSmtpTransport();
        await using var app = await CreateHarnessAsync(clock, smtp);
        await app.LoginAsync();

        var seeded = await SeedStoreCatalogAndLocationAsync(app, clock, priceVnd: 600_000L, onHand: 50, suffix: "ref2");

        // Create referrer customer & deliver first order -> auto-issues referral code (BR-MKT-06).
        var referrerId = await SeedAdditionalCustomerAsync(app, "KH505R1", "Chị Hoa Giới Thiệu", "+84908111111", clock.UtcNow.UtcDateTime, email: "hoa.ref@example.invalid");
        var referrerFirstOrder = await PlaceWebOrderDirectAsync(app, referrerId, seeded.VariantId, "+84908111111", null, clock.UtcNow);
        await DeliverOrderAsync(app, referrerFirstOrder.Id, clock.UtcNow);

        string referrerCode;
        await using (var db = app.OwnerContext())
        {
            var codeRow = await db.Set<ReferralCode>().SingleOrDefaultAsync(x => x.CustomerId == referrerId);
            Assert.NotNull(codeRow);
            Assert.True(codeRow!.IsActive);
            Assert.True(ReferralRules.IsValidCodeFormat(codeRow.Code));
            referrerCode = codeRow.Code;
        }

        // Case A: Cancelled order -> referral rejected synchronously.
        var (cancelOrderId, cancelRefId) = await PlaceReferredGuestOrderAsync(app, seeded.VariantId, "0908222001", referrerCode, 530_000L);
        await CommandAsync<CancelOrder, OrderSummary>(app, new(cancelOrderId, null, OrderActorType.Staff, app.OwnerId, "Khách hủy"));
        await using (var db = app.OwnerContext())
        {
            var row = await db.Set<Referral>().SingleAsync(r => r.Id == cancelRefId);
            Assert.Equal(ReferralRules.StatusRejected, row.Status);
            Assert.Equal(ReferralRules.RejectReasonOrderCancelled, row.RejectReason);
        }

        // Case B: Delivery failed -> referral rejected synchronously.
        var (failOrderId, failRefId) = await PlaceReferredGuestOrderAsync(app, seeded.VariantId, "0908222002", referrerCode, 530_000L);
        await ConfirmAndShipOrderAsync(app, failOrderId);
        await CommandAsync<MarkOrderDeliveryFailed, OrderSummary>(app, new(failOrderId, null, OrderActorType.Staff, app.OwnerId, "Không liên lạc được"));
        await using (var db = app.OwnerContext())
        {
            var row = await db.Set<Referral>().SingleAsync(r => r.Id == failRefId);
            Assert.Equal(ReferralRules.StatusRejected, row.Status);
            Assert.Equal(ReferralRules.RejectReasonOrderDeliveryFailed, row.RejectReason);
        }

        // Case C: Partial commercial refund (adjustment 50k out of 530k) -> referral rejected (BR-MKT-07 / GAP-P5-09).
        var (adjOrderId, adjRefId) = await PlaceReferredGuestOrderAsync(app, seeded.VariantId, "0908222003", referrerCode, 530_000L);
        await RecordPaymentAsync(app, adjOrderId, 530_000L, clock.UtcNow);
        await DeliverOrderAsync(app, adjOrderId, clock.UtcNow);
        await RecordRefundAsync(app, adjOrderId, RefundKind.Adjustment, 50_000L, null, clock.UtcNow);
        await using (var db = app.OwnerContext())
        {
            var row = await db.Set<Referral>().SingleAsync(r => r.Id == adjRefId);
            Assert.Equal(ReferralRules.StatusRejected, row.Status);
            Assert.Equal(ReferralRules.RejectReasonCommercialRefund, row.RejectReason);
        }

        // Case C2: Open return request defers qualification; partial return refund (kind='return') rejects referral (BR-MKT-07 / GAP-P5-09).
        var (retOrderId, retRefId) = await PlaceReferredGuestOrderAsync(app, seeded.VariantId, "0908222005", referrerCode, 530_000L);
        await RecordPaymentAsync(app, retOrderId, 530_000L, clock.UtcNow);
        await DeliverOrderAsync(app, retOrderId, clock.UtcNow);

        Guid retOrderLineId;
        var returnRequestId = Guid.CreateVersion7();
        await using (var db = app.OwnerContext())
        {
            retOrderLineId = await db.Set<OrderLine>().Where(l => l.OrderId == retOrderId).Select(l => l.Id).SingleAsync();
            db.Set<ReturnRequest>().Add(new ReturnRequest
            {
                Id = returnRequestId,
                Code = "RT261210AA01",
                OrderId = retOrderId,
                Reason = ReturnReason.Defective,
                Description = "Lỗi men ấm kiểm thử",
                Status = ReturnRequestStatus.Approved,
                Resolution = ReturnResolution.Refund,
                RequestedAt = clock.UtcNow.UtcDateTime,
                DecidedAt = clock.UtcNow.UtcDateTime,
                DecidedBy = app.OwnerId,
                CreatedBy = app.OwnerId
            });
            db.Set<ReturnLine>().Add(new ReturnLine
            {
                ReturnRequestId = returnRequestId,
                OrderLineId = retOrderLineId,
                Quantity = 1,
                Restockable = false
            });
            await db.SaveChangesAsync();
        }

        // Case D: Overpayment refund (O3b) -> referral stays pending and IS REWARDED after 7 days!
        var (overpayOrderId, overpayRefId) = await PlaceReferredGuestOrderAsync(app, seeded.VariantId, "0908222004", referrerCode, 530_000L);
        await RecordPaymentAsync(app, overpayOrderId, 600_000L, clock.UtcNow); // overpaid by 70k
        await RecordRefundAsync(app, overpayOrderId, RefundKind.Overpayment, 70_000L, null, clock.UtcNow);
        await DeliverOrderAsync(app, overpayOrderId, clock.UtcNow);

        await using (var db = app.OwnerContext())
        {
            var row = await db.Set<Referral>().SingleAsync(r => r.Id == overpayRefId);
            Assert.Equal(ReferralRules.StatusPending, row.Status);
        }

        // Day +6 -> still deferred.
        clock.Advance(TimeSpan.FromDays(6));
        var deferred = await CommandAsync<QualifyReferral, QualifyReferralOutcome>(app, new(overpayRefId));
        Assert.Equal(QualifyReferralStatus.Deferred, deferred.Status);

        // Day +7 -> Case C2 with open approved return request MUST still defer!
        clock.Advance(TimeSpan.FromDays(1));
        var deferredByReturn = await CommandAsync<QualifyReferral, QualifyReferralOutcome>(app, new(retRefId));
        Assert.Equal(QualifyReferralStatus.Deferred, deferredByReturn.Status);

        // Recording partial commercial return refund (kind='return') rejects Case C2 immediately!
        // Refresh AdminCookie after advancing simulated clock by 7 days.
        await app.LoginAsync();
        await RecordRefundAsync(app, retOrderId, RefundKind.Return, 100_000L, returnRequestId, clock.UtcNow);
        await using (var db = app.OwnerContext())
        {
            var retRefRow = await db.Set<Referral>().SingleAsync(r => r.Id == retRefId);
            Assert.Equal(ReferralRules.StatusRejected, retRefRow.Status);
            Assert.Equal(ReferralRules.RejectReasonCommercialRefund, retRefRow.RejectReason);
        }

        // Day +7 -> Case D (only overpayment refund) IS REWARDED! Voucher issued via IVoucherIssuancePort, follow-up created with staff_id=Guid.Empty, email queued & sent.
        await SeedConfirmedAccountAsync(app, referrerId, "hoa.confirmed@example.invalid", clock.UtcNow.UtcDateTime);
        var rewardTimeUtc = clock.UtcNow;
        var rewarded = await CommandAsync<QualifyReferral, QualifyReferralOutcome>(app, new(overpayRefId));
        Assert.Equal(QualifyReferralStatus.Rewarded, rewarded.Status);
        Assert.NotNull(rewarded.RewardVoucherId);

        await using (var db = app.OwnerContext())
        {
            var refRow = await db.Set<Referral>().SingleAsync(r => r.Id == overpayRefId);
            Assert.Equal(ReferralRules.StatusRewarded, refRow.Status);
            Assert.Equal(rewarded.RewardVoucherId, refRow.RewardVoucherId);

            var voucher = await db.Set<Voucher>().SingleAsync(v => v.Id == rewarded.RewardVoucherId);
            Assert.Equal("referral_reward", voucher.Kind);
            Assert.Equal(referrerId, voucher.BoundCustomerId);
            Assert.Equal(1, voucher.UsageLimit);
            Assert.Equal(rewardTimeUtc.AddDays(90).UtcDateTime, voucher.EndsAt);

            var followUp = await db.Set<Interaction>().SingleAsync(i => i.CustomerId == referrerId && i.Kind == "follow_up");
            Assert.Equal(Guid.Empty, followUp.StaffId);
            Assert.Equal(rewardTimeUtc.AddMonths(1).UtcDateTime, followUp.FollowUpAt);
            Assert.Equal(overpayOrderId, followUp.OrderId);
        }

        // Admin interactions endpoint resolves Guid.Empty -> "Hệ thống" (GAP-P5-09).
        var interactions = (await app.Client.GetFromJsonAsync<CatalogPage<CustomerInteractionView>>(
            $"/api/v1/admin/customers/{referrerId:D}/interactions", WebJson))!;
        var sysInteraction = Assert.Single(interactions.Items, i => i.Kind == "follow_up");
        Assert.Equal(Guid.Empty, sysInteraction.StaffId);
        Assert.Equal("Hệ thống", sysInteraction.StaffDisplayName);

        // Process outbox -> referral_reward_customer email delivered via SMTP.
        await using (var scope = app.Factory.Services.CreateAsyncScope())
        {
            await scope.ServiceProvider.GetRequiredService<OutboxBatchProcessor>().ProcessAsync(40, default);
        }
        var rewardMail = Assert.Single(smtp.Sent, m => m.ToEmail == "hoa.confirmed@example.invalid");
        Assert.DoesNotContain(smtp.Sent, m => m.ToEmail == "hoa.ref@example.invalid");
        Assert.Contains("Quà cảm ơn giới thiệu bạn bè", rewardMail.Subject, StringComparison.Ordinal);
    }

    [Fact]
    public async Task BR_MKT_05_SalesCanEditReferredOrderKeepingItsDiscountUntilItFallsBelowTheMinimum()
    {
        var clock = new MutableTestClock(new DateTimeOffset(2026, 12, 10, 4, 0, 0, TimeSpan.Zero));
        await using var app = await CreateHarnessAsync(clock);
        await app.LoginAsync();
        var seeded = await SeedStoreCatalogAndLocationAsync(app, clock, priceVnd: 600_000L, onHand: 50, suffix: "refedit");
        var cheaper = await AdminOrdersPricingSecurityAndBackfillTests.SeedVariantOnlyAsync(app, isUniquePiece: false, onHand: 10, priceVnd: 200_000L, avgCostVnd: 100_000L, suffix: "refedit2");
        var referrerId = await SeedAdditionalCustomerAsync(app, "KH505E1", "Chị Hoa Giới Thiệu", "+84908111199", clock.UtcNow.UtcDateTime);
        await DeliverOrderAsync(app, (await PlaceWebOrderDirectAsync(app, referrerId, seeded.VariantId, "+84908111199", null, clock.UtcNow)).Id, clock.UtcNow);
        string code;
        await using (var db = app.OwnerContext())
            code = await db.Set<ReferralCode>().Where(x => x.CustomerId == referrerId).Select(x => x.Code).SingleAsync();
        var (orderId, referralId) = await PlaceReferredGuestOrderAsync(app, seeded.VariantId, "0908222099", code, 530_000L);
        await app.LoginAsync(await CreateStaffAsync(app, "sales"), StaffNewPassword);

        // A stray note must not turn the referral discount into a manual one.
        await AdminOrderEditPricingTests.PatchAsync(app, orderId, new { discountNote = "Khách quen" });

        // 100k on 600k is above the 10% staff cap and has no note, yet nobody is granting a manual discount here.
        var more = await AdminOrderEditPricingTests.PatchAsync(app, orderId, new
        {
            lines = new[] { new { variantId = seeded.VariantId, quantity = 1 }, new { variantId = cheaper, quantity = 1 } }
        });
        Assert.Equal((800_000L, 100_000L), (more.SubtotalVnd, more.DiscountVnd));
        Assert.Empty(more.Warnings);

        var less = await AdminOrderEditPricingTests.PatchAsync(app, orderId, new { lines = new[] { new { variantId = cheaper, quantity = 2 } } });
        Assert.Equal((400_000L, 0L), (less.SubtotalVnd, less.DiscountVnd));
        var warning = Assert.Single(less.Warnings);
        Assert.Equal("referral_removed_min_order", warning.Code);
        Assert.Contains("khách không còn được giảm giá", warning.Message, StringComparison.Ordinal);
        Assert.Contains("người giới thiệu không được thưởng", warning.Message, StringComparison.Ordinal);

        async Task AssertRejectedOnceAsync()
        {
            await using var db = app.OwnerContext();
            var referral = await db.Set<Referral>().SingleAsync(x => x.Id == referralId);
            Assert.Equal((ReferralRules.StatusRejected, ReferralRules.RejectReasonOrderBelowMinimum), (referral.Status, referral.RejectReason));
            var audit = Assert.Single(await db.AuditLogs.Where(x => x.EntityType == "marketing.referrals" && x.EntityId == referralId && x.Action == "update").ToArrayAsync());
            Assert.Contains(ReferralRules.RejectReasonOrderBelowMinimum, audit.Changes, StringComparison.Ordinal);
            Assert.Equal("staff", audit.ActorType);
        }
        await AssertRejectedOnceAsync();

        // Raising the order again brings back neither the discount nor the reward.
        var raised = await AdminOrderEditPricingTests.PatchAsync(app, orderId, new { lines = new[] { new { variantId = cheaper, quantity = 5 } } });
        Assert.Equal((1_000_000L, 0L), (raised.SubtotalVnd, raised.DiscountVnd));
        Assert.Empty(raised.Warnings);
        await AssertRejectedOnceAsync();
    }

    // BR-MKT-07: the reward depends on the goods total after the edit, not on how the discount is typed in.
    [Fact]
    public async Task BR_MKT_07_OnlyAnEditThatLowersTheOrderBelowTheMinimumRejectsTheReferralWhateverTheDiscount()
    {
        var clock = new MutableTestClock(new DateTimeOffset(2026, 12, 10, 4, 0, 0, TimeSpan.Zero));
        await using var app = await CreateHarnessAsync(clock);
        await app.LoginAsync();
        var seeded = await SeedStoreCatalogAndLocationAsync(app, clock, priceVnd: 600_000L, onHand: 50, suffix: "refman");
        var cheaper = await AdminOrdersPricingSecurityAndBackfillTests.SeedVariantOnlyAsync(app, isUniquePiece: false, onHand: 50, priceVnd: 200_000L, avgCostVnd: 100_000L, suffix: "refman2");
        var referrerId = await SeedAdditionalCustomerAsync(app, "KH505E3", "Chị Hoa Giới Thiệu", "+84908111197", clock.UtcNow.UtcDateTime);
        await DeliverOrderAsync(app, (await PlaceWebOrderDirectAsync(app, referrerId, seeded.VariantId, "+84908111197", null, clock.UtcNow)).Id, clock.UtcNow);
        string code;
        await using (var db = app.OwnerContext())
            code = await db.Set<ReferralCode>().Where(x => x.CustomerId == referrerId).Select(x => x.Code).SingleAsync();

        var phone = 0;
        Task<(Guid OrderId, Guid ReferralId)> OrderAsync() => PlaceReferredGuestOrderAsync(app, seeded.VariantId, $"090822209{phone++}", code, 530_000L);
        object[] Goods(int original, int cheap) =>
            [.. new[] { (seeded.VariantId, original), (cheaper, cheap) }.Where(x => x.Item2 > 0).Select(x => new { variantId = x.Item1, quantity = x.Item2 })];
        async Task ExpectAsync((Guid OrderId, Guid ReferralId) placed, object body, long subtotalVnd, long discountVnd, bool rejectedNow, string status)
        {
            var edited = await AdminOrderEditPricingTests.PatchAsync(app, placed.OrderId, body);
            Assert.Equal((subtotalVnd, discountVnd), (edited.SubtotalVnd, edited.DiscountVnd));
            Assert.Equal(rejectedNow ? ["referral_removed_min_order"] : [], edited.Warnings.Select(x => x.Code));
            await using var db = app.OwnerContext();
            var referral = await db.Set<Referral>().SingleAsync(x => x.Id == placed.ReferralId);
            Assert.Equal((status, status == ReferralRules.StatusRejected ? ReferralRules.RejectReasonOrderBelowMinimum : null), (referral.Status, referral.RejectReason));
        }
        Task MinimumAsync(long vnd) => app.ExecuteAsync($"INSERT INTO platform.settings(key,value) VALUES ('{ReferralRules.WelcomeMinOrderSettingKey}','{vnd}') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value");
        const string pending = ReferralRules.StatusPending, rejected = ReferralRules.StatusRejected;

        // A discount typed in the same edit, or cleared in it, does not save the reward.
        var typed = await OrderAsync();
        await ExpectAsync(typed, new { lines = Goods(0, 2), discountVnd = 20_000L, discountNote = "Khách quen" }, 400_000L, 20_000L, true, rejected);
        await ExpectAsync(typed, new { lines = Goods(0, 1), discountVnd = 10_000L, discountNote = "Khách quen" }, 200_000L, 10_000L, false, rejected);
        await ExpectAsync(await OrderAsync(), new { lines = Goods(0, 2), discountVnd = 0L }, 400_000L, 0L, true, rejected);

        // The same quantity at a lower typed price lowers the goods total just as well.
        await ExpectAsync(await OrderAsync(), new
        {
            lines = new[] { new { variantId = seeded.VariantId, quantity = 1, unitPriceVnd = 400_000L, priceOverrideReason = "Hàng trưng bày" } }
        }, 400_000L, 0L, true, rejected);

        // Replacing the discount while the goods stay at or above the minimum changes nothing for the referrer; dropping below later does.
        var replaced = await OrderAsync();
        await ExpectAsync(replaced, new { lines = Goods(1, 1), discountVnd = 50_000L, discountNote = "Khách quen" }, 800_000L, 50_000L, false, pending);
        await ExpectAsync(replaced, new { lines = Goods(0, 2) }, 400_000L, 50_000L, true, rejected);

        // The shop raises the minimum afterwards: an order already below it is only judged by what an edit takes away.
        var older = await OrderAsync();
        var noLines = await OrderAsync();
        var lowered = await OrderAsync();
        await MinimumAsync(1_000_000L);
        await ExpectAsync(noLines, new { discountVnd = 0L }, 600_000L, 0L, false, pending);
        await ExpectAsync(noLines, new { internalNote = "Gọi trước khi giao" }, 600_000L, 0L, false, pending);
        await ExpectAsync(older, new { lines = Goods(1, 0) }, 600_000L, 100_000L, false, pending);
        await ExpectAsync(older, new { lines = Goods(1, 1), discountVnd = 30_000L, discountNote = "Khách quen" }, 800_000L, 30_000L, false, pending);
        await ExpectAsync(older, new { lines = Goods(1, 0) }, 600_000L, 30_000L, true, rejected);

        // A lower minimum is the one that counts.
        await MinimumAsync(300_000L);
        await ExpectAsync(lowered, new { lines = Goods(0, 2) }, 400_000L, 100_000L, false, pending);
        await ExpectAsync(lowered, new { lines = Goods(0, 1), discountVnd = 5_000L, discountNote = "Khách quen" }, 200_000L, 5_000L, true, rejected);
    }

    [Fact]
    public async Task BR_MKT_07_AnEditThatFailsKeepsTheReferralPending()
    {
        var clock = new MutableTestClock(new DateTimeOffset(2026, 12, 10, 4, 0, 0, TimeSpan.Zero));
        await using var app = await CreateHarnessAsync(clock);
        await app.LoginAsync();
        var seeded = await SeedStoreCatalogAndLocationAsync(app, clock, priceVnd: 600_000L, onHand: 50, suffix: "refroll");
        var scarce = await AdminOrdersPricingSecurityAndBackfillTests.SeedVariantOnlyAsync(app, isUniquePiece: false, onHand: 1, priceVnd: 200_000L, avgCostVnd: 100_000L, suffix: "refroll2");
        var referrerId = await SeedAdditionalCustomerAsync(app, "KH505E2", "Chị Hoa Giới Thiệu", "+84908111198", clock.UtcNow.UtcDateTime);
        await DeliverOrderAsync(app, (await PlaceWebOrderDirectAsync(app, referrerId, seeded.VariantId, "+84908111198", null, clock.UtcNow)).Id, clock.UtcNow);
        string code;
        await using (var db = app.OwnerContext())
            code = await db.Set<ReferralCode>().Where(x => x.CustomerId == referrerId).Select(x => x.Code).SingleAsync();
        var (orderId, referralId) = await PlaceReferredGuestOrderAsync(app, seeded.VariantId, "0908222098", code, 530_000L);

        var current = (await app.Client.GetFromJsonAsync<AdminOrderDetailView>($"/api/v1/admin/orders/{orderId}"))!;
        using var refused = await app.MutateAsync(HttpMethod.Patch, $"/api/v1/admin/orders/{orderId}",
            new { rowVersion = current.RowVersion, lines = new[] { new { variantId = scarce, quantity = 2 } } });
        Assert.Equal(HttpStatusCode.Conflict, refused.StatusCode);

        await using (var db = app.OwnerContext())
        {
            Assert.Equal(ReferralRules.StatusPending, (await db.Set<Referral>().SingleAsync(x => x.Id == referralId)).Status);
            Assert.Equal(100_000L, (await db.Set<PersistenceOrder>().SingleAsync(x => x.Id == orderId)).DiscountVnd);
        }
    }

    [Fact]
    public async Task BR_MKT_08_ConcurrentQualifyReferralsEnforcesHardCap20PerVietnamYearUnderAdvisoryLock()
    {
        var clock = new MutableTestClock(new DateTimeOffset(2026, 12, 20, 4, 0, 0, TimeSpan.Zero));
        await using var app = await CreateHarnessAsync(clock);
        await app.LoginAsync();

        var seeded = await SeedStoreCatalogAndLocationAsync(app, clock, priceVnd: 600_000L, onHand: 100, suffix: "cap20");
        var referrerId = await SeedAdditionalCustomerAsync(app, "KH505CAP", "Người Giới Thiệu Trần 20", "+84909111111", clock.UtcNow.UtcDateTime);

        // Seed 19 already-rewarded referrals in Vietnam year 2026 + 4 pending delivered (>7 days ago) referrals.
        var deliveredAt = clock.UtcNow.AddDays(-10).UtcDateTime;
        var pendingIds = new List<Guid>(4);

        await using (var db = app.OwnerContext())
        {
            for (var i = 0; i < 19; i++)
            {
                var refereeId = Guid.CreateVersion7();
                var orderId = Guid.CreateVersion7();
                db.Set<Customer>().Add(MakeSimpleCustomer(refereeId, $"KH505R{i:D2}", $"+849092000{i:D2}", deliveredAt));
                db.Set<PersistenceOrder>().Add(MakeDeliveredOrder(orderId, $"TP261201C{i:D2}A", refereeId, $"+849092000{i:D2}", deliveredAt));
                db.Set<Referral>().Add(new Referral
                {
                    Id = Guid.CreateVersion7(),
                    ReferrerCustomerId = referrerId,
                    RefereeCustomerId = refereeId,
                    FirstOrderId = orderId,
                    WelcomeDiscountVnd = 100_000L,
                    Status = ReferralRules.StatusRewarded,
                    CreatedAt = deliveredAt,
                    QualifiedAt = clock.UtcNow.AddDays(-1).UtcDateTime
                });
            }

            for (var i = 0; i < 4; i++)
            {
                var refereeId = Guid.CreateVersion7();
                var orderId = Guid.CreateVersion7();
                var referralId = Guid.CreateVersion7();
                pendingIds.Add(referralId);

                db.Set<Customer>().Add(MakeSimpleCustomer(refereeId, $"KH505P{i:D2}", $"+849093000{i:D2}", deliveredAt));
                db.Set<PersistenceOrder>().Add(MakeDeliveredOrder(orderId, $"TP261201P{i:D2}A", refereeId, $"+849093000{i:D2}", deliveredAt));
                db.Set<Referral>().Add(new Referral
                {
                    Id = referralId,
                    ReferrerCustomerId = referrerId,
                    RefereeCustomerId = refereeId,
                    FirstOrderId = orderId,
                    WelcomeDiscountVnd = 100_000L,
                    Status = ReferralRules.StatusPending,
                    CreatedAt = deliveredAt
                });
            }

            await db.SaveChangesAsync();
        }

        // Fire all 4 QualifyReferral commands concurrently -> advisory lock on referrer_customer_id
        // guarantees EXACTLY 1 becomes Rewarded (hitting 20/20) and 3 become QualifiedCapReached!
        var outcomes = await Task.WhenAll(pendingIds.Select(id =>
            CommandAsync<QualifyReferral, QualifyReferralOutcome>(app, new(id))));

        Assert.Equal(1, outcomes.Count(o => o.Status == QualifyReferralStatus.Rewarded));
        Assert.Equal(3, outcomes.Count(o => o.Status == QualifyReferralStatus.QualifiedCapReached));

        await using (var db = app.OwnerContext())
        {
            var totalRewarded = await db.Set<Referral>()
                .CountAsync(r => r.ReferrerCustomerId == referrerId && r.Status == ReferralRules.StatusRewarded);
            Assert.Equal(20, totalRewarded);

            var capReached = await db.Set<Referral>()
                .Where(r => r.ReferrerCustomerId == referrerId && r.Status == ReferralRules.StatusQualified)
                .ToArrayAsync();
            Assert.Equal(3, capReached.Length);
            Assert.All(capReached, r =>
            {
                Assert.Null(r.RewardVoucherId);
                Assert.Equal(ReferralRules.CapReachedReason, r.RejectReason);
            });

            var issuedVouchers = await db.Set<Voucher>()
                .CountAsync(v => v.BoundCustomerId == referrerId && v.Kind == "referral_reward");
            Assert.Equal(1, issuedVouchers);
        }
    }

    [Theory]
    [InlineData(true, false, "active")]
    [InlineData(false, true, "active")]
    [InlineData(true, true, "locked")]
    public async Task BR_MKT_07_RewardIsNotEmailedWithoutAConfirmedAddressOnAnOpenAccount(bool emailVerified, bool historyUnlocked, string status)
    {
        var clock = new MutableTestClock(new DateTimeOffset(2026, 12, 20, 4, 0, 0, TimeSpan.Zero));
        await using var app = await CreateHarnessAsync(clock, new CapturingSmtpTransport());
        var referrerId = await SeedAdditionalCustomerAsync(app, "KH505MAIL", "Người Giới Thiệu", "+84909711111", clock.UtcNow.UtcDateTime, "profile@example.invalid");
        await SeedConfirmedAccountAsync(app, referrerId, "account@example.invalid", clock.UtcNow.UtcDateTime, emailVerified, historyUnlocked, status);
        var referralId = await SeedReferralAsync(app, referrerId, "M1", ReferralRules.StatusPending, clock.UtcNow);

        var outcome = await CommandAsync<QualifyReferral, QualifyReferralOutcome>(app, new(referralId));

        Assert.Equal(QualifyReferralStatus.Rewarded, outcome.Status);
        await using var db = app.OwnerContext();
        Assert.Empty(await db.OutboxMessages.Where(x => x.Type == NotificationContracts.DeliveryMessageType).ToArrayAsync());
        Assert.Equal(1, await db.Set<Interaction>().CountAsync(x => x.CustomerId == referrerId && x.Kind == "follow_up"));
    }

    [Fact]
    public async Task BR_MKT_08_YearlyCapAndAccountPageCountEveryMergedProfile()
    {
        var clock = new MutableTestClock(new DateTimeOffset(2026, 12, 20, 4, 0, 0, TimeSpan.Zero));
        await using var app = await CreateHarnessAsync(clock);
        var kept = await SeedAdditionalCustomerAsync(app, "KH505K", "Hồ Sơ Giữ Lại", "+84909811111", clock.UtcNow.UtcDateTime);
        var firstMerged = await SeedAdditionalCustomerAsync(app, "KH505K1", "Hồ Sơ Gộp Một", "+84909811112", clock.UtcNow.UtcDateTime);
        var secondMerged = await SeedAdditionalCustomerAsync(app, "KH505K2", "Hồ Sơ Gộp Hai", "+84909811113", clock.UtcNow.UtcDateTime);
        for (var i = 0; i < 10; i++)
        {
            await SeedReferralAsync(app, firstMerged, $"A{i}", ReferralRules.StatusRewarded, clock.UtcNow);
            await SeedReferralAsync(app, secondMerged, $"B{i}", ReferralRules.StatusRewarded, clock.UtcNow);
        }
        var pending = await SeedReferralAsync(app, firstMerged, "C1", ReferralRules.StatusPending, clock.UtcNow);
        await MergeAsync(app, firstMerged, kept);
        await MergeAsync(app, secondMerged, firstMerged);
        var accountId = await SeedConfirmedAccountAsync(app, kept, "kept@example.invalid", clock.UtcNow.UtcDateTime);

        var outcome = await CommandAsync<QualifyReferral, QualifyReferralOutcome>(app, new(pending));

        Assert.Equal(QualifyReferralStatus.QualifiedCapReached, outcome.Status);
        await using var scope = app.Factory.Services.CreateAsyncScope();
        var view = await scope.ServiceProvider.GetRequiredService<IReferralStore>().GetAccountReferralAsync(accountId, clock.UtcNow, default);
        Assert.True(view.IsSuccess);
        Assert.Equal(20, view.Value.RewardedThisYearCount);
        Assert.Equal(21, view.Value.Summary.TotalReferrals);
    }

    [Fact]
    public async Task BR_MKT_05_MergedProfilesOfOnePersonAreNotRewardedAndDoNotCountAsANewFriend()
    {
        var clock = new MutableTestClock(new DateTimeOffset(2026, 12, 20, 4, 0, 0, TimeSpan.Zero));
        await using var app = await CreateHarnessAsync(clock);
        var kept = await SeedAdditionalCustomerAsync(app, "KH505S", "Một Người", "+84909911111", clock.UtcNow.UtcDateTime);
        var samePerson = await SeedReferralAsync(app, kept, "S1", ReferralRules.StatusPending, clock.UtcNow);
        var toErased = await SeedAdditionalCustomerAsync(app, "KH505S2", "Đã Gộp", "+84909911112", clock.UtcNow.UtcDateTime);
        var gone = await SeedReferralAsync(app, toErased, "S2", ReferralRules.StatusPending, clock.UtcNow);
        var erased = await SeedAdditionalCustomerAsync(app, "KH505S3", "Đã Xóa", "+84909911113", clock.UtcNow.UtcDateTime);
        await using (var db = app.OwnerContext())
            await MergeAsync(app, await db.Set<Referral>().Where(x => x.Id == samePerson).Select(x => x.RefereeCustomerId).SingleAsync(), kept);
        await MergeAsync(app, toErased, erased);
        await app.ExecuteAsync($"UPDATE crm.customers SET contact_status = 'erased', erased_at = now() WHERE id = '{erased}'");

        var self = await CommandAsync<QualifyReferral, QualifyReferralOutcome>(app, new(samePerson));
        var orphan = await CommandAsync<QualifyReferral, QualifyReferralOutcome>(app, new(gone));

        Assert.Equal((QualifyReferralStatus.Rejected, ReferralRules.RejectReasonSelfReferral), (self.Status, self.Reason));
        Assert.Equal((QualifyReferralStatus.Rejected, ReferralRules.RejectReasonReferrerErased), (orphan.Status, orphan.Reason));
        await using (var db = app.OwnerContext())
            Assert.Empty(await db.Set<Voucher>().ToArrayAsync());
        await using var scope = app.Factory.Services.CreateAsyncScope();
        Assert.True(await scope.ServiceProvider.GetRequiredService<IReferralCheckoutPort>().HasExistingReferralForRefereeAsync(kept, default));
    }

    private static async Task<Guid> SeedConfirmedAccountAsync(
        P009Harness app, Guid customerId, string email, DateTime nowUtc,
        bool emailVerified = true, bool historyUnlocked = true, string status = "active")
    {
        var id = Guid.CreateVersion7();
        await using var db = app.OwnerContext();
        db.Set<CustomerAccount>().Add(new CustomerAccount
        {
            Id = id,
            CustomerId = customerId,
            LoginPhone = NextPhone(),
            Email = email,
            EmailVerifiedAt = emailVerified ? nowUtc : null,
            HistoryUnlockedAt = historyUnlocked ? nowUtc : null,
            Status = status,
            SecurityStamp = id.ToString("N"),
            CreatedAt = nowUtc
        });
        await db.SaveChangesAsync();
        return id;
    }

    private static int _lastPhone = 500_000;
    private static string NextPhone() => $"+84919{Interlocked.Increment(ref _lastPhone):D6}";

    // One referred friend whose first order was delivered ten days ago.
    private static async Task<Guid> SeedReferralAsync(P009Harness app, Guid referrerId, string suffix, string status, DateTimeOffset now)
    {
        var deliveredAt = now.AddDays(-10).UtcDateTime;
        var refereeId = Guid.CreateVersion7();
        var orderId = Guid.CreateVersion7();
        var referralId = Guid.CreateVersion7();
        var phone = NextPhone();
        await using var db = app.OwnerContext();
        db.Set<Customer>().Add(MakeSimpleCustomer(refereeId, "KH505" + suffix + "F", phone, deliveredAt));
        db.Set<PersistenceOrder>().Add(MakeDeliveredOrder(orderId, "TP261210" + suffix.PadRight(4, 'Z'), refereeId, phone, deliveredAt));
        db.Set<Referral>().Add(new Referral
        {
            Id = referralId,
            ReferrerCustomerId = referrerId,
            RefereeCustomerId = refereeId,
            FirstOrderId = orderId,
            WelcomeDiscountVnd = 100_000L,
            Status = status,
            CreatedAt = deliveredAt,
            QualifiedAt = status == ReferralRules.StatusRewarded ? now.AddDays(-1).UtcDateTime : null
        });
        await db.SaveChangesAsync();
        return referralId;
    }

    private static Task MergeAsync(P009Harness app, Guid source, Guid target) =>
        app.ExecuteAsync($"UPDATE crm.customers SET merged_into_customer_id = '{target}', phone_e164 = NULL WHERE id = '{source}'");

    [Fact]
    public async Task BR_MKT_07_QualifyReferralsJob_FiltersActionableInSqlAndNeverStarvesBehindDeferredBatch()
    {
        var clock = new MutableTestClock(new DateTimeOffset(2026, 12, 20, 4, 0, 0, TimeSpan.Zero));
        await using var app = await CreateHarnessAsync(clock);

        var baseCreatedAt = clock.UtcNow.AddDays(-20).UtcDateTime;
        var referrerId = await SeedAdditionalCustomerAsync(app, "KH505JOB", "Người Giới Thiệu Job", "+84909411111", baseCreatedAt);
        var erasedReferrerId = Guid.CreateVersion7();
        var deferredIds = new List<Guid>(105);

        Guid readyRewardId;
        Guid readyCancelledId;
        Guid readyRefundId;
        Guid readyErasedReferrerId;

        await using (var db = app.OwnerContext())
        {
            db.Set<Customer>().Add(new Customer
            {
                Id = erasedReferrerId,
                Code = "KH505ERA",
                FullName = "Đã Xóa",
                PhoneE164 = "+84909411112",
                CustomerGroup = "retail",
                Origin = "web",
                AcquisitionSource = "direct",
                ContactStatus = "erased",
                ErasedAt = baseCreatedAt,
                SearchText = "da xoa",
                CreatedAt = baseCreatedAt,
                UpdatedAt = baseCreatedAt
            });

            // 105 older pending referrals that MUST remain Deferred (> BatchSize = 100):
            // 0..39: order still pending (not delivered);
            // 40..79: order delivered only 3 days ago (< qualify_after_days = 7);
            // 80..104: order delivered 10 days ago, but has an open return_request (requested/approved).
            for (var i = 0; i < 105; i++)
            {
                var refereeId = Guid.CreateVersion7();
                var orderId = Guid.CreateVersion7();
                var referralId = Guid.CreateVersion7();
                deferredIds.Add(referralId);

                var createdAt = baseCreatedAt.AddMinutes(i);
                var phone = $"+84909500{i:D3}";
                db.Set<Customer>().Add(MakeSimpleCustomer(refereeId, $"KH505D{i:D3}", phone, createdAt));

                PersistenceOrder order;
                if (i < 40)
                {
                    order = MakeDeliveredOrder(orderId, $"TP261202D{i:D3}", refereeId, phone, createdAt);
                    order.Status = OrderStatus.Pending;
                    order.PaymentStatus = OrderPaymentStatus.Unpaid;
                    order.ConfirmedAt = null;
                    order.ShippedAt = null;
                    order.DeliveredAt = null;
                }
                else if (i < 80)
                {
                    order = MakeDeliveredOrder(orderId, $"TP261202D{i:D3}", refereeId, phone, clock.UtcNow.AddDays(-3).UtcDateTime);
                }
                else
                {
                    order = MakeDeliveredOrder(orderId, $"TP261202D{i:D3}", refereeId, phone, clock.UtcNow.AddDays(-10).UtcDateTime);
                    db.Set<ReturnRequest>().Add(new ReturnRequest
                    {
                        Id = Guid.CreateVersion7(),
                        Code = $"RT261202D{i:D3}",
                        OrderId = orderId,
                        Reason = ReturnReason.Defective,
                        Description = "Yêu cầu trả hàng đang mở",
                        Status = i % 2 == 0 ? ReturnRequestStatus.Requested : ReturnRequestStatus.Approved,
                        Resolution = ReturnResolution.Refund,
                        RequestedAt = clock.UtcNow.AddDays(-2).UtcDateTime,
                        CreatedBy = app.OwnerId
                    });
                }

                db.Set<PersistenceOrder>().Add(order);
                db.Set<Referral>().Add(new Referral
                {
                    Id = referralId,
                    ReferrerCustomerId = referrerId,
                    RefereeCustomerId = refereeId,
                    FirstOrderId = orderId,
                    WelcomeDiscountVnd = 100_000L,
                    Status = ReferralRules.StatusPending,
                    CreatedAt = createdAt
                });
            }

            // 4 newer actionable referrals placed AFTER all 105 older deferred rows (positions #106..#109):
            var readyCreatedAt = baseCreatedAt.AddDays(5);

            // (1) Delivered 10 days ago with no open return -> Rewarded
            var rewardRefereeId = Guid.CreateVersion7();
            var rewardOrderId = Guid.CreateVersion7();
            readyRewardId = Guid.CreateVersion7();
            db.Set<Customer>().Add(MakeSimpleCustomer(rewardRefereeId, "KH505A01", "+84909600001", readyCreatedAt));
            db.Set<PersistenceOrder>().Add(MakeDeliveredOrder(rewardOrderId, "TP261205A001", rewardRefereeId, "+84909600001", clock.UtcNow.AddDays(-10).UtcDateTime));
            db.Set<Referral>().Add(new Referral
            {
                Id = readyRewardId,
                ReferrerCustomerId = referrerId,
                RefereeCustomerId = rewardRefereeId,
                FirstOrderId = rewardOrderId,
                WelcomeDiscountVnd = 100_000L,
                Status = ReferralRules.StatusPending,
                CreatedAt = readyCreatedAt.AddMinutes(1)
            });

            // (2) Cancelled order still pending -> Rejected (order_cancelled)
            var cancelRefereeId = Guid.CreateVersion7();
            var cancelOrderId = Guid.CreateVersion7();
            readyCancelledId = Guid.CreateVersion7();
            db.Set<Customer>().Add(MakeSimpleCustomer(cancelRefereeId, "KH505A02", "+84909600002", readyCreatedAt));
            var cancelledOrder = MakeDeliveredOrder(cancelOrderId, "TP261205A002", cancelRefereeId, "+84909600002", readyCreatedAt);
            cancelledOrder.Status = OrderStatus.Cancelled;
            cancelledOrder.DeliveredAt = null;
            cancelledOrder.CancelledAt = readyCreatedAt.AddHours(1);
            db.Set<PersistenceOrder>().Add(cancelledOrder);
            db.Set<Referral>().Add(new Referral
            {
                Id = readyCancelledId,
                ReferrerCustomerId = referrerId,
                RefereeCustomerId = cancelRefereeId,
                FirstOrderId = cancelOrderId,
                WelcomeDiscountVnd = 100_000L,
                Status = ReferralRules.StatusPending,
                CreatedAt = readyCreatedAt.AddMinutes(2)
            });

            // (3) Delivered only 2 days ago, but has a commercial adjustment refund -> Rejected (commercial_refund)
            var refundRefereeId = Guid.CreateVersion7();
            var refundOrderId = Guid.CreateVersion7();
            readyRefundId = Guid.CreateVersion7();
            db.Set<Customer>().Add(MakeSimpleCustomer(refundRefereeId, "KH505A03", "+84909600003", readyCreatedAt));
            db.Set<PersistenceOrder>().Add(MakeDeliveredOrder(refundOrderId, "TP261205A003", refundRefereeId, "+84909600003", clock.UtcNow.AddDays(-2).UtcDateTime));
            db.Set<Refund>().Add(new Refund
            {
                Id = Guid.CreateVersion7(),
                OrderId = refundOrderId,
                Kind = RefundKind.Adjustment,
                AmountVnd = 50_000L,
                ShippingAmountVnd = 0L,
                Method = "bank_transfer",
                Reason = "Điều chỉnh giá kiểm thử",
                RefundedAt = clock.UtcNow.AddDays(-1).UtcDateTime,
                CreatedBy = app.OwnerId,
                CreatedAt = clock.UtcNow.AddDays(-1).UtcDateTime
            });
            db.Set<Referral>().Add(new Referral
            {
                Id = readyRefundId,
                ReferrerCustomerId = referrerId,
                RefereeCustomerId = refundRefereeId,
                FirstOrderId = refundOrderId,
                WelcomeDiscountVnd = 100_000L,
                Status = ReferralRules.StatusPending,
                CreatedAt = readyCreatedAt.AddMinutes(3)
            });

            // (4) Delivered 10 days ago with erased referrer -> Rejected (referrer_erased)
            var erasedRefereeId = Guid.CreateVersion7();
            var erasedOrderId = Guid.CreateVersion7();
            readyErasedReferrerId = Guid.CreateVersion7();
            db.Set<Customer>().Add(MakeSimpleCustomer(erasedRefereeId, "KH505A04", "+84909600004", readyCreatedAt));
            db.Set<PersistenceOrder>().Add(MakeDeliveredOrder(erasedOrderId, "TP261205A004", erasedRefereeId, "+84909600004", clock.UtcNow.AddDays(-10).UtcDateTime));
            db.Set<Referral>().Add(new Referral
            {
                Id = readyErasedReferrerId,
                ReferrerCustomerId = erasedReferrerId,
                RefereeCustomerId = erasedRefereeId,
                FirstOrderId = erasedOrderId,
                WelcomeDiscountVnd = 100_000L,
                Status = ReferralRules.StatusPending,
                CreatedAt = readyCreatedAt.AddMinutes(4)
            });

            await db.SaveChangesAsync();
        }

        // Invoke QualifyReferralsJob directly using the harness DI container (matching OrderExpiryAndExtendPaymentTests).
        using var job = new QualifyReferralsJob(
            app.Factory.Services.GetRequiredService<IServiceScopeFactory>(),
            app.Configuration,
            app.Factory.Services.GetRequiredService<IHostEnvironment>(),
            clock,
            clock,
            app.Factory.Services.GetRequiredService<ILogger<QualifyReferralsJob>>());
        var ran = await job.RunOnceAsync();

        Assert.True(ran);
        Assert.NotNull(job.LastCommittedSummary);
        var summary = job.LastCommittedSummary!;
        Assert.Equal(4, summary.CandidateCount);
        Assert.Equal(1, summary.RewardedCount);
        Assert.Equal(3, summary.RejectedCount);
        Assert.Equal(0, summary.DeferredCount);
        Assert.Equal(0, summary.CapReachedCount);
        Assert.Equal(0, summary.FailedCount);

        await using (var db = app.OwnerContext())
        {
            var stillPendingCount = await db.Set<Referral>()
                .CountAsync(r => deferredIds.Contains(r.Id) && r.Status == ReferralRules.StatusPending);
            Assert.Equal(105, stillPendingCount);

            var rewardedRow = await db.Set<Referral>().SingleAsync(r => r.Id == readyRewardId);
            Assert.Equal(ReferralRules.StatusRewarded, rewardedRow.Status);
            Assert.NotNull(rewardedRow.RewardVoucherId);

            var cancelledRow = await db.Set<Referral>().SingleAsync(r => r.Id == readyCancelledId);
            Assert.Equal(ReferralRules.StatusRejected, cancelledRow.Status);
            Assert.Equal(ReferralRules.RejectReasonOrderCancelled, cancelledRow.RejectReason);

            var refundRow = await db.Set<Referral>().SingleAsync(r => r.Id == readyRefundId);
            Assert.Equal(ReferralRules.StatusRejected, refundRow.Status);
            Assert.Equal(ReferralRules.RejectReasonCommercialRefund, refundRow.RejectReason);

            var erasedRow = await db.Set<Referral>().SingleAsync(r => r.Id == readyErasedReferrerId);
            Assert.Equal(ReferralRules.StatusRejected, erasedRow.Status);
            Assert.Equal(ReferralRules.RejectReasonReferrerErased, erasedRow.RejectReason);
        }
    }

    [Fact]
    public async Task FR_PRC_03_AdminVouchersCrudAndPricingWriteAuthorizationAndConcurrency()
    {
        var clock = new MutableTestClock(new DateTimeOffset(2026, 12, 10, 4, 0, 0, TimeSpan.Zero));
        await using var app = await CreateHarnessAsync(clock);
        await app.LoginAsync();

        // 1. Sales (has marketing.write, lacks pricing.write) MUST get 403 on GET/POST/PATCH admin/vouchers.
        var salesEmail = await CreateStaffAsync(app, "sales");
        await app.LoginAsync(salesEmail, StaffNewPassword);

        using (var salesGet = await app.Client.GetAsync("/api/v1/admin/vouchers"))
            Assert.Equal(HttpStatusCode.Forbidden, salesGet.StatusCode);

        using (var salesPost = await app.MutateAsync(HttpMethod.Post, "/api/v1/admin/vouchers", new
        {
            code = "NOAUTH10",
            discountType = "fixed",
            discountValue = 50_000L,
            startsAt = clock.UtcNow,
            endsAt = clock.UtcNow.AddDays(30)
        }))
            Assert.Equal(HttpStatusCode.Forbidden, salesPost.StatusCode);

        // 2. Owner (has pricing.write) creates fixed and percent vouchers.
        await app.LoginAsync();

        // Validation: percent > 50 rejected (ck_vouchers_percent_bounds) and maxDiscountVnd on fixed rejected.
        using (var badPct = await app.MutateAsync(HttpMethod.Post, "/api/v1/admin/vouchers", new
        {
            code = "BADPCT60",
            discountType = "percent",
            discountValue = 60L,
            startsAt = clock.UtcNow,
            endsAt = clock.UtcNow.AddDays(10)
        }))
            await AssertProblemAsync(badPct, HttpStatusCode.BadRequest, "validation_failed");

        using (var badFixedMax = await app.MutateAsync(HttpMethod.Post, "/api/v1/admin/vouchers", new
        {
            code = "BADFIX1",
            discountType = "fixed",
            discountValue = 50_000L,
            maxDiscountVnd = 50_000L,
            startsAt = clock.UtcNow,
            endsAt = clock.UtcNow.AddDays(10)
        }))
            await AssertProblemAsync(badFixedMax, HttpStatusCode.BadRequest, "validation_failed");

        VoucherView created;
        using (var createRes = await app.MutateAsync(HttpMethod.Post, "/api/v1/admin/vouchers", new
        {
            code = " tet2027 ",
            discountType = "percent",
            discountValue = 15L,
            maxDiscountVnd = 200_000L,
            minOrderVnd = 500_000L,
            startsAt = clock.UtcNow,
            endsAt = clock.UtcNow.AddDays(30),
            usageLimit = 50,
            perCustomerLimit = 2
        }))
        {
            Assert.Equal(HttpStatusCode.Created, createRes.StatusCode);
            created = (await createRes.Content.ReadFromJsonAsync<VoucherView>(WebJson))!;
            Assert.Equal("TET2027", created.Code);
            Assert.Equal("manual", created.Kind);
            Assert.Equal("percent", created.DiscountType);
            Assert.Equal(15L, created.DiscountValue);
            Assert.Equal(200_000L, created.MaxDiscountVnd);
            Assert.Equal("active", created.Status);
            Assert.False(string.IsNullOrWhiteSpace(created.RowVersion));
        }

        // Duplicate code -> 409 voucher_code_exists.
        using (var dupRes = await app.MutateAsync(HttpMethod.Post, "/api/v1/admin/vouchers", new
        {
            code = "TET2027",
            discountType = "fixed",
            discountValue = 50_000L,
            startsAt = clock.UtcNow,
            endsAt = clock.UtcNow.AddDays(10)
        }))
            await AssertProblemAsync(dupRes, HttpStatusCode.Conflict, "voucher_code_exists");

        // GET list & detail
        var page = (await app.Client.GetFromJsonAsync<VoucherPage>("/api/v1/admin/vouchers?status=active&kind=manual&q=TET", WebJson))!;
        Assert.Equal(1L, page.TotalItems);
        Assert.Equal(created.Id, page.Items[0].Id);

        // PATCH updates status + usageLimit with rowVersion
        VoucherView patched;
        using (var patchRes = await app.MutateAsync(HttpMethod.Patch, $"/api/v1/admin/vouchers/{created.Id:D}", new
        {
            rowVersion = created.RowVersion,
            status = "disabled",
            usageLimit = 25
        }))
        {
            Assert.Equal(HttpStatusCode.OK, patchRes.StatusCode);
            patched = (await patchRes.Content.ReadFromJsonAsync<VoucherView>(WebJson))!;
            Assert.Equal("disabled", patched.Status);
            Assert.Equal(25, patched.UsageLimit);
            Assert.NotEqual(created.RowVersion, patched.RowVersion);
        }

        // Stale rowVersion -> 409 concurrency_conflict
        using (var staleRes = await app.MutateAsync(HttpMethod.Patch, $"/api/v1/admin/vouchers/{created.Id:D}", new
        {
            rowVersion = created.RowVersion,
            status = "active"
        }))
            await AssertProblemAsync(staleRes, HttpStatusCode.Conflict, "concurrency_conflict");

        // Once usedCount > 0, financial terms cannot be mutated -> 409 voucher_already_used.
        await app.ExecuteAsync($"UPDATE pricing.vouchers SET used_count = 1 WHERE id = '{created.Id:D}';");
        var refreshed = (await app.Client.GetFromJsonAsync<VoucherView>($"/api/v1/admin/vouchers/{created.Id:D}", WebJson))!;
        using (var mutateUsedRes = await app.MutateAsync(HttpMethod.Patch, $"/api/v1/admin/vouchers/{created.Id:D}", new
        {
            rowVersion = refreshed.RowVersion,
            discountValue = 20L
        }))
            await AssertProblemAsync(mutateUsedRes, HttpStatusCode.Conflict, "voucher_already_used");

        // Audit log exists for pricing.vouchers with allowed code/status values.
        await using (var db = app.OwnerContext())
        {
            var auditCount = await db.AuditLogs.CountAsync(a => a.EntityType == "pricing.vouchers" && a.EntityId == created.Id);
            Assert.True(auditCount >= 2);
        }
    }

    private Task<P009Harness> CreateHarnessAsync(MutableTestClock clock, CapturingSmtpTransport? smtp = null) =>
        P009Harness.CreateAsync(fixture, services =>
        {
            services.RemoveAll<TimeProvider>();
            services.RemoveAll<IClock>();
            services.AddSingleton<TimeProvider>(clock);
            services.AddSingleton<IClock>(clock);
            if (smtp is not null)
            {
                services.RemoveAll<ISmtpTransport>();
                services.RemoveAll<NotificationOptions>();
                services.AddSingleton<ISmtpTransport>(smtp);
                services.AddSingleton(new NotificationOptions
                {
                    SmtpHost = "127.0.0.1",
                    SmtpFromEmail = "sender@example.invalid",
                    StoreBaseUrl = "https://shop.trahien.vn"
                });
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

    private static HttpRequestMessage CreatePostJson(string path, string csrf, object body, string? idempotencyKey = null)
    {
        var json = body is string raw ? raw : JsonSerializer.Serialize(body, WebJson);
        var req = new HttpRequestMessage(HttpMethod.Post, path)
        {
            Content = new StringContent(json, Encoding.UTF8, "application/json")
        };
        req.Headers.Add("X-CSRF-TOKEN", csrf);
        if (idempotencyKey is not null) req.Headers.Add("Idempotency-Key", idempotencyKey);
        return req;
    }

    private static async Task PutCartItemAsync(HttpClient client, string csrf, Guid variantId, int qty)
    {
        using var req = new HttpRequestMessage(HttpMethod.Put, $"/api/v1/store/cart/items/{variantId:D}")
        {
            Content = new StringContent(JsonSerializer.Serialize(new { quantity = qty }, WebJson), Encoding.UTF8, "application/json")
        };
        req.Headers.Add("X-CSRF-TOKEN", csrf);
        using var res = await client.SendAsync(req);
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
    }

    private static async Task RegisterCustomerAccountAsync(HttpClient client, string csrf, string phone, string fullName, string password, string email)
    {
        using var req = CreatePostJson("/api/v1/account/auth/register", csrf, new { phone, fullName, password, email });
        using var res = await client.SendAsync(req);
        Assert.Equal(HttpStatusCode.Created, res.StatusCode);
    }

    private static object BuildOrderPayload(string contactPhone, string receiverPhone, long expectedTotalVnd, string? referralCode) => new
    {
        contact = new { name = "Khách Thử Nghiệm", phone = contactPhone, email = "buyer@example.invalid" },
        shipping = new
        {
            receiverName = "Người Nhận Thử",
            receiverPhone,
            provinceCode = "79",
            wardCode = "26734",
            addressLine = "12 Nguyễn Huệ"
        },
        paymentMethod = "cod",
        acceptTerms = true,
        marketingConsent = false,
        expectedTotalVnd,
        referralCode
    };

    private static async Task<(Guid VariantId, Guid ProductId)> SeedStoreCatalogAndLocationAsync(
        P009Harness app,
        MutableTestClock clock,
        long priceVnd,
        int onHand,
        string suffix)
    {
        var csv = "province_code,province_name,ward_code,ward_name\n"
            + "79,TP. Hồ Chí Minh,,\n"
            + "79,TP. Hồ Chí Minh,26734,Phường Bến Nghé\n"
            + "79,TP. Hồ Chí Minh,79001,Phuong 1\n";
        var bundle = P009ImportTests.Bundle(1, csv);
        var plan = await app.PlanAsync(bundle);
        var execution = app.Approve(bundle, plan);
        var savedClock = clock.UtcNow;
        clock.Set(execution.Approval!.ApprovedAt.AddSeconds(1));
        var applied = await app.ApplyAsync(bundle, execution);
        clock.Set(savedClock);
        Assert.True(applied.IsSuccess, applied.IsSuccess ? "" : applied.Error.Code);

        var (_, productId, variantId, _) = await SeedProductVariantAndCustomerAsync(app, false, onHand, priceVnd, suffix: suffix);
        return (variantId, productId);
    }

    private static async Task<Guid> SeedAdditionalCustomerAsync(
        P009Harness app,
        string code,
        string fullName,
        string phoneE164,
        DateTime nowUtc,
        string? email = null)
    {
        var id = Guid.CreateVersion7();
        await using var db = app.OwnerContext();
        db.Set<Customer>().Add(new Customer
        {
            Id = id,
            Code = code,
            FullName = fullName,
            PhoneE164 = phoneE164,
            Email = email,
            CustomerGroup = "retail",
            Origin = "web",
            AcquisitionSource = "direct",
            ContactStatus = "active",
            SearchText = fullName.ToLowerInvariant(),
            CreatedAt = nowUtc,
            UpdatedAt = nowUtc
        });
        await db.SaveChangesAsync();
        return id;
    }

    private static Customer MakeSimpleCustomer(Guid id, string code, string phoneE164, DateTime createdAtUtc) => new()
    {
        Id = id,
        Code = code,
        FullName = "Khách " + code,
        PhoneE164 = phoneE164,
        CustomerGroup = "retail",
        Origin = "web",
        AcquisitionSource = "referral",
        ContactStatus = "active",
        SearchText = code.ToLowerInvariant(),
        CreatedAt = createdAtUtc,
        UpdatedAt = createdAtUtc
    };

    private static PersistenceOrder MakeDeliveredOrder(Guid orderId, string code, Guid customerId, string phoneE164, DateTime deliveredAtUtc) => new()
    {
        Id = orderId,
        Code = code,
        Origin = OrderOrigin.Web,
        SalesChannel = SalesChannel.Web,
        CustomerId = customerId,
        Status = OrderStatus.Delivered,
        PaymentMethod = OrderPaymentMethod.Cod,
        PaymentStatus = OrderPaymentStatus.Paid,
        ContactName = "Khách",
        ContactPhone = phoneE164,
        ReceiverName = "Khách",
        ReceiverPhone = phoneE164,
        ProvinceCode = "79",
        ProvinceName = "TP. HCM",
        WardCode = "26734",
        WardName = "Bến Nghé",
        AddressLine = "12 Nguyễn Huệ",
        SubtotalVnd = 600_000L,
        DiscountVnd = 100_000L,
        ShippingFeeVnd = 30_000L,
        TotalVnd = 530_000L,
        AcquisitionSource = OrderAcquisitionSource.Referral,
        IsFirstPurchase = true,
        PlacedAt = deliveredAtUtc.AddDays(-2),
        ConfirmedAt = deliveredAtUtc.AddDays(-2),
        ShippedAt = deliveredAtUtc.AddDays(-1),
        DeliveredAt = deliveredAtUtc,
        CreatedAt = deliveredAtUtc.AddDays(-2),
        UpdatedAt = deliveredAtUtc
    };

    private static async Task<(Guid OrderId, Guid ReferralId)> PlaceReferredGuestOrderAsync(
        P009Harness app,
        Guid variantId,
        string phone,
        string referralCode,
        long expectedTotalVnd)
    {
        using var client = CreateStoreClient(app);
        var csrf = await GetStoreCsrfAsync(client);
        await PutCartItemAsync(client, csrf, variantId, 1);

        using var req = CreatePostJson("/api/v1/store/checkout/orders", csrf,
            BuildOrderPayload(phone, phone, expectedTotalVnd, referralCode), Guid.NewGuid().ToString("D"));
        using var res = await client.SendAsync(req);
        var orderBody = await res.Content.ReadAsStringAsync();
        Assert.True(res.StatusCode == HttpStatusCode.Created, $"Expected 201 Created but got {(int)res.StatusCode}: {orderBody}");
        var created = JsonSerializer.Deserialize<StoreOrderCreatedView>(orderBody, WebJson)!;

        await using var db = app.OwnerContext();
        var orderId = await db.Set<PersistenceOrder>().Where(o => o.Code == created.OrderCode).Select(o => o.Id).SingleAsync();
        var referralId = await db.Set<Referral>().Where(r => r.FirstOrderId == orderId).Select(r => r.Id).SingleAsync();
        return (orderId, referralId);
    }

    private static Task<OrderSummary> PlaceWebOrderDirectAsync(
        P009Harness app,
        Guid customerId,
        Guid variantId,
        string phoneE164,
        string? referralCode,
        DateTimeOffset now) =>
        CommandAsync<CreateWebOrder, OrderSummary>(app, new(
            customerId,
            null,
            OrderPaymentMethod.Cod,
            new OrderContactSnapshot("Khách", phoneE164, null, "Khách", phoneE164, "79", "TP. HCM", "26734", "Bến Nghé", "12 Nguyễn Huệ"),
            [new OrderLineRequest(variantId, 1)],
            null,
            referralCode,
            null,
            new OrderAttributionSnapshot(OrderAcquisitionSource.Direct, true),
            null));

    private static async Task ConfirmAndShipOrderAsync(P009Harness app, Guid orderId)
    {
        string currentStatus;
        await using (var db = app.OwnerContext())
        {
            currentStatus = await db.Set<PersistenceOrder>()
                .Where(o => o.Id == orderId)
                .Select(o => o.Status)
                .SingleAsync();
        }

        if (currentStatus == OrderStatus.Pending)
        {
            await CommandAsync<ConfirmOrder, OrderSummary>(app, new(orderId, null, OrderActorType.Staff, app.OwnerId, true, "Đã xác nhận"));
        }

        await CommandAsync<CreateOrderShipment, ShipmentDetailView>(
            app,
            new(orderId, "GHN", "GHN" + orderId.ToString("N")[^10..], 25_000L, null, app.OwnerId));
    }

    private static async Task DeliverOrderAsync(P009Harness app, Guid orderId, DateTimeOffset deliveredAt)
    {
        await ConfirmAndShipOrderAsync(app, orderId);
        await CommandAsync<MarkOrderDelivered, OrderSummary>(app, new(orderId, null, OrderActorType.Staff, app.OwnerId, deliveredAt, "Đã giao"));
    }

    private static async Task RecordPaymentAsync(P009Harness app, Guid orderId, long amountVnd, DateTimeOffset receivedAt)
    {
        using var res = await PostIdempotentJsonAsync(app.Client, $"/api/v1/admin/orders/{orderId:D}/payments",
            new { method = "bank_transfer", amountVnd, receivedAt }, Guid.NewGuid().ToString("D"));
        var body = await res.Content.ReadAsStringAsync();
        Assert.True(res.StatusCode == HttpStatusCode.OK, $"RecordPayment expected 200 but got {(int)res.StatusCode}: {body}");
    }

    private static async Task RecordRefundAsync(P009Harness app, Guid orderId, string kind, long amountVnd, Guid? returnRequestId, DateTimeOffset refundedAt)
    {
        using var res = await PostIdempotentJsonAsync(app.Client, $"/api/v1/admin/orders/{orderId:D}/refunds",
            new
            {
                kind,
                amountVnd,
                shippingAmountVnd = 0L,
                method = "bank_transfer",
                reason = "Hoàn tiền kiểm thử " + kind,
                returnRequestId,
                refundedAt
            },
            Guid.NewGuid().ToString("D"));
        var body = await res.Content.ReadAsStringAsync();
        Assert.True(res.StatusCode == HttpStatusCode.OK, $"RecordRefund expected 200 but got {(int)res.StatusCode}: {body}");
    }

    private static async Task<T> CommandAsync<TCommand, T>(P009Harness app, TCommand command)
        where TCommand : ICommand<T>
    {
        await using var scope = app.Factory.Services.CreateAsyncScope();
        var result = await scope.ServiceProvider.GetRequiredService<ICommandHandler<TCommand, T>>().Handle(command, default);
        Assert.True(result.IsSuccess, result.IsSuccess ? "" : $"{result.Error.Code}: {result.Error.Message}");
        return result.Value;
    }

    private static async Task AssertProblemAsync(HttpResponseMessage response, HttpStatusCode expectedStatus, string expectedCode)
    {
        var body = await response.Content.ReadAsStringAsync();
        Assert.True(response.StatusCode == expectedStatus, $"Expected {(int)expectedStatus} {expectedCode} but got {(int)response.StatusCode}: {body}");
        using var doc = JsonDocument.Parse(body);
        Assert.Equal(expectedCode, doc.RootElement.GetProperty("code").GetString());
    }
}
