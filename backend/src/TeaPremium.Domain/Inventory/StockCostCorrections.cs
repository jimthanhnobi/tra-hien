namespace TeaPremium.Domain.Inventory;

/// <summary>
/// One ledger row as the cost replay needs it. <paramref name="IssueKey"/> links goods that came back
/// (<c>return_restock</c>) to the row that sent them out, and is null for every other movement.
/// </summary>
public sealed record CostLedgerEntry(Guid Id, string Type, int Quantity, long? UnitCostVnd, int OnHandAfter,
    DateTime OccurredAt, string? IssueKey = null, CnyPrice? Cny = null);

/// <summary>A cost correction that was already recorded for the same variant.</summary>
public sealed record RecordedCostCorrection(Guid MovementId, long NewUnitCostVnd, DateTime OccurredAt, CnyPrice? Cny = null);

/// <summary>What the books held at one moment.</summary>
public readonly record struct StockPoint(int OnHand, long? AvgCostVnd)
{
    public long ValueVnd => checked(OnHand * (AvgCostVnd ?? 0));
}

/// <summary>A ledger row with the unit cost it was booked at.</summary>
public readonly record struct BookedMovement(CostLedgerEntry Entry, long? UnitCostVnd);

/// <param name="Points">The books just before each cutoff asked for, in the same order.</param>
/// <param name="Now">The books after the last row and correction.</param>
public sealed record StockReplay(IReadOnlyList<StockPoint> Points, StockPoint Now, IReadOnlyList<BookedMovement> Movements);

/// <param name="OldUnitCostVnd">Cost in force before the correction, after any earlier correction.</param>
/// <param name="AvgCostBeforeVnd">Average cost now held by the stock level.</param>
/// <param name="AvgCostAfterVnd">Average cost the stock level would hold had the cost been right from the start.</param>
/// <param name="OnHand">Goods still in the warehouse, which take the new average.</param>
/// <param name="ExpensedVnd">Signed difference of the goods that already left; positive is an extra cost.</param>
public sealed record CostCorrectionPlan(long OldUnitCostVnd, long? AvgCostBeforeVnd, long AvgCostAfterVnd,
    int OnHand, long ExpensedVnd);

/// <summary>
/// BR-INV-14: corrects the unit cost of a posted receipt or opening balance without rewriting the ledger.
/// The variant's ledger is replayed with BR-INV-05 as if the right cost had been entered; the stock level takes
/// the resulting average, and the difference carried by goods that already left is expensed in the current period.
/// </summary>
public static class StockCostCorrections
{
    public const string LedgerMismatch = "stock_ledger_mismatch";
    public const string NotCorrectable = "cost_not_correctable";
    public const string OutOfRange = "cost_out_of_range";

    public static bool IsCorrectable(string movementType) => movementType is "receipt" or "opening";

    public static string? Plan(IReadOnlyList<CostLedgerEntry> ledger, IReadOnlyList<RecordedCostCorrection> corrections,
        StockBalance balance, Guid movementId, long unitCostVnd, out CostCorrectionPlan? plan)
    {
        ArgumentOutOfRangeException.ThrowIfNegative(unitCostVnd);
        plan = null;
        if (InLedgerOrder(ledger) is not { } ordered) return LedgerMismatch;

        try
        {
            var history = new CostHistory();
            if (!Rebuild(ordered, corrections, history, null)) return LedgerMismatch;

            // Never build a correction on a balance the ledger cannot explain.
            if (history.OnHand != balance.OnHand || history.AverageVnd != balance.AvgCostVnd) return LedgerMismatch;
            if (history.CorrectableCost(movementId) is not { } oldCost) return NotCorrectable;

            history.TryCorrect(movementId, unitCostVnd, out var expensed);
            plan = new(oldCost, balance.AvgCostVnd, history.AverageVnd!.Value, balance.OnHand, checked((long)expensed));
            return null;
        }
        catch (OverflowException)
        {
            return OutOfRange;
        }
    }

    /// <summary>
    /// The books as they stood just before each cutoff (ascending): BR-INV-05 averages, with a correction counted only
    /// from the moment it was made, so a figure of a past period does not move when a cost is corrected later.
    /// Null when the ledger cannot be put in order.
    /// </summary>
    public static StockReplay? Replay(IReadOnlyList<CostLedgerEntry> ledger, IReadOnlyList<RecordedCostCorrection> corrections,
        IReadOnlyList<DateTime> cutoffs)
    {
        if (InLedgerOrder(ledger) is not { } ordered) return null;
        var points = new List<StockPoint>(cutoffs.Count);
        var history = new CostHistory();
        try
        {
            if (!Rebuild(ordered, corrections, history, at =>
                {
                    while (points.Count < cutoffs.Count && cutoffs[points.Count] <= at) points.Add(history.Point);
                })) return null;
        }
        catch (OverflowException) { return null; }
        while (points.Count < cutoffs.Count) points.Add(history.Point);
        return new(points, history.Point, history.Booked);
    }

