using TeaPremium.Domain;
using TeaPremium.Domain.Orders;

namespace TeaPremium.UnitTests;

public sealed class LostShipmentTests
{
    private const string Reason = "Hang van chuyen bao that lac";
    private static readonly Guid StaffId = Guid.Parse("00000000-0000-0000-0000-000000008102");
    private static readonly DateTimeOffset CreatedAt = new(2026, 12, 24, 1, 0, 0, TimeSpan.Zero);
    private static readonly DateTimeOffset FailedAt = CreatedAt.AddHours(5);
    private static readonly DateTimeOffset LostAt = CreatedAt.AddHours(10);
    private static readonly DateTimeOffset Now = CreatedAt.AddHours(20);

    public static TheoryData<string> EveryStatus => [.. ShipmentStatus.All];

    private static Shipment InStatus(string status, string purpose = ShipmentPurpose.Order)
    {
        var failed = status is ShipmentStatus.Failed or ShipmentStatus.Returned or ShipmentStatus.Lost;
        return Shipment.Rehydrate(
            Guid.CreateVersion7(),
            Guid.CreateVersion7(),
            purpose,
            purpose == ShipmentPurpose.Replacement ? Guid.CreateVersion7() : null,
            ShippingProviderCode.Manual,
            "GHN",
            "GHN-LOST",
            status,
            codAmountVnd: 0,
            shippingCostVnd: 30_000,
            returnCostVnd: null,
            note: null,
            StaffId,
            CreatedAt,
            pickedUpAt: status is ShipmentStatus.Created or ShipmentStatus.Cancelled ? null : CreatedAt.AddHours(1),
            deliveredAt: status == ShipmentStatus.Delivered ? CreatedAt.AddHours(5) : null,
            failedAt: failed ? FailedAt : null,
            returnedAt: status == ShipmentStatus.Returned ? CreatedAt.AddHours(9) : null,
            lostAt: status == ShipmentStatus.Lost ? LostAt : null,
            events: []);
    }

    private static ShipmentEventEntry Record(
        Shipment shipment, string target, DateTimeOffset? at = null, string? note = Reason, long? returnCostVnd = null) =>
        shipment.RecordEvent(target, ShipmentEventSource.Manual, at ?? Now, Now, CreatedAt, note, returnCostVnd, StaffId);

    [Theory]
    [MemberData(nameof(EveryStatus))]
    public void OnlyAFailedShipmentCanBecomeLost(string from)
    {
        var shipment = InStatus(from);
        if (from == ShipmentStatus.Failed)
        {
            Record(shipment, ShipmentStatus.Lost);
            Assert.Equal(ShipmentStatus.Lost, shipment.Status);
            Assert.Equal(Now, shipment.LostAt);
            return;
        }

        var lostAt = shipment.LostAt;
        var ex = Assert.Throws<DomainException>(() => Record(shipment, ShipmentStatus.Lost));
        Assert.Equal("invalid_status_transition", ex.Code);
        Assert.Equal(from, shipment.Status);
        Assert.Equal(lostAt, shipment.LostAt);
        Assert.Empty(shipment.PendingNewEvents);
    }

    [Theory]
    [MemberData(nameof(EveryStatus))]
    public void ALostShipmentCanOnlyBecomeReturned(string target)
    {
        var shipment = InStatus(ShipmentStatus.Lost);
        if (target == ShipmentStatus.Returned)
        {
            Record(shipment, target);
            Assert.Equal(ShipmentStatus.Returned, shipment.Status);
            return;
        }

        // Created and cancelled are never recordable as events, whatever the current status is.
        var expected = ShipmentStatus.IsEventRecordable(target) ? "invalid_status_transition" : "validation_failed";
        var ex = Assert.Throws<DomainException>(() => Record(shipment, target));
        Assert.Equal(expected, ex.Code);
        Assert.Equal(ShipmentStatus.Lost, shipment.Status);
        Assert.Empty(shipment.PendingNewEvents);
    }

    [Fact]
    public void ALostShipmentCannotBeCancelled()
    {
        var shipment = InStatus(ShipmentStatus.Lost);
        var ex = Assert.Throws<DomainException>(() => shipment.Cancel(StaffId, "Huy", Now, Now));
        Assert.Equal("invalid_status_transition", ex.Code);
        Assert.Equal(ShipmentStatus.Lost, shipment.Status);
    }

    [Theory]
    [InlineData(ShipmentPurpose.Order)]
    [InlineData(ShipmentPurpose.Replacement)]
    public void LossThenRecoveryKeepsEveryTimestampAndAppendsOneEventEach(string purpose)
    {
        var shipment = InStatus(ShipmentStatus.Failed, purpose);

        var lost = Record(shipment, ShipmentStatus.Lost, LostAt, $"  {Reason}  ");
        Assert.Equal((ShipmentStatus.Lost, Reason, LostAt, (Guid?)StaffId), (lost.Status, lost.Note, lost.OccurredAt, lost.CreatedBy));
        Assert.Equal(FailedAt, shipment.FailedAt);
        Assert.Equal(LostAt, shipment.LostAt);
        Assert.Null(shipment.ReturnedAt);
        Assert.Null(shipment.ReturnCostVnd);

        var returned = Record(shipment, ShipmentStatus.Returned, Now, note: null, returnCostVnd: 15_000);
        Assert.Null(returned.Note);
        Assert.Equal(FailedAt, shipment.FailedAt);
        Assert.Equal(LostAt, shipment.LostAt);
        Assert.Equal(Now, shipment.ReturnedAt);
        Assert.Equal(15_000L, shipment.ReturnCostVnd);
        Assert.Equal([ShipmentStatus.Lost, ShipmentStatus.Returned], shipment.DrainNewEvents().Select(x => x.Status));
    }

