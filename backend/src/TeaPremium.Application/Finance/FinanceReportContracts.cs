using System.Globalization;
using System.Text.Json.Serialization;
using TeaPremium.Application.Results;
using TeaPremium.Application.Time;
using TeaPremium.Application.UseCases;
using TeaPremium.Domain.Finance;

namespace TeaPremium.Application.Finance;

/// <summary>
/// Shared BR-FIN-03 + G16 data completeness report payload reused across Phase 4 financial reports.
/// </summary>
[JsonNumberHandling(JsonNumberHandling.Strict)]
public sealed record FinanceCompletenessView(
    bool IsComplete,
    string? WarningMessage,
    IReadOnlyList<string> Warnings,
    long MissingOrderLineCostCount,
    long MissingMovementCostCount,
    long MissingShippingCostCount,
    long UnsettledCodOrdersCount,
    long StaleShippingOrdersCount,
    long UnreturnedFailedShipmentsCount)
{
    public static FinanceCompletenessView FromState(FinanceCompletenessState state) => new(
        state.IsComplete,
        state.WarningMessage,
        state.Warnings,
        state.MissingOrderLineCostCount,
        state.MissingMovementCostCount,
        state.MissingShippingCostCount,
        state.UnsettledCodOrdersCount,
        state.StaleShippingOrdersCount,
        state.UnreturnedFailedShipmentsCount);
}

/// <summary>
/// Detailed signed breakdown of BR-FIN-02 Operating / Fulfillment Cost (F).
/// </summary>
[JsonNumberHandling(JsonNumberHandling.Strict)]
public sealed record PnlOperatingCostBreakdownView(
    long ShipmentShippingCostVnd,
    long ShipmentReturnCostVnd,
    long CodSettlementFeesVnd,
    long ReplacementOutCostVnd,
    long ReplacementReturnedCostVnd,
    long DamageMovementCostVnd,
    long AdjustmentStocktakeNetCostVnd,
    long LostShipmentNetCostVnd,
    long CostCorrectionNetVnd,
    long OperatingExpensesVnd);

/// <summary>
/// Full BR-FIN-02 Profit &amp; Loss report with period metadata, F breakdown, and BR-FIN-03 completeness indicators.
/// Never contains PII.
/// </summary>
[JsonNumberHandling(JsonNumberHandling.Strict)]
public sealed record PnlReportView(
    DateOnly FromDate,
    DateOnly ToDate,
    bool IncludeBackfilled,
    DateTimeOffset GeneratedAtUtc,
    long DeliveredOrdersCount,
    long GrossMerchandiseVnd,
    long ShippingFeeRevenueVnd,
    long RefundsVnd,
    long NetRevenueVnd,
    long SoldCogsVnd,
    long ReturnRestockCogsVnd,
    long CogsVnd,
    long GrossProfitVnd,
    long OperatingCostVnd,
    long ContributionMargin1Vnd,
    long MarketingExpenseVnd,
    long ContributionMargin2Vnd,
    long FixedAndOtherExpenseVnd,
    long NetProfitVnd,
    PnlOperatingCostBreakdownView OperatingCostBreakdown,
    FinanceCompletenessView Completeness);

/// <summary>
/// Shared period-scoped completeness query (BR-FIN-03 + G16) reused by P4-02..P4-05.
/// Participates in an active RepeatableRead snapshot transaction when present, or opens its own read-only RepeatableRead snapshot.
/// </summary>
public interface IFinanceCompletenessQuery
{
    Task<FinanceCompletenessView> GetCompletenessAsync(
        FinancePeriodRange period,
        bool includeBackfilled,
        DateTimeOffset nowUtc,
        CancellationToken ct);
}

public interface IPnlReportQuery
{
    Task<PnlReportView> GetAsync(
        FinancePeriodRange period,
        bool includeBackfilled,
        DateTimeOffset nowUtc,
        CancellationToken ct);
}

