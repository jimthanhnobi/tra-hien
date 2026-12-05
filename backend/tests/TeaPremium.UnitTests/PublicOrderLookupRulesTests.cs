using TeaPremium.Application.Orders;
using TeaPremium.Application.Time;
using TeaPremium.Domain.Orders;

namespace TeaPremium.UnitTests;

[System.Diagnostics.CodeAnalysis.SuppressMessage("Naming", "CA1707", Justification = "Preserve required BR/AC/GAP identifiers in test names.")]
public sealed class PublicOrderLookupRulesTests
{
    private sealed class FakeClock(DateTimeOffset now) : IClock
    {
        public DateTimeOffset UtcNow { get; set; } = now;
    }

    [Theory]
    [InlineData("Nguyễn Văn An", "N*** V*** A***")]
    [InlineData("Đỗ Thị Ánh Tuyết", "Đ*** T*** Á*** T***")]
    [InlineData("An", "A***")]
    [InlineData("A", "A***")]
    [InlineData("Ổn", "Ổ***")]
    [InlineData("  Lê   Hoàng   Minh  ", "L*** H*** M***")]
    [InlineData("A\u0301nh \u0110o\u0302\u0303", "Á*** Đ***")] // NFD decomposed Vietnamese diacritics -> NFC grapheme cluster preserved
    [InlineData("", "***")]
    [InlineData("   ", "***")]
    [InlineData(null, "***")]
    public void BR_IAM_05_MaskPersonNamePreservesFirstVietnameseGraphemePerWord(string? input, string expected)
    {
        Assert.Equal(expected, PublicOrderMasking.MaskPersonName(input));
    }

    [Theory]
    [InlineData("+84901234567", "*******567")]
    [InlineData("0901234567", "*******567")]
    [InlineData("84912345678", "*******678")]
    [InlineData("+84 90-123.4567", "*******567")]
    [InlineData("(098) 765-4321", "*******321")]
    [InlineData("123", "***")]
    [InlineData("", "***")]
    [InlineData(null, "***")]
    public void BR_IAM_05_MaskPhoneKeepsOnlyLastThreeDigits(string? input, string expected)
    {
        Assert.Equal(expected, PublicOrderMasking.MaskPhone(input));
    }

    [Theory]
    [InlineData(OrderStatus.Pending, OrderPaymentMethod.BankTransfer, 500_000L, "Chờ thanh toán")]
    [InlineData(OrderStatus.Pending, OrderPaymentMethod.BankTransfer, 1L, "Chờ thanh toán")]
    [InlineData(OrderStatus.Pending, OrderPaymentMethod.BankTransfer, 0L, "Chờ xác nhận")]
    [InlineData(OrderStatus.Pending, OrderPaymentMethod.Cod, 500_000L, "Chờ xác nhận")]
    [InlineData(OrderStatus.Pending, OrderPaymentMethod.Cod, 0L, "Chờ xác nhận")]
    [InlineData(OrderStatus.Confirmed, OrderPaymentMethod.Cod, 500_000L, "Đã xác nhận")]
    [InlineData(OrderStatus.Confirmed, OrderPaymentMethod.BankTransfer, 0L, "Đã xác nhận")]
    [InlineData(OrderStatus.Shipping, OrderPaymentMethod.Cod, 500_000L, "Đang giao")]
    [InlineData(OrderStatus.Delivered, OrderPaymentMethod.Cod, 0L, "Đã giao")]
    [InlineData(OrderStatus.DeliveryFailed, OrderPaymentMethod.Cod, 0L, "Giao không thành công")]
    [InlineData(OrderStatus.Cancelled, OrderPaymentMethod.BankTransfer, 0L, "Đã hủy")]
    public void BR_ORD_11_PublicOrderStatusLabelMatchesAuthoritativeVietnameseLabels(
        string status,
        string paymentMethod,
        long remainingVnd,
        string expectedLabel)
    {
        Assert.Equal(expectedLabel, PublicOrderStatusLabel.Resolve(status, paymentMethod, remainingVnd));
    }

