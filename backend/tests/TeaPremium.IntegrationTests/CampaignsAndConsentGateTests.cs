using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using TeaPremium.Api.Iam;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Crm;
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
}