public sealed record GetPnlReportQuery(
    string? From,
    string? To,
    bool IncludeBackfilled) : IQuery<PnlReportView>;

public sealed class GetPnlReportHandler(IPnlReportQuery queryService, IClock clock)
    : IQueryHandler<GetPnlReportQuery, PnlReportView>
{
    public async Task<Result<PnlReportView>> Handle(GetPnlReportQuery query, CancellationToken cancellationToken)
    {
        var nowUtc = clock.UtcNow;
        if (!FinancePeriodRange.TryParse(query.From, query.To, nowUtc, out var period, out var periodError))
            return Result.Failure<PnlReportView>(periodError!);

        var report = await queryService.GetAsync(period, query.IncludeBackfilled, nowUtc, cancellationToken);
        return Result.Success(report);
    }
}

/// <summary>
/// Per-channel or per-acquisition-source row for BR-FIN-05 (P4-03, GAP-P4-02/05/08).
/// Uses profitAfterMarketingVnd = GP - M (excludes F and X; never named CM2). Never contains PII.
/// </summary>
[JsonNumberHandling(JsonNumberHandling.Strict)]
public sealed record ChannelReportRowView(
    string Key,
    long DeliveredOrdersCount,
    long GrossMerchandiseVnd,
    long ShippingFeeRevenueVnd,
    long RefundsVnd,
    long NetRevenueVnd,
    long SoldCogsVnd,
    long ReturnRestockCogsVnd,
    long CogsVnd,
    long GrossProfitVnd,
    long MarketingExpenseVnd,
    long ProfitAfterMarketingVnd)
{
    public static ChannelReportRowView FromDomain(ChannelMetricRow row) => new(
        row.Key,
        row.DeliveredOrdersCount,
        row.GrossMerchandiseVnd,
        row.ShippingFeeRevenueVnd,
        row.RefundsVnd,
        row.NetRevenueVnd,
        row.SoldCogsVnd,
        row.ReturnRestockCogsVnd,
        row.CogsVnd,
        row.GrossProfitVnd,
        row.MarketingExpenseVnd,
        row.ProfitAfterMarketingVnd);
}

/// <summary>
/// Marketing expense slice that could not be mapped to the active reporting dimension (or had channel = null) (GAP-P4-05).
/// </summary>
[JsonNumberHandling(JsonNumberHandling.Strict)]
public sealed record UnmappedMarketingItemView(
    string? Channel,
    long MarketingExpenseVnd)
{
    public static UnmappedMarketingItemView FromDomain(UnmappedMarketingEntry entry) => new(
        entry.Channel,
        entry.MarketingExpenseVnd);
}

/// <summary>
/// Reconciled totals for a single BR-FIN-05 dimension (sales_channel OR acquisition_source; never combined).
/// Guarantees Totals.NetRevenueVnd == P&amp;L.NR and MappedMarketingExpenseVnd + UnmappedMarketingVnd == P&amp;L.M.
/// </summary>
[JsonNumberHandling(JsonNumberHandling.Strict)]
public sealed record ChannelReportTotalsView(
    long DeliveredOrdersCount,
    long GrossMerchandiseVnd,
    long ShippingFeeRevenueVnd,
    long RefundsVnd,
    long NetRevenueVnd,
    long SoldCogsVnd,
    long ReturnRestockCogsVnd,
    long CogsVnd,
    long GrossProfitVnd,
    long MappedMarketingExpenseVnd,
    long UnmappedMarketingVnd,
    long TotalMarketingExpenseVnd,
    long ProfitAfterMarketingVnd)
{
    public static ChannelReportTotalsView FromDomain(ChannelReportTotals totals) => new(
        totals.DeliveredOrdersCount,
        totals.GrossMerchandiseVnd,
        totals.ShippingFeeRevenueVnd,
        totals.RefundsVnd,
        totals.NetRevenueVnd,
        totals.SoldCogsVnd,
        totals.ReturnRestockCogsVnd,
        totals.CogsVnd,
        totals.GrossProfitVnd,
        totals.MappedMarketingExpenseVnd,
        totals.UnmappedMarketingVnd,
        totals.TotalMarketingExpenseVnd,
        totals.ProfitAfterMarketingVnd);
}

