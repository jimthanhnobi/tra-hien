namespace TeaPremium.Domain.Orders;

public sealed record CodSettlementTotals(
    long GrossCodVnd,
    long FeeVnd,
    long NetReceivedVnd);

// BR-PAY-05 & ASSUMPTION-P209-01/03 = A (Owner-approved 2026-11-27):
// Pure domain rules for COD settlement batch totals, carrier matching, and settlement timestamp bounds.
public static class CodSettlementCalculator
{
    public const int MaxCarrierNameLength = Shipment.MaxCarrierNameLength;
    public const int MaxReferenceLength = 128;
    public const int MaxPaymentIds = 100;

    public static bool CarrierNamesMatch(string? settlementCarrierName, string? shipmentCarrierName)
    {
        if (string.IsNullOrWhiteSpace(settlementCarrierName) || string.IsNullOrWhiteSpace(shipmentCarrierName))
            return false;

        return string.Equals(
            settlementCarrierName.Trim(),
            shipmentCarrierName.Trim(),
            StringComparison.OrdinalIgnoreCase);
    }

    public static CodSettlementTotals ComputeTotals(IReadOnlyCollection<long> paymentAmountsVnd, long feeVnd)
    {
        ArgumentNullException.ThrowIfNull(paymentAmountsVnd);

        if (paymentAmountsVnd.Count == 0)
            throw new DomainException("validation_failed", "Phiên đối soát COD phải có ít nhất một khoản thanh toán.");

        if (feeVnd < 0)
            throw new DomainException("validation_failed", "Phí đối soát COD không được âm.");

        long grossCodVnd = 0;
        foreach (var amount in paymentAmountsVnd)
        {
            if (amount <= 0)
                throw new DomainException("validation_failed", "Số tiền của từng khoản COD phải lớn hơn 0.");

            if (amount > long.MaxValue - grossCodVnd)
                throw new DomainException("validation_failed", "Tổng tiền COD thu hộ vượt quá giới hạn cho phép.");

            grossCodVnd = checked(grossCodVnd + amount);
        }

        // ASSUMPTION-P209-01 = A: reject feeVnd > grossCodVnd with 422 fee_exceeds_gross_cod.
        if (feeVnd > grossCodVnd)
            throw new DomainException("fee_exceeds_gross_cod", "Phí đối soát COD không được vượt quá tổng tiền COD thu hộ.");

        var netReceivedVnd = checked(grossCodVnd - feeVnd);
        return new CodSettlementTotals(grossCodVnd, feeVnd, netReceivedVnd);
    }

    public static bool IsSettledAtBeforeDelivery(
        DateTimeOffset settledAt,
        DateTimeOffset orderDeliveredAt,
        DateTimeOffset? shipmentDeliveredAt) =>
        settledAt < orderDeliveredAt
        || (shipmentDeliveredAt is { } shipDelivered && settledAt < shipDelivered);

    public static void ValidateSettledAt(
        DateTimeOffset settledAt,
        DateTimeOffset nowUtc,
        DateTimeOffset orderDeliveredAt,
        DateTimeOffset? shipmentDeliveredAt)
    {
        if (settledAt == default || nowUtc == default)
            throw new DomainException("validation_failed", "Thời điểm đối soát COD không hợp lệ.");

        if (settledAt > nowUtc)
            throw new DomainException("settled_at_in_future", "Thời điểm đối soát COD không được ở tương lai.");

        if (IsSettledAtBeforeDelivery(settledAt, orderDeliveredAt, shipmentDeliveredAt))
            throw new DomainException("settled_at_before_delivery", "Thời điểm đối soát COD không được sớm hơn thời điểm giao hàng.");
    }
}
