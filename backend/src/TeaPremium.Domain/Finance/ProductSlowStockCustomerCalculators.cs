using TeaPremium.Domain.Orders;

namespace TeaPremium.Domain.Finance;

/// <summary>
/// Valid grouping dimensions for BR-FIN-07 product profitability reporting (P4-04, GAP-P4-03/09).
/// </summary>
public static class ProductReportGroupBy
{
    public const string Product = "product";
    public const string Type = "type";
    public const string Material = "material";
    public const string Artisan = "artisan";

    public static readonly IReadOnlyList<string> All =
    [
        Product,
        Type,
        Material,
        Artisan
    ];

    public static bool IsValid(string? value) =>
        value is Product or Type or Material or Artisan;
}

/// <summary>
/// Valid sort orders for BR-FIN-07 product profitability reporting (P4-04, FR-FIN-05).
/// </summary>
public static class ProductReportSortBy
{
    public const string Revenue = "revenue";
    public const string Quantity = "quantity";
    public const string Profit = "profit";

    public static readonly IReadOnlyList<string> All =
    [
        Revenue,
        Quantity,
        Profit
    ];

    public static bool IsValid(string? value) =>
        value is Revenue or Quantity or Profit;
}

public sealed record ProductReportOrderInput(
    Guid OrderId,
    long SubtotalVnd,
    long DiscountVnd);

public sealed record ProductReportOrderLineInput(
    Guid OrderLineId,
    Guid OrderId,
    Guid ProductId,
    string ProductSkuBase,
    string ProductName,
    Guid ProductTypeId,
    string ProductTypeCode,
    string ProductTypeName,
    Guid? MaterialId,
    string? MaterialSlug,
    string? MaterialName,
    Guid? ArtisanId,
    string? ArtisanSlug,
    string? ArtisanName,
    int Quantity,
    long LineTotalVnd,
    long? UnitCostVnd);

public sealed record AllocatedOrderLine(
    Guid OrderLineId,
    long LineTotalVnd,
    long AllocatedDiscountVnd,
    long LineNetRevenueVnd,
    long SoldCogsVnd,
    long LineGrossProfitVnd,
    bool HasMissingCost);

public sealed record ProductReportRow(
    Guid? GroupId,
    string Key,
    string? Code,
    string Name,
    long OrdersCount,
    long QuantitySold,
    long GrossLineTotalVnd,
    long AllocatedDiscountVnd,
    long LineNetRevenueVnd,
    long SoldCogsVnd,
    long LineGrossProfitVnd,
    long MissingCostLinesCount);

public sealed record ProductReportTotals(
    long DeliveredOrdersCount,
    long QuantitySold,
    long GrossLineTotalVnd,
    long AllocatedDiscountVnd,
    long LineNetRevenueVnd,
    long SoldCogsVnd,
    long LineGrossProfitVnd,
    long MissingCostLinesCount);

public sealed record ProductReportResult(
    string GroupBy,
    string SortBy,
    IReadOnlyList<ProductReportRow> Items,
    ProductReportTotals Totals);

/// <summary>
/// Pure deterministic BR-FIN-07 product profitability calculator (P4-04, GAP-P4-03/08/09).
/// Allocates order-level discounts using Largest Remainder with canonical UUID order_lines.id ASC tie-break,
/// uses checked signed long arithmetic without clamping &lt; 0, and groups NULL material/artisan into "Chưa phân loại"
/// so all 4 dimensions reconcile 100% with P&amp;L.R1 and P&amp;L.C1.
/// </summary>
public static class ProductReportCalculator
{
    public const string UnclassifiedKey = "unclassified";
    public const string UnclassifiedName = "Chưa phân loại";

    public const string MetricDefinitionNote =
        "Chỉ số cấp dòng hàng (line_R1 sau phân bổ giảm giá đơn theo Largest Remainder, line_C1, line_GP = line_R1 - line_C1); " +
        "chưa gồm phí ship thu khách (S), hoàn tiền (RF), hoàn kho (C2) và các chi phí F/M/X cấp đơn/kỳ.";

