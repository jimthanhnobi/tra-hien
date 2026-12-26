using TeaPremium.Application.Time;
using TeaPremium.Domain.Inventory;

namespace TeaPremium.UnitTests;

// BR-INV-16
public sealed class StockReportTests
{
    private static readonly DateTime Now = new(2026, 12, 25, 5, 0, 0, DateTimeKind.Utc);
    private static readonly Guid Pots = Guid.CreateVersion7();
    private static readonly Guid Cups = Guid.CreateVersion7();
    private static readonly Guid Gifts = Guid.CreateVersion7();

    private sealed class Book(string sku, Guid type, Guid? category, long? price)
    {
        private readonly List<CostLedgerEntry> ledger = [];
        private readonly List<RecordedCostCorrection> fixes = [];
        private StockBalance balance;

        public Guid Move(DateTime at, string kind, int quantity, long? cost = null, CnyPrice? cny = null, string? issue = null)
        {
            var id = Guid.CreateVersion7();
            var booked = kind is "receipt" or "opening" or "return_restock" ? cny?.UnitCostVnd ?? cost : balance.AvgCostVnd;
            Assert.Null(StockRules.Calculate(balance, false, new(kind, quantity, booked, null, null, "Reason", "system", null, cny), out balance));
            ledger.Add(new(id, kind, quantity, booked, balance.OnHand, at, issue, cny));
            return id;
        }

        public void Correct(DateTime at, Guid movement, long cost, CnyPrice? cny = null)
        {
            Assert.Null(StockCostCorrections.Plan(ledger, fixes, balance, movement, cost, out var plan));
            fixes.Add(new(movement, cost, at, cny));
            balance = balance with { AvgCostVnd = plan!.AvgCostAfterVnd };
        }

        public StockReportVariant Variant(int drift = 0) => new(Guid.CreateVersion7(), Guid.CreateVersion7(), sku, "Ấm " + sku, null, type, type == Pots ? "Ấm" : "Chén",
            category, category is null ? null : "Quà tặng", price, balance.OnHand + drift, balance.AvgCostVnd, ledger, fixes);
    }

    private static DateTime At(int month, int day, int hour = 5) => new(2026, month, day, hour, 0, 0, DateTimeKind.Utc);

    private static StockReport Report(string kind, DateOnly date, string show, params StockReportVariant[] variants)
    {
        var period = ReportPeriod.Containing(kind, date);
        return new(variants, period.Previous().FromUtc, period.FromUtc, period.ToUtc,
            period.Steps().Select(x => (x.From, x.To, ReportPeriod.Utc(x.From), ReportPeriod.Utc(x.To))).ToArray(), Now, show);
    }

    private static void AssertAddsUp(StockFigures x)
    {
        Assert.Equal(x.ClosingQuantity, x.OpeningQuantity + x.ReceivedQuantity + x.ReturnedQuantity + x.SurplusQuantity - x.SoldQuantity - x.DamagedQuantity - x.ShortageQuantity);
        Assert.Equal(x.ClosingValueVnd, x.OpeningValueVnd + x.ReceivedVnd + x.ReturnedVnd + x.SurplusVnd - x.SoldCostVnd - x.DamagedVnd - x.ShortageVnd + x.RevaluationVnd);
    }

    [Fact]
    public void EveryKindOfMovementLandsInItsOwnColumnAndTheLineAddsUp()
    {
        var book = new Book("A", Pots, Gifts, 500_000);
        book.Move(At(11, 3), "opening", 10, 200_000);
        book.Move(At(12, 2), "receipt", 10, cny: new(100m, 3000m)); // 300000 each, average 250000
        book.Move(At(12, 3), "sale", -4, issue: "order:1");
        book.Move(At(12, 4), "return_restock", 1, 250_000, issue: "order:1");
        book.Move(At(12, 5), "damage", -2);
        book.Move(At(12, 6), "stocktake", 3);
        book.Move(At(12, 7), "adjustment", -1);
        book.Move(At(12, 8), "replacement_out", -1);

        var report = Report(ReportPeriod.Month, new(2026, 12, 25), "all", book.Variant());

        Assert.Equal(new StockFigures(10, 2_000_000, 10, 3_000_000, 1_000m, 0, 0, 5, 1_250_000, 1, 1, 250_000, 2, 500_000, 3, 750_000, 1, 250_000, 0, 16, 4_000_000, 0), report.Current);
        AssertAddsUp(report.Current);
        Assert.Equal((0L, 10L, 10L, 10L), (report.Previous.OpeningQuantity, report.Previous.ReceivedQuantity, report.Previous.OpeningImportQuantity, report.Previous.ClosingQuantity));
        Assert.Empty(report.Mismatches);

        var line = Assert.Single(report.Items("product", "name", false));
        Assert.Equal(report.Current, line.Figures);
        Assert.Equal((250_000L, 500_000L, 250_000L, 50.0m, 4_000_000L), (line.AvgCostVnd, line.PriceVnd, line.MarginVnd, line.MarginPercent, line.ExpectedProfitVnd));
        Assert.Equal((300_000L, 100m, 3000m), (line.LastPurchaseVnd, line.LastPurchaseCny, line.LastPurchaseRate));
    }

