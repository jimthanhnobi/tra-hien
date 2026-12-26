using System.Text.Json.Serialization;

namespace TeaPremium.Domain.Inventory;

/// <summary>A variant with its whole ledger, as the stock report needs it.</summary>
public sealed record StockReportVariant(Guid VariantId, Guid ProductId, string Sku, string ProductName, string? VariantName,
    Guid TypeId, string TypeName, Guid? CategoryId, string? CategoryName, long? PriceVnd, int OnHand, long? AvgCostVnd,
    IReadOnlyList<CostLedgerEntry> Ledger, IReadOnlyList<RecordedCostCorrection> Corrections);

/// <summary>
/// BR-INV-16. For quantities and for money alike: opening + received + returned + surplus − sold − damaged − shortage
/// (+ revaluation, money only) = closing. Received includes opening balances loaded in the period, sold includes
/// replacement parcels. Revaluation is what moved without goods moving: a cost correction (BR-INV-14), goods that had no
/// cost until a later purchase gave them one, and rounding the average.
/// </summary>
[JsonNumberHandling(JsonNumberHandling.Strict)]
public sealed record StockFigures(long OpeningQuantity, long OpeningValueVnd, long ReceivedQuantity, long ReceivedVnd, decimal ReceivedCny,
    long OpeningImportQuantity, long OpeningImportVnd, long SoldQuantity, long SoldCostVnd, long ReplacementQuantity,
    long ReturnedQuantity, long ReturnedVnd, long DamagedQuantity, long DamagedVnd, long SurplusQuantity, long SurplusVnd,
    long ShortageQuantity, long ShortageVnd, long RevaluationVnd, long ClosingQuantity, long ClosingValueVnd, long MissingCostCount);

/// <summary>One chart step. Stock is null for a step that has not started yet.</summary>
[JsonNumberHandling(JsonNumberHandling.Strict)]
public sealed record StockReportStep(DateOnly From, DateOnly To, long ReceivedQuantity, long SoldQuantity, long? ClosingQuantity, long? ClosingValueVnd);

/// <summary>
/// One line of the report: a variant, a product type or a main category. For a group, average cost, price and margin
/// are weighted by the stock left. Price is today's list price; margin compares it with the average cost at period end.
/// </summary>
[JsonNumberHandling(JsonNumberHandling.Strict)]
public sealed record StockReportItem(Guid? Id, string Name, string? VariantName, string? Sku, Guid? ProductId, string? TypeName, string? CategoryName,
    int VariantCount, StockFigures Figures, long? AvgCostVnd, long? PriceVnd, long? MarginVnd, decimal? MarginPercent, long ExpectedProfitVnd,
    DateTime? LastPurchaseAt, long? LastPurchaseVnd, decimal? LastPurchaseCny, decimal? LastPurchaseRate);

/// <summary>
/// Stock on hand is not the sum of the ledger (<c>quantity</c>); the sum is right but the rows cannot be put in order
/// (<c>order</c>); or only the average cost differs (<c>cost</c>).
/// </summary>
[JsonNumberHandling(JsonNumberHandling.Strict)]
public sealed record StockReportMismatch(Guid VariantId, string Sku, string ProductName, string? VariantName, string Kind, int OnHand, long LedgerQuantity);

public static class StockReportOptions
{
    public const string ByProduct = "product";
    public const string ByType = "type";
    public const string ByCategory = "category";
    public static readonly string[] Views = [ByProduct, ByType, ByCategory];
    public static readonly string[] Shows = ["all", "in_stock", "out_of_stock", "discrepancy", "missing_cost"];
    public static readonly string[] Sorts = ["name", "closing", "value", "received", "sold", "discrepancy", "margin"];
    public const string Uncategorized = "Chưa phân loại";
}

public sealed class StockReport
{
    private readonly List<Line> lines = [];

    public StockFigures Current { get; }
    public StockFigures Previous { get; }
    public IReadOnlyList<StockReportStep> Steps { get; }
    public IReadOnlyList<StockReportMismatch> Mismatches { get; }

