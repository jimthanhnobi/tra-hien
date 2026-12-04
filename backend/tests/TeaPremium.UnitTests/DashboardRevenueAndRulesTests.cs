using TeaPremium.Application.Reports;

namespace TeaPremium.UnitTests;

public sealed class DashboardRevenueAndRulesTests
{
    [Fact]
    public void VietnamMonthRangeHandlesUtcToVietnamBoundaryRollover()
    {
        // 2026-10-31 16:59:59Z == 2026-10-31 23:59:59+07:00 -> still October 2026 in Vietnam.
        var octEnd = DashboardRevenueRules.GetVietnamMonthRange(new DateTimeOffset(2026, 10, 31, 16, 59, 59, TimeSpan.Zero));
        Assert.Equal("2026-10", octEnd.Month);
        Assert.Equal(new DateOnly(2026, 10, 1), octEnd.FromDateVn);
        Assert.Equal(new DateOnly(2026, 10, 31), octEnd.ToDateVn);
        Assert.Equal(new DateTime(2026, 9, 30, 17, 0, 0, DateTimeKind.Utc), octEnd.FromUtc);
        Assert.Equal(new DateTime(2026, 10, 31, 17, 0, 0, DateTimeKind.Utc), octEnd.ToUtc);

        // 2026-10-31 17:00:00Z == 2026-11-01 00:00:00+07:00 -> November 2026 in Vietnam.
        var novStart = DashboardRevenueRules.GetVietnamMonthRange(new DateTimeOffset(2026, 10, 31, 17, 0, 0, TimeSpan.Zero));
        Assert.Equal("2026-11", novStart.Month);
        Assert.Equal(new DateOnly(2026, 11, 1), novStart.FromDateVn);
        Assert.Equal(new DateOnly(2026, 11, 30), novStart.ToDateVn);
        Assert.Equal(new DateTime(2026, 10, 31, 17, 0, 0, DateTimeKind.Utc), novStart.FromUtc);
        Assert.Equal(new DateTime(2026, 11, 30, 17, 0, 0, DateTimeKind.Utc), novStart.ToUtc);
    }

    [Fact]
    public void VietnamMonthRangeHandlesLeapYearFebruaryAndYearRollover()
    {
        var leapFeb = DashboardRevenueRules.GetVietnamMonthRange(new DateTimeOffset(2028, 2, 15, 5, 0, 0, TimeSpan.Zero));
        Assert.Equal("2028-02", leapFeb.Month);
        Assert.Equal(new DateOnly(2028, 2, 1), leapFeb.FromDateVn);
        Assert.Equal(new DateOnly(2028, 2, 29), leapFeb.ToDateVn);
        Assert.Equal(new DateTime(2028, 1, 31, 17, 0, 0, DateTimeKind.Utc), leapFeb.FromUtc);
        Assert.Equal(new DateTime(2028, 2, 29, 17, 0, 0, DateTimeKind.Utc), leapFeb.ToUtc);

        var dec = DashboardRevenueRules.GetVietnamMonthRange(new DateTimeOffset(2026, 12, 31, 16, 30, 0, TimeSpan.Zero));
        Assert.Equal("2026-12", dec.Month);
        Assert.Equal(new DateOnly(2026, 12, 1), dec.FromDateVn);
        Assert.Equal(new DateOnly(2026, 12, 31), dec.ToDateVn);
        Assert.Equal(new DateTime(2026, 11, 30, 17, 0, 0, DateTimeKind.Utc), dec.FromUtc);
        Assert.Equal(new DateTime(2026, 12, 31, 17, 0, 0, DateTimeKind.Utc), dec.ToUtc);
    }

    [Fact]
    public void ComputeNetRevenueFollowsBrFin02AndAllowsNegativeCrossMonthRefunds()
    {
        Assert.Equal(1_250_000L, DashboardRevenueRules.ComputeNetRevenue(1_300_000L, 50_000L, 100_000L));
        Assert.Equal(0L, DashboardRevenueRules.ComputeNetRevenue(0L, 0L, 0L));
        // Cross-month refund against prior month delivered order can yield negative NR — must never clamp to 0.
        Assert.Equal(-200_000L, DashboardRevenueRules.ComputeNetRevenue(100_000L, 0L, 300_000L));
    }

    [Fact]
    public void DashboardScopePaymentsVisibilityRequiresOrdersReadOrPaymentsWrite()
    {
        Assert.False(new DashboardScope(false, false, true, true, true, true).CanReadPayments);
        Assert.True(new DashboardScope(true, false, false, false, false, false).CanReadPayments);
        Assert.True(new DashboardScope(false, true, false, false, false, false).CanReadPayments);
        Assert.True(new DashboardScope(true, true, false, false, false, false).CanReadPayments);
    }
}
