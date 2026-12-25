using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.OpenApi;
using TeaPremium.Api.Iam;
using TeaPremium.Api.Middleware;
using TeaPremium.Api.Store;
using TeaPremium.Application.Cart;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Crm;
using TeaPremium.Application.Marketing;
using TeaPremium.Application.Orders;
using TeaPremium.Application.Results;
using TeaPremium.Application.Time;
using TeaPremium.Application.UseCases;
using TeaPremium.Domain.Crm;
using TeaPremium.Domain.Marketing;
using TeaPremium.Domain.Orders;

namespace TeaPremium.Api.Account;

public sealed record AccountRegisterRequest(
    string Phone,
    string FullName,
    string Password,
    string? Email = null);

public sealed record AccountLoginRequest(
    string Phone,
    string Password);

public sealed record AccountForgotPasswordRequest(string Email);

public sealed record AccountResetPasswordRequest(
    string Token,
    string NewPassword);

public sealed record AccountChangePasswordRequest(
    string CurrentPassword,
    string NewPassword);

public sealed record AccountVerifyEmailRequest(string Token);

public sealed record AccountCompleteProfileRequest(
    string Phone,
    string FullName);

public sealed class AccountPatchProfileRequest
{
    public string? FullName { get; init; }
    public string? Email { get; init; }
}

public sealed record AccountCreateAddressRequest(
    string? Label = null,
    string ReceiverName = "",
    string ReceiverPhone = "",
    string ProvinceCode = "",
    string WardCode = "",
    string AddressLine = "",
    bool IsDefault = false);

public sealed class AccountPatchAddressRequest
{
    public string? Label { get; init; }
    public string? ReceiverName { get; init; }
    public string? ReceiverPhone { get; init; }
    public string? ProvinceCode { get; init; }
    public string? WardCode { get; init; }
    public string? AddressLine { get; init; }
    public bool? IsDefault { get; init; }
}

public sealed record AccountCancelOrderRequest(string? Reason = null);

public sealed record AccountConsentUpdateItemRequest(
    string Channel,
    string Purpose,
    bool Granted);

public sealed record AccountPutConsentsRequest(
    IReadOnlyList<AccountConsentUpdateItemRequest> Items);

public static class AccountEndpoints
{
    private const string AccountRoot = "/api/v1/account";
    private const int MaxBodyBytes = 32 * 1024;
    private const string OidcProtectorPurpose = "TeaPremium.GoogleOAuth.OidcState.v1";
    private const string PendingProtectorPurpose = "TeaPremium.GoogleOAuth.PendingProfile.v1";

    private static readonly JsonDocumentOptions StrictDocOptions = new()
    {
        AllowDuplicateProperties = false
    };

    private static readonly JsonSerializerOptions StrictJsonOptions = new(JsonSerializerDefaults.Web)
    {
        PropertyNameCaseInsensitive = false,
        AllowDuplicateProperties = false,
        UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow,
        RespectRequiredConstructorParameters = true,
        RespectNullableAnnotations = true,
        NumberHandling = JsonNumberHandling.Strict
    };

    private sealed record GoogleOidcCookieEnvelope(
        string State,
        string Nonce,
        string CodeVerifier,
        string ReturnUrl,
        long IssuedAtUnixSeconds,
        long ExpiresAtUnixSeconds);

    private sealed record GooglePendingCookieEnvelope(
        string Subject,
        string? Email,
        bool EmailVerified,
        string? FullName,
        string ReturnUrl,
        long IssuedAtUnixSeconds,
        long ExpiresAtUnixSeconds);

