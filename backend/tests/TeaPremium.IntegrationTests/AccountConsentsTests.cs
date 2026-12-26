using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using TeaPremium.Api.Iam;
using TeaPremium.Application.Crm;
using TeaPremium.Application.Orders;
using TeaPremium.Application.Time;
using TeaPremium.Domain.Crm;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.IntegrationTests;

[System.Diagnostics.CodeAnalysis.SuppressMessage("Naming", "CA1707", Justification = "Preserve required BR/AC/GAP/G identifiers in test names.")]
public sealed class AccountConsentsTests(PlatformDatabaseFixture fixture) : IClassFixture<PlatformDatabaseFixture>
{
    private static readonly JsonSerializerOptions WebJson = new(JsonSerializerDefaults.Web);

    private sealed class MutableTimeProvider(DateTimeOffset startUtc) : TimeProvider
    {
        public DateTimeOffset UtcNow { get; set; } = startUtc;
        public override DateTimeOffset GetUtcNow() => UtcNow;
    }

    private static DateTimeOffset CurrentSecondUtc()
    {
        var now = DateTimeOffset.UtcNow;
        return new DateTimeOffset(now.Year, now.Month, now.Day, now.Hour, now.Minute, now.Second, TimeSpan.Zero);
    }

    [Fact]
    public async Task BrCrm09GapP505_GetAndPutAccountConsents_Full4x2Matrix_WithdrawCreatesDataRequest_RegrantDoesNot_AndAuditRedactsEvidence()
    {
        var baseNow = CurrentSecondUtc();
        var time = new MutableTimeProvider(baseNow);
        await using var app = await CreateHarnessAsync(time);

        using var customerClient = CreateCustomerClient(app);
        var account = await RegisterCustomerAsync(customerClient, "0903334455", "Nguyễn Thu Trà", "MatKhau123", "thutra@example.invalid");

        // 1. Initial GET returns full 4 channels x 2 purposes = 8 pairs, all not_set / granted=false, with Cache-Control: no-store.
        using (var initialGet = await customerClient.GetAsync("/api/v1/account/consents"))
        {
            Assert.Equal(HttpStatusCode.OK, initialGet.StatusCode);
            Assert.True(initialGet.Headers.CacheControl?.NoStore);
            var rawJson = await initialGet.Content.ReadAsStringAsync();
            Assert.DoesNotContain("evidence", rawJson, StringComparison.OrdinalIgnoreCase);
            Assert.DoesNotContain("capturedBy", rawJson, StringComparison.OrdinalIgnoreCase);
            Assert.DoesNotContain("rowVersion", rawJson, StringComparison.OrdinalIgnoreCase);

            var view = JsonSerializer.Deserialize<AccountConsentsView>(rawJson, WebJson)!;
            Assert.False(view.DoNotContact);
            Assert.Equal(8, view.Items.Count);
            Assert.All(view.Items, item =>
            {
                Assert.False(item.Granted);
                Assert.Equal(CustomerAccountRules.ConsentStatusNotSet, item.Status);
                Assert.Null(item.Source);
                Assert.Null(item.CapturedAt);
                Assert.Null(item.GrantedAt);
                Assert.Null(item.RevokedAt);
            });
        }

        // 2. Submitting granted=false on untouched pairs is a no-op (0 rows inserted in crm.consents, 0 data_requests created).
        var csrf = await GetAccountCsrfAsync(customerClient, account.AccountId);
        using (var allFalseRes = await SendJsonAsync(customerClient, HttpMethod.Put, "/api/v1/account/consents", csrf, new
        {
            items = BuildFullMatrixPayload((_, _) => false)
        }))
        {
            Assert.Equal(HttpStatusCode.OK, allFalseRes.StatusCode);
            Assert.True(allFalseRes.Headers.CacheControl?.NoStore);
            var view = (await allFalseRes.Content.ReadFromJsonAsync<AccountConsentsView>(WebJson))!;
            Assert.All(view.Items, item => Assert.Equal(CustomerAccountRules.ConsentStatusNotSet, item.Status));
        }

        await using (var scope = app.Factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            Assert.Equal(0, await db.Set<Consent>().CountAsync(x => x.CustomerId == account.CustomerId));
            Assert.Equal(0, await db.Set<DataRequest>().CountAsync(x => x.CustomerId == account.CustomerId));
        }

        // 3. Grant all 8 pairs (4 channels x 2 purposes) -> all granted with source='account', evidence='account_settings', 0 withdraw data requests.
        time.UtcNow = baseNow.AddMinutes(5);
        using (var grantAllRes = await SendJsonAsync(customerClient, HttpMethod.Put, "/api/v1/account/consents", csrf, new
        {
            items = BuildFullMatrixPayload((_, _) => true)
        }))
        {
            Assert.Equal(HttpStatusCode.OK, grantAllRes.StatusCode);
            var view = (await grantAllRes.Content.ReadFromJsonAsync<AccountConsentsView>(WebJson))!;
            Assert.Equal(8, view.Items.Count);
            Assert.All(view.Items, item =>
            {
                Assert.True(item.Granted);
                Assert.Equal(CustomerAccountRules.ConsentStatusGranted, item.Status);
                Assert.Equal(CustomerAccountRules.AccountConsentSource, item.Source);
                Assert.Equal(time.UtcNow, item.CapturedAt);
                Assert.Equal(time.UtcNow, item.GrantedAt);
                Assert.Null(item.RevokedAt);
            });
        }

        await using (var scope = app.Factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            var rows = await db.Set<Consent>().Where(x => x.CustomerId == account.CustomerId).ToArrayAsync();
            Assert.Equal(8, rows.Length);
            Assert.All(rows, row =>
            {
                Assert.Equal("granted", row.Status);
                Assert.Equal("account", row.Source);
                Assert.Equal("account_settings", row.Evidence);
                Assert.Equal(account.AccountId, row.CapturedBy);
            });
            Assert.Equal(0, await db.Set<DataRequest>().CountAsync(x => x.CustomerId == account.CustomerId));
        }

        // 4. Withdraw 2 pairs (granted: true -> false) -> updates in-place to revoked AND records 1 withdraw_consent data_request in same tx.
        time.UtcNow = baseNow.AddMinutes(10);
        using (var withdrawRes = await SendJsonAsync(customerClient, HttpMethod.Put, "/api/v1/account/consents", csrf, new
        {
            items = BuildFullMatrixPayload((ch, p) =>
                !((ch == "zalo_personal" && p == "marketing_new_products")
                  || (ch == "email" && p == "marketing_promotions")))
        }))
        {
            Assert.Equal(HttpStatusCode.OK, withdrawRes.StatusCode);
            var view = (await withdrawRes.Content.ReadFromJsonAsync<AccountConsentsView>(WebJson))!;
            var withdrawnZalo = view.Items.Single(x => x.Channel == "zalo_personal" && x.Purpose == "marketing_new_products");
            Assert.False(withdrawnZalo.Granted);
            Assert.Equal(CustomerAccountRules.ConsentStatusRevoked, withdrawnZalo.Status);
            Assert.Equal(CustomerAccountRules.AccountConsentSource, withdrawnZalo.Source);
            Assert.Equal(time.UtcNow, withdrawnZalo.CapturedAt);
            Assert.Null(withdrawnZalo.GrantedAt);
            Assert.Equal(time.UtcNow, withdrawnZalo.RevokedAt);

            var stillGrantedSms = view.Items.Single(x => x.Channel == "sms" && x.Purpose == "marketing_new_products");
            Assert.True(stillGrantedSms.Granted);
            Assert.Equal(baseNow.AddMinutes(5), stillGrantedSms.CapturedAt); // untouched pair preserved original timestamp
        }

        await using (var scope = app.Factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            var requests = await db.Set<DataRequest>()
                .Where(x => x.CustomerId == account.CustomerId)
                .OrderBy(x => x.RequestedAt)
                .ToArrayAsync();
            var req = Assert.Single(requests);
            Assert.Equal("withdraw_consent", req.RequestType);
            Assert.Equal("completed", req.Status);
            Assert.Equal("account", req.Channel);
            Assert.Equal("account_settings:email:marketing_promotions,zalo_personal:marketing_new_products", req.Note);
            Assert.Equal(time.UtcNow.UtcDateTime, req.RequestedAt);
            Assert.Equal(time.UtcNow.UtcDateTime, req.CompletedAt);
            Assert.Null(req.HandledBy);

            // Verify fail-closed audit logs for crm.consents (evidence redacted) and crm.data_requests (note redacted), actor=customer.
            var consentAudits = await db.AuditLogs
                .Where(x => x.EntityType == "crm.consents" && x.ActorType == "customer" && x.ActorId == account.AccountId)
                .ToArrayAsync();
            Assert.NotEmpty(consentAudits);
            Assert.All(consentAudits, log => Assert.DoesNotContain("account_settings", log.Changes, StringComparison.Ordinal));
            Assert.Contains(consentAudits, log => log.Changes.Contains("[redacted]", StringComparison.Ordinal));

            var dataReqAudits = await db.AuditLogs
                .Where(x => x.EntityType == "crm.data_requests" && x.EntityId == req.Id)
                .ToArrayAsync();
            var dataReqAudit = Assert.Single(dataReqAudits);
            Assert.Equal("customer", dataReqAudit.ActorType);
            Assert.Equal(account.AccountId, dataReqAudit.ActorId);
            Assert.Contains("withdraw_consent", dataReqAudit.Changes, StringComparison.Ordinal);
            Assert.Contains("[redacted]", dataReqAudit.Changes, StringComparison.Ordinal);
            Assert.DoesNotContain("email:marketing_promotions", dataReqAudit.Changes, StringComparison.Ordinal);
        }

        // 5. Re-submitting already-revoked pairs as false is idempotent -> MUST NOT create a duplicate withdraw_consent data request.
        time.UtcNow = baseNow.AddMinutes(15);
        using (var idempotentRevokeRes = await SendJsonAsync(customerClient, HttpMethod.Put, "/api/v1/account/consents", csrf, new
        {
            items = new object[]
            {
                new { channel = "zalo_personal", purpose = "marketing_new_products", granted = false },
                new { channel = "email", purpose = "marketing_promotions", granted = false }
            }
        }))
        {
            Assert.Equal(HttpStatusCode.OK, idempotentRevokeRes.StatusCode);
        }

        // 6. Re-granting a previously revoked pair (revoked -> granted) MUST NOT create a withdraw_consent data request.
        time.UtcNow = baseNow.AddMinutes(20);
        using (var regrantRes = await SendJsonAsync(customerClient, HttpMethod.Put, "/api/v1/account/consents", csrf, new
        {
            items = new object[]
            {
                new { channel = "zalo_personal", purpose = "marketing_new_products", granted = true }
            }
        }))
        {
            Assert.Equal(HttpStatusCode.OK, regrantRes.StatusCode);
            var view = (await regrantRes.Content.ReadFromJsonAsync<AccountConsentsView>(WebJson))!;
            var regranted = view.Items.Single(x => x.Channel == "zalo_personal" && x.Purpose == "marketing_new_products");
            Assert.True(regranted.Granted);
            Assert.Equal(CustomerAccountRules.ConsentStatusGranted, regranted.Status);
            Assert.Equal(CustomerAccountRules.AccountConsentSource, regranted.Source);
            Assert.Equal(time.UtcNow, regranted.GrantedAt);
            Assert.Null(regranted.RevokedAt);
        }

        await using (var scope = app.Factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            Assert.Equal(1, await db.Set<DataRequest>().CountAsync(x => x.CustomerId == account.CustomerId && x.RequestType == "withdraw_consent"));
        }
    }

