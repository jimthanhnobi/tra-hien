using System.Security.Cryptography;
using System.Text;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Results;

namespace TeaPremium.Application.Cart;

public static class CartLineLimits
{
    public const int MaxDistinctLines = 50;
    public const int HardMaxQuantityPerLine = 99;
    public const int DefaultMaxQuantityPerLineWeb = 10;
    public const int DefaultCartRetentionDays = 30;

    public static int ComputeMaxAllowed(bool isUniquePiece, int available, int maxQuantityPerLineWeb)
    {
        if (available <= 0)
        {
            return 0;
        }

        if (isUniquePiece)
        {
            return 1;
        }

        var webLimit = Math.Clamp(maxQuantityPerLineWeb, 1, HardMaxQuantityPerLine);
        return Math.Min(available, webLimit);
    }

    public static (int Quantity, bool WasClamped) Clamp(
        int requestedQuantity,
        bool isUniquePiece,
        int available,
        int maxQuantityPerLineWeb)
    {
        var maxAllowed = ComputeMaxAllowed(isUniquePiece, available, maxQuantityPerLineWeb);
        if (maxAllowed <= 0)
        {
            return (0, requestedQuantity > 0);
        }

        if (requestedQuantity > maxAllowed)
        {
            return (maxAllowed, true);
        }

        return (requestedQuantity, false);
    }
}

public static class CartToken
{
    public const string CookieName = "tp_cart";
    public const int TokenByteLength = 32;

    public static string Generate()
    {
        var bytes = RandomNumberGenerator.GetBytes(TokenByteLength);
        return Convert.ToBase64String(bytes)
            .TrimEnd('=')
            .Replace('+', '-')
            .Replace('/', '_');
    }

    public static bool IsValidFormat(string? token)
    {
        if (string.IsNullOrEmpty(token) || token.Length is < 32 or > 128)
        {
            return false;
        }

        foreach (var ch in token)
        {
            if (!char.IsAsciiLetterOrDigit(ch) && ch is not ('-' or '_'))
            {
                return false;
            }
        }

        return true;
    }

    public static string Hash(string token)
    {
        ArgumentException.ThrowIfNullOrEmpty(token);
        return Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(token)));
    }
}

public sealed record StoreCartWarning(
    string Code,
    Guid? VariantId,
    string Message);

public sealed record StoreCartItemView(
    Guid VariantId,
    string ProductSlug,
    string ProductName,
    string Sku,
    string? VariantName,
    StoreImage? Image,
    bool IsUniquePiece,
    int Quantity,
    long? ListPriceVnd,
    long? UnitPriceVnd,
    long LineTotalVnd,
    bool IsAvailable,
    string? UnavailableReason,
    string Availability,
    bool LowStock);

public sealed record StoreCartView(
    IReadOnlyList<StoreCartItemView> Items,
    int TotalQuantity,
    long MerchandiseVnd,
    bool HasUnavailableItems,
    IReadOnlyList<StoreCartWarning> Warnings)
{
    public static StoreCartView Empty { get; } = new([], 0, 0, false, []);
}

public sealed record StoreCartActor(Guid? CustomerAccountId, string? GuestCartToken);

public enum CartCookieAction
{
    None,
    Set,
    Clear
}

public sealed record CartCookieDirective(CartCookieAction Action, string? Token, int RetentionDays)
{
    public static CartCookieDirective None { get; } = new(CartCookieAction.None, null, 0);
    public static CartCookieDirective Clear { get; } = new(CartCookieAction.Clear, null, 0);
    public static CartCookieDirective Set(string token, int retentionDays) => new(CartCookieAction.Set, token, retentionDays);
}

public sealed record StoreCartMutationResult(StoreCartView Cart, CartCookieDirective Cookie);

public sealed record CartMergeResult(
    bool Merged,
    int MergedLineCount,
    int DroppedLineCount,
    bool HadClampedQuantities);

public interface IStoreCartService
{
    Task<StoreCartView> GetAsync(StoreCartActor actor, CancellationToken ct);
    Task<Result<StoreCartMutationResult>> SetItemQuantityAsync(StoreCartActor actor, Guid variantId, int quantity, CancellationToken ct);
    Task<CartCookieDirective> ClearAsync(StoreCartActor actor, CancellationToken ct);
}

public interface ICartMergeService
{
    Task<CartMergeResult> MergeGuestCartAsync(Guid customerAccountId, string? guestCartToken, CancellationToken ct);
}