    public static void MapCustomerAccount(this IEndpointRouteBuilder endpoints)
    {
        var auth = endpoints.MapGroup($"{AccountRoot}/auth").WithTags("Account authentication");

        // 1. GET /api/v1/account/auth/csrf (shared G09 handler with Store)
        auth.MapGet("/csrf", StoreSecurityEndpoints.IssueCsrf)
            .AllowAnonymous()
            .Produces<CsrfResponse>();

        // 2. POST /api/v1/account/auth/register
        auth.MapPost("/register", async (
            HttpContext http,
            ICommandHandler<RegisterCustomerAccount, AccountAuthOutcome> handler,
            CancellationToken ct) =>
        {
            var (body, parseError) = await ReadTypedBodyAsync<AccountRegisterRequest>(http, ct);
            if (parseError is not null) return parseError;

            var guestCartToken = ReadGuestCartCookie(http);
            var result = await handler.Handle(new RegisterCustomerAccount(
                body!.Phone,
                body.FullName,
                body.Password,
                body.Email,
                guestCartToken,
                ReadAttributionCookies(http)), ct);

            if (!result.IsSuccess) return result.Error.ToProblem(http);

            var outcome = result.Value;
            await SignInCustomerAsync(http, outcome.Session!);
            if (outcome.ShouldClearGuestCartCookie)
            {
                ClearGuestCartCookie(http);
            }

            return Results.Created($"{AccountRoot}/profile", new AccountAuthResponse(outcome.Account!));
        })
        .AllowAnonymous()
        .RequireRateLimiting(StoreSecurity.AccountRegisterRateLimitPolicy)
        .WithJsonRequest<AccountRegisterRequest>()
        .Produces<AccountAuthResponse>(StatusCodes.Status201Created)
        .ProducesProblem(StatusCodes.Status400BadRequest)
        .ProducesProblem(StatusCodes.Status409Conflict)
        .ProducesProblem(StatusCodes.Status415UnsupportedMediaType)
        .ProducesProblem(StatusCodes.Status429TooManyRequests);

        // 3. POST /api/v1/account/auth/login
        auth.MapPost("/login", async (
            HttpContext http,
            ICommandHandler<LoginCustomerAccount, AccountAuthOutcome> handler,
            CancellationToken ct) =>
        {
            var (body, parseError) = await ReadTypedBodyAsync<AccountLoginRequest>(http, ct);
            if (parseError is not null) return parseError;

            var guestCartToken = ReadGuestCartCookie(http);
            var result = await handler.Handle(new LoginCustomerAccount(body!.Phone, body.Password, guestCartToken), ct);
            if (!result.IsSuccess) return result.Error.ToProblem(http);

            var outcome = result.Value;
            if (outcome.Account is null || outcome.Session is null)
            {
                return StoreSecurity.Problem(http, StatusCodes.Status401Unauthorized, "invalid_credentials");
            }

            await SignInCustomerAsync(http, outcome.Session);
            if (outcome.ShouldClearGuestCartCookie)
            {
                ClearGuestCartCookie(http);
            }

            return Results.Ok(new AccountAuthResponse(outcome.Account));
        })
        .AllowAnonymous()
        .RequireRateLimiting(StoreSecurity.AccountLoginRateLimitPolicy)
        .WithJsonRequest<AccountLoginRequest>()
        .Produces<AccountAuthResponse>(StatusCodes.Status200OK)
        .ProducesProblem(StatusCodes.Status400BadRequest)
        .ProducesProblem(StatusCodes.Status401Unauthorized)
        .ProducesProblem(StatusCodes.Status415UnsupportedMediaType)
        .ProducesProblem(StatusCodes.Status429TooManyRequests);

        // 4. POST /api/v1/account/auth/logout
        auth.MapPost("/logout", async (HttpContext http) =>
        {
            await http.SignOutAsync(StoreSecurity.CustomerScheme);
            return Results.NoContent();
        })
        .RequireAuthorization(StoreSecurity.CustomerPolicy)
        .Produces(StatusCodes.Status204NoContent)
        .ProducesProblem(StatusCodes.Status400BadRequest)
        .ProducesProblem(StatusCodes.Status401Unauthorized);

        // 5. POST /api/v1/account/auth/forgot-password (G31: always 202 Accepted neutral)
        auth.MapPost("/forgot-password", async (
            HttpContext http,
            ICommandHandler<ForgotCustomerPassword, AccountActionAcceptedResponse> handler,
            CancellationToken ct) =>
        {
            var (body, parseError) = await ReadTypedBodyAsync<AccountForgotPasswordRequest>(http, ct);
            if (parseError is not null) return parseError;

            var result = await handler.Handle(new ForgotCustomerPassword(body!.Email), ct);
            return result.IsSuccess
                ? Results.Accepted(value: result.Value)
                : result.Error.ToProblem(http);
        })
        .AllowAnonymous()
        .RequireRateLimiting(StoreSecurity.AccountPasswordResetRateLimitPolicy)
        .WithJsonRequest<AccountForgotPasswordRequest>()
        .Produces<AccountActionAcceptedResponse>(StatusCodes.Status202Accepted)
        .ProducesProblem(StatusCodes.Status400BadRequest)
        .ProducesProblem(StatusCodes.Status415UnsupportedMediaType)
        .ProducesProblem(StatusCodes.Status429TooManyRequests);

        // 6. POST /api/v1/account/auth/reset-password
        auth.MapPost("/reset-password", async (
            HttpContext http,
            ICommandHandler<ResetCustomerPassword, bool> handler,
            CancellationToken ct) =>
        {
            var (body, parseError) = await ReadTypedBodyAsync<AccountResetPasswordRequest>(http, ct);
            if (parseError is not null) return parseError;

            var result = await handler.Handle(new ResetCustomerPassword(body!.Token, body.NewPassword), ct);
            if (!result.IsSuccess) return result.Error.ToProblem(http);

            await http.SignOutAsync(StoreSecurity.CustomerScheme);
            return Results.NoContent();
        })
        .AllowAnonymous()
        .RequireRateLimiting(StoreSecurity.AccountPasswordResetRateLimitPolicy)
        .WithJsonRequest<AccountResetPasswordRequest>()
        .Produces(StatusCodes.Status204NoContent)
        .ProducesProblem(StatusCodes.Status400BadRequest)
        .ProducesProblem(StatusCodes.Status415UnsupportedMediaType)
        .ProducesProblem(StatusCodes.Status429TooManyRequests);

        // 7. POST /api/v1/account/auth/change-password
        auth.MapPost("/change-password", async (
            HttpContext http,
            ICommandHandler<ChangeCustomerPassword, CustomerSessionCredentials> handler,
            CancellationToken ct) =>
        {
            var (body, parseError) = await ReadTypedBodyAsync<AccountChangePasswordRequest>(http, ct);
            if (parseError is not null) return parseError;

            var accountId = RequireCustomerId(http);
            var result = await handler.Handle(new ChangeCustomerPassword(accountId, body!.CurrentPassword, body.NewPassword), ct);
            if (!result.IsSuccess) return result.Error.ToProblem(http);

            // Re-issue cookie with rotated security_stamp for current session; all prior cookies are invalidated (BR-IAM-06).
            await SignInCustomerAsync(http, result.Value);
            return Results.NoContent();
        })
        .RequireAuthorization(StoreSecurity.CustomerPolicy)
        .RequireRateLimiting(StoreSecurity.AccountPasswordChangeRateLimitPolicy)
        .WithJsonRequest<AccountChangePasswordRequest>()
        .Produces(StatusCodes.Status204NoContent)
        .ProducesProblem(StatusCodes.Status400BadRequest)
        .ProducesProblem(StatusCodes.Status401Unauthorized)
        .ProducesProblem(StatusCodes.Status403Forbidden)
        .ProducesProblem(StatusCodes.Status415UnsupportedMediaType)
        .ProducesProblem(StatusCodes.Status422UnprocessableEntity)
        .ProducesProblem(StatusCodes.Status429TooManyRequests);

        // 8. POST /api/v1/account/auth/verify-email
        auth.MapPost("/verify-email", async (
            HttpContext http,
            ICommandHandler<VerifyCustomerEmail, AccountEmailVerifiedResponse> handler,
            CancellationToken ct) =>
        {
            var (body, parseError) = await ReadTypedBodyAsync<AccountVerifyEmailRequest>(http, ct);
            if (parseError is not null) return parseError;

            var result = await handler.Handle(new VerifyCustomerEmail(body!.Token), ct);
            return result.IsSuccess ? Results.Ok(result.Value) : result.Error.ToProblem(http);
        })
        .AllowAnonymous()
        .RequireRateLimiting(StoreSecurity.AccountPasswordResetRateLimitPolicy)
        .WithJsonRequest<AccountVerifyEmailRequest>()
        .Produces<AccountEmailVerifiedResponse>(StatusCodes.Status200OK)
        .ProducesProblem(StatusCodes.Status400BadRequest)
        .ProducesProblem(StatusCodes.Status415UnsupportedMediaType)
        .ProducesProblem(StatusCodes.Status429TooManyRequests);

        // 9. GET /api/v1/account/auth/google/start?returnUrl=
        auth.MapGet("/google/start", (
            HttpContext http,
            IGoogleOAuthProvider googleProvider,
            IDataProtectionProvider protection,
            IClock clock,
            string? returnUrl = null) =>
        {
            var targetReturnUrl = string.IsNullOrEmpty(returnUrl)
                ? CustomerAccountRules.DefaultReturnUrl
                : returnUrl;
            if (!CustomerAccountRules.IsSafeRelativeReturnUrl(targetReturnUrl))
            {
                return new Error(
                    "validation_failed",
                    "Đường dẫn chuyển hướng không hợp lệ.",
                    ErrorType.Validation,
                    new Dictionary<string, string[]>(StringComparer.Ordinal) { ["returnUrl"] = ["invalid_return_url"] })
                    .ToProblem(http);
            }

            if (!googleProvider.IsConfigured)
            {
                return new Error(
                    "google_oauth_not_configured",
                    "Đăng nhập Google hiện chưa khả dụng.",
                    ErrorType.BusinessRule)
                    .ToProblem(http);
            }

            var state = CustomerAccountRules.GenerateOpaqueToken(32);
            var nonce = CustomerAccountRules.GenerateOpaqueToken(32);
            var codeVerifier = CustomerAccountRules.GenerateOpaqueToken(32);
            var codeChallenge = ComputeS256CodeChallenge(codeVerifier);

            var now = clock.UtcNow;
            var envelope = new GoogleOidcCookieEnvelope(
                state,
                nonce,
                codeVerifier,
                targetReturnUrl,
                now.ToUnixTimeSeconds(),
                now.Add(CustomerAccountRules.GoogleOidcCookieTtl).ToUnixTimeSeconds());

            var protector = protection.CreateProtector(OidcProtectorPurpose).ToTimeLimitedDataProtector();
            var protectedCookie = protector.Protect(JsonSerializer.Serialize(envelope), CustomerAccountRules.GoogleOidcCookieTtl);
            http.Response.Cookies.Append(StoreSecurity.GoogleOidcCookieName, protectedCookie, new CookieOptions
            {
                Path = "/",
                HttpOnly = true,
                Secure = true,
                SameSite = SameSiteMode.Lax,
                IsEssential = true,
                MaxAge = CustomerAccountRules.GoogleOidcCookieTtl,
                Expires = now.Add(CustomerAccountRules.GoogleOidcCookieTtl)
            });

            var authUrl = googleProvider.BuildAuthorizationUrl(state, nonce, codeChallenge);
            return Results.Redirect(authUrl, permanent: false);
        })
        .AllowAnonymous()
        .Produces(StatusCodes.Status302Found)
        .ProducesProblem(StatusCodes.Status400BadRequest)
        .ProducesProblem(StatusCodes.Status422UnprocessableEntity);

        // 10. GET /api/v1/account/auth/google/callback?code=&state=&error=
        auth.MapGet("/google/callback", async (
            HttpContext http,
            IGoogleOAuthProvider googleProvider,
            ICommandHandler<HandleGoogleOAuthCallback, GoogleCallbackOutcome> handler,
            IDataProtectionProvider protection,
            IClock clock,
            CancellationToken ct,
            string? code = null,
            string? state = null,
            string? error = null) =>
        {
            var oidcEnvelope = TryReadGoogleOidcCookie(http, protection, clock);
            DeleteOAuthCookie(http, StoreSecurity.GoogleOidcCookieName);

            if (oidcEnvelope is null
                || string.IsNullOrWhiteSpace(state)
                || !CryptographicOperations.FixedTimeEquals(
                    Encoding.UTF8.GetBytes(oidcEnvelope.State),
                    Encoding.UTF8.GetBytes(state)))
            {
                return StoreSecurity.Problem(http, StatusCodes.Status400BadRequest, "google_oauth_invalid_state");
            }

            if (!string.IsNullOrWhiteSpace(error))
            {
                return Results.Redirect($"{CustomerAccountRules.LoginPagePath}?error=google_auth_denied", permanent: false);
            }

            if (string.IsNullOrWhiteSpace(code))
            {
                return StoreSecurity.Problem(http, StatusCodes.Status400BadRequest, "google_oauth_invalid_state");
            }

            // Perform external Google OAuth code exchange outside the DB transaction so no DB connection/transaction is held during HTTP I/O.
            var exchange = await googleProvider.ExchangeCodeAsync(code, oidcEnvelope.CodeVerifier, oidcEnvelope.Nonce, ct);
            if (!exchange.IsSuccess)
            {
                return exchange.Error.ToProblem(http);
            }

            var guestCartToken = ReadGuestCartCookie(http);
            var result = await handler.Handle(new HandleGoogleOAuthCallback(
                exchange.Value,
                oidcEnvelope.ReturnUrl,
                guestCartToken), ct);

            if (!result.IsSuccess)
            {
                return result.Error.ToProblem(http);
            }

            var outcome = result.Value;
            if (outcome.Kind == GoogleCallbackOutcomeKind.SignedIn)
            {
                await SignInCustomerAsync(http, outcome.Session!);
                if (outcome.ShouldClearGuestCartCookie)
                {
                    ClearGuestCartCookie(http);
                }

                var safeTarget = CustomerAccountRules.IsSafeRelativeReturnUrl(outcome.ReturnUrl)
                    ? outcome.ReturnUrl
                    : CustomerAccountRules.DefaultReturnUrl;
                return Results.Redirect(safeTarget, permanent: false);
            }

            var pending = outcome.PendingProfile!;
            var now = clock.UtcNow;
            var pendingEnvelope = new GooglePendingCookieEnvelope(
                pending.Subject,
                pending.Email,
                pending.EmailVerified,
                pending.FullName,
                pending.ReturnUrl,
                now.ToUnixTimeSeconds(),
                now.Add(CustomerAccountRules.GooglePendingCookieTtl).ToUnixTimeSeconds());

            var pendingProtector = protection.CreateProtector(PendingProtectorPurpose).ToTimeLimitedDataProtector();
            var protectedPending = pendingProtector.Protect(JsonSerializer.Serialize(pendingEnvelope), CustomerAccountRules.GooglePendingCookieTtl);
            http.Response.Cookies.Append(StoreSecurity.GooglePendingCookieName, protectedPending, new CookieOptions
            {
                Path = "/",
                HttpOnly = true,
                Secure = true,
                SameSite = SameSiteMode.Lax,
                IsEssential = true,
                MaxAge = CustomerAccountRules.GooglePendingCookieTtl,
                Expires = now.Add(CustomerAccountRules.GooglePendingCookieTtl)
            });

            return Results.Redirect(CustomerAccountRules.CompleteProfilePath, permanent: false);
        })
        .AllowAnonymous()
        .Produces(StatusCodes.Status302Found)
        .ProducesProblem(StatusCodes.Status400BadRequest)
        .ProducesProblem(StatusCodes.Status403Forbidden)
        .ProducesProblem(StatusCodes.Status409Conflict);

        // 11. POST /api/v1/account/auth/complete-profile
        auth.MapPost("/complete-profile", async (
            HttpContext http,
            ICommandHandler<CompleteGoogleProfile, AccountAuthOutcome> handler,
            IDataProtectionProvider protection,
            IClock clock,
            CancellationToken ct) =>
        {
            var pendingEnvelope = TryReadGooglePendingCookie(http, protection, clock);
            if (pendingEnvelope is null)
            {
                DeleteOAuthCookie(http, StoreSecurity.GooglePendingCookieName);
                return StoreSecurity.Problem(http, StatusCodes.Status401Unauthorized, "google_pending_expired");
            }

            var (body, parseError) = await ReadTypedBodyAsync<AccountCompleteProfileRequest>(http, ct);
            if (parseError is not null) return parseError;

            var pending = new GooglePendingProfilePayload(
                pendingEnvelope.Subject,
                pendingEnvelope.Email,
                pendingEnvelope.EmailVerified,
                pendingEnvelope.FullName,
                CustomerAccountRules.IsSafeRelativeReturnUrl(pendingEnvelope.ReturnUrl)
                    ? pendingEnvelope.ReturnUrl
                    : CustomerAccountRules.DefaultReturnUrl);

            var guestCartToken = ReadGuestCartCookie(http);
            var result = await handler.Handle(new CompleteGoogleProfile(
                pending,
                body!.Phone,
                body.FullName,
                guestCartToken,
                ReadAttributionCookies(http)), ct);

            if (!result.IsSuccess) return result.Error.ToProblem(http);

            DeleteOAuthCookie(http, StoreSecurity.GooglePendingCookieName);
            var outcome = result.Value;
            await SignInCustomerAsync(http, outcome.Session!);
            if (outcome.ShouldClearGuestCartCookie)
            {
                ClearGuestCartCookie(http);
            }

            return Results.Created($"{AccountRoot}/profile", new AccountAuthResponse(outcome.Account!, pending.ReturnUrl));
        })
        .AllowAnonymous()
        .RequireRateLimiting(StoreSecurity.AccountRegisterRateLimitPolicy)
        .WithJsonRequest<AccountCompleteProfileRequest>()
        .Produces<AccountAuthResponse>(StatusCodes.Status201Created)
        .ProducesProblem(StatusCodes.Status400BadRequest)
        .ProducesProblem(StatusCodes.Status401Unauthorized)
        .ProducesProblem(StatusCodes.Status409Conflict)
        .ProducesProblem(StatusCodes.Status415UnsupportedMediaType)
        .ProducesProblem(StatusCodes.Status429TooManyRequests);

        // Authenticated account profile, addresses, and orders.
        var account = endpoints.MapGroup(AccountRoot)
            .WithTags("Account")
            .RequireAuthorization(StoreSecurity.CustomerPolicy);

        // 12. GET /api/v1/account/profile
        account.MapGet("/profile", async (
            HttpContext http,
            IQueryHandler<GetAccountProfile, AccountProfileView> handler,
            CancellationToken ct) =>
        {
            var result = await handler.Handle(new GetAccountProfile(RequireCustomerId(http)), ct);
            return result.IsSuccess ? Results.Ok(result.Value) : result.Error.ToProblem(http);
        })
        .Produces<AccountProfileView>(StatusCodes.Status200OK)
        .ProducesProblem(StatusCodes.Status401Unauthorized)
        .ProducesProblem(StatusCodes.Status404NotFound);

        // 13. PATCH /api/v1/account/profile
        account.MapPatch("/profile", async (
            HttpContext http,
            ICommandHandler<PatchAccountProfile, AccountProfileView> handler,
            CancellationToken ct) =>
        {
            var (fields, parseError) = await ReadRawObjectAsync(http, ct);
            if (parseError is not null) return parseError;

            var result = await handler.Handle(new PatchAccountProfile(RequireCustomerId(http), fields), ct);
            return result.IsSuccess ? Results.Ok(result.Value) : result.Error.ToProblem(http);
        })
        .WithJsonRequest<AccountPatchProfileRequest>()
        .Produces<AccountProfileView>(StatusCodes.Status200OK)
        .ProducesProblem(StatusCodes.Status400BadRequest)
        .ProducesProblem(StatusCodes.Status401Unauthorized)
        .ProducesProblem(StatusCodes.Status403Forbidden)
        .ProducesProblem(StatusCodes.Status409Conflict)
        .ProducesProblem(StatusCodes.Status415UnsupportedMediaType);

        // 14. POST /api/v1/account/profile/send-email-verification
        account.MapPost("/profile/send-email-verification", async (
            HttpContext http,
            ICommandHandler<SendCustomerEmailVerification, AccountActionAcceptedResponse> handler,
            CancellationToken ct) =>
        {
            var result = await handler.Handle(new SendCustomerEmailVerification(RequireCustomerId(http)), ct);
            return result.IsSuccess ? Results.Accepted(value: result.Value) : result.Error.ToProblem(http);
        })
        .RequireRateLimiting(StoreSecurity.AccountPasswordResetRateLimitPolicy)
        .Produces<AccountActionAcceptedResponse>(StatusCodes.Status202Accepted)
        .ProducesProblem(StatusCodes.Status400BadRequest)
        .ProducesProblem(StatusCodes.Status401Unauthorized)
        .ProducesProblem(StatusCodes.Status403Forbidden)
        .ProducesProblem(StatusCodes.Status409Conflict)
        .ProducesProblem(StatusCodes.Status422UnprocessableEntity)
        .ProducesProblem(StatusCodes.Status429TooManyRequests);

        // 15. GET /api/v1/account/addresses
        account.MapGet("/addresses", async (
            HttpContext http,
            IQueryHandler<ListAccountAddresses, IReadOnlyList<AccountAddressView>> handler,
            CancellationToken ct) =>
        {
            var result = await handler.Handle(new ListAccountAddresses(RequireCustomerId(http)), ct);
            return result.IsSuccess ? Results.Ok(result.Value) : result.Error.ToProblem(http);
        })
        .Produces<IReadOnlyList<AccountAddressView>>(StatusCodes.Status200OK)
        .ProducesProblem(StatusCodes.Status401Unauthorized);

        // 16. POST /api/v1/account/addresses
        account.MapPost("/addresses", async (
            HttpContext http,
            ICommandHandler<CreateAccountAddress, AccountAddressView> handler,
            CancellationToken ct) =>
        {
            var (body, parseError) = await ReadTypedBodyAsync<AccountCreateAddressRequest>(http, ct);
            if (parseError is not null) return parseError;

            var result = await handler.Handle(new CreateAccountAddress(
                RequireCustomerId(http),
                body!.Label,
                body.ReceiverName,
                body.ReceiverPhone,
                body.ProvinceCode,
                body.WardCode,
                body.AddressLine,
                body.IsDefault), ct);

            return result.IsSuccess
                ? Results.Created($"{AccountRoot}/addresses/{result.Value.Id}", result.Value)
                : result.Error.ToProblem(http);
        })
        .WithJsonRequest<AccountCreateAddressRequest>()
        .Produces<AccountAddressView>(StatusCodes.Status201Created)
        .ProducesProblem(StatusCodes.Status400BadRequest)
        .ProducesProblem(StatusCodes.Status401Unauthorized)
        .ProducesProblem(StatusCodes.Status403Forbidden)
        .ProducesProblem(StatusCodes.Status415UnsupportedMediaType)
        .ProducesProblem(StatusCodes.Status422UnprocessableEntity);

        // 17. PATCH /api/v1/account/addresses/{id}
        account.MapPatch("/addresses/{id:guid}", async (
            Guid id,
            HttpContext http,
            ICommandHandler<PatchAccountAddress, AccountAddressView> handler,
            CancellationToken ct) =>
        {
            var (fields, parseError) = await ReadRawObjectAsync(http, ct);
            if (parseError is not null) return parseError;

            var result = await handler.Handle(new PatchAccountAddress(RequireCustomerId(http), id, fields), ct);
            return result.IsSuccess ? Results.Ok(result.Value) : result.Error.ToProblem(http);
        })
        .WithJsonRequest<AccountPatchAddressRequest>()
        .Produces<AccountAddressView>(StatusCodes.Status200OK)
        .ProducesProblem(StatusCodes.Status400BadRequest)
        .ProducesProblem(StatusCodes.Status401Unauthorized)
        .ProducesProblem(StatusCodes.Status403Forbidden)
        .ProducesProblem(StatusCodes.Status404NotFound)
        .ProducesProblem(StatusCodes.Status415UnsupportedMediaType);

        // 18. DELETE /api/v1/account/addresses/{id}
        account.MapDelete("/addresses/{id:guid}", async (
            Guid id,
            HttpContext http,
            ICommandHandler<DeleteAccountAddress, bool> handler,
            CancellationToken ct) =>
        {
            var result = await handler.Handle(new DeleteAccountAddress(RequireCustomerId(http), id), ct);
            return result.IsSuccess ? Results.NoContent() : result.Error.ToProblem(http);
        })
        .Produces(StatusCodes.Status204NoContent)
        .ProducesProblem(StatusCodes.Status400BadRequest)
        .ProducesProblem(StatusCodes.Status401Unauthorized)
        .ProducesProblem(StatusCodes.Status403Forbidden)
        .ProducesProblem(StatusCodes.Status404NotFound);

        // 19. GET /api/v1/account/orders
        account.MapGet("/orders", async (
            HttpContext http,
            IQueryHandler<ListAccountOrders, CatalogPage<AccountOrderSummaryView>> handler,
            CancellationToken ct,
            int page = 1,
            int pageSize = 20) =>
        {
            var result = await handler.Handle(new ListAccountOrders(RequireCustomerId(http), page, pageSize), ct);
            return result.IsSuccess ? Results.Ok(result.Value) : result.Error.ToProblem(http);
        })
        .Produces<CatalogPage<AccountOrderSummaryView>>(StatusCodes.Status200OK)
        .ProducesProblem(StatusCodes.Status400BadRequest)
        .ProducesProblem(StatusCodes.Status401Unauthorized)
        .ProducesProblem(StatusCodes.Status403Forbidden);

        // 20. GET /api/v1/account/orders/{code}
        account.MapGet("/orders/{code}", async (
            string code,
            HttpContext http,
            IQueryHandler<GetAccountOrder, AccountOrderDetailView> handler,
            CancellationToken ct) =>
        {
            var result = await handler.Handle(new GetAccountOrder(RequireCustomerId(http), code), ct);
            return result.IsSuccess ? Results.Ok(result.Value) : result.Error.ToProblem(http);
        })
        .Produces<AccountOrderDetailView>(StatusCodes.Status200OK)
        .ProducesProblem(StatusCodes.Status401Unauthorized)
        .ProducesProblem(StatusCodes.Status403Forbidden)
        .ProducesProblem(StatusCodes.Status404NotFound);

        // 21. POST /api/v1/account/orders/{code}/cancel
        account.MapPost("/orders/{code}/cancel", async (
            string code,
            HttpContext http,
            ICommandHandler<CancelAccountOrder, AccountOrderDetailView> handler,
            CancellationToken ct) =>
        {
            var (body, parseError) = await ReadOptionalTypedBodyAsync<AccountCancelOrderRequest>(http, ct);
            if (parseError is not null) return parseError;

            var result = await handler.Handle(new CancelAccountOrder(RequireCustomerId(http), code, body?.Reason), ct);
            return result.IsSuccess ? Results.Ok(result.Value) : result.Error.ToProblem(http);
        })
        .WithJsonRequest<AccountCancelOrderRequest>(required: false)
        .Produces<AccountOrderDetailView>(StatusCodes.Status200OK)
        .ProducesProblem(StatusCodes.Status400BadRequest)
        .ProducesProblem(StatusCodes.Status401Unauthorized)
        .ProducesProblem(StatusCodes.Status403Forbidden)
        .ProducesProblem(StatusCodes.Status404NotFound)
        .ProducesProblem(StatusCodes.Status409Conflict)
        .ProducesProblem(StatusCodes.Status415UnsupportedMediaType);

        // 22. GET /api/v1/account/consents (P5-06 / GAP-P5-05, BR-CRM-09)
        account.MapGet("/consents", async (
            HttpContext http,
            IQueryHandler<GetAccountConsents, AccountConsentsView> handler,
            CancellationToken ct) =>
        {
            var result = await handler.Handle(new GetAccountConsents(RequireCustomerId(http)), ct);
            return result.IsSuccess ? Results.Ok(result.Value) : result.Error.ToProblem(http);
        })
        .Produces<AccountConsentsView>(StatusCodes.Status200OK)
        .ProducesProblem(StatusCodes.Status401Unauthorized)
        .ProducesProblem(StatusCodes.Status403Forbidden)
        .ProducesProblem(StatusCodes.Status404NotFound);

        // 23. PUT /api/v1/account/consents (P5-06 / GAP-P5-05, BR-CRM-09)
        account.MapPut("/consents", async (
            HttpContext http,
            ICommandHandler<UpdateAccountConsents, AccountConsentsView> handler,
            CancellationToken ct) =>
        {
            var (body, parseError) = await ReadTypedBodyAsync<AccountPutConsentsRequest>(http, ct);
            if (parseError is not null) return parseError;

            if (body!.Items is null || body.Items.Any(item => item is null))
            {
                return InvalidBody(http);
            }

            var updates = body.Items
                .Select(item => new AccountConsentPreferenceUpdate(item.Channel, item.Purpose, item.Granted))
                .ToArray();
            var result = await handler.Handle(new UpdateAccountConsents(RequireCustomerId(http), updates), ct);
            return result.IsSuccess ? Results.Ok(result.Value) : result.Error.ToProblem(http);
        })
        .WithJsonRequest<AccountPutConsentsRequest>()
        .Produces<AccountConsentsView>(StatusCodes.Status200OK)
        .ProducesProblem(StatusCodes.Status400BadRequest)
        .ProducesProblem(StatusCodes.Status401Unauthorized)
        .ProducesProblem(StatusCodes.Status403Forbidden)
        .ProducesProblem(StatusCodes.Status415UnsupportedMediaType);

        // 24. GET /api/v1/account/referral (P5-05 / GAP-P5-09, BR-MKT-05..08, 05-api.md:101)
        account.MapGet("/referral", async (
            HttpContext http,
            IQueryHandler<GetAccountReferral, AccountReferralView> handler,
            CancellationToken ct) =>
        {
            var result = await handler.Handle(new GetAccountReferral(RequireCustomerId(http)), ct);
            return result.IsSuccess ? Results.Ok(result.Value) : result.Error.ToProblem(http);
        })
        .Produces<AccountReferralView>(StatusCodes.Status200OK)
        .ProducesProblem(StatusCodes.Status401Unauthorized)
        .ProducesProblem(StatusCodes.Status403Forbidden)
        .ProducesProblem(StatusCodes.Status404NotFound);
    }