/// <summary>
/// Full BR-FIN-05 Channel or Acquisition-Source report with unmapped marketing reconciliation and BR-FIN-03 completeness.
/// Never contains PII.
/// </summary>
[JsonNumberHandling(JsonNumberHandling.Strict)]
public sealed record ChannelReportView(
    DateOnly FromDate,
    DateOnly ToDate,
    string By,
    bool IncludeBackfilled,
    DateTimeOffset GeneratedAtUtc,
    string ProfitDefinitionNote,
    IReadOnlyList<ChannelReportRowView> Items,
    long UnmappedMarketingVnd,
    IReadOnlyList<UnmappedMarketingItemView> UnmappedMarketingBreakdown,
    ChannelReportTotalsView Totals,
    FinanceCompletenessView Completeness);

public interface IChannelReportQuery
{
    Task<ChannelReportView> GetAsync(
        FinancePeriodRange period,
        string by,
        bool includeBackfilled,
        DateTimeOffset nowUtc,
        CancellationToken ct);
}

public sealed record GetChannelReportQuery(
    string? From,
    string? To,
    string? By,
    bool IncludeBackfilled) : IQuery<ChannelReportView>;

public sealed class GetChannelReportHandler(IChannelReportQuery queryService, IClock clock)
    : IQueryHandler<GetChannelReportQuery, ChannelReportView>
{
    public async Task<Result<ChannelReportView>> Handle(GetChannelReportQuery query, CancellationToken cancellationToken)
    {
        if (!ChannelReportDimension.IsValid(query.By))
        {
            return Result.Failure<ChannelReportView>(new Error(
                "validation_failed",
                "Tham số by bắt buộc là một trong hai giá trị: sales_channel hoặc acquisition_source.",
                ErrorType.Validation));
        }

        var nowUtc = clock.UtcNow;
        if (!FinancePeriodRange.TryParse(query.From, query.To, nowUtc, out var period, out var periodError))
            return Result.Failure<ChannelReportView>(periodError!);

        var report = await queryService.GetAsync(period, query.By!, query.IncludeBackfilled, nowUtc, cancellationToken);
        return Result.Success(report);
    }
}

/// <summary>
/// Breakdown of all BR-FIN-04 cash refund outflows by payment method and O3b refund kind.
/// </summary>
[JsonNumberHandling(JsonNumberHandling.Strict)]
public sealed record CashflowRefundBreakdownView(
    long BankTransferVnd,
    long CashVnd,
    long OverpaymentVnd,
    long ReturnVnd,
    long CancellationVnd,
    long AdjustmentVnd,
    long RefundsCount);

/// <summary>
/// BR-FIN-04 Cashflow report (P4-03, GAP-P4-07/08/11).
/// Prevents COD double-counting by excluding sales.payments.method='cod' and summing sales.cod_settlements.net_received_vnd.
/// Keeps finance.expenses separate as reference ExpensesInPeriodVnd (never deducted from NetCashflowVnd).
/// Never exposes COGS, profit, or PII.
/// </summary>
[JsonNumberHandling(JsonNumberHandling.Strict)]
public sealed record CashflowReportView(
    DateOnly FromDate,
    DateOnly ToDate,
    DateTimeOffset GeneratedAtUtc,
    long BankTransferInflowVnd,
    long BankTransferPaymentsCount,
    long CashInflowVnd,
    long CashPaymentsCount,
    long CodSettlementGrossVnd,
    long CodSettlementFeeVnd,
    long CodSettlementNetReceivedVnd,
    long CodSettlementsCount,
    long TotalCashInflowVnd,
    long TotalCashOutflowVnd,
    long NetCashflowVnd,
    long PendingCodAmountVnd,
    long PendingCodPaymentsCount,
    long ExpensesInPeriodVnd,
    CashflowRefundBreakdownView RefundBreakdown);

