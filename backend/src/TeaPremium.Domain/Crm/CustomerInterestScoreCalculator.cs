namespace TeaPremium.Domain.Crm;

public readonly record struct CustomerInterestKey(
    string InterestType,
    Guid? RefId,
    string? PriceBand);

public sealed record CustomerInterestOrderLineInput(
    Guid OrderId,
    Guid ProductTypeId,
    Guid? MaterialId,
    Guid? ArtisanId,
    Guid? PrimaryCategoryId,
    long UnitPriceVnd);

public sealed record ComputedOrderInterest(
    string InterestType,
    Guid? RefId,
    string? PriceBand,
    int Score)
{
    public CustomerInterestKey Key => new(InterestType, RefId, PriceBand);
}

// BR-CRM-08 (04-business-rules.md:252, Owner-approved 2026-11-27 C2 / ASSUMPTION-P211-02 = A):
// - Computes deterministic source='order' customer interests from qualifying (non-excluded) delivered orders
//   including is_backfilled=true orders (BR-ORD-09) and excluding BR-RET-04 fully-refunded orders.
// - Each order line adds score +1 (NOT * quantity) for:
//   material (if present), artisan (if present), product_type, category (primary category if present),
//   and price_band by unit_price_vnd (under_1m < 1,000,000 <= 1m_3m < 3,000,000 <= 3m_10m < 10,000,000 <= over_10m).
public static class CustomerInterestScoreCalculator
{
    public const long Band1mThresholdVnd = 1_000_000L;
    public const long Band3mThresholdVnd = 3_000_000L;
    public const long Band10mThresholdVnd = 10_000_000L;

    public static string ResolvePriceBand(long unitPriceVnd)
    {
        if (unitPriceVnd < 0)
        {
            throw new DomainException("validation_failed", "Đơn giá dòng hàng không được âm.");
        }

        if (unitPriceVnd < Band1mThresholdVnd)
        {
            return CustomerRules.PriceBandUnder1m;
        }

        if (unitPriceVnd < Band3mThresholdVnd)
        {
            return CustomerRules.PriceBand1m3m;
        }

        if (unitPriceVnd < Band10mThresholdVnd)
        {
            return CustomerRules.PriceBand3m10m;
        }

        return CustomerRules.PriceBandOver10m;
    }

    public static IReadOnlyList<ComputedOrderInterest> ComputeForOrders(
        IReadOnlySet<Guid> includedOrderIds,
        IReadOnlyList<CustomerInterestOrderLineInput> allDeliveredOrderLines)
    {
        ArgumentNullException.ThrowIfNull(includedOrderIds);
        ArgumentNullException.ThrowIfNull(allDeliveredOrderLines);

        if (includedOrderIds.Count == 0 || allDeliveredOrderLines.Count == 0)
        {
            return [];
        }

        var qualifying = new List<CustomerInterestOrderLineInput>(allDeliveredOrderLines.Count);
        foreach (var line in allDeliveredOrderLines)
        {
            if (includedOrderIds.Contains(line.OrderId))
            {
                qualifying.Add(line);
            }
        }

        return Compute(qualifying);
    }

    public static IReadOnlyList<ComputedOrderInterest> Compute(
        IReadOnlyList<CustomerInterestOrderLineInput> qualifyingLines)
    {
        ArgumentNullException.ThrowIfNull(qualifyingLines);

        if (qualifyingLines.Count == 0)
        {
            return [];
        }

        var scores = new Dictionary<CustomerInterestKey, int>();

        foreach (var line in qualifyingLines)
        {
            if (line.ProductTypeId != Guid.Empty)
            {
                Increment(scores, new CustomerInterestKey(CustomerRules.InterestTypeProductType, line.ProductTypeId, null));
            }

            if (line.MaterialId is { } materialId && materialId != Guid.Empty)
            {
                Increment(scores, new CustomerInterestKey(CustomerRules.InterestTypeMaterial, materialId, null));
            }

            if (line.ArtisanId is { } artisanId && artisanId != Guid.Empty)
            {
                Increment(scores, new CustomerInterestKey(CustomerRules.InterestTypeArtisan, artisanId, null));
            }

            if (line.PrimaryCategoryId is { } categoryId && categoryId != Guid.Empty)
            {
                Increment(scores, new CustomerInterestKey(CustomerRules.InterestTypeCategory, categoryId, null));
            }

            var priceBand = ResolvePriceBand(line.UnitPriceVnd);
            Increment(scores, new CustomerInterestKey(CustomerRules.InterestTypePriceBand, null, priceBand));
        }

        return scores
            .Select(kv => new ComputedOrderInterest(kv.Key.InterestType, kv.Key.RefId, kv.Key.PriceBand, kv.Value))
            .OrderBy(x => x.InterestType, StringComparer.Ordinal)
            .ThenBy(x => x.RefId?.ToString("D") ?? "", StringComparer.Ordinal)
            .ThenBy(x => x.PriceBand ?? "", StringComparer.Ordinal)
            .ToArray();
    }

    private static void Increment(Dictionary<CustomerInterestKey, int> scores, CustomerInterestKey key)
    {
        scores[key] = checked(scores.GetValueOrDefault(key) + 1);
    }
}