    private static Guid RequireCustomerId(HttpContext http) =>
        StoreSecurity.CustomerActorId(http.User)
            ?? throw new InvalidOperationException("Authenticated customer actor ID is missing.");

    private static Task SignInCustomerAsync(HttpContext http, CustomerSessionCredentials session)
    {
        var principal = StoreSecurity.CustomerPrincipal(session.AccountId, session.SecurityStamp);
        return http.SignInAsync(
            StoreSecurity.CustomerScheme,
            principal,
            new AuthenticationProperties { IsPersistent = true });
    }

    private static AttributionCookies ReadAttributionCookies(HttpContext http) => new(
        http.Request.Cookies[CheckoutUtmData.CookieName],
        http.Request.Cookies[AttributionCookieData.AttrCookieName],
        http.Request.Cookies[AttributionCookieData.ConsentCookieName]);

    private static string? ReadGuestCartCookie(HttpContext http) =>
        http.Request.Cookies.TryGetValue(CartToken.CookieName, out var token) && !string.IsNullOrEmpty(token)
            ? token
            : null;

    private static void ClearGuestCartCookie(HttpContext http)
    {
        http.Response.Cookies.Delete(CartToken.CookieName, new CookieOptions
        {
            Path = "/",
            HttpOnly = true,
            Secure = true,
            SameSite = SameSiteMode.Lax,
            IsEssential = true
        });
    }

