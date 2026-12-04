using TeaPremium.Infrastructure.Content;

namespace TeaPremium.IntegrationTests;

public sealed class RedirectLookupCacheTests
{
    [Fact]
    public void PositiveAndNegativeEntriesExpireAndCannotReviveAfterClockRewind()
    {
        var start = new DateTimeOffset(2026, 12, 3, 8, 0, 0, TimeSpan.Zero);
        var clock = new ManualNotificationClock(start);
        using var cache = new RedirectLookupCache(clock);
        var version = cache.Generation;
        var hit = new RedirectSnapshot("/hit", "/kien-thuc", start.UtcDateTime);
        cache.Set("/hit", version, hit);
        cache.Set("/miss", version, null);

        clock.SetUtc(start.AddMinutes(5).AddTicks(-1));
        Assert.True(cache.TryGet("/hit", version, out var positive));
        Assert.Equal(hit, positive);
        Assert.True(cache.TryGet("/miss", version, out var negative));
        Assert.Null(negative);

        clock.SetUtc(start.AddMinutes(5));
        Assert.False(cache.TryGet("/hit", version, out _));
        Assert.False(cache.TryGet("/miss", version, out _));

        clock.SetUtc(start);
        Assert.False(cache.TryGet("/hit", version, out _));
        Assert.False(cache.TryGet("/miss", version, out _));
        Assert.Equal(version, cache.Generation);
    }
}
