using System.Numerics;
using TeaPremium.Domain.Inventory;

namespace TeaPremium.UnitTests;

public sealed class StockCostCorrectionsTests
{
    private const string Order = "order:1";

    [Theory]
    [InlineData(130_000L, 120_000L)]
    [InlineData(70_000L, -120_000L)]
    [InlineData(0L, -400_000L)]
    public void RemainingGoodsTakeTheNewAverageAndSoldGoodsAreExpensed(long right, long expensed)
    {
        var ledger = new Ledger();
        var receipt = ledger.Receive(10, 100_000);
        ledger.Issue("sale", 4, Order);

        AssertPlan(new(100_000, 100_000, right, 6, expensed), ledger, receipt, right);
    }

    [Fact]
    public void NothingIsExpensedWhenNoGoodsLeftEvenIfTheAverageIsRounded()
    {
        var ledger = new Ledger();
        var first = ledger.Receive(3, 100_001);
        var second = ledger.Receive(4, 77_777);

        // (3 x 100001 + 4 x 77777) / 7 = 87301.57; (3 x 123457 + 311108) / 7 = 97354.14; (300003 + 4 x 88889) / 7 = 93651.29
        AssertPlan(new(100_001, 87_302, 97_354, 7, 0), ledger, first, 123_457);
        AssertPlan(new(77_777, 87_302, 93_651, 7, 0), ledger, second, 88_889);
    }

    [Fact]
    public void EachSaleCarriesTheDifferenceOfTheAverageItWasSoldAt()
    {
        var ledger = new Ledger();
        var older = ledger.Receive(10, 100_000);
        ledger.Issue("sale", 4, Order);
        var newer = ledger.Receive(6, 160_000);
        ledger.Issue("sale", 5, "order:2");
        Assert.Equal(130_000, ledger.Balance.AvgCostVnd);

        // Older: sales move by 30000 and 15000. Newer: only the second sale moves, by -30000.
        AssertPlan(new(100_000, 130_000, 145_000, 7, 4 * 30_000 + 5 * 15_000), ledger, older, 130_000);
        AssertPlan(new(160_000, 130_000, 100_000, 7, 5 * -30_000), ledger, newer, 100_000);
    }

    [Fact]
    public void EverythingSoldExpensesTheWholeDifference()
    {
        var ledger = new Ledger();
        var receipt = ledger.Receive(10, 100_000);
        ledger.Issue("sale", 10, Order);

        AssertPlan(new(100_000, 100_000, 130_000, 0, 300_000), ledger, receipt, 130_000);
    }

    [Theory]
    [InlineData(4, 0L)]
    [InlineData(1, 90_000L)]
    public void GoodsReturnedBeforeTheCorrectionAreNotExpensed(int returned, long expensed)
    {
        var ledger = new Ledger();
        var receipt = ledger.Receive(10, 100_000);
        ledger.Issue("sale", 4, Order);
        ledger.Return(returned, 100_000, Order);

        AssertPlan(new(100_000, 100_000, 130_000, 6 + returned, expensed), ledger, receipt, 130_000);
    }

    [Fact]
    public void ReturnWithoutAKnownIssueKeepsItsRecordedCost()
    {
        var ledger = new Ledger();
        var receipt = ledger.Receive(10, 100_000);
        ledger.Return(2, 50_000, null);

        AssertPlan(new(100_000, 91_667, 116_667, 12, 0), ledger, receipt, 130_000);
    }

    [Fact]
    public void GoodsReturnedAfterACorrectionFollowTheNextOne()
    {
        var ledger = new Ledger();
        var receipt = ledger.Receive(10, 100_000);
        ledger.Issue("sale", 4, Order);
        Assert.Equal(120_000, ledger.Correct(receipt, 130_000).ExpensedVnd);
        // Back at the cost of the sale: its difference was expensed by the first correction.
        ledger.Return(4, 100_000, Order);
        Assert.Equal(118_000, ledger.Balance.AvgCostVnd);

        // All ten pieces are in stock again, so the 120000 expensed while four were away is taken back.
        AssertPlan(new(130_000, 118_000, 150_000, 10, -120_000), ledger, receipt, 150_000);
        AssertPlan(new(130_000, 118_000, 100_000, 10, -120_000), ledger, receipt, 100_000);
    }