    [Fact]
    public void TheEdgeOfAPeriodIsMidnightInVietnam()
    {
        var book = new Book("A", Pots, null, null);
        book.Move(new DateTime(2026, 11, 30, 16, 59, 59, DateTimeKind.Utc), "receipt", 1, 100); // 23:59:59 on 30/11
        book.Move(new DateTime(2026, 11, 30, 17, 0, 0, DateTimeKind.Utc), "receipt", 2, 100); // 00:00 on 01/12

        var figures = Report(ReportPeriod.Month, new(2026, 12, 1), "all", book.Variant());

        Assert.Equal((1L, 2L, 3L), (figures.Current.OpeningQuantity, figures.Current.ReceivedQuantity, figures.Current.ClosingQuantity));
        Assert.Equal(1L, figures.Previous.ReceivedQuantity);
    }

    [Fact]
    public void ACorrectionMadeAfterThePeriodLeavesItsFiguresAloneAndShowsWhereItWasMade()
    {
        var book = new Book("A", Pots, null, 300_000);
        var receipt = book.Move(At(10, 5), "receipt", 10, 100_000);
        book.Move(At(10, 20), "sale", -4);
        var before = Report(ReportPeriod.Month, new(2026, 10, 1), "all", book.Variant()).Current;

        book.Correct(At(12, 10), receipt, 130_000);

        var october = Report(ReportPeriod.Month, new(2026, 10, 1), "all", book.Variant());
        Assert.Equal(before, october.Current);
        Assert.Equal(600_000, october.Current.ClosingValueVnd);
        Assert.Equal(100_000, Assert.Single(october.Items("product", "name", false)).LastPurchaseVnd);

        var december = Report(ReportPeriod.Month, new(2026, 12, 1), "all", book.Variant());
        Assert.Equal((600_000L, 180_000L, 780_000L), (december.Current.OpeningValueVnd, december.Current.RevaluationVnd, december.Current.ClosingValueVnd));
        AssertAddsUp(december.Current);
        Assert.Equal((130_000L, 130_000L), (Assert.Single(december.Items("product", "name", false)).AvgCostVnd, december.Items("product", "name", false)[0].LastPurchaseVnd));
        Assert.Empty(december.Mismatches);
    }

    [Fact]
    public void GroupsSumTheirGoodsOnceAndTheirTotalsEqualTheWhole()
    {
        var first = new Book("A", Pots, Gifts, 400_000);
        first.Move(At(12, 2), "receipt", 3, 100_000);
        first.Move(At(12, 3), "receipt", 4, 77_777); // rounding of the average moves the value
        var second = new Book("B", Pots, null, null);
        second.Move(At(12, 2), "receipt", 5, 200_000);
        var third = new Book("C", Cups, Gifts, 90_000);
        third.Move(At(12, 2), "receipt", 2, 50_000);
        third.Move(At(12, 9), "sale", -2);
        var report = Report(ReportPeriod.Month, new(2026, 12, 1), "all", first.Variant(), second.Variant(), third.Variant());

        foreach (var view in StockReportOptions.Views)
        {
            var items = report.Items(view, "value", true);
            Assert.All(items, x => AssertAddsUp(x.Figures));
            Assert.Equal(3, items.Sum(x => x.VariantCount));
            Assert.Equal(report.Current.ClosingValueVnd, items.Sum(x => x.Figures.ClosingValueVnd));
            Assert.Equal(report.Current.ClosingQuantity, items.Sum(x => x.Figures.ClosingQuantity));
            Assert.Equal(report.Current.RevaluationVnd, items.Sum(x => x.Figures.RevaluationVnd));
        }
        Assert.Equal([StockReportOptions.Uncategorized, "Quà tặng"], report.Items("category", "value", true).Select(x => x.Name));
        var pots = report.Items("type", "closing", true)[0];
        // (7 x 87301 + 5 x 200000) / 12
        Assert.Equal((2, 134_259L), (pots.VariantCount, pots.AvgCostVnd));
        // Only the goods with a price count for the margin.
        Assert.Equal(400_000 - 87_301, pots.MarginVnd);
    }