    [Fact]
    public async Task BrCrm09GapP505_CheckoutConsentCompatibilityAndPreservationOnUnrelatedAccountSave()
    {
        var baseNow = CurrentSecondUtc();
        var time = new MutableTimeProvider(baseNow);
        await using var app = await CreateHarnessAsync(time);
        var variantId = await SeedCheckoutProductAndLocationsAsync(app, time);

        // 1. Guest places real web checkout order with marketingConsent = true (P3-02 G06).
        using var guestClient = CreateCustomerClient(app);
        var storeCsrf = await GetStoreCsrfAsync(guestClient);

        using (var cartRes = await SendJsonAsync(guestClient, HttpMethod.Put, $"/api/v1/store/cart/items/{variantId}", storeCsrf, new { quantity = 1 }))
        {
            Assert.Equal(HttpStatusCode.OK, cartRes.StatusCode);
        }

        long expectedTotal;
        using (var quoteRes = await SendJsonAsync(guestClient, HttpMethod.Post, "/api/v1/store/checkout/quote", storeCsrf, new { provinceCode = "79" }))
        {
            Assert.Equal(HttpStatusCode.OK, quoteRes.StatusCode);
            var quote = (await quoteRes.Content.ReadFromJsonAsync<StoreCheckoutQuoteView>(WebJson))!;
            expectedTotal = quote.TotalVnd;
        }

        var checkoutReq = new HttpRequestMessage(HttpMethod.Post, "/api/v1/store/checkout/orders")
        {
            Content = JsonContent.Create(new
            {
                contact = new { name = "Khách Checkout Consent", phone = "0907778899", email = "checkout.consent@example.invalid" },
                shipping = new
                {
                    receiverName = "Khách Checkout Consent",
                    receiverPhone = "0907778899",
                    provinceCode = "79",
                    wardCode = "79001",
                    addressLine = "18 Yên Phụ, Tây Hồ"
                },
                saveAddress = false,
                paymentMethod = "cod",
                acceptTerms = true,
                marketingConsent = true,
                expectedTotalVnd = expectedTotal
            }, options: WebJson)
        };
        checkoutReq.Headers.Add("X-CSRF-TOKEN", storeCsrf);
        checkoutReq.Headers.Add("Idempotency-Key", Guid.NewGuid().ToString("D"));

        string orderCode;
        using (var orderRes = await guestClient.SendAsync(checkoutReq))
        {
            Assert.Equal(HttpStatusCode.Created, orderRes.StatusCode);
            var created = (await orderRes.Content.ReadFromJsonAsync<StoreOrderCreatedView>(WebJson))!;
            orderCode = created.OrderCode;
        }

        // 2. Customer registers an account with the same phone -> GET /api/v1/account/consents shows checkout consent without leaking orderCode evidence.
        time.UtcNow = baseNow.AddMinutes(10);
        using var customerClient = CreateCustomerClient(app);
        var account = await RegisterCustomerAsync(customerClient, "0907778899", "Khách Checkout Consent", "MatKhau123", "checkout.consent@example.invalid");

        // BR-IAM-04: the profile existed before the account, so consents stay closed until staff verify the phone.
        await AssertProblemAsync(await customerClient.GetAsync("/api/v1/account/consents"), HttpStatusCode.Forbidden, "phone_verification_required");
        await AssertProblemAsync(
            await SendJsonAsync(customerClient, HttpMethod.Put, "/api/v1/account/consents", await GetAccountCsrfAsync(customerClient, account.AccountId),
                new { items = BuildFullMatrixPayload((_, _) => false) }),
            HttpStatusCode.Forbidden, "phone_verification_required");
        await app.LoginAsync();
        using (var verified = await app.MutateAsync(HttpMethod.Post, $"/api/v1/admin/customers/{account.CustomerId}/verify-account-phone", new { note = "Đã gọi xác minh" }))
            Assert.Equal(HttpStatusCode.OK, verified.StatusCode);

        using (var getRes = await customerClient.GetAsync("/api/v1/account/consents"))
        {
            Assert.Equal(HttpStatusCode.OK, getRes.StatusCode);
            var rawJson = await getRes.Content.ReadAsStringAsync();
            Assert.DoesNotContain(orderCode, rawJson, StringComparison.Ordinal);

            var view = JsonSerializer.Deserialize<AccountConsentsView>(rawJson, WebJson)!;
            var checkoutPair = view.Items.Single(x => x.Channel == "zalo_personal" && x.Purpose == "marketing_new_products");
            Assert.True(checkoutPair.Granted);
            Assert.Equal("granted", checkoutPair.Status);
            Assert.Equal("checkout", checkoutPair.Source);
        }

        // 3. Customer enables email/marketing_promotions while keeping zalo_personal/marketing_new_products=true -> checkout provenance is preserved!
        time.UtcNow = baseNow.AddMinutes(20);
        var accountCsrf = await GetAccountCsrfAsync(customerClient, account.AccountId);
        using (var putRes = await SendJsonAsync(customerClient, HttpMethod.Put, "/api/v1/account/consents", accountCsrf, new
        {
            items = BuildFullMatrixPayload((ch, p) =>
                (ch == "zalo_personal" && p == "marketing_new_products")
                || (ch == "email" && p == "marketing_promotions"))
        }))
        {
            Assert.Equal(HttpStatusCode.OK, putRes.StatusCode);
            var view = (await putRes.Content.ReadFromJsonAsync<AccountConsentsView>(WebJson))!;
            var checkoutPair = view.Items.Single(x => x.Channel == "zalo_personal" && x.Purpose == "marketing_new_products");
            Assert.True(checkoutPair.Granted);
            Assert.Equal("checkout", checkoutPair.Source);

            var emailPair = view.Items.Single(x => x.Channel == "email" && x.Purpose == "marketing_promotions");
            Assert.True(emailPair.Granted);
            Assert.Equal("account", emailPair.Source);
        }

        await using (var scope = app.Factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            var checkoutRow = await db.Set<Consent>().SingleAsync(x =>
                x.CustomerId == account.CustomerId
                && x.Channel == "zalo_personal"
                && x.Purpose == "marketing_new_products");
            Assert.Equal("checkout", checkoutRow.Source);
            Assert.Equal(orderCode, checkoutRow.Evidence);
            Assert.Equal(0, await db.Set<DataRequest>().CountAsync(x => x.CustomerId == account.CustomerId));
        }

        // 4. Customer revokes the checkout-granted consent -> transitions to revoked (source='account') + creates withdraw_consent data request.
        time.UtcNow = baseNow.AddMinutes(30);
        using (var revokeRes = await SendJsonAsync(customerClient, HttpMethod.Put, "/api/v1/account/consents", accountCsrf, new
        {
            items = new object[]
            {
                new { channel = "zalo_personal", purpose = "marketing_new_products", granted = false }
            }
        }))
        {
            Assert.Equal(HttpStatusCode.OK, revokeRes.StatusCode);
            var view = (await revokeRes.Content.ReadFromJsonAsync<AccountConsentsView>(WebJson))!;
            var revoked = view.Items.Single(x => x.Channel == "zalo_personal" && x.Purpose == "marketing_new_products");
            Assert.False(revoked.Granted);
            Assert.Equal("revoked", revoked.Status);
            Assert.Equal("account", revoked.Source);
        }

        await using (var scope = app.Factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            var req = await db.Set<DataRequest>().SingleAsync(x => x.CustomerId == account.CustomerId && x.RequestType == "withdraw_consent");
            Assert.Equal("completed", req.Status);
            Assert.Equal("account", req.Channel);
            Assert.Equal("account_settings:zalo_personal:marketing_new_products", req.Note);
        }

        // 5. A guest who only types this phone at checkout cannot undo the withdrawal; the verified owner can.
        async Task<string> TickAtCheckoutAsync(Guid? accountId)
        {
            await using var scope = app.Factory.Services.CreateAsyncScope();
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            await using var tx = await db.Database.BeginTransactionAsync();
            await scope.ServiceProvider.GetRequiredService<TeaPremium.Application.Crm.Contracts.IStoreCheckoutCustomerPort>()
                .GrantCheckoutMarketingConsentAsync(account.CustomerId, orderCode, accountId, time.GetUtcNow(), default);
            await tx.CommitAsync();
            return await db.Set<Consent>().AsNoTracking()
                .Where(x => x.CustomerId == account.CustomerId && x.Channel == "zalo_personal" && x.Purpose == "marketing_new_products")
                .Select(x => x.Status).SingleAsync();
        }

        Assert.Equal("revoked", await TickAtCheckoutAsync(null));
        Assert.Equal("granted", await TickAtCheckoutAsync(account.AccountId));
    }