public interface ICashflowReportQuery
{
    Task<CashflowReportView> GetAsync(
        FinancePeriodRange period,
        DateTimeOffset nowUtc,
        CancellationToken ct);
}

public sealed record GetCashflowReportQuery(
    string? From,
    string? To) : IQuery<CashflowReportView>;

public sealed class GetCashflowReportHandler(ICashflowReportQuery queryService, IClock clock)
    : IQueryHandler<GetCashflowReportQuery, CashflowReportView>
{
    public async Task<Result<CashflowReportView>> Handle(GetCashflowReportQuery query, CancellationToken cancellationToken)
    {
        var nowUtc = clock.UtcNow;
        if (!FinancePeriodRange.TryParse(query.From, query.To, nowUtc, out var period, out var periodError))
            return Result.Failure<CashflowReportView>(periodError!);

        var report = await queryService.GetAsync(period, nowUtc, cancellationToken);
        return Result.Success(report);
    }
}

/// <summary>
/// Grouped line-level profitability row for BR-FIN-07 (P4-04, GAP-P4-03/08/09).
/// Reports line_R1 (after Largest Remainder order-discount allocation), line_C1, and signed line_GP = line_R1 - line_C1.
/// Never contains PII.
/// </summary>
[JsonNumberHandling(JsonNumberHandling.Strict)]
public sealed record ProductReportRowView(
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
    long MissingCostLinesCount)
{
    public static ProductReportRowView FromDomain(ProductReportRow row) => new(
        row.GroupId,
        row.Key,
        row.Code,
        row.Name,
        row.OrdersCount,
        row.QuantitySold,
        row.GrossLineTotalVnd,
        row.AllocatedDiscountVnd,
        row.LineNetRevenueVnd,
        row.SoldCogsVnd,
        row.LineGrossProfitVnd,
        row.MissingCostLinesCount);
}

/// <summary>
/// Full-period totals across all groups (not just the current page) for BR-FIN-07.
/// Guarantees LineNetRevenueVnd == P&amp;L.R1 and SoldCogsVnd == P&amp;L.C1 across all 4 groupBy dimensions.
/// </summary>
[JsonNumberHandling(JsonNumberHandling.Strict)]
public sealed record ProductReportTotalsView(
    long DeliveredOrdersCount,
    long QuantitySold,
    long GrossLineTotalVnd,
    long AllocatedDiscountVnd,
    long LineNetRevenueVnd,
    long SoldCogsVnd,
    long LineGrossProfitVnd,
    long MissingCostLinesCount)
{
    public static ProductReportTotalsView FromDomain(ProductReportTotals totals) => new(
        totals.DeliveredOrdersCount,
        totals.QuantitySold,
        totals.GrossLineTotalVnd,
        totals.AllocatedDiscountVnd,
        totals.LineNetRevenueVnd,
        totals.SoldCogsVnd,
        totals.LineGrossProfitVnd,
        totals.MissingCostLinesCount);
}

/// <summary>
/// Full BR-FIN-07 product/type/material/artisan profitability report with BR-FIN-03 completeness (P4-04, GAP-P4-03/07/08/09).
/// Never contains PII.
/// </summary>
[JsonNumberHandling(JsonNumberHandling.Strict)]
public sealed record ProductReportView(
    DateOnly FromDate,
    DateOnly ToDate,
    string GroupBy,
    string SortBy,
    bool IncludeBackfilled,
    DateTimeOffset GeneratedAtUtc,
    string MetricDefinitionNote,
    int Page,
    int PageSize,
    int TotalItems,
    IReadOnlyList<ProductReportRowView> Items,
    ProductReportTotalsView Totals,
    FinanceCompletenessView Completeness);

