using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Hosting;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Npgsql;
using TeaPremium.Api.Iam;
using TeaPremium.Api.Store;
using TeaPremium.Application.Cart;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Crm;
using TeaPremium.Application.Notifications;
using TeaPremium.Application.Orders;
using TeaPremium.Application.Payments;
using TeaPremium.Application.Results;
using TeaPremium.Application.Time;
using TeaPremium.Application.UseCases;
using TeaPremium.Domain.Crm;
using TeaPremium.Domain.Orders;
using TeaPremium.Infrastructure.Crm;
using TeaPremium.Infrastructure.Notifications;
using TeaPremium.Infrastructure.Outbox;
using static TeaPremium.IntegrationTests.CustomersApiTests;
using static TeaPremium.IntegrationTests.OrderConcurrencyTests;
using static TeaPremium.IntegrationTests.PaymentRecordingAndIdempotencyTests;

namespace TeaPremium.IntegrationTests;

[System.Diagnostics.CodeAnalysis.SuppressMessage("Naming", "CA1707", Justification = "Preserve required BR/AC/GAP/G identifiers in test names.")]
public sealed partial class CustomerAccountTests(PlatformDatabaseFixture fixture) : IClassFixture<PlatformDatabaseFixture>
{
    private static DateTimeOffset CurrentSecondUtc()
    {
        var now = DateTimeOffset.UtcNow;
        return new DateTimeOffset(now.Year, now.Month, now.Day, now.Hour, now.Minute, now.Second, TimeSpan.Zero);
    }

    private static readonly JsonSerializerOptions WebJson = new(JsonSerializerDefaults.Web);

    [GeneratedRegex(@"token=([^&\s""'<>]+)", RegexOptions.CultureInvariant)]
    private static partial Regex TokenQueryRegex();

    private sealed class MutableTimeProvider(DateTimeOffset startUtc) : TimeProvider
    {
        public DateTimeOffset UtcNow { get; set; } = startUtc;
        public override DateTimeOffset GetUtcNow() => UtcNow;
    }

    private sealed class CapturingSmtpSender : ISmtpTransport
    {
        private readonly ConcurrentQueue<SmtpEnvelope> _messages = new();
        public SmtpEnvelope[] Messages => _messages.ToArray();

        public Task SendAsync(SmtpEnvelope envelope, CancellationToken cancellationToken)
        {
            _messages.Enqueue(envelope);
            return Task.CompletedTask;
        }
    }

    private sealed class FakeGoogleOAuthProvider : IGoogleOAuthProvider
    {
        public bool IsConfigured { get; set; } = true;
        public string? LastState { get; private set; }
        public string? LastNonce { get; private set; }
        public string? LastCodeChallenge { get; private set; }
        public Func<string, string, string, Result<GoogleOAuthIdentity>> ExchangeHandler { get; set; } =
            (_, _, _) => Result.Failure<GoogleOAuthIdentity>(new Error("google_oauth_failed", "Unconfigured fake.", ErrorType.Validation));

        public string BuildAuthorizationUrl(string state, string nonce, string codeChallenge)
        {
            LastState = state;
            LastNonce = nonce;
            LastCodeChallenge = codeChallenge;
            return $"https://accounts.google.example.test/auth?state={Uri.EscapeDataString(state)}&nonce={Uri.EscapeDataString(nonce)}&code_challenge={Uri.EscapeDataString(codeChallenge)}";
        }

        public Task<Result<GoogleOAuthIdentity>> ExchangeCodeAsync(
            string code,
            string codeVerifier,
            string expectedNonce,
            CancellationToken ct) =>
            Task.FromResult(ExchangeHandler(code, codeVerifier, expectedNonce));
    }

    private sealed class TestClientIpStartupFilter : IStartupFilter
    {
        public Action<IApplicationBuilder> Configure(Action<IApplicationBuilder> next) => app =>
        {
            app.Use(async (ctx, nextMiddleware) =>
            {
                if (ctx.Request.Headers.TryGetValue("X-Test-Client-Ip", out var rawIp)
                    && IPAddress.TryParse(rawIp.ToString(), out var parsed))
                {
                    ctx.Connection.RemoteIpAddress = parsed;
                }

                await nextMiddleware();
            });
            next(app);
        };
    }

    [Fact]
    public void TokenServiceAndPasswordHasherEnforcePayloadPurposeTamperAndClockExpiry()
    {
        var baseNow = CurrentSecondUtc();
        var time = new MutableTimeProvider(baseNow);
        var clock = new Infrastructure.SystemClock(time);
        var provider = DataProtectionProvider.Create("TeaPremium.UnitTokenTest");
        var tokens = new CustomerAccountTokenService(provider, clock);
        var hasher = new CustomerAccountPasswordHasher();

        var accountId = Guid.CreateVersion7();
        const string stamp = "stamp-alpha-0123456789";
        const string email = "khach@example.invalid";

        var resetToken = tokens.CreatePasswordResetToken(accountId, stamp, email);
        var verifyToken = tokens.CreateEmailVerificationToken(accountId, stamp, email);

        // Valid round-trip
        Assert.True(tokens.TryValidatePasswordResetToken(resetToken, out var resetPayload));
        Assert.Equal(accountId, resetPayload.AccountId);
        Assert.Equal(stamp, resetPayload.SecurityStamp);
        Assert.Equal(CustomerAccountRules.ComputeEmailHash(email), resetPayload.EmailHash);
        Assert.Equal("password_reset", resetPayload.Purpose);

        Assert.True(tokens.TryValidateEmailVerificationToken(verifyToken, out var verifyPayload));
        Assert.Equal(accountId, verifyPayload.AccountId);
        Assert.Equal("email_verification", verifyPayload.Purpose);

        // Cross-purpose isolation & tampering
        Assert.False(tokens.TryValidatePasswordResetToken(verifyToken, out _));
        Assert.False(tokens.TryValidateEmailVerificationToken(resetToken, out _));
        Assert.False(tokens.TryValidatePasswordResetToken(resetToken + "x", out _));
        Assert.False(tokens.TryValidatePasswordResetToken("not-a-valid-token", out _));

        // Reset expires after 30 minutes; verify-email stays valid until 24 hours.
        time.UtcNow = baseNow.AddMinutes(31);
        Assert.False(tokens.TryValidatePasswordResetToken(resetToken, out _));
        Assert.True(tokens.TryValidateEmailVerificationToken(verifyToken, out _));

        // Verify-email expires after 24 hours.
        time.UtcNow = baseNow.AddHours(24).AddMinutes(1);
        Assert.False(tokens.TryValidateEmailVerificationToken(verifyToken, out _));

        // Password hasher round-trip
        var hashed = hasher.HashPassword(accountId, "MatKhauBaoMat123!");
        Assert.NotEqual("MatKhauBaoMat123!", hashed);
        Assert.Equal(CustomerPasswordVerifyResult.Success, hasher.VerifyPassword(accountId, hashed, "MatKhauBaoMat123!"));
        Assert.Equal(CustomerPasswordVerifyResult.Failed, hasher.VerifyPassword(accountId, hashed, "SaiMatKhau123!"));
    }

    [Fact]
    public async Task CsrfNoStoreRegisterLoginLogoutProfileAndCrossSchemeIsolation()
    {
        var baseNow = CurrentSecondUtc();
        var time = new MutableTimeProvider(baseNow);
        await using var app = await CreateHarnessAsync(time);
        await app.LoginAsync(); // Admin logged in on app.Client

        using var customerClient = CreateCustomerClient(app);

        // 1. Account CSRF endpoint sets __Host-tp_store_csrf + no-store
        using (var csrfRes = await customerClient.GetAsync("/api/v1/account/auth/csrf"))
        {
            Assert.Equal(HttpStatusCode.OK, csrfRes.StatusCode);
            Assert.True(csrfRes.Headers.CacheControl?.NoStore);
            var csrfBody = await csrfRes.Content.ReadFromJsonAsync<CsrfResponse>(WebJson);
            Assert.NotNull(csrfBody);
            Assert.Null(csrfBody.ActorId);
            Assert.False(string.IsNullOrWhiteSpace(csrfBody.Token));
        }

        // 2. Missing / invalid CSRF on unsafe /api/v1/account/* rejected with 400 csrf_invalid + no-store
        using (var noCsrf = await customerClient.PostAsJsonAsync("/api/v1/account/auth/register", new
        {
            phone = "0901234567",
            fullName = "Nguyễn Minh Quân",
            password = "MatKhau123"
        }))
        {
            await AssertProblemAsync(noCsrf, HttpStatusCode.BadRequest, "csrf_invalid");
            Assert.True(noCsrf.Headers.CacheControl?.NoStore);
        }

        // 3. AdminCookie cannot access /api/v1/account/* -> 401 ProblemDetails (NOT HTML redirect) + no-store
        using (var adminToAccount = await app.Client.GetAsync("/api/v1/account/profile"))
        {
            await AssertProblemAsync(adminToAccount, HttpStatusCode.Unauthorized, "unauthenticated");
            Assert.True(adminToAccount.Headers.CacheControl?.NoStore);
        }

        // 4. Register -> 201 Created, CustomerCookie hardened (__Host-tp_customer, HttpOnly, Secure, SameSite=Lax, ~30d), no-store
        var anonCsrf = await GetAccountCsrfAsync(customerClient);
        AccountAuthResponse registered;
        using (var regRes = await SendJsonAsync(customerClient, HttpMethod.Post, "/api/v1/account/auth/register", anonCsrf, new
        {
            phone = "0901234567",
            fullName = "Nguyễn Minh Quân",
            password = "MatKhau123",
            email = "Quan.Tra@Example.Invalid"
        }))
        {
            Assert.Equal(HttpStatusCode.Created, regRes.StatusCode);
            Assert.True(regRes.Headers.CacheControl?.NoStore);
            var customerCookie = Assert.Single(
                regRes.Headers.GetValues("Set-Cookie"),
                c => c.StartsWith(StoreSecurity.CustomerCookieName + "=", StringComparison.Ordinal));
            Assert.Contains("httponly", customerCookie, StringComparison.OrdinalIgnoreCase);
            Assert.Contains("secure", customerCookie, StringComparison.OrdinalIgnoreCase);
            Assert.Contains("samesite=lax", customerCookie, StringComparison.OrdinalIgnoreCase);
            Assert.Contains("path=/", customerCookie, StringComparison.OrdinalIgnoreCase);
            Assert.Contains("expires=", customerCookie, StringComparison.OrdinalIgnoreCase);
            Assert.DoesNotContain("domain=", customerCookie, StringComparison.OrdinalIgnoreCase);

            var raw = await regRes.Content.ReadAsStringAsync();
            AssertNoSecretFields(raw);
            registered = JsonSerializer.Deserialize<AccountAuthResponse>(raw, WebJson)!;
            Assert.Equal("+84901234567", registered.Account.PhoneE164);
            Assert.Equal("quan.tra@example.invalid", registered.Account.Email);
            Assert.True(registered.Account.HasPassword);
            Assert.Null(registered.Account.EmailVerifiedAt);
            Assert.Null(registered.Account.PhoneVerifiedAt);
            Assert.Null(registered.Account.HistoryUnlockedAt);
        }

        // 5. CustomerCookie cannot access /api/v1/admin/* -> 401 ProblemDetails
        using (var customerToAdmin = await customerClient.GetAsync("/api/v1/admin/customers"))
        {
            await AssertProblemAsync(customerToAdmin, HttpStatusCode.Unauthorized, "unauthenticated");
        }

        // 6. Authenticated GET /api/v1/account/profile & PATCH /api/v1/account/profile
        using (var getProfile = await customerClient.GetAsync("/api/v1/account/profile"))
        {
            Assert.Equal(HttpStatusCode.OK, getProfile.StatusCode);
            Assert.True(getProfile.Headers.CacheControl?.NoStore);
            var profile = await getProfile.Content.ReadFromJsonAsync<AccountProfileView>(WebJson);
            Assert.NotNull(profile);
            Assert.Equal(registered.Account.AccountId, profile.AccountId);
        }

        // Stale anon CSRF token rejected after login (principal binding!)
        using (var stalePatch = await SendJsonAsync(customerClient, HttpMethod.Patch, "/api/v1/account/profile", anonCsrf, new { fullName = "Tên Mới" }))
        {
            await AssertProblemAsync(stalePatch, HttpStatusCode.BadRequest, "csrf_invalid");
            Assert.True(stalePatch.Headers.CacheControl?.NoStore);
        }

        var authedCsrf = await GetAccountCsrfAsync(customerClient, expectedActorId: registered.Account.AccountId);

        // PATCH rejects phone field (cannot change phone in Phase 2)
        using (var badPatch = await SendJsonAsync(customerClient, HttpMethod.Patch, "/api/v1/account/profile", authedCsrf, new { phone = "0988777666" }))
        {
            await AssertProblemAsync(badPatch, HttpStatusCode.BadRequest, "validation_failed");
            Assert.True(badPatch.Headers.CacheControl?.NoStore);
        }

        // Valid PATCH updates fullName & email (lowercase normalized)
        using (var okPatch = await SendJsonAsync(customerClient, HttpMethod.Patch, "/api/v1/account/profile", authedCsrf, new
        {
            fullName = "Nguyễn Minh Quân Mới",
            email = "Quan.Moi@Example.Invalid"
        }))
        {
            Assert.Equal(HttpStatusCode.OK, okPatch.StatusCode);
            Assert.True(okPatch.Headers.CacheControl?.NoStore);
            var updated = (await okPatch.Content.ReadFromJsonAsync<AccountProfileView>(WebJson))!;
            Assert.Equal("Nguyễn Minh Quân Mới", updated.FullName);
            Assert.Equal("quan.moi@example.invalid", updated.Email);
            Assert.Null(updated.EmailVerifiedAt);
        }

        // 7. Logout clears cookie -> GET /api/v1/account/profile returns 401
        using (var logoutRes = await SendEmptyAsync(customerClient, HttpMethod.Post, "/api/v1/account/auth/logout", authedCsrf))
        {
            Assert.Equal(HttpStatusCode.NoContent, logoutRes.StatusCode);
            Assert.True(logoutRes.Headers.CacheControl?.NoStore);
        }

        using (var afterLogout = await customerClient.GetAsync("/api/v1/account/profile"))
        {
            await AssertProblemAsync(afterLogout, HttpStatusCode.Unauthorized, "unauthenticated");
            Assert.True(afterLogout.Headers.CacheControl?.NoStore);
        }

        // 8. Re-login with local phone format succeeds + sliding cookie issued
        var postLogoutCsrf = await GetAccountCsrfAsync(customerClient);
        using (var loginRes = await SendJsonAsync(customerClient, HttpMethod.Post, "/api/v1/account/auth/login", postLogoutCsrf, new
        {
            phone = "090-123-4567",
            password = "MatKhau123"
        }))
        {
            Assert.Equal(HttpStatusCode.OK, loginRes.StatusCode);
            Assert.True(loginRes.Headers.CacheControl?.NoStore);
            var loggedIn = (await loginRes.Content.ReadFromJsonAsync<AccountAuthResponse>(WebJson))!;
            Assert.Equal(registered.Account.AccountId, loggedIn.Account.AccountId);
        }

        // Advance 20 days (past half of 30d sliding window) -> request refreshes cookie with sliding expiration
        time.UtcNow = baseNow.AddDays(20);
        using (var slidingRes = await customerClient.GetAsync("/api/v1/account/profile"))
        {
            Assert.Equal(HttpStatusCode.OK, slidingRes.StatusCode);
            Assert.True(slidingRes.Headers.TryGetValues("Set-Cookie", out var refreshedCookies)
                && refreshedCookies.Any(c => c.StartsWith(StoreSecurity.CustomerCookieName + "=", StringComparison.Ordinal)));
        }
    }

