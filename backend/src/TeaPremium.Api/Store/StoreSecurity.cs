using System.Net;
using System.Net.Sockets;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Options;
using TeaPremium.Api.Iam;
using TeaPremium.Api.Middleware;
using TeaPremium.Application.Crm;
using TeaPremium.Application.Orders;
using TeaPremium.Application.Time;

namespace TeaPremium.Api.Store;

public sealed record StoreCsrfTokens(string RequestToken, Guid? ActorId);

public interface IStoreAntiforgery
{
    StoreCsrfTokens IssueTokens(HttpContext context);
    bool ValidateRequest(HttpContext context);
}

/// <summary>
/// Optional endpoint metadata to opt out specific server-to-server Store endpoints
/// (authenticated by internal shared secret instead of browser cookies) from browser CSRF checks.
/// </summary>
internal sealed class SkipStoreCsrf;

public static class StoreSecurity
{
    public const string PathPolicyScheme = "PathPolicy";
    public const string CustomerScheme = "CustomerCookie";
    public const string CustomerCookieName = "__Host-tp_customer";
    public const string CustomerPolicy = "CustomerAuthenticated";
    public const string CustomerStampClaim = "customer_stamp";
    public const string GoogleOidcCookieName = "__Host-tp_google_oidc";
    public const string GooglePendingCookieName = "__Host-tp_google_pending";
    public const string AnonymousScheme = "StoreAnonymous";
    public const string CsrfCookieName = "__Host-tp_store_csrf";
    public const string CsrfHeaderName = "X-CSRF-TOKEN";
    public const string CheckoutRateLimitPolicy = "store-checkout";
    public const string CheckoutQuoteRateLimitPolicy = "store-checkout-quote";
    public const string AccountLoginRateLimitPolicy = "account-login";
    public const string AccountRegisterRateLimitPolicy = "account-register";
    public const string AccountPasswordResetRateLimitPolicy = "account-password-reset";
    public const string AccountPasswordChangeRateLimitPolicy = "account-password-change";
    public const string VitalsRateLimitPolicy = "store-vitals";
    public const string LinkClickRateLimitPolicy = "store-link-click";
    public const string ReviewRateLimitPolicy = "store-review";
    public const string InternalClientIpHeaderName = "X-Store-Client-Ip";