    [Fact]
    public void SuccessiveCorrectionsExpenseTheSameAsOne()
    {
        var ledger = new Ledger();
        var receipt = ledger.Receive(10, 100_000);
        ledger.Issue("sale", 4, Order);
        var direct = ledger.Plan(receipt, 90_000);

        var first = ledger.Correct(receipt, 130_000);
        var second = ledger.Correct(receipt, 90_000);

        Assert.Equal((100_000L, 120_000L), (first.OldUnitCostVnd, first.ExpensedVnd));
        Assert.Equal((130_000L, 130_000L, -160_000L), (second.OldUnitCostVnd, second.AvgCostBeforeVnd, second.ExpensedVnd));
        Assert.Equal(direct.AvgCostAfterVnd, second.AvgCostAfterVnd);
        Assert.Equal(direct.ExpensedVnd, first.ExpensedVnd + second.ExpensedVnd);
    }

    [Fact]
    public void SalesAfterACorrectionAlreadyCarryTheCorrectedCost()
    {
        var ledger = new Ledger();
        var receipt = ledger.Receive(10, 100_000);
        ledger.Issue("sale", 4, Order);
        ledger.Correct(receipt, 130_000);
        ledger.Issue("sale", 2, "order:2");

        // Both sales move from 130000 to 140000.
        AssertPlan(new(130_000, 130_000, 140_000, 4, 60_000), ledger, receipt, 140_000);
    }

    [Theory]
    [InlineData("damage", -2, 60_000L)]
    [InlineData("adjustment", -2, 60_000L)]
    [InlineData("adjustment", 2, -60_000L)]
    [InlineData("stocktake", -2, 60_000L)]
    [InlineData("stocktake", 2, -60_000L)]
    [InlineData("replacement_out", -2, 60_000L)]
    public void EveryMovementAtTheAverageCarriesTheDifference(string type, int quantity, long expensed)
    {
        var ledger = new Ledger();
        var receipt = ledger.Receive(10, 100_000);
        ledger.Add(type, quantity, ledger.Balance.AvgCostVnd, null);

        AssertPlan(new(100_000, 100_000, 130_000, 10 + quantity, expensed), ledger, receipt, 130_000);
    }

    [Fact]
    public void ReturnedReplacementTakesItsDifferenceBack()
    {
        var ledger = new Ledger();
        var receipt = ledger.Receive(10, 100_000);
        ledger.Issue("sale", 2, Order);
        ledger.Issue("replacement_out", 3, "replacement:1");
        ledger.Return(3, 100_000, "replacement:1");

        AssertPlan(new(100_000, 100_000, 130_000, 8, 60_000), ledger, receipt, 130_000);
    }

    [Fact]
    public void OpeningBalanceCanBeCorrected()
    {
        var ledger = new Ledger();
        var opening = ledger.Add("opening", 5, 0, null);
        ledger.Issue("sale", 2, Order);

        AssertPlan(new(0, 0, 40_000, 3, 80_000), ledger, opening, 40_000);
    }

    [Fact]
    public void CorrectingGoodsReceivedBeforeAnUnknownAverageStillWorks()
    {
        var ledger = new Ledger();
        ledger.Add("adjustment", 2, null, null);
        Assert.Null(ledger.Balance.AvgCostVnd);
        ledger.Issue("sale", 1, Order);
        var receipt = ledger.Receive(3, 100_000);

        // The sale had no cost to compare with, so it carries no difference.
        AssertPlan(new(100_000, 100_000, 130_000, 4, 0), ledger, receipt, 130_000);
    }

    [Fact]
    public void RowsSharingATimestampAreReplayedInLedgerOrderWhateverTheInputOrder()
    {
        var ledger = new Ledger(step: TimeSpan.Zero);
        var receipt = ledger.Receive(10, 100_000);
        ledger.Issue("sale", 4, Order);
        ledger.Receive(5, 155_000);
        ledger.Issue("damage", 1);
        var expected = ledger.Plan(receipt, 130_000);
        // (6 x 100000 + 5 x 155000) / 11 = 125000 and (6 x 130000 + 775000) / 11 = 141363.6
        Assert.Equal(new(100_000, 125_000, 141_364, 10, 4 * 30_000 + 16_364), expected);

        foreach (var order in Permutations(ledger.Entries))
        {
            Assert.Null(StockCostCorrections.Plan(order, [], ledger.Balance, receipt, 130_000, out var plan));
            Assert.Equal(expected, plan);
        }
    }