    /// <summary>
    /// Compares two UUIDs in canonical RFC-4122 big-endian byte order, matching PostgreSQL's `ORDER BY id ASC`.
    /// </summary>
    public static int CompareUuidAscending(Guid left, Guid right) =>
        string.CompareOrdinal(left.ToString("D"), right.ToString("D"));

    /// <summary>
    /// Allocates <paramref name="orderDiscountVnd"/> across <paramref name="lines"/> using Largest Remainder
    /// with tie-break strictly on canonical UUID <c>order_lines.id ASC</c>.
    /// Guarantees <c>sum(AllocatedDiscountVnd) == orderDiscountVnd</c> and <c>sum(LineNetRevenueVnd) == sum(LineTotalVnd) - orderDiscountVnd</c>.
    /// </summary>
    public static IReadOnlyList<AllocatedOrderLine> AllocateOrderDiscount(
        long orderDiscountVnd,
        IReadOnlyList<(Guid OrderLineId, int Quantity, long LineTotalVnd, long? UnitCostVnd)> lines)
    {
        ArgumentNullException.ThrowIfNull(lines);
        if (orderDiscountVnd < 0)
            throw new ArgumentOutOfRangeException(nameof(orderDiscountVnd), "Order discount cannot be negative.");

        if (lines.Count == 0)
            return [];

        var sorted = lines.ToArray();
        Array.Sort(sorted, static (a, b) => CompareUuidAscending(a.OrderLineId, b.OrderLineId));

        long totalLineValue = 0L;
        checked
        {
            foreach (var line in sorted)
            {
                if (line.Quantity < 0)
                    throw new ArgumentOutOfRangeException(nameof(lines), "Order line quantity cannot be negative.");
                if (line.LineTotalVnd < 0)
                    throw new ArgumentOutOfRangeException(nameof(lines), "Order line total cannot be negative.");
                if (line.UnitCostVnd is < 0)
                    throw new ArgumentOutOfRangeException(nameof(lines), "Order line unit cost cannot be negative.");

                totalLineValue += line.LineTotalVnd;
            }
        }

        if (orderDiscountVnd > totalLineValue)
        {
            throw new InvalidOperationException(
                $"Order discount ({orderDiscountVnd}) exceeds sum of order lines ({totalLineValue}).");
        }

        var allocations = new long[sorted.Length];

        if (orderDiscountVnd > 0 && totalLineValue > 0)
        {
            var remainders = new Int128[sorted.Length];
            var indices = new int[sorted.Length];
            long allocatedSum = 0L;
            Int128 denom = totalLineValue;

            checked
            {
                for (var i = 0; i < sorted.Length; i++)
                {
                    Int128 numerator = (Int128)orderDiscountVnd * sorted[i].LineTotalVnd;
                    var floorShare = (long)(numerator / denom);
                    allocations[i] = floorShare;
                    remainders[i] = numerator % denom;
                    indices[i] = i;
                    allocatedSum += floorShare;
                }
            }

            var remaining = checked(orderDiscountVnd - allocatedSum);
            if (remaining > 0)
            {
                Array.Sort(indices, (leftIdx, rightIdx) =>
                {
                    var remCmp = remainders[rightIdx].CompareTo(remainders[leftIdx]);
                    if (remCmp != 0)
                        return remCmp;

                    // sorted[] is already ordered by canonical UUID order_lines.id ASC.
                    return leftIdx.CompareTo(rightIdx);
                });

                checked
                {
                    for (var k = 0; k < remaining; k++)
                        allocations[indices[k]] += 1L;
                }
            }
        }

        var result = new AllocatedOrderLine[sorted.Length];
        checked
        {
            for (var i = 0; i < sorted.Length; i++)
            {
                var line = sorted[i];
                var alloc = allocations[i];
                var lineR1 = line.LineTotalVnd - alloc;
                var lineC1 = line.UnitCostVnd.HasValue ? (long)line.Quantity * line.UnitCostVnd.Value : 0L;
                var lineGp = lineR1 - lineC1;

                result[i] = new AllocatedOrderLine(
                    OrderLineId: line.OrderLineId,
                    LineTotalVnd: line.LineTotalVnd,
                    AllocatedDiscountVnd: alloc,
                    LineNetRevenueVnd: lineR1,
                    SoldCogsVnd: lineC1,
                    LineGrossProfitVnd: lineGp,
                    HasMissingCost: !line.UnitCostVnd.HasValue);
            }
        }

        return result;
    }

