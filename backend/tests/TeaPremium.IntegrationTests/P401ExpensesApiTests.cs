using System.Net;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Npgsql;
using TeaPremium.Api.Iam;
using TeaPremium.Application.Finance;
using TeaPremium.Application.Time;
using TeaPremium.Infrastructure.Persistence;
using static TeaPremium.IntegrationTests.CustomersApiTests;

namespace TeaPremium.IntegrationTests;

public sealed class P401ExpensesApiTests(PlatformDatabaseFixture fixture) : IClassFixture<PlatformDatabaseFixture>
{
    private const string Root = "/api/v1/admin/expenses";
    private const string CopyFixedUrl = "/api/v1/admin/expenses/fixed/copy-from-month";
    private static readonly JsonSerializerOptions WebJson = new(JsonSerializerDefaults.Web);

    [Fact]
    public async Task TransportRbacAndCsrfEnforceFinanceReadVsFinanceWriteSeparation()
    {
        var clock = new MutableClock(new DateTimeOffset(2026, 11, 15, 3, 0, 0, TimeSpan.Zero));
        await using var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions { Clock = clock });
        await using (var db = app.OwnerContext())
            Assert.False(db.Database.HasPendingModelChanges());

        // Plain HTTP rejected with 400 https_required.
        using (var httpClient = app.Factory.CreateClient(new WebApplicationFactoryClientOptions
        {
            BaseAddress = new("http://localhost"),
            AllowAutoRedirect = false
        }))
        {
            using var resp = await httpClient.GetAsync(Root);
            await AssertProblemAsync(resp, HttpStatusCode.BadRequest, "https_required");
        }

        // Anonymous rejected with 401 unauthenticated.
        using (var anon = await app.Client.GetAsync(Root))
            await AssertProblemAsync(anon, HttpStatusCode.Unauthorized, "unauthenticated");

        await app.LoginAsync();
        var salesEmail = await CreateStaffAsync(app, "sales");
        var contentEmail = await CreateStaffAsync(app, "content");

        // Owner creates a marketing expense (finance.write only, NOT requiring marketing.spend until P5).
        using var createOk = await app.MutateAsync(HttpMethod.Post, Root, new
        {
            category = "marketing",
            subcategory = "ads_fb",
            amountVnd = 500_000L,
            incurredOn = "2026-11-10",
            channel = "facebook",
            campaignId = (Guid?)null,
            description = "Chạy quảng cáo ấm tử sa tháng 11"
        });
        Assert.Equal(HttpStatusCode.Created, createOk.StatusCode);
        var created = (await createOk.Content.ReadFromJsonAsync<ExpenseView>(WebJson))!;
        Assert.Equal($"/api/v1/admin/expenses/{created.Id:D}", createOk.Headers.Location?.ToString());

        // POST without CSRF header rejected with 400 csrf_invalid.
        using (var noCsrf = new HttpRequestMessage(HttpMethod.Post, Root)
        {
            Content = new StringContent("""{"category":"other","amountVnd":10000,"incurredOn":"2026-11-10","description":"Test"}""", Encoding.UTF8, "application/json")
        })
        using (var resp = await app.Client.SendAsync(noCsrf))
            await AssertProblemAsync(resp, HttpStatusCode.BadRequest, "csrf_invalid");