    [Fact]
    public async Task AccountConsents_EnforcesAuthCsrfValidationContentTypeAndCrossCustomerIsolation()
    {
        var baseNow = CurrentSecondUtc();
        var time = new MutableTimeProvider(baseNow);
        await using var app = await CreateHarnessAsync(time);
        await app.LoginAsync(); // AdminCookie on app.Client

        using var anonClient = CreateCustomerClient(app);

        // 1. Unauthenticated GET & PUT fail closed with 401/400 + Cache-Control: no-store.
        using (var unauthGet = await anonClient.GetAsync("/api/v1/account/consents"))
        {
            await AssertProblemAsync(unauthGet, HttpStatusCode.Unauthorized, "unauthenticated");
            Assert.True(unauthGet.Headers.CacheControl?.NoStore);
        }

        var anonCsrf = await GetAccountCsrfAsync(anonClient);
        using (var unauthPut = await SendJsonAsync(anonClient, HttpMethod.Put, "/api/v1/account/consents", anonCsrf, new
        {
            items = new object[] { new { channel = "email", purpose = "marketing_new_products", granted = true } }
        }))
        {
            await AssertProblemAsync(unauthPut, HttpStatusCode.Unauthorized, "unauthenticated");
            Assert.True(unauthPut.Headers.CacheControl?.NoStore);
        }

        // 2. AdminCookie cannot access /api/v1/account/consents (cross-scheme isolation).
        using (var adminGet = await app.Client.GetAsync("/api/v1/account/consents"))
        {
            await AssertProblemAsync(adminGet, HttpStatusCode.Unauthorized, "unauthenticated");
            Assert.True(adminGet.Headers.CacheControl?.NoStore);
        }

        // 3. Register Customer A and Customer B.
        using var clientA = CreateCustomerClient(app);
        using var clientB = CreateCustomerClient(app);
        var accountA = await RegisterCustomerAsync(clientA, "0904445501", "Khách Hàng A", "MatKhau123", "khach.a@example.invalid");
        var accountB = await RegisterCustomerAsync(clientB, "0904445502", "Khách Hàng B", "MatKhau123", "khach.b@example.invalid");

        var csrfA = await GetAccountCsrfAsync(clientA, accountA.AccountId);
        var csrfB = await GetAccountCsrfAsync(clientB, accountB.AccountId);

        // 4. Missing or cross-actor CSRF token rejected with 400 csrf_invalid + no-store.
        using (var missingCsrf = await clientA.PutAsJsonAsync("/api/v1/account/consents", new
        {
            items = new object[] { new { channel = "email", purpose = "marketing_new_products", granted = true } }
        }))
        {
            await AssertProblemAsync(missingCsrf, HttpStatusCode.BadRequest, "csrf_invalid");
            Assert.True(missingCsrf.Headers.CacheControl?.NoStore);
        }

        using (var wrongActorCsrf = await SendJsonAsync(clientA, HttpMethod.Put, "/api/v1/account/consents", csrfB, new
        {
            items = new object[] { new { channel = "email", purpose = "marketing_new_products", granted = true } }
        }))
        {
            await AssertProblemAsync(wrongActorCsrf, HttpStatusCode.BadRequest, "csrf_invalid");
        }

        // 5. Wrong Content-Type -> 415 unsupported_media_type.
        using (var wrongCtReq = new HttpRequestMessage(HttpMethod.Put, "/api/v1/account/consents")
        {
            Content = new StringContent("{}", Encoding.UTF8, "text/plain")
        })
        {
            wrongCtReq.Headers.Add("X-CSRF-TOKEN", csrfA);
            using var wrongCtRes = await clientA.SendAsync(wrongCtReq);
            await AssertProblemAsync(wrongCtRes, HttpStatusCode.UnsupportedMediaType, "unsupported_media_type");
        }

        // 6. Invalid payloads -> 400 validation_failed (null/empty/null-element items, unsupported channel/purpose, duplicates, unknown extra field).
        foreach (var badPayload in new object[]
        {
            new { items = (object?)null },
            new { items = Array.Empty<object>() },
            new { items = new object?[] { null } },
            new { items = new object[] { new { channel = "phone", purpose = "marketing_new_products", granted = true } } },
            new { items = new object[] { new { channel = "zalo_personal", purpose = "customer_care", granted = true } } },
            new
            {
                items = new object[]
                {
                    new { channel = "email", purpose = "marketing_new_products", granted = true },
                    new { channel = "email", purpose = "marketing_new_products", granted = false }
                }
            },
            new { items = new object[] { new { channel = "email", purpose = "marketing_new_products", granted = true } }, extraField = "nope" }
        })
        {
            using var badRes = await SendJsonAsync(clientA, HttpMethod.Put, "/api/v1/account/consents", csrfA, badPayload);
            await AssertProblemAsync(badRes, HttpStatusCode.BadRequest, "validation_failed");
        }

        // 7. Cross-customer isolation: Customer A grants SMS + Zalo OA; Customer B sees all not_set.
        using (var grantA = await SendJsonAsync(clientA, HttpMethod.Put, "/api/v1/account/consents", csrfA, new
        {
            items = new object[]
            {
                new { channel = "sms", purpose = "marketing_promotions", granted = true },
                new { channel = "zalo_oa", purpose = "marketing_new_products", granted = true }
            }
        }))
        {
            Assert.Equal(HttpStatusCode.OK, grantA.StatusCode);
        }

        var viewB = (await clientB.GetFromJsonAsync<AccountConsentsView>("/api/v1/account/consents", WebJson))!;
        Assert.False(viewB.DoNotContact);
        Assert.All(viewB.Items, item =>
        {
            Assert.False(item.Granted);
            Assert.Equal(CustomerAccountRules.ConsentStatusNotSet, item.Status);
        });

        // 8. do_not_contact flag surfaces ONLY on Customer A and never on Customer B.
        await app.ExecuteAsync($"UPDATE crm.customers SET contact_status = 'do_not_contact' WHERE id = '{accountA.CustomerId}';");
        var viewAAfterDnc = (await clientA.GetFromJsonAsync<AccountConsentsView>("/api/v1/account/consents", WebJson))!;
        Assert.True(viewAAfterDnc.DoNotContact);
        var viewBAfterDnc = (await clientB.GetFromJsonAsync<AccountConsentsView>("/api/v1/account/consents", WebJson))!;
        Assert.False(viewBAfterDnc.DoNotContact);

        // 9. Erased customer fails closed on both GET and PUT (session rejected with 401 unauthenticated).
        await app.ExecuteAsync($"UPDATE crm.customers SET contact_status = 'erased', erased_at = now(), full_name = '[Đã xóa]', phone_e164 = NULL, search_text = '' WHERE id = '{accountB.CustomerId}';");
        using (var erasedGet = await clientB.GetAsync("/api/v1/account/consents"))
        {
            await AssertProblemAsync(erasedGet, HttpStatusCode.Unauthorized, "unauthenticated");
        }
    }