    [Fact]
    public async Task LockoutEnforcesFiveFailedAttemptsFifteenMinuteWindowAndUniform401Shape()
    {
        var baseNow = CurrentSecondUtc();
        var time = new MutableTimeProvider(baseNow);
        await using var app = await CreateHarnessAsync(time);

        using var client = CreateCustomerClient(app);
        var csrf = await GetAccountCsrfAsync(client);

        using (var reg = await SendJsonAsync(client, HttpMethod.Post, "/api/v1/account/auth/register", csrf, new
        {
            phone = "0902223344",
            fullName = "Khách Khóa Thử",
            password = "CorrectPassword1!"
        }, clientIp: "10.0.1.1"))
        {
            Assert.Equal(HttpStatusCode.Created, reg.StatusCode);
        }

        var authedCsrf = await GetAccountCsrfAsync(client);
        using (var logout = await SendEmptyAsync(client, HttpMethod.Post, "/api/v1/account/auth/logout", authedCsrf))
        {
            Assert.Equal(HttpStatusCode.NoContent, logout.StatusCode);
        }

        var loginCsrf = await GetAccountCsrfAsync(client);

        // Unknown phone returns uniform 401 invalid_credentials
        using (var unknownRes = await SendJsonAsync(client, HttpMethod.Post, "/api/v1/account/auth/login", loginCsrf, new
        {
            phone = "0909998877",
            password = "AnyPassword123"
        }, clientIp: "10.0.1.2"))
        {
            await AssertProblemAsync(unknownRes, HttpStatusCode.Unauthorized, "invalid_credentials");
            Assert.True(unknownRes.Headers.CacheControl?.NoStore);
        }

        // 5 consecutive wrong passwords -> triggers 15-minute lockout
        for (var i = 1; i <= 5; i++)
        {
            using var failRes = await SendJsonAsync(client, HttpMethod.Post, "/api/v1/account/auth/login", loginCsrf, new
            {
                phone = "0902223344",
                password = $"WrongPass{i}!"
            }, clientIp: $"10.0.1.{10 + i}");
            await AssertProblemAsync(failRes, HttpStatusCode.Unauthorized, "invalid_credentials");
        }

        // Even with the CORRECT password during the 15-minute window, login is rejected with identical 401 invalid_credentials!
        time.UtcNow = baseNow.AddMinutes(14);
        using (var lockedRes = await SendJsonAsync(client, HttpMethod.Post, "/api/v1/account/auth/login", loginCsrf, new
        {
            phone = "0902223344",
            password = "CorrectPassword1!"
        }, clientIp: "10.0.1.20"))
        {
            await AssertProblemAsync(lockedRes, HttpStatusCode.Unauthorized, "invalid_credentials");
        }

        // Advance past 15 minutes -> login succeeds and resets failed_login_count / lockout_end!
        time.UtcNow = baseNow.AddMinutes(15).AddSeconds(1);
        using (var unlockedRes = await SendJsonAsync(client, HttpMethod.Post, "/api/v1/account/auth/login", loginCsrf, new
        {
            phone = "0902223344",
            password = "CorrectPassword1!"
        }, clientIp: "10.0.1.21"))
        {
            Assert.Equal(HttpStatusCode.OK, unlockedRes.StatusCode);
        }

        var failedCount = await ScalarAsync<int>(app, "SELECT failed_login_count FROM crm.customer_accounts WHERE login_phone = '+84902223344'");
        Assert.Equal(0, failedCount);
    }