    [Fact]
    public void BR_IAM_05_ThrottleTier1LimitsTwentyRequestsPerMinutePerIpAndRecoversAfterWindow()
    {
        var clock = new FakeClock(new DateTimeOffset(2026, 12, 5, 10, 0, 0, TimeSpan.Zero));
        var throttle = new InMemoryPublicOrderLookupThrottle(clock);

        for (var i = 0; i < 20; i++)
        {
            var decision = throttle.CheckAccess("203.0.113.10");
            Assert.True(decision.IsAllowed, $"Request #{i + 1} should be allowed.");
        }

        // 21st request within the same minute is rejected with Retry-After in [1..60].
        var rejected = throttle.CheckAccess("203.0.113.10");
        Assert.False(rejected.IsAllowed);
        Assert.InRange(rejected.RetryAfterSeconds, 1, 60);

        // Another IP is completely unaffected.
        Assert.True(throttle.CheckAccess("203.0.113.20").IsAllowed);

        // Still blocked at +59s.
        clock.UtcNow = clock.UtcNow.AddSeconds(59);
        var stillRejected = throttle.CheckAccess("203.0.113.10");
        Assert.False(stillRejected.IsAllowed);
        Assert.Equal(1, stillRejected.RetryAfterSeconds);

        // Allowed again at +60s.
        clock.UtcNow = clock.UtcNow.AddSeconds(1);
        Assert.True(throttle.CheckAccess("203.0.113.10").IsAllowed);
    }

    [Fact]
    public void BR_IAM_05_AC_P3_05_ThrottleTier2LocksIpForOneHourAfterTenFailuresWithinOneHour()
    {
        var clock = new FakeClock(new DateTimeOffset(2026, 12, 5, 10, 0, 0, TimeSpan.Zero));
        var throttle = new InMemoryPublicOrderLookupThrottle(clock);

        // 9 failures within 1 hour: still allowed.
        for (var i = 0; i < 9; i++)
        {
            Assert.True(throttle.CheckAccess("198.51.100.5").IsAllowed);
            throttle.RecordFailure("198.51.100.5");
        }

        // 10th request is allowed to execute, fails, and triggers 1-hour IP lockout.
        Assert.True(throttle.CheckAccess("198.51.100.5").IsAllowed);
        throttle.RecordFailure("198.51.100.5");

        // 11th request immediately blocked for 3600s.
        var blocked = throttle.CheckAccess("198.51.100.5");
        Assert.False(blocked.IsAllowed);
        Assert.Equal(3600, blocked.RetryAfterSeconds);

        // Different IP stays unaffected.
        Assert.True(throttle.CheckAccess("198.51.100.6").IsAllowed);

        // At +59m59s: still blocked with Retry-After = 1s.
        clock.UtcNow = clock.UtcNow.AddMinutes(59).AddSeconds(59);
        var almostDone = throttle.CheckAccess("198.51.100.5");
        Assert.False(almostDone.IsAllowed);
        Assert.Equal(1, almostDone.RetryAfterSeconds);

        // At +60m00s: lockout expires and IP starts clean.
        clock.UtcNow = clock.UtcNow.AddSeconds(1);
        Assert.True(throttle.CheckAccess("198.51.100.5").IsAllowed);
        throttle.RecordFailure("198.51.100.5");
        Assert.True(throttle.CheckAccess("198.51.100.5").IsAllowed);
    }

    [Fact]
    public void BR_IAM_05_ThrottleTier2SlidesOneHourFailureWindow()
    {
        var clock = new FakeClock(new DateTimeOffset(2026, 12, 5, 10, 0, 0, TimeSpan.Zero));
        var throttle = new InMemoryPublicOrderLookupThrottle(clock);

        // 5 failures at t=0
        for (var i = 0; i < 5; i++)
        {
            throttle.RecordFailure("198.51.100.9");
        }

        // Advance 61 minutes: first 5 failures expire.
        clock.UtcNow = clock.UtcNow.AddMinutes(61);
        for (var i = 0; i < 5; i++)
        {
            throttle.RecordFailure("198.51.100.9");
        }

        // Only 5 failures inside the active 1-hour window -> NOT locked.
        Assert.True(throttle.CheckAccess("198.51.100.9").IsAllowed);

        // 5 more failures 30 minutes later -> total 10 inside 1-hour window -> locked for 1 hour.
        clock.UtcNow = clock.UtcNow.AddMinutes(30);
        for (var i = 0; i < 5; i++)
        {
            throttle.RecordFailure("198.51.100.9");
        }

        var blocked = throttle.CheckAccess("198.51.100.9");
        Assert.False(blocked.IsAllowed);
        Assert.Equal(3600, blocked.RetryAfterSeconds);
    }
}