    public static IServiceCollection AddStoreSecurity(this IServiceCollection services)
    {
        services.AddSingleton<IStoreAntiforgery, StoreAntiforgery>();
        services.TryAddSingleton<IPublicOrderLookupThrottle, InMemoryPublicOrderLookupThrottle>();

        // GAP-P305-03 / 02-architecture.md §6: CustomerCookie (__Host-tp_customer, HttpOnly, Secure, SameSite=Lax, sliding 30d).
        services.AddAuthentication()
            .AddCookie(CustomerScheme, options =>
            {
                options.Cookie.Name = CustomerCookieName;
                options.Cookie.Path = "/";
                options.Cookie.HttpOnly = true;
                options.Cookie.SecurePolicy = CookieSecurePolicy.Always;
                options.Cookie.SameSite = SameSiteMode.Lax;
                options.Cookie.IsEssential = true;
                options.ExpireTimeSpan = TimeSpan.FromDays(30);
                options.SlidingExpiration = true;
                options.Events = new CookieAuthenticationEvents
                {
                    OnValidatePrincipal = ValidateCustomerPrincipalAsync,
                    OnRedirectToLogin = ctx =>
                    {
                        ctx.HttpContext.Response.Headers.CacheControl = "no-store";
                        return Problem(ctx.HttpContext, StatusCodes.Status401Unauthorized, "unauthenticated").ExecuteAsync(ctx.HttpContext);
                    },
                    OnRedirectToAccessDenied = ctx =>
                    {
                        ctx.HttpContext.Response.Headers.CacheControl = "no-store";
                        return Problem(ctx.HttpContext, StatusCodes.Status403Forbidden, "forbidden").ExecuteAsync(ctx.HttpContext);
                    }
                };
            });
        services.AddOptions<CookieAuthenticationOptions>(CustomerScheme)
            .Configure<TimeProvider>((options, time) => options.TimeProvider = time);

        services.AddAuthorizationBuilder()
            .AddPolicy(CustomerPolicy, policy => policy
                .AddAuthenticationSchemes(CustomerScheme)
                .RequireAuthenticatedUser());

        services.Configure<RateLimiterOptions>(options =>
        {
            // 02-architecture.md §6: checkout place order rate limit 10/min/IP.
            options.AddPolicy(CheckoutRateLimitPolicy, context => RateLimitPartition.GetFixedWindowLimiter(
                ClientAddressKey.From(context),
                _ => new FixedWindowRateLimiterOptions
                {
                    PermitLimit = 10,
                    Window = TimeSpan.FromMinutes(1),
                    QueueLimit = 0,
                    AutoReplenishment = true
                }));

            // Every province or code change asks for a new quote, so this leaves far more room than placing an order.
            options.AddPolicy(CheckoutQuoteRateLimitPolicy, context => RateLimitPartition.GetFixedWindowLimiter(
                ClientAddressKey.From(context),
                _ => new FixedWindowRateLimiterOptions
                {
                    PermitLimit = 60,
                    Window = TimeSpan.FromMinutes(1),
                    QueueLimit = 0,
                    AutoReplenishment = true
                }));

            // 02-architecture.md §6: customer login 10/min/IP.
            options.AddPolicy(AccountLoginRateLimitPolicy, context => RateLimitPartition.GetFixedWindowLimiter(
                ClientAddressKey.From(context),
                _ => new FixedWindowRateLimiterOptions
                {
                    PermitLimit = 10,
                    Window = TimeSpan.FromMinutes(1),
                    QueueLimit = 0,
                    AutoReplenishment = true
                }));

            // 02-architecture.md §6: customer register 5/hour/IP.
            options.AddPolicy(AccountRegisterRateLimitPolicy, context => RateLimitPartition.GetFixedWindowLimiter(
                ClientAddressKey.From(context),
                _ => new FixedWindowRateLimiterOptions
                {
                    PermitLimit = 5,
                    Window = TimeSpan.FromHours(1),
                    QueueLimit = 0,
                    AutoReplenishment = true
                }));

            // Account password reset / email verification token endpoints 10/15min/IP.
            options.AddPolicy(AccountPasswordResetRateLimitPolicy, context => RateLimitPartition.GetFixedWindowLimiter(
                ClientAddressKey.From(context),
                _ => new FixedWindowRateLimiterOptions
                {
                    PermitLimit = 10,
                    Window = TimeSpan.FromMinutes(15),
                    QueueLimit = 0,
                    AutoReplenishment = true
                }));

            // Counted per account: the current password is checked here, whatever address the session comes from.
            options.AddPolicy(AccountPasswordChangeRateLimitPolicy, context => RateLimitPartition.GetFixedWindowLimiter(
                CustomerActorId(context.User)?.ToString("N") ?? ClientAddressKey.From(context),
                _ => new FixedWindowRateLimiterOptions
                {
                    PermitLimit = 5,
                    Window = TimeSpan.FromMinutes(15),
                    QueueLimit = 0,
                    AutoReplenishment = true
                }));

            // BR-SEO-88 / GAP-P316-01: real Web Vitals ingestion rate limit 60/min/IP.
            options.AddPolicy(VitalsRateLimitPolicy, context => RateLimitPartition.GetFixedWindowLimiter(
                ClientAddressKey.From(context),
                _ => new FixedWindowRateLimiterOptions
                {
                    PermitLimit = 60,
                    Window = TimeSpan.FromMinutes(1),
                    QueueLimit = 0,
                    AutoReplenishment = true
                }));

            // BR-MKT-04 / GAP-P5-04: /r/{code} click recording rate limit 60/min/IP.
            // Trust X-Store-Client-Ip ONLY when X-Store-Internal-Secret matches via fixed-time SHA-256 comparison;
            // otherwise fail closed to the connection address so unauthenticated callers cannot spoof buckets.
            options.AddPolicy(LinkClickRateLimitPolicy, context => RateLimitPartition.GetFixedWindowLimiter(
                ResolveLinkClickPartitionKey(context),
                _ => new FixedWindowRateLimiterOptions
                {
                    PermitLimit = 60,
                    Window = TimeSpan.FromMinutes(1),
                    QueueLimit = 0,
                    AutoReplenishment = true
                }));

            // GAP-P5-10: customer review upload & submission rate limit 10/min/IP.
            options.AddPolicy(ReviewRateLimitPolicy, context => RateLimitPartition.GetFixedWindowLimiter(
                ClientAddressKey.From(context),
                _ => new FixedWindowRateLimiterOptions
                {
                    PermitLimit = 10,
                    Window = TimeSpan.FromMinutes(1),
                    QueueLimit = 0,
                    AutoReplenishment = true
                }));
        });
        return services;
    }