    private static void DeleteOAuthCookie(HttpContext http, string cookieName)
    {
        http.Response.Cookies.Delete(cookieName, new CookieOptions
        {
            Path = "/",
            HttpOnly = true,
            Secure = true,
            SameSite = SameSiteMode.Lax,
            IsEssential = true
        });
    }

    private static string ComputeS256CodeChallenge(string codeVerifier)
    {
        var hash = SHA256.HashData(Encoding.ASCII.GetBytes(codeVerifier));
        return Convert.ToBase64String(hash)
            .TrimEnd('=')
            .Replace('+', '-')
            .Replace('/', '_');
    }

    private static GoogleOidcCookieEnvelope? TryReadGoogleOidcCookie(
        HttpContext http,
        IDataProtectionProvider protection,
        IClock clock)
    {
        if (!http.Request.Cookies.TryGetValue(StoreSecurity.GoogleOidcCookieName, out var raw)
            || string.IsNullOrWhiteSpace(raw))
        {
            return null;
        }

        try
        {
            var protector = protection.CreateProtector(OidcProtectorPurpose).ToTimeLimitedDataProtector();
            var unprotected = protector.Unprotect(raw);
            var envelope = JsonSerializer.Deserialize<GoogleOidcCookieEnvelope>(unprotected);
            if (envelope is null
                || string.IsNullOrWhiteSpace(envelope.State)
                || string.IsNullOrWhiteSpace(envelope.Nonce)
                || string.IsNullOrWhiteSpace(envelope.CodeVerifier)
                || !CustomerAccountRules.IsSafeRelativeReturnUrl(envelope.ReturnUrl))
            {
                return null;
            }

            var nowUnix = clock.UtcNow.ToUnixTimeSeconds();
            if (nowUnix > envelope.ExpiresAtUnixSeconds || nowUnix < envelope.IssuedAtUnixSeconds - 5)
            {
                return null;
            }

            return envelope;
        }
        catch (Exception ex) when (ex is CryptographicException or JsonException)
        {
            return null;
        }
    }

