using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Npgsql;
using TeaPremium.Api.Iam;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Crm;
using TeaPremium.Application.Crm.Contracts;
using TeaPremium.Application.Finance;
using TeaPremium.Application.Marketing;
using TeaPremium.Application.Marketing.Contracts;
using TeaPremium.Application.Time;
using TeaPremium.Infrastructure.Persistence;
using static TeaPremium.IntegrationTests.AdminOrdersPricingSecurityAndBackfillTests;
using static TeaPremium.IntegrationTests.CustomersApiTests;
using static TeaPremium.IntegrationTests.OrderConcurrencyTests;

namespace TeaPremium.IntegrationTests;

[System.Diagnostics.CodeAnalysis.SuppressMessage("Naming", "CA1707", Justification = "Preserve required BR/AC/GAP/G identifiers in test names.")]
public sealed class CampaignsAndConsentGateTests(PlatformDatabaseFixture fixture) : IClassFixture<PlatformDatabaseFixture>
{
    private const string CampaignsRoot = "/api/v1/admin/campaigns";
    private const string ExpensesRoot = "/api/v1/admin/expenses";
    private static readonly JsonSerializerOptions WebJson = new(JsonSerializerDefaults.Web);

    private sealed class MutableClock(DateTimeOffset utcNow) : IClock
    {
        public DateTimeOffset UtcNow { get; set; } = utcNow;
    }

    [Fact]
    public async Task GapP512CampaignCrudXminStateMachineProductsNullPayloadAndAuditRedaction()
    {
        var clock = new MutableClock(new DateTimeOffset(2026, 12, 7, 8, 0, 0, TimeSpan.Zero));
        await using var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions { Clock = clock });
        await app.LoginAsync();

        var (_, productId1, _, _) = await SeedProductVariantAndCustomerAsync(app, isUniquePiece: false, onHand: 5, priceVnd: 1_500_000L, suffix: "p502a");
        var (_, productId2, _, _) = await SeedProductVariantAndCustomerAsync(app, isUniquePiece: false, onHand: 5, priceVnd: 2_500_000L, suffix: "p502b");

        // RBAC: content cannot access campaigns (403); sales can (has marketing.write).
        var contentEmail = await CreateStaffAsync(app, "content");
        using (var contentClient = app.Factory.CreateClient(new WebApplicationFactoryClientOptions { BaseAddress = new("https://localhost"), AllowAutoRedirect = false }))
        {
            await LoginClientAsync(contentClient, contentEmail, StaffNewPassword);
            using var resp = await contentClient.GetAsync(CampaignsRoot);
            await AssertProblemAsync(resp, HttpStatusCode.Forbidden, "forbidden");
        }

        // Reject ends_at < starts_at and Open Redirect landingPath.
        using (var badDates = await app.MutateAsync(HttpMethod.Post, CampaignsRoot, new
        {
            code = "bad-dates-camp",
            name = "Chiến dịch sai ngày",
            kind = "new_arrival",
            channel = "zalo_personal",
            startsAt = "2026-12-20T00:00:00Z",
            endsAt = "2026-12-10T00:00:00Z"
        }))
            await AssertProblemAsync(badDates, HttpStatusCode.BadRequest, "validation_failed");

        using (var badRedirect = await app.MutateAsync(HttpMethod.Post, CampaignsRoot, new
        {
            code = "bad-redirect-camp",
            name = "Chiến dịch open redirect",
            kind = "new_arrival",
            channel = "zalo_personal",
            landingPath = "https://evil.example/phish"
        }))
            await AssertProblemAsync(badRedirect, HttpStatusCode.BadRequest, "validation_failed");

        // Create campaign in draft status with initial product.
        using var createResp = await app.MutateAsync(HttpMethod.Post, CampaignsRoot, new
        {
            code = "am-tu-sa-tet-2026",
            name = "Ra mắt Ấm Tử Sa Tết 2026 bí mật",
            kind = "new_arrival",
            channel = "zalo_personal",
            landingPath = "/san-pham/am-tu-sa",
            messageTemplate = "Chào {ten}, xem {san_pham} tại {link}",
            startsAt = "2026-12-10T00:00:00Z",
            endsAt = "2026-12-31T23:59:59Z",
            budgetVnd = 3_000_000L,
            productIds = new[] { productId1 }
        });
        Assert.Equal(HttpStatusCode.Created, createResp.StatusCode);
        Assert.True(createResp.Headers.CacheControl?.NoStore);
        var created = (await createResp.Content.ReadFromJsonAsync<CampaignDetailView>(WebJson))!;
        Assert.Equal("draft", created.Status);
        Assert.Single(created.Products);
        Assert.Equal(productId1, created.Products[0].ProductId);

        // Duplicate code -> 409 campaign_code_exists.
        using (var dupResp = await app.MutateAsync(HttpMethod.Post, CampaignsRoot, new
        {
            code = "am-tu-sa-tet-2026",
            name = "Trùng mã",
            kind = "new_arrival",
            channel = "zalo_personal"
        }))
            await AssertProblemAsync(dupResp, HttpStatusCode.Conflict, "campaign_code_exists");

        // Replace products via PUT /products.
        using var putProdsResp = await app.MutateAsync(HttpMethod.Put, $"{CampaignsRoot}/{created.Id}/products", new
        {
            productIds = new[] { productId1, productId2 },
            rowVersion = created.RowVersion
        });
        Assert.Equal(HttpStatusCode.OK, putProdsResp.StatusCode);
        var afterProds = (await putProdsResp.Content.ReadFromJsonAsync<CampaignDetailView>(WebJson))!;
        Assert.Equal(2, afterProds.Products.Count);
        Assert.NotEqual(created.RowVersion, afterProds.RowVersion);

        // Stale rowVersion on PATCH -> 409 concurrency_conflict.
        using (var stalePatch = await app.MutateAsync(HttpMethod.Patch, $"{CampaignsRoot}/{created.Id}", new
        {
            rowVersion = created.RowVersion,
            name = "Bị ghi đè"
        }))
            await AssertProblemAsync(stalePatch, HttpStatusCode.Conflict, "concurrency_conflict");

        // Illegal transition draft -> completed -> 409 invalid_status_transition.
        using (var illegalJump = await app.MutateAsync(HttpMethod.Patch, $"{CampaignsRoot}/{created.Id}", new
        {
            rowVersion = afterProds.RowVersion,
            status = "completed"
        }))
            await AssertProblemAsync(illegalJump, HttpStatusCode.Conflict, "invalid_status_transition");

        // Valid transition draft -> active.
        using var activateResp = await app.MutateAsync(HttpMethod.Patch, $"{CampaignsRoot}/{created.Id}", new
        {
            rowVersion = afterProds.RowVersion,
            status = "active"
        });
        Assert.Equal(HttpStatusCode.OK, activateResp.StatusCode);
        var active = (await activateResp.Content.ReadFromJsonAsync<CampaignDetailView>(WebJson))!;
        Assert.Equal("active", active.Status);

        // Null array elements in preview/generate must return 400 validation_failed (0 NRE, 0 500s).
        var csrf = (await app.Client.GetFromJsonAsync<CsrfResponse>("/api/v1/admin/auth/csrf"))!.Token;
        foreach (var rawPayload in new[]
        {
            """{"customerGroups":[null]}""",
            """{"tagIds":[null]}""",
            """{"interests":[null]}"""
        })
        {
            using var req = new HttpRequestMessage(HttpMethod.Post, $"{CampaignsRoot}/{created.Id}/recipients/preview")
            {
                Content = new StringContent(rawPayload, Encoding.UTF8, "application/json")
            };
            req.Headers.Add("X-CSRF-TOKEN", csrf);
            using var resp = await app.Client.SendAsync(req);
            await AssertProblemAsync(resp, HttpStatusCode.BadRequest, "validation_failed");
        }

        // Transition active -> completed (terminal).
        using var completeResp = await app.MutateAsync(HttpMethod.Patch, $"{CampaignsRoot}/{created.Id}", new
        {
            rowVersion = active.RowVersion,
            status = "completed"
        });
        Assert.Equal(HttpStatusCode.OK, completeResp.StatusCode);
        var completed = (await completeResp.Content.ReadFromJsonAsync<CampaignDetailView>(WebJson))!;
        Assert.Equal("completed", completed.Status);

        // Terminal completed cannot reopen to active/draft/cancelled -> 409 invalid_status_transition.
        foreach (var targetStatus in new[] { "draft", "active", "cancelled" })
        {
            using var reopen = await app.MutateAsync(HttpMethod.Patch, $"{CampaignsRoot}/{created.Id}", new
            {
                rowVersion = completed.RowVersion,
                status = targetStatus
            });
            await AssertProblemAsync(reopen, HttpStatusCode.Conflict, "invalid_status_transition");
        }

        // Terminal completed blocks PUT products and POST recipients -> 409 campaign_closed.
        using (var closedProds = await app.MutateAsync(HttpMethod.Put, $"{CampaignsRoot}/{created.Id}/products", new
        {
            productIds = new[] { productId1 },
            rowVersion = completed.RowVersion
        }))
            await AssertProblemAsync(closedProds, HttpStatusCode.Conflict, "campaign_closed");

        using (var closedGen = await app.MutateAsync(HttpMethod.Post, $"{CampaignsRoot}/{created.Id}/recipients", new { }))
            await AssertProblemAsync(closedGen, HttpStatusCode.Conflict, "campaign_closed");

