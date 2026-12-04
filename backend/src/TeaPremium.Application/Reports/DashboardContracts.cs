using System.Text.Json.Serialization;
using TeaPremium.Application.Results;
using TeaPremium.Application.Time;
using TeaPremium.Application.UseCases;

namespace TeaPremium.Application.Reports;

/// <summary>
/// Permission-derived dashboard visibility flags (GAP-P216-01 = Option A).
/// Always derived from individual permission claims, never hardcoded role names.
/// </summary>
public sealed record DashboardScope(
    bool CanReadOrders,
    bool CanWritePayments,
    bool CanReadFinance,
    bool CanReadInventoryAlerts,
    bool CanReadCustomers,
    bool CanManageStaff)
{
    public bool CanReadPayments => CanReadOrders || CanWritePayments;
}

[JsonNumberHandling(JsonNumberHandling.Strict)]
public sealed record DashboardOrdersSummary(
    long PendingConfirmationOrders,
    long ConfirmedOrders,
    long AwaitingBankTransferOrders,
    long NeedsRefundOrders);

[JsonNumberHandling(JsonNumberHandling.Strict)]
public sealed record DashboardPaymentsSummary(
    long UnsettledCodCount,
    long? UnsettledCodAmountVnd,
    long? AwaitingBankTransferAmountVnd);

[JsonNumberHandling(JsonNumberHandling.Strict)]
public sealed record DashboardInventorySummary(
    long LowStockCount,
    long InventoryMismatchCount);

[JsonNumberHandling(JsonNumberHandling.Strict)]
public sealed record DashboardCustomerCareSummary(
    long FollowUpsDueTodayCount);

[JsonNumberHandling(JsonNumberHandling.Strict)]
public sealed record DashboardMonthlyRevenueSummary(
    string Month,
    DateOnly FromDateVn,
    DateOnly ToDateVn,
    long DeliveredOrdersCount,
    long GrossMerchandiseVnd,
    long ShippingFeeVnd,
    long RefundsVnd,
    long NetRevenueVnd);

[JsonNumberHandling(JsonNumberHandling.Strict)]
public sealed record DashboardOperationsSummary(
    long DeadOutboxCount);

[JsonNumberHandling(JsonNumberHandling.Strict)]
public sealed record DashboardView(
    DateTimeOffset GeneratedAtUtc,
    DateOnly VietnamDate,
    DashboardOrdersSummary? Orders,
    DashboardPaymentsSummary? Payments,
    DashboardInventorySummary? Inventory,
    DashboardCustomerCareSummary? CustomerCare,
    DashboardMonthlyRevenueSummary? MonthlyRevenue,
    DashboardOperationsSummary? Operations);

public readonly record struct VietnamMonthWindow(
    string Month,
    DateOnly FromDateVn,
    DateOnly ToDateVn,
    DateTime FromUtc,
    DateTime ToUtc);

/// <summary>
/// Pure business rules for P2-16 monthly revenue (BR-FIN-01 / BR-FIN-02, GAP-P216-02 = Option A).
/// </summary>
public static class DashboardRevenueRules
{
    public static VietnamMonthWindow GetVietnamMonthRange(DateTimeOffset nowUtc)
    {
        var vnDate = BusinessCalendar.ToVietnamDate(nowUtc);
        var monthStart = new DateOnly(vnDate.Year, vnDate.Month, 1);
        var nextMonthStart = monthStart.AddMonths(1);
        var monthEndInclusive = nextMonthStart.AddDays(-1);
        var (fromUtc, toUtc) = BusinessCalendar.ReportRange(monthStart, nextMonthStart);

        return new VietnamMonthWindow(
            Month: $"{monthStart.Year:D4}-{monthStart.Month:D2}",
            FromDateVn: monthStart,
            ToDateVn: monthEndInclusive,
            FromUtc: fromUtc.UtcDateTime,
            ToUtc: toUtc.UtcDateTime);
    }

    public static long ComputeNetRevenue(long grossMerchandiseVnd, long shippingFeeVnd, long refundsVnd) =>
        checked(grossMerchandiseVnd + shippingFeeVnd - refundsVnd);
}

public interface IDashboardQueries
{
    Task<DashboardView> GetAsync(DashboardScope scope, DateTimeOffset nowUtc, CancellationToken ct);
}

public sealed record GetDashboardQuery(DashboardScope Scope) : IQuery<DashboardView>;

public sealed class GetDashboardHandler(IDashboardQueries queries, IClock clock)
    : IQueryHandler<GetDashboardQuery, DashboardView>
{
    public async Task<Result<DashboardView>> Handle(GetDashboardQuery query, CancellationToken cancellationToken)
    {
        var view = await queries.GetAsync(query.Scope, clock.UtcNow, cancellationToken);
        return Result.Success(view);
    }
}
