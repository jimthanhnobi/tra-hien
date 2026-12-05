using TeaPremium.Application.Catalog;

namespace TeaPremium.UnitTests;

public sealed class SoldUniqueLifecycleRulesTests
{
    [Theory]
    [InlineData(null, 180)]
    [InlineData("", 180)]
    [InlineData("   ", 180)]
    [InlineData("180", 180)]
    [InlineData("90", 90)]
    [InlineData("1", 1)]
    [InlineData("36500", 36500)]
    [InlineData("0", 180)]
    [InlineData("-5", 180)]
    [InlineData("36501", 180)]
    [InlineData("\"180\"", 180)]
    [InlineData("{invalid}", 180)]
    public void ParseKeepDaysReturnsValidRangeOrDefault180(string? raw, int expected)
    {
        Assert.Equal(expected, SoldUniqueLifecycleRules.ParseKeepDays(raw));
    }

    [Fact]
    public void IsEligibleForArchiveRespectsStatusKeepFlagAndExactBoundary()
    {
        var soldAt = new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc);
        var beforeCutoff = soldAt.AddDays(180).AddSeconds(-1);
        var exactCutoff = soldAt.AddDays(180);
        var afterCutoff = soldAt.AddDays(181);

        Assert.False(SoldUniqueLifecycleRules.IsEligibleForArchive("active", soldAt, false, beforeCutoff, 180));
        Assert.True(SoldUniqueLifecycleRules.IsEligibleForArchive("active", soldAt, false, exactCutoff, 180));
        Assert.True(SoldUniqueLifecycleRules.IsEligibleForArchive("active", soldAt, false, afterCutoff, 180));

        // seo_keep_after_sold = true is always preserved
        Assert.False(SoldUniqueLifecycleRules.IsEligibleForArchive("active", soldAt, true, afterCutoff, 180));
        // Non-active or null sold_out_at is never eligible
        Assert.False(SoldUniqueLifecycleRules.IsEligibleForArchive("draft", soldAt, false, afterCutoff, 180));
        Assert.False(SoldUniqueLifecycleRules.IsEligibleForArchive("archived", soldAt, false, afterCutoff, 180));
        Assert.False(SoldUniqueLifecycleRules.IsEligibleForArchive("active", null, false, afterCutoff, 180));
    }
}
