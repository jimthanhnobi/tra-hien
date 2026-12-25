using Microsoft.EntityFrameworkCore;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Inventory;
using TeaPremium.Application.Results;
using TeaPremium.Application.Time;
using TeaPremium.Domain.Inventory;
using TeaPremium.Infrastructure.Finance;
using TeaPremium.Infrastructure.Iam;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.Infrastructure.Inventory;

/// <summary>
/// BR-INV-16. Reads the ledger of every variant asked for in one read-only snapshot and works the figures out in memory,
/// because an average cost at a past date can only come from replaying the ledger. A fixed number of queries, whatever the size.
/// </summary>
public sealed class EfStockReportQuery(AppDbContext db, IClock clock) : IStockReportQuery
{
    private const int MaxMismatches = 50;

    public Task<Result<StockReportView>> ReadAsync(ReportPeriod period, StockReportFilter filter, string view, string sort, bool descending, int page, int pageSize, CancellationToken ct) => AddUpAsync(async () =>
    {
        await using var tx = await FinanceQueryPredicates.BeginReadOnlySnapshotAsync(db, ct);
        var now = clock.UtcNow;
        var report = await BuildAsync(period, filter, now, ct);
        await tx.CommitAsync(ct);
        var items = report.Items(view, sort, descending);
        return Result.Success(new StockReportView(period.Kind, period.From, period.To, period.Previous().From, period.ToUtc > now.UtcDateTime, now.UtcDateTime, report.Current, report.Previous,
            report.Steps, view, new(items.Skip((page - 1) * pageSize).Take(pageSize).ToArray(), page, pageSize, items.Count),
            report.Mismatches.Count, report.Mismatches.Take(MaxMismatches).ToArray()));
    });

    public Task<Result<CatalogPage<StockDiscrepancy>>> DiscrepanciesAsync(ReportPeriod period, StockReportFilter filter, int page, int pageSize, CancellationToken ct) => AddUpAsync(async () =>
    {
        await using var tx = await FinanceQueryPredicates.BeginReadOnlySnapshotAsync(db, ct);
        var goods = await VariantsAsync(filter, ct);
        if (filter.Show != "all") goods = Only(goods, await BuildAsync(period, filter, clock.UtcNow, ct));
        var rows = Discrepancies(goods, period);
        var total = await rows.LongCountAsync(ct);
        var items = await rows.Skip((page - 1) * pageSize).Take(pageSize).ToArrayAsync(ct);
        await tx.CommitAsync(ct);
        return Result.Success(new CatalogPage<StockDiscrepancy>(items.Select(Valued).ToArray(), page, pageSize, total));
    });

    public Task<Result<StockReportFile>> ExportAsync(ReportPeriod period, StockReportFilter filter, CancellationToken ct) => AddUpAsync(async () =>
    {
        await using var tx = await FinanceQueryPredicates.BeginReadOnlySnapshotAsync(db, ct);
        var now = clock.UtcNow;
        var report = await BuildAsync(period, filter, now, ct);
        var variants = await VariantsAsync(filter, ct);
        if (filter.Show != "all") variants = Only(variants, report);
        var discrepancies = (await Discrepancies(variants, period).ToArrayAsync(ct)).Reverse().Select(Valued).ToArray();
        var (from, to) = (period.FromUtc, period.ToUtc);
        var receipts = await (from movement in db.Set<StockMovement>().AsNoTracking()
                              join row in variants on movement.VariantId equals row.Variant.Id
                              join receipt in db.Set<Receipt>() on movement.RefId equals receipt.Id
                              where movement.MovementType == "receipt" && movement.RefType == "receipt" && movement.OccurredAt >= @from && movement.OccurredAt < to
                              orderby movement.OccurredAt, receipt.Code, row.Variant.Sku
                              select new StockReceiptLine(movement.OccurredAt, receipt.Code, receipt.SupplierName, row.Variant.Sku, row.Product.Name, row.Variant.Name,
                                  movement.Quantity, receipt.Currency, movement.UnitCostCny, movement.ExchangeRate, movement.UnitCostVnd,
                                  db.Set<CostCorrection>().Where(c => c.MovementId == movement.Id).OrderByDescending(c => c.OccurredAt).ThenByDescending(c => c.Id)
                                      .Select(c => (long?)c.NewUnitCostVnd).FirstOrDefault())).ToArrayAsync(ct);
        var text = await FilterTextAsync(filter, ct);
        await tx.CommitAsync(ct);
        return new StockReportWorkbook(period, now, text, report, discrepancies, receipts).Write();
    });

    private static async Task<Result<T>> AddUpAsync<T>(Func<Task<Result<T>>> read)
    {
        try { return await read(); }
        catch (OverflowException) { return Result.Failure<T>(IStockReportQuery.TooLarge); }
    }

    // One state of stock ("Chỉ xem") narrows every list to the goods the report shows.
    private static IQueryable<Goods> Only(IQueryable<Goods> goods, StockReport report)
    {
        var shown = report.Items(StockReportOptions.ByProduct, "name", false).Select(x => x.Id!.Value).ToArray();
        return goods.Where(x => shown.Contains(x.Variant.Id));
    }