        // sales and content cannot GET or mutate expenses.
        foreach (var staffEmail in new[] { salesEmail, contentEmail })
        {
            using var staffClient = app.Factory.CreateClient(new WebApplicationFactoryClientOptions
            {
                BaseAddress = new("https://localhost"),
                AllowAutoRedirect = false
            });
            await LoginClientAsync(staffClient, staffEmail, StaffNewPassword);

            using (var listResp = await staffClient.GetAsync(Root))
                await AssertProblemAsync(listResp, HttpStatusCode.Forbidden, "forbidden");

            using (var getResp = await staffClient.GetAsync($"{Root}/{created.Id}"))
                await AssertProblemAsync(getResp, HttpStatusCode.Forbidden, "forbidden");

            using var postResp = await SendWithCsrfAsync(staffClient, HttpMethod.Post, Root, new
            {
                category = "other",
                amountVnd = 50_000L,
                incurredOn = "2026-11-10",
                description = "Không được phép"
            });
            await AssertProblemAsync(postResp, HttpStatusCode.Forbidden, "forbidden");
        }
    }

    [Fact]
    public async Task SinglePermissionIsolationSeparatesFinanceReadAndFinanceWrite()
    {
        var fixedClock = new MutableClock(new DateTimeOffset(2026, 11, 15, 3, 0, 0, TimeSpan.Zero));
        await using var app = await P009Harness.CreateAsync(fixture, services =>
        {
            services.RemoveAll<IClock>();
            services.AddSingleton<IClock>(fixedClock);
            services.AddTransient<HeaderPermissionAuthHandler>();
            services.PostConfigure<AuthenticationOptions>(options =>
            {
                foreach (var builder in options.Schemes)
                {
                    if (builder.Name == AdminSecurity.Scheme)
                        builder.HandlerType = typeof(HeaderPermissionAuthHandler);
                }
                if (options.SchemeMap.TryGetValue(AdminSecurity.Scheme, out var scheme))
                    scheme.HandlerType = typeof(HeaderPermissionAuthHandler);
            });
        });

        var csrf = await GetCsrfTokenAsync(app.Client, "finance.write");

        // 1. finance.read ONLY -> GET allowed (200), POST/PATCH/DELETE/copy forbidden (403).
        using (var getReq = new HttpRequestMessage(HttpMethod.Get, Root))
        {
            getReq.Headers.Add("X-Test-Permissions", "finance.read");
            using var resp = await app.Client.SendAsync(getReq);
            Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
        }

        using (var postReq = new HttpRequestMessage(HttpMethod.Post, Root)
        {
            Content = JsonContent.Create(new
            {
                category = "other",
                amountVnd = 100_000L,
                incurredOn = "2026-11-12",
                description = "Chỉ có finance.read"
            })
        })
        {
            postReq.Headers.Add("X-Test-Permissions", "finance.read");
            postReq.Headers.Add("X-CSRF-TOKEN", csrf);
            using var resp = await app.Client.SendAsync(postReq);
            await AssertProblemAsync(resp, HttpStatusCode.Forbidden, "forbidden");
        }

        // 2. finance.write ONLY -> GET forbidden (403), POST category=marketing forbidden (403, GAP-P5-06),
        //    POST category=other allowed (201).
        using (var getReq = new HttpRequestMessage(HttpMethod.Get, Root))
        {
            getReq.Headers.Add("X-Test-Permissions", "finance.write");
            using var resp = await app.Client.SendAsync(getReq);
            await AssertProblemAsync(resp, HttpStatusCode.Forbidden, "forbidden");
        }

        using (var fwMarketingReq = new HttpRequestMessage(HttpMethod.Post, Root)
        {
            Content = JsonContent.Create(new
            {
                category = "marketing",
                amountVnd = 300_000L,
                incurredOn = "2026-11-12",
                channel = "google_ads",
                description = "finance.write không được ghi chi phí marketing"
            })
        })
        {
            fwMarketingReq.Headers.Add("X-Test-Permissions", "finance.write");
            fwMarketingReq.Headers.Add("X-CSRF-TOKEN", csrf);
            using var resp = await app.Client.SendAsync(fwMarketingReq);
            await AssertProblemAsync(resp, HttpStatusCode.Forbidden, "forbidden");
        }

        ExpenseView created;
        using (var postReq = new HttpRequestMessage(HttpMethod.Post, Root)
        {
            Content = JsonContent.Create(new
            {
                category = "other",
                amountVnd = 300_000L,
                incurredOn = "2026-11-12",
                description = "Chi phí khác bằng finance.write"
            })
        })
        {
            postReq.Headers.Add("X-Test-Permissions", "finance.write");
            postReq.Headers.Add("X-CSRF-TOKEN", csrf);
            using var resp = await app.Client.SendAsync(postReq);
            Assert.Equal(HttpStatusCode.Created, resp.StatusCode);
            created = (await resp.Content.ReadFromJsonAsync<ExpenseView>(WebJson))!;
        }

        // 3. marketing.spend ONLY -> POST category=marketing allowed (201), category=other forbidden (403),
        //    PATCH switching marketing -> other forbidden (403), DELETE non-marketing forbidden (403), DELETE marketing allowed (204).
        var mktCsrf = await GetCsrfTokenAsync(app.Client, "marketing.spend");
        using (var mktOtherReq = new HttpRequestMessage(HttpMethod.Post, Root)
        {
            Content = JsonContent.Create(new
            {
                category = "other",
                amountVnd = 100_000L,
                incurredOn = "2026-11-12",
                description = "marketing.spend không được ghi chi phí khác"
            })
        })
        {
            mktOtherReq.Headers.Add("X-Test-Permissions", "marketing.spend");
            mktOtherReq.Headers.Add("X-CSRF-TOKEN", mktCsrf);
            using var resp = await app.Client.SendAsync(mktOtherReq);
            await AssertProblemAsync(resp, HttpStatusCode.Forbidden, "forbidden");
        }

        ExpenseView mktCreated;
        using (var mktPostReq = new HttpRequestMessage(HttpMethod.Post, Root)
        {
            Content = JsonContent.Create(new
            {
                category = "marketing",
                amountVnd = 450_000L,
                incurredOn = "2026-11-12",
                channel = "google_ads",
                description = "Chi phí marketing bằng marketing.spend"
            })
        })
        {
            mktPostReq.Headers.Add("X-Test-Permissions", "marketing.spend");
            mktPostReq.Headers.Add("X-CSRF-TOKEN", mktCsrf);
            using var resp = await app.Client.SendAsync(mktPostReq);
            Assert.Equal(HttpStatusCode.Created, resp.StatusCode);
            mktCreated = (await resp.Content.ReadFromJsonAsync<ExpenseView>(WebJson))!;
        }

        using (var mktSwitchReq = new HttpRequestMessage(HttpMethod.Patch, $"{Root}/{mktCreated.Id}")
        {
            Content = JsonContent.Create(new
            {
                rowVersion = mktCreated.RowVersion,
                category = "other"
            })
        })
        {
            mktSwitchReq.Headers.Add("X-Test-Permissions", "marketing.spend");
            mktSwitchReq.Headers.Add("X-CSRF-TOKEN", mktCsrf);
            using var resp = await app.Client.SendAsync(mktSwitchReq);
            await AssertProblemAsync(resp, HttpStatusCode.Forbidden, "forbidden");
        }

        using (var mktDelNonMkt = new HttpRequestMessage(HttpMethod.Delete, $"{Root}/{created.Id}")
        {
            Content = JsonContent.Create(new { rowVersion = created.RowVersion })
        })
        {
            mktDelNonMkt.Headers.Add("X-Test-Permissions", "marketing.spend");
            mktDelNonMkt.Headers.Add("X-CSRF-TOKEN", mktCsrf);
            using var resp = await app.Client.SendAsync(mktDelNonMkt);
            await AssertProblemAsync(resp, HttpStatusCode.Forbidden, "forbidden");
        }

        using (var mktDelOwn = new HttpRequestMessage(HttpMethod.Delete, $"{Root}/{mktCreated.Id}")
        {
            Content = JsonContent.Create(new { rowVersion = mktCreated.RowVersion })
        })
        {
            mktDelOwn.Headers.Add("X-Test-Permissions", "marketing.spend");
            mktDelOwn.Headers.Add("X-CSRF-TOKEN", mktCsrf);
            using var resp = await app.Client.SendAsync(mktDelOwn);
            Assert.Equal(HttpStatusCode.NoContent, resp.StatusCode);
        }

        // finance.read can read the created expense by id; finance.write cannot.
        using (var getByIdRead = new HttpRequestMessage(HttpMethod.Get, $"{Root}/{created.Id}"))
        {
            getByIdRead.Headers.Add("X-Test-Permissions", "finance.read");
            using var resp = await app.Client.SendAsync(getByIdRead);
            Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
        }
        using (var getByIdWrite = new HttpRequestMessage(HttpMethod.Get, $"{Root}/{created.Id}"))
        {
            getByIdWrite.Headers.Add("X-Test-Permissions", "finance.write");
            using var resp = await app.Client.SendAsync(getByIdWrite);
            await AssertProblemAsync(resp, HttpStatusCode.Forbidden, "forbidden");
        }
    }

    [Fact]
    public async Task CrudValidationWindowConcurrencyPeriodHalfOpenAndAuditRedactionWorkEndToEnd()
    {
        // 2026-10-31 17:00:00Z == 2026-11-01 00:00:00+07:00 -> default VN month is November 2026!
        var clock = new MutableClock(new DateTimeOffset(2026, 10, 31, 17, 0, 0, TimeSpan.Zero));
        await using var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions { Clock = clock });
        await app.LoginAsync();

        // 1. GAP-P5-06: unknown campaignId -> 422 campaign_not_found.
        using (var campResp = await app.MutateAsync(HttpMethod.Post, Root, new
        {
            category = "marketing",
            amountVnd = 250_000L,
            incurredOn = "2026-11-01",
            channel = "zalo_oa",
            campaignId = Guid.CreateVersion7(),
            description = "Chiến dịch không tồn tại"
        }))
            await AssertProblemAsync(campResp, HttpStatusCode.UnprocessableEntity, "campaign_not_found");

        // 2. Validation failures: unknown channel, marketing missing channel, fixed day != 01, amount <= 0, blank description.
        foreach (var bad in new object[]
        {
            new { category = "marketing", amountVnd = 100_000L, incurredOn = "2026-11-01", channel = (string?)null, description = "Thiếu kênh" },
            new { category = "marketing", amountVnd = 100_000L, incurredOn = "2026-11-01", channel = "tiktok", description = "Kênh ngoài 9 mã" },
            new { category = "fixed", amountVnd = 100_000L, incurredOn = "2026-11-02", channel = (string?)null, description = "Cố định sai ngày" },
            new { category = "other", amountVnd = 0L, incurredOn = "2026-11-01", channel = (string?)null, description = "Số tiền 0" },
            new { category = "other", amountVnd = 100_000L, incurredOn = "2026-11-01", channel = (string?)null, description = "   " },
            new { category = "other", amountVnd = 100_000L, incurredOn = "2026-11-01", channel = "invalid_channel", description = "Sai kênh" },
            new { category = "other", amountVnd = 100_000L, incurredOn = "2026-11-01", channel = (string?)null, subcategory = "   ", description = "Subcategory rỗng" }
        })
        {
            using var badResp = await app.MutateAsync(HttpMethod.Post, Root, bad);
            await AssertProblemAsync(badResp, HttpStatusCode.BadRequest, "validation_failed");
        }

        // 3. Create expenses spanning Oct 31, Nov 01, Nov 30, Dec 01 to prove half-open [from, to).
        var oct31 = await CreateExpenseAsync(app, "packaging", "box_secret_label", 110_000L, "2026-10-31", null, "Hộp gỗ nhạy cảm tháng 10");
        var nov01 = await CreateExpenseAsync(app, "fixed", "rent_secret_note", 8_000_000L, "2026-11-01", null, "Tiền thuê mặt bằng 123 Nguyễn Trãi");
        var nov30 = await CreateExpenseAsync(app, "marketing", "ads_secret_id", 450_000L, "2026-11-30", "zalo_personal", "Chạy tin Zalo cuối tháng");
        var dec01 = await CreateExpenseAsync(app, "fixed", "rent_dec", 8_000_000L, "2026-12-01", null, "Thuê tháng 12");

        // Default list (no from/to) uses current VN month [2026-11-01, 2026-12-01): includes nov01 & nov30, excludes oct31 & dec01!
        using (var defaultList = await app.Client.GetAsync(Root))
        {
            Assert.Equal(HttpStatusCode.OK, defaultList.StatusCode);
            var page = (await defaultList.Content.ReadFromJsonAsync<ExpensePage>(WebJson))!;
            Assert.Equal(new DateOnly(2026, 11, 1), page.FromDate);
            Assert.Equal(new DateOnly(2026, 12, 1), page.ToDate);
            Assert.Equal(2L, page.TotalItems);
            Assert.Equal(8_450_000L, page.TotalAmountVnd);
            Assert.Equal([nov30.Id, nov01.Id], page.Items.Select(x => x.Id).ToArray());
        }

        // Explicit [2026-11-01, 2026-12-01) with category/channel filter.
        using (var filtered = await app.Client.GetAsync($"{Root}?from=2026-11-01&to=2026-12-01&category=marketing&channel=zalo_personal"))
        {
            Assert.Equal(HttpStatusCode.OK, filtered.StatusCode);
            var page = (await filtered.Content.ReadFromJsonAsync<ExpensePage>(WebJson))!;
            Assert.Single(page.Items);
            Assert.Equal(nov30.Id, page.Items[0].Id);
            Assert.Equal(450_000L, page.TotalAmountVnd);
        }

        // Reject > 5 year range, extreme year bounds (G4 P2), and half-open invalid bounds.
        using (var tooWide = await app.Client.GetAsync($"{Root}?from=2026-01-01&to=2031-01-02"))
            await AssertProblemAsync(tooWide, HttpStatusCode.BadRequest, "validation_failed");
        using (var minYearOverflow = await app.Client.GetAsync($"{Root}?from=0001-01-01&to=0001-02-01"))
            await AssertProblemAsync(minYearOverflow, HttpStatusCode.BadRequest, "validation_failed");
        using (var maxYearOverflow = await app.Client.GetAsync($"{Root}?from=9996-01-01&to=9997-01-01"))
            await AssertProblemAsync(maxYearOverflow, HttpStatusCode.BadRequest, "validation_failed");
        using (var emptyRange = await app.Client.GetAsync($"{Root}?from=2026-11-01&to=2026-11-01"))
            await AssertProblemAsync(emptyRange, HttpStatusCode.BadRequest, "validation_failed");

        // 4. PATCH optimistic concurrency (xmin/rowVersion) + explicit null clear + GAP-P5-06 non-marketing campaign check.
        using (var patchCamp = await app.MutateAsync(HttpMethod.Patch, $"{Root}/{nov01.Id}", new
        {
            rowVersion = nov01.RowVersion,
            campaignId = Guid.CreateVersion7()
        }))
            await AssertProblemAsync(patchCamp, HttpStatusCode.UnprocessableEntity, "invalid_campaign_expense");

        using var patchOk = await app.MutateAsync(HttpMethod.Patch, $"{Root}/{nov01.Id}", new
        {
            rowVersion = nov01.RowVersion,
            amountVnd = 8_500_000L,
            subcategory = (string?)null,
            description = "Tiền thuê mặt bằng đã cập nhật bí mật"
        });
        Assert.Equal(HttpStatusCode.OK, patchOk.StatusCode);
        var patched = (await patchOk.Content.ReadFromJsonAsync<ExpenseView>(WebJson))!;
        Assert.Equal(8_500_000L, patched.AmountVnd);
        Assert.Null(patched.Subcategory);
        Assert.NotEqual(nov01.RowVersion, patched.RowVersion);

        // Stale rowVersion on PATCH -> 409 concurrency_conflict.
        using (var stalePatch = await app.MutateAsync(HttpMethod.Patch, $"{Root}/{nov01.Id}", new
        {
            rowVersion = nov01.RowVersion,
            amountVnd = 9_000_000L
        }))
            await AssertProblemAsync(stalePatch, HttpStatusCode.Conflict, "concurrency_conflict");

        // Stale rowVersion on DELETE -> 409 concurrency_conflict.
        using (var staleDelete = await app.MutateAsync(HttpMethod.Delete, $"{Root}/{nov01.Id}", new
        {
            rowVersion = nov01.RowVersion
        }))
            await AssertProblemAsync(staleDelete, HttpStatusCode.Conflict, "concurrency_conflict");

        // 5. Boundary: exact 30 days (<= 30 days) STILL allowed; 30 days + 1s -> 422 expense_window_expired!
        var createdAt = oct31.CreatedAt;
        clock.UtcNow = createdAt.AddDays(30);
        await app.LoginAsync();
        using (var patchAtBoundary = await app.MutateAsync(HttpMethod.Patch, $"{Root}/{oct31.Id}", new
        {
            rowVersion = oct31.RowVersion,
            amountVnd = 120_000L
        }))
        {
            Assert.Equal(HttpStatusCode.OK, patchAtBoundary.StatusCode);
            oct31 = (await patchAtBoundary.Content.ReadFromJsonAsync<ExpenseView>(WebJson))!;
        }

        // Delete nov30 right at day 30 -> 204 No Content.
        using (var deleteAtBoundary = await app.MutateAsync(HttpMethod.Delete, $"{Root}/{nov30.Id}", new
        {
            rowVersion = nov30.RowVersion
        }))
            Assert.Equal(HttpStatusCode.NoContent, deleteAtBoundary.StatusCode);

        // Advance clock to 30 days + 1 second -> both PATCH and DELETE fail with 422 expense_window_expired!
        clock.UtcNow = createdAt.AddDays(30).AddSeconds(1);
        using (var expiredPatch = await app.MutateAsync(HttpMethod.Patch, $"{Root}/{oct31.Id}", new
        {
            rowVersion = oct31.RowVersion,
            amountVnd = 130_000L
        }))
            await AssertProblemAsync(expiredPatch, HttpStatusCode.UnprocessableEntity, "expense_window_expired");

        using (var expiredDelete = await app.MutateAsync(HttpMethod.Delete, $"{Root}/{dec01.Id}", new
        {
            rowVersion = dec01.RowVersion
        }))
            await AssertProblemAsync(expiredDelete, HttpStatusCode.UnprocessableEntity, "expense_window_expired");

        // 6. Verify platform.audit_logs for finance.expenses (create, update, delete) + strict redaction!
        await using var conn = new NpgsqlConnection(app.OwnerConnection);
        await conn.OpenAsync();
        await using var cmd = new NpgsqlCommand("""
            SELECT action, changes::text
            FROM platform.audit_logs
            WHERE entity_type = 'finance.expenses'
            ORDER BY occurred_at, id
            """, conn);
        var actions = new List<string>();
        var allChanges = new StringBuilder();
        await using (var reader = await cmd.ExecuteReaderAsync())
        {
            while (await reader.ReadAsync())
            {
                actions.Add(reader.GetString(0));
                allChanges.AppendLine(reader.GetString(1));
            }
        }

        Assert.Contains("create", actions);
        Assert.Contains("update", actions);
        Assert.Contains("delete", actions);

        var auditText = allChanges.ToString();
        // Safe structured fields are preserved in audit logs:
        Assert.Contains("\"amount_vnd\"", auditText);
        Assert.Contains("\"incurred_on\"", auditText);
        Assert.Contains("\"category\"", auditText);
        Assert.Contains("\"zalo_personal\"", auditText);
        Assert.Contains("[redacted]", auditText);
        // Free-text description & subcategory MUST NEVER appear in audit logs!
        Assert.DoesNotContain("Nguyễn Trãi", auditText, StringComparison.Ordinal);
        Assert.DoesNotContain("rent_secret_note", auditText, StringComparison.Ordinal);
        Assert.DoesNotContain("box_secret_label", auditText, StringComparison.Ordinal);
        Assert.DoesNotContain("ads_secret_id", auditText, StringComparison.Ordinal);
        Assert.DoesNotContain("cập nhật bí mật", auditText, StringComparison.Ordinal);
    }

    [Fact]
    public async Task CopyFixedFromMonthIsIdempotentDeterministicAndRaceSafeAcrossConcurrentKeys()
    {
        var clock = new MutableClock(new DateTimeOffset(2026, 11, 2, 3, 0, 0, TimeSpan.Zero));
        await using var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions { Clock = clock });
        await app.LoginAsync();

        // Seed 3 fixed expenses (including 2 legitimately identical rows) + 1 non-fixed expense in 2026-10.
        await CreateExpenseAsync(app, "fixed", "rent", 10_000_000L, "2026-10-01", null, "Thuê mặt bằng");
        await CreateExpenseAsync(app, "fixed", "salary", 7_000_000L, "2026-10-01", null, "Lương nhân viên ca");
        await CreateExpenseAsync(app, "fixed", "salary", 7_000_000L, "2026-10-01", null, "Lương nhân viên ca");
        await CreateExpenseAsync(app, "packaging", "box", 500_000L, "2026-10-01", null, "Hộp carton không copy");

        // Missing Idempotency-Key -> 400 validation_failed.
        using (var noKey = await app.MutateAsync(HttpMethod.Post, CopyFixedUrl, new { sourceMonth = "2026-10", targetMonth = "2026-11" }))
            await AssertProblemAsync(noKey, HttpStatusCode.BadRequest, "validation_failed");

        // Same month -> 400 validation_failed.
        using (var sameMonth = await SendCopyAsync(app.Client, Guid.CreateVersion7(), "2026-10", "2026-10"))
            await AssertProblemAsync(sameMonth, HttpStatusCode.BadRequest, "validation_failed");

        // First copy with key1 -> copies all 3 fixed rows (preserves both identical salary rows, excludes packaging).
        var key1 = Guid.CreateVersion7();
        CopyFixedExpensesResult first;
        using (var resp = await SendCopyAsync(app.Client, key1, "2026-10", "2026-11"))
        {
            Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
            first = (await resp.Content.ReadFromJsonAsync<CopyFixedExpensesResult>(WebJson))!;
        }
        Assert.Equal("2026-10", first.SourceMonth);
        Assert.Equal("2026-11", first.TargetMonth);
        Assert.Equal(new DateOnly(2026, 11, 1), first.TargetIncurredOn);
        Assert.Equal(3, first.CopiedCount);
        Assert.Equal(0, first.SkippedDuplicateCount);
        Assert.Equal(24_000_000L, first.TotalCopiedAmountVnd);
        Assert.Equal(3, first.CreatedIds.Count);

        // Replay with SAME key1 + SAME payload -> identical receipt, 0 new rows.
        using (var replay = await SendCopyAsync(app.Client, key1, "2026-10", "2026-11"))
        {
            Assert.Equal(HttpStatusCode.OK, replay.StatusCode);
            var replayed = (await replay.Content.ReadFromJsonAsync<CopyFixedExpensesResult>(WebJson))!;
            Assert.Equal(first.CreatedIds, replayed.CreatedIds);
            Assert.Equal(3, replayed.CopiedCount);
        }

        // Reuse SAME key1 with DIFFERENT payload -> 409 idempotency_key_reused.
        using (var reused = await SendCopyAsync(app.Client, key1, "2026-10", "2026-12"))
            await AssertProblemAsync(reused, HttpStatusCode.Conflict, "idempotency_key_reused");

        // Repeat with DIFFERENT key2 for same target 2026-11 -> multiset anti-duplicate guard skips all 3!
        using (var repeatDiffKey = await SendCopyAsync(app.Client, Guid.CreateVersion7(), "2026-10", "2026-11"))
        {
            Assert.Equal(HttpStatusCode.OK, repeatDiffKey.StatusCode);
            var second = (await repeatDiffKey.Content.ReadFromJsonAsync<CopyFixedExpensesResult>(WebJson))!;
            Assert.Equal(0, second.CopiedCount);
            Assert.Equal(3, second.SkippedDuplicateCount);
            Assert.Equal(0L, second.TotalCopiedAmountVnd);
            Assert.Empty(second.CreatedIds);
        }

        // Concurrent copy into 2026-12 using TWO DIFFERENT Idempotency-Keys -> advisory lock guarantees total 3 rows (0 duplicates).
        var c1 = SendCopyAsync(app.Client, Guid.CreateVersion7(), "2026-10", "2026-12");
        var c2 = SendCopyAsync(app.Client, Guid.CreateVersion7(), "2026-10", "2026-12");
        var responses = await Task.WhenAll(c1, c2);
        try
        {
            var r1 = (await responses[0].Content.ReadFromJsonAsync<CopyFixedExpensesResult>(WebJson))!;
            var r2 = (await responses[1].Content.ReadFromJsonAsync<CopyFixedExpensesResult>(WebJson))!;
            Assert.Equal(HttpStatusCode.OK, responses[0].StatusCode);
            Assert.Equal(HttpStatusCode.OK, responses[1].StatusCode);
            Assert.Equal(3, r1.CopiedCount + r2.CopiedCount);
            Assert.Equal(3, r1.SkippedDuplicateCount + r2.SkippedDuplicateCount);
        }
        finally
        {
            foreach (var r in responses) r.Dispose();
        }

        // Verify exact row count in DB for 2026-12.
        using var listDec = await app.Client.GetAsync($"{Root}?from=2026-12-01&to=2027-01-01&category=fixed");
        Assert.Equal(HttpStatusCode.OK, listDec.StatusCode);
        var decPage = (await listDec.Content.ReadFromJsonAsync<ExpensePage>(WebJson))!;
        Assert.Equal(3L, decPage.TotalItems);
        Assert.Equal(24_000_000L, decPage.TotalAmountVnd);
        Assert.All(decPage.Items, item => Assert.Equal(new DateOnly(2026, 12, 1), item.IncurredOn));
    }

    private static async Task<ExpenseView> CreateExpenseAsync(
        P009Harness app,
        string category,
        string? subcategory,
        long amountVnd,
        string incurredOn,
        string? channel,
        string description)
    {
        using var resp = await app.MutateAsync(HttpMethod.Post, Root, new
        {
            category,
            subcategory,
            amountVnd,
            incurredOn,
            channel,
            campaignId = (Guid?)null,
            description
        });
        Assert.Equal(HttpStatusCode.Created, resp.StatusCode);
        return (await resp.Content.ReadFromJsonAsync<ExpenseView>(WebJson))!;
    }

    private static async Task<HttpResponseMessage> SendCopyAsync(
        HttpClient client,
        Guid idempotencyKey,
        string sourceMonth,
        string targetMonth)
    {
        var csrf = await GetCsrfTokenAsync(client);
        using var req = new HttpRequestMessage(HttpMethod.Post, CopyFixedUrl)
        {
            Content = JsonContent.Create(new { sourceMonth, targetMonth })
        };
        req.Headers.Add("X-CSRF-TOKEN", csrf);
        req.Headers.Add("Idempotency-Key", idempotencyKey.ToString("D"));
        return await client.SendAsync(req);
    }

    private static async Task<HttpResponseMessage> SendWithCsrfAsync(
        HttpClient client,
        HttpMethod method,
        string path,
        object body)
    {
        var csrf = await GetCsrfTokenAsync(client);
        using var req = new HttpRequestMessage(method, path) { Content = JsonContent.Create(body) };
        req.Headers.Add("X-CSRF-TOKEN", csrf);
        return await client.SendAsync(req);
    }

    private static async Task<string> GetCsrfTokenAsync(HttpClient client, string? testPermissions = null)
    {
        using var req = new HttpRequestMessage(HttpMethod.Get, "/api/v1/admin/auth/csrf");
        if (testPermissions is not null)
            req.Headers.Add("X-Test-Permissions", testPermissions);
        using var resp = await client.SendAsync(req);
        Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
        using var doc = JsonDocument.Parse(await resp.Content.ReadAsStringAsync());
        return doc.RootElement.GetProperty("token").GetString()!;
    }

    private sealed class MutableClock(DateTimeOffset initial) : IClock
    {
        public DateTimeOffset UtcNow { get; set; } = initial;
    }

    private sealed class HeaderPermissionAuthHandler(
        IOptionsMonitor<AuthenticationSchemeOptions> options,
        ILoggerFactory logger,
        UrlEncoder encoder) : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
    {
        private static readonly Guid SyntheticActorId = Guid.Parse("01960000-0000-7000-8000-000000004001");

        protected override Task<AuthenticateResult> HandleAuthenticateAsync()
        {
            if (!Request.Headers.TryGetValue("X-Test-Permissions", out var headerValues))
                return Task.FromResult(AuthenticateResult.NoResult());

            var claims = new List<Claim>
            {
                new(ClaimTypes.NameIdentifier, SyntheticActorId.ToString("D")),
                new("staff_ready", "true")
            };

            var raw = headerValues.ToString();
            if (!string.IsNullOrWhiteSpace(raw) && !string.Equals(raw, "NONE", StringComparison.Ordinal))
            {
                foreach (var perm in raw.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
                    claims.Add(new Claim("permission", perm));
            }

            var principal = new ClaimsPrincipal(new ClaimsIdentity(claims, AdminSecurity.Scheme));
            return Task.FromResult(AuthenticateResult.Success(new AuthenticationTicket(principal, AdminSecurity.Scheme)));
        }
    }
}