    // A correction made at the same instant as a ledger row comes after it.
    private static bool Rebuild(List<CostLedgerEntry> ordered, IReadOnlyList<RecordedCostCorrection> corrections, CostHistory history, Action<DateTime>? before)
    {
        var recorded = corrections.OrderBy(x => x.OccurredAt).ToArray();
        var next = 0;
        foreach (var entry in ordered)
        {
            while (next < recorded.Length && recorded[next].OccurredAt < entry.OccurredAt)
                if (!Correct(recorded[next++])) return false;
            before?.Invoke(entry.OccurredAt);
            history.Append(entry);
        }
        while (next < recorded.Length)
            if (!Correct(recorded[next++])) return false;
        return true;

        bool Correct(RecordedCostCorrection correction)
        {
            before?.Invoke(correction.OccurredAt);
            return history.TryCorrect(correction.MovementId, correction.NewUnitCostVnd, out _);
        }
    }

    // Rows written by one transaction share a timestamp; on_hand_after tells which came first.
    private static List<CostLedgerEntry>? InLedgerOrder(IReadOnlyList<CostLedgerEntry> ledger)
    {
        var pending = ledger.OrderBy(x => x.OccurredAt).ToList();
        var ordered = new List<CostLedgerEntry>(pending.Count);
        long onHand = 0;
        while (pending.Count > 0)
        {
            var at = pending[0].OccurredAt;
            var index = pending.FindIndex(x => x.OccurredAt == at && onHand + x.Quantity == x.OnHandAfter);
            if (index < 0) return null;
            onHand = pending[index].OnHandAfter;
            ordered.Add(pending[index]);
            pending.RemoveAt(index);
        }
        return ordered;
    }

    private sealed class CostHistory
    {
        private readonly List<CostLedgerEntry> entries = [];
        private readonly Dictionary<string, int> issues = new(StringComparer.Ordinal);
        // Cost each row carries today: what was recorded, moved by every correction made after it.
        private List<long?> costs = [];

        public int OnHand { get; private set; }
        public long? AverageVnd { get; private set; }
        public StockPoint Point => new(OnHand, AverageVnd);
        // Costs as booked at the time, which no later correction changes.
        public List<BookedMovement> Booked { get; } = [];

        public void Append(CostLedgerEntry entry)
        {
            var cost = SetsAverage(entry.Type) ? entry.UnitCostVnd : AverageVnd;
            if (entry is { Quantity: < 0, IssueKey: { } key }) issues.TryAdd(key, entries.Count);
            entries.Add(entry);
            costs.Add(cost);
            Booked.Add(new(entry, cost ?? AverageVnd));
            (OnHand, AverageVnd) = Step(OnHand, AverageVnd, entry, cost);
        }

        public long? CorrectableCost(Guid movementId)
        {
            var index = entries.FindIndex(x => x.Id == movementId && IsCorrectable(x.Type));
            return index < 0 ? null : costs[index];
        }

        public bool TryCorrect(Guid movementId, long unitCostVnd, out Int128 expensed)
        {
            expensed = 0;
            if (CorrectableCost(movementId) is null) return false;

            var corrected = new List<long?>(costs.Count);
            var onHand = 0;
            long? average = null;
            for (var i = 0; i < entries.Count; i++)
            {
                var entry = entries[i];
                var cost = entry.Id == movementId ? unitCostVnd
                    : entry.Type == "return_restock" ? ReturnedCost(i, corrected)
                    : SetsAverage(entry.Type) ? costs[i]
                    : average;
                corrected.Add(cost);
                if (!IsCorrectable(entry.Type) && cost is { } after && costs[i] is { } before)
                    expensed -= (Int128)entry.Quantity * (after - (Int128)before);
                (onHand, average) = Step(onHand, average, entry, cost);
            }
            costs = corrected;
            AverageVnd = average;
            return true;
        }

        // Goods that came back carry the cost they went out at. When a correction moves that cost, they follow it, which
        // also takes back what an earlier correction expensed while they were away; otherwise they keep their own cost.
        private long? ReturnedCost(int index, List<long?> corrected)
        {
            if (costs[index] is null || entries[index].IssueKey is not { } key
                || !issues.TryGetValue(key, out var issue) || issue >= index
                || corrected[issue] is not { } after || costs[issue] is not { } before || after == before)
                return costs[index];
            return after;
        }

        private static bool SetsAverage(string type) => type is "opening" or "receipt" or "return_restock";

        private static (int OnHand, long? AverageVnd) Step(int onHand, long? average, CostLedgerEntry entry, long? cost) =>
            (entry.OnHandAfter, SetsAverage(entry.Type) && cost is { } incoming
                ? StockRules.WeightedAverage(onHand, average, entry.Quantity, incoming)
                : average);
    }
}