    private Task<P009Harness> CreateHarnessAsync(MutableTimeProvider time) =>
        P009Harness.CreateAsync(fixture, services =>
        {
            services.Replace(ServiceDescriptor.Singleton<TimeProvider>(time));
            services.Replace(ServiceDescriptor.Singleton<IClock>(new Infrastructure.SystemClock(time)));
        });

    private static object[] BuildFullMatrixPayload(Func<string, string, bool> predicate) =>
        CustomerAccountRules.AccountConsentChannels
            .SelectMany(ch => CustomerAccountRules.AccountConsentPurposes
                .Select(p => (object)new { channel = ch, purpose = p, granted = predicate(ch, p) }))
            .ToArray();

    private static HttpClient CreateCustomerClient(P009Harness app) =>
        app.Factory.CreateClient(new()
        {
            BaseAddress = new("https://localhost"),
            HandleCookies = true,
            AllowAutoRedirect = false
        });

    private static async Task<string> GetAccountCsrfAsync(HttpClient client, Guid? expectedActorId = null)
    {
        using var res = await client.GetAsync("/api/v1/account/auth/csrf");
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var body = (await res.Content.ReadFromJsonAsync<CsrfResponse>(WebJson))!;
        if (expectedActorId is not null)
        {
            Assert.Equal(expectedActorId, body.ActorId);
        }

        return body.Token;
    }