    public static ProductReportResult Calculate(
        string groupBy,
        string sortBy,
        IReadOnlyList<ProductReportOrderInput> recognizedOrders,
        IReadOnlyList<ProductReportOrderLineInput> orderLines)
    {
        if (!ProductReportGroupBy.IsValid(groupBy))
            throw new ArgumentOutOfRangeException(nameof(groupBy), groupBy, "Unsupported product report groupBy.");
        if (!ProductReportSortBy.IsValid(sortBy))
            throw new ArgumentOutOfRangeException(nameof(sortBy), sortBy, "Unsupported product report sortBy.");

        ArgumentNullException.ThrowIfNull(recognizedOrders);
        ArgumentNullException.ThrowIfNull(orderLines);

        var linesByOrder = new Dictionary<Guid, List<ProductReportOrderLineInput>>(recognizedOrders.Count);
        foreach (var line in orderLines)
        {
            if (!linesByOrder.TryGetValue(line.OrderId, out var list))
            {
                list = [];
                linesByOrder[line.OrderId] = list;
            }

            list.Add(line);
        }

        var buckets = new Dictionary<string, MutableGroupBucket>(StringComparer.Ordinal);
        long totalQuantity = 0L;
        long totalGrossLine = 0L;
        long totalAllocatedDiscount = 0L;
        long totalLineR1 = 0L;
        long totalSoldCogs = 0L;
        long totalMissingCostLines = 0L;

        checked
        {
            foreach (var order in recognizedOrders)
            {
                if (!linesByOrder.TryGetValue(order.OrderId, out var linesForOrder) || linesForOrder.Count == 0)
                    continue;

                var lineById = new Dictionary<Guid, ProductReportOrderLineInput>(linesForOrder.Count);
                var allocationInput = new (Guid OrderLineId, int Quantity, long LineTotalVnd, long? UnitCostVnd)[linesForOrder.Count];
                for (var i = 0; i < linesForOrder.Count; i++)
                {
                    var l = linesForOrder[i];
                    lineById[l.OrderLineId] = l;
                    allocationInput[i] = (l.OrderLineId, l.Quantity, l.LineTotalVnd, l.UnitCostVnd);
                }

                var allocated = AllocateOrderDiscount(order.DiscountVnd, allocationInput);
                foreach (var alloc in allocated)
                {
                    var src = lineById[alloc.OrderLineId];
                    var (groupId, key, code, name) = ResolveGroup(groupBy, src);

                    if (!buckets.TryGetValue(key, out var bucket))
                    {
                        bucket = new MutableGroupBucket(groupId, key, code, name);
                        buckets[key] = bucket;
                    }

                    bucket.OrderIds.Add(order.OrderId);
                    bucket.QuantitySold += src.Quantity;
                    bucket.GrossLineTotalVnd += alloc.LineTotalVnd;
                    bucket.AllocatedDiscountVnd += alloc.AllocatedDiscountVnd;
                    bucket.LineNetRevenueVnd += alloc.LineNetRevenueVnd;
                    bucket.SoldCogsVnd += alloc.SoldCogsVnd;
                    if (alloc.HasMissingCost)
                        bucket.MissingCostLinesCount += 1L;

                    totalQuantity += src.Quantity;
                    totalGrossLine += alloc.LineTotalVnd;
                    totalAllocatedDiscount += alloc.AllocatedDiscountVnd;
                    totalLineR1 += alloc.LineNetRevenueVnd;
                    totalSoldCogs += alloc.SoldCogsVnd;
                    if (alloc.HasMissingCost)
                        totalMissingCostLines += 1L;
                }
            }

            var items = new List<ProductReportRow>(buckets.Count);
            foreach (var bucket in buckets.Values)
            {
                var lineGp = bucket.LineNetRevenueVnd - bucket.SoldCogsVnd;
                items.Add(new ProductReportRow(
                    GroupId: bucket.GroupId,
                    Key: bucket.Key,
                    Code: bucket.Code,
                    Name: bucket.Name,
                    OrdersCount: bucket.OrderIds.Count,
                    QuantitySold: bucket.QuantitySold,
                    GrossLineTotalVnd: bucket.GrossLineTotalVnd,
                    AllocatedDiscountVnd: bucket.AllocatedDiscountVnd,
                    LineNetRevenueVnd: bucket.LineNetRevenueVnd,
                    SoldCogsVnd: bucket.SoldCogsVnd,
                    LineGrossProfitVnd: lineGp,
                    MissingCostLinesCount: bucket.MissingCostLinesCount));
            }

            items.Sort((a, b) =>
            {
                var primary = sortBy switch
                {
                    ProductReportSortBy.Quantity => b.QuantitySold.CompareTo(a.QuantitySold),
                    ProductReportSortBy.Profit => b.LineGrossProfitVnd.CompareTo(a.LineGrossProfitVnd),
                    _ => b.LineNetRevenueVnd.CompareTo(a.LineNetRevenueVnd)
                };
                if (primary != 0)
                    return primary;

                var secondary = b.LineNetRevenueVnd.CompareTo(a.LineNetRevenueVnd);
                if (secondary != 0)
                    return secondary;

                var qtyCmp = b.QuantitySold.CompareTo(a.QuantitySold);
                if (qtyCmp != 0)
                    return qtyCmp;

                var nameCmp = StringComparer.Ordinal.Compare(a.Name, b.Name);
                if (nameCmp != 0)
                    return nameCmp;

                return StringComparer.Ordinal.Compare(a.Key, b.Key);
            });

            var totals = new ProductReportTotals(
                DeliveredOrdersCount: recognizedOrders.Count,
                QuantitySold: totalQuantity,
                GrossLineTotalVnd: totalGrossLine,
                AllocatedDiscountVnd: totalAllocatedDiscount,
                LineNetRevenueVnd: totalLineR1,
                SoldCogsVnd: totalSoldCogs,
                LineGrossProfitVnd: totalLineR1 - totalSoldCogs,
                MissingCostLinesCount: totalMissingCostLines);

            return new ProductReportResult(
                GroupBy: groupBy,
                SortBy: sortBy,
                Items: items,
                Totals: totals);
        }
    }

