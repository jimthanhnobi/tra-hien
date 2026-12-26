using System.Globalization;
using TeaPremium.Application.Time;

namespace TeaPremium.UnitTests;

public sealed class ReportPeriodTests
{
    private static DateOnly D(string value) => DateOnly.ParseExact(value, "yyyy-MM-dd", CultureInfo.InvariantCulture);
    private static readonly DateTimeOffset Now = new(2026, 12, 25, 5, 0, 0, TimeSpan.Zero);

    [Theory]
    [InlineData("day", "2028-02-29", "2028-02-29", "2028-03-01", "2028-02-28")]
    [InlineData("day", "2027-01-01", "2027-01-01", "2027-01-02", "2026-12-31")]
    [InlineData("week", "2027-01-01", "2026-12-28", "2027-01-04", "2026-12-21")] // Friday; the week spans two years
    [InlineData("week", "2026-12-27", "2026-12-21", "2026-12-28", "2026-12-14")] // Sunday ends the week
    [InlineData("week", "2026-12-28", "2026-12-28", "2027-01-04", "2026-12-21")] // Monday starts it
    [InlineData("month", "2028-02-15", "2028-02-01", "2028-03-01", "2028-01-01")]
    [InlineData("month", "2027-01-31", "2027-01-01", "2027-02-01", "2026-12-01")]
    [InlineData("quarter", "2027-02-10", "2027-01-01", "2027-04-01", "2026-10-01")]
    [InlineData("quarter", "2026-12-31", "2026-10-01", "2027-01-01", "2026-07-01")]
    [InlineData("year", "2028-07-01", "2028-01-01", "2029-01-01", "2027-01-01")]
    public void CalendarPeriodsFindTheirBoundsAndTheOneBefore(string kind, string date, string from, string to, string previousFrom)
    {
        Assert.True(ReportPeriod.TryParse(kind, date, null, null, Now, out var period, out _));
        Assert.Equal((D(from), D(to)), (period.From, period.To));
        Assert.Equal((D(previousFrom), D(from)), (period.Previous().From, period.Previous().To));
    }

    [Fact]
    public void BoundsAreMidnightInVietnamAndTodayIsTheVietnamDate()
    {
        // 17:30 UTC on the 31st is already January in Vietnam.
        Assert.True(ReportPeriod.TryParse(null, null, null, null, new(2026, 12, 31, 17, 30, 0, TimeSpan.Zero), out var period, out _));
        Assert.Equal((ReportPeriod.Month, D("2027-01-01")), (period.Kind, period.From));
        Assert.Equal(new DateTime(2026, 12, 31, 17, 0, 0, DateTimeKind.Utc), period.FromUtc);
        Assert.Equal(new DateTime(2027, 1, 31, 17, 0, 0, DateTimeKind.Utc), period.ToUtc);
    }

    [Fact]
    public void CustomPeriodIncludesItsLastDayAndComparesWithAsManyDaysBefore()
    {
        Assert.True(ReportPeriod.TryParse("custom", null, "2028-02-27", "2028-03-01", Now, out var period, out _));
        Assert.Equal((D("2028-02-27"), D("2028-03-02")), (period.From, period.To));
        Assert.Equal((D("2028-02-23"), D("2028-02-27")), (period.Previous().From, period.Previous().To));
    }

    [Theory]
    [InlineData("decade", null, null, null)]
    [InlineData("month", "2027-02-29", null, null)]
    [InlineData("month", "15/02/2027", null, null)]
    [InlineData("month", "1999-12-31", null, null)]
    [InlineData("month", "2027-01-01", "2027-01-01", null)]
    [InlineData("custom", null, "2027-01-02", "2027-01-01")]
    [InlineData("custom", null, "2027-01-02", null)]
    [InlineData("custom", "2027-01-01", "2027-01-01", "2027-01-02")]
    [InlineData("custom", null, "2020-01-01", "2025-01-01")]
    public void NonsenseIsRefused(string kind, string? date, string? from, string? to)
    {
        Assert.False(ReportPeriod.TryParse(kind, date, from, to, Now, out _, out var error));
        Assert.Equal("validation_failed", error!.Code);
    }

    [Theory]
    [InlineData("day", "2026-12-25", 7, "2026-12-19")]
    [InlineData("week", "2026-12-25", 7, "2026-12-21")]
    [InlineData("month", "2028-02-01", 29, "2028-02-01")]
    [InlineData("quarter", "2026-11-01", 14, "2026-10-01")]
    [InlineData("year", "2026-06-01", 12, "2026-01-01")]
    public void ChartStepsCoverThePeriodWithoutGaps(string kind, string date, int count, string first)
    {
        var period = ReportPeriod.Containing(kind, D(date));
        var steps = period.Steps();
        Assert.Equal((count, D(first), period.To), (steps.Count, steps[0].From, steps[^1].To));
        Assert.All(steps.Zip(steps.Skip(1)), x => Assert.Equal(x.First.To, x.Second.From));
        if (kind == "quarter") Assert.All(steps.Skip(1), x => Assert.Equal(DayOfWeek.Monday, x.From.DayOfWeek));
    }
}