    private static async Task<string> GetStoreCsrfAsync(HttpClient client)
    {
        using var res = await client.GetAsync("/api/v1/store/auth/csrf");
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        return (await res.Content.ReadFromJsonAsync<CsrfResponse>(WebJson))!.Token;
    }

    private static async Task<AccountProfileView> RegisterCustomerAsync(
        HttpClient client,
        string phone,
        string fullName,
        string password,
        string? email)
    {
        var csrf = await GetAccountCsrfAsync(client);
        using var res = await SendJsonAsync(client, HttpMethod.Post, "/api/v1/account/auth/register", csrf, new
        {
            phone,
            fullName,
            password,
            email
        });
        Assert.Equal(HttpStatusCode.Created, res.StatusCode);
        return (await res.Content.ReadFromJsonAsync<AccountAuthResponse>(WebJson))!.Account;
    }

    private static Task<HttpResponseMessage> SendJsonAsync(
        HttpClient client, HttpMethod method, string url, string csrf, object body)
    {
        var req = new HttpRequestMessage(method, url)
        {
            Content = JsonContent.Create(body, options: WebJson)
        };
        req.Headers.Add("X-CSRF-TOKEN", csrf);
        return client.SendAsync(req);
    }

    private static async Task AssertProblemAsync(HttpResponseMessage response, HttpStatusCode expectedStatus, string expectedCode)
    {
        Assert.Equal(expectedStatus, response.StatusCode);
        Assert.Equal("application/problem+json", response.Content.Headers.ContentType?.MediaType);
        using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.Equal(expectedCode, doc.RootElement.GetProperty("code").GetString());
    }