    private static GooglePendingCookieEnvelope? TryReadGooglePendingCookie(
        HttpContext http,
        IDataProtectionProvider protection,
        IClock clock)
    {
        if (!http.Request.Cookies.TryGetValue(StoreSecurity.GooglePendingCookieName, out var raw)
            || string.IsNullOrWhiteSpace(raw))
        {
            return null;
        }

        try
        {
            var protector = protection.CreateProtector(PendingProtectorPurpose).ToTimeLimitedDataProtector();
            var unprotected = protector.Unprotect(raw);
            var envelope = JsonSerializer.Deserialize<GooglePendingCookieEnvelope>(unprotected);
            if (envelope is null || string.IsNullOrWhiteSpace(envelope.Subject))
            {
                return null;
            }

            var nowUnix = clock.UtcNow.ToUnixTimeSeconds();
            if (nowUnix > envelope.ExpiresAtUnixSeconds || nowUnix < envelope.IssuedAtUnixSeconds - 5)
            {
                return null;
            }

            return envelope;
        }
        catch (Exception ex) when (ex is CryptographicException or JsonException)
        {
            return null;
        }
    }

    private static RouteHandlerBuilder WithJsonRequest<TRequest>(this RouteHandlerBuilder route, bool required = true) =>
        route.AddOpenApiOperationTransformer(async (operation, context, ct) =>
        {
            var schemaName = typeof(TRequest).Name;
            var document = context.Document ?? throw new InvalidOperationException("OpenAPI document is unavailable.");
            document.Components ??= new OpenApiComponents();
            document.Components.Schemas ??= new Dictionary<string, IOpenApiSchema>(StringComparer.Ordinal);
            if (!document.Components.Schemas.ContainsKey(schemaName))
            {
                document.Components.Schemas[schemaName] = await context.GetOrCreateSchemaAsync(typeof(TRequest), cancellationToken: ct);
            }

            operation.RequestBody = new OpenApiRequestBody
            {
                Required = required,
                Content = new Dictionary<string, OpenApiMediaType>
                {
                    ["application/json"] = new() { Schema = new OpenApiSchemaReference(schemaName, document) }
                }
            };
        });

