using TeaPremium.Domain;
using TeaPremium.Domain.Orders;

namespace TeaPremium.UnitTests;

public sealed class CodSettlementCalculatorTests
{
    private static readonly DateTimeOffset DeliveredAt = new(2026, 11, 27, 5, 0, 0, TimeSpan.Zero);
    private static readonly DateTimeOffset NowUtc = new(2026, 11, 27, 9, 0, 0, TimeSpan.Zero);

    [Fact]
    public void BrPay05ComputeTotalsCalculatesGrossAndNetAcrossZeroNormalAndExactFeeBoundaries()
    {
        // AC-P2-07 style: 3 COD payments with 15,000 fee.
        var normal = CodSettlementCalculator.ComputeTotals([500_000L, 700_000L, 800_000L], 15_000L);
        Assert.Equal(2_000_000L, normal.GrossCodVnd);
        Assert.Equal(15_000L, normal.FeeVnd);
        Assert.Equal(1_985_000L, normal.NetReceivedVnd);

        // Zero fee boundary: fee == 0 -> net == gross.
        var zeroFee = CodSettlementCalculator.ComputeTotals([350_000L], 0L);
        Assert.Equal(350_000L, zeroFee.GrossCodVnd);
        Assert.Equal(0L, zeroFee.FeeVnd);
        Assert.Equal(350_000L, zeroFee.NetReceivedVnd);

        // Exact gross fee boundary: fee == gross -> net == 0.
        var exactFee = CodSettlementCalculator.ComputeTotals([120_000L, 80_000L], 200_000L);
        Assert.Equal(200_000L, exactFee.GrossCodVnd);
        Assert.Equal(200_000L, exactFee.FeeVnd);
        Assert.Equal(0L, exactFee.NetReceivedVnd);
    }

    [Fact]
    public void BrPay05ComputeTotalsRejectsFeeExceedingGrossNegativeFeeNonPositiveAmountsEmptyListAndOverflow()
    {
        // ASSUMPTION-P209-01 = A: fee > gross -> 422 fee_exceeds_gross_cod.
        var overFee = Assert.Throws<DomainException>(() =>
            CodSettlementCalculator.ComputeTotals([200_000L, 300_000L], 500_001L));
        Assert.Equal("fee_exceeds_gross_cod", overFee.Code);

        // Negative fee -> validation_failed.
        Assert.Equal("validation_failed", Assert.Throws<DomainException>(() =>
            CodSettlementCalculator.ComputeTotals([200_000L], -1L)).Code);

        // Empty list -> validation_failed.
        Assert.Equal("validation_failed", Assert.Throws<DomainException>(() =>
            CodSettlementCalculator.ComputeTotals([], 0L)).Code);

        // Zero or negative payment amount -> validation_failed.
        Assert.Equal("validation_failed", Assert.Throws<DomainException>(() =>
            CodSettlementCalculator.ComputeTotals([500_000L, 0L], 0L)).Code);
        Assert.Equal("validation_failed", Assert.Throws<DomainException>(() =>
            CodSettlementCalculator.ComputeTotals([500_000L, -10_000L], 0L)).Code);

        // Checked long overflow protection -> clean DomainException instead of OverflowException.
        Assert.Equal("validation_failed", Assert.Throws<DomainException>(() =>
            CodSettlementCalculator.ComputeTotals([long.MaxValue, 1L], 0L)).Code);
    }

    [Theory]
    [InlineData("GHN", "GHN", true)]
    [InlineData("  ghn  ", "GHN", true)]
    [InlineData("Giao Hàng Nhanh", "  giao hàng nhanh ", true)]
    [InlineData("Đơn Vị A", "đơn vị a", true)]
    [InlineData("GHN", "GHTK", false)]
    [InlineData("GHN", "GHN Express", false)]
    [InlineData("GHN", "", false)]
    [InlineData("GHN", "   ", false)]
    [InlineData("GHN", null, false)]
    [InlineData("", "GHN", false)]
    [InlineData(null, "GHN", false)]
    public void BrPay05CarrierNamesMatchTrimsAndComparesCaseInsensitively(
        string? settlementCarrier,
        string? shipmentCarrier,
        bool expected)
    {
        Assert.Equal(expected, CodSettlementCalculator.CarrierNamesMatch(settlementCarrier, shipmentCarrier));
    }

    [Fact]
    public void BrPay05ValidateSettledAtAcceptsBoundsAndRejectsFutureOrBeforeOrderOrShipmentDelivery()
    {
        // Exact boundary == deliveredAt and == nowUtc are valid.
        CodSettlementCalculator.ValidateSettledAt(DeliveredAt, NowUtc, DeliveredAt, DeliveredAt);
        CodSettlementCalculator.ValidateSettledAt(NowUtc, NowUtc, DeliveredAt, DeliveredAt);
        CodSettlementCalculator.ValidateSettledAt(DeliveredAt.AddHours(2), NowUtc, DeliveredAt, null);

        // Future settledAt -> settled_at_in_future.
        var futureEx = Assert.Throws<DomainException>(() =>
            CodSettlementCalculator.ValidateSettledAt(NowUtc.AddSeconds(1), NowUtc, DeliveredAt, DeliveredAt));
        Assert.Equal("settled_at_in_future", futureEx.Code);

        // Earlier than order.delivered_at -> settled_at_before_delivery.
        var beforeOrderEx = Assert.Throws<DomainException>(() =>
            CodSettlementCalculator.ValidateSettledAt(DeliveredAt.AddSeconds(-1), NowUtc, DeliveredAt, DeliveredAt.AddMinutes(-10)));
        Assert.Equal("settled_at_before_delivery", beforeOrderEx.Code);

        // Earlier than shipment.delivered_at (even when >= order.delivered_at) -> settled_at_before_delivery.
        var beforeShipmentEx = Assert.Throws<DomainException>(() =>
            CodSettlementCalculator.ValidateSettledAt(DeliveredAt.AddMinutes(5), NowUtc, DeliveredAt, DeliveredAt.AddMinutes(10)));
        Assert.Equal("settled_at_before_delivery", beforeShipmentEx.Code);

        // Default timestamps rejected as validation_failed.
        Assert.Equal("validation_failed", Assert.Throws<DomainException>(() =>
            CodSettlementCalculator.ValidateSettledAt(default, NowUtc, DeliveredAt, DeliveredAt)).Code);
    }
}
