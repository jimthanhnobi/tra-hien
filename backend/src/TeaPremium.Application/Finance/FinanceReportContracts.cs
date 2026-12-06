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