    private static IResult UnsupportedMediaType(HttpContext http) =>
        StoreSecurity.Problem(http, StatusCodes.Status415UnsupportedMediaType, "unsupported_media_type");

    private static IResult InvalidBody(HttpContext http) =>
        new Error("validation_failed", "Nội dung yêu cầu không hợp lệ.", ErrorType.Validation,
            new Dictionary<string, string[]>(StringComparer.Ordinal) { ["body"] = ["invalid_body"] }).ToProblem(http);

    private static async Task<(byte[]? Bytes, IResult? Error)> ReadBufferAsync(HttpContext http, CancellationToken ct)
    {
        if (http.Request.ContentLength > MaxBodyBytes)
        {
            return (null, InvalidBody(http));
        }

        using var ms = new MemoryStream();
        var chunk = new byte[4096];
        int read;
        while ((read = await http.Request.Body.ReadAsync(chunk, ct)) > 0)
        {
            if (ms.Length + read > MaxBodyBytes)
            {
                return (null, InvalidBody(http));
            }

            ms.Write(chunk, 0, read);
        }

        return (ms.ToArray(), null);
    }

    private static async Task<(JsonElement Element, IResult? Error)> ReadRawObjectAsync(HttpContext http, CancellationToken ct)
    {
        if (!http.Request.HasJsonContentType())
        {
            return (default, UnsupportedMediaType(http));
        }

        var (bytes, readError) = await ReadBufferAsync(http, ct);
        if (readError is not null) return (default, readError);
        if (bytes!.Length == 0) return (default, InvalidBody(http));

        try
        {
            using var doc = JsonDocument.Parse(bytes, StrictDocOptions);
            if (doc.RootElement.ValueKind != JsonValueKind.Object)
            {
                return (default, InvalidBody(http));
            }

            return (doc.RootElement.Clone(), null);
        }
        catch (JsonException)
        {
            return (default, InvalidBody(http));
        }
    }

