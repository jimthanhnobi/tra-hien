using System.Buffers.Binary;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Npgsql;
using TeaPremium.Application.Crm;
using TeaPremium.Application.Crm.Contracts;
using TeaPremium.Application.Marketing;
using TeaPremium.Application.Marketing.Contracts;
using TeaPremium.Application.Notifications;
using TeaPremium.Application.Orders;
using TeaPremium.Application.Outbox;
using TeaPremium.Application.Payments;
using TeaPremium.Application.Pricing.Contracts;
using TeaPremium.Application.Results;
using TeaPremium.Application.Settings;
using TeaPremium.Application.Time;
using TeaPremium.Domain.Marketing;
using TeaPremium.Domain.Orders;
using TeaPremium.Domain.Pricing;
using TeaPremium.Infrastructure.Persistence;
using DomainOrder = TeaPremium.Domain.Orders.Order;
using PersistenceOrder = TeaPremium.Infrastructure.Persistence.Order;

namespace TeaPremium.Infrastructure.Marketing;

/// <summary>
/// P5-05 / GAP-P5-09 (BR-MKT-05..08):
/// Marketing-owned implementation for referral checkout lookup/recording, referral code issuance,
/// Admin referrals listing, Account referral dashboard, QualifyReferrals command execution,
/// and synchronous rejection hooks on OrderCancelled / OrderDeliveryFailed / commercial Refund.
/// Strictly calls IVoucherIssuancePort (Pricing) and ICrmCampaignInteractionPort (CRM) across module boundaries.
/// </summary>
public sealed partial class EfReferralStore(
    AppDbContext db,
    ISettingsStore settingsStore,
    IVoucherIssuancePort voucherIssuance,
    ICrmCampaignInteractionPort crmInteractionPort,
    IOutboxWriter outbox,
    IClock clock,
    ILogger<EfReferralStore> logger) :
    IReferralCheckoutPort,
    IReferralOrderRejectionPort,
    IReferralStore,
    IOrderDeliveredHook,
    IRefundRecordedHook
{
    private const int MaxGeneratedCodeAttempts = 12;
    private const int MaxMergeChainDepth = 64;

    public async Task<ReferralSettingsSnapshot> GetReferralSettingsAsync(CancellationToken ct)
    {
        var values = await settingsStore.ReadAsync("referral", forUpdate: false, ct);

        var welcomeDiscount = Math.Max(0L, ReadInt64(values, ReferralRules.WelcomeDiscountSettingKey));
        var welcomeMinOrder = Math.Max(0L, ReadInt64(values, ReferralRules.WelcomeMinOrderSettingKey));
        var qualifyAfterDays = (int)Math.Clamp(ReadInt64(values, ReferralRules.QualifyAfterDaysSettingKey), 0, 365);
        var maxRewardsPerYear = (int)Math.Clamp(ReadInt64(values, ReferralRules.MaxRewardsPerYearSettingKey), 1, 100_000);
        var rewardVoucher = ReadRewardVoucherConfig(values);

        return new ReferralSettingsSnapshot(
            welcomeDiscount,
            welcomeMinOrder,
            qualifyAfterDays,
            maxRewardsPerYear,
            rewardVoucher);
    }

    public async Task<ResolvedReferralCode?> LookupReferralCodeAsync(string normalizedCode, CancellationToken ct)
    {
        var row = await (
            from rc in db.Set<ReferralCode>().AsNoTracking()
            join c in db.Set<Customer>().AsNoTracking() on rc.CustomerId equals c.Id
            where rc.Code == normalizedCode
            select new
            {
                rc.CustomerId,
                rc.Code,
                rc.IsActive,
                c.PhoneE164,
                c.ContactStatus,
                c.MergedIntoCustomerId
            })
            .SingleOrDefaultAsync(ct);

        if (row is null)
        {
            return null;
        }

        var unavailable = string.Equals(row.ContactStatus, "erased", StringComparison.Ordinal)
            || row.MergedIntoCustomerId is not null;

        return new ResolvedReferralCode(
            row.CustomerId,
            row.Code,
            row.IsActive,
            row.PhoneE164,
            unavailable);
    }

    public async Task<bool> HasExistingReferralForRefereeAsync(Guid refereeCustomerId, CancellationToken ct)
    {
        var profileIds = await ProfilesOfAsync(refereeCustomerId, ct);
        return await db.Set<Referral>().AsNoTracking()
            .AnyAsync(r => profileIds.Contains(r.RefereeCustomerId), ct);
    }

    public async Task<Result<Guid>> RecordPendingReferralAsync(
        Guid referrerCustomerId,
        Guid refereeCustomerId,
        Guid firstOrderId,
        long welcomeDiscountVnd,
        DateTimeOffset createdAt,
        CancellationToken ct)
    {
        var tx = db.Database.CurrentTransaction
            ?? throw new InvalidOperationException("Recording a referral requires an active transaction.");

        if (referrerCustomerId == refereeCustomerId)
        {
            return Result.Failure<Guid>(Error.BusinessRule(
                "referral_self_not_allowed",
                "Không thể tự sử dụng mã giới thiệu của chính mình."));
        }

        var referral = new Referral
        {
            Id = Guid.CreateVersion7(),
            ReferrerCustomerId = referrerCustomerId,
            RefereeCustomerId = refereeCustomerId,
            FirstOrderId = firstOrderId,
            WelcomeDiscountVnd = Math.Max(0L, welcomeDiscountVnd),
            Status = ReferralRules.StatusPending,
            RejectReason = null,
            RewardVoucherId = null,
            CreatedAt = createdAt.ToUniversalTime().UtcDateTime,
            QualifiedAt = null
        };

        var prior = db.ChangeTracker.Entries()
            .Select(x => x.Entity)
            .ToHashSet(ReferenceEqualityComparer.Instance);

        const string savepoint = "p505_record_referral";
        await tx.CreateSavepointAsync(savepoint, ct);
        db.Set<Referral>().Add(referral);
        try
        {
            await db.SaveChangesAsync(ct);
            await tx.ReleaseSavepointAsync(savepoint, ct);
            return Result.Success(referral.Id);
        }
        catch (DbUpdateException ex) when (ex.InnerException is PostgresException
        {
            SqlState: PostgresErrorCodes.UniqueViolation,
            ConstraintName: "ux_referrals_referee_customer_id" or "ux_referrals_first_order_id"
        })
        {
            await tx.RollbackToSavepointAsync(savepoint, ct);
            foreach (var entry in db.ChangeTracker.Entries().Where(x => !prior.Contains(x.Entity)).ToArray())
            {
                entry.State = EntityState.Detached;
            }

            await tx.ReleaseSavepointAsync(savepoint, ct);
            return Result.Failure<Guid>(Error.BusinessRule(
                "referral_not_eligible",
                "Mã giới thiệu chỉ áp dụng cho đơn hàng đầu tiên của khách hàng mới."));
        }
    }

    public async Task<bool> RejectPendingReferralForOrderAsync(Guid orderId, string rejectReason, CancellationToken ct)
    {
        if (db.Database.CurrentTransaction is null)
        {
            throw new InvalidOperationException("Rejecting a referral requires an active transaction.");
        }

        var referral = (await db.Set<Referral>()
            .FromSqlInterpolated($"SELECT * FROM marketing.referrals WHERE first_order_id = {orderId} FOR UPDATE")
            .ToArrayAsync(ct)).SingleOrDefault();

        if (referral is null)
        {
            return false;
        }

        if (referral.Status is not (ReferralRules.StatusPending or ReferralRules.StatusQualified))
        {
            return false;
        }

        referral.Status = ReferralRules.StatusRejected;
        referral.RejectReason = rejectReason;
        await db.SaveChangesAsync(ct);

        LogReferralRejected(logger, referral.Id, orderId, rejectReason);
        return true;
    }

    // BR-MKT-06 / BR-ORD-07.4: auto-issue referral code synchronously when customer's order is delivered.
    public async Task OnOrderDeliveredAsync(DomainOrder order, CancellationToken ct)
    {
        if (order.IsBackfilled)
        {
            return;
        }

        await EnsureReferralCodeForCustomerInternalAsync(order.CustomerId, clock.UtcNow, ct);
    }

    // BR-MKT-07 / GAP-P5-09: any commercial refund (return or adjustment, partial or full) rejects referral;
    // overpayment refund is ignored per O3b.
    public async Task OnRefundRecordedAsync(
        DomainOrder order,
        Guid refundId,
        Guid? returnRequestId,
        string kind,
        long amountVnd,
        long shippingAmountVnd,
        OrderPaymentCalculation calculation,
        CancellationToken ct)
    {
        if (kind is not (RefundKind.Return or RefundKind.Adjustment))
        {
            return;
        }

        await RejectPendingReferralForOrderAsync(order.Id, ReferralRules.RejectReasonCommercialRefund, ct);
    }

    public async Task<AdminReferralPage> ListAdminReferralsAsync(
        string? status,
        int page,
        int pageSize,
        CancellationToken ct)
    {
        var query = db.Set<Referral>().AsNoTracking().AsQueryable();
        if (!string.IsNullOrWhiteSpace(status))
        {
            query = query.Where(r => r.Status == status);
        }

        var total = await query.LongCountAsync(ct);
        if (total == 0)
        {
            return new AdminReferralPage([], page, pageSize, 0L);
        }

        var rows = await query
            .OrderByDescending(r => r.CreatedAt)
            .ThenByDescending(r => r.Id)
            .Skip((page - 1) * pageSize)
            .Take(pageSize)
            .ToArrayAsync(ct);

        var customerIds = rows.Select(r => r.ReferrerCustomerId)
            .Concat(rows.Select(r => r.RefereeCustomerId))
            .Distinct()
            .ToArray();
        var orderIds = rows.Select(r => r.FirstOrderId).Distinct().ToArray();
        var voucherIds = rows.Where(r => r.RewardVoucherId.HasValue).Select(r => r.RewardVoucherId!.Value).Distinct().ToArray();

        var customers = (await db.Set<Customer>().AsNoTracking()
            .Where(c => customerIds.Contains(c.Id))
            .Select(c => new { c.Id, c.Code, c.FullName })
            .ToArrayAsync(ct))
            .ToDictionary(c => c.Id, c => (c.Code, c.FullName));

        var orders = (await db.Set<PersistenceOrder>().AsNoTracking()
            .Where(o => orderIds.Contains(o.Id))
            .Select(o => new { o.Id, o.Code, o.Status })
            .ToArrayAsync(ct))
            .ToDictionary(o => o.Id, o => (o.Code, o.Status));

        var vouchers = await voucherIssuance.ResolveVoucherCodesAsync(voucherIds, ct);

        var items = rows.Select(r =>
        {
            customers.TryGetValue(r.ReferrerCustomerId, out var referrer);
            customers.TryGetValue(r.RefereeCustomerId, out var referee);
            orders.TryGetValue(r.FirstOrderId, out var order);
            string? voucherCode = r.RewardVoucherId is { } vid && vouchers.TryGetValue(vid, out var vc) ? vc : null;

            return new AdminReferralItemView(
                r.Id,
                r.ReferrerCustomerId,
                referrer.Code ?? string.Empty,
                referrer.FullName ?? string.Empty,
                r.RefereeCustomerId,
                referee.Code ?? string.Empty,
                referee.FullName ?? string.Empty,
                r.FirstOrderId,
                order.Code ?? string.Empty,
                order.Status ?? string.Empty,
                r.WelcomeDiscountVnd,
                r.Status,
                r.RejectReason,
                r.RewardVoucherId,
                voucherCode,
                ToOffset(r.CreatedAt),
                ToNullableOffset(r.QualifiedAt));
        }).ToArray();

        return new AdminReferralPage(items, page, pageSize, total);
    }

    public async Task<Result<CustomerReferralCodeView>> IssueCustomerReferralCodeAsync(
        Guid customerId,
        DateTimeOffset nowUtc,
        CancellationToken ct)
    {
        if (db.Database.CurrentTransaction is null)
        {
            throw new InvalidOperationException("Issuing a referral code requires an active transaction.");
        }

        var customer = await db.Set<Customer>().AsNoTracking()
            .Where(c => c.Id == customerId)
            .Select(c => new { c.Id, c.ContactStatus, c.MergedIntoCustomerId })
            .SingleOrDefaultAsync(ct);

        if (customer is null)
        {
            return Result.Failure<CustomerReferralCodeView>(new Error("not_found", "Không tìm thấy khách hàng.", ErrorType.NotFound));
        }

        if (string.Equals(customer.ContactStatus, "erased", StringComparison.Ordinal))
        {
            return Result.Failure<CustomerReferralCodeView>(new Error(
                "customer_erased",
                "Không thể cấp mã giới thiệu cho hồ sơ đã xóa dữ liệu.",
                ErrorType.Conflict));
        }

        if (customer.MergedIntoCustomerId is not null)
        {
            return Result.Failure<CustomerReferralCodeView>(new Error(
                "customer_merged",
                "Không thể cấp mã giới thiệu cho hồ sơ đã gộp.",
                ErrorType.Conflict));
        }

        var result = await EnsureReferralCodeForCustomerInternalAsync(customerId, nowUtc, ct);
        if (result is null)
        {
            return Result.Failure<CustomerReferralCodeView>(new Error(
                "referral_code_exhausted",
                "Không thể sinh mã giới thiệu duy nhất.",
                ErrorType.Conflict));
        }

        return Result.Success(result);
    }

    public async Task<Result<AccountReferralView>> GetAccountReferralAsync(
        Guid customerAccountId,
        DateTimeOffset nowUtc,
        CancellationToken ct)
    {
        var scope = await (
            from account in db.Set<CustomerAccount>().AsNoTracking()
            join customer in db.Set<Customer>().AsNoTracking() on account.CustomerId equals customer.Id
            where account.Id == customerAccountId
                && account.Status == "active"
                && customer.ContactStatus != "erased"
                && customer.MergedIntoCustomerId == null
            select new { customer.Id, account.HistoryUnlockedAt })
            .SingleOrDefaultAsync(ct);

        if (scope is null)
        {
            return Result.Failure<AccountReferralView>(new Error("not_found", "Không tìm thấy hồ sơ khách hàng.", ErrorType.NotFound));
        }

        // BR-IAM-04: codes and vouchers are spendable, so they need a proven phone even on a self-created profile
        // (staff may later merge an older customer, with its vouchers, into it).
        if (scope.HistoryUnlockedAt is null)
        {
            return Result.Failure<AccountReferralView>(CustomerAccountErrors.PhoneVerificationRequired());
        }

        var cid = scope.Id;

        var settings = await GetReferralSettingsAsync(ct);
        var codeRow = await db.Set<ReferralCode>().AsNoTracking()
            .SingleOrDefaultAsync(rc => rc.CustomerId == cid, ct);

        var (yearStartUtc, yearEndUtc) = ReferralRules.ComputeVietnamYearRangeUtc(nowUtc);
        var profileIds = await ProfilesOfAsync(cid, ct);
        var allReferrals = await db.Set<Referral>().AsNoTracking()
            .Where(r => profileIds.Contains(r.ReferrerCustomerId))
            .OrderByDescending(r => r.CreatedAt)
            .ThenByDescending(r => r.Id)
            .ToArrayAsync(ct);

        var pendingCount = 0;
        var qualifiedCount = 0;
        var rewardedCount = 0;
        var rejectedCount = 0;
        var rewardedThisYear = 0;

        foreach (var r in allReferrals)
        {
            switch (r.Status)
            {
                case ReferralRules.StatusPending: pendingCount++; break;
                case ReferralRules.StatusQualified: qualifiedCount++; break;
                case ReferralRules.StatusRewarded:
                    rewardedCount++;
                    if (r.QualifiedAt is { } qAt && qAt >= yearStartUtc.UtcDateTime && qAt < yearEndUtc.UtcDateTime)
                    {
                        rewardedThisYear++;
                    }
                    break;
                case ReferralRules.StatusRejected: rejectedCount++; break;
            }
        }

        var recent = allReferrals.Take(20).ToArray();
        var refereeIds = recent.Select(r => r.RefereeCustomerId).Distinct().ToArray();
        var voucherIds = recent.Where(r => r.RewardVoucherId.HasValue).Select(r => r.RewardVoucherId!.Value).Distinct().ToArray();

        var refereeNames = refereeIds.Length == 0
            ? new Dictionary<Guid, string>()
            : (await db.Set<Customer>().AsNoTracking()
                .Where(c => refereeIds.Contains(c.Id))
                .Select(c => new { c.Id, c.FullName })
                .ToArrayAsync(ct))
                .ToDictionary(c => c.Id, c => c.FullName);

        var rewardVoucherCodes = await voucherIssuance.ResolveVoucherCodesAsync(voucherIds, ct);

        var history = recent.Select(r =>
        {
            refereeNames.TryGetValue(r.RefereeCustomerId, out var rawName);
            string? voucherCode = r.RewardVoucherId is { } vid && rewardVoucherCodes.TryGetValue(vid, out var vc) ? vc : null;
            return new AccountReferralHistoryItemView(
                r.Id,
                ReferralRules.AbbreviateCustomerName(rawName),
                r.Status,
                r.WelcomeDiscountVnd,
                voucherCode,
                ToOffset(r.CreatedAt),
                ToNullableOffset(r.QualifiedAt));
        }).ToArray();

        var customerVouchers = await voucherIssuance.ListCustomerVouchersAsync(cid, nowUtc, ct);

        return Result.Success(new AccountReferralView(
            codeRow?.Code,
            codeRow?.IsActive ?? false,
            codeRow is null ? null : ToOffset(codeRow.CreatedAt),
            settings.WelcomeDiscountVnd,
            settings.WelcomeMinOrderVnd,
            settings.QualifyAfterDays,
            settings.MaxRewardsPerYear,
            rewardedThisYear,
            new AccountReferralSummaryView(allReferrals.Length, pendingCount, qualifiedCount, rewardedCount, rejectedCount),
            history,
            customerVouchers));
    }

    /// <summary>
    /// BR-MKT-07 / BR-MKT-08 / GAP-P5-09:
    /// Qualifies a single pending referral inside its own IUnitOfWork transaction under a
    /// per-referrer_customer_id pg_advisory_xact_lock to enforce the 20/year cap atomically.
    /// </summary>
    public async Task<Result<QualifyReferralOutcome>> QualifyReferralAsync(
        Guid referralId,
        DateTimeOffset nowUtc,
        CancellationToken ct)
    {
        if (db.Database.CurrentTransaction is null)
        {
            throw new InvalidOperationException("Qualifying a referral requires an active transaction.");
        }

        // Step 1: Unlocked peek to discover referrer_customer_id so we acquire the per-referrer advisory lock FIRST.
        var peek = await db.Set<Referral>().AsNoTracking()
            .Where(r => r.Id == referralId)
            .Select(r => new { r.ReferrerCustomerId, r.Status })
            .SingleOrDefaultAsync(ct);

        if (peek is null || !string.Equals(peek.Status, ReferralRules.StatusPending, StringComparison.Ordinal))
        {
            return Result.Success(new QualifyReferralOutcome(QualifyReferralStatus.Skipped));
        }

        var survivingReferrerId = await ResolveSurvivingCustomerIdAsync(peek.ReferrerCustomerId, ct);
        var effectiveReferrerId = survivingReferrerId ?? peek.ReferrerCustomerId;

        // Acquire per-referrer advisory lock BEFORE locking referral row or counting yearly rewards (prevents 20/year race).
        var referrerLockKey = ComputeReferrerRewardLockKey(effectiveReferrerId);
        await db.Database.ExecuteSqlInterpolatedAsync($"SELECT pg_advisory_xact_lock({referrerLockKey})", ct);

        // Step 2: Lock referral row FOR UPDATE and re-verify pending status.
        var referral = (await db.Set<Referral>()
            .FromSqlInterpolated($"SELECT * FROM marketing.referrals WHERE id = {referralId} FOR UPDATE")
            .ToArrayAsync(ct)).SingleOrDefault();

        if (referral is null || !string.Equals(referral.Status, ReferralRules.StatusPending, StringComparison.Ordinal))
        {
            return Result.Success(new QualifyReferralOutcome(QualifyReferralStatus.Skipped));
        }

        // Step 3: Inspect first order state (MVCC read-only — never locks sales.orders to keep lock DAG acyclic).
        var order = await db.Set<PersistenceOrder>().AsNoTracking()
            .Where(o => o.Id == referral.FirstOrderId)
            .Select(o => new { o.Id, o.Code, o.Status, o.DeliveredAt })
            .SingleOrDefaultAsync(ct);

        if (order is null)
        {
            return Result.Success(new QualifyReferralOutcome(QualifyReferralStatus.Skipped));
        }

        if (string.Equals(order.Status, OrderStatus.Cancelled, StringComparison.Ordinal))
        {
            referral.Status = ReferralRules.StatusRejected;
            referral.RejectReason = ReferralRules.RejectReasonOrderCancelled;
            await db.SaveChangesAsync(ct);
            return Result.Success(new QualifyReferralOutcome(QualifyReferralStatus.Rejected, Reason: ReferralRules.RejectReasonOrderCancelled));
        }

        if (string.Equals(order.Status, OrderStatus.DeliveryFailed, StringComparison.Ordinal))
        {
            referral.Status = ReferralRules.StatusRejected;
            referral.RejectReason = ReferralRules.RejectReasonOrderDeliveryFailed;
            await db.SaveChangesAsync(ct);
            return Result.Success(new QualifyReferralOutcome(QualifyReferralStatus.Rejected, Reason: ReferralRules.RejectReasonOrderDeliveryFailed));
        }

        // BR-MKT-07 / GAP-P5-09: ANY commercial refund (return or adjustment, partial or full) rejects referral;
        // overpayment refund is ignored per O3b.
        var hasCommercialRefund = await db.Set<Refund>().AsNoTracking()
            .AnyAsync(rf => rf.OrderId == order.Id
                && (rf.Kind == RefundKind.Return || rf.Kind == RefundKind.Adjustment), ct);

        if (hasCommercialRefund)
        {
            referral.Status = ReferralRules.StatusRejected;
            referral.RejectReason = ReferralRules.RejectReasonCommercialRefund;
            await db.SaveChangesAsync(ct);
            return Result.Success(new QualifyReferralOutcome(QualifyReferralStatus.Rejected, Reason: ReferralRules.RejectReasonCommercialRefund));
        }

        if (!string.Equals(order.Status, OrderStatus.Delivered, StringComparison.Ordinal) || order.DeliveredAt is null)
        {
            return Result.Success(new QualifyReferralOutcome(QualifyReferralStatus.Deferred));
        }

        var settings = await GetReferralSettingsAsync(ct);
        var deliveredAtUtc = ToOffset(order.DeliveredAt.Value);
        if (nowUtc < deliveredAtUtc.AddDays(settings.QualifyAfterDays))
        {
            return Result.Success(new QualifyReferralOutcome(QualifyReferralStatus.Deferred));
        }

        // BR-MKT-07: defer while any return request is open (requested | approved).
        var hasOpenReturn = await db.Set<ReturnRequest>().AsNoTracking()
            .AnyAsync(rr => rr.OrderId == order.Id
                && (rr.Status == ReturnRequestStatus.Requested || rr.Status == ReturnRequestStatus.Approved), ct);

        if (hasOpenReturn)
        {
            return Result.Success(new QualifyReferralOutcome(QualifyReferralStatus.Deferred));
        }

        // Null when the profile, or the one it was merged into, is gone or erased.
        if (survivingReferrerId is null)
        {
            referral.Status = ReferralRules.StatusRejected;
            referral.RejectReason = ReferralRules.RejectReasonReferrerErased;
            await db.SaveChangesAsync(ct);
            return Result.Success(new QualifyReferralOutcome(QualifyReferralStatus.Rejected, Reason: ReferralRules.RejectReasonReferrerErased));
        }

        // BR-MKT-05: profiles merged after the order can turn out to be one and the same person.
        if (await ResolveSurvivingCustomerIdAsync(referral.RefereeCustomerId, ct) == survivingReferrerId)
        {
            referral.Status = ReferralRules.StatusRejected;
            referral.RejectReason = ReferralRules.RejectReasonSelfReferral;
            await db.SaveChangesAsync(ct);
            return Result.Success(new QualifyReferralOutcome(QualifyReferralStatus.Rejected, Reason: ReferralRules.RejectReasonSelfReferral));
        }

        // Step 4: Enforce annual Vietnam calendar cap (BR-MKT-08, default 20/year) under per-referrer advisory lock.
        var (yearStartUtc, yearEndUtc) = ReferralRules.ComputeVietnamYearRangeUtc(nowUtc);
        var referrerProfileIds = await ProfilesOfAsync(effectiveReferrerId, ct);
        var rewardedThisYear = await db.Set<Referral>().AsNoTracking()
            .CountAsync(r => referrerProfileIds.Contains(r.ReferrerCustomerId)
                && r.Status == ReferralRules.StatusRewarded
                && r.QualifiedAt != null
                && r.QualifiedAt >= yearStartUtc.UtcDateTime
                && r.QualifiedAt < yearEndUtc.UtcDateTime, ct);

        if (rewardedThisYear >= settings.MaxRewardsPerYear)
        {
            referral.Status = ReferralRules.StatusQualified;
            referral.QualifiedAt = nowUtc.ToUniversalTime().UtcDateTime;
            referral.RejectReason = ReferralRules.CapReachedReason;
            await db.SaveChangesAsync(ct);
            LogReferralCapReached(logger, referral.Id, effectiveReferrerId, rewardedThisYear, settings.MaxRewardsPerYear);
            return Result.Success(new QualifyReferralOutcome(QualifyReferralStatus.QualifiedCapReached, Reason: ReferralRules.CapReachedReason));
        }

        // Step 5: Issue bound reward voucher via Pricing port (IVoucherIssuancePort — respects module boundary).
        var issued = await voucherIssuance.IssueReferralRewardVoucherAsync(
            effectiveReferrerId,
            settings.RewardVoucher,
            nowUtc,
            ct);

        referral.Status = ReferralRules.StatusRewarded;
        referral.QualifiedAt = nowUtc.ToUniversalTime().UtcDateTime;
        referral.RewardVoucherId = issued.VoucherId;
        referral.RejectReason = null;

        // Step 6: Create automatic care follow-up via CRM port (staff_id = Guid.Empty -> "Hệ thống", follow_up_at = now + 1 month, 0 DDL).
        var followUpAtUtc = ReferralRules.ComputeFollowUpAtUtc(nowUtc);
        await crmInteractionPort.RecordSystemFollowUpAsync(
            effectiveReferrerId,
            interactionChannel: "zalo_personal",
            content: $"Báo khách nhận quà giới thiệu — Mã voucher {issued.Code} (đơn {order.Code}).",
            occurredAtUtc: nowUtc.ToUniversalTime().UtcDateTime,
            followUpAtUtc: followUpAtUtc.UtcDateTime,
            orderId: order.Id,
            ct);

        // Step 7: Enqueue referral_reward_customer email via Outbox if the referrer has a confirmed email (zero PII in payload).
        var rewardEmail = await ReferralRewardRecipient.ReadEmailAsync(db, effectiveReferrerId, ct);
        if (EmailSecurity.IsValidEmailAddress(rewardEmail))
        {
            var recipientHash = NotificationContracts.HashRecipient(NotificationContracts.NormalizeEmail(rewardEmail!));
            var delivery = new NotificationDeliveryPayload(
                NotificationChannels.Email,
                NotificationTemplateNames.ReferralRewardCustomer,
                NotificationRefTypes.Referral,
                referral.Id,
                recipientHash,
                Subject: null,
                TextBody: "",
                HtmlBody: null,
                ReferralReward: new ReferralRewardDelivery(effectiveReferrerId, issued.VoucherId));

            outbox.Enqueue(
                NotificationContracts.DeliveryMessageType,
                NotificationDeliveryPayload.Serialize(delivery),
                deduplicationKey: $"referral_reward_email:{referral.Id:N}");
        }

        await db.SaveChangesAsync(ct);
        LogReferralRewarded(logger, referral.Id, effectiveReferrerId, issued.VoucherId);

        return Result.Success(new QualifyReferralOutcome(QualifyReferralStatus.Rewarded, issued.VoucherId));
    }

    internal async Task<CustomerReferralCodeView?> EnsureReferralCodeForCustomerInternalAsync(
        Guid customerId,
        DateTimeOffset nowUtc,
        CancellationToken ct)
    {
        var tx = db.Database.CurrentTransaction
            ?? throw new InvalidOperationException("Ensuring a referral code requires an active transaction.");

        var survivingCustomerId = await ResolveSurvivingCustomerIdAsync(customerId, ct);
        if (survivingCustomerId is not { } targetCustomerId)
        {
            return null;
        }

        var existing = await db.Set<ReferralCode>().AsNoTracking()
            .SingleOrDefaultAsync(rc => rc.CustomerId == targetCustomerId, ct);
        if (existing is not null)
        {
            return new CustomerReferralCodeView(
                existing.CustomerId,
                existing.Code,
                existing.IsActive,
                ToOffset(existing.CreatedAt),
                Created: false);
        }

        for (var attempt = 0; attempt < MaxGeneratedCodeAttempts; attempt++)
        {
            var candidate = ReferralRules.GenerateRandomCode();
            var row = new ReferralCode
            {
                CustomerId = targetCustomerId,
                Code = candidate,
                IsActive = true,
                CreatedAt = nowUtc.ToUniversalTime().UtcDateTime
            };

            var prior = db.ChangeTracker.Entries()
                .Select(x => x.Entity)
                .ToHashSet(ReferenceEqualityComparer.Instance);

            const string savepoint = "p505_issue_ref_code";
            await tx.CreateSavepointAsync(savepoint, ct);
            db.Set<ReferralCode>().Add(row);
            try
            {
                await db.SaveChangesAsync(ct);
                await tx.ReleaseSavepointAsync(savepoint, ct);
                return new CustomerReferralCodeView(
                    row.CustomerId,
                    row.Code,
                    row.IsActive,
                    ToOffset(row.CreatedAt),
                    Created: true);
            }
            catch (DbUpdateException ex) when (ex.InnerException is PostgresException
            {
                SqlState: PostgresErrorCodes.UniqueViolation,
                ConstraintName: "pk_referral_codes"
            })
            {
                await tx.RollbackToSavepointAsync(savepoint, ct);
                foreach (var entry in db.ChangeTracker.Entries().Where(x => !prior.Contains(x.Entity)).ToArray())
                {
                    entry.State = EntityState.Detached;
                }

                await tx.ReleaseSavepointAsync(savepoint, ct);
                var raced = await db.Set<ReferralCode>().AsNoTracking()
                    .SingleOrDefaultAsync(rc => rc.CustomerId == targetCustomerId, ct);
                if (raced is not null)
                {
                    return new CustomerReferralCodeView(
                        raced.CustomerId,
                        raced.Code,
                        raced.IsActive,
                        ToOffset(raced.CreatedAt),
                        Created: false);
                }
            }
            catch (DbUpdateException ex) when (ex.InnerException is PostgresException
            {
                SqlState: PostgresErrorCodes.UniqueViolation,
                ConstraintName: "ux_referral_codes_code"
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

        return null;
    }

    private async Task<Guid?> ResolveSurvivingCustomerIdAsync(Guid initialCustomerId, CancellationToken ct)
    {
        var currentId = initialCustomerId;
        var visited = new HashSet<Guid>();

        for (var depth = 0; depth < MaxMergeChainDepth && visited.Add(currentId); depth++)
        {
            var row = await db.Set<Customer>().AsNoTracking()
                .Where(c => c.Id == currentId)
                .Select(c => new { c.Id, c.ContactStatus, c.MergedIntoCustomerId })
                .SingleOrDefaultAsync(ct);

            if (row is null)
            {
                return null;
            }

            if (row.MergedIntoCustomerId is not { } nextId)
            {
                return string.Equals(row.ContactStatus, "erased", StringComparison.Ordinal) ? null : row.Id;
            }

            currentId = nextId;
        }

        return null;
    }

    /// <summary>The profile itself and every profile merged into it, directly or through another merged one.</summary>
    private async Task<Guid[]> ProfilesOfAsync(Guid survivingCustomerId, CancellationToken ct)
    {
        var known = new HashSet<Guid> { survivingCustomerId };
        var latest = known.ToArray();
        for (var depth = 0; depth < MaxMergeChainDepth && latest.Length > 0; depth++)
        {
            var merged = await db.Set<Customer>().AsNoTracking()
                .Where(c => c.MergedIntoCustomerId != null && latest.Contains(c.MergedIntoCustomerId.Value))
                .Select(c => c.Id)
                .ToArrayAsync(ct);
            latest = merged.Where(known.Add).ToArray();
        }

        return known.ToArray();
    }

    internal static long ComputeReferrerRewardLockKey(Guid referrerCustomerId)
    {
        var input = $"TeaPremium.ReferralReward:{referrerCustomerId:D}";
        var bytes = SHA256.HashData(Encoding.UTF8.GetBytes(input));
        return BinaryPrimitives.ReadInt64BigEndian(bytes);
    }

    private static string RawSetting(IReadOnlyDictionary<string, string> values, string key) =>
        values.TryGetValue(key, out var raw) ? raw : SettingsCatalog.Defaults[key];

    private static long ReadInt64(IReadOnlyDictionary<string, string> values, string key)
    {
        using var doc = JsonDocument.Parse(RawSetting(values, key));
        return doc.RootElement.GetInt64();
    }

    private static ReferralRewardVoucherConfig ReadRewardVoucherConfig(IReadOnlyDictionary<string, string> values)
    {
        using var doc = JsonDocument.Parse(RawSetting(values, ReferralRules.RewardVoucherSettingKey));
        var root = doc.RootElement;
        var type = root.TryGetProperty("type", out var typeEl) && typeEl.ValueKind == JsonValueKind.String
            ? typeEl.GetString() ?? VoucherRules.DiscountTypeFixed
            : VoucherRules.DiscountTypeFixed;
        var value = root.TryGetProperty("value", out var valEl) && valEl.TryGetInt64(out var v) ? v : 100_000L;
        long? maxDiscount = root.TryGetProperty("max_discount_vnd", out var maxEl) && maxEl.ValueKind == JsonValueKind.Number && maxEl.TryGetInt64(out var m)
            ? m
            : null;
        var minOrder = root.TryGetProperty("min_order_vnd", out var minEl) && minEl.TryGetInt64(out var min) ? min : 500_000L;
        var validDays = root.TryGetProperty("valid_days", out var daysEl) && daysEl.TryGetInt32(out var d) ? d : 90;

        return new ReferralRewardVoucherConfig(type, value, maxDiscount, minOrder, validDays);
    }

    private static DateTimeOffset ToOffset(DateTime utc) =>
        new(DateTime.SpecifyKind(utc, DateTimeKind.Utc));

    private static DateTimeOffset? ToNullableOffset(DateTime? utc) =>
        utc.HasValue ? new DateTimeOffset(DateTime.SpecifyKind(utc.Value, DateTimeKind.Utc)) : null;

    [LoggerMessage(
        EventId = 1,
        EventName = "ReferralRewarded",
        Level = LogLevel.Information,
        Message = "Referral rewarded: referralId={ReferralId}, referrerCustomerId={ReferrerCustomerId}, voucherId={VoucherId}")]
    private static partial void LogReferralRewarded(ILogger logger, Guid referralId, Guid referrerCustomerId, Guid voucherId);

    [LoggerMessage(
        EventId = 2,
        EventName = "ReferralAnnualCapReached",
        Level = LogLevel.Information,
        Message = "Referral reached annual reward cap: referralId={ReferralId}, referrerCustomerId={ReferrerCustomerId}, rewardedThisYear={RewardedThisYear}, cap={Cap}")]
    private static partial void LogReferralCapReached(ILogger logger, Guid referralId, Guid referrerCustomerId, int rewardedThisYear, int cap);

    [LoggerMessage(
        EventId = 3,
        EventName = "ReferralRejected",
        Level = LogLevel.Information,
        Message = "Referral rejected: referralId={ReferralId}, orderId={OrderId}, reason={Reason}")]
    private static partial void LogReferralRejected(ILogger logger, Guid referralId, Guid orderId, string reason);
}

// Defense-in-depth IOrderOutboxStep handlers for OrderDelivered (including backfilled orders),
// OrderCancelled, and OrderDeliveryFailed.
public sealed class ReferralOrderDeliveredStep(
    AppDbContext db,
    EfReferralStore referralStore,
    IClock clock) : IOrderOutboxStep
{
    public string MessageType => OrderEventTypes.OrderDelivered;
    public int Order => 60;

    public async Task HandleAsync(Guid messageId, OrderOutboxPayload payload, CancellationToken ct)
    {
        var orderInfo = await db.Set<PersistenceOrder>().AsNoTracking()
            .Where(o => o.Id == payload.OrderId)
            .Select(o => new { o.CustomerId, o.IsBackfilled })
            .SingleOrDefaultAsync(ct);

        if (orderInfo is null || orderInfo.IsBackfilled)
        {
            return;
        }

        await referralStore.EnsureReferralCodeForCustomerInternalAsync(orderInfo.CustomerId, clock.UtcNow, ct);
    }
}

public sealed class ReferralOrderCancelledStep(IReferralOrderRejectionPort rejectionPort) : IOrderOutboxStep
{
    public string MessageType => OrderEventTypes.OrderCancelled;
    public int Order => 60;

    public Task HandleAsync(Guid messageId, OrderOutboxPayload payload, CancellationToken ct) =>
        rejectionPort.RejectPendingReferralForOrderAsync(payload.OrderId, ReferralRules.RejectReasonOrderCancelled, ct);
}

public sealed class ReferralOrderDeliveryFailedStep(IReferralOrderRejectionPort rejectionPort) : IOrderOutboxStep
{
    public string MessageType => OrderEventTypes.OrderDeliveryFailed;
    public int Order => 60;

    public Task HandleAsync(Guid messageId, OrderOutboxPayload payload, CancellationToken ct) =>
        rejectionPort.RejectPendingReferralForOrderAsync(payload.OrderId, ReferralRules.RejectReasonOrderDeliveryFailed, ct);
}
