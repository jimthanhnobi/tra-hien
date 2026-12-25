namespace TeaPremium.Domain.Inventory;

/// <summary>A purchase price typed in yuan and the rate it was converted at (BR-INV-15).</summary>
public readonly record struct CnyPrice(decimal UnitCostCny, decimal ExchangeRate)
{
    public long UnitCostVnd => CnyCosts.ToVnd(UnitCostCny, ExchangeRate);
}

/// <summary>
/// BR-INV-15 (Owner-approved 2026-12-25): cost in đồng = price in yuan × đồng per yuan, rounded once, half away from
/// zero, to a whole đồng. PostgreSQL <c>round(numeric)</c> rounds the same way, so the database can check every row.
/// </summary>
public static class CnyCosts
{
    public const string Vnd = "VND";
    public const string Cny = "CNY";
    // Outside this range the rate is a typing mistake, such as 365 or 36500 for 3650.
    public const decimal MinRate = 1_000m;
    public const decimal MaxRate = 10_000m;
    public const decimal MaxUnitCost = 9_999_999.99m;
    /// <summary>The dearest yuan price at the highest rate; đồng prices stop at the same figure, so every report can add them up.</summary>
    public const long MaxUnitCostVnd = 99_999_999_900;

    public static bool IsCurrency(string? value) => value is Vnd or Cny;

    public static bool ValidRate(decimal rate) => rate is >= MinRate and <= MaxRate && HasTwoDecimals(rate);

    public static bool ValidUnitCost(decimal cost) => cost is >= 0 and <= MaxUnitCost && HasTwoDecimals(cost);

    public static long ToVnd(decimal unitCostCny, decimal exchangeRate) =>
        decimal.ToInt64(decimal.Round(unitCostCny * exchangeRate, 0, MidpointRounding.AwayFromZero));

    private static bool HasTwoDecimals(decimal value) => decimal.Round(value, 2) == value;
}
