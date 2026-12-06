using TeaPremium.Application.Finance;
using TeaPremium.Domain.Finance;

namespace TeaPremium.UnitTests.Finance;

public sealed class ExpenseRulesAndPeriodTests
{
    [Fact]
    public void CategoriesAndChannelsMatchOwnerApprovedOptionA()
    {
        Assert.Equal(
            ["marketing", "fixed", "packaging", "shipping_other", "payment_fee", "damage_other", "other"],
            ExpenseRules.Categories);

        // GAP-P4-05: exact 9-value enum.
        Assert.Equal(
            ["web", "zalo_personal", "zalo_oa", "facebook", "google_ads", "sms", "email", "offline", "other"],
            ExpenseRules.Channels);

        Assert.All(ExpenseRules.Categories, c => Assert.True(ExpenseRules.IsValidCategory(c)));
        Assert.All(ExpenseRules.Channels, c => Assert.True(ExpenseRules.IsValidChannel(c)));
        Assert.False(ExpenseRules.IsValidCategory("unknown"));
        Assert.False(ExpenseRules.IsValidChannel("tiktok"));
        Assert.False(ExpenseRules.IsValidChannel("phone"));
        Assert.False(ExpenseRules.IsValidChannel(null));
    }

    [Fact]
    public void MutationWindowAllowsExact30DaysAndRejects30DaysPlusOneSecond()
    {
        var created = new DateTimeOffset(2026, 11, 1, 10, 0, 0, TimeSpan.Zero);

        Assert.True(ExpenseRules.IsWithinMutationWindow(created, created));
        Assert.True(ExpenseRules.IsWithinMutationWindow(created, created.AddDays(30)));
        Assert.False(ExpenseRules.IsWithinMutationWindow(created, created.AddDays(30).AddSeconds(1)));
        Assert.False(ExpenseRules.IsWithinMutationWindow(created, created.AddDays(30).AddTicks(1)));
    }

    [Fact]
    public void FinancePeriodRangeDefaultsToCurrentVietnamMonthAcrossUtcBoundary()
    {
        // 2026-10-31 17:00:00Z == 2026-11-01 00:00:00+07:00 -> Vietnam November 2026!
        var boundaryUtc = new DateTimeOffset(2026, 10, 31, 17, 0, 0, TimeSpan.Zero);
        Assert.True(FinancePeriodRange.TryParse(null, null, boundaryUtc, out var nov, out var err));
        Assert.Null(err);
        Assert.Equal(new DateOnly(2026, 11, 1), nov.FromDate);
        Assert.Equal(new DateOnly(2026, 12, 1), nov.ToDate);
        Assert.Equal(new DateTime(2026, 10, 31, 17, 0, 0, DateTimeKind.Utc), nov.FromUtc);
        Assert.Equal(new DateTime(2026, 11, 30, 17, 0, 0, DateTimeKind.Utc), nov.ToUtc);

        // 2026-10-31 16:59:59Z == 2026-10-31 23:59:59+07:00 -> Vietnam October 2026!
        var octUtc = new DateTimeOffset(2026, 10, 31, 16, 59, 59, TimeSpan.Zero);
        Assert.True(FinancePeriodRange.TryParse(null, null, octUtc, out var oct, out err));
        Assert.Null(err);
        Assert.Equal(new DateOnly(2026, 10, 1), oct.FromDate);
        Assert.Equal(new DateOnly(2026, 11, 1), oct.ToDate);
    }

    [Theory]
    [InlineData("2026-11-01", null)]
    [InlineData(null, "2026-12-01")]
    [InlineData("2026-11-01", "2026-11-01")]
    [InlineData("2026-12-01", "2026-11-01")]
    [InlineData("2026-11-01", "2031-11-02")] // > 5 years
    [InlineData("2026/11/01", "2026-12-01")]
    [InlineData("2026-02-30", "2026-03-01")]
    [InlineData("0001-01-01", "0001-02-01")]
    [InlineData("9996-01-01", "9997-01-01")]
    [InlineData("", "2026-12-01")]
    public void FinancePeriodRangeRejectsInvalidBounds(string? from, string? to)
    {
        var now = new DateTimeOffset(2026, 11, 15, 3, 0, 0, TimeSpan.Zero);
        Assert.False(FinancePeriodRange.TryParse(from, to, now, out _, out var error));
        Assert.NotNull(error);
        Assert.Equal("validation_failed", error!.Code);
    }

    [Fact]
    public void FinancePeriodRangeAllowsExactFiveYearSpan()
    {
        var now = new DateTimeOffset(2026, 11, 15, 3, 0, 0, TimeSpan.Zero);
        Assert.True(FinancePeriodRange.TryParse("2026-11-01", "2031-11-01", now, out var range, out var error));
        Assert.Null(error);
        Assert.Equal(new DateOnly(2026, 11, 1), range.FromDate);
        Assert.Equal(new DateOnly(2031, 11, 1), range.ToDate);
    }

    [Theory]
    [InlineData("2026-11", true, 2026, 11)]
    [InlineData("2026-01", true, 2026, 1)]
    [InlineData("2026-12", true, 2026, 12)]
    [InlineData("2026-1", false, 0, 0)]
    [InlineData("2026-13", false, 0, 0)]
    [InlineData("2026-00", false, 0, 0)]
    [InlineData("1999-12", false, 0, 0)]
    [InlineData("2026-11-01", false, 0, 0)]
    [InlineData(null, false, 0, 0)]
    public void TryParseMonthValidatesStrictYearMonth(string? raw, bool expectedOk, int year, int month)
    {
        var ok = ExpenseRules.TryParseMonth(raw, out var firstDay, out var canonical);
        Assert.Equal(expectedOk, ok);
        if (expectedOk)
        {
            Assert.Equal(new DateOnly(year, month, 1), firstDay);
            Assert.Equal(raw, canonical);
        }
    }
}
