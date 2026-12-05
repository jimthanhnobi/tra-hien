using System.Buffers.Binary;
using System.Data;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using TeaPremium.Application.Cart;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Inventory;
using TeaPremium.Application.Results;
using TeaPremium.Application.Time;
using TeaPremium.Application.UseCases;
using TeaPremium.Domain.Pricing;
using TeaPremium.Infrastructure.Media;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.Infrastructure.Carts;

public sealed class EfStoreCartService(
    AppDbContext db,
    IUnitOfWork unitOfWork,
    IClock clock,
    ICatalogInventoryRead inventory,
    MediaStorageOptions media) : IStoreCartService, ICartMergeService
{
    private const long MinSellablePriceVnd = 1L;
    private const long MaxSellablePriceVnd = 10_000_000_000L;

    public async Task<StoreCartView> GetAsync(StoreCartActor actor, CancellationToken ct)
    {
        var at = clock.UtcNow;
        var nowUtc = at.UtcDateTime;
        await using var snapshot = await db.Database.BeginTransactionAsync(IsolationLevel.RepeatableRead, ct);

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
            return StoreCartView.Empty;
        }

        var (maxQtyPerLineWeb, _) = await ReadCartSettingsAsync(ct);
        return await BuildCartViewAsync(cartId.Value, at, maxQtyPerLineWeb, clampedVariantId: null, ct);
    }

    public async Task<Result<StoreCartMutationResult>> SetItemQuantityAsync(
        StoreCartActor actor,
        Guid variantId,
        int quantity,
        CancellationToken ct)
    {
        if (variantId == Guid.Empty || quantity < 0)
        {
            return Result.Failure<StoreCartMutationResult>(
                new Error("validation_failed", "Biến thể hoặc số lượng sản phẩm không hợp lệ.", ErrorType.Validation));
        }

        return await unitOfWork.ExecuteAsync(async innerCt =>
        {
            var at = clock.UtcNow;
            var nowUtc = at.UtcDateTime;
            var (maxQtyPerLineWeb, cartsDays) = await ReadCartSettingsAsync(innerCt);

            Persistence.Cart? cart = null;
            string? activeGuestToken = null;

            if (actor.CustomerAccountId is { } accountId)
            {
                await AcquireAdvisoryXactLockAsync(AccountLockKey(accountId), innerCt);
                cart = await db.Set<Persistence.Cart>()
                    .SingleOrDefaultAsync(c => c.CustomerAccountId == accountId, innerCt);
                if (cart is not null && cart.ExpiresAt < nowUtc)
                {
                    db.Set<Persistence.Cart>().Remove(cart);
                    await db.SaveChangesAsync(innerCt);
                    cart = null;
                }
            }
            else if (CartToken.IsValidFormat(actor.GuestCartToken))
            {
                var tokenHash = CartToken.Hash(actor.GuestCartToken!);
                await AcquireAdvisoryXactLockAsync(TokenLockKey(tokenHash), innerCt);
                cart = await db.Set<Persistence.Cart>()
                    .SingleOrDefaultAsync(c => c.TokenHash == tokenHash && c.CustomerAccountId == null, innerCt);
                if (cart is not null && cart.ExpiresAt < nowUtc)
                {
                    db.Set<Persistence.Cart>().Remove(cart);
                    await db.SaveChangesAsync(innerCt);
                    cart = null;
                }
                else if (cart is not null)
                {
                    activeGuestToken = actor.GuestCartToken;
                }
            }

            if (quantity == 0)
            {
                if (cart is null)
                {
                    return Result.Success(new StoreCartMutationResult(StoreCartView.Empty, CartCookieDirective.None));
                }

                var existing = await db.Set<CartItem>()
                    .SingleOrDefaultAsync(x => x.CartId == cart.Id && x.VariantId == variantId, innerCt);
                if (existing is not null)
                {
                    db.Set<CartItem>().Remove(existing);
                }

                cart.UpdatedAt = nowUtc;
                cart.ExpiresAt = nowUtc.AddDays(cartsDays);
                await db.SaveChangesAsync(innerCt);

                var viewAfterRemove = await BuildCartViewAsync(cart.Id, at, maxQtyPerLineWeb, clampedVariantId: null, innerCt);
                var removeCookie = activeGuestToken is not null
                    ? CartCookieDirective.Set(activeGuestToken, cartsDays)
                    : CartCookieDirective.None;
                return Result.Success(new StoreCartMutationResult(viewAfterRemove, removeCookie));
            }

            var variantInfo = await (
                from v in db.Set<Variant>().AsNoTracking()
                join p in db.Set<Product>().AsNoTracking() on v.ProductId equals p.Id
                where v.Id == variantId
                select new
                {
                    v.Id,
                    v.Status,
                    v.PriceVnd,
                    v.IsUniquePiece,
                    ProductStatus = p.Status
                }).SingleOrDefaultAsync(innerCt);

            if (variantInfo is null)
            {
                return Result.Failure<StoreCartMutationResult>(
                    new Error("not_found", "Không tìm thấy biến thể sản phẩm.", ErrorType.NotFound));
            }

            var sellable = variantInfo.ProductStatus == "active"
                && variantInfo.Status == "active"
                && variantInfo.PriceVnd is >= MinSellablePriceVnd and <= MaxSellablePriceVnd;

            if (!sellable)
            {
                return Result.Failure<StoreCartMutationResult>(
                    new Error("variant_not_sellable", "Sản phẩm hiện không mở bán.", ErrorType.BusinessRule));
            }

            var stock = await inventory.AvailableAsync([variantId], innerCt);
            var available = stock.GetValueOrDefault(variantId);
            if (available <= 0)
            {
                // Never leak raw stock values in Store API error details or data.
                return Result.Failure<StoreCartMutationResult>(
                    new Error("out_of_stock", "Sản phẩm hiện đã hết hàng.", ErrorType.BusinessRule));
            }

            var (clampedQuantity, wasClamped) = CartLineLimits.Clamp(
                quantity,
                variantInfo.IsUniquePiece,
                available,
                maxQtyPerLineWeb);

            List<CartItem> existingItems = cart is null
                ? []
                : await db.Set<CartItem>().Where(x => x.CartId == cart.Id).ToListAsync(innerCt);

            var existingLine = existingItems.SingleOrDefault(x => x.VariantId == variantId);
            if (existingLine is null && existingItems.Count >= CartLineLimits.MaxDistinctLines)
            {
                return Result.Failure<StoreCartMutationResult>(
                    new Error("cart_limit_exceeded", "Giỏ hàng đã đạt giới hạn tối đa 50 dòng sản phẩm.", ErrorType.BusinessRule));
            }

            if (cart is null)
            {
                if (actor.CustomerAccountId is { } ownerAccountId)
                {
                    cart = new Persistence.Cart
                    {
                        Id = Guid.CreateVersion7(),
                        TokenHash = CartToken.Hash(CartToken.Generate()),
                        CustomerAccountId = ownerAccountId,
                        CreatedAt = nowUtc,
                        UpdatedAt = nowUtc,
                        ExpiresAt = nowUtc.AddDays(cartsDays)
                    };
                }
                else
                {
                    activeGuestToken = CartToken.Generate();
                    cart = new Persistence.Cart
                    {
                        Id = Guid.CreateVersion7(),
                        TokenHash = CartToken.Hash(activeGuestToken),
                        CustomerAccountId = null,
                        CreatedAt = nowUtc,
                        UpdatedAt = nowUtc,
                        ExpiresAt = nowUtc.AddDays(cartsDays)
                    };
                }

                db.Set<Persistence.Cart>().Add(cart);
            }
            else
            {
                cart.UpdatedAt = nowUtc;
                cart.ExpiresAt = nowUtc.AddDays(cartsDays);
            }

            if (existingLine is not null)
            {
                existingLine.Quantity = clampedQuantity;
            }
            else
            {
                db.Set<CartItem>().Add(new CartItem
                {
                    CartId = cart.Id,
                    VariantId = variantId,
                    Quantity = clampedQuantity,
                    AddedAt = nowUtc
                });
            }

            await db.SaveChangesAsync(innerCt);

            var view = await BuildCartViewAsync(
                cart.Id,
                at,
                maxQtyPerLineWeb,
                clampedVariantId: wasClamped ? variantId : null,
                innerCt);

            var cookieDirective = activeGuestToken is not null
                ? CartCookieDirective.Set(activeGuestToken, cartsDays)
                : CartCookieDirective.None;

            return Result.Success(new StoreCartMutationResult(view, cookieDirective));
        }, ct);
    }

    public async Task<CartCookieDirective> ClearAsync(StoreCartActor actor, CancellationToken ct)
    {
        var result = await unitOfWork.ExecuteAsync(async innerCt =>
        {
            if (actor.CustomerAccountId is { } accountId)
            {
                await AcquireAdvisoryXactLockAsync(AccountLockKey(accountId), innerCt);
                var accountCart = await db.Set<Persistence.Cart>()
                    .SingleOrDefaultAsync(c => c.CustomerAccountId == accountId, innerCt);
                if (accountCart is not null)
                {
                    db.Set<Persistence.Cart>().Remove(accountCart);
                }

                return Result.Success(actor.GuestCartToken is not null ? CartCookieDirective.Clear : CartCookieDirective.None);
            }

            if (CartToken.IsValidFormat(actor.GuestCartToken))
            {
                var tokenHash = CartToken.Hash(actor.GuestCartToken!);
                await AcquireAdvisoryXactLockAsync(TokenLockKey(tokenHash), innerCt);
                var guestCart = await db.Set<Persistence.Cart>()
                    .SingleOrDefaultAsync(c => c.TokenHash == tokenHash && c.CustomerAccountId == null, innerCt);
                if (guestCart is not null)
                {
                    db.Set<Persistence.Cart>().Remove(guestCart);
                }
            }

            return Result.Success(actor.GuestCartToken is not null ? CartCookieDirective.Clear : CartCookieDirective.None);
        }, ct);

        return result.Value;
    }

    public async Task<CartMergeResult> MergeGuestCartAsync(
        Guid customerAccountId,
        string? guestCartToken,
        CancellationToken ct)
    {
        if (customerAccountId == Guid.Empty)
        {
            throw new ArgumentException("CustomerAccountId must not be empty.", nameof(customerAccountId));
        }

        if (!CartToken.IsValidFormat(guestCartToken))
        {
            return new CartMergeResult(false, 0, 0, false);
        }

        if (db.Database.CurrentTransaction is not null)
        {
            return await MergeCoreAsync(customerAccountId, guestCartToken!, ct);
        }

        var result = await unitOfWork.ExecuteAsync(
            async innerCt => Result.Success(await MergeCoreAsync(customerAccountId, guestCartToken!, innerCt)),
            ct);
        return result.Value;
    }

    private async Task<CartMergeResult> MergeCoreAsync(
        Guid customerAccountId,
        string guestCartToken,
        CancellationToken ct)
    {
        var nowUtc = clock.UtcNow.UtcDateTime;
        var tokenHash = CartToken.Hash(guestCartToken);

        // Lock both scopes in canonical ascending key order to prevent deadlocks across concurrent logins/PUTs.
        var accountKey = AccountLockKey(customerAccountId);
        var tokenKey = TokenLockKey(tokenHash);
        if (accountKey <= tokenKey)
        {
            await AcquireAdvisoryXactLockAsync(accountKey, ct);
            if (tokenKey != accountKey)
            {
                await AcquireAdvisoryXactLockAsync(tokenKey, ct);
            }
        }
        else
        {
            await AcquireAdvisoryXactLockAsync(tokenKey, ct);
            await AcquireAdvisoryXactLockAsync(accountKey, ct);
        }

        var guestCart = await db.Set<Persistence.Cart>()
            .SingleOrDefaultAsync(c => c.TokenHash == tokenHash && c.CustomerAccountId == null, ct);
        if (guestCart is null)
        {
            return new CartMergeResult(false, 0, 0, false);
        }

        if (guestCart.ExpiresAt < nowUtc)
        {
            db.Set<Persistence.Cart>().Remove(guestCart);
            await db.SaveChangesAsync(ct);
            return new CartMergeResult(false, 0, 0, false);
        }

        var guestItems = await db.Set<CartItem>()
            .Where(x => x.CartId == guestCart.Id)
            .OrderBy(x => x.AddedAt)
            .ThenBy(x => x.VariantId)
            .ToListAsync(ct);

        if (guestItems.Count == 0)
        {
            db.Set<Persistence.Cart>().Remove(guestCart);
            await db.SaveChangesAsync(ct);
            return new CartMergeResult(false, 0, 0, false);
        }

        var (maxQtyPerLineWeb, cartsDays) = await ReadCartSettingsAsync(ct);

        var accountCart = await db.Set<Persistence.Cart>()
            .SingleOrDefaultAsync(c => c.CustomerAccountId == customerAccountId, ct);

        if (accountCart is not null && accountCart.ExpiresAt < nowUtc)
        {
            db.Set<Persistence.Cart>().Remove(accountCart);
            await db.SaveChangesAsync(ct);
            accountCart = null;
        }

        List<CartItem> accountItems;
        if (accountCart is null)
        {
            accountCart = new Persistence.Cart
            {
                Id = Guid.CreateVersion7(),
                TokenHash = CartToken.Hash(CartToken.Generate()),
                CustomerAccountId = customerAccountId,
                CreatedAt = nowUtc,
                UpdatedAt = nowUtc,
                ExpiresAt = nowUtc.AddDays(cartsDays)
            };
            db.Set<Persistence.Cart>().Add(accountCart);
            accountItems = [];
        }
        else
        {
            accountCart.UpdatedAt = nowUtc;
            accountCart.ExpiresAt = nowUtc.AddDays(cartsDays);
            accountItems = await db.Set<CartItem>()
                .Where(x => x.CartId == accountCart.Id)
                .ToListAsync(ct);
        }

        var guestVariantIds = guestItems.Select(x => x.VariantId).Distinct().ToArray();
        var variantInfos = await (
            from v in db.Set<Variant>().AsNoTracking()
            join p in db.Set<Product>().AsNoTracking() on v.ProductId equals p.Id
            where guestVariantIds.Contains(v.Id)
            select new
            {
                v.Id,
                v.Status,
                v.PriceVnd,
                v.IsUniquePiece,
                ProductStatus = p.Status
            }).ToDictionaryAsync(x => x.Id, ct);

        var stockByVariant = await inventory.AvailableAsync(guestVariantIds, ct);
        var accountItemsByVariant = accountItems.ToDictionary(x => x.VariantId);

        var mergedLines = 0;
        var droppedLines = 0;
        var hadClamped = false;

        foreach (var guestItem in guestItems)
        {
            if (!variantInfos.TryGetValue(guestItem.VariantId, out var info))
            {
                droppedLines++;
                continue;
            }

            var sellable = info.ProductStatus == "active"
                && info.Status == "active"
                && info.PriceVnd is >= MinSellablePriceVnd and <= MaxSellablePriceVnd;
            var available = stockByVariant.GetValueOrDefault(guestItem.VariantId);

            if (!sellable || available <= 0)
            {
                droppedLines++;
                continue;
            }

            if (accountItemsByVariant.TryGetValue(guestItem.VariantId, out var existing))
            {
                var combined = checked(existing.Quantity + guestItem.Quantity);
                var (clamped, wasClamped) = CartLineLimits.Clamp(combined, info.IsUniquePiece, available, maxQtyPerLineWeb);
                if (wasClamped)
                {
                    hadClamped = true;
                }

                existing.Quantity = clamped;
                mergedLines++;
            }
            else
            {
                if (accountItemsByVariant.Count >= CartLineLimits.MaxDistinctLines)
                {
                    droppedLines++;
                    continue;
                }

                var (clamped, wasClamped) = CartLineLimits.Clamp(guestItem.Quantity, info.IsUniquePiece, available, maxQtyPerLineWeb);
                if (wasClamped)
                {
                    hadClamped = true;
                }

                var added = new CartItem
                {
                    CartId = accountCart.Id,
                    VariantId = guestItem.VariantId,
                    Quantity = clamped,
                    AddedAt = guestItem.AddedAt
                };
                db.Set<CartItem>().Add(added);
                accountItemsByVariant[guestItem.VariantId] = added;
                mergedLines++;
            }
        }

        // BR-CRT-04: always delete guest cart after merge so old guest cookie token can never be reused.
        db.Set<Persistence.Cart>().Remove(guestCart);
        await db.SaveChangesAsync(ct);

        return new CartMergeResult(true, mergedLines, droppedLines, hadClamped);
    }

    private async Task<StoreCartView> BuildCartViewAsync(
        Guid cartId,
        DateTimeOffset at,
        int maxQtyPerLineWeb,
        Guid? clampedVariantId,
        CancellationToken ct)
    {
        var rawItems = await db.Set<CartItem>().AsNoTracking()
            .Where(x => x.CartId == cartId)
            .OrderBy(x => x.AddedAt)
            .ThenBy(x => x.VariantId)
            .ToArrayAsync(ct);

        if (rawItems.Length == 0)
        {
            return StoreCartView.Empty;
        }

        var variantIds = rawItems.Select(x => x.VariantId).Distinct().ToArray();
        var instant = at.UtcDateTime;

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
                    .Where(s => s.VariantId == v.Id && s.StartsAt <= instant && instant < s.EndsAt)
                    .Select(s => new { s.SalePriceVnd, s.StartsAt, s.EndsAt })
                    .ToArray()
            }).AsSingleQuery().ToDictionaryAsync(x => x.Id, ct);

        var stockByVariant = await inventory.AvailableAsync(variantIds, ct);
        var zeroUniqueIds = variantRows.Values
            .Where(v => v.IsUniquePiece && stockByVariant.GetValueOrDefault(v.Id) <= 0)
            .Select(v => v.Id)
            .ToArray();
        IReadOnlySet<Guid> soldUniqueIds = zeroUniqueIds.Length == 0
            ? new HashSet<Guid>()
            : await inventory.SoldUniqueVariantIdsAsync(zeroUniqueIds, ct);

        var productIds = variantRows.Values.Select(v => v.ProductId).Distinct().ToArray();
        MediaLinkRow[] mediaLinks = productIds.Length == 0
            ? []
            : await db.Set<ProductMedia>().AsNoTracking()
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

        var items = new List<StoreCartItemView>(rawItems.Length);
        var warnings = new List<StoreCartWarning>();
        var totalQuantity = 0;
        long merchandiseVnd = 0;
        var hasUnavailable = false;

        foreach (var raw in rawItems)
        {
            if (!variantRows.TryGetValue(raw.VariantId, out var row))
            {
                continue;
            }

            var image = ResolveImage(row.ProductId, row.Id, mediaLinks, publicAssets);
            var sellable = row.ProductStatus == "active"
                && row.VariantStatus == "active"
                && row.PriceVnd is >= MinSellablePriceVnd and <= MaxSellablePriceVnd;

            if (!sellable)
            {
                hasUnavailable = true;
                items.Add(new StoreCartItemView(
                    row.Id,
                    row.ProductSlug,
                    row.ProductName,
                    row.Sku,
                    row.VariantName,
                    image,
                    row.IsUniquePiece,
                    raw.Quantity,
                    null,
                    null,
                    0,
                    false,
                    "variant_not_sellable",
                    "out_of_stock",
                    false));
                warnings.Add(new StoreCartWarning("variant_not_sellable", row.Id, "Sản phẩm hiện không còn mở bán."));
                continue;
            }

            var price = PricingCalculator.Calculate(
                true,
                row.PriceVnd,
                row.Promotions.Select(s => new ScheduledPrice(s.SalePriceVnd, s.StartsAt, s.EndsAt)),
                at)!;

            var available = stockByVariant.GetValueOrDefault(row.Id);
            if (available <= 0)
            {
                hasUnavailable = true;
                var availability = row.IsUniquePiece && soldUniqueIds.Contains(row.Id) ? "sold" : "out_of_stock";
                items.Add(new StoreCartItemView(
                    row.Id,
                    row.ProductSlug,
                    row.ProductName,
                    row.Sku,
                    row.VariantName,
                    image,
                    row.IsUniquePiece,
                    raw.Quantity,
                    price.BasePriceVnd,
                    price.EffectivePriceVnd,
                    0,
                    false,
                    "out_of_stock",
                    availability,
                    false));
                warnings.Add(new StoreCartWarning("out_of_stock", row.Id, "Sản phẩm đã hết hàng."));
                continue;
            }

            var (effectiveQty, clampedOnRead) = CartLineLimits.Clamp(
                raw.Quantity,
                row.IsUniquePiece,
                available,
                maxQtyPerLineWeb);
            if (clampedOnRead || clampedVariantId == row.Id)
            {
                warnings.Add(new StoreCartWarning(
                    "quantity_adjusted",
                    row.Id,
                    "Số lượng đã được điều chỉnh về mức tối đa có thể mua."));
            }

            var lineTotal = checked((long)effectiveQty * price.EffectivePriceVnd);
            totalQuantity = checked(totalQuantity + effectiveQty);
            merchandiseVnd = checked(merchandiseVnd + lineTotal);

            items.Add(new StoreCartItemView(
                row.Id,
                row.ProductSlug,
                row.ProductName,
                row.Sku,
                row.VariantName,
                image,
                row.IsUniquePiece,
                effectiveQty,
                price.BasePriceVnd,
                price.EffectivePriceVnd,
                lineTotal,
                true,
                null,
                "in_stock",
                available is > 0 and <= 3));
        }

        return new StoreCartView(items, totalQuantity, merchandiseVnd, hasUnavailable, warnings);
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
        // Links are pre-sorted by IsCover DESC, SortOrder ASC, Id ASC.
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

    private async Task<(int MaxQuantityPerLineWeb, int CartsDays)> ReadCartSettingsAsync(CancellationToken ct)
    {
        var rows = await db.Settings.AsNoTracking()
            .Where(x => x.Key == "orders.max_quantity_per_line_web" || x.Key == "retention.carts_days")
            .ToDictionaryAsync(x => x.Key, x => x.Value, StringComparer.Ordinal, ct);

        return (
            ParsePositiveInt(rows, "orders.max_quantity_per_line_web", CartLineLimits.DefaultMaxQuantityPerLineWeb),
            ParsePositiveInt(rows, "retention.carts_days", CartLineLimits.DefaultCartRetentionDays));
    }

    private static int ParsePositiveInt(Dictionary<string, string> values, string key, int fallback)
    {
        if (!values.TryGetValue(key, out var raw) || string.IsNullOrWhiteSpace(raw))
        {
            return fallback;
        }

        try
        {
            using var doc = JsonDocument.Parse(raw);
            if (doc.RootElement.ValueKind == JsonValueKind.Number
                && doc.RootElement.TryGetInt32(out var parsed)
                && parsed >= 1)
            {
                return parsed;
            }
        }
        catch (JsonException)
        {
            // Keep safe default.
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