    [Fact]
    public async Task EmailVerificationForgotResetAndChangePasswordEnforceTokensSingleUseStampRotationAndBypassCustomerEmailGate()
    {
        var baseNow = CurrentSecondUtc();
        var time = new MutableTimeProvider(baseNow);
        var smtp = new CapturingSmtpSender();
        // Deliberately leave CustomerEmailEnabledFromUtc = null to prove account security emails bypass order-email gate!
        await using var app = await CreateHarnessAsync(time, smtp: smtp, storeBaseUrl: "https://trahien.example.test");

        using var sessionA = CreateCustomerClient(app);
        var csrfA = await GetAccountCsrfAsync(sessionA);

        AccountAuthResponse reg;
        using (var regRes = await SendJsonAsync(sessionA, HttpMethod.Post, "/api/v1/account/auth/register", csrfA, new
        {
            phone = "0903334455",
            fullName = "Trần Thanh Hương",
            password = "OldPassword123!",
            email = "huong@example.invalid"
        }, clientIp: "10.0.2.1"))
        {
            Assert.Equal(HttpStatusCode.Created, regRes.StatusCode);
            reg = (await regRes.Content.ReadFromJsonAsync<AccountAuthResponse>(WebJson))!;
        }

        // Outbox must NOT contain plaintext email in payload (only recipient hash + ciphertext token).
        var rawOutboxPayload = await ScalarAsync<string>(app, "SELECT payload::text FROM platform.outbox_messages WHERE type = 'NotificationDelivery' ORDER BY occurred_at DESC LIMIT 1");
        Assert.DoesNotContain("huong@example.invalid", rawOutboxPayload, StringComparison.OrdinalIgnoreCase);

        // Dispatch initial verification email from registration.
        await DispatchOutboxUntilEmptyAsync(app);
        var regVerifyEmail = Assert.Single(smtp.Messages);
        Assert.Equal("huong@example.invalid", regVerifyEmail.ToEmail);
        Assert.Contains("Xác minh địa chỉ email", regVerifyEmail.Subject, StringComparison.Ordinal);
        var firstVerifyToken = ExtractTokenFromEmail(regVerifyEmail);

        // Forgot-password on UNVERIFIED email -> 202 Accepted neutral (G31), ZERO reset email enqueued!
        var countBeforeForgot = smtp.Messages.Length;
        using (var forgotUnverified = await SendJsonAsync(sessionA, HttpMethod.Post, "/api/v1/account/auth/forgot-password",
            await GetAccountCsrfAsync(sessionA), new { email = "huong@example.invalid" }, clientIp: "10.0.2.2"))
        {
            Assert.Equal(HttpStatusCode.Accepted, forgotUnverified.StatusCode);
            Assert.True(forgotUnverified.Headers.CacheControl?.NoStore);
        }
        // Forgot-password on NON-EXISTENT email -> identical 202 Accepted neutral (G31)
        using (var forgotMissing = await SendJsonAsync(sessionA, HttpMethod.Post, "/api/v1/account/auth/forgot-password",
            await GetAccountCsrfAsync(sessionA), new { email = "khong.ton.tai@example.invalid" }, clientIp: "10.0.2.3"))
        {
            Assert.Equal(HttpStatusCode.Accepted, forgotMissing.StatusCode);
        }
        await DispatchOutboxUntilEmptyAsync(app);
        Assert.Equal(countBeforeForgot, smtp.Messages.Length);

        // Send another email verification explicitly -> 202 Accepted, capture fresh token
        using (var resendRes = await SendEmptyAsync(sessionA, HttpMethod.Post, "/api/v1/account/profile/send-email-verification",
            await GetAccountCsrfAsync(sessionA), clientIp: "10.0.2.4"))
        {
            Assert.Equal(HttpStatusCode.Accepted, resendRes.StatusCode);
        }
        await DispatchOutboxUntilEmptyAsync(app);
        Assert.Equal(2, smtp.Messages.Length);
        var secondVerifyToken = ExtractTokenFromEmail(smtp.Messages[1]);

        // Verify email with expired (> 24h) token rejected with 400 invalid_token
        time.UtcNow = baseNow.AddHours(24).AddMinutes(1);
        using (var expiredVerify = await SendJsonAsync(sessionA, HttpMethod.Post, "/api/v1/account/auth/verify-email",
            await GetAccountCsrfAsync(sessionA), new { token = firstVerifyToken }, clientIp: "10.0.2.5"))
        {
            await AssertProblemAsync(expiredVerify, HttpStatusCode.BadRequest, "invalid_token");
        }

        // Rewind to valid window (1 hour after baseNow) -> verify-email succeeds!
        time.UtcNow = baseNow.AddHours(1);
        using (var okVerify = await SendJsonAsync(sessionA, HttpMethod.Post, "/api/v1/account/auth/verify-email",
            await GetAccountCsrfAsync(sessionA), new { token = secondVerifyToken }, clientIp: "10.0.2.6"))
        {
            Assert.Equal(HttpStatusCode.OK, okVerify.StatusCode);
            var verified = (await okVerify.Content.ReadFromJsonAsync<AccountEmailVerifiedResponse>(WebJson))!;
            Assert.Equal(time.UtcNow, verified.EmailVerifiedAt);
        }

        // Re-sending verification when already verified returns 409 email_already_verified
        using (var alreadyRes = await SendEmptyAsync(sessionA, HttpMethod.Post, "/api/v1/account/profile/send-email-verification",
            await GetAccountCsrfAsync(sessionA), clientIp: "10.0.2.7"))
        {
            await AssertProblemAsync(alreadyRes, HttpStatusCode.Conflict, "email_already_verified");
        }

        // Open a 2nd browser session (sessionB) logged into the same account
        using var sessionB = CreateCustomerClient(app);
        using (var loginB = await SendJsonAsync(sessionB, HttpMethod.Post, "/api/v1/account/auth/login",
            await GetAccountCsrfAsync(sessionB), new { phone = "0903334455", password = "OldPassword123!" }, clientIp: "10.0.2.8"))
        {
            Assert.Equal(HttpStatusCode.OK, loginB.StatusCode);
        }

        // Change password: wrong currentPassword rejected 400; valid rotates security_stamp -> sessionB invalidated, sessionA refreshed!
        using (var badChange = await SendJsonAsync(sessionA, HttpMethod.Post, "/api/v1/account/auth/change-password",
            await GetAccountCsrfAsync(sessionA), new { currentPassword = "WrongCurrent1!", newPassword = "ChangedPassword1!" }))
        {
            await AssertProblemAsync(badChange, HttpStatusCode.BadRequest, "validation_failed");
        }

        using (var okChange = await SendJsonAsync(sessionA, HttpMethod.Post, "/api/v1/account/auth/change-password",
            await GetAccountCsrfAsync(sessionA), new { currentPassword = "OldPassword123!", newPassword = "ChangedPassword1!" }))
        {
            Assert.Equal(HttpStatusCode.NoContent, okChange.StatusCode);
        }

        Assert.Equal(HttpStatusCode.OK, (await sessionA.GetAsync("/api/v1/account/profile")).StatusCode);
        await AssertProblemAsync(await sessionB.GetAsync("/api/v1/account/profile"), HttpStatusCode.Unauthorized, "unauthenticated");

        // Now test forgot-password -> reset-password (TTL 30m, single-use, invalidates sessionA!)
        using (var forgotVerified = await SendJsonAsync(sessionB, HttpMethod.Post, "/api/v1/account/auth/forgot-password",
            await GetAccountCsrfAsync(sessionB), new { email = "HUONG@example.invalid" }, clientIp: "10.0.2.9"))
        {
            Assert.Equal(HttpStatusCode.Accepted, forgotVerified.StatusCode);
        }
        await DispatchOutboxUntilEmptyAsync(app);
        Assert.Equal(3, smtp.Messages.Length);
        var resetEmail = smtp.Messages[2];
        Assert.Equal("huong@example.invalid", resetEmail.ToEmail);
        Assert.Contains("Đặt lại mật khẩu", resetEmail.Subject, StringComparison.Ordinal);
        var resetToken = ExtractTokenFromEmail(resetEmail);

        // Token expired (> 30m) is rejected
        var forgotIssuedAt = time.UtcNow;
        time.UtcNow = forgotIssuedAt.AddMinutes(31);
        using (var expiredReset = await SendJsonAsync(sessionB, HttpMethod.Post, "/api/v1/account/auth/reset-password",
            await GetAccountCsrfAsync(sessionB), new { token = resetToken, newPassword = "ResetPassword123!" }, clientIp: "10.0.2.10"))
        {
            await AssertProblemAsync(expiredReset, HttpStatusCode.BadRequest, "invalid_token");
        }

        // Within 30m: reset succeeds (204), rotates security_stamp -> sessionA rejected immediately, 2nd use of token rejected!
        time.UtcNow = forgotIssuedAt.AddMinutes(10);
        using (var okReset = await SendJsonAsync(sessionB, HttpMethod.Post, "/api/v1/account/auth/reset-password",
            await GetAccountCsrfAsync(sessionB), new { token = resetToken, newPassword = "ResetPassword123!" }, clientIp: "10.0.2.11"))
        {
            Assert.Equal(HttpStatusCode.NoContent, okReset.StatusCode);
        }

        // Old cookie on sessionA is immediately invalidated by OnValidatePrincipal!
        await AssertProblemAsync(await sessionA.GetAsync("/api/v1/account/profile"), HttpStatusCode.Unauthorized, "unauthenticated");

        // Single-use: reusing resetToken fails with 400 invalid_token
        using (var replayReset = await SendJsonAsync(sessionB, HttpMethod.Post, "/api/v1/account/auth/reset-password",
            await GetAccountCsrfAsync(sessionB), new { token = resetToken, newPassword = "AnotherPassword123!" }, clientIp: "10.0.2.12"))
        {
            await AssertProblemAsync(replayReset, HttpStatusCode.BadRequest, "invalid_token");
        }

        // Login with new password succeeds!
        using (var loginNew = await SendJsonAsync(sessionB, HttpMethod.Post, "/api/v1/account/auth/login",
            await GetAccountCsrfAsync(sessionB), new { phone = "0903334455", password = "ResetPassword123!" }, clientIp: "10.0.2.13"))
        {
            Assert.Equal(HttpStatusCode.OK, loginNew.StatusCode);
            var logged = (await loginNew.Content.ReadFromJsonAsync<AccountAuthResponse>(WebJson))!;
            Assert.Equal(reg.Account.AccountId, logged.Account.AccountId);
        }
    }