    private static (Guid? GroupId, string Key, string? Code, string Name) ResolveGroup(
        string groupBy,
        ProductReportOrderLineInput line) =>
        groupBy switch
        {
            ProductReportGroupBy.Product => (
                line.ProductId,
                line.ProductId.ToString("D"),
                line.ProductSkuBase,
                line.ProductName),
            ProductReportGroupBy.Type => (
                line.ProductTypeId,
                line.ProductTypeId.ToString("D"),
                line.ProductTypeCode,
                line.ProductTypeName),
            ProductReportGroupBy.Material => line.MaterialId.HasValue
                ? (line.MaterialId.Value, line.MaterialId.Value.ToString("D"), line.MaterialSlug, line.MaterialName ?? UnclassifiedName)
                : (null, UnclassifiedKey, null, UnclassifiedName),
            ProductReportGroupBy.Artisan => line.ArtisanId.HasValue
                ? (line.ArtisanId.Value, line.ArtisanId.Value.ToString("D"), line.ArtisanSlug, line.ArtisanName ?? UnclassifiedName)
                : (null, UnclassifiedKey, null, UnclassifiedName),
            _ => throw new ArgumentOutOfRangeException(nameof(groupBy), groupBy, "Unsupported product report groupBy.")
        };

    private sealed class MutableGroupBucket(Guid? groupId, string key, string? code, string name)
    {
        public Guid? GroupId { get; } = groupId;
        public string Key { get; } = key;
        public string? Code { get; } = code;
        public string Name { get; } = name;
        public HashSet<Guid> OrderIds { get; } = [];
        public long QuantitySold;
        public long GrossLineTotalVnd;
        public long AllocatedDiscountVnd;
        public long LineNetRevenueVnd;
        public long SoldCogsVnd;
        public long MissingCostLinesCount;
    }
}