    [Fact]
    public void LedgerThatDoesNotExplainTheBalanceIsRefused()
    {
        var ledger = new Ledger();
        var receipt = ledger.Receive(10, 100_000);
        ledger.Issue("sale", 4, Order);
        var balance = ledger.Balance;
        var broken = ledger.Entries.ToArray();
        broken[1] = broken[1] with { OnHandAfter = 7 };

        Refused(StockCostCorrections.LedgerMismatch, ledger.Entries, [], balance with { OnHand = 7 }, receipt);
        Refused(StockCostCorrections.LedgerMismatch, ledger.Entries, [], balance with { AvgCostVnd = 100_001 }, receipt);
        Refused(StockCostCorrections.LedgerMismatch, ledger.Entries, [], balance with { AvgCostVnd = null }, receipt);
        Refused(StockCostCorrections.LedgerMismatch, ledger.Entries.Take(1).ToArray(), [], balance, receipt);
        Refused(StockCostCorrections.LedgerMismatch, ledger.Entries.Skip(1).ToArray(), [], balance, receipt);
        Refused(StockCostCorrections.LedgerMismatch, broken, [], balance with { OnHand = 7 }, receipt);
        Refused(StockCostCorrections.LedgerMismatch, [], [], balance, receipt);
        // A recorded correction that the stock level never took, and one for a movement that is not in the ledger.
        Refused(StockCostCorrections.LedgerMismatch, ledger.Entries, [new(receipt, 120_000, ledger.Now)], balance, receipt);
        Refused(StockCostCorrections.LedgerMismatch, ledger.Entries, [new(Guid.NewGuid(), 120_000, ledger.Now)], balance, receipt);
    }

    [Fact]
    public void ReservedGoodsDoNotCountAsAMismatch()
    {
        var ledger = new Ledger();
        var receipt = ledger.Receive(10, 100_000);

        Assert.Null(StockCostCorrections.Plan(ledger.Entries, [], ledger.Balance with { Reserved = 3 }, receipt, 130_000, out var plan));
        Assert.Equal(new(100_000, 100_000, 130_000, 10, 0), plan);
    }

    [Fact]
    public void OnlyReceiptsAndOpeningsAreCorrectable()
    {
        var ledger = new Ledger();
        ledger.Receive(10, 100_000);
        var sale = ledger.Issue("sale", 4, Order);
        var others = new[] { sale, ledger.Return(1, 100_000, Order), ledger.Issue("damage", 1), ledger.Add("adjustment", 1, 100_000, null) };

        foreach (var id in others.Append(Guid.NewGuid()))
            Refused(StockCostCorrections.NotCorrectable, ledger.Entries, [], ledger.Balance, id);
        Assert.True(StockCostCorrections.IsCorrectable("receipt"));
        Assert.True(StockCostCorrections.IsCorrectable("opening"));
        foreach (var type in new[] { "sale", "return_restock", "adjustment", "stocktake", "damage", "replacement_out", "" })
            Assert.False(StockCostCorrections.IsCorrectable(type));
    }

    [Fact]
    public void ValuesBeyondTheMoneyRangeAreRefusedInsteadOfCrashing()
    {
        var ledger = new Ledger();
        var receipt = ledger.Receive(10, 100_000);
        AssertPlan(new(100_000, 100_000, long.MaxValue, 10, 0), ledger, receipt, long.MaxValue);
        ledger.Issue("sale", 4, Order);
        Refused(StockCostCorrections.OutOfRange, ledger.Entries, [], ledger.Balance, receipt, long.MaxValue);

        var large = new Ledger();
        var first = large.Receive(int.MaxValue, long.MaxValue);
        large.Issue("sale", int.MaxValue, Order);
        Refused(StockCostCorrections.OutOfRange, large.Entries, [], large.Balance, first, 0);
        Assert.Throws<ArgumentOutOfRangeException>(() => ledger.Plan(receipt, -1));
    }