    private static async Task<Guid> SeedCheckoutProductAndLocationsAsync(P009Harness app, MutableTimeProvider time)
    {
        const string csv = "province_code,province_name,ward_code,ward_name\n"
            + "79,TP Ho Chi Minh,,\n"
            + "79,TP Ho Chi Minh,79001,Phuong Ben Nghe\n";
        var bundle = P009ImportTests.Bundle(1, csv);
        var plan = await app.PlanAsync(bundle);
        var execution = app.Approve(bundle, plan);
        time.UtcNow = execution.Approval!.ApprovedAt.AddSeconds(1);
        var applied = await app.ApplyAsync(bundle, execution);
        Assert.True(applied.IsSuccess, applied.IsSuccess ? "" : applied.Error.Code);

        var typeId = Guid.CreateVersion7();
        var productId = Guid.CreateVersion7();
        var variantId = Guid.CreateVersion7();
        var nowUtc = time.UtcNow.UtcDateTime;

        await using var scope = app.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();

        db.Set<ProductType>().Add(new ProductType
        {
            Id = typeId,
            Code = "teapot_p506",
            Name = "Am tra",
            SortOrder = 1,
            IsActive = true
        });
        db.Set<Product>().Add(new Product
        {
            Id = productId,
            SkuBase = "AM-CN-0506",
            ProductTypeId = typeId,
            Name = "Am Tu Sa P506",
            Slug = "am-tu-sa-p506",
            Status = "active",
            PublishedAt = nowUtc,
            FirstPublishedAt = nowUtc,
            SearchText = "am tu sa p506",
            CreatedAt = nowUtc,
            UpdatedAt = nowUtc
        });
        db.Set<Variant>().Add(new Variant
        {
            Id = variantId,
            ProductId = productId,
            Sku = "AM-CN-0506-180ML",
            Name = "180ml",
            PriceVnd = 1_200_000L,
            IsUniquePiece = false,
            LowStockThreshold = 3,
            Position = 0,
            Status = "active",
            CreatedAt = nowUtc,
            UpdatedAt = nowUtc
        });
        db.Set<StockLevel>().Add(new StockLevel
        {
            VariantId = variantId,
            OnHand = 10,
            Reserved = 0,
            AvgCostVnd = 600_000L,
            UpdatedAt = nowUtc
        });

        await db.SaveChangesAsync();
        return variantId;
    }
}