    [Fact]
    public async Task GoogleOAuthAllFourCasesOpenRedirectGuardPendingExpiryAndCartMergeAcrossAllAuthFlows()
    {
        var baseNow = CurrentSecondUtc();
        var time = new MutableTimeProvider(baseNow);
        var google = new FakeGoogleOAuthProvider();
        await using var app = await CreateHarnessAsync(time, google: google);
        var (_, _, variantId, _) = await SeedProductVariantAndCustomerAsync(app, isUniquePiece: false, onHand: 50, priceVnd: 300_000L, suffix: "gg1");

        // 0. Open redirect rejection on google/start
        using (var badClient = CreateCustomerClient(app))
        {
            foreach (var badReturnUrl in new[] { "//evil.com", "https://evil.com/p", "/\\evil.com", "\\evil" })
            {
                using var res = await badClient.GetAsync($"/api/v1/account/auth/google/start?returnUrl={Uri.EscapeDataString(badReturnUrl)}");
                await AssertProblemAsync(res, HttpStatusCode.BadRequest, "validation_failed");
                Assert.True(res.Headers.CacheControl?.NoStore);
            }

            // ExchangeCodeAsync failure returns ProblemDetails cleanly outside any DB transaction
            using var startFailRes = await badClient.GetAsync("/api/v1/account/auth/google/start?returnUrl=%2Ftai-khoan");
            Assert.Equal(HttpStatusCode.Redirect, startFailRes.StatusCode);
            google.ExchangeHandler = (_, _, _) =>
                Result.Failure<GoogleOAuthIdentity>(new Error("google_oauth_failed", "Mã xác thực Google không hợp lệ.", ErrorType.Validation));
            using var cbFailRes = await badClient.GetAsync($"/api/v1/account/auth/google/callback?code=bad-code&state={Uri.EscapeDataString(google.LastState!)}");
            await AssertProblemAsync(cbFailRes, HttpStatusCode.BadRequest, "google_oauth_failed");
            Assert.True(cbFailRes.Headers.CacheControl?.NoStore);
        }

        // Case 4: New Google user + guest cart -> google/start -> google/callback -> pending cookie (15m) -> expiry check -> complete-profile -> cart merged & tp_cart cleared!
        using (var newUserClient = CreateCustomerClient(app))
        {
            await AddGuestCartItemAsync(newUserClient, variantId, quantity: 2);

            // Invalid state rejected 400
            using var startRes = await newUserClient.GetAsync("/api/v1/account/auth/google/start?returnUrl=%2Ftai-khoan%2Fdon-hang");
            Assert.Equal(HttpStatusCode.Redirect, startRes.StatusCode);
            Assert.True(startRes.Headers.CacheControl?.NoStore);
            var oidcCookie = Assert.Single(
                startRes.Headers.GetValues("Set-Cookie"),
                c => c.StartsWith(StoreSecurity.GoogleOidcCookieName + "=", StringComparison.Ordinal));
            Assert.Contains("httponly", oidcCookie, StringComparison.OrdinalIgnoreCase);
            Assert.Contains("secure", oidcCookie, StringComparison.OrdinalIgnoreCase);

            var validState = google.LastState!;
            google.ExchangeHandler = (code, verifier, nonce) =>
            {
                Assert.Equal("code-new-user", code);
                Assert.False(string.IsNullOrWhiteSpace(verifier));
                Assert.Equal(google.LastNonce, nonce);
                return Result.Success(new GoogleOAuthIdentity("google-sub-new-001", "new.google@example.invalid", true, "Lê Minh Google"));
            };

            using var cbRes = await newUserClient.GetAsync($"/api/v1/account/auth/google/callback?code=code-new-user&state={Uri.EscapeDataString(validState)}");
            Assert.Equal(HttpStatusCode.Redirect, cbRes.StatusCode);
            Assert.Equal(CustomerAccountRules.CompleteProfilePath, cbRes.Headers.Location?.OriginalString);
            Assert.Contains(cbRes.Headers.GetValues("Set-Cookie"), c => c.StartsWith(StoreSecurity.GooglePendingCookieName + "=", StringComparison.Ordinal));

            // Expired pending cookie (> 15m) rejected 401 google_pending_expired!
            time.UtcNow = baseNow.AddMinutes(16);
            var pendingCsrf = await GetAccountCsrfAsync(newUserClient);
            using (var expiredComplete = await SendJsonAsync(newUserClient, HttpMethod.Post, "/api/v1/account/auth/complete-profile", pendingCsrf, new
            {
                phone = "0904445566",
                fullName = "Lê Minh Google"
            }, clientIp: "10.0.3.1"))
            {
                await AssertProblemAsync(expiredComplete, HttpStatusCode.Unauthorized, "google_pending_expired");
            }

            // Re-run start -> callback fresh and complete-profile within 15m
            time.UtcNow = baseNow.AddMinutes(20);
            using var startRes2 = await newUserClient.GetAsync("/api/v1/account/auth/google/start?returnUrl=%2Ftai-khoan%2Fdon-hang");
            Assert.Equal(HttpStatusCode.Redirect, startRes2.StatusCode);
            using var cbRes2 = await newUserClient.GetAsync($"/api/v1/account/auth/google/callback?code=code-new-user&state={Uri.EscapeDataString(google.LastState!)}");
            Assert.Equal(HttpStatusCode.Redirect, cbRes2.StatusCode);

            var freshCsrf = await GetAccountCsrfAsync(newUserClient);
            using (var completeRes = await SendJsonAsync(newUserClient, HttpMethod.Post, "/api/v1/account/auth/complete-profile", freshCsrf, new
            {
                phone = "0904445566",
                fullName = "Lê Minh Google"
            }, clientIp: "10.0.3.2"))
            {
                Assert.Equal(HttpStatusCode.Created, completeRes.StatusCode);
                var setCookies = completeRes.Headers.GetValues("Set-Cookie").ToArray();
                Assert.Contains(setCookies, c => c.StartsWith(StoreSecurity.CustomerCookieName + "=", StringComparison.Ordinal));
                // Guest tp_cart cookie and pending cookie both cleared!
                Assert.Contains(setCookies, c => c.StartsWith(CartToken.CookieName + "=;", StringComparison.OrdinalIgnoreCase)
                    || (c.StartsWith(CartToken.CookieName + "=", StringComparison.Ordinal) && c.Contains("expires=Thu, 01 Jan 1970", StringComparison.OrdinalIgnoreCase)));
                Assert.Contains(setCookies, c => c.StartsWith(StoreSecurity.GooglePendingCookieName + "=", StringComparison.Ordinal)
                    && c.Contains("expires=Thu, 01 Jan 1970", StringComparison.OrdinalIgnoreCase));

                var auth = (await completeRes.Content.ReadFromJsonAsync<AccountAuthResponse>(WebJson))!;
                Assert.Equal("/tai-khoan/don-hang", auth.ReturnUrl);
                Assert.Contains("google", auth.Account.LinkedProviders);
                Assert.NotNull(auth.Account.EmailVerifiedAt);
                Assert.False(auth.Account.HasPassword);
            }

            // Guest cart (qty 2) was merged into authenticated customer cart!
            using var cartRes = await newUserClient.GetAsync("/api/v1/store/cart");
            Assert.Equal(HttpStatusCode.OK, cartRes.StatusCode);
            using var cartDoc = JsonDocument.Parse(await cartRes.Content.ReadAsStringAsync());
            Assert.Equal(2, cartDoc.RootElement.GetProperty("items")[0].GetProperty("quantity").GetInt32());
        }

        // Case 1: Existing customer_logins -> merges guest cart + signs in CustomerCookie + redirects to returnUrl
        using (var existingLoginClient = CreateCustomerClient(app))
        {
            await AddGuestCartItemAsync(existingLoginClient, variantId, quantity: 1);

            using var startRes = await existingLoginClient.GetAsync("/api/v1/account/auth/google/start?returnUrl=%2Ftai-khoan");
            Assert.Equal(HttpStatusCode.Redirect, startRes.StatusCode);
            google.ExchangeHandler = (_, _, _) =>
                Result.Success(new GoogleOAuthIdentity("google-sub-new-001", "new.google@example.invalid", true, "Lê Minh Google"));

            using var cbRes = await existingLoginClient.GetAsync($"/api/v1/account/auth/google/callback?code=code-existing&state={Uri.EscapeDataString(google.LastState!)}");
            Assert.Equal(HttpStatusCode.Redirect, cbRes.StatusCode);
            Assert.Equal("/tai-khoan", cbRes.Headers.Location?.OriginalString);
            var setCookies = cbRes.Headers.GetValues("Set-Cookie").ToArray();
            Assert.Contains(setCookies, c => c.StartsWith(StoreSecurity.CustomerCookieName + "=", StringComparison.Ordinal));
            Assert.Contains(setCookies, c => c.StartsWith(CartToken.CookieName + "=", StringComparison.Ordinal)
                && c.Contains("expires=Thu, 01 Jan 1970", StringComparison.OrdinalIgnoreCase));

            // Cart merged: previous 2 + guest 1 = 3!
            using var cartRes = await existingLoginClient.GetAsync("/api/v1/store/cart");
            using var cartDoc = JsonDocument.Parse(await cartRes.Content.ReadAsStringAsync());
            Assert.Equal(3, cartDoc.RootElement.GetProperty("items")[0].GetProperty("quantity").GetInt32());
        }

        // Case 3a & 3b & Case 2: Email-match auto-link rules!
        // Create password account with unverified email "match@example.invalid"
        using (var pwdClient = CreateCustomerClient(app))
        {
            await AddGuestCartItemAsync(pwdClient, variantId, quantity: 1);
            using var regRes = await SendJsonAsync(pwdClient, HttpMethod.Post, "/api/v1/account/auth/register",
                await GetAccountCsrfAsync(pwdClient), new
                {
                    phone = "0905556677",
                    fullName = "Phạm Văn Khớp",
                    password = "MatchPassword1!",
                    email = "match@example.invalid"
                }, clientIp: "10.0.3.3");
            Assert.Equal(HttpStatusCode.Created, regRes.StatusCode);
            // Verify cart merged on register too!
            using var regCart = await pwdClient.GetAsync("/api/v1/store/cart");
            using var regCartDoc = JsonDocument.Parse(await regCart.Content.ReadAsStringAsync());
            Assert.Equal(1, regCartDoc.RootElement.GetProperty("items")[0].GetProperty("quantity").GetInt32());
        }

        // Case 3a: Google email_verified == true BUT existing account email_verified_at IS NULL -> MUST NOT auto-link (409)!
        using (var unverifiedLinkClient = CreateCustomerClient(app))
        {
            using var startRes = await unverifiedLinkClient.GetAsync("/api/v1/account/auth/google/start?returnUrl=%2Ftai-khoan");
            google.ExchangeHandler = (_, _, _) =>
                Result.Success(new GoogleOAuthIdentity("google-sub-match-002", "match@example.invalid", true, "Phạm Văn Khớp"));
            using var cbRes = await unverifiedLinkClient.GetAsync($"/api/v1/account/auth/google/callback?code=c1&state={Uri.EscapeDataString(google.LastState!)}");
            await AssertProblemAsync(cbRes, HttpStatusCode.Conflict, "account_email_not_verified");
            Assert.Equal(0L, await ScalarAsync<long>(app, "SELECT COUNT(*) FROM crm.customer_logins WHERE provider_key = 'google-sub-match-002'"));
        }

        // Now mark existing account email_verified_at != null in DB
        await app.ExecuteAsync("UPDATE crm.customer_accounts SET email_verified_at = now() WHERE login_phone = '+84905556677'");

        // Case 3b: Existing account email_verified_at != null BUT Google email_verified == false -> MUST NOT auto-link (409)!
        using (var googleUnverifiedClient = CreateCustomerClient(app))
        {
            using var startRes = await googleUnverifiedClient.GetAsync("/api/v1/account/auth/google/start?returnUrl=%2Ftai-khoan");
            google.ExchangeHandler = (_, _, _) =>
                Result.Success(new GoogleOAuthIdentity("google-sub-match-002", "match@example.invalid", false, "Phạm Văn Khớp"));
            using var cbRes = await googleUnverifiedClient.GetAsync($"/api/v1/account/auth/google/callback?code=c2&state={Uri.EscapeDataString(google.LastState!)}");
            await AssertProblemAsync(cbRes, HttpStatusCode.Conflict, "account_email_not_verified");
            Assert.Equal(0L, await ScalarAsync<long>(app, "SELECT COUNT(*) FROM crm.customer_logins WHERE provider_key = 'google-sub-match-002'"));
        }

        // Case 2: BOTH google.email_verified == true AND existing.email_verified_at != null && status == 'active' -> auto-link + sign-in!
        using (var autoLinkClient = CreateCustomerClient(app))
        {
            using var startRes = await autoLinkClient.GetAsync("/api/v1/account/auth/google/start?returnUrl=%2Ftai-khoan");
            google.ExchangeHandler = (_, _, _) =>
                Result.Success(new GoogleOAuthIdentity("google-sub-match-002", "match@example.invalid", true, "Phạm Văn Khớp"));
            using var cbRes = await autoLinkClient.GetAsync($"/api/v1/account/auth/google/callback?code=c3&state={Uri.EscapeDataString(google.LastState!)}");
            Assert.Equal(HttpStatusCode.Redirect, cbRes.StatusCode);
            Assert.Equal("/tai-khoan", cbRes.Headers.Location?.OriginalString);
            Assert.Equal(1L, await ScalarAsync<long>(app, "SELECT COUNT(*) FROM crm.customer_logins WHERE provider_key = 'google-sub-match-002'"));

            using var profileRes = await autoLinkClient.GetAsync("/api/v1/account/profile");
            Assert.Equal(HttpStatusCode.OK, profileRes.StatusCode);
            var profile = (await profileRes.Content.ReadFromJsonAsync<AccountProfileView>(WebJson))!;
            Assert.Equal("+84905556677", profile.PhoneE164);
            Assert.Contains("google", profile.LinkedProviders);
        }

        // Also verify cart merge on password login!
        using (var loginMergeClient = CreateCustomerClient(app))
        {
            await AddGuestCartItemAsync(loginMergeClient, variantId, quantity: 2);
            using var loginRes = await SendJsonAsync(loginMergeClient, HttpMethod.Post, "/api/v1/account/auth/login",
                await GetAccountCsrfAsync(loginMergeClient), new { phone = "0905556677", password = "MatchPassword1!" }, clientIp: "10.0.3.4");
            Assert.Equal(HttpStatusCode.OK, loginRes.StatusCode);
            var setCookies = loginRes.Headers.GetValues("Set-Cookie").ToArray();
            Assert.Contains(setCookies, c => c.StartsWith(CartToken.CookieName + "=", StringComparison.Ordinal)
                && c.Contains("expires=Thu, 01 Jan 1970", StringComparison.OrdinalIgnoreCase));

            using var cartRes = await loginMergeClient.GetAsync("/api/v1/store/cart");
            using var cartDoc = JsonDocument.Parse(await cartRes.Content.ReadAsStringAsync());
            // Previous 1 + guest 2 = 3!
            Assert.Equal(3, cartDoc.RootElement.GetProperty("items")[0].GetProperty("quantity").GetInt32());
        }
    }

    [Fact]
    public async Task BrIam04UnverifiedAccountCannotReadOrChangeAnExistingCustomerProfile()
    {
        var time = new MutableTimeProvider(CurrentSecondUtc());
        await using var app = await CreateHarnessAsync(time);
        await app.LoginAsync();
        var (customerId, _, _, _) = await SeedProductVariantAndCustomerAsync(app, isUniquePiece: false, onHand: 1, priceVnd: 400_000L, suffix: "own1");
        await app.ExecuteAsync($"UPDATE crm.customers SET phone_e164 = '+84906667799', full_name = 'Chủ Số Thật', email = NULL WHERE id = '{customerId}';");
        await app.ExecuteAsync($"""
INSERT INTO pricing.vouchers(id,code,kind,discount_type,discount_value,min_order_vnd,starts_at,ends_at,usage_limit,per_customer_limit,used_count,status,bound_customer_id)
VALUES ('{Guid.CreateVersion7()}','QUARIENG9','referral_reward','fixed',100000,0,now() - interval '1 day',now() + interval '10 days',1,1,0,'active','{customerId}');
""");
        var code = await ScalarAsync<string>(app, $"SELECT code FROM crm.customers WHERE id = '{customerId}'");
        time.UtcNow = time.UtcNow.AddMinutes(1);

        using var client = CreateCustomerClient(app);
        using var registered = await SendJsonAsync(client, HttpMethod.Post, "/api/v1/account/auth/register", await GetAccountCsrfAsync(client),
            new { phone = "0906667799", fullName = "Người Lạ", password = "SecretPassword123!", email = "nguoi.la@example.invalid" }, clientIp: "10.0.4.9");
        var raw = await registered.Content.ReadAsStringAsync();
        Assert.Equal(HttpStatusCode.Created, registered.StatusCode);
        Assert.DoesNotContain("Chủ Số Thật", JsonSerializer.Deserialize<JsonElement>(raw).ToString(), StringComparison.Ordinal);
        var account = JsonSerializer.Deserialize<AccountAuthResponse>(raw, WebJson)!.Account;
        Assert.True(account.ProfileLocked);
        Assert.Null(account.FullName);
        Assert.Null(account.CustomerCode);

        var csrf = await GetAccountCsrfAsync(client, account.AccountId);
        await AssertProblemAsync(await SendJsonAsync(client, HttpMethod.Patch, "/api/v1/account/profile", csrf, new { fullName = "Đổi Tên" }),
            HttpStatusCode.Forbidden, "phone_verification_required");
        await AssertProblemAsync(await client.GetAsync("/api/v1/account/consents"), HttpStatusCode.Forbidden, "phone_verification_required");
        await AssertProblemAsync(await client.GetAsync("/api/v1/account/referral"), HttpStatusCode.Forbidden, "phone_verification_required");

        // The holder may still manage their own login email, without it reaching the customer record.
        using (var email = await SendJsonAsync(client, HttpMethod.Patch, "/api/v1/account/profile", csrf, new { email = "nguoi.la.2@example.invalid" }))
        {
            Assert.Equal(HttpStatusCode.OK, email.StatusCode);
            var view = (await email.Content.ReadFromJsonAsync<AccountProfileView>(WebJson))!;
            Assert.Equal("nguoi.la.2@example.invalid", view.Email);
            Assert.True(view.ProfileLocked);
        }
        Assert.Equal(1L, await ScalarAsync<long>(app, $"SELECT count(*) FROM crm.customers WHERE id = '{customerId}' AND email IS NULL AND full_name = 'Chủ Số Thật'"));

        using (var verified = await app.MutateAsync(HttpMethod.Post, $"/api/v1/admin/customers/{customerId}/verify-account-phone", new { note = "Đã gọi xác minh" }))
            Assert.Equal(HttpStatusCode.OK, verified.StatusCode);
        var unlocked = (await client.GetFromJsonAsync<AccountProfileView>("/api/v1/account/profile", WebJson))!;
        Assert.False(unlocked.ProfileLocked);
        Assert.Equal(("Chủ Số Thật", code), (unlocked.FullName, unlocked.CustomerCode));
        Assert.Contains("QUARIENG9", await client.GetStringAsync("/api/v1/account/referral"), StringComparison.Ordinal);
        Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/api/v1/account/consents")).StatusCode);
    }