        // Audit policy verification: name & message_template must be redacted in platform.audit_logs.
        await using var db = app.OwnerContext();
        var auditRows = await db.AuditLogs.AsNoTracking()
            .Where(a => a.EntityType == "marketing.campaigns" && a.EntityId == created.Id)
            .ToArrayAsync();
        Assert.NotEmpty(auditRows);
        Assert.All(auditRows, row =>
        {
            Assert.DoesNotContain("bí mật", row.Changes, StringComparison.Ordinal);
            Assert.DoesNotContain("{san_pham}", row.Changes, StringComparison.Ordinal);
        });
    }

    [Fact]
    public async Task AcP501BrMkt01BrCrm09ConsentGateWithP506WithdrawCare180DayCooldownAndTrackingLinks()
    {
        var now = new DateTimeOffset(2026, 12, 7, 9, 0, 0, TimeSpan.Zero);
        var clock = new MutableClock(now);
        await using var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions { Clock = clock });
        await app.LoginAsync();

        // Seed 8 customers covering every exclusion branch + P5-06 withdraw_consent flow.
        var cEligible = await CreateCustomerAsync(app, new { fullName = "Khách Đủ Điều Kiện", phone = "0905111001" });
        var cNoConsent = await CreateCustomerAsync(app, new { fullName = "Khách Chưa Consent", phone = "0905111002" });
        var cWithdrawnP506 = await CreateCustomerAsync(app, new { fullName = "Khách Rút Consent P5-06", phone = "0905111003" });
        var cDoNotContact = await CreateCustomerAsync(app, new { fullName = "Khách Từ Chối Liên Hệ", phone = "0905111004", contactStatus = "do_not_contact" });
        var cErased = await CreateCustomerAsync(app, new { fullName = "Khách Đã Xóa", phone = "0905111005" });
        var cRecentOther = await CreateCustomerAsync(app, new { fullName = "Khách Mới Nhận Tin 5 Ngày Trước", phone = "0905111006" });
        var cCareRecent = await CreateCustomerAsync(app, new { fullName = "Khách Đã Nhận Care 30 Ngày Trước", phone = "0905111007" });
        var cCareOld = await CreateCustomerAsync(app, new { fullName = "Khách Nhận Care 190 Ngày Trước", phone = "0905111008" });

        // Grant consent to cEligible, cDoNotContact, cRecentOther, and cWithdrawnP506 (then revoke cWithdrawnP506 as P5-06 withdrawal).
        foreach (var custId in new[] { cEligible.Id, cDoNotContact.Id, cRecentOther.Id, cWithdrawnP506.Id })
        {
            using var grantResp = await app.MutateAsync(HttpMethod.Put, $"{CustomersRoot}/{custId}/consents", new
            {
                channel = "zalo_personal",
                purpose = "marketing_new_products",
                status = "granted",
                evidence = "Khách xác nhận đồng ý"
            });
            Assert.Equal(HttpStatusCode.OK, grantResp.StatusCode);
        }

        // Simulate P5-06 customer self-withdrawal on cWithdrawnP506 (source='account', status='revoked').
        var priorCampaignOtherId = Guid.CreateVersion7();
        var priorCampaignCareId = Guid.CreateVersion7();
        var priorLinkRecent = Guid.CreateVersion7();
        var priorLinkCare30 = Guid.CreateVersion7();
        var priorLinkCare190 = Guid.CreateVersion7();

        await app.ExecuteAsync($"""
UPDATE crm.consents SET status = 'revoked', source = 'account', evidence = 'account_settings', captured_at = '2026-12-07T08:30:00Z'
WHERE customer_id = '{cWithdrawnP506.Id}' AND channel = 'zalo_personal' AND purpose = 'marketing_new_products';

UPDATE crm.customers SET contact_status = 'erased', erased_at = '2026-12-01T00:00:00Z', full_name = '[Đã xóa]', phone_e164 = NULL, zalo_name = NULL, search_text = ''
WHERE id = '{cErased.Id}';

INSERT INTO marketing.campaigns(id,code,name,kind,channel,status,created_by,created_at,updated_at) VALUES
 ('{priorCampaignOtherId}','prior-other','Chiến dịch trước','promotion','zalo_personal','completed','{app.OwnerId}','2026-11-01T00:00:00Z','2026-11-01T00:00:00Z'),
 ('{priorCampaignCareId}','prior-care','Chiến dịch chăm sóc trước','care','zalo_personal','completed','{app.OwnerId}','2026-05-01T00:00:00Z','2026-05-01T00:00:00Z');

INSERT INTO marketing.tracking_links(id,code,target_path,campaign_id,customer_id,channel,created_by,created_at) VALUES
 ('{priorLinkRecent}','PrRec001','/','{priorCampaignOtherId}','{cRecentOther.Id}','zalo_personal','{app.OwnerId}','2026-12-02T00:00:00Z'),
 ('{priorLinkCare30}','PrCar030','/','{priorCampaignCareId}','{cCareRecent.Id}','zalo_personal','{app.OwnerId}','2026-11-07T00:00:00Z'),
 ('{priorLinkCare190}','PrCar190','/','{priorCampaignCareId}','{cCareOld.Id}','zalo_personal','{app.OwnerId}','2026-05-30T00:00:00Z');

INSERT INTO marketing.campaign_recipients(id,campaign_id,customer_id,tracking_link_id,status,sent_at,sent_by) VALUES
 ('{Guid.CreateVersion7()}','{priorCampaignOtherId}','{cRecentOther.Id}','{priorLinkRecent}','sent','2026-12-02T09:00:00Z','{app.OwnerId}'),
 ('{Guid.CreateVersion7()}','{priorCampaignCareId}','{cCareRecent.Id}','{priorLinkCare30}','sent','2026-11-07T09:00:00Z','{app.OwnerId}'),
 ('{Guid.CreateVersion7()}','{priorCampaignCareId}','{cCareOld.Id}','{priorLinkCare190}','sent','2026-05-30T09:00:00Z','{app.OwnerId}');
""");

        // 1. Create new_arrival campaign on zalo_personal -> ONLY cEligible should pass!
        using var newArrResp = await app.MutateAsync(HttpMethod.Post, CampaignsRoot, new
        {
            code = "hang-moi-thang-12",
            name = "Hàng mới tháng 12",
            kind = "new_arrival",
            channel = "zalo_personal",
            landingPath = "/san-pham/tra-shan-tuyet"
        });
        Assert.Equal(HttpStatusCode.Created, newArrResp.StatusCode);
        var newArrCamp = (await newArrResp.Content.ReadFromJsonAsync<CampaignDetailView>(WebJson))!;

        using var previewNewArrResp = await app.MutateAsync(HttpMethod.Post, $"{CampaignsRoot}/{newArrCamp.Id}/recipients/preview", new { });
        Assert.Equal(HttpStatusCode.OK, previewNewArrResp.StatusCode);
        var previewNewArr = (await previewNewArrResp.Content.ReadFromJsonAsync<CampaignRecipientPreviewView>(WebJson))!;

        Assert.Equal(8, previewNewArr.MatchedCount);
        Assert.Equal(1, previewNewArr.EligibleCount);
        Assert.Equal(previewNewArr.MatchedCount, previewNewArr.EligibleCount + previewNewArr.Excluded.Values.Sum());
        Assert.Single(previewNewArr.Sample);
        Assert.Equal(cEligible.Id, previewNewArr.Sample[0].CustomerId);
        // cNoConsent + cWithdrawnP506 + cCareRecent + cCareOld = 4 no_consent!
        Assert.Equal(4, previewNewArr.Excluded["no_consent"]);
        Assert.Equal(1, previewNewArr.Excluded["do_not_contact"]);
        Assert.Equal(1, previewNewArr.Excluded["erased"]);
        Assert.Equal(1, previewNewArr.Excluded["recent_campaign_message"]);

        // Generate recipients -> creates 1 recipient + 1 personalized 8-char tracking_link.
        using var genResp = await app.MutateAsync(HttpMethod.Post, $"{CampaignsRoot}/{newArrCamp.Id}/recipients", new { });
        Assert.Equal(HttpStatusCode.OK, genResp.StatusCode);
        var genResult = (await genResp.Content.ReadFromJsonAsync<GenerateCampaignRecipientsResult>(WebJson))!;
        Assert.Equal(1, genResult.CreatedCount);
        Assert.Equal(1, genResult.TotalRecipientsCount);

        // Re-running generate is idempotent (0 duplicates, already_in_campaign=1).
        using var genAgainResp = await app.MutateAsync(HttpMethod.Post, $"{CampaignsRoot}/{newArrCamp.Id}/recipients", new { });
        Assert.Equal(HttpStatusCode.OK, genAgainResp.StatusCode);
        var genAgain = (await genAgainResp.Content.ReadFromJsonAsync<GenerateCampaignRecipientsResult>(WebJson))!;
        Assert.Equal(0, genAgain.CreatedCount);
        Assert.Equal(1, genAgain.Excluded["already_in_campaign"]);

        // Verify GET /campaigns/{id}/recipients returns the personalized tracking link.
        var recPage = (await app.Client.GetFromJsonAsync<CampaignRecipientPage>($"{CampaignsRoot}/{newArrCamp.Id}/recipients", WebJson))!;
        var recipient = Assert.Single(recPage.Items);
        Assert.Equal(cEligible.Id, recipient.CustomerId);
        Assert.Equal("selected", recipient.Status);
        Assert.Equal(8, recipient.TrackingLinkCode.Length);
        Assert.Equal("/san-pham/tra-shan-tuyet", recipient.TargetPath);

        // Verify GET /admin/customers/{id}/campaigns returns this campaign history (GAP-P5-07).
        var custHistory = (await app.Client.GetFromJsonAsync<CatalogPage<CustomerCampaignHistoryItemView>>(
            $"{CustomersRoot}/{cEligible.Id}/campaigns", WebJson))!;
        var histItem = Assert.Single(custHistory.Items);
        Assert.Equal(newArrCamp.Id, histItem.CampaignId);
        Assert.Equal("hang-moi-thang-12", histItem.CampaignCode);
        Assert.Equal(recipient.TrackingLinkCode, histItem.TrackingLinkCode);
        Assert.Equal("selected", histItem.RecipientStatus);

        // 2. AC-P5-01: Create care campaign -> selects cEligible, cNoConsent, cCareOld (>180d);
        //    excludes cCareRecent (care_cooldown_180d), cWithdrawnP506 (no_consent), cRecentOther (recent_campaign_message), cDoNotContact, cErased.
        using var careResp = await app.MutateAsync(HttpMethod.Post, CampaignsRoot, new
        {
            code = "cham-soc-thang-12",
            name = "Chăm sóc khách cũ tháng 12",
            kind = "care",
            channel = "zalo_personal"
        });
        Assert.Equal(HttpStatusCode.Created, careResp.StatusCode);
        var careCamp = (await careResp.Content.ReadFromJsonAsync<CampaignDetailView>(WebJson))!;

        using var previewCareResp = await app.MutateAsync(HttpMethod.Post, $"{CampaignsRoot}/{careCamp.Id}/recipients/preview", new { });
        Assert.Equal(HttpStatusCode.OK, previewCareResp.StatusCode);
        var previewCare = (await previewCareResp.Content.ReadFromJsonAsync<CampaignRecipientPreviewView>(WebJson))!;

        Assert.Equal(8, previewCare.MatchedCount);
        Assert.Equal(3, previewCare.EligibleCount);
        var careEligibleIds = previewCare.Sample.Select(x => x.CustomerId).ToHashSet();
        Assert.Contains(cEligible.Id, careEligibleIds);
        Assert.Contains(cNoConsent.Id, careEligibleIds);
        Assert.Contains(cCareOld.Id, careEligibleIds);
        Assert.DoesNotContain(cCareRecent.Id, careEligibleIds);
        Assert.DoesNotContain(cWithdrawnP506.Id, careEligibleIds);
        Assert.Equal(1, previewCare.Excluded["care_cooldown_180d"]);
        Assert.Equal(1, previewCare.Excluded["no_consent"]);
        Assert.Equal(1, previewCare.Excluded["recent_campaign_message"]);
        Assert.Equal(1, previewCare.Excluded["do_not_contact"]);
        Assert.Equal(1, previewCare.Excluded["erased"]);
    }

    [Fact]
    public async Task BrMkt02ChangingLandingPathOrChannelUpdatesThePersonalLinksOfTheCampaign()
    {
        await using var app = await P009Harness.CreateAsync(fixture);
        await app.LoginAsync();
        var sent = await CreateCustomerAsync(app, new { fullName = "Khách Đã Gửi", phone = "0905222001" });
        var waiting = await CreateCustomerAsync(app, new { fullName = "Khách Chưa Gửi", phone = "0905222002" });

        using var createResp = await app.MutateAsync(HttpMethod.Post, CampaignsRoot,
            new { code = "doi-duong-dan", name = "Đổi đường dẫn", kind = "care", channel = "zalo_personal" });
        Assert.Equal(HttpStatusCode.Created, createResp.StatusCode);
        var campaign = (await createResp.Content.ReadFromJsonAsync<CampaignDetailView>(WebJson))!;
        using (var genResp = await app.MutateAsync(HttpMethod.Post, $"{CampaignsRoot}/{campaign.Id}/recipients", new { }))
            Assert.Equal(2, (await genResp.Content.ReadFromJsonAsync<GenerateCampaignRecipientsResult>(WebJson))!.CreatedCount);
        await app.ExecuteAsync($"""
UPDATE marketing.campaign_recipients SET status='sent',sent_at=now(),sent_by='{app.OwnerId}' WHERE customer_id='{sent.Id}';
INSERT INTO marketing.tracking_links(id,code,target_path,campaign_id,channel,created_by) VALUES
 (gen_random_uuid(),'TayThem1','/kien-thuc','{campaign.Id}','facebook','{app.OwnerId}');
""");

        async Task<CampaignDetailView> PatchAsync(object body)
        {
            using var response = await app.MutateAsync(HttpMethod.Patch, $"{CampaignsRoot}/{campaign.Id}", body);
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            return (await response.Content.ReadFromJsonAsync<CampaignDetailView>(WebJson))!;
        }

        var version = (await app.Client.GetFromJsonAsync<CampaignDetailView>($"{CampaignsRoot}/{campaign.Id}", WebJson))!.RowVersion;
        var moved = await PatchAsync(new { rowVersion = version, landingPath = "/san-pham/am-moi" });
        await PatchAsync(new { rowVersion = moved.RowVersion, channel = "zalo_oa" });

        await using var db = app.OwnerContext();
        var links = await db.Set<TrackingLink>().AsNoTracking().Where(l => l.CampaignId == campaign.Id).ToArrayAsync();
        Assert.Equal(3, links.Length);
        var sentLink = links.Single(l => l.CustomerId == sent.Id);
        var waitingLink = links.Single(l => l.CustomerId == waiting.Id);
        Assert.Equal(("/san-pham/am-moi", "zalo_personal"), (sentLink.TargetPath, sentLink.Channel));
        Assert.Equal(("/san-pham/am-moi", "zalo_oa"), (waitingLink.TargetPath, waitingLink.Channel));
        var manual = links.Single(l => l.Code == "TayThem1");
        Assert.Equal(("/kien-thuc", "facebook"), (manual.TargetPath, manual.Channel));

        await using var scope = app.Factory.Services.CreateAsyncScope();
        var click = await scope.ServiceProvider.GetRequiredService<ITrackingLinkClickService>()
            .RecordClickAsync(waitingLink.Code, null, "Mozilla/5.0", null, false, CancellationToken.None);
        Assert.Equal("/san-pham/am-moi", click.TargetPath);
    }

    [Fact]
    public async Task GapP507G17CustomerMergeDeduplicatesRecipientsByPriorityReassignsTrackingLinksAndPreservesReferralCodes()
    {
        await using var app = await P009Harness.CreateAsync(fixture);
        await app.LoginAsync();

        // Scenario 1: Both A and B have referral_codes + 4 campaign_recipient collision cases + tracking_links.
        var customerA = await CreateCustomerAsync(app, new { fullName = "Khách Merge A", phone = "0905222001" });
        var customerB = await CreateCustomerAsync(app, new { fullName = "Khách Merge B", phone = "0905222002" });

        // Scenario 2: C has NO referral_code, D has referral_code -> D's code transfers cleanly to C.
        var customerC = await CreateCustomerAsync(app, new { fullName = "Khách Merge C", phone = "0905222003" });
        var customerD = await CreateCustomerAsync(app, new { fullName = "Khách Merge D", phone = "0905222004" });

        var campAWins = Guid.CreateVersion7(); // A=sent vs B=selected -> A wins
        var campBWins = Guid.CreateVersion7(); // A=skipped vs B=sent -> B wins
        var campTie = Guid.CreateVersion7();   // A=selected vs B=selected -> A wins
        var campBOnly = Guid.CreateVersion7(); // only B -> moved to A

        var recAWinsA = Guid.CreateVersion7();
        var recAWinsB = Guid.CreateVersion7();
        var recBWinsA = Guid.CreateVersion7();
        var recBWinsB = Guid.CreateVersion7();
        var recTieA = Guid.CreateVersion7();
        var recTieB = Guid.CreateVersion7();
        var recBOnly = Guid.CreateVersion7();

        var linkAWinsA = Guid.CreateVersion7();
        var linkAWinsB = Guid.CreateVersion7();
        var linkBWinsA = Guid.CreateVersion7();
        var linkBWinsB = Guid.CreateVersion7();
        var linkTieA = Guid.CreateVersion7();
        var linkTieB = Guid.CreateVersion7();
        var linkBOnly = Guid.CreateVersion7();

        await app.ExecuteAsync($"""
INSERT INTO marketing.campaigns(id,code,name,kind,channel,status,created_by) VALUES
 ('{campAWins}','mrg-a-wins','Camp A Wins','new_arrival','zalo_personal','active','{app.OwnerId}'),
 ('{campBWins}','mrg-b-wins','Camp B Wins','promotion','zalo_personal','active','{app.OwnerId}'),
 ('{campTie}','mrg-tie','Camp Tie','care','zalo_personal','active','{app.OwnerId}'),
 ('{campBOnly}','mrg-b-only','Camp B Only','new_arrival','zalo_personal','active','{app.OwnerId}');

INSERT INTO marketing.tracking_links(id,code,target_path,campaign_id,customer_id,channel,created_by) VALUES
 ('{linkAWinsA}','MrgAA001','/','{campAWins}','{customerA.Id}','zalo_personal','{app.OwnerId}'),
 ('{linkAWinsB}','MrgAB002','/','{campAWins}','{customerB.Id}','zalo_personal','{app.OwnerId}'),
 ('{linkBWinsA}','MrgBA003','/','{campBWins}','{customerA.Id}','zalo_personal','{app.OwnerId}'),
 ('{linkBWinsB}','MrgBB004','/','{campBWins}','{customerB.Id}','zalo_personal','{app.OwnerId}'),
 ('{linkTieA}','MrgTA005','/','{campTie}','{customerA.Id}','zalo_personal','{app.OwnerId}'),
 ('{linkTieB}','MrgTB006','/','{campTie}','{customerB.Id}','zalo_personal','{app.OwnerId}'),
 ('{linkBOnly}','MrgBO007','/','{campBOnly}','{customerB.Id}','zalo_personal','{app.OwnerId}');

INSERT INTO marketing.campaign_recipients(id,campaign_id,customer_id,tracking_link_id,status,sent_at,sent_by,skip_reason) VALUES
 ('{recAWinsA}','{campAWins}','{customerA.Id}','{linkAWinsA}','sent','2026-12-01T10:00:00Z','{app.OwnerId}',NULL),
 ('{recAWinsB}','{campAWins}','{customerB.Id}','{linkAWinsB}','selected',NULL,NULL,NULL),
 ('{recBWinsA}','{campBWins}','{customerA.Id}','{linkBWinsA}','skipped',NULL,NULL,'Khách bận'),
 ('{recBWinsB}','{campBWins}','{customerB.Id}','{linkBWinsB}','sent','2026-12-02T10:00:00Z','{app.OwnerId}',NULL),
 ('{recTieA}','{campTie}','{customerA.Id}','{linkTieA}','selected',NULL,NULL,NULL),
 ('{recTieB}','{campTie}','{customerB.Id}','{linkTieB}','selected',NULL,NULL,NULL),
 ('{recBOnly}','{campBOnly}','{customerB.Id}','{linkBOnly}','selected',NULL,NULL,NULL);

INSERT INTO marketing.referral_codes(customer_id,code,is_active) VALUES
 ('{customerA.Id}','REFAAA11',true),
 ('{customerB.Id}','REFBBB22',true),
 ('{customerD.Id}','REFDDD44',true);
""");

        // Merge A <- B (zero 23505!)
        using var mergeAB = await app.MutateAsync(HttpMethod.Post, $"{CustomersRoot}/{customerA.Id}/merge", new
        {
            mergeCustomerId = customerB.Id
        });
        Assert.Equal(HttpStatusCode.OK, mergeAB.StatusCode);

        // Merge C <- D (transfer referral_code D -> C!)
        using var mergeCD = await app.MutateAsync(HttpMethod.Post, $"{CustomersRoot}/{customerC.Id}/merge", new
        {
            mergeCustomerId = customerD.Id
        });
        Assert.Equal(HttpStatusCode.OK, mergeCD.StatusCode);

        await using var db = app.OwnerContext();

        // 0 recipients and 0 tracking_links left on merged stub B.
        Assert.Equal(0, await db.Set<CampaignRecipient>().CountAsync(r => r.CustomerId == customerB.Id));
        Assert.Equal(0, await db.Set<TrackingLink>().CountAsync(l => l.CustomerId == customerB.Id));

        // Surviving A has all 7 tracking_links (preserving full attribution) and 4 deduplicated recipients!
        Assert.Equal(7, await db.Set<TrackingLink>().CountAsync(l => l.CustomerId == customerA.Id));
        var aRecipients = await db.Set<CampaignRecipient>().AsNoTracking()
            .Where(r => r.CustomerId == customerA.Id)
            .ToDictionaryAsync(r => r.CampaignId);
        Assert.Equal(4, aRecipients.Count);
        Assert.Equal(recAWinsA, aRecipients[campAWins].Id);
        Assert.Equal("sent", aRecipients[campAWins].Status);
        Assert.Equal(recBWinsB, aRecipients[campBWins].Id);
        Assert.Equal("sent", aRecipients[campBWins].Status);
        Assert.Equal(recTieA, aRecipients[campTie].Id);
        Assert.Equal("selected", aRecipients[campTie].Status);
        Assert.Equal(recBOnly, aRecipients[campBOnly].Id);

        // Referral codes: A keeps REFAAA11, B's REFBBB22 deactivated; C inherited REFDDD44 from D!
        var codeA = await db.Set<ReferralCode>().AsNoTracking().SingleAsync(x => x.CustomerId == customerA.Id);
        var codeB = await db.Set<ReferralCode>().AsNoTracking().SingleAsync(x => x.CustomerId == customerB.Id);
        Assert.Equal("REFAAA11", codeA.Code);
        Assert.True(codeA.IsActive);
        Assert.Equal("REFBBB22", codeB.Code);
        Assert.False(codeB.IsActive);

        var codeC = await db.Set<ReferralCode>().AsNoTracking().SingleAsync(x => x.CustomerId == customerC.Id);
        Assert.Equal("REFDDD44", codeC.Code);
        Assert.True(codeC.IsActive);
        Assert.Null(await db.Set<ReferralCode>().AsNoTracking().SingleOrDefaultAsync(x => x.CustomerId == customerD.Id));

        // GET admin/customers/{A}/campaigns returns all 4 merged campaign entries.
        var history = (await app.Client.GetFromJsonAsync<CatalogPage<CustomerCampaignHistoryItemView>>(
            $"{CustomersRoot}/{customerA.Id}/campaigns", WebJson))!;
        Assert.Equal(4, history.TotalItems);
    }

    [Fact]
    public async Task GapP506ExpensesCampaignIdValidationAutoFillChannelAndChannelLockWorkEndToEnd()
    {
        var clock = new MutableClock(new DateTimeOffset(2026, 12, 7, 8, 0, 0, TimeSpan.Zero));
        await using var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions { Clock = clock });
        await app.LoginAsync();

        // Create a facebook marketing campaign.
        using var campResp = await app.MutateAsync(HttpMethod.Post, CampaignsRoot, new
        {
            code = "fb-ads-dec-2026",
            name = "Quảng cáo Facebook tháng 12",
            kind = "promotion",
            channel = "facebook"
        });
        Assert.Equal(HttpStatusCode.Created, campResp.StatusCode);
        var camp = (await campResp.Content.ReadFromJsonAsync<CampaignDetailView>(WebJson))!;

        // 1. Non-marketing category with campaignId -> 422 invalid_campaign_expense.
        using (var badCat = await app.MutateAsync(HttpMethod.Post, ExpensesRoot, new
        {
            category = "packaging",
            amountVnd = 100_000L,
            incurredOn = "2026-12-05",
            channel = "facebook",
            campaignId = camp.Id,
            description = "Sai nhóm chi phí"
        }))
            await AssertProblemAsync(badCat, HttpStatusCode.UnprocessableEntity, "invalid_campaign_expense");

        // 2. Non-existent campaignId -> 422 campaign_not_found.
        using (var notFoundCamp = await app.MutateAsync(HttpMethod.Post, ExpensesRoot, new
        {
            category = "marketing",
            amountVnd = 100_000L,
            incurredOn = "2026-12-05",
            channel = "facebook",
            campaignId = Guid.CreateVersion7(),
            description = "Chiến dịch không tồn tại"
        }))
            await AssertProblemAsync(notFoundCamp, HttpStatusCode.UnprocessableEntity, "campaign_not_found");

        // 3. Channel mismatch with campaign.channel -> 422 campaign_channel_mismatch.
        using (var mismatch = await app.MutateAsync(HttpMethod.Post, ExpensesRoot, new
        {
            category = "marketing",
            amountVnd = 500_000L,
            incurredOn = "2026-12-05",
            channel = "google_ads",
            campaignId = camp.Id,
            description = "Lệch kênh chiến dịch"
        }))
            await AssertProblemAsync(mismatch, HttpStatusCode.UnprocessableEntity, "campaign_channel_mismatch");

        // 4. Omitted channel with valid campaignId -> auto-fills campaign.channel ('facebook')!
        using var createdResp = await app.MutateAsync(HttpMethod.Post, ExpensesRoot, new
        {
            category = "marketing",
            amountVnd = 750_000L,
            incurredOn = "2026-12-05",
            channel = (string?)null,
            campaignId = camp.Id,
            description = "Ngân sách bài viết Facebook"
        });
        Assert.Equal(HttpStatusCode.Created, createdResp.StatusCode);
        var created = (await createdResp.Content.ReadFromJsonAsync<ExpenseView>(WebJson))!;
        Assert.Equal(camp.Id, created.CampaignId);
        Assert.Equal("facebook", created.Channel);

        // 5. Campaign channel cannot be changed while linked expense uses 'facebook' -> 409 campaign_channel_locked.
        using (var lockedChannel = await app.MutateAsync(HttpMethod.Patch, $"{CampaignsRoot}/{camp.Id}", new
        {
            rowVersion = camp.RowVersion,
            channel = "zalo_oa"
        }))
            await AssertProblemAsync(lockedChannel, HttpStatusCode.Conflict, "campaign_channel_locked");

        // 6. PATCH expense moving away from marketing without clearing campaignId -> 422 invalid_campaign_expense.
        using (var badMove = await app.MutateAsync(HttpMethod.Patch, $"{ExpensesRoot}/{created.Id}", new
        {
            rowVersion = created.RowVersion,
            category = "other"
        }))
            await AssertProblemAsync(badMove, HttpStatusCode.UnprocessableEntity, "invalid_campaign_expense");

        // 7. PATCH expense detaching campaignId -> succeeds (200).
        using var detachResp = await app.MutateAsync(HttpMethod.Patch, $"{ExpensesRoot}/{created.Id}", new
        {
            rowVersion = created.RowVersion,
            campaignId = (Guid?)null
        });
        Assert.Equal(HttpStatusCode.OK, detachResp.StatusCode);
        var detached = (await detachResp.Content.ReadFromJsonAsync<ExpenseView>(WebJson))!;
        Assert.Null(detached.CampaignId);
    }

    private sealed class CapturingLoggerProvider : ILoggerProvider
    {
        public ConcurrentQueue<string> Messages { get; } = new();

        public ILogger CreateLogger(string categoryName) => new CapturingLogger(categoryName, Messages);
        public void Dispose() { }

        private sealed class CapturingLogger(string category, ConcurrentQueue<string> messages) : ILogger
        {
            public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
            public bool IsEnabled(LogLevel logLevel) => true;

            public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter)
                => messages.Enqueue($"[{category}] {formatter(state, exception)}");
        }
    }

    [Fact]
    public async Task P503GapP501ManualSendRenderAtomicInteractionRaceAuditRedactionAndZeroPiiLogs()
    {
        var now = new DateTimeOffset(2026, 12, 7, 10, 0, 0, TimeSpan.Zero);
        var clock = new MutableClock(now);
        var logCapture = new CapturingLoggerProvider();
        await using var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions
        {
            Clock = clock,
            LoggerProvider = logCapture
        });
        await app.LoginAsync();

        var (_, productId, _, _) = await SeedProductVariantAndCustomerAsync(app, isUniquePiece: false, onHand: 5, priceVnd: 1_800_000L, suffix: "p503a");

        // Customer 1 has valid phone + malicious placeholder in fullName (verifies 1-pass non-recursive rendering).
        var cPhone = await CreateCustomerAsync(app, new
        {
            fullName = "Anh {link} Bảo Mật",
            phone = "0905222333",
            zaloName = "BaoMatZalo"
        });
        // Customer 2 has only zaloName (no phone) -> zaloUrl must be null.
        var cZaloOnly = await CreateCustomerAsync(app, new
        {
            fullName = "Chị Hoa Không SĐT",
            zaloName = "HoaTraDao"
        });

        foreach (var custId in new[] { cPhone.Id, cZaloOnly.Id })
        {
            using var grant = await app.MutateAsync(HttpMethod.Put, $"{CustomersRoot}/{custId}/consents", new
            {
                channel = "zalo_personal",
                purpose = "marketing_new_products",
                status = "granted",
                evidence = "Khách đồng ý qua Zalo"
            });
            Assert.Equal(HttpStatusCode.OK, grant.StatusCode);
        }

        // Create campaign in draft status with product and template using {ten}, {san_pham}, {link}.
        using var createResp = await app.MutateAsync(HttpMethod.Post, CampaignsRoot, new
        {
            code = "p503-zalo-manual",
            name = "Gửi tay Zalo P5-03",
            kind = "new_arrival",
            channel = "zalo_personal",
            landingPath = "/san-pham/am-tu-sa",
            messageTemplate = "Chào {ten}, Trà Hiên vừa về {san_pham}. Xem tại {link}",
            productIds = new[] { productId }
        });
        Assert.Equal(HttpStatusCode.Created, createResp.StatusCode);
        var campaign = (await createResp.Content.ReadFromJsonAsync<CampaignDetailView>(WebJson))!;
        var productName = Assert.Single(campaign.Products).Name;

        using var genResp = await app.MutateAsync(HttpMethod.Post, $"{CampaignsRoot}/{campaign.Id}/recipients", new { });
        Assert.Equal(HttpStatusCode.OK, genResp.StatusCode);
        var gen = (await genResp.Content.ReadFromJsonAsync<GenerateCampaignRecipientsResult>(WebJson))!;
        Assert.Equal(2, gen.CreatedCount);

        // GET recipients verifies Cache-Control: no-store, 1-pass non-recursive render, and safe zaloUrl.
        using var listResp = await app.Client.GetAsync($"{CampaignsRoot}/{campaign.Id}/recipients");
        Assert.Equal(HttpStatusCode.OK, listResp.StatusCode);
        Assert.True(listResp.Headers.CacheControl?.NoStore);
        var page = (await listResp.Content.ReadFromJsonAsync<CampaignRecipientPage>(WebJson))!;
        Assert.Equal(2, page.Items.Count);

        var recPhone = page.Items.Single(x => x.CustomerId == cPhone.Id);
        var recZaloOnly = page.Items.Single(x => x.CustomerId == cZaloOnly.Id);

        Assert.Equal($"https://tratamgiao.vn/r/{recPhone.TrackingLinkCode}", recPhone.TrackingUrl);
        Assert.Equal("https://zalo.me/0905222333", recPhone.ZaloUrl);
        Assert.Equal("BaoMatZalo", recPhone.ZaloName);
        Assert.Equal(
            $"Chào Anh {{link}} Bảo Mật, Trà Hiên vừa về {productName}. Xem tại https://tratamgiao.vn/r/{recPhone.TrackingLinkCode}",
            recPhone.RenderedMessage);

        Assert.Null(recZaloOnly.ZaloUrl);
        Assert.Equal("HoaTraDao", recZaloOnly.ZaloName);
        Assert.Contains("Chị Hoa Không SĐT", recZaloOnly.RenderedMessage, StringComparison.Ordinal);

        // Draft campaign blocks mark-sent and skip with 409 campaign_not_active.
        using (var draftMark = await PostNoBodyAsync(app.Client, $"{CampaignsRoot}/{campaign.Id}/recipients/{recPhone.Id}/mark-sent"))
            await AssertProblemAsync(draftMark, HttpStatusCode.Conflict, "campaign_not_active");

        using (var draftSkip = await app.MutateAsync(HttpMethod.Post, $"{CampaignsRoot}/{campaign.Id}/recipients/{recZaloOnly.Id}/skip", new { reason = "Chưa kích hoạt" }))
            await AssertProblemAsync(draftSkip, HttpStatusCode.Conflict, "campaign_not_active");

        // Activate campaign (draft -> active).
        using var actResp = await app.MutateAsync(HttpMethod.Patch, $"{CampaignsRoot}/{campaign.Id}", new
        {
            rowVersion = campaign.RowVersion,
            status = "active"
        });
        Assert.Equal(HttpStatusCode.OK, actResp.StatusCode);

        // RBAC (content -> 403), missing CSRF (-> 403), cross-campaign IDOR (-> 404).
        var contentEmail = await CreateStaffAsync(app, "content");
        using (var contentClient = app.Factory.CreateClient(new WebApplicationFactoryClientOptions { BaseAddress = new("https://localhost"), AllowAutoRedirect = false }))
        {
            await LoginClientAsync(contentClient, contentEmail, StaffNewPassword);
            using var resp = await PostNoBodyAsync(contentClient, $"{CampaignsRoot}/{campaign.Id}/recipients/{recPhone.Id}/mark-sent");
            await AssertProblemAsync(resp, HttpStatusCode.Forbidden, "forbidden");
        }

        using (var noCsrf = await app.Client.PostAsync($"{CampaignsRoot}/{campaign.Id}/recipients/{recPhone.Id}/mark-sent", null))
            await AssertProblemAsync(noCsrf, HttpStatusCode.BadRequest, "csrf_invalid");

        using (var wrongCamp = await PostNoBodyAsync(app.Client, $"{CampaignsRoot}/{Guid.CreateVersion7()}/recipients/{recPhone.Id}/mark-sent"))
            await AssertProblemAsync(wrongCamp, HttpStatusCode.NotFound, "not_found");

        // Concurrent double-click race on mark-sent: two independent authenticated actors fire simultaneously.
        // FOR UPDATE row lock guarantees strictly 1 x 200 OK and 1 x 409 invalid_status_transition.
        var salesEmail = await CreateStaffAsync(app, "sales");
        using var salesClient = app.Factory.CreateClient(new WebApplicationFactoryClientOptions { BaseAddress = new("https://localhost"), AllowAutoRedirect = false });
        await LoginClientAsync(salesClient, salesEmail, StaffNewPassword);

        var ownerCsrf = await GetCsrfAsync(app.Client);
        var salesCsrf = await GetCsrfAsync(salesClient);
        var markSentUrl = $"{CampaignsRoot}/{campaign.Id}/recipients/{recPhone.Id}/mark-sent";

        static async Task<HttpResponseMessage> PostMarkSentAsync(HttpClient client, string url, string csrf)
        {
            using var req = new HttpRequestMessage(HttpMethod.Post, url);
            req.Headers.Add("X-CSRF-TOKEN", csrf);
            return await client.SendAsync(req);
        }

        clock.UtcNow = now.AddMinutes(5);
        var raceTasks = new[]
        {
            PostMarkSentAsync(app.Client, markSentUrl, ownerCsrf),
            PostMarkSentAsync(salesClient, markSentUrl, salesCsrf)
        };
        var raceResponses = await Task.WhenAll(raceTasks);
        try
        {
            var okResp = Assert.Single(raceResponses, r => r.StatusCode == HttpStatusCode.OK);
            var conflictResp = Assert.Single(raceResponses, r => r.StatusCode == HttpStatusCode.Conflict);
            Assert.True(okResp.Headers.CacheControl?.NoStore);
            await AssertProblemAsync(conflictResp, HttpStatusCode.Conflict, "invalid_status_transition");

            var marked = (await okResp.Content.ReadFromJsonAsync<CampaignRecipientItemView>(WebJson))!;
            Assert.Equal("sent", marked.Status);
            Assert.Equal(clock.UtcNow, marked.SentAt);
            Assert.NotNull(marked.SentBy);
        }
        finally
        {
            foreach (var r in raceResponses) r.Dispose();
        }

        // Re-sending or skipping an already-sent recipient -> 409 invalid_status_transition.
        using (var resend = await PostNoBodyAsync(app.Client, markSentUrl))
            await AssertProblemAsync(resend, HttpStatusCode.Conflict, "invalid_status_transition");
        using (var skipSent = await app.MutateAsync(HttpMethod.Post, $"{CampaignsRoot}/{campaign.Id}/recipients/{recPhone.Id}/skip", new { reason = "Trùng" }))
            await AssertProblemAsync(skipSent, HttpStatusCode.Conflict, "invalid_status_transition");

        // Verify atomic DB state: strictly 1 crm.interactions(campaign_message) + updated last_contacted_at.
        await using (var db = app.OwnerContext())
        {
            var interactions = await db.Set<Interaction>().AsNoTracking()
                .Where(i => i.CustomerId == cPhone.Id && i.CampaignId == campaign.Id)
                .ToArrayAsync();
            var interaction = Assert.Single(interactions);
            Assert.Equal("campaign_message", interaction.Kind);
            Assert.Equal("zalo_personal", interaction.Channel);
            Assert.Equal(clock.UtcNow.UtcDateTime, interaction.OccurredAt);
            Assert.Equal(recPhone.RenderedMessage, interaction.Content);

            var customerRow = await db.Set<Customer>().AsNoTracking().SingleAsync(c => c.Id == cPhone.Id);
            Assert.Equal(clock.UtcNow.UtcDateTime, customerRow.LastContactedAt);

            // AuditValuePolicy("crm.interactions") must redact interaction content.
            var interactionAudit = await db.AuditLogs.AsNoTracking()
                .SingleAsync(a => a.EntityType == "crm.interactions" && a.EntityId == interaction.Id);
            Assert.Contains("[redacted]", interactionAudit.Changes, StringComparison.Ordinal);
            Assert.DoesNotContain("Bảo Mật", interactionAudit.Changes, StringComparison.Ordinal);
            Assert.DoesNotContain(productName, interactionAudit.Changes, StringComparison.Ordinal);
            Assert.DoesNotContain(recPhone.TrackingLinkCode, interactionAudit.Changes, StringComparison.Ordinal);
        }

        // Skip validation: null/empty/whitespace/unknown property/non-JSON.
        var skipUrl = $"{CampaignsRoot}/{campaign.Id}/recipients/{recZaloOnly.Id}/skip";
        using (var nullReason = await app.MutateAsync(HttpMethod.Post, skipUrl, new { reason = (string?)null }))
            await AssertProblemAsync(nullReason, HttpStatusCode.BadRequest, "validation_failed");
        using (var emptyReason = await app.MutateAsync(HttpMethod.Post, skipUrl, new { reason = "   " }))
            await AssertProblemAsync(emptyReason, HttpStatusCode.BadRequest, "validation_failed");
        using (var extraField = await app.MutateAsync(HttpMethod.Post, skipUrl, new { reason = "Hợp lệ", extra = 1 }))
            await AssertProblemAsync(extraField, HttpStatusCode.BadRequest, "validation_failed");
        using (var badMediaReq = new HttpRequestMessage(HttpMethod.Post, skipUrl) { Content = new StringContent("reason=test", Encoding.UTF8, "text/plain") })
        {
            badMediaReq.Headers.Add("X-CSRF-TOKEN", await GetCsrfAsync(app.Client));
            using var badMediaResp = await app.Client.SendAsync(badMediaReq);
            await AssertProblemAsync(badMediaResp, HttpStatusCode.UnsupportedMediaType, "unsupported_media_type");
        }

        // Valid skip persists skipped + reason, creates 0 interactions, and redacts skip_reason in audit_logs.
        const string sensitiveSkipReason = "Lý do bí mật SĐT 0905222333 không tìm thấy Zalo";
        using (var skipOk = await app.MutateAsync(HttpMethod.Post, skipUrl, new { reason = sensitiveSkipReason }))
        {
            Assert.Equal(HttpStatusCode.OK, skipOk.StatusCode);
            Assert.True(skipOk.Headers.CacheControl?.NoStore);
            var skipped = (await skipOk.Content.ReadFromJsonAsync<CampaignRecipientItemView>(WebJson))!;
            Assert.Equal("skipped", skipped.Status);
            Assert.Equal(sensitiveSkipReason, skipped.SkipReason);
            Assert.Null(skipped.SentAt);
        }

        await using (var db = app.OwnerContext())
        {
            Assert.Equal(0, await db.Set<Interaction>().AsNoTracking().CountAsync(i => i.CustomerId == cZaloOnly.Id));
            var recAuditRows = await db.AuditLogs.AsNoTracking()
                .Where(a => a.EntityType == "marketing.campaign_recipients" && a.EntityId == recZaloOnly.Id && a.Action == "update")
                .ToArrayAsync();
            Assert.NotEmpty(recAuditRows);
            Assert.All(recAuditRows, row =>
            {
                Assert.Contains("[redacted]", row.Changes, StringComparison.Ordinal);
                Assert.DoesNotContain("Lý do bí mật", row.Changes, StringComparison.Ordinal);
                Assert.DoesNotContain("0905222333", row.Changes, StringComparison.Ordinal);
            });
        }

        // Structured logs check: campaign/recipient status logged, ZERO PII or message content anywhere in logs.
        var allLogs = logCapture.Messages.ToArray();
        Assert.Contains(allLogs, m => m.Contains(campaign.Id.ToString("D"), StringComparison.Ordinal) && m.Contains("Status=sent", StringComparison.Ordinal));
        Assert.Contains(allLogs, m => m.Contains(campaign.Id.ToString("D"), StringComparison.Ordinal) && m.Contains("Status=skipped", StringComparison.Ordinal));
        Assert.All(allLogs, msg =>
        {
            Assert.DoesNotContain("0905222333", msg, StringComparison.Ordinal);
            Assert.DoesNotContain("+84905222333", msg, StringComparison.Ordinal);
            Assert.DoesNotContain("Bảo Mật", msg, StringComparison.Ordinal);
            Assert.DoesNotContain("Chị Hoa Không SĐT", msg, StringComparison.Ordinal);
            Assert.DoesNotContain("Lý do bí mật", msg, StringComparison.Ordinal);
            Assert.DoesNotContain(productName, msg, StringComparison.Ordinal);
        });
    }

    [Fact]
    public async Task P503GapP501LiveConsentWithdrawalDoNotContactMergedErasedAndClosedCampaignBlockMarkSent()
    {
        var now = new DateTimeOffset(2026, 12, 7, 11, 0, 0, TimeSpan.Zero);
        var clock = new MutableClock(now);
        await using var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions { Clock = clock });
        await app.LoginAsync();

        // 1. Register a real customer account to exercise live P5-06 consent withdrawal via PUT /api/v1/account/consents.
        using var customerClient = app.Factory.CreateClient(new WebApplicationFactoryClientOptions
        {
            BaseAddress = new("https://localhost"),
            HandleCookies = true,
            AllowAutoRedirect = false
        });

        using var initCsrfResp = await customerClient.GetAsync("/api/v1/account/auth/csrf");
        Assert.Equal(HttpStatusCode.OK, initCsrfResp.StatusCode);
        var initCsrf = (await initCsrfResp.Content.ReadFromJsonAsync<CsrfResponse>(WebJson))!.Token;

        Guid cWithdrawnId;
        using (var regReq = new HttpRequestMessage(HttpMethod.Post, "/api/v1/account/auth/register")
        {
            Content = JsonContent.Create(new
            {
                phone = "0905444111",
                fullName = "Khách Rút Đồng Ý Live",
                password = "MatKhau123!",
                email = "rutconsent@example.invalid"
            }, options: WebJson)
        })
        {
            regReq.Headers.Add("X-CSRF-TOKEN", initCsrf);
            using var regResp = await customerClient.SendAsync(regReq);
            Assert.Equal(HttpStatusCode.Created, regResp.StatusCode);
            var authBody = (await regResp.Content.ReadFromJsonAsync<AccountAuthResponse>(WebJson))!;
            cWithdrawnId = authBody.Account.CustomerId;
        }

        // Seed 4 additional customers: do_not_contact, erased, merged, and closed-campaign control.
        var cDnc = await CreateCustomerAsync(app, new { fullName = "Khách Sắp Từ Chối", phone = "0905444222" });
        var cErased = await CreateCustomerAsync(app, new { fullName = "Khách Sắp Xóa Dữ Liệu", phone = "0905444333" });
        var cMerged = await CreateCustomerAsync(app, new { fullName = "Khách Sắp Gộp", phone = "0905444444" });
        var cSurvivor = await CreateCustomerAsync(app, new { fullName = "Khách Đích Gộp", phone = "0905444555" });
        var cForClose = await CreateCustomerAsync(app, new { fullName = "Khách Đóng Chiến Dịch", phone = "0905444666" });

        foreach (var custId in new[] { cWithdrawnId, cDnc.Id, cErased.Id, cMerged.Id, cForClose.Id })
        {
            using var grant = await app.MutateAsync(HttpMethod.Put, $"{CustomersRoot}/{custId}/consents", new
            {
                channel = "zalo_personal",
                purpose = "marketing_new_products",
                status = "granted",
                evidence = "Đồng ý ban đầu"
            });
            Assert.Equal(HttpStatusCode.OK, grant.StatusCode);
        }

        // Create campaign, generate recipients (all 5 selected), and activate.
        using var createResp = await app.MutateAsync(HttpMethod.Post, CampaignsRoot, new
        {
            code = "p503-live-checks",
            name = "Kiểm tra Live P5-03",
            kind = "new_arrival",
            channel = "zalo_personal",
            messageTemplate = "Chào {ten}, xem tại {link}"
        });
        Assert.Equal(HttpStatusCode.Created, createResp.StatusCode);
        var campaign = (await createResp.Content.ReadFromJsonAsync<CampaignDetailView>(WebJson))!;

        using (var genResp = await app.MutateAsync(HttpMethod.Post, $"{CampaignsRoot}/{campaign.Id}/recipients", new { }))
        {
            Assert.Equal(HttpStatusCode.OK, genResp.StatusCode);
            var gen = (await genResp.Content.ReadFromJsonAsync<GenerateCampaignRecipientsResult>(WebJson))!;
            Assert.Equal(5, gen.CreatedCount);
        }

        using var actResp = await app.MutateAsync(HttpMethod.Patch, $"{CampaignsRoot}/{campaign.Id}", new
        {
            rowVersion = campaign.RowVersion,
            status = "active"
        });
        Assert.Equal(HttpStatusCode.OK, actResp.StatusCode);
        var activeCampaign = (await actResp.Content.ReadFromJsonAsync<CampaignDetailView>(WebJson))!;

        var page = (await app.Client.GetFromJsonAsync<CampaignRecipientPage>($"{CampaignsRoot}/{campaign.Id}/recipients?pageSize=20", WebJson))!;
        var byCustomer = page.Items.ToDictionary(x => x.CustomerId);

        // Case A: Customer revokes consent LIVE via P5-06 PUT /api/v1/account/consents -> mark-sent returns 409 customer_not_contactable!
        using var acctCsrfResp = await customerClient.GetAsync("/api/v1/account/auth/csrf");
        var acctCsrf = (await acctCsrfResp.Content.ReadFromJsonAsync<CsrfResponse>(WebJson))!.Token;
        using (var withdrawReq = new HttpRequestMessage(HttpMethod.Put, "/api/v1/account/consents")
        {
            Content = JsonContent.Create(new
            {
                items = new[]
                {
                    new { channel = "zalo_personal", purpose = "marketing_new_products", granted = false }
                }
            }, options: WebJson)
        })
        {
            withdrawReq.Headers.Add("X-CSRF-TOKEN", acctCsrf);
            using var withdrawResp = await customerClient.SendAsync(withdrawReq);
            Assert.Equal(HttpStatusCode.OK, withdrawResp.StatusCode);
        }

        using (var blockedWithdraw = await PostNoBodyAsync(app.Client, $"{CampaignsRoot}/{campaign.Id}/recipients/{byCustomer[cWithdrawnId].Id}/mark-sent"))
            await AssertProblemAsync(blockedWithdraw, HttpStatusCode.Conflict, "customer_not_contactable");

        // Case B: Customer transitions to do_not_contact -> 409 customer_not_contactable.
        var freshDnc = (await app.Client.GetFromJsonAsync<CustomerDetailView>($"{CustomersRoot}/{cDnc.Id}", WebJson))!;
        using (var dncPatch = await app.MutateAsync(HttpMethod.Patch, $"{CustomersRoot}/{cDnc.Id}", new
        {
            rowVersion = freshDnc.RowVersion,
            contactStatus = "do_not_contact"
        }))
            Assert.Equal(HttpStatusCode.OK, dncPatch.StatusCode);

        using (var blockedDnc = await PostNoBodyAsync(app.Client, $"{CampaignsRoot}/{campaign.Id}/recipients/{byCustomer[cDnc.Id].Id}/mark-sent"))
            await AssertProblemAsync(blockedDnc, HttpStatusCode.Conflict, "customer_not_contactable");

        // Case C & D: Erased and Merged customers -> 409 customer_not_contactable.
        await app.ExecuteAsync($"""
UPDATE crm.customers SET contact_status = 'erased', erased_at = '2026-12-07T11:05:00Z', full_name = '[Đã xóa]', phone_e164 = NULL, zalo_name = NULL, search_text = ''
WHERE id = '{cErased.Id}';
UPDATE crm.customers SET merged_into_customer_id = '{cSurvivor.Id}', phone_e164 = NULL
WHERE id = '{cMerged.Id}';
""");

        using (var blockedErased = await PostNoBodyAsync(app.Client, $"{CampaignsRoot}/{campaign.Id}/recipients/{byCustomer[cErased.Id].Id}/mark-sent"))
            await AssertProblemAsync(blockedErased, HttpStatusCode.Conflict, "customer_not_contactable");
        using (var blockedMerged = await PostNoBodyAsync(app.Client, $"{CampaignsRoot}/{campaign.Id}/recipients/{byCustomer[cMerged.Id].Id}/mark-sent"))
            await AssertProblemAsync(blockedMerged, HttpStatusCode.Conflict, "customer_not_contactable");

        // The list no longer offers a way to message the four blocked customers, and still offers the fifth one.
        var livePage = (await app.Client.GetFromJsonAsync<CampaignRecipientPage>($"{CampaignsRoot}/{campaign.Id}/recipients?pageSize=20", WebJson))!;
        Assert.Equal(5, livePage.Items.Count);
        Assert.All(page.Items, x => Assert.True(x.Contactable));
        Assert.All(livePage.Items, x =>
        {
            Assert.Equal(x.CustomerId == cForClose.Id, x.Contactable);
            Assert.Equal(x.Contactable, x.ZaloUrl is not null);
        });

        // Verify ZERO interactions created and all 4 blocked recipients remain 'selected'.
        await using (var db = app.OwnerContext())
        {
            Assert.Equal(0, await db.Set<Interaction>().AsNoTracking().CountAsync(i => i.CampaignId == campaign.Id));
            var statuses = await db.Set<CampaignRecipient>().AsNoTracking()
                .Where(r => r.CampaignId == campaign.Id)
                .Select(r => r.Status)
                .ToArrayAsync();
            Assert.All(statuses, s => Assert.Equal("selected", s));
        }

        // Skipping such a customer stays possible and does not hand the link back.
        using (var skipWithdrawn = await app.MutateAsync(HttpMethod.Post, $"{CampaignsRoot}/{campaign.Id}/recipients/{byCustomer[cWithdrawnId].Id}/skip", new { reason = "Đã ngừng nhận tin" }))
        {
            Assert.Equal(HttpStatusCode.OK, skipWithdrawn.StatusCode);
            var skipped = (await skipWithdrawn.Content.ReadFromJsonAsync<CampaignRecipientItemView>(WebJson))!;
            Assert.False(skipped.Contactable);
            Assert.Null(skipped.ZaloUrl);
        }

        // Case E1: Completed campaign blocks mark-sent & skip with 409 campaign_closed.
        using (var compResp = await app.MutateAsync(HttpMethod.Patch, $"{CampaignsRoot}/{campaign.Id}", new
        {
            rowVersion = activeCampaign.RowVersion,
            status = "completed"
        }))
            Assert.Equal(HttpStatusCode.OK, compResp.StatusCode);

        using (var markCompleted = await PostNoBodyAsync(app.Client, $"{CampaignsRoot}/{campaign.Id}/recipients/{byCustomer[cForClose.Id].Id}/mark-sent"))
            await AssertProblemAsync(markCompleted, HttpStatusCode.Conflict, "campaign_closed");
        using (var skipCompleted = await app.MutateAsync(HttpMethod.Post, $"{CampaignsRoot}/{campaign.Id}/recipients/{byCustomer[cForClose.Id].Id}/skip", new { reason = "Đã đóng" }))
            await AssertProblemAsync(skipCompleted, HttpStatusCode.Conflict, "campaign_closed");

        // Case E2: Cancelled campaign blocks mark-sent & skip with 409 campaign_closed.
        using var camp2Resp = await app.MutateAsync(HttpMethod.Post, CampaignsRoot, new
        {
            code = "p503-cancelled-check",
            name = "Chiến dịch hủy P5-03",
            kind = "new_arrival",
            channel = "zalo_personal"
        });
        var camp2 = (await camp2Resp.Content.ReadFromJsonAsync<CampaignDetailView>(WebJson))!;
        using (var gen2 = await app.MutateAsync(HttpMethod.Post, $"{CampaignsRoot}/{camp2.Id}/recipients", new { }))
            Assert.Equal(HttpStatusCode.OK, gen2.StatusCode);
        var rec2 = (await app.Client.GetFromJsonAsync<CampaignRecipientPage>($"{CampaignsRoot}/{camp2.Id}/recipients", WebJson))!.Items[0];

        using (var cancelResp = await app.MutateAsync(HttpMethod.Patch, $"{CampaignsRoot}/{camp2.Id}", new
        {
            rowVersion = camp2.RowVersion,
            status = "cancelled"
        }))
            Assert.Equal(HttpStatusCode.OK, cancelResp.StatusCode);

        using (var markCancelled = await PostNoBodyAsync(app.Client, $"{CampaignsRoot}/{camp2.Id}/recipients/{rec2.Id}/mark-sent"))
            await AssertProblemAsync(markCancelled, HttpStatusCode.Conflict, "campaign_closed");
        using (var skipCancelled = await app.MutateAsync(HttpMethod.Post, $"{CampaignsRoot}/{camp2.Id}/recipients/{rec2.Id}/skip", new { reason = "Đã hủy" }))
            await AssertProblemAsync(skipCancelled, HttpStatusCode.Conflict, "campaign_closed");
    }

    [Fact]
    public async Task P503R2LiveCooldownBlocksSecondCampaignMarkSentForMinDaysAndCare180Days()
    {
        var now = new DateTimeOffset(2026, 12, 7, 12, 0, 0, TimeSpan.Zero);
        var clock = new MutableClock(now);
        await using var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions { Clock = clock });
        await app.LoginAsync();

        // Part A (BR-MKT-01): Two marketing campaigns both generate recipients for the same customer before either sends.
        var cPromo = await CreateCustomerAsync(app, new { fullName = "Khách Hai Chiến Dịch", phone = "0905666111" });
        foreach (var purpose in new[] { "marketing_new_products", "marketing_promotions" })
        {
            using var grant = await app.MutateAsync(HttpMethod.Put, $"{CustomersRoot}/{cPromo.Id}/consents", new
            {
                channel = "zalo_personal",
                purpose,
                status = "granted",
                evidence = "Đồng ý P5-03 R2"
            });
            Assert.Equal(HttpStatusCode.OK, grant.StatusCode);
        }

        using var promo1Resp = await app.MutateAsync(HttpMethod.Post, CampaignsRoot, new
        {
            code = "p503-r2-promo-1",
            name = "Chiến dịch 1 (Hàng mới)",
            kind = "new_arrival",
            channel = "zalo_personal",
            messageTemplate = "Chào {ten}, tin 1: {link}"
        });
        Assert.Equal(HttpStatusCode.Created, promo1Resp.StatusCode);
        var promo1 = (await promo1Resp.Content.ReadFromJsonAsync<CampaignDetailView>(WebJson))!;

        using var promo2Resp = await app.MutateAsync(HttpMethod.Post, CampaignsRoot, new
        {
            code = "p503-r2-promo-2",
            name = "Chiến dịch 2 (Khuyến mãi)",
            kind = "promotion",
            channel = "zalo_personal",
            messageTemplate = "Chào {ten}, tin 2: {link}"
        });
        Assert.Equal(HttpStatusCode.Created, promo2Resp.StatusCode);
        var promo2 = (await promo2Resp.Content.ReadFromJsonAsync<CampaignDetailView>(WebJson))!;

        using (var g1 = await app.MutateAsync(HttpMethod.Post, $"{CampaignsRoot}/{promo1.Id}/recipients", new { }))
            Assert.Equal(HttpStatusCode.OK, g1.StatusCode);
        using (var g2 = await app.MutateAsync(HttpMethod.Post, $"{CampaignsRoot}/{promo2.Id}/recipients", new { }))
            Assert.Equal(HttpStatusCode.OK, g2.StatusCode);

        using (var a1 = await app.MutateAsync(HttpMethod.Patch, $"{CampaignsRoot}/{promo1.Id}", new { rowVersion = promo1.RowVersion, status = "active" }))
            Assert.Equal(HttpStatusCode.OK, a1.StatusCode);
        using (var a2 = await app.MutateAsync(HttpMethod.Patch, $"{CampaignsRoot}/{promo2.Id}", new { rowVersion = promo2.RowVersion, status = "active" }))
            Assert.Equal(HttpStatusCode.OK, a2.StatusCode);

        var promo1Rec = Assert.Single((await app.Client.GetFromJsonAsync<CampaignRecipientPage>($"{CampaignsRoot}/{promo1.Id}/recipients", WebJson))!.Items);
        var promo2Rec = Assert.Single((await app.Client.GetFromJsonAsync<CampaignRecipientPage>($"{CampaignsRoot}/{promo2.Id}/recipients", WebJson))!.Items);

        // Campaign 1 mark-sent succeeds -> Campaign 2 mark-sent is blocked 409 recent_campaign_message!
        using (var sent1 = await PostNoBodyAsync(app.Client, $"{CampaignsRoot}/{promo1.Id}/recipients/{promo1Rec.Id}/mark-sent"))
            Assert.Equal(HttpStatusCode.OK, sent1.StatusCode);

        clock.UtcNow = now.AddDays(3);
        await app.LoginAsync();
        using (var blocked2 = await PostNoBodyAsync(app.Client, $"{CampaignsRoot}/{promo2.Id}/recipients/{promo2Rec.Id}/mark-sent"))
            await AssertProblemAsync(blocked2, HttpStatusCode.Conflict, "recent_campaign_message");

        await using (var db = app.OwnerContext())
        {
            var rec2Row = await db.Set<CampaignRecipient>().AsNoTracking().SingleAsync(r => r.Id == promo2Rec.Id);
            Assert.Equal("selected", rec2Row.Status);
            Assert.Equal(0, await db.Set<Interaction>().AsNoTracking().CountAsync(i => i.CampaignId == promo2.Id));
        }

        // After marketing.min_days_between_messages (default 14 days), Campaign 2 mark-sent succeeds cleanly.
        clock.UtcNow = now.AddDays(15);
        await app.LoginAsync();
        using (var sent2 = await PostNoBodyAsync(app.Client, $"{CampaignsRoot}/{promo2.Id}/recipients/{promo2Rec.Id}/mark-sent"))
            Assert.Equal(HttpStatusCode.OK, sent2.StatusCode);

        // Part B (BR-CRM-09): Two care campaigns both generate recipients for the same active customer without consent.
        var cCare = await CreateCustomerAsync(app, new { fullName = "Khách Chăm Sóc 180d", phone = "0905666222" });

        using var care1Resp = await app.MutateAsync(HttpMethod.Post, CampaignsRoot, new
        {
            code = "p503-r2-care-1",
            name = "Chăm sóc 1",
            kind = "care",
            channel = "zalo_personal",
            messageTemplate = "Chào {ten}, hỏi thăm 1: {link}"
        });
        Assert.Equal(HttpStatusCode.Created, care1Resp.StatusCode);
        var care1 = (await care1Resp.Content.ReadFromJsonAsync<CampaignDetailView>(WebJson))!;

        using var care2Resp = await app.MutateAsync(HttpMethod.Post, CampaignsRoot, new
        {
            code = "p503-r2-care-2",
            name = "Chăm sóc 2",
            kind = "care",
            channel = "zalo_personal",
            messageTemplate = "Chào {ten}, hỏi thăm 2: {link}"
        });
        Assert.Equal(HttpStatusCode.Created, care2Resp.StatusCode);
        var care2 = (await care2Resp.Content.ReadFromJsonAsync<CampaignDetailView>(WebJson))!;

        using (var gc1 = await app.MutateAsync(HttpMethod.Post, $"{CampaignsRoot}/{care1.Id}/recipients", new { }))
            Assert.Equal(HttpStatusCode.OK, gc1.StatusCode);
        using (var gc2 = await app.MutateAsync(HttpMethod.Post, $"{CampaignsRoot}/{care2.Id}/recipients", new { }))
            Assert.Equal(HttpStatusCode.OK, gc2.StatusCode);

        using (var ac1 = await app.MutateAsync(HttpMethod.Patch, $"{CampaignsRoot}/{care1.Id}", new { rowVersion = care1.RowVersion, status = "active" }))
            Assert.Equal(HttpStatusCode.OK, ac1.StatusCode);
        using (var ac2 = await app.MutateAsync(HttpMethod.Patch, $"{CampaignsRoot}/{care2.Id}", new { rowVersion = care2.RowVersion, status = "active" }))
            Assert.Equal(HttpStatusCode.OK, ac2.StatusCode);

        var care1Rec = Assert.Single((await app.Client.GetFromJsonAsync<CampaignRecipientPage>($"{CampaignsRoot}/{care1.Id}/recipients", WebJson))!.Items, x => x.CustomerId == cCare.Id);
        var care2Rec = Assert.Single((await app.Client.GetFromJsonAsync<CampaignRecipientPage>($"{CampaignsRoot}/{care2.Id}/recipients", WebJson))!.Items, x => x.CustomerId == cCare.Id);

        clock.UtcNow = now.AddDays(20);
        await app.LoginAsync();
        using (var careSent1 = await PostNoBodyAsync(app.Client, $"{CampaignsRoot}/{care1.Id}/recipients/{care1Rec.Id}/mark-sent"))
            Assert.Equal(HttpStatusCode.OK, careSent1.StatusCode);

        // Advance 20 more days (> 14d min_days_between_messages, still < 180d care cooldown) -> 409 care_cooldown_180d!
        clock.UtcNow = now.AddDays(40);
        await app.LoginAsync();
        using (var careBlocked2 = await PostNoBodyAsync(app.Client, $"{CampaignsRoot}/{care2.Id}/recipients/{care2Rec.Id}/mark-sent"))
            await AssertProblemAsync(careBlocked2, HttpStatusCode.Conflict, "care_cooldown_180d");

        await using (var db = app.OwnerContext())
        {
            var care2Row = await db.Set<CampaignRecipient>().AsNoTracking().SingleAsync(r => r.Id == care2Rec.Id);
            Assert.Equal("selected", care2Row.Status);
            Assert.Equal(0, await db.Set<Interaction>().AsNoTracking().CountAsync(i => i.CampaignId == care2.Id && i.CustomerId == cCare.Id));
        }

        // Part C: Concurrent cross-campaign mark-sent race for the same customer under crm.customers FOR UPDATE.
        var cRace = await CreateCustomerAsync(app, new { fullName = "Khách Đua Hai Chiến Dịch", phone = "0905666333" });
        foreach (var purpose in new[] { "marketing_new_products", "marketing_promotions" })
        {
            using var grant = await app.MutateAsync(HttpMethod.Put, $"{CustomersRoot}/{cRace.Id}/consents", new
            {
                channel = "zalo_personal",
                purpose,
                status = "granted",
                evidence = "Đồng ý race test"
            });
            Assert.Equal(HttpStatusCode.OK, grant.StatusCode);
        }

        using var race1Resp = await app.MutateAsync(HttpMethod.Post, CampaignsRoot, new
        {
            code = "p503-r2-race-1",
            name = "Race 1",
            kind = "new_arrival",
            channel = "zalo_personal"
        });
        var race1 = (await race1Resp.Content.ReadFromJsonAsync<CampaignDetailView>(WebJson))!;
        using var race2Resp = await app.MutateAsync(HttpMethod.Post, CampaignsRoot, new
        {
            code = "p503-r2-race-2",
            name = "Race 2",
            kind = "promotion",
            channel = "zalo_personal"
        });
        var race2 = (await race2Resp.Content.ReadFromJsonAsync<CampaignDetailView>(WebJson))!;

        using (var gr1 = await app.MutateAsync(HttpMethod.Post, $"{CampaignsRoot}/{race1.Id}/recipients", new { }))
            Assert.Equal(HttpStatusCode.OK, gr1.StatusCode);
        using (var gr2 = await app.MutateAsync(HttpMethod.Post, $"{CampaignsRoot}/{race2.Id}/recipients", new { }))
            Assert.Equal(HttpStatusCode.OK, gr2.StatusCode);
        using (var ar1 = await app.MutateAsync(HttpMethod.Patch, $"{CampaignsRoot}/{race1.Id}", new { rowVersion = race1.RowVersion, status = "active" }))
            Assert.Equal(HttpStatusCode.OK, ar1.StatusCode);
        using (var ar2 = await app.MutateAsync(HttpMethod.Patch, $"{CampaignsRoot}/{race2.Id}", new { rowVersion = race2.RowVersion, status = "active" }))
            Assert.Equal(HttpStatusCode.OK, ar2.StatusCode);

        var race1Rec = Assert.Single((await app.Client.GetFromJsonAsync<CampaignRecipientPage>($"{CampaignsRoot}/{race1.Id}/recipients", WebJson))!.Items, x => x.CustomerId == cRace.Id);
        var race2Rec = Assert.Single((await app.Client.GetFromJsonAsync<CampaignRecipientPage>($"{CampaignsRoot}/{race2.Id}/recipients", WebJson))!.Items, x => x.CustomerId == cRace.Id);

        clock.UtcNow = now.AddDays(45);
        await app.LoginAsync();

        var salesEmail = await CreateStaffAsync(app, "sales");
        using var salesClient = app.Factory.CreateClient(new WebApplicationFactoryClientOptions { BaseAddress = new("https://localhost"), AllowAutoRedirect = false });
        await LoginClientAsync(salesClient, salesEmail, StaffNewPassword);

        var csrf1 = await GetCsrfAsync(app.Client);
        var csrf2 = await GetCsrfAsync(salesClient);
        static async Task<HttpResponseMessage> PostMarkAsync(HttpClient client, string url, string csrf)
        {
            using var req = new HttpRequestMessage(HttpMethod.Post, url);
            req.Headers.Add("X-CSRF-TOKEN", csrf);
            return await client.SendAsync(req);
        }

        var concurrentResponses = await Task.WhenAll(
            PostMarkAsync(app.Client, $"{CampaignsRoot}/{race1.Id}/recipients/{race1Rec.Id}/mark-sent", csrf1),
            PostMarkAsync(salesClient, $"{CampaignsRoot}/{race2.Id}/recipients/{race2Rec.Id}/mark-sent", csrf2));
        try
        {
            Assert.Single(concurrentResponses, r => r.StatusCode == HttpStatusCode.OK);
            var blocked = Assert.Single(concurrentResponses, r => r.StatusCode == HttpStatusCode.Conflict);
            await AssertProblemAsync(blocked, HttpStatusCode.Conflict, "recent_campaign_message");
        }
        finally
        {
            foreach (var r in concurrentResponses) r.Dispose();
        }

        await using (var db = app.OwnerContext())
        {
            Assert.Equal(1, await db.Set<Interaction>().AsNoTracking().CountAsync(i => i.CustomerId == cRace.Id && i.Kind == "campaign_message"));
        }
    }

    [Fact]
    public async Task P503R2CrmCampaignInteractionPortResetsLockCacheAcrossTransactionsInSameDiScope()
    {
        await using var app = await P009Harness.CreateAsync(fixture);
        await app.LoginAsync();

        var customer = await CreateCustomerAsync(app, new { fullName = "Khách Multi Tx Scope", phone = "0905666444" });

        using var c1Resp = await app.MutateAsync(HttpMethod.Post, CampaignsRoot, new
        {
            code = "p503-port-tx1",
            name = "Port Tx 1",
            kind = "care",
            channel = "zalo_personal"
        });
        var camp1 = (await c1Resp.Content.ReadFromJsonAsync<CampaignDetailView>(WebJson))!;

        using var c2Resp = await app.MutateAsync(HttpMethod.Post, CampaignsRoot, new
        {
            code = "p503-port-tx2",
            name = "Port Tx 2",
            kind = "care",
            channel = "zalo_personal"
        });
        var camp2 = (await c2Resp.Content.ReadFromJsonAsync<CampaignDetailView>(WebJson))!;

        await using var scope = app.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var port = scope.ServiceProvider.GetRequiredService<ICrmCampaignInteractionPort>();

        // Fail-closed outside any transaction.
        await Assert.ThrowsAsync<InvalidOperationException>(() =>
            port.LockCustomerLiveStateAsync(customer.Id, "zalo_personal", CancellationToken.None));
        await Assert.ThrowsAsync<InvalidOperationException>(() =>
            port.RecordCampaignMessageAsync(customer.Id, app.OwnerId, "zalo_personal", camp1.Id, "Ngoài tx", DateTime.UtcNow, CancellationToken.None));

        var t1 = new DateTime(2026, 12, 7, 10, 0, 0, DateTimeKind.Utc);
        var t2 = new DateTime(2026, 12, 7, 12, 0, 0, DateTimeKind.Utc);

        // Transaction 1: locks customer and populates _lockedCustomers for tx1.TransactionId.
        await using (var tx1 = await db.Database.BeginTransactionAsync())
        {
            var state1 = await port.LockCustomerLiveStateAsync(customer.Id, "zalo_personal", CancellationToken.None);
            Assert.NotNull(state1);
            await port.RecordCampaignMessageAsync(customer.Id, app.OwnerId, "zalo_personal", camp1.Id, "Tin giao dịch 1", t1, CancellationToken.None);
            await db.SaveChangesAsync();
            await tx1.CommitAsync();
        }

        // Calling outside transaction after tx1 commits clears cache and remains fail-closed.
        await Assert.ThrowsAsync<InvalidOperationException>(() =>
            port.RecordCampaignMessageAsync(customer.Id, app.OwnerId, "zalo_personal", camp2.Id, "Ngoài tx sau tx1", t1.AddMinutes(1), CancellationToken.None));

        // Hold an external FOR UPDATE row lock + advance last_contacted_at to t2 on an independent connection.
        await using (var holderDb = app.OwnerContext())
        await using (var holderTx = await holderDb.Database.BeginTransactionAsync())
        {
            await holderDb.Database.ExecuteSqlInterpolatedAsync(
                $"UPDATE crm.customers SET last_contacted_at = {t2}, updated_at = {t2} WHERE id = {customer.Id}");

            // Transaction 2 in the SAME DI scope: RecordCampaignMessageAsync MUST NOT reuse stale tx1 cache;
            // it must re-issue SELECT ... FOR UPDATE and hit Postgres 55P03 (lock_not_available) under lock_timeout!
            await using (var tx2 = await db.Database.BeginTransactionAsync())
            {
                await db.Database.ExecuteSqlRawAsync("SET LOCAL lock_timeout = '150ms'");
                var lockEx = await Assert.ThrowsAnyAsync<Exception>(() =>
                    port.RecordCampaignMessageAsync(customer.Id, app.OwnerId, "zalo_personal", camp2.Id, "Tin giao dịch 2", t1.AddMinutes(5), CancellationToken.None));
                var pgEx = lockEx as PostgresException ?? Assert.IsType<PostgresException>(lockEx.InnerException);
                Assert.Equal(PostgresErrorCodes.LockNotAvailable, pgEx.SqlState);
                await tx2.RollbackAsync();
            }

            await holderTx.CommitAsync();
        }

        // Transaction 3 in the SAME DI scope after external lock commits: acquires fresh row, preserves t2 >= t1+5m!
        await using (var tx3 = await db.Database.BeginTransactionAsync())
        {
            await port.RecordCampaignMessageAsync(customer.Id, app.OwnerId, "zalo_personal", camp2.Id, "Tin giao dịch 3", t1.AddMinutes(5), CancellationToken.None);
            await db.SaveChangesAsync();
            await tx3.CommitAsync();
        }

        await using (var verifyDb = app.OwnerContext())
        {
            var interactions = await verifyDb.Set<Interaction>().AsNoTracking()
                .Where(i => i.CustomerId == customer.Id && i.Kind == "campaign_message")
                .ToArrayAsync();
            Assert.Equal(2, interactions.Length);

            var freshCustomer = await verifyDb.Set<Customer>().AsNoTracking().SingleAsync(c => c.Id == customer.Id);
            Assert.Equal(t2, freshCustomer.LastContactedAt);
        }
    }

    private static async Task<HttpResponseMessage> PostNoBodyAsync(HttpClient client, string url)
    {
        var csrf = await GetCsrfAsync(client);
        using var req = new HttpRequestMessage(HttpMethod.Post, url);
        req.Headers.Add("X-CSRF-TOKEN", csrf);
        return await client.SendAsync(req);
    }

    private static async Task<string> GetCsrfAsync(HttpClient client)
    {
        using var resp = await client.GetAsync("/api/v1/admin/auth/csrf");
        Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
        return (await resp.Content.ReadFromJsonAsync<CsrfResponse>(WebJson))!.Token;
    }
}
