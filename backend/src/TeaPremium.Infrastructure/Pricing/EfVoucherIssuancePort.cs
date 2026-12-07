using Microsoft.EntityFrameworkCore;
using Npgsql;
using TeaPremium.Application.Pricing.Contracts;
using TeaPremium.Domain.Marketing;
using TeaPremium.Domain.Pricing;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.Infrastructure.Pricing;

/// <summary>
/// P5-05 / GAP-P5-09:
/// Pricing-owned port for issuing referral reward vouchers (kind='referral_reward', bound_customer_id)
/// and querying customer-bound vouchers for /api/v1/account/referral.
/// </summary>
public sealed class EfVoucherIssuancePort(AppDbContext db) : IVoucherIssuancePort
{
    private const int MaxCodeAttempts = 12;

    public async Task<IssuedRewardVoucher> IssueReferralRewardVoucherAsync(
        Guid referrerCustomerId,
        ReferralRewardVoucherConfig config,
        DateTimeOffset issuedAtUtc,
        CancellationToken ct)
    {
        var tx = db.Database.CurrentTransaction
            ?? throw new InvalidOperationException("Issuing a referral reward voucher requires an active transaction.");

        var discountType = VoucherRules.IsValidDiscountType(config.DiscountType)
            ? config.DiscountType
            : VoucherRules.DiscountTypeFixed;

        long discountValue;
        long? maxDiscountVnd;
        if (discountType == VoucherRules.DiscountTypePercent)
        {
            // Enforce ck_vouchers_percent_bounds (1..50) and ck_vouchers_max_discount_vnd (> 0 or NULL).
            discountValue = Math.Clamp(config.DiscountValue, VoucherRules.MinPercentValue, VoucherRules.MaxPercentValue);
            maxDiscountVnd = config.MaxDiscountVnd is > 0 ? config.MaxDiscountVnd : null;
        }
        else
        {
            discountValue = Math.Clamp(config.DiscountValue, 1L, VoucherRules.MaxFixedDiscountVnd);
            maxDiscountVnd = null;
        }

        var minOrderVnd = Math.Max(0L, config.MinOrderVnd);
        var validDays = Math.Max(1, config.ValidDays);
        var startsAtUtc = issuedAtUtc.ToUniversalTime();
        var endsAtUtc = startsAtUtc.AddDays(validDays);

        for (var attempt = 0; attempt < MaxCodeAttempts; attempt++)
        {
            var code = VoucherRules.GenerateReferralRewardCode();
            var voucher = new Voucher
            {
                Id = Guid.CreateVersion7(),
                Code = code,
                Kind = VoucherRules.KindReferralReward,
                DiscountType = discountType,
                DiscountValue = discountValue,
                MaxDiscountVnd = maxDiscountVnd,
                MinOrderVnd = minOrderVnd,
                StartsAt = startsAtUtc.UtcDateTime,
                EndsAt = endsAtUtc.UtcDateTime,
                UsageLimit = 1,
                PerCustomerLimit = 1,
                BoundCustomerId = referrerCustomerId,
                UsedCount = 0,
                Status = VoucherRules.StatusActive,
                CreatedBy = null,
                CreatedAt = startsAtUtc.UtcDateTime
            };

            var prior = db.ChangeTracker.Entries()
                .Select(x => x.Entity)
                .ToHashSet(ReferenceEqualityComparer.Instance);

            const string savepoint = "p505_issue_reward_voucher";
            await tx.CreateSavepointAsync(savepoint, ct);
            db.Set<Voucher>().Add(voucher);
            try
            {
                await db.SaveChangesAsync(ct);
                await tx.ReleaseSavepointAsync(savepoint, ct);

                return new IssuedRewardVoucher(
                    voucher.Id,
                    voucher.Code,
                    voucher.DiscountType,
                    voucher.DiscountValue,
                    voucher.MaxDiscountVnd,
                    voucher.MinOrderVnd,
                    startsAtUtc,
                    endsAtUtc);
            }
            catch (DbUpdateException ex) when (ex.InnerException is PostgresException
            {
                SqlState: PostgresErrorCodes.UniqueViolation,
                ConstraintName: "ux_vouchers_code"
            })
            {
                await tx.RollbackToSavepointAsync(savepoint, ct);
                foreach (var entry in db.ChangeTracker.Entries().Where(x => !prior.Contains(x.Entity)).ToArray())
                {
                    entry.State = EntityState.Detached;
                }

                await tx.ReleaseSavepointAsync(savepoint, ct);
            }
        }

        throw new InvalidOperationException("Unable to generate a unique referral reward voucher code.");
    }

    public async Task<IReadOnlyList<AccountAvailableVoucherView>> ListCustomerVouchersAsync(
        Guid customerId,
        DateTimeOffset nowUtc,
        CancellationToken ct)
    {
        var rows = await db.Set<Voucher>().AsNoTracking()
            .Where(v => v.BoundCustomerId == customerId)
            .OrderByDescending(v => v.CreatedAt)
            .ThenByDescending(v => v.Id)
            .Take(50)
            .ToArrayAsync(ct);

        if (rows.Length == 0)
        {
            return [];
        }

        var voucherIds = rows.Select(v => v.Id).ToArray();
        var usedByCustomer = await db.Set<VoucherRedemption>().AsNoTracking()
            .Where(r => voucherIds.Contains(r.VoucherId)
                && r.CustomerId == customerId
                && r.Status == "applied")
            .GroupBy(r => r.VoucherId)
            .Select(g => new { VoucherId = g.Key, Count = g.Count() })
            .ToDictionaryAsync(x => x.VoucherId, x => x.Count, ct);

        return rows.Select(v =>
        {
            var startsAt = new DateTimeOffset(DateTime.SpecifyKind(v.StartsAt, DateTimeKind.Utc));
            var endsAt = new DateTimeOffset(DateTime.SpecifyKind(v.EndsAt, DateTimeKind.Utc));
            var customerUsed = usedByCustomer.GetValueOrDefault(v.Id);
            var isUsable = string.Equals(v.Status, VoucherRules.StatusActive, StringComparison.Ordinal)
                && nowUtc >= startsAt
                && nowUtc < endsAt
                && (v.UsageLimit is null || v.UsedCount < v.UsageLimit.Value)
                && customerUsed < v.PerCustomerLimit;

            return new AccountAvailableVoucherView(
                v.Id,
                v.Code,
                v.Kind,
                v.DiscountType,
                v.DiscountValue,
                v.MaxDiscountVnd,
                v.MinOrderVnd,
                startsAt,
                endsAt,
                v.UsageLimit,
                v.UsedCount,
                v.PerCustomerLimit,
                customerUsed,
                v.Status,
                isUsable);
        }).ToArray();
    }

    public async Task<IReadOnlyDictionary<Guid, string>> ResolveVoucherCodesAsync(
        IReadOnlyCollection<Guid> voucherIds,
        CancellationToken ct)
    {
        if (voucherIds.Count == 0)
        {
            return new Dictionary<Guid, string>();
        }

        var distinct = voucherIds.Distinct().ToArray();
        return (await db.Set<Voucher>().AsNoTracking()
            .Where(v => distinct.Contains(v.Id))
            .Select(v => new { v.Id, v.Code })
            .ToArrayAsync(ct))
            .ToDictionary(v => v.Id, v => v.Code);
    }
}