public sealed record SlowStockCandidateInput(
    Guid VariantId,
    Guid ProductId,
    string Sku,
    string ProductName,
    string? VariantName,
    string ProductTypeName,
    string? MaterialName,
    string? ArtisanName,
    string ProductStatus,
    string VariantStatus,
    bool IsUniquePiece,
    int OnHand,
    int Reserved,
    long? AvgCostVnd,
    DateTime? LastSaleAtUtc,
    DateTime? LastInboundAtUtc,
    DateTime VariantCreatedAtUtc);

public sealed record SlowStockItem(
    Guid VariantId,
    Guid ProductId,
    string Sku,
    string ProductName,
    string? VariantName,
    string ProductTypeName,
    string MaterialName,
    string ArtisanName,
    string ProductStatus,
    string VariantStatus,
    bool IsUniquePiece,
    int OnHand,
    int Reserved,
    int Available,
    long? AvgCostVnd,
    long? InventoryValueVnd,
    DateTime? LastSaleAtUtc,
    DateTime? LastInboundAtUtc,
    DateTime VariantCreatedAtUtc,
    DateTime ReferenceActivityAtUtc,
    int DaysWithoutSale);

public sealed record SlowStockReportResult(
    int DaysThreshold,
    DateTime CutoffUtc,
    IReadOnlyList<SlowStockItem> Items,
    long TotalSlowVariantsCount,
    long TotalOnHandQuantity,
    long TotalInventoryValueVnd,
    long MissingAvgCostCount,
    bool HasIncompleteValuation,
    string? WarningMessage);

/// <summary>
/// Pure deterministic BR-FIN-07 slow-moving inventory calculator (P4-04, GAP-P4-03/07/09).
/// Filters on_hand &gt; 0 and COALESCE(last_sale_at, last_inbound_at, variant.created_at) &lt;= cutoff(days),
/// retains inactive variants still tying up stock capital, and tracks inventoryValueVnd + missingAvgCostCount.
/// </summary>
public static class SlowStockCalculator
{
    public const int DefaultDays = 90;
    public const int MinDays = 1;
    public const int MaxDays = 3650;

    public const string IncompleteValuationWarning =
        "Thiếu giá vốn bình quân ở một số biến thể tồn lâu; tổng giá trị tồn kho chưa đầy đủ.";

    public static bool IsValidDays(int days) => days is >= MinDays and <= MaxDays;