    // Multiplied here, not in SQL, so a figure too large ends as a message.
    private static StockDiscrepancy Valued(StockDiscrepancy row) => row with { ValueVnd = checked(row.Delta * (row.UnitCostVnd ?? 0)) };

    private sealed class Goods
    {
        public required Variant Variant { get; init; }
        public required Product Product { get; init; }
    }

    private async Task<IQueryable<Goods>> VariantsAsync(StockReportFilter filter, CancellationToken ct)
    {
        var rows = from variant in db.Set<Variant>().AsNoTracking()
                   join product in db.Set<Product>() on variant.ProductId equals product.Id
                   select new Goods { Variant = variant, Product = product };
        if (filter.TypeId is { } type) rows = rows.Where(x => x.Product.ProductTypeId == type);
        if (filter.Uncategorized) rows = rows.Where(x => x.Product.PrimaryCategoryId == null);
        else if (filter is { CategoryId: { } exact, CategoryOnly: true }) rows = rows.Where(x => x.Product.PrimaryCategoryId == exact);
        else if (filter.CategoryId is { } category)
        {
            // Same rule as the product list: three levels at most (BR-CAT-09).
            var categories = db.Set<Category>();
            rows = rows.Where(x => categories.Any(c => c.Id == x.Product.PrimaryCategoryId && (c.Id == category || c.ParentId == category
                || categories.Any(parent => parent.Id == c.ParentId && parent.ParentId == category))));
        }
        if (!string.IsNullOrWhiteSpace(filter.Q))
        {
            var normalized = await db.Database.SqlQuery<string>($"SELECT public.f_unaccent({filter.Q}) AS \"Value\"").SingleAsync(ct);
            foreach (var token in normalized.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries))
            {
                var sku = token.ToUpperInvariant();
                rows = rows.Where(x => x.Product.SearchText.Contains(token) || x.Variant.Sku.Contains(sku));
            }
        }
        return rows;
    }

    private async Task<StockReport> BuildAsync(ReportPeriod period, StockReportFilter filter, DateTimeOffset now, CancellationToken ct)
    {
        var goods = await VariantsAsync(filter, ct);
        var rows = await (from row in goods
                          join type in db.Set<ProductType>() on row.Product.ProductTypeId equals type.Id
                          join level in db.Set<StockLevel>() on row.Variant.Id equals level.VariantId into levels
                          from level in levels.DefaultIfEmpty()
                          select new
                          {
                              row.Variant.Id,
                              row.Variant.ProductId,
                              row.Variant.Sku,
                              ProductName = row.Product.Name,
                              VariantName = row.Variant.Name,
                              row.Product.ProductTypeId,
                              TypeName = type.Name,
                              row.Product.PrimaryCategoryId,
                              row.Variant.PriceVnd,
                              OnHand = level == null ? 0 : level.OnHand,
                              AvgCostVnd = level == null ? null : level.AvgCostVnd
                          }).ToArrayAsync(ct);
        var categories = await CategoryNamesAsync(ct);

        var filtered = filter.TypeId is not null || filter.CategoryId is not null || filter.Uncategorized || !string.IsNullOrWhiteSpace(filter.Q);
        var movements = db.Set<StockMovement>().AsNoTracking();
        var corrections = db.Set<CostCorrection>().AsNoTracking();
        if (filtered)
        {
            movements = movements.Where(x => goods.Any(g => g.Variant.Id == x.VariantId));
            corrections = corrections.Where(x => goods.Any(g => g.Variant.Id == x.VariantId));
        }
        var fixes = (await corrections.OrderBy(x => x.OccurredAt).ThenBy(x => x.Id)
                .Select(x => new { x.VariantId, x.MovementId, x.NewUnitCostVnd, x.NewUnitCostCny, x.NewExchangeRate, x.OccurredAt }).ToArrayAsync(ct))
            .ToLookup(x => x.VariantId, x => new RecordedCostCorrection(x.MovementId, x.NewUnitCostVnd, x.OccurredAt, Price(x.NewUnitCostCny, x.NewExchangeRate)));
        // Which sale goods came back from only matters when a cost was corrected.
        var corrected = fixes.Select(x => x.Key).ToArray();
        var orders = corrected.Length == 0 ? [] : await (from request in db.Set<ReturnRequest>().AsNoTracking()
                                                         where db.Set<StockMovement>().Any(m => m.RefType == "return" && m.RefId == request.Id && corrected.Contains(m.VariantId))
                                                         select new { request.Id, request.OrderId }).ToDictionaryAsync(x => x.Id, x => x.OrderId, ct);
        var ledger = (await movements.Select(x => new
        {
            x.VariantId,
            x.Id,
            x.MovementType,
            x.Quantity,
            x.UnitCostVnd,
            x.UnitCostCny,
            x.ExchangeRate,
            x.OnHandAfter,
            x.OccurredAt,
            x.RefType,
            x.RefId,
            Reason = x.RefType == "return" ? x.Reason : null
        }).ToArrayAsync(ct)).ToLookup(x => x.VariantId, x => new CostLedgerEntry(x.Id, x.MovementType, x.Quantity, x.UnitCostVnd, x.OnHandAfter, x.OccurredAt,
            corrected.Length == 0 ? null : EfCostCorrectionStore.IssueKey(x.MovementType, x.RefType, x.RefId, x.Reason, orders), Price(x.UnitCostCny, x.ExchangeRate)));

        var variants = rows.Select(x => new StockReportVariant(x.Id, x.ProductId, x.Sku, x.ProductName, x.VariantName, x.ProductTypeId, x.TypeName,
            x.PrimaryCategoryId, x.PrimaryCategoryId is { } category ? categories.GetValueOrDefault(category) : null, x.PriceVnd, x.OnHand, x.AvgCostVnd,
            ledger[x.Id].ToArray(), fixes[x.Id].ToArray())).ToArray();
        return new(variants, period.Previous().FromUtc, period.FromUtc, period.ToUtc,
            period.Steps().Select(x => (x.From, x.To, ReportPeriod.Utc(x.From), ReportPeriod.Utc(x.To))).ToArray(), now.UtcDateTime, filter.Show);
    }

    private static CnyPrice? Price(decimal? cny, decimal? rate) => cny is { } price && rate is { } at ? new(price, at) : null;

    // Newest first.
    private IQueryable<StockDiscrepancy> Discrepancies(IQueryable<Goods> goods, ReportPeriod period)
    {
        var (from, to) = (period.FromUtc, period.ToUtc);
        return from movement in db.Set<StockMovement>().AsNoTracking()
               join row in goods on movement.VariantId equals row.Variant.Id
               join line in db.Set<StocktakeLine>() on new { Id = movement.RefId, movement.VariantId } equals new { Id = (Guid?)line.StocktakeId, line.VariantId } into lines
               from line in lines.DefaultIfEmpty()
               join stocktake in db.Set<Stocktake>() on movement.RefId equals (Guid?)stocktake.Id into stocktakes
               from stocktake in stocktakes.DefaultIfEmpty()
               join staff in db.Set<StaffUser>() on movement.ActorId equals (Guid?)staff.Id into people
               from staff in people.DefaultIfEmpty()
               where (movement.MovementType == "stocktake" || movement.MovementType == "adjustment") && movement.OccurredAt >= @from && movement.OccurredAt < to
               orderby movement.OccurredAt descending, movement.Id descending
               select new StockDiscrepancy(movement.Id, movement.OccurredAt, movement.MovementType, row.Variant.Id, row.Variant.Sku, row.Product.Name, row.Variant.Name,
                   stocktake == null ? null : stocktake.Id, stocktake == null ? null : stocktake.Code,
                   line == null ? movement.OnHandAfter - movement.Quantity : line.SystemQtyAtCount, line == null ? movement.OnHandAfter : line.CountedQty,
                   movement.Quantity, movement.UnitCostVnd, 0L, movement.Reason ?? (stocktake == null ? null : stocktake.Note),
                   staff == null ? null : staff.DisplayName);
    }

    // "Parent › Child", so two branches with the same last name stay apart.
    private async Task<Dictionary<Guid, string>> CategoryNamesAsync(CancellationToken ct)
    {
        var rows = await db.Set<Category>().AsNoTracking().Select(x => new { x.Id, x.ParentId, x.Name }).ToDictionaryAsync(x => x.Id, ct);
        return rows.Values.ToDictionary(x => x.Id, x =>
        {
            var name = x.Name;
            var parent = x.ParentId;
            for (var depth = 0; depth < 3 && parent is { } id && rows.TryGetValue(id, out var up); depth++, parent = up.ParentId) name = up.Name + " › " + name;
            return name;
        });
    }

    private async Task<string> FilterTextAsync(StockReportFilter filter, CancellationToken ct)
    {
        var parts = new List<string>();
        if (!string.IsNullOrWhiteSpace(filter.Q)) parts.Add($"tìm \"{filter.Q.Trim()}\"");
        if (filter.TypeId is { } type) parts.Add("loại " + await db.Set<ProductType>().Where(x => x.Id == type).Select(x => x.Name).SingleOrDefaultAsync(ct));
        if (filter.Uncategorized) parts.Add("chưa có danh mục");
        else if (filter.CategoryId is { } category) parts.Add("danh mục " + (await CategoryNamesAsync(ct)).GetValueOrDefault(category) + (filter.CategoryOnly ? " (không gồm danh mục con)" : " (gồm danh mục con)"));
        parts.Add(filter.Show switch
        {
            "in_stock" => "còn hàng cuối kỳ",
            "out_of_stock" => "hết hàng cuối kỳ",
            "discrepancy" => "có tồn lệch trong kỳ",
            "missing_cost" => "thiếu giá vốn",
            _ => "tất cả hàng"
        });
        return string.Join(", ", parts);
    }
}