    public static ClaimsPrincipal CustomerPrincipal(Guid accountId, string securityStamp)
    {
        var claims = new List<Claim>
        {
            new(ClaimTypes.NameIdentifier, accountId.ToString("D")),
            new(CustomerStampClaim, securityStamp)
        };
        return new ClaimsPrincipal(new ClaimsIdentity(claims, CustomerScheme));
    }

    private static async Task ValidateCustomerPrincipalAsync(CookieValidatePrincipalContext context)
    {
        var services = context.HttpContext.RequestServices;
        var principal = context.Principal;
        var now = services.GetRequiredService<IClock>().UtcNow;

        if (context.Properties.ExpiresUtc <= now
            || principal is null
            || !Guid.TryParse(principal.FindFirstValue(ClaimTypes.NameIdentifier), out var accountId)
            || accountId == Guid.Empty
            || string.IsNullOrWhiteSpace(principal.FindFirstValue(CustomerStampClaim)))
        {
            context.RejectPrincipal();
            await context.HttpContext.SignOutAsync(CustomerScheme);
            return;
        }

        var stamp = principal.FindFirstValue(CustomerStampClaim)!;
        var validator = services.GetRequiredService<ICustomerAccountSessionValidator>();
        var isValid = await validator.IsSessionValidAsync(accountId, stamp, context.HttpContext.RequestAborted);
        if (!isValid)
        {
            context.RejectPrincipal();
            await context.HttpContext.SignOutAsync(CustomerScheme);
        }
    }

    internal static bool FixedTimeSecretEquals(string expected, string supplied)
    {
        Span<byte> expectedHash = stackalloc byte[32];
        Span<byte> suppliedHash = stackalloc byte[32];
        SHA256.HashData(Encoding.UTF8.GetBytes(expected), expectedHash);
        SHA256.HashData(Encoding.UTF8.GetBytes(supplied), suppliedHash);
        return CryptographicOperations.FixedTimeEquals(expectedHash, suppliedHash);
    }

    internal static bool HasValidInternalSecret(HttpContext context)
    {
        var config = context.RequestServices.GetService<IConfiguration>();
        var expected = config?[StoreNotFoundEndpoints.SecretConfigKey];
        if (string.IsNullOrWhiteSpace(expected))
        {
            return false;
        }

        var suppliedValues = context.Request.Headers[StoreNotFoundEndpoints.SecretHeaderName];
        if (suppliedValues.Count != 1)
        {
            return false;
        }

        var supplied = suppliedValues.ToString();
        return !string.IsNullOrWhiteSpace(supplied) && FixedTimeSecretEquals(expected, supplied);
    }

    internal static string ResolveLinkClickPartitionKey(HttpContext context)
    {
        if (HasValidInternalSecret(context)
            && TryReadNormalizedClientIp(context, out var clientIp))
        {
            Span<byte> ipHash = stackalloc byte[32];
            SHA256.HashData(Encoding.UTF8.GetBytes(clientIp), ipHash);
            return $"client:{Convert.ToHexString(ipHash)}";
        }

        return ClientAddressKey.From(context);
    }

    private static bool TryReadNormalizedClientIp(HttpContext context, out string normalizedIp)
    {
        normalizedIp = string.Empty;
        var headerValues = context.Request.Headers[InternalClientIpHeaderName];
        if (headerValues.Count != 1)
        {
            return false;
        }

        var raw = headerValues.ToString().Trim();
        if (raw.Length is 0 or > 64)
        {
            return false;
        }

        foreach (var ch in raw)
        {
            if (char.IsControl(ch) || char.IsWhiteSpace(ch) || ch == '%')
            {
                return false;
            }
        }

        if (!IPAddress.TryParse(raw, out var parsed))
        {
            return false;
        }

        if (parsed.AddressFamily == AddressFamily.InterNetwork)
        {
            var dotCount = 0;
            foreach (var ch in raw)
            {
                if (ch == '.')
                {
                    dotCount++;
                }
            }

            if (dotCount != 3 || !string.Equals(parsed.ToString(), raw, StringComparison.Ordinal))
            {
                return false;
            }

            normalizedIp = parsed.ToString();
            return true;
        }

        if (parsed.AddressFamily == AddressFamily.InterNetworkV6)
        {
            if (parsed.ScopeId != 0)
            {
                return false;
            }

            normalizedIp = ClientAddressKey.From(parsed);
            return true;
        }

        return false;
    }