    /// <param name="steps">Chart steps with their UTC bounds; the last one ends with the period.</param>
    public StockReport(IReadOnlyList<StockReportVariant> variants, DateTime previousFrom, DateTime from, DateTime to,
        IReadOnlyList<(DateOnly From, DateOnly To, DateTime FromUtc, DateTime ToUtc)> steps, DateTime now, string show = "all")
    {
        var cutoffs = steps.Select(x => x.ToUtc).Append(steps[0].FromUtc).Append(previousFrom).Append(from).Append(to).Distinct().Order().ToArray();
        var at = cutoffs.Select((x, i) => (x, i)).ToDictionary(x => x.x, x => x.i);
        var ends = steps.Select(x => at[x.ToUtc]).ToArray();
        var received = new long[steps.Count];
        var sold = new long[steps.Count];
        var stock = new long[steps.Count];
        var value = new long[steps.Count];
        var mismatches = new List<StockReportMismatch>();
        var previous = new Tally();
        var current = new Tally();

        foreach (var variant in variants)
        {
            var ledgerQuantity = variant.Ledger.Sum(x => (long)x.Quantity);
            var replay = StockCostCorrections.Replay(variant.Ledger, variant.Corrections, cutoffs);
            var now_ = replay?.Now;
            if (ledgerQuantity != variant.OnHand || now_ is null || now_.Value.AvgCostVnd != variant.AvgCostVnd)
                mismatches.Add(new(variant.VariantId, variant.Sku, variant.ProductName, variant.VariantName,
                    ledgerQuantity != variant.OnHand ? "quantity" : now_ is null ? "order" : "cost", variant.OnHand, ledgerQuantity));
            // Goods the ledger had not met by the end of the period are no part of it; sold-out goods are.
            if (!variant.Ledger.Any(x => x.OccurredAt < to)) continue;
            // A ledger that cannot be put in order still adds up by time; its past averages are unknown, so today's is used.
            replay ??= new(cutoffs.Select(x => new StockPoint((int)variant.Ledger.Where(e => e.OccurredAt < x).Sum(e => (long)e.Quantity), variant.AvgCostVnd)).ToArray(),
                default, variant.Ledger.Select(x => new BookedMovement(x, x.UnitCostVnd)).ToArray());

            var tally = Tally.Of(replay, replay.Points[at[from]], replay.Points[at[to]], from, to);
            if (!Shown(show, tally)) continue;
            current.Add(tally);
            previous.Add(Tally.Of(replay, replay.Points[at[previousFrom]], replay.Points[at[from]], previousFrom, from));
            lines.Add(new(variant, tally, replay.Points[at[to]].AvgCostVnd, LastPurchase(variant, to)));

            for (var i = 0; i < steps.Count; i++)
            {
                var point = replay.Points[ends[i]];
                stock[i] += point.OnHand;
                value[i] = checked(value[i] + point.ValueVnd);
            }
            foreach (var (entry, _) in replay.Movements)
            {
                if (entry.OccurredAt < steps[0].FromUtc || entry.OccurredAt >= to) continue;
                var step = 0;
                while (entry.OccurredAt >= steps[step].ToUtc) step++;
                if (entry.Type is "receipt" or "opening") received[step] += entry.Quantity;
                else if (entry.Type is "sale" or "replacement_out") sold[step] -= entry.Quantity;
            }
        }

        Current = current.Figures;
        Previous = previous.Figures;
        Mismatches = mismatches.OrderBy(x => x.Sku, StringComparer.Ordinal).ToArray();
        Steps = steps.Select((x, i) => x.FromUtc > now
            ? new StockReportStep(x.From, x.To, 0, 0, null, null)
            : new StockReportStep(x.From, x.To, received[i], sold[i], stock[i], value[i])).ToArray();
    }