public interface IProductReportQuery
{
    Task<ProductReportView> GetAsync(
        FinancePeriodRange period,
        string groupBy,
        string sortBy,
        bool includeBackfilled,
        int page,
        int pageSize,
        DateTimeOffset nowUtc,
        CancellationToken ct);
}

public sealed record GetProductReportQuery(
    string? From,
    string? To,
    string? GroupBy,
    string? SortBy,
    bool IncludeBackfilled,
    int Page,
    int PageSize) : IQuery<ProductReportView>;

public sealed class GetProductReportHandler(IProductReportQuery queryService, IClock clock)
    : IQueryHandler<GetProductReportQuery, ProductReportView>
{
    public async Task<Result<ProductReportView>> Handle(GetProductReportQuery query, CancellationToken cancellationToken)
    {
        var groupBy = query.GroupBy ?? ProductReportGroupBy.Product;
        if (!ProductReportGroupBy.IsValid(groupBy))
        {
            return Result.Failure<ProductReportView>(new Error(
                "validation_failed",
                "Tham số groupBy phải là một trong bốn giá trị: product, type, material hoặc artisan.",
                ErrorType.Validation));
        }

        var sortBy = query.SortBy ?? ProductReportSortBy.Revenue;
        if (!ProductReportSortBy.IsValid(sortBy))
        {
            return Result.Failure<ProductReportView>(new Error(
                "validation_failed",
                "Tham số sortBy phải là một trong ba giá trị: revenue, quantity hoặc profit.",
                ErrorType.Validation));
        }

        if (query.Page is < 1 or > 1_000_000 || query.PageSize is < 1 or > 100)
        {
            return Result.Failure<ProductReportView>(new Error(
                "validation_failed",
                "Tham số phân trang không hợp lệ (page: 1..1000000, pageSize: 1..100).",
                ErrorType.Validation));
        }

        var nowUtc = clock.UtcNow;
        if (!FinancePeriodRange.TryParse(query.From, query.To, nowUtc, out var period, out var periodError))
            return Result.Failure<ProductReportView>(periodError!);

        var report = await queryService.GetAsync(
            period,
            groupBy,
            sortBy,
            query.IncludeBackfilled,
            query.Page,
            query.PageSize,
            nowUtc,
            cancellationToken);
        return Result.Success(report);
    }
}

/// <summary>
/// Slow-moving variant row for BR-FIN-07 (P4-04, GAP-P4-03/07/09).
/// Retains inactive variants with on_hand &gt; 0 and exposes inventory valuation. Never contains PII.
/// </summary>
[JsonNumberHandling(JsonNumberHandling.Strict)]
public sealed record SlowStockItemView(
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
    int DaysWithoutSale)
{
    public static SlowStockItemView FromDomain(SlowStockItem item) => new(
        item.VariantId,
        item.ProductId,
        item.Sku,
        item.ProductName,
        item.VariantName,
        item.ProductTypeName,
        item.MaterialName,
        item.ArtisanName,
        item.ProductStatus,
        item.VariantStatus,
        item.IsUniquePiece,
        item.OnHand,
        item.Reserved,
        item.Available,
        item.AvgCostVnd,
        item.InventoryValueVnd,
        item.LastSaleAtUtc,
        item.LastInboundAtUtc,
        item.VariantCreatedAtUtc,
        item.ReferenceActivityAtUtc,
        item.DaysWithoutSale);
}

/// <summary>
/// BR-FIN-07 slow-stock inventory report (P4-04, GAP-P4-03/07/09).
/// Requires finance.read + costs.read. Never contains PII.
/// </summary>
[JsonNumberHandling(JsonNumberHandling.Strict)]
public sealed record SlowStockReportView(
    int DaysThreshold,
    DateTime CutoffUtc,
    DateTimeOffset GeneratedAtUtc,
    int Page,
    int PageSize,
    int TotalItems,
    long TotalOnHandQuantity,
    long InventoryValueVnd,
    long MissingAvgCostCount,
    bool HasIncompleteValuation,
    string? WarningMessage,
    IReadOnlyList<SlowStockItemView> Items);