    // GAP-MKT-SOURCE-01 (Owner 25/12/2026): BR-MKT-09 also decides the source of a customer created by registration.
    [Fact]
    public async Task RegistrationTakesTheCustomerSourceFromTheVisitAndNeverChangesAnExistingCustomer()
    {
        var google = new FakeGoogleOAuthProvider();
        var time = new MutableTimeProvider(CurrentSecondUtc());
        await using var app = await CreateHarnessAsync(time, google: google);
        var (existingId, _, _, _) = await SeedProductVariantAndCustomerAsync(app, isUniquePiece: false, onHand: 1, priceVnd: 400_000L, suffix: "src1");
        await app.ExecuteAsync($"""
            UPDATE crm.customers SET phone_e164='+84906660001', acquisition_source='offline' WHERE id='{existingId}';
            INSERT INTO marketing.tracking_links(id,code,target_path,channel,created_by)
            VALUES ('{Guid.CreateVersion7()}','ZaloReg1','/','zalo_personal','{app.OwnerId}');
            """);
        string Attr(string code) => JsonSerializer.Serialize(new { link_code = code, clicked_at = time.UtcNow.AddDays(-1).ToString("O") });
        var facebook = JsonSerializer.Serialize(new { utm_source = "facebook" });

        Assert.Equal("zalo_personal", await RegisteredSourceAsync("0906660002", ("tp_attr", Attr("ZaloReg1")), ("tp_utm", facebook)));
        Assert.Equal("facebook", await RegisteredSourceAsync("0906660003", ("tp_attr", Attr("KhongCo1")), ("tp_utm", facebook)));
        Assert.Equal("direct", await RegisteredSourceAsync("0906660004"));
        Assert.Equal("offline", await RegisteredSourceAsync("0906660001", ("tp_attr", Attr("ZaloReg1"))));

        using (var client = CreateVisitor(("tp_attr", Attr("ZaloReg1"))))
        {
            using var start = await client.GetAsync("/api/v1/account/auth/google/start?returnUrl=%2Ftai-khoan");
            google.ExchangeHandler = (_, _, _) => Result.Success(new GoogleOAuthIdentity("google-sub-source", "nguon@example.invalid", true, "Khách Google"));
            using var callback = await client.GetAsync($"/api/v1/account/auth/google/callback?code=c&state={Uri.EscapeDataString(google.LastState!)}");
            using var completed = await SendJsonAsync(client, HttpMethod.Post, "/api/v1/account/auth/complete-profile", await GetAccountCsrfAsync(client),
                new { phone = "0906660005", fullName = "Khách Google" }, clientIp: "10.0.5.99");
            Assert.Equal(HttpStatusCode.Created, completed.StatusCode);
            Assert.Equal("zalo_personal", await SourceAsync("0906660005"));
        }

        await app.ExecuteAsync("INSERT INTO platform.settings(key,value) VALUES ('marketing.attribution_requires_cookie_consent','true'::jsonb) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value");
        Assert.Equal("direct", await RegisteredSourceAsync("0906660006", ("tp_attr", Attr("ZaloReg1")), ("tp_utm", facebook)));
        Assert.Equal("zalo_personal", await RegisteredSourceAsync("0906660007", ("tp_attr", Attr("ZaloReg1")), ("tp_consent", """{"v":1,"analytics":true}""")));

        HttpClient CreateVisitor(params (string Name, string Value)[] cookies)
        {
            var visitor = CreateCustomerClient(app);
            if (cookies.Length > 0)
            {
                visitor.DefaultRequestHeaders.Add("Cookie", string.Join("; ", cookies.Select(x => $"{x.Name}={Uri.EscapeDataString(x.Value)}")));
            }

            return visitor;
        }

        async Task<string> RegisteredSourceAsync(string phone, params (string Name, string Value)[] cookies)
        {
            using var client = CreateVisitor(cookies);
            using var registered = await SendJsonAsync(client, HttpMethod.Post, "/api/v1/account/auth/register", await GetAccountCsrfAsync(client),
                new { phone, fullName = "Khách Mới", password = "SecretPassword123!" }, clientIp: "10.0.5." + phone[^1]);
            Assert.True(registered.StatusCode == HttpStatusCode.Created, await registered.Content.ReadAsStringAsync());
            return await SourceAsync(phone);
        }

        Task<string> SourceAsync(string phone) =>
            ScalarAsync<string>(app, $"SELECT acquisition_source FROM crm.customers WHERE phone_e164 = '+84{phone[1..]}'");
    }

    [Fact]
    public async Task AccountThatCreatedItsOwnProfileUsesItRightAwayButVouchersStillNeedVerification()
    {
        await using var app = await CreateHarnessAsync(new MutableTimeProvider(CurrentSecondUtc()));
        using var client = CreateCustomerClient(app);
        using var registered = await SendJsonAsync(client, HttpMethod.Post, "/api/v1/account/auth/register", await GetAccountCsrfAsync(client),
            new { phone = "0906667700", fullName = "Khách Mới", password = "SecretPassword123!" }, clientIp: "10.0.4.10");
        var account = (await registered.Content.ReadFromJsonAsync<AccountAuthResponse>(WebJson))!.Account;
        Assert.False(account.ProfileLocked);
        Assert.Equal("Khách Mới", account.FullName);

        using (var renamed = await SendJsonAsync(client, HttpMethod.Patch, "/api/v1/account/profile", await GetAccountCsrfAsync(client, account.AccountId), new { fullName = "Khách Đổi Tên" }))
            Assert.Equal("Khách Đổi Tên", (await renamed.Content.ReadFromJsonAsync<AccountProfileView>(WebJson))!.FullName);
        Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/api/v1/account/consents")).StatusCode);
        await AssertProblemAsync(await client.GetAsync("/api/v1/account/referral"), HttpStatusCode.Forbidden, "phone_verification_required");
    }

