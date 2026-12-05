using System.Buffers.Binary;
using System.Data;
using System.Security.Cryptography;
using System.Text;
using Microsoft.EntityFrameworkCore;
using TeaPremium.Application.Cart;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Inventory;
using TeaPremium.Application.Orders;
using TeaPremium.Domain.Pricing;
using TeaPremium.Infrastructure.Media;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.Infrastructure.Carts;

public sealed class EfStoreCheckoutCartPort(
    AppDbContext db,
    ICatalogInventoryRead inventory,
    MediaStorageOptions media) : IStoreCheckoutCartPort
{
    public async Task<IReadOnlyList<StoreCheckoutCartLineSnapshot>> ReadCartLinesForQuoteAsync(
        StoreCartActor actor,
        DateTimeOffset evaluatedAt,
        CancellationToken ct)
    {
        var ownsSnapshot = db.Database.CurrentTransaction is null;
        await using var snapshot = ownsSnapshot
            ? await db.Database.BeginTransactionAsync(IsolationLevel.RepeatableRead, ct)
            : null;

        var nowUtc = evaluatedAt.UtcDateTime;
        Guid? cartId = null;

        if (actor.CustomerAccountId is { } accountId)
        {
            cartId = await db.Set<Persistence.Cart>().AsNoTracking()
                .Where(c => c.CustomerAccountId == accountId && c.ExpiresAt >= nowUtc)
                .Select(c => (Guid?)c.Id)
                .SingleOrDefaultAsync(ct);
        }
        else if (CartToken.IsValidFormat(actor.GuestCartToken))
        {
            var tokenHash = CartToken.Hash(actor.GuestCartToken!);
            cartId = await db.Set<Persistence.Cart>().AsNoTracking()
                .Where(c => c.TokenHash == tokenHash && c.CustomerAccountId == null && c.ExpiresAt >= nowUtc)
                .Select(c => (Guid?)c.Id)
                .SingleOrDefaultAsync(ct);
        }

        if (cartId is null)
        {
            return [];
        }

        var rawItems = await db.Set<CartItem>().AsNoTracking()
            .Where(x => x.CartId == cartId.Value)
            .OrderBy(x => x.AddedAt)
            .ThenBy(x => x.VariantId)
            .ToArrayAsync(ct);

        if (rawItems.Length == 0)
        {
            return [];
        }

        var variantIds = rawItems.Select(x => x.VariantId).Distinct().ToArray();
        var variantRows = await (
            from v in db.Set<Variant>().AsNoTracking()
            join p in db.Set<Product>().AsNoTracking() on v.ProductId equals p.Id
            where variantIds.Contains(v.Id)
            select new
            {
                v.Id,
                v.ProductId,
                ProductSlug = p.Slug,
                ProductName = p.Name,
                ProductStatus = p.Status,
                v.Sku,
                VariantName = v.Name,
                VariantStatus = v.Status,
                v.PriceVnd,
                v.IsUniquePiece,
                Promotions = db.Set<SalePrice>()
                    .Where(s => s.VariantId == v.Id && s.StartsAt <= nowUtc && nowUtc < s.EndsAt)
                    .Select(s => new { s.SalePriceVnd, s.StartsAt, s.EndsAt })
                    .ToArray()
            }).AsSingleQuery().ToDictionaryAsync(x => x.Id, ct);

        var stockByVariant = await inventory.AvailableAsync(variantIds, ct);
        var imagesByVariant = await LoadVariantImagesAsync(variantIds, ct);

        var lines = new List<StoreCheckoutCartLineSnapshot>(rawItems.Length);
        foreach (var raw in rawItems)
        {
            if (!variantRows.TryGetValue(raw.VariantId, out var row))
            {
                continue;
            }

            imagesByVariant.TryGetValue(row.Id, out var image);
            lines.Add(new StoreCheckoutCartLineSnapshot(
                row.Id,
                row.ProductId,
                row.ProductSlug,
                row.ProductName,
                row.Sku,
                row.VariantName,
                image,
                string.Equals(row.ProductStatus, "active", StringComparison.Ordinal),
                string.Equals(row.VariantStatus, "active", StringComparison.Ordinal),
                row.PriceVnd,
                row.Promotions.Select(s => new ScheduledPrice(s.SalePriceVnd, s.StartsAt, s.EndsAt)).ToArray(),
                row.IsUniquePiece,
                stockByVariant.GetValueOrDefault(row.Id),
                raw.Quantity));
        }

        return lines;
    }

    public async Task<LockedStoreCartForCheckout?> LockCartForCheckoutAsync(
        StoreCartActor actor,
        DateTimeOffset evaluatedAt,
        CancellationToken ct)
    {
        if (db.Database.CurrentTransaction is null)
        {
            throw new InvalidOperationException("Locking a store cart for checkout requires an active transaction.");
        }

        var nowUtc = evaluatedAt.UtcDateTime;
        Persistence.Cart? cart = null;

        if (actor.CustomerAccountId is { } accountId)
        {
            await AcquireAdvisoryXactLockAsync(AccountLockKey(accountId), ct);
            cart = await db.Set<Persistence.Cart>()
                .SingleOrDefaultAsync(c => c.CustomerAccountId == accountId, ct);
        }
        else if (CartToken.IsValidFormat(actor.GuestCartToken))
        {
            var tokenHash = CartToken.Hash(actor.GuestCartToken!);
            await AcquireAdvisoryXactLockAsync(TokenLockKey(tokenHash), ct);
            cart = await db.Set<Persistence.Cart>()
                .SingleOrDefaultAsync(c => c.TokenHash == tokenHash && c.CustomerAccountId == null, ct);
        }

        if (cart is null || cart.ExpiresAt < nowUtc)
        {
            return null;
        }

        var rawItems = await db.Set<CartItem>().AsNoTracking()
            .Where(x => x.CartId == cart.Id)
            .OrderBy(x => x.AddedAt)
            .ThenBy(x => x.VariantId)
            .ToArrayAsync(ct);

        var lines = rawItems.Select(item => new StoreCheckoutCartLineSnapshot(
            item.VariantId,
            Guid.Empty,
            string.Empty,
            string.Empty,
            string.Empty,
            null,
            null,
            false,
            false,
            null,
            [],
            false,
            0,
            item.Quantity)).ToArray();

        return new LockedStoreCartForCheckout(cart.Id, lines);
    }

    public async Task<IReadOnlyDictionary<Guid, StoreImage?>> LoadVariantImagesAsync(
        IReadOnlyCollection<Guid> variantIds,
        CancellationToken ct)
    {
        if (variantIds.Count == 0)
        {
            return new Dictionary<Guid, StoreImage?>();
        }

        var distinct = variantIds.Distinct().ToArray();
        var variantProducts = await db.Set<Variant>().AsNoTracking()
            .Where(v => distinct.Contains(v.Id))
            .Select(v => new { v.Id, v.ProductId })
            .ToArrayAsync(ct);

        if (variantProducts.Length == 0)
        {
            return new Dictionary<Guid, StoreImage?>();
        }

        var productIds = variantProducts.Select(x => x.ProductId).Distinct().ToArray();
        var mediaLinks = await db.Set<ProductMedia>().AsNoTracking()
            .Where(m => productIds.Contains(m.ProductId))
            .OrderByDescending(m => m.IsCover)
            .ThenBy(m => m.SortOrder)
            .ThenBy(m => m.Id)
            .Select(m => new MediaLinkRow(m.ProductId, m.VariantId, m.AssetId, m.AltText))
            .ToArrayAsync(ct);

        var assetIds = mediaLinks.Select(m => m.AssetId).Distinct().ToArray();
        var publicAssets = assetIds.Length == 0
            ? new Dictionary<Guid, StoreImage>()
            : await LoadPublicImagesAsync(assetIds, ct);

        var result = new Dictionary<Guid, StoreImage?>(variantProducts.Length);
        foreach (var vp in variantProducts)
        {
            result[vp.Id] = ResolveImage(vp.ProductId, vp.Id, mediaLinks, publicAssets);
        }

        return result;
    }

    public async Task DeleteLockedCartAsync(Guid cartId, CancellationToken ct)
    {
        if (db.Database.CurrentTransaction is null)
        {
            throw new InvalidOperationException("Deleting a store cart after checkout requires an active transaction.");
        }

        var cart = db.Set<Persistence.Cart>().Local.SingleOrDefault(x => x.Id == cartId)
            ?? await db.Set<Persistence.Cart>().SingleOrDefaultAsync(x => x.Id == cartId, ct);

        if (cart is not null)
        {
            db.Set<Persistence.Cart>().Remove(cart);
            await db.SaveChangesAsync(ct);
        }
    }

    private async Task<Dictionary<Guid, StoreImage>> LoadPublicImagesAsync(Guid[] assetIds, CancellationToken ct)
    {
        var assets = await EfPublicImageAssets.Query(db)
            .Where(a => assetIds.Contains(a.Id) && !a.StorageKey.StartsWith("pending/"))
            .Select(a => new { a.Id, a.StorageKey, a.DefaultAlt, a.Width, a.Height })
            .ToArrayAsync(ct);

        var map = new Dictionary<Guid, StoreImage>(assets.Length);
        foreach (var asset in assets)
        {
            var url = EfPublicImageAssets.PublicUrl(media, asset.StorageKey);
            if (url is not null)
            {
                map[asset.Id] = new StoreImage(url, asset.DefaultAlt, asset.Width, asset.Height);
            }
        }

        return map;
    }

    private sealed record MediaLinkRow(Guid ProductId, Guid? VariantId, Guid AssetId, string? AltText);

    private static StoreImage? ResolveImage(
        Guid productId,
        Guid variantId,
        IReadOnlyList<MediaLinkRow> links,
        Dictionary<Guid, StoreImage> assets)
    {
        StoreImage? fallback = null;
        foreach (var link in links)
        {
            if (link.ProductId != productId)
            {
                continue;
            }

            if (!assets.TryGetValue(link.AssetId, out var image))
            {
                continue;
            }

            var resolved = image with { Alt = link.AltText ?? image.Alt };
            if (link.VariantId == variantId)
            {
                return resolved;
            }

            if (link.VariantId is null && fallback is null)
            {
                fallback = resolved;
            }
        }

        return fallback;
    }

    private Task<int> AcquireAdvisoryXactLockAsync(long key, CancellationToken ct)
        => db.Database.ExecuteSqlInterpolatedAsync($"SELECT pg_catalog.pg_advisory_xact_lock({key})", ct);

    private static long AccountLockKey(Guid accountId)
        => AdvisoryKey("TeaPremium.Cart.Account:" + accountId.ToString("N"));

    private static long TokenLockKey(string tokenHash)
        => AdvisoryKey("TeaPremium.Cart.Token:" + tokenHash);

    private static long AdvisoryKey(string value)
    {
        var bytes = SHA256.HashData(Encoding.UTF8.GetBytes(value));
        return BinaryPrimitives.ReadInt64BigEndian(bytes);
    }
}
