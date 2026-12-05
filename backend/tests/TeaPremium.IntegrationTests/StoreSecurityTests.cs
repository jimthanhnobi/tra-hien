using System.Net;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using TeaPremium.Api.Iam;
using TeaPremium.Api.Middleware;
using TeaPremium.Api.Store;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.IntegrationTests;

public sealed class StoreSecurityTests(PlatformDatabaseFixture fixture) : IClassFixture<PlatformDatabaseFixture>
{
    [Fact]
    public async Task StoreCsrfEndpointSetsHardenedHostOnlyCookieAndRejectsMissingInvalidOrCrossCsrf()
    {
        await using var app = await P009Harness.CreateAsync(fixture);
        await app.LoginAsync();

        // 1. Fresh browser client gets Store CSRF token anonymously with Cache-Control: no-store.
        using var storeClient = app.Factory.CreateClient(new() { BaseAddress = new("https://localhost"), HandleCookies = true });
        using var csrfResponse = await storeClient.GetAsync("/api/v1/store/auth/csrf");
        Assert.Equal(HttpStatusCode.OK, csrfResponse.StatusCode);
        Assert.True(csrfResponse.Headers.CacheControl?.NoStore);

        var setCookie = Assert.Single(
            csrfResponse.Headers.GetValues("Set-Cookie"),
            c => c.StartsWith(StoreSecurity.CsrfCookieName + "=", StringComparison.Ordinal));
        Assert.Contains("httponly", setCookie, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("secure", setCookie, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("samesite=strict", setCookie, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("path=/", setCookie, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("domain=", setCookie, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("expires=", setCookie, StringComparison.OrdinalIgnoreCase);

        var csrf = await csrfResponse.Content.ReadFromJsonAsync<CsrfResponse>();
        Assert.NotNull(csrf);
        Assert.False(string.IsNullOrWhiteSpace(csrf.Token));
        Assert.Null(csrf.ActorId);

        // 2. Unsafe methods without CSRF header -> 400 csrf_invalid + no-store.
        using var missingHeader = await storeClient.DeleteAsync("/api/v1/store/cart");
        await AssertProblemAsync(missingHeader, HttpStatusCode.BadRequest, "csrf_invalid");
        Assert.True(missingHeader.Headers.CacheControl?.NoStore);

        // 3. Duplicate X-CSRF-TOKEN headers -> 400 csrf_invalid.
        using var duplicateReq = new HttpRequestMessage(HttpMethod.Delete, "/api/v1/store/cart");
        duplicateReq.Headers.Add("X-CSRF-TOKEN", [csrf.Token, csrf.Token]);
        using var duplicateRes = await storeClient.SendAsync(duplicateReq);
        await AssertProblemAsync(duplicateRes, HttpStatusCode.BadRequest, "csrf_invalid");

        // 4. Replaying the cookie value directly as header -> 400 csrf_invalid.
        var cookieValue = setCookie[(StoreSecurity.CsrfCookieName.Length + 1)..].Split(';')[0];
        using var cookieAsHeaderReq = new HttpRequestMessage(HttpMethod.Delete, "/api/v1/store/cart");
        cookieAsHeaderReq.Headers.Add("X-CSRF-TOKEN", cookieValue);
        using var cookieAsHeaderRes = await storeClient.SendAsync(cookieAsHeaderReq);
        await AssertProblemAsync(cookieAsHeaderRes, HttpStatusCode.BadRequest, "csrf_invalid");

        // 5. Cross-isolation: Admin CSRF token & cookie cannot authorize Store unsafe requests.
        using var adminCsrfRes = await app.Client.GetAsync("/api/v1/admin/auth/csrf");
        adminCsrfRes.EnsureSuccessStatusCode();
        var adminCsrf = (await adminCsrfRes.Content.ReadFromJsonAsync<CsrfResponse>())!;
        Assert.Equal(app.OwnerId, adminCsrf.ActorId);

        using var adminTokenOnStore = new HttpRequestMessage(HttpMethod.Delete, "/api/v1/store/cart");
        adminTokenOnStore.Headers.Add("X-CSRF-TOKEN", adminCsrf.Token);
        using var adminOnStoreRes = await app.Client.SendAsync(adminTokenOnStore);
        await AssertProblemAsync(adminOnStoreRes, HttpStatusCode.BadRequest, "csrf_invalid");

        // 6. Cross-isolation: Store CSRF token & cookie cannot authorize Admin unsafe requests.
        using var storeTokenOnAdmin = new HttpRequestMessage(HttpMethod.Post, "/api/v1/admin/auth/logout");
        storeTokenOnAdmin.Headers.Add("X-CSRF-TOKEN", csrf.Token);
        using var storeOnAdminRes = await storeClient.SendAsync(storeTokenOnAdmin);
        Assert.Equal(HttpStatusCode.Unauthorized, storeOnAdminRes.StatusCode);

        // Even with a logged-in admin cookie jar that ALSO obtained a Store CSRF cookie, Store token fails Admin CSRF.
        using var adminGetsStoreCsrf = await app.Client.GetAsync("/api/v1/store/auth/csrf");
        adminGetsStoreCsrf.EnsureSuccessStatusCode();
        var adminStoreCsrf = (await adminGetsStoreCsrf.Content.ReadFromJsonAsync<CsrfResponse>())!;
        // AdminCookie MUST NEVER leak into Store CSRF actorId!
        Assert.Null(adminStoreCsrf.ActorId);

        using var adminUsesStoreToken = new HttpRequestMessage(HttpMethod.Post, "/api/v1/admin/auth/logout");
        adminUsesStoreToken.Headers.Add("X-CSRF-TOKEN", adminStoreCsrf.Token);
        using var adminUsesStoreTokenRes = await app.Client.SendAsync(adminUsesStoreToken);
        await AssertProblemAsync(adminUsesStoreTokenRes, HttpStatusCode.BadRequest, "csrf_invalid");

        // 7. Valid Store CSRF token succeeds on Store unsafe endpoint (and Admin session remains untouched).
        using var validStoreDelete = new HttpRequestMessage(HttpMethod.Delete, "/api/v1/store/cart");
        validStoreDelete.Headers.Add("X-CSRF-TOKEN", csrf.Token);
        using var validRes = await storeClient.SendAsync(validStoreDelete);
        Assert.Equal(HttpStatusCode.NoContent, validRes.StatusCode);
        Assert.True(validRes.Headers.CacheControl?.NoStore);
        Assert.Equal(HttpStatusCode.OK, (await app.Client.GetAsync("/api/v1/admin/auth/me")).StatusCode);
    }

    [Fact]
    public async Task PolicySchemeAndStoreCsrfBindToCustomerCookieAndNeverAcceptAdminCookieOnStoreOrAccount()
    {
        var customerAccountId = Guid.CreateVersion7();
        var securityStamp = Guid.NewGuid().ToString("N");

        await using var app = await P009Harness.CreateAsync(fixture, services =>
        {
            services.AddSingleton<IStartupFilter>(new CustomerProbeStartupFilter(customerAccountId, securityStamp));
        });

        await using (var scope = app.Factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            var customerId = Guid.CreateVersion7();
            var nowUtc = DateTime.UtcNow;
            db.Set<Customer>().Add(new Customer
            {
                Id = customerId,
                Code = "KH900099",
                FullName = "Khach Security Probe",
                PhoneE164 = "+84909999888",
                CustomerGroup = "retail",
                Origin = "web",
                AcquisitionSource = "direct",
                ContactStatus = "active",
                SearchText = "khach security probe kh900099",
                CreatedAt = nowUtc,
                UpdatedAt = nowUtc
            });
            db.Set<CustomerAccount>().Add(new CustomerAccount
            {
                Id = customerAccountId,
                CustomerId = customerId,
                LoginPhone = "+84909999888",
                Status = "active",
                SecurityStamp = securityStamp,
                CreatedAt = nowUtc
            });
            await db.SaveChangesAsync();
        }

        await app.LoginAsync();

        // Admin client sends __Host-tp_admin cookie to /api/v1/store/auth/csrf: must stay anonymous (actorId == null).
        using var adminOnlyStoreCsrfRes = await app.Client.GetAsync("/api/v1/store/auth/csrf");
        adminOnlyStoreCsrfRes.EnsureSuccessStatusCode();
        var anonCsrf = (await adminOnlyStoreCsrfRes.Content.ReadFromJsonAsync<CsrfResponse>())!;
        Assert.Null(anonCsrf.ActorId);

        // Verify probe on /api/v1/store/__probe sees no authenticated identity and system audit actor even when AdminCookie is sent!
        using var adminOnStoreProbe = await app.Client.GetAsync("/api/v1/store/__probe");
        adminOnStoreProbe.EnsureSuccessStatusCode();
        using (var probeDoc = JsonDocument.Parse(await adminOnStoreProbe.Content.ReadAsStringAsync()))
        {
            Assert.False(probeDoc.RootElement.GetProperty("isAuthenticated").GetBoolean());
            Assert.Equal("system", probeDoc.RootElement.GetProperty("auditActorType").GetString());
            Assert.Equal(JsonValueKind.Null, probeDoc.RootElement.GetProperty("auditActorId").ValueKind);
        }

        // Now sign into CustomerCookie in the SAME browser cookie jar (which still carries __Host-tp_admin!).
        using var issueCustomer = await app.Client.GetAsync("/__test-issue-customer");
        issueCustomer.EnsureSuccessStatusCode();

        // Store probe must authenticate ONLY as CustomerCookie (customer), never AdminCookie (staff).
        using var bothCookiesProbe = await app.Client.GetAsync("/api/v1/store/__probe");
        bothCookiesProbe.EnsureSuccessStatusCode();
        using (var probeDoc = JsonDocument.Parse(await bothCookiesProbe.Content.ReadAsStringAsync()))
        {
            Assert.True(probeDoc.RootElement.GetProperty("isAuthenticated").GetBoolean());
            Assert.Equal(StoreSecurity.CustomerScheme, probeDoc.RootElement.GetProperty("authType").GetString());
            Assert.Equal("customer", probeDoc.RootElement.GetProperty("auditActorType").GetString());
            Assert.Equal(customerAccountId.ToString(), probeDoc.RootElement.GetProperty("auditActorId").GetString());
        }

        // Anonymous CSRF token issued BEFORE customer sign-in is rejected AFTER sign-in (principal binding!).
        using var staleAnonDelete = new HttpRequestMessage(HttpMethod.Delete, "/api/v1/store/cart");
        staleAnonDelete.Headers.Add("X-CSRF-TOKEN", anonCsrf.Token);
        using var staleAnonRes = await app.Client.SendAsync(staleAnonDelete);
        await AssertProblemAsync(staleAnonRes, HttpStatusCode.BadRequest, "csrf_invalid");

        // Fresh Store CSRF token binds to customerAccountId and passes validation!
        using var authedCsrfRes = await app.Client.GetAsync("/api/v1/store/auth/csrf");
        authedCsrfRes.EnsureSuccessStatusCode();
        var authedCsrf = (await authedCsrfRes.Content.ReadFromJsonAsync<CsrfResponse>())!;
        Assert.Equal(customerAccountId, authedCsrf.ActorId);

        using var authedDelete = new HttpRequestMessage(HttpMethod.Delete, "/api/v1/store/cart");
        authedDelete.Headers.Add("X-CSRF-TOKEN", authedCsrf.Token);
        using var authedDeleteRes = await app.Client.SendAsync(authedDelete);
        Assert.Equal(HttpStatusCode.NoContent, authedDeleteRes.StatusCode);

        // Meanwhile, /api/v1/admin/auth/me in the same jar still uses ONLY AdminCookie!
        using var adminMe = await app.Client.GetAsync("/api/v1/admin/auth/me");
        adminMe.EnsureSuccessStatusCode();
        var mePayload = (await adminMe.Content.ReadFromJsonAsync<AuthResponse>())!;
        Assert.Equal(app.OwnerId, mePayload.User.Id);
    }

    [Fact]
    public void HttpAuditContextIsolatesSchemesByApiPathPrefix()
    {
        var staffId = Guid.CreateVersion7();
        var customerId = Guid.CreateVersion7();

        var staffPrincipal = new ClaimsPrincipal(new ClaimsIdentity(
            [new Claim(ClaimTypes.NameIdentifier, staffId.ToString())], AdminSecurity.Scheme));
        var customerPrincipal = new ClaimsPrincipal(new ClaimsIdentity(
            [new Claim(ClaimTypes.NameIdentifier, customerId.ToString())], StoreSecurity.CustomerScheme));

        // AdminCookie on /api/v1/store/* or /api/v1/account/* MUST resolve to ("system", null).
        AssertAudit("/api/v1/store/cart", staffPrincipal, "system", null);
        AssertAudit("/api/v1/account/profile", staffPrincipal, "system", null);
        // CustomerCookie on /api/v1/admin/* MUST resolve to ("system", null).
        AssertAudit("/api/v1/admin/orders", customerPrincipal, "system", null);
        // Matching schemes resolve cleanly.
        AssertAudit("/api/v1/admin/orders", staffPrincipal, "staff", staffId);
        AssertAudit("/api/v1/store/cart", customerPrincipal, "customer", customerId);
        AssertAudit("/api/v1/account/profile", customerPrincipal, "customer", customerId);
    }

    private static void AssertAudit(string path, ClaimsPrincipal principal, string expectedType, Guid? expectedId)
    {
        var http = new DefaultHttpContext();
        http.Request.Path = path;
        http.User = principal;
        var audit = new HttpAuditContext(new HttpContextAccessor { HttpContext = http });
        Assert.Equal(expectedType, audit.ActorType);
        Assert.Equal(expectedId, audit.ActorId);
    }

    private static async Task AssertProblemAsync(HttpResponseMessage response, HttpStatusCode status, string code)
    {
        Assert.Equal(status, response.StatusCode);
        Assert.Equal("application/problem+json", response.Content.Headers.ContentType?.MediaType);
        using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.Equal(code, doc.RootElement.GetProperty("code").GetString());
    }

    private sealed class CustomerProbeStartupFilter(Guid customerAccountId, string securityStamp) : IStartupFilter
    {
        public Action<IApplicationBuilder> Configure(Action<IApplicationBuilder> next) => app =>
        {
            app.Map("/__test-issue-customer", branch => branch.Run(async ctx =>
            {
                var principal = StoreSecurity.CustomerPrincipal(customerAccountId, securityStamp);
                await ctx.SignInAsync(StoreSecurity.CustomerScheme, principal);
                ctx.Response.StatusCode = StatusCodes.Status204NoContent;
            }));
            app.UseWhen(ctx => ctx.Request.Path.Equals("/api/v1/store/__probe", StringComparison.Ordinal), branch =>
            {
                branch.UseAuthentication();
                branch.Run(async ctx =>
                {
                    var audit = new HttpAuditContext(new HttpContextAccessor { HttpContext = ctx });
                    await ctx.Response.WriteAsJsonAsync(new
                    {
                        isAuthenticated = ctx.User.Identity?.IsAuthenticated ?? false,
                        authType = ctx.User.Identity?.AuthenticationType,
                        auditActorType = audit.ActorType,
                        auditActorId = audit.ActorId
                    });
                });
            });
            next(app);
        };
    }
}