    public static SlowStockReportResult Calculate(
        int days,
        DateTimeOffset nowUtc,
        IReadOnlyList<SlowStockCandidateInput> candidates)
    {
        if (!IsValidDays(days))
            throw new ArgumentOutOfRangeException(nameof(days), days, $"Days threshold must be between {MinDays} and {MaxDays}.");

        ArgumentNullException.ThrowIfNull(candidates);

        var now = nowUtc.UtcDateTime;
        var cutoffUtc = now.AddDays(-days);

        var items = new List<SlowStockItem>();
        long totalOnHand = 0L;
        long totalInventoryValueVnd = 0L;
        long missingAvgCostCount = 0L;

        checked
        {
            foreach (var c in candidates)
            {
                if (c.OnHand <= 0)
                    continue;
                if (c.Reserved < 0 || c.Reserved > c.OnHand)
                    throw new ArgumentOutOfRangeException(nameof(candidates), "Invalid reserved stock quantity.");
                if (c.AvgCostVnd is < 0)
                    throw new ArgumentOutOfRangeException(nameof(candidates), "Average cost cannot be negative.");

                var referenceActivityUtc = c.LastSaleAtUtc ?? c.LastInboundAtUtc ?? c.VariantCreatedAtUtc;
                if (referenceActivityUtc > cutoffUtc)
                    continue;

                var daysWithoutSale = (int)Math.Floor((now - referenceActivityUtc).TotalDays);
                if (daysWithoutSale < 0)
                    daysWithoutSale = 0;

                long? inventoryValueVnd = c.AvgCostVnd.HasValue
                    ? (long)c.OnHand * c.AvgCostVnd.Value
                    : null;

                if (inventoryValueVnd.HasValue)
                    totalInventoryValueVnd += inventoryValueVnd.Value;
                else
                    missingAvgCostCount += 1L;

                totalOnHand += c.OnHand;

                items.Add(new SlowStockItem(
                    VariantId: c.VariantId,
                    ProductId: c.ProductId,
                    Sku: c.Sku,
                    ProductName: c.ProductName,
                    VariantName: c.VariantName,
                    ProductTypeName: c.ProductTypeName,
                    MaterialName: string.IsNullOrWhiteSpace(c.MaterialName) ? ProductReportCalculator.UnclassifiedName : c.MaterialName,
                    ArtisanName: string.IsNullOrWhiteSpace(c.ArtisanName) ? ProductReportCalculator.UnclassifiedName : c.ArtisanName,
                    ProductStatus: c.ProductStatus,
                    VariantStatus: c.VariantStatus,
                    IsUniquePiece: c.IsUniquePiece,
                    OnHand: c.OnHand,
                    Reserved: c.Reserved,
                    Available: c.OnHand - c.Reserved,
                    AvgCostVnd: c.AvgCostVnd,
                    InventoryValueVnd: inventoryValueVnd,
                    LastSaleAtUtc: c.LastSaleAtUtc,
                    LastInboundAtUtc: c.LastInboundAtUtc,
                    VariantCreatedAtUtc: c.VariantCreatedAtUtc,
                    ReferenceActivityAtUtc: referenceActivityUtc,
                    DaysWithoutSale: daysWithoutSale));
            }
        }

        items.Sort(static (a, b) =>
        {
            var valueCmp = (b.InventoryValueVnd ?? 0L).CompareTo(a.InventoryValueVnd ?? 0L);
            if (valueCmp != 0)
                return valueCmp;

            var ageCmp = a.ReferenceActivityAtUtc.CompareTo(b.ReferenceActivityAtUtc);
            if (ageCmp != 0)
                return ageCmp;

            var qtyCmp = b.OnHand.CompareTo(a.OnHand);
            if (qtyCmp != 0)
                return qtyCmp;

            var skuCmp = StringComparer.Ordinal.Compare(a.Sku, b.Sku);
            if (skuCmp != 0)
                return skuCmp;

            return ProductReportCalculator.CompareUuidAscending(a.VariantId, b.VariantId);
        });

        var hasIncompleteValuation = missingAvgCostCount > 0;

        return new SlowStockReportResult(
            DaysThreshold: days,
            CutoffUtc: cutoffUtc,
            Items: items,
            TotalSlowVariantsCount: items.Count,
            TotalOnHandQuantity: totalOnHand,
            TotalInventoryValueVnd: totalInventoryValueVnd,
            MissingAvgCostCount: missingAvgCostCount,
            HasIncompleteValuation: hasIncompleteValuation,
            WarningMessage: hasIncompleteValuation ? IncompleteValuationWarning : null);
    }
}

public sealed record CustomerReportCustomerInput(
    Guid CustomerId,
    bool HadLegacyPurchase,
    bool IsMerged);

