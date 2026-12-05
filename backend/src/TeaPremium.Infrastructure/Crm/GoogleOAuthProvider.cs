using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.Configuration;
using TeaPremium.Application.Crm;
using TeaPremium.Application.Results;
using TeaPremium.Application.Time;

namespace TeaPremium.Infrastructure.Crm;

public sealed class GoogleOAuthOptions
{
    public const string DefaultAuthorizationEndpoint = "https://accounts.google.com/o/oauth2/v2/auth";
    public const string DefaultTokenEndpoint = "https://oauth2.googleapis.com/token";
    public const string DefaultJwksUri = "https://www.googleapis.com/oauth2/v3/certs";

    public string ClientId { get; set; } = "";
    public string ClientSecret { get; set; } = "";
    public string RedirectUri { get; set; } = "";
    public string AuthorizationEndpoint { get; set; } = DefaultAuthorizationEndpoint;
    public string TokenEndpoint { get; set; } = DefaultTokenEndpoint;
    public string JwksUri { get; set; } = DefaultJwksUri;
    public bool VerifyIdTokenSignature { get; set; } = true;

    public bool IsConfigured =>
        !string.IsNullOrWhiteSpace(ClientId)
        && !string.IsNullOrWhiteSpace(ClientSecret)
        && !string.IsNullOrWhiteSpace(RedirectUri);

    public static GoogleOAuthOptions Bind(IConfiguration configuration)
    {
        ArgumentNullException.ThrowIfNull(configuration);
        var options = new GoogleOAuthOptions();
        configuration.GetSection("GoogleOAuth").Bind(options);

        options.ClientId = FirstNonEmpty(configuration["GoogleOAuth:ClientId"], configuration["GOOGLE_CLIENT_ID"], options.ClientId);
        options.ClientSecret = FirstNonEmpty(configuration["GoogleOAuth:ClientSecret"], configuration["GOOGLE_CLIENT_SECRET"], options.ClientSecret);
        options.RedirectUri = FirstNonEmpty(configuration["GoogleOAuth:RedirectUri"], configuration["GOOGLE_REDIRECT_URI"], options.RedirectUri);
        options.AuthorizationEndpoint = FirstNonEmpty(configuration["GoogleOAuth:AuthorizationEndpoint"], options.AuthorizationEndpoint, DefaultAuthorizationEndpoint);
        options.TokenEndpoint = FirstNonEmpty(configuration["GoogleOAuth:TokenEndpoint"], options.TokenEndpoint, DefaultTokenEndpoint);
        options.JwksUri = FirstNonEmpty(configuration["GoogleOAuth:JwksUri"], options.JwksUri, DefaultJwksUri);
        return options;
    }

    private static string FirstNonEmpty(params string?[] candidates)
    {
        foreach (var candidate in candidates)
        {
            if (!string.IsNullOrWhiteSpace(candidate))
            {
                return candidate.Trim();
            }
        }

        return "";
    }
}

