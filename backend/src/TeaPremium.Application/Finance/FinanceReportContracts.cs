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