    [Fact]
    public void ReturningAFailedShipmentLeavesLostAtEmpty()
    {
        var shipment = InStatus(ShipmentStatus.Failed);
        Record(shipment, ShipmentStatus.Returned);
        Assert.Null(shipment.LostAt);
    }

    [Fact]
    public void LossTimeMustBeBetweenTheFailureAndNow()
    {
        var shipment = InStatus(ShipmentStatus.Failed);
        foreach (var invalid in new[] { FailedAt.AddTicks(-1), Now.AddTicks(1) })
        {
            var ex = Assert.Throws<DomainException>(() => Record(shipment, ShipmentStatus.Lost, invalid));
            Assert.Equal("invalid_event_time", ex.Code);
        }
        Assert.Equal(ShipmentStatus.Failed, shipment.Status);
        Assert.Null(shipment.LostAt);

        Record(shipment, ShipmentStatus.Lost, FailedAt);
        Assert.Equal(FailedAt, shipment.LostAt);
    }

    [Fact]
    public void RecoveryTimeMustBeBetweenTheLossAndNow()
    {
        var shipment = InStatus(ShipmentStatus.Lost);
        foreach (var invalid in new[] { LostAt.AddTicks(-1), Now.AddTicks(1) })
        {
            var ex = Assert.Throws<DomainException>(() => Record(shipment, ShipmentStatus.Returned, invalid));
            Assert.Equal("invalid_event_time", ex.Code);
        }
        Assert.Equal(ShipmentStatus.Lost, shipment.Status);
        Assert.Null(shipment.ReturnedAt);

        Record(shipment, ShipmentStatus.Returned, LostAt);
        Assert.Equal(LostAt, shipment.ReturnedAt);
    }

    [Theory]
    [InlineData(null, "loss_reason_required")]
    [InlineData("", "loss_reason_required")]
    [InlineData(" \r\n ", "loss_reason_required")]
    [InlineData("That lac\u0000", "validation_failed")]
    [InlineData("That\tlac", "validation_failed")]
    public void LossNeedsAReadableReason(string? note, string expectedCode)
    {
        var shipment = InStatus(ShipmentStatus.Failed);
        var ex = Assert.Throws<DomainException>(() => Record(shipment, ShipmentStatus.Lost, note: note));
        Assert.Equal(expectedCode, ex.Code);
        Assert.Equal(ShipmentStatus.Failed, shipment.Status);
        Assert.Null(shipment.LostAt);
    }

    [Fact]
    public void LossReasonIsLimitedToTheNoteLengthAndMayHaveLineBreaks()
    {
        var tooLong = Assert.Throws<DomainException>(() =>
            Record(InStatus(ShipmentStatus.Failed), ShipmentStatus.Lost, note: new string('x', Shipment.MaxNoteLength + 1)));
        Assert.Equal("validation_failed", tooLong.Code);

        var longest = "a\r\n" + new string('x', Shipment.MaxNoteLength - 3);
        Assert.Equal(longest, Record(InStatus(ShipmentStatus.Failed), ShipmentStatus.Lost, note: longest).Note);
    }

    [Fact]
    public void ReturnCostIsRefusedTogetherWithALoss()
    {
        var shipment = InStatus(ShipmentStatus.Failed);
        var ex = Assert.Throws<DomainException>(() => Record(shipment, ShipmentStatus.Lost, returnCostVnd: 0));
        Assert.Equal("validation_failed", ex.Code);
        Assert.Equal(ShipmentStatus.Failed, shipment.Status);
    }

    [Fact]
    public void CostsOfALostShipmentCanStillBeEntered()
    {
        var shipment = InStatus(ShipmentStatus.Lost);
        shipment.UpdateMetadata(false, null, true, 42_000, false, null);
        Assert.Equal(42_000L, shipment.ShippingCostVnd);
        Assert.Equal(ShipmentStatus.Lost, shipment.Status);
    }

    [Fact]
    public void LostIsRecordableButNeitherActiveNorTerminal()
    {
        Assert.Contains(ShipmentStatus.Lost, ShipmentStatus.All);
        Assert.Contains(ShipmentStatus.Lost, ShipmentStatus.EventRecordable);
        Assert.True(ShipmentStatus.IsValid(ShipmentStatus.Lost));
        Assert.True(ShipmentStatus.IsEventRecordable(ShipmentStatus.Lost));
        Assert.False(ShipmentStatus.IsActiveForOrder(ShipmentStatus.Lost));
        Assert.False(ShipmentStatus.IsTerminal(ShipmentStatus.Lost));
        Assert.Equal(ShipmentStatus.EventRecordable, ShipmentStatus.All.Where(ShipmentStatus.IsEventRecordable));
        Assert.All(ShipmentStatus.All, status => Assert.True(ShipmentStatus.IsValid(status)));
    }
}