    public static string SelectAuthenticationScheme(HttpContext context)
    {
        var path = context.Request.Path;
        if (path.StartsWithSegments("/api/v1/admin"))
        {
            return AdminSecurity.Scheme;
        }

        if (path.StartsWithSegments("/api/v1/store") || path.StartsWithSegments("/api/v1/account"))
        {
            var authOptions = context.RequestServices.GetRequiredService<IOptions<AuthenticationOptions>>().Value;
            if (authOptions.SchemeMap.ContainsKey(CustomerScheme))
            {
                return CustomerScheme;
            }
        }

        return AnonymousScheme;
    }

    public static Guid? CustomerActorId(ClaimsPrincipal? principal)
    {
        if (principal is null)
        {
            return null;
        }

        var verified = principal.Identities
            .Where(identity => identity.IsAuthenticated && identity.AuthenticationType == CustomerScheme)
            .Select(identity => Guid.TryParse(identity.FindFirst(ClaimTypes.NameIdentifier)?.Value, out var id) ? id : Guid.Empty)
            .Where(id => id != Guid.Empty)
            .ToArray();

        return verified.Length == 1 ? verified[0] : null;
    }

    public static IResult Problem(HttpContext context, int status, string code)
        => AdminSecurity.Problem(context, status, code);
}

internal sealed class StoreAnonymousAuthenticationHandler(
    IOptionsMonitor<AuthenticationSchemeOptions> options,
    ILoggerFactory logger,
    UrlEncoder encoder)
    : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
{
    protected override Task<AuthenticateResult> HandleAuthenticateAsync()
        => Task.FromResult(AuthenticateResult.NoResult());

    protected override Task HandleChallengeAsync(AuthenticationProperties properties)
        => StoreSecurity.Problem(Context, StatusCodes.Status401Unauthorized, "unauthenticated").ExecuteAsync(Context);

    protected override Task HandleForbiddenAsync(AuthenticationProperties properties)
        => StoreSecurity.Problem(Context, StatusCodes.Status403Forbidden, "forbidden").ExecuteAsync(Context);
}

internal sealed class StoreAntiforgery(IDataProtectionProvider dataProtectionProvider) : IStoreAntiforgery
{
    private const string CookiePurpose = "TeaPremium.Store.Antiforgery.Cookie.v1";
    private const string RequestTokenPurpose = "TeaPremium.Store.Antiforgery.RequestToken.v1";
    private const string PayloadVersion = "v1";
    private const string AnonymousSubject = "anon";
    private const int SecretByteLength = 32;
    private const int NonceByteLength = 16;

    private readonly IDataProtector _cookieProtector = dataProtectionProvider.CreateProtector(CookiePurpose);
    private readonly IDataProtector _requestProtector = dataProtectionProvider.CreateProtector(RequestTokenPurpose);

    public StoreCsrfTokens IssueTokens(HttpContext context)
    {
        var secret = TryReadCookieSecret(context);
        if (secret is null)
        {
            secret = RandomNumberGenerator.GetBytes(SecretByteLength);
            var protectedCookie = _cookieProtector.Protect($"{PayloadVersion}|{ToBase64Url(secret)}");
            context.Response.Cookies.Append(StoreSecurity.CsrfCookieName, protectedCookie, new CookieOptions
            {
                Path = "/",
                HttpOnly = true,
                Secure = true,
                SameSite = SameSiteMode.Strict,
                IsEssential = true
            });
        }

        var actorId = StoreSecurity.CustomerActorId(context.User);
        var subject = actorId is { } id ? id.ToString("D") : AnonymousSubject;
        var nonce = RandomNumberGenerator.GetBytes(NonceByteLength);
        var tokenPayload = $"{PayloadVersion}|{ToBase64Url(secret)}|{subject}|{ToBase64Url(nonce)}";
        var requestToken = _requestProtector.Protect(tokenPayload);
        return new StoreCsrfTokens(requestToken, actorId);
    }

