using System.Buffers.Binary;
using System.Security.Cryptography;
using System.Text;
using Microsoft.EntityFrameworkCore;
using TeaPremium.Application.Orders;
using TeaPremium.Domain.Orders;
using TeaPremium.Infrastructure.Persistence;
using PersistenceOrder = TeaPremium.Infrastructure.Persistence.Order;

namespace TeaPremium.Infrastructure.Orders;

/// <summary>
/// BR-CRT-09: per-phone pg_advisory_xact_lock + unpaid pending bank_transfer / daily web order counts.
/// </summary>
public sealed class EfStoreCheckoutAntiAbusePort(AppDbContext db) : IStoreCheckoutAntiAbusePort
{
    public Task AcquirePhoneLockAsync(string normalizedPhoneE164, CancellationToken ct)
    {
        if (db.Database.CurrentTransaction is null)
        {
            throw new InvalidOperationException("Checkout phone advisory lock requires an active transaction.");
        }

        var key = ComputePhoneLockKey(normalizedPhoneE164);
        return db.Database.ExecuteSqlInterpolatedAsync($"SELECT pg_catalog.pg_advisory_xact_lock({key})", ct);
    }

    public async Task<StoreCheckoutPhoneUsage> GetPhoneUsageAsync(
        string normalizedPhoneE164,
        DateTimeOffset dayStartUtc,
        DateTimeOffset dayEndUtc,
        CancellationToken ct)
    {
        var startUtc = dayStartUtc.UtcDateTime;
        var endUtc = dayEndUtc.UtcDateTime;

        var pendingUnpaidBankTransferCount = await db.Set<PersistenceOrder>().AsNoTracking()
            .CountAsync(x =>
                x.Origin == OrderOrigin.Web
                && !x.IsBackfilled
                && x.ContactPhone == normalizedPhoneE164
                && x.Status == OrderStatus.Pending
                && x.PaymentMethod == OrderPaymentMethod.BankTransfer
                && x.PaymentStatus == OrderPaymentStatus.Unpaid, ct);

        var todayWebOrderCount = await db.Set<PersistenceOrder>().AsNoTracking()
            .CountAsync(x =>
                x.Origin == OrderOrigin.Web
                && !x.IsBackfilled
                && x.ContactPhone == normalizedPhoneE164
                && x.PlacedAt >= startUtc
                && x.PlacedAt < endUtc, ct);

        return new StoreCheckoutPhoneUsage(pendingUnpaidBankTransferCount, todayWebOrderCount);
    }

    private static long ComputePhoneLockKey(string normalizedPhoneE164)
    {
        var bytes = SHA256.HashData(Encoding.UTF8.GetBytes("TeaPremium.Checkout.Phone:" + normalizedPhoneE164));
        return BinaryPrimitives.ReadInt64BigEndian(bytes);
    }
}