public sealed record CustomerReportOrderInput(
    Guid OrderId,
    Guid CustomerId,
    long SubtotalVnd,
    long DiscountVnd,
    long TotalVnd,
    DateTime DeliveredAtUtc,
    bool IsBackfilled);

public sealed record CustomerReportMetrics(
    long DeliveredOrdersCount,
    long GrossMerchandiseVnd,
    long AverageOrderValueVnd,
    long ActiveCustomersCount,
    long NewCustomersCount,
    long ReturningCustomersCount,
    long NewCustomerOrdersCount,
    long ReturningCustomerOrdersCount,
    long NewCustomerGrossMerchandiseVnd,
    long ReturningCustomerGrossMerchandiseVnd,
    long CustomersWithPurchasesCount,
    long RepeatCustomersCount,
    decimal RepeatPurchaseRatePercent);

/// <summary>
/// Pure deterministic BR-FIN-06 customer analytics calculator (P4-04, GAP-P4-03/07/08/09).
/// Enforces mutually exclusive returning/new partition on active customers in period (new + returning == activeCustomers),
/// honors BR-RET-04 via CustomerOrderStatsCalculator and includes backfilled orders for prior/lifetime purchase history,
/// computes half-up AOV and repeat purchase rate, and exposes zero PII or COGS/profit data.
/// </summary>
public static class CustomerReportCalculator
{
    public static long RoundHalfUpDivide(long numerator, long denominator)
    {
        if (denominator <= 0)
            throw new ArgumentOutOfRangeException(nameof(denominator), "Denominator must be positive.");

        if (numerator == 0)
            return 0L;

        Int128 absNum = numerator < 0 ? -(Int128)numerator : (Int128)numerator;
        Int128 denom = denominator;
        var rounded = (long)((absNum * 2 + denom) / (denom * 2));
        return numerator < 0 ? checked(-rounded) : rounded;
    }

