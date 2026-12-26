using System.Globalization;
using TeaPremium.Domain.Inventory;

namespace TeaPremium.UnitTests;

// BR-INV-15
public sealed class CnyCostsTests
{
    [Theory]
    [InlineData("120", "3650", 438_000L)]
    [InlineData("0", "3650.5", 0L)]
    [InlineData("0.01", "1050", 11L)] // 10.5 goes up, not to the even number
    [InlineData("0.01", "1049", 10L)]
    [InlineData("0.03", "1150", 35L)] // 34.5
    [InlineData("128.55", "3650.5", 469_272L)] // 469271.775
    [InlineData("1.15", "3650", 4_198L)] // 4197.5; binary floating point gives 4197.4999...
    [InlineData("9999999.99", "10000", 99_999_999_900L)]
    public void CostIsYuanTimesRateRoundedHalfUpToOneDong(string cny, string rate, long expected)
    {
        var price = new CnyPrice(decimal.Parse(cny, CultureInfo.InvariantCulture), decimal.Parse(rate, CultureInfo.InvariantCulture));
        Assert.Equal(expected, price.UnitCostVnd);
    }

    [Theory]
    [InlineData("3650", true)]
    [InlineData("3650.55", true)]
    [InlineData("3650.555", false)]
    [InlineData("0", false)]
    [InlineData("-3650", false)]
    [InlineData("999.99", false)]
    [InlineData("1000", true)]
    [InlineData("10000", true)]
    [InlineData("10000.01", false)]
    public void RateHasAFloorACeilingAndTwoDecimals(string rate, bool valid) =>
        Assert.Equal(valid, CnyCosts.ValidRate(decimal.Parse(rate, CultureInfo.InvariantCulture)));

    [Theory]
    [InlineData("0", true)]
    [InlineData("0.01", true)]
    [InlineData("0.001", false)]
    [InlineData("-0.01", false)]
    [InlineData("10000000", false)]
    public void YuanPriceIsNotNegativeAndHasTwoDecimals(string cost, bool valid) =>
        Assert.Equal(valid, CnyCosts.ValidUnitCost(decimal.Parse(cost, CultureInfo.InvariantCulture)));

    [Fact]
    public void AMovementCannotCarryAYuanPriceThatDisagreesWithItsCostOrItsKind()
    {
        var price = new CnyPrice(100m, 3650m);
        string? Post(string type, int quantity, long cost) =>
            StockRules.Calculate(new(5, 0, 100), false, new(type, quantity, cost, null, null, "Reason", "system", null, price), out _);
        Assert.Null(Post("receipt", 1, 365_000));
        Assert.Null(Post("opening", 1, 365_000));
        Assert.Equal("invalid_stock_movement", Post("receipt", 1, 365_001));
        Assert.Equal("invalid_stock_movement", Post("sale", -1, 365_000));
        Assert.Equal("invalid_stock_movement", Post("adjustment", 1, 365_000));
    }
}
