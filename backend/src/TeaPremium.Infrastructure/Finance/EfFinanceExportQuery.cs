using TeaPremium.Application.Finance;
using TeaPremium.Application.Results;
using TeaPremium.Application.Time;
using TeaPremium.Domain.Finance;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.Infrastructure.Finance;

/// <summary>
/// BR-FIN-09: the finance file. Holds one snapshot open and asks the queries behind each screen, so a figure in the file
/// is the figure on the screen and no formula exists twice.
/// </summary>
public sealed class EfFinanceExportQuery(AppDbContext db, IPnlReportQuery pnl, IChannelReportQuery channels, ICashflowReportQuery cashflow,
    IProductReportQuery products, ISlowStockReportQuery slowStock, ICustomerReportQuery customers, IExpenseStore expenses,
    RevenueExportLimits limits) : IFinanceExportQuery
{
    public async Task<Result<FinanceExportFile>> ExportAsync(ReportPeriod period, bool includeBackfilled, DateTimeOffset now, CancellationToken ct)
    {
        var range = Range(period);
        var before = Range(period.Previous());
        // One row over the limit is enough for the writer to refuse the file.
        var all = limits.MaxDataRows + 1;

        await using var snapshot = await FinanceQueryPredicates.BeginReadOnlySnapshotAsync(db, ct);
        var goods = new List<ProductReportView>();
        foreach (var groupBy in ProductReportGroupBy.All)
            goods.Add(await products.GetAsync(range, groupBy, ProductReportSortBy.Revenue, includeBackfilled, 1, all, now, ct));
        var workbook = new FinanceReportWorkbook(
            period,
            now,
            includeBackfilled,
            await pnl.GetAsync(range, includeBackfilled, now, ct),
            await pnl.GetAsync(before, includeBackfilled, now, ct),
            await channels.GetAsync(range, ChannelReportDimension.SalesChannel, includeBackfilled, now, ct),
            await channels.GetAsync(range, ChannelReportDimension.AcquisitionSource, includeBackfilled, now, ct),
            await cashflow.GetAsync(range, now, ct),
            await cashflow.GetAsync(before, now, ct),
            goods,
            await slowStock.GetAsync(SlowStockCalculator.DefaultDays, 1, all, now, ct),
            await customers.GetAsync(range, includeBackfilled, now, ct),
            await customers.GetAsync(before, includeBackfilled, now, ct),
            await expenses.ListAsync(range, null, null, 1, all, ct));
        await snapshot.CommitAsync(ct);
        return workbook.Write(limits);
    }

    private static FinancePeriodRange Range(ReportPeriod period) => new(period.From, period.To, period.FromUtc, period.ToUtc);
}