public interface ISlowStockReportQuery
{
    Task<SlowStockReportView> GetAsync(
        int days,
        int page,
        int pageSize,
        DateTimeOffset nowUtc,
        CancellationToken ct);
}

public sealed record GetSlowStockReportQuery(
    int Days,
    int Page,
    int PageSize) : IQuery<SlowStockReportView>;

public sealed class GetSlowStockReportHandler(ISlowStockReportQuery queryService, IClock clock)
    : IQueryHandler<GetSlowStockReportQuery, SlowStockReportView>
{
    public async Task<Result<SlowStockReportView>> Handle(GetSlowStockReportQuery query, CancellationToken cancellationToken)
    {
        if (!SlowStockCalculator.IsValidDays(query.Days))
        {
            return Result.Failure<SlowStockReportView>(new Error(
                "validation_failed",
                $"Tham số days phải nằm trong khoảng {SlowStockCalculator.MinDays}..{SlowStockCalculator.MaxDays} ngày.",
                ErrorType.Validation));
        }

        if (query.Page is < 1 or > 1_000_000 || query.PageSize is < 1 or > 100)
        {
            return Result.Failure<SlowStockReportView>(new Error(
                "validation_failed",
                "Tham số phân trang không hợp lệ (page: 1..1000000, pageSize: 1..100).",
                ErrorType.Validation));
        }

        var report = await queryService.GetAsync(
            query.Days,
            query.Page,
            query.PageSize,
            clock.UtcNow,
            cancellationToken);
        return Result.Success(report);
    }
}