    private static async Task<(T? Value, IResult? Error)> ReadTypedBodyAsync<T>(HttpContext http, CancellationToken ct) where T : class
    {
        if (!http.Request.HasJsonContentType())
        {
            return (null, UnsupportedMediaType(http));
        }

        var (bytes, readError) = await ReadBufferAsync(http, ct);
        if (readError is not null) return (null, readError);
        if (bytes!.Length == 0) return (null, InvalidBody(http));

        try
        {
            using var doc = JsonDocument.Parse(bytes, StrictDocOptions);
            if (doc.RootElement.ValueKind != JsonValueKind.Object)
            {
                return (null, InvalidBody(http));
            }

            var value = JsonSerializer.Deserialize<T>(bytes, StrictJsonOptions);
            return value is null ? (null, InvalidBody(http)) : (value, null);
        }
        catch (JsonException)
        {
            return (null, InvalidBody(http));
        }
    }

    private static async Task<(T? Value, IResult? Error)> ReadOptionalTypedBodyAsync<T>(HttpContext http, CancellationToken ct) where T : class
    {
        var (bytes, readError) = await ReadBufferAsync(http, ct);
        if (readError is not null) return (null, readError);
        if (bytes!.Length == 0) return (null, null);

        if (!http.Request.HasJsonContentType())
        {
            return (null, UnsupportedMediaType(http));
        }

        try
        {
            using var doc = JsonDocument.Parse(bytes, StrictDocOptions);
            if (doc.RootElement.ValueKind != JsonValueKind.Object)
            {
                return (null, InvalidBody(http));
            }

            var value = JsonSerializer.Deserialize<T>(bytes, StrictJsonOptions);
            return value is null ? (null, InvalidBody(http)) : (value, null);
        }
        catch (JsonException)
        {
            return (null, InvalidBody(http));
        }
    }
}