    [Fact]
    public void GoodsWithoutACostAreCountedNotValued()
    {
        var book = new Book("A", Pots, null, 500_000);
        book.Move(At(12, 2), "adjustment", 3);
        var report = Report(ReportPeriod.Month, new(2026, 12, 1), "missing_cost", book.Variant());
        Assert.Equal((3L, 0L, 1L), (report.Current.ClosingQuantity, report.Current.ClosingValueVnd, report.Current.MissingCostCount));
        var line = Assert.Single(report.Items("product", "margin", true));
        Assert.Null(line.AvgCostVnd);
        Assert.Null(line.MarginVnd);
        Assert.Null(line.MarginPercent);
    }

    [Fact]
    public void ALedgerThatDisagreesWithTheStockIsReportedAndStillAddsUp()
    {
        var book = new Book("A", Pots, null, null);
        book.Move(At(12, 2), "receipt", 3, 100_000);
        var healthy = book.Variant();
        var drifted = book.Variant(drift: 1);
        var broken = healthy with { Ledger = [healthy.Ledger[0] with { OnHandAfter = 9 }] };
        var wrongCost = healthy with { AvgCostVnd = 1 };

        Assert.Empty(Report(ReportPeriod.Month, new(2026, 12, 1), "all", healthy).Mismatches);
        Assert.Equal(("quantity", 4, 3L), Assert.Single(Report(ReportPeriod.Month, new(2026, 12, 1), "all", drifted).Mismatches) is var x ? (x.Kind, x.OnHand, x.LedgerQuantity) : default);
        Assert.Equal("cost", Assert.Single(Report(ReportPeriod.Month, new(2026, 12, 1), "all", wrongCost).Mismatches).Kind);
        // The sum is right, only the order of the rows is not.
        var report = Report(ReportPeriod.Month, new(2026, 12, 1), "all", broken);
        Assert.Equal(("order", 3, 3L), (Assert.Single(report.Mismatches).Kind, report.Mismatches[0].OnHand, report.Mismatches[0].LedgerQuantity));
        AssertAddsUp(report.Current);
    }

    [Fact]
    public void GoodsSoldOutBeforeThePeriodAreStillOutOfStockButGoodsNotMetYetAreNot()
    {
        var soldOut = new Book("OLD", Pots, null, 300_000);
        soldOut.Move(At(3, 2), "receipt", 2, 100_000);
        soldOut.Move(At(4, 2), "sale", -2);
        var left = new Book("LEFT", Pots, null, null);
        left.Move(At(3, 2), "receipt", 1, 100_000);
        var later = new Book("LATER", Pots, null, null);
        later.Move(At(12, 20), "receipt", 1, 100_000);
        later.Move(At(12, 21), "sale", -1);
        var never = new Book("NEVER", Pots, null, null);
        StockReportVariant[] goods = [soldOut.Variant(), left.Variant(), later.Variant(), never.Variant()];

        string[] Shown(string show, int month) => Report(ReportPeriod.Month, new(2026, month, 1), show, goods).Items("product", "name", false).Select(x => x.Sku!).ToArray();
        Assert.Equal(["OLD"], Shown("out_of_stock", 11));
        Assert.Equal(["LATER", "OLD"], Shown("out_of_stock", 12));
        Assert.Equal(["LEFT"], Shown("in_stock", 11));
        Assert.Equal(["LEFT", "OLD"], Shown("all", 11));
    }

    [Fact]
    public void GoodsThatGetTheirFirstCostMoveTheValueWithoutMovingStock()
    {
        var book = new Book("A", Pots, null, null);
        book.Move(At(11, 2), "adjustment", 2);
        book.Move(At(12, 2), "receipt", 1, 100_000);
        var figures = Report(ReportPeriod.Month, new(2026, 12, 1), "all", book.Variant()).Current;
        Assert.Equal((0L, 100_000L, 200_000L, 300_000L), (figures.OpeningValueVnd, figures.ReceivedVnd, figures.RevaluationVnd, figures.ClosingValueVnd));
        AssertAddsUp(figures);
    }

