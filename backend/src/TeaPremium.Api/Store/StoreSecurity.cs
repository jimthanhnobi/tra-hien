using System.Security.Claims;
using System.Security.Cryptography;
using System.Text.Encodings.Web;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Options;
using TeaPremium.Api.Iam;
using TeaPremium.Application.Orders;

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
    public const string AnonymousScheme = "StoreAnonymous";
    public const string CsrfCookieName = "__Host-tp_store_csrf";
    public const string CsrfHeaderName = "X-CSRF-TOKEN";
    public const string CheckoutRateLimitPolicy = "store-checkout";

    public static IServiceCollection AddStoreSecurity(this IServiceCollection services)
    {
        services.AddSingleton<IStoreAntiforgery, StoreAntiforgery>();
        services.TryAddSingleton<IPublicOrderLookupThrottle, InMemoryPublicOrderLookupThrottle>();
        services.Configure<RateLimiterOptions>(options =>
        {
            // 02-architecture.md §6: checkout place order rate limit 10/min/IP.
            options.AddPolicy(CheckoutRateLimitPolicy, context => RateLimitPartition.GetFixedWindowLimiter(
                context.Connection.RemoteIpAddress?.ToString() ?? "unknown",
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