// GAP-P305-02: Real HTTP OIDC Code + PKCE Google provider (zero extra packages, replaceable with deterministic fake in CI tests).
public sealed class HttpGoogleOAuthProvider(
    GoogleOAuthOptions options,
    IClock clock) : IGoogleOAuthProvider, IDisposable
{
    private static readonly TimeSpan HttpTimeout = TimeSpan.FromSeconds(10);
    private static readonly TimeSpan JwksCacheDuration = TimeSpan.FromHours(6);

    private readonly HttpClient _http = new(new SocketsHttpHandler
    {
        PooledConnectionLifetime = TimeSpan.FromMinutes(5),
        ConnectTimeout = TimeSpan.FromSeconds(5)
    })
    {
        Timeout = HttpTimeout
    };

    private readonly SemaphoreSlim _jwksLock = new(1, 1);
    private ConcurrentDictionary<string, RSAParameters> _jwksKeys = new(StringComparer.Ordinal);
    private DateTimeOffset _jwksFetchedAt = DateTimeOffset.MinValue;

    public bool IsConfigured => options.IsConfigured;

    public string BuildAuthorizationUrl(string state, string nonce, string codeChallenge)
    {
        if (!IsConfigured)
        {
            throw new InvalidOperationException("Google OAuth is not configured.");
        }

        var query = string.Join("&",
            $"client_id={Uri.EscapeDataString(options.ClientId)}",
            $"redirect_uri={Uri.EscapeDataString(options.RedirectUri)}",
            "response_type=code",
            $"scope={Uri.EscapeDataString("openid email profile")}",
            $"state={Uri.EscapeDataString(state)}",
            $"nonce={Uri.EscapeDataString(nonce)}",
            $"code_challenge={Uri.EscapeDataString(codeChallenge)}",
            "code_challenge_method=S256",
            "prompt=select_account");

        return $"{options.AuthorizationEndpoint}?{query}";
    }

    public async Task<Result<GoogleOAuthIdentity>> ExchangeCodeAsync(
        string code,
        string codeVerifier,
        string expectedNonce,
        CancellationToken ct)
    {
        if (!IsConfigured)
        {
            return Failure("google_oauth_not_configured", "Đăng nhập Google chưa được cấu hình.", ErrorType.BusinessRule);
        }

        using var form = new FormUrlEncodedContent(new Dictionary<string, string>(StringComparer.Ordinal)
        {
            ["grant_type"] = "authorization_code",
            ["code"] = code,
            ["client_id"] = options.ClientId,
            ["client_secret"] = options.ClientSecret,
            ["redirect_uri"] = options.RedirectUri,
            ["code_verifier"] = codeVerifier
        });

        HttpResponseMessage response;
        try
        {
            response = await _http.PostAsync(options.TokenEndpoint, form, ct);
        }
        catch (HttpRequestException)
        {
            return Failure("google_oauth_failed", "Không thể kết nối máy chủ Google.", ErrorType.Validation);
        }
        catch (TaskCanceledException) when (!ct.IsCancellationRequested)
        {
            return Failure("google_oauth_failed", "Hết thời gian chờ phản hồi từ Google.", ErrorType.Validation);
        }

        using (response)
        {
            if (!response.IsSuccessStatusCode)
            {
                return Failure("google_oauth_failed", "Xác thực Google không thành công.", ErrorType.Validation);
            }

            string body;
            try
            {
                body = await response.Content.ReadAsStringAsync(ct);
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                return Failure("google_oauth_failed", "Phản hồi từ Google không hợp lệ.", ErrorType.Validation);
            }

            string? idToken;
            try
            {
                using var tokenDoc = JsonDocument.Parse(body);
                idToken = tokenDoc.RootElement.TryGetProperty("id_token", out var idTokenProp) && idTokenProp.ValueKind == JsonValueKind.String
                    ? idTokenProp.GetString()
                    : null;
            }
            catch (JsonException)
            {
                return Failure("google_oauth_failed", "Phản hồi từ Google không hợp lệ.", ErrorType.Validation);
            }

            if (string.IsNullOrWhiteSpace(idToken))
            {
                return Failure("google_oauth_failed", "Google không trả về thông tin định danh.", ErrorType.Validation);
            }

            return await ValidateIdTokenAsync(idToken, expectedNonce, ct);
        }
    }

    private async Task<Result<GoogleOAuthIdentity>> ValidateIdTokenAsync(string idToken, string expectedNonce, CancellationToken ct)
    {
        var parts = idToken.Split('.');
        if (parts.Length != 3)
        {
            return Failure("google_oauth_failed", "Token định danh Google không hợp lệ.", ErrorType.Validation);
        }

        if (!TryFromBase64Url(parts[0], out var headerBytes)
            || !TryFromBase64Url(parts[1], out var payloadBytes)
            || !TryFromBase64Url(parts[2], out var signatureBytes))
        {
            return Failure("google_oauth_failed", "Token định danh Google không hợp lệ.", ErrorType.Validation);
        }

        string? alg;
        string? kid;
        try
        {
            using var headerDoc = JsonDocument.Parse(headerBytes);
            alg = headerDoc.RootElement.TryGetProperty("alg", out var algEl) && algEl.ValueKind == JsonValueKind.String
                ? algEl.GetString()
                : null;
            kid = headerDoc.RootElement.TryGetProperty("kid", out var kidEl) && kidEl.ValueKind == JsonValueKind.String
                ? kidEl.GetString()
                : null;
        }
        catch (JsonException)
        {
            return Failure("google_oauth_failed", "Token định danh Google không hợp lệ.", ErrorType.Validation);
        }

        if (options.VerifyIdTokenSignature)
        {
            if (!string.Equals(alg, "RS256", StringComparison.Ordinal) || string.IsNullOrWhiteSpace(kid))
            {
                return Failure("google_oauth_failed", "Chữ ký token Google không hợp lệ.", ErrorType.Validation);
            }

            var signingInput = Encoding.ASCII.GetBytes($"{parts[0]}.{parts[1]}");
            var signatureValid = await VerifyRs256SignatureAsync(kid, signingInput, signatureBytes, ct);
            if (!signatureValid)
            {
                return Failure("google_oauth_failed", "Xác minh chữ ký Google thất bại.", ErrorType.Validation);
            }
        }

        try
        {
            using var payloadDoc = JsonDocument.Parse(payloadBytes);
            var root = payloadDoc.RootElement;

            var issuer = root.TryGetProperty("iss", out var issEl) && issEl.ValueKind == JsonValueKind.String ? issEl.GetString() : null;
            if (issuer is not ("https://accounts.google.com" or "accounts.google.com"))
            {
                return Failure("google_oauth_failed", "Token Google sai nhà phát hành.", ErrorType.Validation);
            }

            var audience = root.TryGetProperty("aud", out var audEl) && audEl.ValueKind == JsonValueKind.String ? audEl.GetString() : null;
            if (!string.Equals(audience, options.ClientId, StringComparison.Ordinal))
            {
                return Failure("google_oauth_failed", "Token Google không khớp ứng dụng.", ErrorType.Validation);
            }

            if (!root.TryGetProperty("exp", out var expEl) || !expEl.TryGetInt64(out var expUnix)
                || expUnix <= clock.UtcNow.ToUnixTimeSeconds())
            {
                return Failure("google_oauth_failed", "Token Google đã hết hạn.", ErrorType.Validation);
            }

            var nonce = root.TryGetProperty("nonce", out var nonceEl) && nonceEl.ValueKind == JsonValueKind.String ? nonceEl.GetString() : null;
            if (string.IsNullOrEmpty(nonce)
                || !CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(nonce), Encoding.UTF8.GetBytes(expectedNonce)))
            {
                return Failure("google_oauth_failed", "Phiên xác thực Google không khớp nonce.", ErrorType.Validation);
            }

            var sub = root.TryGetProperty("sub", out var subEl) && subEl.ValueKind == JsonValueKind.String ? subEl.GetString() : null;
            if (string.IsNullOrWhiteSpace(sub) || sub.Length > 255 || sub.Any(char.IsControl))
            {
                return Failure("google_oauth_failed", "Thiếu mã định danh Google.", ErrorType.Validation);
            }

            var email = root.TryGetProperty("email", out var emailEl) && emailEl.ValueKind == JsonValueKind.String
                ? emailEl.GetString()
                : null;
            var emailVerified = root.TryGetProperty("email_verified", out var evEl)
                && evEl.ValueKind == JsonValueKind.True;
            var fullName = root.TryGetProperty("name", out var nameEl) && nameEl.ValueKind == JsonValueKind.String
                ? nameEl.GetString()
                : null;

            return Result.Success(new GoogleOAuthIdentity(sub, email, emailVerified, fullName));
        }
        catch (JsonException)
        {
            return Failure("google_oauth_failed", "Token định danh Google không hợp lệ.", ErrorType.Validation);
        }
    }

    private async Task<bool> VerifyRs256SignatureAsync(string kid, byte[] signingInput, byte[] signature, CancellationToken ct)
    {
        if (!_jwksKeys.TryGetValue(kid, out var keyParams) || clock.UtcNow - _jwksFetchedAt > JwksCacheDuration)
        {
            await RefreshJwksAsync(ct);
            if (!_jwksKeys.TryGetValue(kid, out keyParams))
            {
                return false;
            }
        }

        using var rsa = RSA.Create();
        rsa.ImportParameters(keyParams);
        return rsa.VerifyData(signingInput, signature, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1);
    }

    private async Task RefreshJwksAsync(CancellationToken ct)
    {
        await _jwksLock.WaitAsync(ct);
        try
        {
            using var response = await _http.GetAsync(options.JwksUri, ct);
            if (!response.IsSuccessStatusCode)
            {
                return;
            }

            var body = await response.Content.ReadAsStringAsync(ct);
            using var doc = JsonDocument.Parse(body);
            if (!doc.RootElement.TryGetProperty("keys", out var keysEl) || keysEl.ValueKind != JsonValueKind.Array)
            {
                return;
            }

            var parsed = new ConcurrentDictionary<string, RSAParameters>(StringComparer.Ordinal);
            foreach (var item in keysEl.EnumerateArray())
            {
                var kty = item.TryGetProperty("kty", out var ktyEl) ? ktyEl.GetString() : null;
                var kid = item.TryGetProperty("kid", out var kidEl) ? kidEl.GetString() : null;
                var n = item.TryGetProperty("n", out var nEl) ? nEl.GetString() : null;
                var e = item.TryGetProperty("e", out var eEl) ? eEl.GetString() : null;
                if (kty == "RSA"
                    && !string.IsNullOrWhiteSpace(kid)
                    && !string.IsNullOrWhiteSpace(n)
                    && !string.IsNullOrWhiteSpace(e)
                    && TryFromBase64Url(n, out var modulus)
                    && TryFromBase64Url(e, out var exponent))
                {
                    parsed[kid] = new RSAParameters { Modulus = modulus, Exponent = exponent };
                }
            }

            if (!parsed.IsEmpty)
            {
                _jwksKeys = parsed;
                _jwksFetchedAt = clock.UtcNow;
            }
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            // Keep existing cache if JWKS refresh transiently fails.
        }
        finally
        {
            _jwksLock.Release();
        }
    }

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

    private static Result<GoogleOAuthIdentity> Failure(string code, string message, ErrorType type) =>
        Result.Failure<GoogleOAuthIdentity>(new Error(code, message, type));

    public void Dispose()
    {
        _http.Dispose();
        _jwksLock.Dispose();
    }
}