    [Fact]
    public void AMillionPiecesOfTheDearestGoodsStillAddUp()
    {
        var book = new Book("A", Pots, null, 1);
        book.Move(At(12, 2), "receipt", 1_000_000, CnyCosts.MaxUnitCostVnd);
        Assert.Equal(1_000_000 * CnyCosts.MaxUnitCostVnd, Report(ReportPeriod.Year, new(2026, 1, 1), "all", book.Variant()).Current.ClosingValueVnd);
        Assert.Equal(CnyCosts.MaxUnitCostVnd, new CnyPrice(CnyCosts.MaxUnitCost, CnyCosts.MaxRate).UnitCostVnd);
    }

    [Fact]
    public void ChartStepsFollowTheMovementsAndStopAtToday()
    {
        var book = new Book("A", Pots, null, null);
        book.Move(At(3, 2), "receipt", 5, 100_000);
        book.Move(At(6, 2), "sale", -2);
        var steps = Report(ReportPeriod.Year, new(2027, 1, 1), "all", book.Variant()).Steps;
        Assert.All(steps, x => Assert.Null(x.ClosingValueVnd));

        steps = Report(ReportPeriod.Year, new(2026, 1, 1), "all", book.Variant()).Steps;
        Assert.Equal([0L, 0, 5, 5, 5, 3, 3, 3, 3, 3, 3, 3], steps.Select(x => x.ClosingQuantity!.Value));
        Assert.Equal((5L, 2L, 300_000L), (steps[2].ReceivedQuantity, steps[5].SoldQuantity, steps[11].ClosingValueVnd));
        Assert.Equal((5L, 2L), (steps.Sum(x => x.ReceivedQuantity), steps.Sum(x => x.SoldQuantity)));
    }

    [Theory]
    [InlineData(1)]
    [InlineData(2)]
    [InlineData(3)]
    public void AnyMixOfMovementsAndCorrectionsAddsUpInEveryPeriodAndEndsAtTheStockNow(int seed)
    {
#pragma warning disable CA5394 // repeatable test data
        var random = new Random(seed);
        var books = Enumerable.Range(0, 8).Select(i => new Book("S" + i, i % 2 == 0 ? Pots : Cups, i % 3 == 0 ? null : Gifts, i == 5 ? null : 300_000)).ToArray();
        foreach (var book in books)
        {
            var receipts = new List<Guid>();
            var left = 0;
            var at = new DateTime(2025, 11, 1, 0, 0, 0, DateTimeKind.Utc);
            for (var i = 0; i < 80 && at < Now.AddDays(-3); i++)
            {
                at = at.AddHours(random.Next(1, 200));
                var kind = random.Next(8);
                if (left == 0 || kind < 2)
                {
                    var quantity = random.Next(1, 9);
                    receipts.Add(book.Move(at, "receipt", quantity, cny: new(random.Next(1, 99_999) / 100m, random.Next(340_000, 400_000) / 100m)));
                    left += quantity;
                }
                else if (kind == 2) book.Correct(at, receipts[random.Next(receipts.Count)], random.NextInt64(1, 900_000));
                else if (kind == 3) { book.Move(at, "return_restock", 1, random.NextInt64(1, 900_000)); left++; }
                else if (kind == 4) { book.Move(at, "stocktake", 2); left += 2; }
                else { book.Move(at, kind == 5 ? "damage" : kind == 6 ? "adjustment" : "sale", -1); left--; }
            }
        }
#pragma warning restore CA5394
        var variants = books.Select(x => x.Variant()).ToArray();
        foreach (var kind in ReportPeriod.Kinds.Where(x => x != ReportPeriod.Custom))
        {
            var period = ReportPeriod.Containing(kind, new(2025, 12, 1));
            StockFigures? before = null;
            while (period.From <= new DateOnly(2026, 12, 25))
            {
                var report = Report(kind, period.From, "all", variants);
                AssertAddsUp(report.Current);
                Assert.All(report.Items("product", "name", false), x => AssertAddsUp(x.Figures));
                if (before is not null)
                {
                    Assert.Equal(before, report.Previous);
                    Assert.Equal((before.ClosingQuantity, before.ClosingValueVnd), (report.Current.OpeningQuantity, report.Current.OpeningValueVnd));
                }
                before = report.Current;
                period = ReportPeriod.Containing(kind, kind == ReportPeriod.Day ? period.From.AddDays(17) : period.To);
                if (kind == ReportPeriod.Day) before = null;
            }
        }
        var today = Report(ReportPeriod.Month, new(2026, 12, 25), "all", variants);
        Assert.Empty(today.Mismatches);
        Assert.Equal(variants.Sum(x => (long)x.OnHand), today.Current.ClosingQuantity);
        Assert.Equal(variants.Sum(x => x.OnHand * (x.AvgCostVnd ?? 0)), today.Current.ClosingValueVnd);
    }
}