/// <summary>
/// BR-FIN-06 customer analytics report (P4-04, GAP-P4-03/07/08/09).
/// Requires finance.read only (never costs.read). Contains strictly aggregate metrics — zero PII and zero COGS/profit.
/// </summary>
[JsonNumberHandling(JsonNumberHandling.Strict)]
public sealed record CustomerReportView(
    DateOnly FromDate,
    DateOnly ToDate,
    bool IncludeBackfilled,
    DateTimeOffset GeneratedAtUtc,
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

public interface ICustomerReportQuery
{
    Task<CustomerReportView> GetAsync(
        FinancePeriodRange period,
        bool includeBackfilled,
        DateTimeOffset nowUtc,
        CancellationToken ct);
}

public sealed record GetCustomerReportQuery(
    string? From,
    string? To,
    bool IncludeBackfilled) : IQuery<CustomerReportView>;

public sealed class GetCustomerReportHandler(ICustomerReportQuery queryService, IClock clock)
    : IQueryHandler<GetCustomerReportQuery, CustomerReportView>
{
    public async Task<Result<CustomerReportView>> Handle(GetCustomerReportQuery query, CancellationToken cancellationToken)
    {
        var nowUtc = clock.UtcNow;
        if (!FinancePeriodRange.TryParse(query.From, query.To, nowUtc, out var period, out var periodError))
            return Result.Failure<CustomerReportView>(periodError!);

        var report = await queryService.GetAsync(period, query.IncludeBackfilled, nowUtc, cancellationToken);
        return Result.Success(report);
    }
}

/// <summary>
/// Binary Excel (.xlsx) export result for BR-FIN-08 / Q6 monthly or annual revenue reporting (P4-05, GAP-P4-04/07/08/09).
/// Contains zero PII and zero COGS/profit fields.
/// </summary>
public sealed record RevenueExportFile(
    byte[] Content,
    string FileName,
    string ContentType,
    int Year,
    int? Month,
    bool IncludeBackfilled,
    long OrderCount,
    long PriorPeriodRefundCount);

public interface IRevenueExportQuery
{
    Task<Result<RevenueExportDataset>> GetDatasetAsync(
        int year,
        int? month,
        FinancePeriodRange period,
        bool includeBackfilled,
        DateTimeOffset nowUtc,
        int maxDataRows,
        CancellationToken ct);
}

public sealed record GetRevenueExportQuery(
    string? YearRaw,
    string? MonthRaw,
    string? IncludeBackfilledRaw) : IQuery<RevenueExportFile>;

public sealed class GetRevenueExportHandler(
    IRevenueExportQuery queryService,
    IClock clock,
    RevenueExportLimits limits)
    : IQueryHandler<GetRevenueExportQuery, RevenueExportFile>
{
    public async Task<Result<RevenueExportFile>> Handle(GetRevenueExportQuery query, CancellationToken cancellationToken)
    {
        if (string.IsNullOrEmpty(query.YearRaw)
            || !int.TryParse(query.YearRaw, NumberStyles.None, CultureInfo.InvariantCulture, out var year)
            || year is < ExpenseRules.MinYear or > ExpenseRules.MaxYear)
        {
            return Result.Failure<RevenueExportFile>(new Error(
                "validation_failed",
                $"Tham số year bắt buộc là số nguyên hợp lệ trong khoảng {ExpenseRules.MinYear}..{ExpenseRules.MaxYear}.",
                ErrorType.Validation));
        }

        int? month = null;
        if (query.MonthRaw is not null)
        {
            if (query.MonthRaw.Length == 0
                || !int.TryParse(query.MonthRaw, NumberStyles.None, CultureInfo.InvariantCulture, out var parsedMonth)
                || parsedMonth is < 1 or > 12)
            {
                return Result.Failure<RevenueExportFile>(new Error(
                    "validation_failed",
                    "Tham số month phải là số nguyên trong khoảng 1..12 hoặc bỏ trống để xuất cả năm.",
                    ErrorType.Validation));
            }
            month = parsedMonth;
        }

        var includeBackfilled = false;
        if (query.IncludeBackfilledRaw is not null)
        {
            if (query.IncludeBackfilledRaw.Length == 0
                || !bool.TryParse(query.IncludeBackfilledRaw, out includeBackfilled))
            {
                return Result.Failure<RevenueExportFile>(new Error(
                    "validation_failed",
                    "Tham số includeBackfilled phải là true hoặc false.",
                    ErrorType.Validation));
            }
        }

        var fromDate = month.HasValue
            ? new DateOnly(year, month.Value, 1)
            : new DateOnly(year, 1, 1);
        var toDate = month.HasValue
            ? fromDate.AddMonths(1)
            : new DateOnly(year + 1, 1, 1);

        var (fromUtcOffset, toUtcOffset) = BusinessCalendar.ReportRange(fromDate, toDate);
        var period = new FinancePeriodRange(
            fromDate,
            toDate,
            fromUtcOffset.UtcDateTime,
            toUtcOffset.UtcDateTime);

        var nowUtc = clock.UtcNow;
        var datasetResult = await queryService.GetDatasetAsync(
            year,
            month,
            period,
            includeBackfilled,
            nowUtc,
            limits.MaxDataRows,
            cancellationToken);

        if (!datasetResult.IsSuccess)
            return Result.Failure<RevenueExportFile>(datasetResult.Error);

        var dataset = datasetResult.Value;
        var workbookResult = RevenueExportWorkbookWriter.Write(dataset, limits);
        if (!workbookResult.IsSuccess)
            return Result.Failure<RevenueExportFile>(workbookResult.Error);

        var fileName = RevenueExportFormulaSanitizer.BuildAsciiFileName(year, month);
        return Result.Success(new RevenueExportFile(
            Content: workbookResult.Value,
            FileName: fileName,
            ContentType: RevenueExportConstants.XlsxContentType,
            Year: year,
            Month: month,
            IncludeBackfilled: includeBackfilled,
            OrderCount: dataset.Orders.Count,
            PriorPeriodRefundCount: dataset.PriorPeriodRefunds.Count));
    }
}