    public bool ValidateRequest(HttpContext context)
    {
        var headerValues = context.Request.Headers[StoreSecurity.CsrfHeaderName];
        if (headerValues.Count != 1)
        {
            return false;
        }

        var headerToken = headerValues.ToString();
        if (string.IsNullOrWhiteSpace(headerToken))
        {
            return false;
        }

        var cookieSecret = TryReadCookieSecret(context);
        if (cookieSecret is null)
        {
            return false;
        }

        string unprotectedToken;
        try
        {
            unprotectedToken = _requestProtector.Unprotect(headerToken);
        }
        catch (CryptographicException)
        {
            return false;
        }

        var parts = unprotectedToken.Split('|');
        if (parts.Length != 4 || parts[0] != PayloadVersion)
        {
            return false;
        }

        if (!TryFromBase64Url(parts[1], out var tokenSecret) || tokenSecret.Length != SecretByteLength)
        {
            return false;
        }

        if (!TryFromBase64Url(parts[3], out var nonce) || nonce.Length != NonceByteLength)
        {
            return false;
        }

        if (!CryptographicOperations.FixedTimeEquals(cookieSecret, tokenSecret))
        {
            return false;
        }

        var expectedSubject = StoreSecurity.CustomerActorId(context.User) is { } actorId
            ? actorId.ToString("D")
            : AnonymousSubject;

        return string.Equals(parts[2], expectedSubject, StringComparison.Ordinal);
    }

    private byte[]? TryReadCookieSecret(HttpContext context)
    {
        if (!context.Request.Cookies.TryGetValue(StoreSecurity.CsrfCookieName, out var rawCookie)
            || string.IsNullOrWhiteSpace(rawCookie))
        {
            return null;
        }

        string unprotected;
        try
        {
            unprotected = _cookieProtector.Unprotect(rawCookie);
        }
        catch (CryptographicException)
        {
            return null;
        }

        var parts = unprotected.Split('|');
        if (parts.Length != 2 || parts[0] != PayloadVersion)
        {
            return null;
        }

        return TryFromBase64Url(parts[1], out var secret) && secret.Length == SecretByteLength
            ? secret
            : null;
    }

    private static string ToBase64Url(byte[] bytes)
        => Convert.ToBase64String(bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_');

    private static bool TryFromBase64Url(string value, out byte[] bytes)
    {
        bytes = [];
        if (string.IsNullOrEmpty(value))
        {
            return false;
        }

        var padded = value.Replace('-', '+').Replace('_', '/');
        var remainder = padded.Length % 4;
        if (remainder == 1)
        {
            return false;
        }

        if (remainder > 0)
        {
            padded = padded.PadRight(padded.Length + (4 - remainder), '=');
        }

        try
        {
            bytes = Convert.FromBase64String(padded);
            return true;
        }
        catch (FormatException)
        {
            return false;
        }
    }
}

public sealed class StoreTransportMiddleware(RequestDelegate next)
{
    public async Task InvokeAsync(HttpContext context)
    {
        if (context.Request.Path.StartsWithSegments("/api/v1/account"))
        {
            context.Response.Headers.CacheControl = "no-store";
            context.Response.OnStarting(() =>
            {
                context.Response.Headers.CacheControl = "no-store";
                return Task.CompletedTask;
            });
        }

        await next(context);
    }
}

public sealed class StoreCsrfMiddleware(RequestDelegate next)
{
    public async Task InvokeAsync(HttpContext context, IStoreAntiforgery antiforgery)
    {
        var path = context.Request.Path;
        if ((path.StartsWithSegments("/api/v1/store") || path.StartsWithSegments("/api/v1/account"))
            && !HttpMethods.IsGet(context.Request.Method)
            && !HttpMethods.IsHead(context.Request.Method)
            && !HttpMethods.IsOptions(context.Request.Method)
            && context.GetEndpoint()?.Metadata.GetMetadata<SkipStoreCsrf>() is null)
        {
            if (!antiforgery.ValidateRequest(context))
            {
                context.Response.Headers.CacheControl = "no-store";
                await StoreSecurity.Problem(context, StatusCodes.Status400BadRequest, "csrf_invalid").ExecuteAsync(context);
                return;
            }
        }

        await next(context);
    }
}

public static class StoreSecurityEndpoints
{
    public static void MapStoreSecurity(this IEndpointRouteBuilder endpoints)
    {
        var auth = endpoints.MapGroup("/api/v1/store/auth").WithTags("Store security");
        auth.MapGet("/csrf", IssueCsrf)
            .AllowAnonymous()
            .Produces<CsrfResponse>();
    }

    public static IResult IssueCsrf(HttpContext http, IStoreAntiforgery csrf)
    {
        http.Response.Headers.CacheControl = "no-store";
        var tokens = csrf.IssueTokens(http);
        return TypedResults.Ok(new CsrfResponse(tokens.RequestToken, tokens.ActorId));
    }
}