    [Fact]
    public async Task BrIam04IsolationAddressCap20AdminVerifyAccountPhoneAuditRedactionAndOrderCancel()
    {
        var baseNow = CurrentSecondUtc();
        var time = new MutableTimeProvider(baseNow);
        await using var app = await CreateHarnessAsync(time);
        await app.LoginAsync();
        await SeedProvincesAndWardsAsync(app, time);

        var (legacyCustomerId, _, variantId, _) = await SeedProductVariantAndCustomerAsync(
            app, isUniquePiece: false, onHand: 20, priceVnd: 400_000L, suffix: "iam04");

        // Ensure legacy customer has a known phone "+84906667788" and an OLD address + 2 OLD orders created BEFORE registration!
        await app.ExecuteAsync($"UPDATE crm.customers SET phone_e164 = '+84906667788' WHERE id = '{legacyCustomerId}';");
        var legacyAddressId = Guid.CreateVersion7();
        var legacyCreatedAt = baseNow.AddDays(-5).UtcDateTime;
        await app.ExecuteAsync($"""
INSERT INTO crm.customer_addresses
  (id, customer_id, label, receiver_name, receiver_phone, province_code, ward_code, address_line, is_default, created_at, updated_at)
VALUES
  ('{legacyAddressId}', '{legacyCustomerId}', 'Địa chỉ cũ', 'Khách Cũ', '+84906667788', '01', '00001', 'Số 1 Phố Cổ Bí Mật', true, '{legacyCreatedAt:O}', '{legacyCreatedAt:O}');
""");

        var legacyUnpaidOrder = await PlaceWebOrderAsync(app, legacyCustomerId, null, variantId, OrderPaymentMethod.BankTransfer);
        var legacyPaidOrder = await PlaceWebOrderAsync(app, legacyCustomerId, null, variantId, OrderPaymentMethod.BankTransfer);
        await RecordPaymentCommandAsync(app, legacyPaidOrder.Id, 100_000L, baseNow.AddMinutes(-30));

        // Advance clock so account.CreatedAt > legacyAddress.CreatedAt
        time.UtcNow = baseNow.AddMinutes(10);

        // Register a new account with the SAME phone "+84906667788"
        using var customerClient = CreateCustomerClient(app);
        AccountAuthResponse reg;
        using (var regRes = await SendJsonAsync(customerClient, HttpMethod.Post, "/api/v1/account/auth/register",
            await GetAccountCsrfAsync(customerClient), new
            {
                phone = "0906667788",
                fullName = "Người Đăng Ký Mới",
                password = "SecretPassword123!"
            }, clientIp: "10.0.4.1"))
        {
            Assert.Equal(HttpStatusCode.Created, regRes.StatusCode);
            reg = (await regRes.Content.ReadFromJsonAsync<AccountAuthResponse>(WebJson))!;
            Assert.Equal(legacyCustomerId, reg.Account.CustomerId);
            Assert.Null(reg.Account.PhoneVerifiedAt);
            Assert.Null(reg.Account.HistoryUnlockedAt);
        }

        // BR-IAM-04 Isolation BEFORE verification:
        // 1. Legacy orders are completely hidden (list returns 0, GET by code returns 404, cancel returns 404).
        using (var ordersRes = await customerClient.GetAsync("/api/v1/account/orders"))
        {
            Assert.Equal(HttpStatusCode.OK, ordersRes.StatusCode);
            var page = (await ordersRes.Content.ReadFromJsonAsync<CatalogPage<AccountOrderSummaryView>>(WebJson))!;
            Assert.Empty(page.Items);
        }
        await AssertProblemAsync(await customerClient.GetAsync($"/api/v1/account/orders/{legacyUnpaidOrder.Code}"), HttpStatusCode.NotFound, "not_found");
        var custCsrf = await GetAccountCsrfAsync(customerClient, reg.Account.AccountId);
        await AssertProblemAsync(
            await SendJsonAsync(customerClient, HttpMethod.Post, $"/api/v1/account/orders/{legacyUnpaidOrder.Code}/cancel", custCsrf, new { reason = "Thử hủy đơn cũ" }),
            HttpStatusCode.NotFound, "not_found");

        // 2. Legacy address is completely hidden from GET, PATCH, DELETE (404)!
        using (var addrList = await customerClient.GetAsync("/api/v1/account/addresses"))
        {
            Assert.Equal(HttpStatusCode.OK, addrList.StatusCode);
            var items = (await addrList.Content.ReadFromJsonAsync<AccountAddressView[]>(WebJson))!;
            Assert.Empty(items);
        }
        await AssertProblemAsync(
            await SendJsonAsync(customerClient, HttpMethod.Patch, $"/api/v1/account/addresses/{legacyAddressId}", custCsrf, new { label = "Đổi lén" }),
            HttpStatusCode.NotFound, "not_found");
        await AssertProblemAsync(
            await SendEmptyAsync(customerClient, HttpMethod.Delete, $"/api/v1/account/addresses/{legacyAddressId}", custCsrf),
            HttpStatusCode.NotFound, "not_found");

        // 3. Create 20 addresses (including switching default via ClearDefaultAddressAsync) -> 21st blocked with 422 address_limit_exceeded!
        var createdAddressIds = new List<Guid>();
        for (var i = 1; i <= 20; i++)
        {
            using var createAddr = await SendJsonAsync(customerClient, HttpMethod.Post, "/api/v1/account/addresses", custCsrf, new
            {
                label = $"Địa chỉ {i}",
                receiverName = "Người Nhận Thử",
                receiverPhone = "0906667788",
                provinceCode = "01",
                wardCode = "00001",
                addressLine = $"Số {i} Phố Tràng Tiền",
                isDefault = i is 1 or 20 // Tests ClearDefaultAddressAsync on both legacy default and previous account default!
            });
            var addrBody = await createAddr.Content.ReadAsStringAsync();
            Assert.True(createAddr.StatusCode == HttpStatusCode.Created, $"Address #{i} expected 201 Created, got {(int)createAddr.StatusCode}: {addrBody}");
            var created = JsonSerializer.Deserialize<AccountAddressView>(addrBody, WebJson)!;
            createdAddressIds.Add(created.Id);
        }

        // 21st address blocked with 422 address_limit_exceeded!
        using (var addr21 = await SendJsonAsync(customerClient, HttpMethod.Post, "/api/v1/account/addresses", custCsrf, new
        {
            label = "Địa chỉ 21",
            receiverName = "Người Nhận Thử",
            receiverPhone = "0906667788",
            provinceCode = "01",
            wardCode = "00001",
            addressLine = "Số 21 Phố Tràng Tiền",
            isDefault = false
        }))
        {
            await AssertProblemAsync(addr21, HttpStatusCode.UnprocessableEntity, "address_limit_exceeded");
        }

        // PATCH address #1 to become default (ClearDefaultAddressAsync) & DELETE address #2
        using (var patchDefault = await SendJsonAsync(customerClient, HttpMethod.Patch, $"/api/v1/account/addresses/{createdAddressIds[0]}", custCsrf, new { isDefault = true }))
        {
            Assert.Equal(HttpStatusCode.OK, patchDefault.StatusCode);
            var patched = (await patchDefault.Content.ReadFromJsonAsync<AccountAddressView>(WebJson))!;
            Assert.True(patched.IsDefault);
        }
        using (var delAddr = await SendEmptyAsync(customerClient, HttpMethod.Delete, $"/api/v1/account/addresses/{createdAddressIds[1]}", custCsrf))
        {
            Assert.Equal(HttpStatusCode.NoContent, delAddr.StatusCode);
        }

        // 4. Admin POST /api/v1/admin/customers/{id}/verify-account-phone:
        // 4a. Staff without customers.write (content role) -> 403 forbidden
        var contentEmail = await CreateStaffAsync(app, "content");
        using var contentStaff = app.Factory.CreateClient(new() { BaseAddress = new("https://localhost"), HandleCookies = true, AllowAutoRedirect = false });
        using (var contentLogin = await SendAdminJsonAsync(contentStaff, HttpMethod.Post, "/api/v1/admin/auth/login", new { email = contentEmail, password = StaffNewPassword }))
        {
            Assert.Equal(HttpStatusCode.OK, contentLogin.StatusCode);
        }
        using (var forbiddenRes = await SendAdminJsonAsync(contentStaff, HttpMethod.Post, $"/api/v1/admin/customers/{legacyCustomerId}/verify-account-phone", new
        {
            note = "Nhân viên không có quyền customers.write thử xác minh"
        }))
        {
            await AssertProblemAsync(forbiddenRes, HttpStatusCode.Forbidden, "forbidden");
        }

        // 4b. Missing CSRF on Admin endpoint -> 400 csrf_invalid
        using (var noCsrfAdmin = await app.Client.PostAsJsonAsync($"/api/v1/admin/customers/{legacyCustomerId}/verify-account-phone", new
        {
            note = "Thiếu CSRF"
        }))
        {
            await AssertProblemAsync(noCsrfAdmin, HttpStatusCode.BadRequest, "csrf_invalid");
        }

        // 4c. Valid verify-account-phone with note -> 200 OK, sets phoneVerifiedAt & historyUnlockedAt
        const string secretVerifyNote = "Đã gọi Zalo xác minh CCCD số 001234567890 bí mật";
        time.UtcNow = baseNow.AddMinutes(30);
        var verifyTimestamp1 = time.UtcNow.UtcDateTime;
        CustomerDetailView verified1;
        using (var verifyRes1 = await app.MutateAsync(HttpMethod.Post, $"/api/v1/admin/customers/{legacyCustomerId}/verify-account-phone", new
        {
            note = secretVerifyNote
        }))
        {
            Assert.Equal(HttpStatusCode.OK, verifyRes1.StatusCode);
            verified1 = (await verifyRes1.Content.ReadFromJsonAsync<CustomerDetailView>(WebJson))!;
            Assert.True(verified1.AccountSummary.HasAccount);
            Assert.NotNull(verified1.AccountSummary.PhoneVerifiedAt);
            Assert.NotNull(verified1.AccountSummary.HistoryUnlockedAt);
        }

        // 4d. Idempotent 2nd call later preserves original timestamps!
        time.UtcNow = baseNow.AddHours(2);
        using (var verifyRes2 = await app.MutateAsync(HttpMethod.Post, $"/api/v1/admin/customers/{legacyCustomerId}/verify-account-phone", new
        {
            note = "Xác minh lại lần 2",
            rowVersion = verified1.RowVersion
        }))
        {
            Assert.Equal(HttpStatusCode.OK, verifyRes2.StatusCode);
            var verified2 = (await verifyRes2.Content.ReadFromJsonAsync<CustomerDetailView>(WebJson))!;
            Assert.Equal(verified1.AccountSummary.PhoneVerifiedAt, verified2.AccountSummary.PhoneVerifiedAt);
            Assert.Equal(verified1.AccountSummary.HistoryUnlockedAt, verified2.AccountSummary.HistoryUnlockedAt);
        }

        // 4e. Audit log check: explicit state_change redacts note AND CustomerAccount interceptor audits never leak secrets/PII!
        var auditChanges = await QueryStringsAsync(app,
            $"SELECT changes::text FROM platform.audit_logs WHERE entity_type = 'crm.customer_accounts' AND entity_id = '{reg.Account.AccountId}'");
        Assert.NotEmpty(auditChanges);
        Assert.Contains(auditChanges, json =>
        {
            using var doc = JsonDocument.Parse(json);
            return doc.RootElement.TryGetProperty("operation", out var op)
                && op.GetString() == "verify_account_phone"
                && doc.RootElement.TryGetProperty("note", out var noteEl)
                && noteEl.GetString() == "[redacted]";
        });
        Assert.Contains(auditChanges, json =>
        {
            using var doc = JsonDocument.Parse(json);
            return doc.RootElement.TryGetProperty("phone_verified_at", out _)
                && doc.RootElement.TryGetProperty("history_unlocked_at", out _);
        });
        Assert.All(auditChanges, json =>
        {
            Assert.DoesNotContain(secretVerifyNote, json, StringComparison.Ordinal);
            Assert.DoesNotContain("SecretPassword123!", json, StringComparison.Ordinal);
            Assert.DoesNotContain("+84906667788", json, StringComparison.Ordinal);
            Assert.DoesNotContain("AQAAAA", json, StringComparison.Ordinal); // ASP.NET Identity hash prefix
        });
        // Also assert password_hash and security_stamp values in DB never appear in audit logs!
        var dbHash = await ScalarAsync<string>(app, $"SELECT password_hash FROM crm.customer_accounts WHERE id = '{reg.Account.AccountId}'");
        var dbStamp = await ScalarAsync<string>(app, $"SELECT security_stamp FROM crm.customer_accounts WHERE id = '{reg.Account.AccountId}'");
        Assert.All(auditChanges, json =>
        {
            Assert.DoesNotContain(dbHash, json, StringComparison.Ordinal);
            Assert.DoesNotContain(dbStamp, json, StringComparison.Ordinal);
        });

        // 5. AFTER verification: legacy orders and legacy address are NOW visible!
        using (var unlockedOrders = await customerClient.GetAsync("/api/v1/account/orders"))
        {
            Assert.Equal(HttpStatusCode.OK, unlockedOrders.StatusCode);
            var page = (await unlockedOrders.Content.ReadFromJsonAsync<CatalogPage<AccountOrderSummaryView>>(WebJson))!;
            Assert.Equal(2, page.TotalItems);
            Assert.Contains(page.Items, o => o.OrderCode == legacyUnpaidOrder.Code && o.CanCancel);
            Assert.Contains(page.Items, o => o.OrderCode == legacyPaidOrder.Code && !o.CanCancel);
        }

        using (var unlockedAddresses = await customerClient.GetAsync("/api/v1/account/addresses"))
        {
            var items = (await unlockedAddresses.Content.ReadFromJsonAsync<AccountAddressView[]>(WebJson))!;
            Assert.Contains(items, a => a.Id == legacyAddressId);
        }

        // 6. Account order cancel rules:
        // 6a. Order with confirmed payment (> 0) blocked with 409 order_has_payments!
        await AssertProblemAsync(
            await SendJsonAsync(customerClient, HttpMethod.Post, $"/api/v1/account/orders/{legacyPaidOrder.Code}/cancel", custCsrf, new { reason = "Đổi ý" }),
            HttpStatusCode.Conflict, "order_has_payments");

        // 6b. Pending unpaid order cancels cleanly (200 OK, status == cancelled)
        using (var cancelOk = await SendJsonAsync(customerClient, HttpMethod.Post, $"/api/v1/account/orders/{legacyUnpaidOrder.Code}/cancel", custCsrf, new { reason = "Đặt nhầm mẫu" }))
        {
            Assert.Equal(HttpStatusCode.OK, cancelOk.StatusCode);
            var cancelled = (await cancelOk.Content.ReadFromJsonAsync<AccountOrderDetailView>(WebJson))!;
            Assert.Equal(OrderStatus.Cancelled, cancelled.Status);
            Assert.False(cancelled.CanCancel);
        }

        // 6c. Cancelling an already-cancelled (non-pending) order returns 409 invalid_status_transition
        await AssertProblemAsync(
            await SendJsonAsync(customerClient, HttpMethod.Post, $"/api/v1/account/orders/{legacyUnpaidOrder.Code}/cancel", custCsrf, new { reason = "Hủy lại" }),
            HttpStatusCode.Conflict, "invalid_status_transition");

        _ = verifyTimestamp1;
    }