    public IReadOnlyList<StockReportItem> Items(string view, string sort, bool descending)
    {
        var items = view switch
        {
            StockReportOptions.ByType => Groups(x => x.Variant.TypeId, x => x.Variant.TypeName),
            StockReportOptions.ByCategory => Groups(x => x.Variant.CategoryId, x => x.Variant.CategoryName ?? StockReportOptions.Uncategorized),
            _ => lines.Select(x => Item([x], x.Variant.VariantId, x.Variant.ProductName, x))
        };
        Func<StockReportItem, decimal?> key = sort switch
        {
            "closing" => x => x.Figures.ClosingQuantity,
            "value" => x => x.Figures.ClosingValueVnd,
            "received" => x => x.Figures.ReceivedQuantity,
            "sold" => x => x.Figures.SoldQuantity,
            "discrepancy" => x => x.Figures.SurplusQuantity + x.Figures.ShortageQuantity,
            "margin" => x => x.MarginPercent,
            _ => _ => 0
        };
        var names = StringComparer.InvariantCultureIgnoreCase;
        if (sort == "name")
            return (descending ? items.OrderByDescending(x => x.Name, names) : items.OrderBy(x => x.Name, names)).ThenBy(x => x.Sku, StringComparer.Ordinal).ToArray();
        // A line without the figure goes last either way.
        var known = items.OrderBy(x => key(x) is null);
        return (descending ? known.ThenByDescending(key) : known.ThenBy(key)).ThenBy(x => x.Name, names).ThenBy(x => x.Sku, StringComparer.Ordinal).ToArray();
    }

    private IEnumerable<StockReportItem> Groups(Func<Line, Guid?> id, Func<Line, string> name) =>
        lines.GroupBy(id).Select(x => Item([.. x], x.Key, name(x.First()), null));

    private static StockReportItem Item(IReadOnlyList<Line> members, Guid? id, string name, Line? single)
    {
        var tally = new Tally();
        long costedQuantity = 0, costedValue = 0, pricedQuantity = 0, pricedValue = 0, bothQuantity = 0, bothValue = 0, profit = 0;
        foreach (var x in members)
        {
            tally.Add(x.Tally);
            var left = x.Tally[F.ClosingQuantity];
            if (x.AvgCostVnd is { } cost) { costedQuantity += left; costedValue = checked(costedValue + left * cost); }
            if (x.Variant.PriceVnd is { } price) { pricedQuantity += left; pricedValue = checked(pricedValue + left * price); }
            if (x.AvgCostVnd is { } c && x.Variant.PriceVnd is { } p)
            {
                bothQuantity += left;
                bothValue = checked(bothValue + left * p);
                profit = checked(profit + left * (p - c));
            }
        }
        var average = single is not null ? single.AvgCostVnd : PerPiece(costedValue, costedQuantity);
        var listPrice = single is not null ? single.Variant.PriceVnd : PerPiece(pricedValue, pricedQuantity);
        var margin = single is not null ? listPrice - average : PerPiece(profit, bothQuantity);
        var percent = single is not null ? Percent(margin, listPrice) : Percent(profit, bothValue);
        var last = single?.LastPurchase;
        return new(id, name, single?.Variant.VariantName, single?.Variant.Sku, single?.Variant.ProductId, single?.Variant.TypeName,
            single is null ? null : single.Variant.CategoryName ?? StockReportOptions.Uncategorized, members.Count, tally.Figures,
            average, listPrice, margin, margin is null ? null : percent, profit, last?.At, last?.Vnd, last?.Cny?.UnitCostCny, last?.Cny?.ExchangeRate);
    }

    private static long? PerPiece(long total, long quantity) =>
        quantity == 0 ? null : (long)decimal.Round((decimal)total / quantity, 0, MidpointRounding.AwayFromZero);

    private static decimal? Percent(long? part, long? whole) =>
        part is null || whole is null or 0 ? null : decimal.Round(part.Value * 100m / whole.Value, 1, MidpointRounding.AwayFromZero);

    private static bool Shown(string show, Tally tally) => show switch
    {
        "in_stock" => tally[F.ClosingQuantity] > 0,
        "out_of_stock" => tally[F.ClosingQuantity] == 0,
        "discrepancy" => tally[F.SurplusQuantity] + tally[F.ShortageQuantity] > 0,
        "missing_cost" => tally[F.MissingCost] > 0,
        _ => true
    };

    // The last purchase before the end of the period, at the price in force then.
    private static Purchase? LastPurchase(StockReportVariant variant, DateTime to)
    {
        var last = variant.Ledger.Where(x => x.OccurredAt < to && x.UnitCostVnd is not null && StockCostCorrections.IsCorrectable(x.Type))
            .MaxBy(x => x.OccurredAt);
        if (last is null) return null;
        var fix = variant.Corrections.Where(x => x.MovementId == last.Id && x.OccurredAt < to).MaxBy(x => x.OccurredAt);
        return fix is null ? new(last.OccurredAt, last.UnitCostVnd!.Value, last.Cny) : new(last.OccurredAt, fix.NewUnitCostVnd, fix.Cny);
    }

