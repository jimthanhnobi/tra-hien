using Microsoft.EntityFrameworkCore;
using TeaPremium.Application.Finance;
using TeaPremium.Domain.Finance;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.Infrastructure.Finance;

/// <summary>
/// Read-only RepeatableRead snapshot query for BR-FIN-07 product/type/material/artisan report (P4-04, GAP-P4-03/07/08/09).
/// Reuses Shared Finance Core predicates and guarantees 100% reconciliation with P&amp;L.R1 and P&amp;L.C1 across all 4 dimensions.
/// Never selects PII.
/// </summary>
public sealed class EfProductReportQuery(
    AppDbContext db,
    IFinanceCompletenessQuery completenessQuery) : IProductReportQuery
{
    public async Task<ProductReportView> GetAsync(
        FinancePeriodRange period,
        string groupBy,
        string sortBy,
        bool includeBackfilled,
        int page,
        int pageSize,
        DateTimeOffset nowUtc,
        CancellationToken ct)
    {
        await using var tx = await FinanceQueryPredicates.BeginReadOnlySnapshotAsync(db, ct);

        var recognizedOrdersQuery = FinanceQueryPredicates.RecognizedOrders(db, period, includeBackfilled);

        var recognizedOrders = await recognizedOrdersQuery
            .Select(o => new ProductReportOrderInput(o.Id, o.SubtotalVnd, o.DiscountVnd))
            .ToArrayAsync(ct);

        ProductReportOrderLineInput[] orderLines;
        if (recognizedOrders.Length == 0)
        {
            orderLines = [];
        }
        else
        {
            orderLines = await (
                from line in db.Set<OrderLine>().AsNoTracking()
                join order in recognizedOrdersQuery on line.OrderId equals order.Id
                join product in db.Set<Product>().AsNoTracking() on line.ProductId equals product.Id
                join productType in db.Set<ProductType>().AsNoTracking() on product.ProductTypeId equals productType.Id
                join material in db.Set<Material>().AsNoTracking() on product.MaterialId equals (Guid?)material.Id into materialGroup
                from material in materialGroup.DefaultIfEmpty()
                join artisan in db.Set<Artisan>().AsNoTracking() on product.ArtisanId equals (Guid?)artisan.Id into artisanGroup
                from artisan in artisanGroup.DefaultIfEmpty()
                orderby line.Id
                select new ProductReportOrderLineInput(
                    line.Id,
                    line.OrderId,
                    product.Id,
                    product.SkuBase,
                    product.Name,
                    productType.Id,
                    productType.Code,
                    productType.Name,
                    material == null ? null : material.Id,
                    material == null ? null : material.Slug,
                    material == null ? null : material.Name,
                    artisan == null ? null : artisan.Id,
                    artisan == null ? null : artisan.Slug,
                    artisan == null ? null : artisan.Name,
                    line.Quantity,
                    line.LineTotalVnd,
                    line.UnitCostVnd))
                .ToArrayAsync(ct);
        }

        // Runs inside the SAME RepeatableRead read-only snapshot transaction.
        var completeness = await completenessQuery.GetCompletenessAsync(period, includeBackfilled, nowUtc, ct);

        await tx.CommitAsync(ct);

        var calculated = ProductReportCalculator.Calculate(groupBy, sortBy, recognizedOrders, orderLines);
        var skipLong = checked((long)(page - 1) * pageSize);
        var pagedItems = skipLong >= calculated.Items.Count
            ? []
            : calculated.Items
                .Skip((int)skipLong)
                .Take(pageSize)
                .Select(ProductReportRowView.FromDomain)
                .ToArray();

        return new ProductReportView(
            FromDate: period.FromDate,
            ToDate: period.ToDate,
            GroupBy: calculated.GroupBy,
            SortBy: calculated.SortBy,
            IncludeBackfilled: includeBackfilled,
            GeneratedAtUtc: nowUtc,
            MetricDefinitionNote: ProductReportCalculator.MetricDefinitionNote,
            Page: page,
            PageSize: pageSize,
            TotalItems: calculated.Items.Count,
            Items: pagedItems,
            Totals: ProductReportTotalsView.FromDomain(calculated.Totals),
            Completeness: completeness);
    }
}