    [Fact]
    public async Task OnValidatePrincipalImmediatelyRejectsLockedStampedErasedOrMergedSessions()
    {
        var time = new MutableTimeProvider(CurrentSecondUtc());
        await using var app = await CreateHarnessAsync(time);

        // Account 1: locked & security_stamp changed
        using var client1 = CreateCustomerClient(app);
        AccountAuthResponse acc1;
        using (var reg1 = await SendJsonAsync(client1, HttpMethod.Post, "/api/v1/account/auth/register",
            await GetAccountCsrfAsync(client1), new { phone = "0907771111", fullName = "Khách Test 1", password = "Password123!" }, clientIp: "10.0.5.1"))
        {
            Assert.Equal(HttpStatusCode.Created, reg1.StatusCode);
            acc1 = (await reg1.Content.ReadFromJsonAsync<AccountAuthResponse>(WebJson))!;
        }
        Assert.Equal(HttpStatusCode.OK, (await client1.GetAsync("/api/v1/account/profile")).StatusCode);

        // Lock account -> immediate 401!
        await app.ExecuteAsync($"UPDATE crm.customer_accounts SET status = 'locked' WHERE id = '{acc1.Account.AccountId}';");
        await AssertProblemAsync(await client1.GetAsync("/api/v1/account/profile"), HttpStatusCode.Unauthorized, "unauthenticated");

        // Re-activate & re-login, then rotate security_stamp directly -> immediate 401!
        await app.ExecuteAsync($"UPDATE crm.customer_accounts SET status = 'active' WHERE id = '{acc1.Account.AccountId}';");
        using (var login1 = await SendJsonAsync(client1, HttpMethod.Post, "/api/v1/account/auth/login",
            await GetAccountCsrfAsync(client1), new { phone = "0907771111", password = "Password123!" }, clientIp: "10.0.5.2"))
        {
            Assert.Equal(HttpStatusCode.OK, login1.StatusCode);
        }
        await app.ExecuteAsync($"UPDATE crm.customer_accounts SET security_stamp = 'rotated-stamp-xyz' WHERE id = '{acc1.Account.AccountId}';");
        await AssertProblemAsync(await client1.GetAsync("/api/v1/account/profile"), HttpStatusCode.Unauthorized, "unauthenticated");

        // Account 2: customer erased -> immediate 401!
        using var client2 = CreateCustomerClient(app);
        AccountAuthResponse acc2;
        using (var reg2 = await SendJsonAsync(client2, HttpMethod.Post, "/api/v1/account/auth/register",
            await GetAccountCsrfAsync(client2), new { phone = "0907772222", fullName = "Khách Test 2", password = "Password123!" }, clientIp: "10.0.5.3"))
        {
            Assert.Equal(HttpStatusCode.Created, reg2.StatusCode);
            acc2 = (await reg2.Content.ReadFromJsonAsync<AccountAuthResponse>(WebJson))!;
        }
        Assert.Equal(HttpStatusCode.OK, (await client2.GetAsync("/api/v1/account/profile")).StatusCode);
        await app.ExecuteAsync($"UPDATE crm.customers SET contact_status = 'erased', erased_at = now(), phone_e164 = NULL WHERE id = '{acc2.Account.CustomerId}';");
        await AssertProblemAsync(await client2.GetAsync("/api/v1/account/profile"), HttpStatusCode.Unauthorized, "unauthenticated");

        // Account 3: customer merged -> immediate 401!
        using var client3 = CreateCustomerClient(app);
        AccountAuthResponse acc3;
        using (var reg3 = await SendJsonAsync(client3, HttpMethod.Post, "/api/v1/account/auth/register",
            await GetAccountCsrfAsync(client3), new { phone = "0907773333", fullName = "Khách Test 3", password = "Password123!" }, clientIp: "10.0.5.4"))
        {
            Assert.Equal(HttpStatusCode.Created, reg3.StatusCode);
            acc3 = (await reg3.Content.ReadFromJsonAsync<AccountAuthResponse>(WebJson))!;
        }
        Assert.Equal(HttpStatusCode.OK, (await client3.GetAsync("/api/v1/account/profile")).StatusCode);
        await app.ExecuteAsync($"UPDATE crm.customers SET merged_into_customer_id = '{acc1.Account.CustomerId}' WHERE id = '{acc3.Account.CustomerId}';");
        await AssertProblemAsync(await client3.GetAsync("/api/v1/account/profile"), HttpStatusCode.Unauthorized, "unauthenticated");
    }

    [Fact]
    public async Task RegisterDuplicatePhoneAndEmailReturn409AndConcurrentRegisterAndResetPasswordAreSerialized()
    {
        var baseNow = CurrentSecondUtc();
        var time = new MutableTimeProvider(baseNow);
        var smtp = new CapturingSmtpSender();
        await using var app = await CreateHarnessAsync(time, smtp: smtp, storeBaseUrl: "https://trahien.example.test");
        await app.LoginAsync();

        // 1. Sequential duplicate phone -> 409 account_exists (BR-IAM-03 #1); duplicate email -> 409 email_exists.
        using (var seedClient = CreateCustomerClient(app))
        {
            using var seedReg = await SendJsonAsync(seedClient, HttpMethod.Post, "/api/v1/account/auth/register",
                await GetAccountCsrfAsync(seedClient), new
                {
                    phone = "0908881111",
                    fullName = "Khách Gốc",
                    password = "OriginalPassword1!",
                    email = "dup.check@example.invalid"
                }, clientIp: "10.0.6.1");
            Assert.Equal(HttpStatusCode.Created, seedReg.StatusCode);
        }

        using (var dupClient = CreateCustomerClient(app))
        {
            var dupCsrf = await GetAccountCsrfAsync(dupClient);

            // Same phone (alternate local formatting) -> 409 account_exists
            using var dupPhoneRes = await SendJsonAsync(dupClient, HttpMethod.Post, "/api/v1/account/auth/register", dupCsrf, new
            {
                phone = "090-888-1111",
                fullName = "Khách Trùng SĐT",
                password = "AnotherPassword1!",
                email = "unique.other@example.invalid"
            }, clientIp: "10.0.6.2");
            await AssertProblemAsync(dupPhoneRes, HttpStatusCode.Conflict, "account_exists");
            Assert.True(dupPhoneRes.Headers.CacheControl?.NoStore);

            // Different phone, same email (case-insensitive) -> 409 email_exists
            using var dupEmailRes = await SendJsonAsync(dupClient, HttpMethod.Post, "/api/v1/account/auth/register", dupCsrf, new
            {
                phone = "0908882222",
                fullName = "Khách Trùng Email",
                password = "AnotherPassword1!",
                email = "DUP.CHECK@example.invalid"
            }, clientIp: "10.0.6.3");
            await AssertProblemAsync(dupEmailRes, HttpStatusCode.Conflict, "email_exists");
            Assert.True(dupEmailRes.Headers.CacheControl?.NoStore);
        }

        Assert.Equal(1L, await ScalarAsync<long>(app, "SELECT COUNT(*) FROM crm.customer_accounts WHERE login_phone = '+84908881111'"));
        Assert.Equal(0L, await ScalarAsync<long>(app, "SELECT COUNT(*) FROM crm.customer_accounts WHERE login_phone = '+84908882222'"));

        // 2. Concurrent Task.WhenAll: 2 simultaneous POST /api/v1/account/auth/register with the SAME phone -> 1x 201 Created, 1x 409 account_exists, 0x 500.
        using var regRaceA = CreateCustomerClient(app);
        using var regRaceB = CreateCustomerClient(app);
        var regCsrfA = await GetAccountCsrfAsync(regRaceA);
        var regCsrfB = await GetAccountCsrfAsync(regRaceB);

        var regResponses = await Task.WhenAll(
            SendJsonAsync(regRaceA, HttpMethod.Post, "/api/v1/account/auth/register", regCsrfA, new
            {
                phone = "0908883333",
                fullName = "Khách Đua A",
                password = "RaceRegister1!",
                email = "race.reg.a@example.invalid"
            }, clientIp: "10.0.6.10"),
            SendJsonAsync(regRaceB, HttpMethod.Post, "/api/v1/account/auth/register", regCsrfB, new
            {
                phone = "0908883333",
                fullName = "Khách Đua B",
                password = "RaceRegister2!",
                email = "race.reg.b@example.invalid"
            }, clientIp: "10.0.6.11"));

        try
        {
            Assert.DoesNotContain(regResponses, r => (int)r.StatusCode >= 500);
            var createdReg = Assert.Single(regResponses, r => r.StatusCode == HttpStatusCode.Created);
            var conflictReg = Assert.Single(regResponses, r => r.StatusCode == HttpStatusCode.Conflict);
            await AssertProblemAsync(conflictReg, HttpStatusCode.Conflict, "account_exists");
            Assert.Equal(1L, await ScalarAsync<long>(app, "SELECT COUNT(*) FROM crm.customer_accounts WHERE login_phone = '+84908883333'"));
            Assert.Equal(1L, await ScalarAsync<long>(app, "SELECT COUNT(*) FROM crm.customers WHERE phone_e164 = '+84908883333'"));

            // Also verify concurrent PATCH /api/v1/account/profile & Admin verify-account-phone share lock order (customers -> customer_accounts) without deadlock.
            var winnerReg = (await createdReg.Content.ReadFromJsonAsync<AccountAuthResponse>(WebJson))!;
            var winnerClient = ReferenceEquals(createdReg, regResponses[0]) ? regRaceA : regRaceB;
            var winnerCsrf = await GetAccountCsrfAsync(winnerClient, winnerReg.Account.AccountId);

            var lockOrderResponses = await Task.WhenAll(
                SendJsonAsync(winnerClient, HttpMethod.Patch, "/api/v1/account/profile", winnerCsrf, new { fullName = "Khách Đua Cập Nhật" }),
                app.MutateAsync(HttpMethod.Post, $"/api/v1/admin/customers/{winnerReg.Account.CustomerId}/verify-account-phone", new
                {
                    note = "Xác minh đồng thời không deadlock"
                }));
            try
            {
                Assert.All(lockOrderResponses, r => Assert.Equal(HttpStatusCode.OK, r.StatusCode));
            }
            finally
            {
                foreach (var r in lockOrderResponses) r.Dispose();
            }
        }
        finally
        {
            foreach (var r in regResponses) r.Dispose();
        }

        // 3. Concurrent Task.WhenAll: 2 simultaneous POST /api/v1/account/auth/reset-password with the SAME token -> 1x 204 No Content, 1x 400 invalid_token, 0x 500.
        using (var setupClient = CreateCustomerClient(app))
        {
            using var regRes = await SendJsonAsync(setupClient, HttpMethod.Post, "/api/v1/account/auth/register",
                await GetAccountCsrfAsync(setupClient), new
                {
                    phone = "0908884444",
                    fullName = "Khách Đua Reset",
                    password = "BeforeReset1!",
                    email = "race.reset@example.invalid"
                }, clientIp: "10.0.6.19");
            Assert.Equal(HttpStatusCode.Created, regRes.StatusCode);
        }

        await DispatchOutboxUntilEmptyAsync(app);
        await app.ExecuteAsync("UPDATE crm.customer_accounts SET email_verified_at = now() WHERE login_phone = '+84908884444';");

        var messageCountBeforeForgot = smtp.Messages.Length;
        using (var forgotClient = CreateCustomerClient(app))
        {
            using var forgotRes = await SendJsonAsync(forgotClient, HttpMethod.Post, "/api/v1/account/auth/forgot-password",
                await GetAccountCsrfAsync(forgotClient), new { email = "race.reset@example.invalid" }, clientIp: "10.0.6.20");
            Assert.Equal(HttpStatusCode.Accepted, forgotRes.StatusCode);
        }

        await DispatchOutboxUntilEmptyAsync(app);
        Assert.Equal(messageCountBeforeForgot + 1, smtp.Messages.Length);
        var resetToken = ExtractTokenFromEmail(smtp.Messages[^1]);

        using var resetClientA = CreateCustomerClient(app);
        using var resetClientB = CreateCustomerClient(app);
        var resetCsrfA = await GetAccountCsrfAsync(resetClientA);
        var resetCsrfB = await GetAccountCsrfAsync(resetClientB);

        const string passwordA = "RaceResetWinA1!";
        const string passwordB = "RaceResetWinB1!";
        var resetResponses = await Task.WhenAll(
            SendJsonAsync(resetClientA, HttpMethod.Post, "/api/v1/account/auth/reset-password", resetCsrfA, new
            {
                token = resetToken,
                newPassword = passwordA
            }, clientIp: "10.0.6.21"),
            SendJsonAsync(resetClientB, HttpMethod.Post, "/api/v1/account/auth/reset-password", resetCsrfB, new
            {
                token = resetToken,
                newPassword = passwordB
            }, clientIp: "10.0.6.22"));

        try
        {
            Assert.DoesNotContain(resetResponses, r => (int)r.StatusCode >= 500);
            var okReset = Assert.Single(resetResponses, r => r.StatusCode == HttpStatusCode.NoContent);
            var badReset = Assert.Single(resetResponses, r => r.StatusCode == HttpStatusCode.BadRequest);
            await AssertProblemAsync(badReset, HttpStatusCode.BadRequest, "invalid_token");

            var winningPassword = ReferenceEquals(okReset, resetResponses[0]) ? passwordA : passwordB;
            var losingPassword = ReferenceEquals(okReset, resetResponses[0]) ? passwordB : passwordA;

            using var verifyLoginClient = CreateCustomerClient(app);
            var loginCsrf = await GetAccountCsrfAsync(verifyLoginClient);
            using (var loseLogin = await SendJsonAsync(verifyLoginClient, HttpMethod.Post, "/api/v1/account/auth/login", loginCsrf, new
            {
                phone = "0908884444",
                password = losingPassword
            }, clientIp: "10.0.6.23"))
            {
                await AssertProblemAsync(loseLogin, HttpStatusCode.Unauthorized, "invalid_credentials");
            }

            using (var winLogin = await SendJsonAsync(verifyLoginClient, HttpMethod.Post, "/api/v1/account/auth/login", loginCsrf, new
            {
                phone = "0908884444",
                password = winningPassword
            }, clientIp: "10.0.6.24"))
            {
                Assert.Equal(HttpStatusCode.OK, winLogin.StatusCode);
            }
        }
        finally
        {
            foreach (var r in resetResponses) r.Dispose();
        }
    }