    private sealed record Purchase(DateTime At, long Vnd, CnyPrice? Cny);
    private sealed record Line(StockReportVariant Variant, Tally Tally, long? AvgCostVnd, Purchase? LastPurchase);

    private enum F
    {
        OpeningQuantity, OpeningValue, ReceivedQuantity, ReceivedValue, ImportQuantity, ImportValue, SoldQuantity, SoldValue, ReplacementQuantity,
        ReturnedQuantity, ReturnedValue, DamagedQuantity, DamagedValue, SurplusQuantity, SurplusValue, ShortageQuantity, ShortageValue,
        Revaluation, ClosingQuantity, ClosingValue, MissingCost, Count
    }

    private sealed class Tally
    {
        private readonly long[] sums = new long[(int)F.Count];
        private decimal cny;

        public long this[F field] => sums[(int)field];

        public static Tally Of(StockReplay replay, StockPoint opening, StockPoint closing, DateTime from, DateTime to)
        {
            var tally = new Tally();
            tally.Put(F.OpeningQuantity, F.OpeningValue, opening.OnHand, opening.AvgCostVnd);
            foreach (var (entry, cost) in replay.Movements)
            {
                if (entry.OccurredAt < from || entry.OccurredAt >= to) continue;
                var quantity = Math.Abs((long)entry.Quantity);
                switch (entry.Type)
                {
                    case "receipt" or "opening":
                        tally.Put(F.ReceivedQuantity, F.ReceivedValue, quantity, cost);
                        if (entry.Type == "opening") tally.Put(F.ImportQuantity, F.ImportValue, quantity, cost);
                        if (entry.Cny is { } price) tally.cny += quantity * price.UnitCostCny;
                        break;
                    case "sale" or "replacement_out":
                        tally.Put(F.SoldQuantity, F.SoldValue, quantity, cost);
                        if (entry.Type == "replacement_out") tally.sums[(int)F.ReplacementQuantity] += quantity;
                        break;
                    case "return_restock":
                        tally.Put(F.ReturnedQuantity, F.ReturnedValue, quantity, cost);
                        break;
                    case "damage":
                        tally.Put(F.DamagedQuantity, F.DamagedValue, quantity, cost);
                        break;
                    default:
                        if (entry.Quantity > 0) tally.Put(F.SurplusQuantity, F.SurplusValue, quantity, cost);
                        else tally.Put(F.ShortageQuantity, F.ShortageValue, quantity, cost);
                        break;
                }
            }
            tally.Put(F.ClosingQuantity, F.ClosingValue, closing.OnHand, closing.AvgCostVnd);
            tally.sums[(int)F.MissingCost] = closing is { OnHand: > 0, AvgCostVnd: null } ? 1 : 0;
            tally.sums[(int)F.Revaluation] = checked(tally[F.ClosingValue] - tally[F.OpeningValue] - tally[F.ReceivedValue] - tally[F.ReturnedValue]
                - tally[F.SurplusValue] + tally[F.SoldValue] + tally[F.DamagedValue] + tally[F.ShortageValue]);
            return tally;
        }

        public void Add(Tally other)
        {
            for (var i = 0; i < sums.Length; i++) sums[i] = checked(sums[i] + other.sums[i]);
            cny += other.cny;
        }

        private void Put(F quantityField, F valueField, long quantity, long? cost)
        {
            sums[(int)quantityField] += quantity;
            sums[(int)valueField] = checked(sums[(int)valueField] + quantity * (cost ?? 0));
        }

        public StockFigures Figures => new(this[F.OpeningQuantity], this[F.OpeningValue], this[F.ReceivedQuantity], this[F.ReceivedValue], cny,
            this[F.ImportQuantity], this[F.ImportValue], this[F.SoldQuantity], this[F.SoldValue], this[F.ReplacementQuantity],
            this[F.ReturnedQuantity], this[F.ReturnedValue], this[F.DamagedQuantity], this[F.DamagedValue], this[F.SurplusQuantity], this[F.SurplusValue],
            this[F.ShortageQuantity], this[F.ShortageValue], this[F.Revaluation], this[F.ClosingQuantity], this[F.ClosingValue], this[F.MissingCost]);
    }
}
