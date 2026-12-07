using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.AspNetCore.DataProtection;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Time;
using TeaPremium.Domain.Catalog;

namespace TeaPremium.Infrastructure.Catalog;

/// <summary>
/// GAP-P5-11: Review invitation token protected by ITimeLimitedDataProtector (TTL 60 days)
/// plus IClock envelope expiry check so tests run deterministically with zero UTC flake.
/// </summary>
public sealed class ReviewRequestTokenService(
    IDataProtectionProvider dataProtectionProvider,
    IClock clock) : IReviewRequestTokenService
{
    private const int TokenVersion = 1;

    private readonly ITimeLimitedDataProtector _protector = dataProtectionProvider
        .CreateProtector(ProductReviewRules.TokenProtectorPurpose)
        .ToTimeLimitedDataProtector();

    private sealed record TokenEnvelope(
        int V,
        Guid OrderLineId,
        Guid OrderId,
        Guid CustomerId,
        Guid ProductId,
        long IssuedAtUnixSeconds,
        long ExpiresAtUnixSeconds);

    public string CreateToken(Guid orderLineId, Guid orderId, Guid customerId, Guid productId)
    {
        var now = clock.UtcNow;
        var expiresAt = now.Add(ProductReviewRules.TokenLifetime);
        var envelope = new TokenEnvelope(
            TokenVersion,
            orderLineId,
            orderId,
            customerId,
            productId,
            now.ToUnixTimeSeconds(),
            expiresAt.ToUnixTimeSeconds());

        var json = JsonSerializer.Serialize(envelope);
        return _protector.Protect(json, ProductReviewRules.TokenLifetime);
    }

    public bool TryValidateToken(string token, out ReviewTokenPayload payload)
    {
        payload = null!;
        if (string.IsNullOrWhiteSpace(token) || token.Length > 4096 || token.Any(char.IsControl) || token.Any(char.IsWhiteSpace))
        {
            return false;
        }

        string unprotected;
        try
        {
            unprotected = _protector.Unprotect(token);
        }
        catch (CryptographicException)
        {
            return false;
        }

        TokenEnvelope? envelope;
        try
        {
            envelope = JsonSerializer.Deserialize<TokenEnvelope>(unprotected);
        }
        catch (JsonException)
        {
            return false;
        }

        if (envelope is null
            || envelope.V != TokenVersion
            || envelope.OrderLineId == Guid.Empty
            || envelope.OrderId == Guid.Empty
            || envelope.CustomerId == Guid.Empty
            || envelope.ProductId == Guid.Empty
            || envelope.ExpiresAtUnixSeconds <= envelope.IssuedAtUnixSeconds)
        {
            return false;
        }

        var nowUnix = clock.UtcNow.ToUnixTimeSeconds();
        if (nowUnix >= envelope.ExpiresAtUnixSeconds)
        {
            return false;
        }

        payload = new ReviewTokenPayload(
            envelope.OrderLineId,
            envelope.OrderId,
            envelope.CustomerId,
            envelope.ProductId,
            DateTimeOffset.FromUnixTimeSeconds(envelope.IssuedAtUnixSeconds),
            DateTimeOffset.FromUnixTimeSeconds(envelope.ExpiresAtUnixSeconds));
        return true;
    }
}