    [Fact]
    public void RandomLedgersMatchAnIndependentReplayAndLoseNoMoney()
    {
        var random = new Random(20261224);
        var valued = 0;
        for (var round = 0; round < 500; round++)
        {
            var ledger = RandomLedger(random);
            var (receipt, cost) = Pick(ledger, random);
            var balance = ledger.Balance;
            var shuffled = ledger.Entries.ToArray();
            random.Shuffle(shuffled);

            Assert.Null(StockCostCorrections.Plan(shuffled, [], balance, receipt.Id, cost, out var plan));
            Assert.Equal((receipt.UnitCostVnd, balance.AvgCostVnd, balance.OnHand), (plan!.OldUnitCostVnd, plan.AvgCostBeforeVnd, plan.OnHand));

            // A: same average as a ledger that had the right cost from the start.
            Assert.Equal(balance.AvgCostVnd, Simulate(ledger.Entries, receipt.Id, receipt.UnitCostVnd!.Value));
            Assert.Equal(Simulate(ledger.Entries, receipt.Id, cost), plan.AvgCostAfterVnd);

            // B: the whole difference is either in the goods left or expensed.
            if (!ledger.StartsWithoutCost)
            {
                valued++;
                AssertConserved(ledger, receipt.Quantity, plan, cost);
            }

            // C: undoing the correction leaves no trace, and a detour through another cost changes nothing.
            var detour = random.NextInt64(0, 300_000);
            var first = ledger.Correct(receipt.Id, detour);
            var second = ledger.Correct(receipt.Id, cost);
            Assert.Equal(detour, second.OldUnitCostVnd);
            Assert.Equal((plan.AvgCostAfterVnd, plan.ExpensedVnd), (second.AvgCostAfterVnd, first.ExpensedVnd + second.ExpensedVnd));
            var undone = ledger.Correct(receipt.Id, receipt.UnitCostVnd.Value);
            Assert.Equal(balance.AvgCostVnd, undone.AvgCostAfterVnd);
            Assert.Equal(-plan.ExpensedVnd, undone.ExpensedVnd);
        }
        Assert.True(valued > 300, $"Only {valued} ledgers checked the money invariant.");
    }

    [Fact]
    public void CorrectionsMixedWithLaterMovementsLoseNoMoney()
    {
        var random = new Random(14);
        for (var round = 0; round < 300; round++)
        {
            var ledger = RandomLedger(random, startsWithCost: true);
            for (var correction = 0; correction < 3; correction++)
            {
                var (receipt, cost) = Pick(ledger, random);
                var plan = ledger.Plan(receipt.Id, cost);
                AssertConserved(ledger, receipt.Quantity, plan, cost);
                Assert.Equal(plan, ledger.Correct(receipt.Id, cost));
                // Goods sold before the correction may come back after it, at the cost they were sold at.
                Extend(ledger, random, 6);
            }
        }
    }

    private static void AssertPlan(CostCorrectionPlan expected, Ledger ledger, Guid movement, long cost) =>
        Assert.Equal(expected, ledger.Plan(movement, cost));

    private static void Refused(string code, IReadOnlyList<CostLedgerEntry> entries, IReadOnlyList<RecordedCostCorrection> corrections,
        StockBalance balance, Guid movement, long cost = 130_000)
    {
        Assert.Equal(code, StockCostCorrections.Plan(entries, corrections, balance, movement, cost, out var plan));
        Assert.Null(plan);
    }

    // Value only drifts where an average is rounded: at most half a dong per piece held then, once in the ledger
    // as recorded and once in the ledger as corrected. Goods leave at exactly the average, so nothing else is lost.
    private static void AssertConserved(Ledger ledger, int quantity, CostCorrectionPlan plan, long cost)
    {
        var difference = (BigInteger)quantity * (cost - plan.OldUnitCostVnd);
        var explained = (BigInteger)plan.OnHand * (plan.AvgCostAfterVnd - plan.AvgCostBeforeVnd!.Value) + plan.ExpensedVnd;
        var bound = ledger.Entries.Where(x => x.Type is "opening" or "receipt" or "return_restock" && x.OnHandAfter > x.Quantity)
            .Sum(x => (long)x.OnHandAfter);
        Assert.True(BigInteger.Abs(difference - explained) <= bound, $"{difference} is not {explained} within {bound}.");
    }

    // Written without the production helpers: BR-INV-05 on a plain list, returns at the re-simulated cost of their issue.
    private static long? Simulate(IEnumerable<CostLedgerEntry> entries, Guid corrected, long cost)
    {
        long onHand = 0;
        BigInteger? average = null;
        var issued = new Dictionary<string, BigInteger?>();
        foreach (var entry in entries)
        {
            var incoming = entry.Type switch
            {
                "opening" or "receipt" => entry.Id == corrected ? cost : entry.UnitCostVnd!.Value,
                "return_restock" => issued[entry.IssueKey!],
                _ => null
            };
            if (entry.Quantity < 0 && entry.IssueKey is { } key) issued[key] = average;
            var total = onHand + entry.Quantity;
            if (incoming is { } value)
                average = onHand == 0 || average is null ? value : (2 * (onHand * average.Value + entry.Quantity * value) + total) / (2 * total);
            onHand = total;
        }
        return (long?)average;
    }

    private static (CostLedgerEntry Receipt, long Cost) Pick(Ledger ledger, Random random)
    {
        var candidates = ledger.Entries.Where(x => StockCostCorrections.IsCorrectable(x.Type)).ToArray();
        var receipt = candidates[random.Next(candidates.Length)];
        return (receipt, random.NextInt64(0, 300_000));
    }