    public static CustomerReportMetrics Calculate(
        DateTime periodFromUtc,
        DateTime periodToUtc,
        bool includeBackfilled,
        IReadOnlyList<CustomerReportCustomerInput> customers,
        IReadOnlyList<CustomerReportOrderInput> deliveredOrdersUpToPeriodEnd,
        IReadOnlySet<Guid> brRet04ExcludedOrderIds)
    {
        ArgumentNullException.ThrowIfNull(customers);
        ArgumentNullException.ThrowIfNull(deliveredOrdersUpToPeriodEnd);
        ArgumentNullException.ThrowIfNull(brRet04ExcludedOrderIds);

        var customerById = new Dictionary<Guid, CustomerReportCustomerInput>(customers.Count);
        foreach (var c in customers)
            customerById[c.CustomerId] = c;

        // 1. Recognized orders in [periodFromUtc, periodToUtc) honoring includeBackfilled (BR-FIN-01).
        // 2. Prior valid delivered orders strictly before periodFromUtc (BR-RET-04, ALWAYS includes backfilled).
        // 3. Cumulative valid delivered orders strictly before periodToUtc (BR-RET-04, ALWAYS includes backfilled).
        var activeCustomerIds = new HashSet<Guid>();
        var periodOrders = new List<CustomerReportOrderInput>();
        var customersWithPriorValidOrder = new HashSet<Guid>();
        var validOrderCountByCustomer = new Dictionary<Guid, long>();

        checked
        {
            foreach (var order in deliveredOrdersUpToPeriodEnd)
            {
                if (order.DeliveredAtUtc >= periodToUtc)
                    continue;

                var isValidUnderBrRet04 = !brRet04ExcludedOrderIds.Contains(order.OrderId);
                if (isValidUnderBrRet04)
                {
                    validOrderCountByCustomer[order.CustomerId] =
                        validOrderCountByCustomer.TryGetValue(order.CustomerId, out var count)
                            ? count + 1L
                            : 1L;

                    if (order.DeliveredAtUtc < periodFromUtc)
                        customersWithPriorValidOrder.Add(order.CustomerId);
                }

                if (order.DeliveredAtUtc >= periodFromUtc
                    && (includeBackfilled || !order.IsBackfilled))
                {
                    periodOrders.Add(order);
                    activeCustomerIds.Add(order.CustomerId);
                }
            }

            // Mutually exclusive partition on activeCustomerIds:
            // returning = had_legacy_purchase || has >= 1 valid delivered order strictly before fromUtc (incl. backfill)
            // new = activeCustomerIds \ returning -> guarantees new + returning == activeCustomers.
            var returningCustomerIds = new HashSet<Guid>();
            foreach (var customerId in activeCustomerIds)
            {
                var hadLegacy = customerById.TryGetValue(customerId, out var c) && c.HadLegacyPurchase;
                if (hadLegacy || customersWithPriorValidOrder.Contains(customerId))
                    returningCustomerIds.Add(customerId);
            }

            long deliveredOrdersCount = periodOrders.Count;
            long grossMerchandiseVnd = 0L;
            long newCustomerOrdersCount = 0L;
            long returningCustomerOrdersCount = 0L;
            long newCustomerR1 = 0L;
            long returningCustomerR1 = 0L;

            foreach (var order in periodOrders)
            {
                var orderR1 = order.SubtotalVnd - order.DiscountVnd;
                grossMerchandiseVnd += orderR1;

                if (returningCustomerIds.Contains(order.CustomerId))
                {
                    returningCustomerOrdersCount += 1L;
                    returningCustomerR1 += orderR1;
                }
                else
                {
                    newCustomerOrdersCount += 1L;
                    newCustomerR1 += orderR1;
                }
            }

            var aovVnd = deliveredOrdersCount > 0
                ? RoundHalfUpDivide(grossMerchandiseVnd, deliveredOrdersCount)
                : 0L;

            long activeCount = activeCustomerIds.Count;
            long returningCount = returningCustomerIds.Count;
            long newCount = activeCount - returningCount;

            // BR-FIN-06 repeat purchase rate across non-merged customers as of < periodToUtc:
            // effectivePurchases = validDeliveredOrders(< toUtc, excl. BR-RET-04, incl. backfill) + (had_legacy_purchase ? 1 : 0).
            long customersWithPurchasesCount = 0L;
            long repeatCustomersCount = 0L;

            foreach (var customer in customers)
            {
                if (customer.IsMerged)
                    continue;

                var effectivePurchases = validOrderCountByCustomer.GetValueOrDefault(customer.CustomerId)
                    + (customer.HadLegacyPurchase ? 1L : 0L);

                if (effectivePurchases >= 1L)
                {
                    customersWithPurchasesCount += 1L;
                    if (effectivePurchases >= 2L)
                        repeatCustomersCount += 1L;
                }
            }

            var repeatRatePercent = customersWithPurchasesCount > 0
                ? Math.Round(
                    (decimal)repeatCustomersCount * 100m / customersWithPurchasesCount,
                    2,
                    MidpointRounding.AwayFromZero)
                : 0m;

            return new CustomerReportMetrics(
                DeliveredOrdersCount: deliveredOrdersCount,
                GrossMerchandiseVnd: grossMerchandiseVnd,
                AverageOrderValueVnd: aovVnd,
                ActiveCustomersCount: activeCount,
                NewCustomersCount: newCount,
                ReturningCustomersCount: returningCount,
                NewCustomerOrdersCount: newCustomerOrdersCount,
                ReturningCustomerOrdersCount: returningCustomerOrdersCount,
                NewCustomerGrossMerchandiseVnd: newCustomerR1,
                ReturningCustomerGrossMerchandiseVnd: returningCustomerR1,
                CustomersWithPurchasesCount: customersWithPurchasesCount,
                RepeatCustomersCount: repeatCustomersCount,
                RepeatPurchaseRatePercent: repeatRatePercent);
        }
    }
}
