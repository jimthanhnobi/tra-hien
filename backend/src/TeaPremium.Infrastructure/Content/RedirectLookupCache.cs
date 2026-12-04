using System.Data.Common;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Internal;
using TeaPremium.Application.Time;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.Infrastructure.Content;

public sealed class RedirectLookupCache(IClock clock) : IDisposable
{
    private readonly MemoryCache entries = new(new MemoryCacheOptions { SizeLimit = 2048, Clock = new CacheClock(clock) });
    private long generation;

    internal long Generation => Interlocked.Read(ref generation);
    internal bool TryGet(string path, long version, out RedirectSnapshot? redirect) =>
        entries.TryGetValue((version, path), out redirect);

    internal void Set(string path, long version, RedirectSnapshot? redirect) =>
        entries.Set((version, path), redirect,
            new MemoryCacheEntryOptions { Size = 1, AbsoluteExpirationRelativeToNow = TimeSpan.FromMinutes(5) });

    internal void Invalidate() => Interlocked.Increment(ref generation);
    public void Dispose() => entries.Dispose();
    private sealed class CacheClock(IClock clock) : ISystemClock
    {
        public DateTimeOffset UtcNow => clock.UtcNow;
    }
}

internal sealed record RedirectSnapshot(string Source, string Target, DateTime CreatedAt);

public sealed class RedirectCacheTransactionInterceptor(RedirectLookupCache cache) : DbTransactionInterceptor
{
    public override Task TransactionCommittedAsync(DbTransaction transaction, TransactionEndEventData eventData,
        CancellationToken cancellationToken = default)
    {
        Invalidate(eventData);
        return Task.CompletedTask;
    }

    public override void TransactionCommitted(DbTransaction transaction, TransactionEndEventData eventData) => Invalidate(eventData);

    private void Invalidate(TransactionEndEventData eventData)
    {
        if (eventData.Context is AppDbContext db && db.RedirectMutationTransaction == eventData.TransactionId) cache.Invalidate();
    }
}