    private static Ledger RandomLedger(Random random, bool startsWithCost = false)
    {
        var ledger = new Ledger();
        if (!startsWithCost && random.Next(5) == 0) ledger.Add("adjustment", random.Next(1, 4), null, null);
        else if (random.Next(3) == 0) ledger.Add("opening", random.Next(1, 20), random.NextInt64(0, 200_000), null);
        ledger.Receive(random.Next(1, 20), random.NextInt64(0, 200_000));
        Extend(ledger, random, random.Next(1, 25));
        return ledger;
    }

    private static void Extend(Ledger ledger, Random random, int count)
    {
        for (var i = 0; i < count; i++)
        {
            var available = ledger.Balance.OnHand;
            var average = ledger.Balance.AvgCostVnd;
            var out1 = available == 0 ? 0 : random.Next(1, available + 1);
            switch (random.Next(9))
            {
                case 0 or 1:
                    ledger.Receive(random.Next(1, 20), random.NextInt64(0, 200_000));
                    break;
                case 2 or 3 or 4 when out1 > 0:
                    ledger.Issue(random.Next(4) == 0 ? "replacement_out" : "sale", out1, "issue:" + ledger.Entries.Count);
                    break;
                case 5 or 6 when ledger.Outstanding.Count > 0:
                    var (key, issue) = ledger.Outstanding.ElementAt(random.Next(ledger.Outstanding.Count));
                    ledger.Return(random.Next(1, issue.Quantity + 1), issue.UnitCostVnd, key);
                    break;
                case 7 when out1 > 0:
                    ledger.Add(random.Next(2) == 0 ? "damage" : "stocktake", -out1, average, null);
                    break;
                case 8:
                    ledger.Add(random.Next(2) == 0 ? "adjustment" : "stocktake", random.Next(1, 5), average, null);
                    break;
            }
        }
    }

    private static IEnumerable<CostLedgerEntry[]> Permutations(List<CostLedgerEntry> rows)
    {
        if (rows.Count == 0) return [[]];
        return rows.SelectMany((row, index) => Permutations([.. rows.Take(index), .. rows.Skip(index + 1)])
            .Select(rest => (CostLedgerEntry[])[row, .. rest]));
    }

    /// <summary>A ledger as the application writes it: every row goes through StockRules.</summary>
    private sealed class Ledger(TimeSpan? step = null)
    {
        private readonly TimeSpan step = step ?? TimeSpan.FromSeconds(1);
        private readonly List<RecordedCostCorrection> corrections = [];

        public List<CostLedgerEntry> Entries { get; } = [];
        public Dictionary<string, (int Quantity, long? UnitCostVnd)> Outstanding { get; } = [];
        public StockBalance Balance { get; private set; }
        public DateTime Now { get; private set; } = new(2026, 12, 1, 0, 0, 0, DateTimeKind.Utc);
        public bool StartsWithoutCost => Entries[0].Type == "adjustment";

        public Guid Receive(int quantity, long cost) => Add("receipt", quantity, cost, null);

        public Guid Issue(string type, int quantity, string? key = null)
        {
            if (key is not null) Outstanding.Add(key, (quantity, Balance.AvgCostVnd));
            return Add(type, -quantity, Balance.AvgCostVnd, key);
        }

        public Guid Return(int quantity, long? cost, string? key)
        {
            if (key is not null)
            {
                var issue = Outstanding[key];
                if (issue.Quantity == quantity) Outstanding.Remove(key);
                else Outstanding[key] = (issue.Quantity - quantity, issue.UnitCostVnd);
            }
            return Add("return_restock", quantity, cost, key);
        }

        public Guid Add(string type, int quantity, long? cost, string? key)
        {
            Assert.Null(StockRules.Calculate(Balance, false, new(type, quantity, cost, null, null, "fixture", "system", null), out var after));
            Now += step;
            Balance = after;
            Entries.Add(new(Guid.NewGuid(), type, quantity, cost, after.OnHand, Now, key));
            return Entries[^1].Id;
        }

        public CostCorrectionPlan Plan(Guid movement, long cost)
        {
            Assert.Null(StockCostCorrections.Plan(Entries, corrections, Balance, movement, cost, out var plan));
            return plan!;
        }

        public CostCorrectionPlan Correct(Guid movement, long cost)
        {
            var plan = Plan(movement, cost);
            Now += step;
            corrections.Add(new(movement, cost, Now));
            Balance = Balance with { AvgCostVnd = plan.AvgCostAfterVnd };
            return plan;
        }
    }
}