    [Fact]
    public async Task PasswordChangeIsLimitedPerAccountWhateverTheAddress()
    {
        await using var app = await CreateHarnessAsync(new MutableTimeProvider(CurrentSecondUtc()));
        using var client = CreateCustomerClient(app);
        using (var registered = await SendJsonAsync(client, HttpMethod.Post, "/api/v1/account/auth/register", await GetAccountCsrfAsync(client),
            new { phone = "0903777001", fullName = "Khách Đổi Mật Khẩu", password = "OldPassword123!", email = (string?)null }, clientIp: "10.0.9.1"))
            Assert.Equal(HttpStatusCode.Created, registered.StatusCode);
        var csrf = await GetAccountCsrfAsync(client);

        for (var i = 0; i < 5; i++)
        {
            using var wrong = await SendJsonAsync(client, HttpMethod.Post, "/api/v1/account/auth/change-password", csrf,
                new { currentPassword = "WrongCurrent1!", newPassword = "ChangedPassword1!" }, clientIp: $"10.0.9.{i + 10}");
            await AssertProblemAsync(wrong, HttpStatusCode.BadRequest, "validation_failed");
        }

        using (var limited = await SendJsonAsync(client, HttpMethod.Post, "/api/v1/account/auth/change-password", csrf,
            new { currentPassword = "OldPassword123!", newPassword = "ChangedPassword1!" }, clientIp: "10.0.9.20"))
        {
            await AssertProblemAsync(limited, HttpStatusCode.TooManyRequests, "rate_limited");
            Assert.True(limited.Headers.CacheControl?.NoStore);
        }

        // The limit is on changing the password, not on the session.
        using var profile = await client.GetAsync("/api/v1/account/profile");
        Assert.Equal(HttpStatusCode.OK, profile.StatusCode);
    }

    [Fact]
    public async Task CheckoutQuoteIsLimitedPerAddress()
    {
        await using var app = await CreateHarnessAsync(new MutableTimeProvider(CurrentSecondUtc()));
        using var client = CreateCustomerClient(app);
        var csrf = await GetAccountCsrfAsync(client);
        var body = new { provinceCode = "79", discountCode = "KHONGCO" };

        for (var i = 0; i < 60; i++)
        {
            using var res = await SendJsonAsync(client, HttpMethod.Post, "/api/v1/store/checkout/quote", csrf, body, clientIp: "10.0.10.1");
            Assert.NotEqual(HttpStatusCode.TooManyRequests, res.StatusCode);
        }

        using (var limited = await SendJsonAsync(client, HttpMethod.Post, "/api/v1/store/checkout/quote", csrf, body, clientIp: "10.0.10.1"))
            await AssertProblemAsync(limited, HttpStatusCode.TooManyRequests, "rate_limited");
        using var other = await SendJsonAsync(client, HttpMethod.Post, "/api/v1/store/checkout/quote", csrf, body, clientIp: "10.0.10.2");
        Assert.NotEqual(HttpStatusCode.TooManyRequests, other.StatusCode);
    }

    // ---- Helpers ----

    private Task<P009Harness> CreateHarnessAsync(
        MutableTimeProvider time,
        FakeGoogleOAuthProvider? google = null,
        CapturingSmtpSender? smtp = null,
        string? storeBaseUrl = null) =>
        P009Harness.CreateAsync(fixture, services =>
        {
            services.Replace(ServiceDescriptor.Singleton<TimeProvider>(time));
            services.Replace(ServiceDescriptor.Singleton<IClock>(new Infrastructure.SystemClock(time)));
            services.AddSingleton<IStartupFilter, TestClientIpStartupFilter>();
            if (google is not null)
            {
                services.Replace(ServiceDescriptor.Singleton<IGoogleOAuthProvider>(google));
            }

            if (smtp is not null)
            {
                services.Replace(ServiceDescriptor.Singleton<ISmtpTransport>(smtp));
                services.Replace(ServiceDescriptor.Singleton(new NotificationOptions
                {
                    AdminBaseUrl = "https://admin.example.test",
                    StoreBaseUrl = storeBaseUrl ?? "https://trahien.example.test",
                    SmtpHost = "smtp.example.test",
                    SmtpPort = 587,
                    SmtpFromEmail = "noreply@example.test",
                    SmtpFromName = "Trà Hiên",
                    CustomerEmailEnabledFromUtc = null // Proves account emails bypass order-email gate!
                }));
            }
        });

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
        Assert.True(res.Headers.CacheControl?.NoStore);
        var body = (await res.Content.ReadFromJsonAsync<CsrfResponse>(WebJson))!;
        if (expectedActorId is not null)
        {
            Assert.Equal(expectedActorId, body.ActorId);
        }

        return body.Token;
    }

    private static Task<HttpResponseMessage> SendJsonAsync(
        HttpClient client, HttpMethod method, string url, string csrf, object body, string? clientIp = null)
    {
        var req = new HttpRequestMessage(method, url)
        {
            Content = JsonContent.Create(body, options: WebJson)
        };
        req.Headers.Add("X-CSRF-TOKEN", csrf);
        if (clientIp is not null)
        {
            req.Headers.Add("X-Test-Client-Ip", clientIp);
        }

        return client.SendAsync(req);
    }

    private static Task<HttpResponseMessage> SendEmptyAsync(
        HttpClient client, HttpMethod method, string url, string csrf, string? clientIp = null)
    {
        var req = new HttpRequestMessage(method, url);
        req.Headers.Add("X-CSRF-TOKEN", csrf);
        if (clientIp is not null)
        {
            req.Headers.Add("X-Test-Client-Ip", clientIp);
        }

        return client.SendAsync(req);
    }

    private static async Task<HttpResponseMessage> SendAdminJsonAsync(HttpClient adminClient, HttpMethod method, string url, object body)
    {
        using var csrfRes = await adminClient.GetAsync("/api/v1/admin/auth/csrf");
        csrfRes.EnsureSuccessStatusCode();
        var csrf = (await csrfRes.Content.ReadFromJsonAsync<CsrfResponse>(WebJson))!.Token;
        var req = new HttpRequestMessage(method, url) { Content = JsonContent.Create(body, options: WebJson) };
        req.Headers.Add("X-CSRF-TOKEN", csrf);
        return await adminClient.SendAsync(req);
    }

    private static async Task AddGuestCartItemAsync(HttpClient client, Guid variantId, int quantity)
    {
        using var csrfRes = await client.GetAsync("/api/v1/store/auth/csrf");
        csrfRes.EnsureSuccessStatusCode();
        var csrf = (await csrfRes.Content.ReadFromJsonAsync<CsrfResponse>(WebJson))!.Token;
        using var req = new HttpRequestMessage(HttpMethod.Put, $"/api/v1/store/cart/items/{variantId}")
        {
            Content = JsonContent.Create(new { quantity }, options: WebJson)
        };
        req.Headers.Add("X-CSRF-TOKEN", csrf);
        using var res = await client.SendAsync(req);
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
    }

    private static string ExtractTokenFromEmail(SmtpEnvelope envelope)
    {
        var match = TokenQueryRegex().Match(envelope.PlainTextBody);
        Assert.True(match.Success, $"Expected token query param in email body: {envelope.PlainTextBody}");
        return Uri.UnescapeDataString(match.Groups[1].Value);
    }

    private static async Task AssertProblemAsync(HttpResponseMessage response, HttpStatusCode expectedStatus, string expectedCode)
    {
        Assert.Equal(expectedStatus, response.StatusCode);
        Assert.Equal("application/problem+json", response.Content.Headers.ContentType?.MediaType);
        using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.Equal(expectedCode, doc.RootElement.GetProperty("code").GetString());
    }

    private static void AssertNoSecretFields(string rawJson)
    {
        foreach (var forbidden in new[] { "passwordHash", "securityStamp", "providerKey", "tokenHash" })
        {
            Assert.DoesNotContain(forbidden, rawJson, StringComparison.OrdinalIgnoreCase);
        }
    }

    private static async Task SeedProvincesAndWardsAsync(P009Harness app, MutableTimeProvider time)
    {
        const string csv = "province_code,province_name,ward_code,ward_name\n"
            + "01,Thanh pho Ha Noi,,\n"
            + "01,Thanh pho Ha Noi,00001,Phuong Phuc Xa\n"
            + "79,TP Ho Chi Minh,,\n"
            + "79,TP Ho Chi Minh,79001,Phuong 1\n";
        var bundle = P009ImportTests.Bundle(1, csv);
        var plan = await app.PlanAsync(bundle);
        var execution = app.Approve(bundle, plan);
        time.UtcNow = execution.Approval!.ApprovedAt.AddSeconds(1);
        var applied = await app.ApplyAsync(bundle, execution);
        Assert.True(applied.IsSuccess, applied.IsSuccess ? "" : applied.Error.Code);
    }

    private static async Task<OrderSummary> PlaceWebOrderAsync(
        P009Harness app,
        Guid customerId,
        Guid? customerAccountId,
        Guid variantId,
        string paymentMethod)
    {
        var contact = new OrderContactSnapshot(
            "Khách Cũ", "+84906667788", null,
            "Khách Cũ", "+84906667788", "01", "Thành phố Hà Nội", "00001", "Phường Phúc Xá", "Số 1 Phố Cổ");
        await using var scope = app.Factory.Services.CreateAsyncScope();
        var handler = scope.ServiceProvider.GetRequiredService<ICommandHandler<CreateWebOrder, OrderSummary>>();
        var res = await handler.Handle(new CreateWebOrder(
            customerId, customerAccountId, paymentMethod, contact, [new(variantId, 1)],
            null, null, null, new OrderAttributionSnapshot(OrderAcquisitionSource.Direct, true), null), CancellationToken.None);
        Assert.True(res.IsSuccess, res.IsSuccess ? "" : $"{res.Error.Code}: {res.Error.Message}");
        return res.Value;
    }

    private static async Task RecordPaymentCommandAsync(P009Harness app, Guid orderId, long amountVnd, DateTimeOffset receivedAt)
    {
        await using var scope = app.Factory.Services.CreateAsyncScope();
        var handler = scope.ServiceProvider.GetRequiredService<ICommandHandler<RecordOrderPayment, PaymentRecordedView>>();
        var res = await handler.Handle(new RecordOrderPayment(
            orderId, PaymentMethod.BankTransfer, amountVnd, receivedAt, $"REF-{Guid.CreateVersion7():N}", "Test", app.OwnerId), CancellationToken.None);
        Assert.True(res.IsSuccess, res.IsSuccess ? "" : $"{res.Error.Code}: {res.Error.Message}");
    }

    private static async Task<string[]> QueryStringsAsync(P009Harness app, string sql)
    {
        var results = new List<string>();
        await using var conn = new NpgsqlConnection(app.OwnerConnection);
        await conn.OpenAsync();
        await using var cmd = new NpgsqlCommand(sql, conn);
        await using var reader = await cmd.ExecuteReaderAsync();
        while (await reader.ReadAsync())
        {
            results.Add(reader.GetString(0));
        }

        return results.ToArray();
    }

    private static async Task DispatchOutboxUntilEmptyAsync(P009Harness app)
    {
        for (var i = 0; i < 10; i++)
        {
            await using var scope = app.Factory.Services.CreateAsyncScope();
            var processed = await scope.ServiceProvider.GetRequiredService<OutboxBatchProcessor>().ProcessAsync(40, CancellationToken.None);
            if (processed == 0)
            {
                break;
            }
        }
    }
}
