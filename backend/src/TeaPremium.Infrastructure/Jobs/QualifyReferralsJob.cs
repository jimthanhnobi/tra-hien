using System.Globalization;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using TeaPremium.Application.Marketing;
using TeaPremium.Application.Settings;
using TeaPremium.Application.Time;
using TeaPremium.Application.UseCases;
using TeaPremium.Domain.Marketing;
using TeaPremium.Domain.Orders;
using TeaPremium.Infrastructure.Persistence;
using PersistenceOrder = TeaPremium.Infrastructure.Persistence.Order;

namespace TeaPremium.Infrastructure.Jobs;

/// <summary>
/// BR-MKT-07 / BR-MKT-08 / GAP-P5-09:
/// Runs every 1 hour in Production (3600s enforced regardless of configuration) under PeriodicJob
/// session advisory lock. Uses the guarded AppDbContext strictly for a read-only LINQ query selecting
/// at most 100 actionable pending referral IDs (cancelled/delivery_failed orders, commercial refunds,
/// or delivered orders past qualify_after_days with no open return_request — preventing older deferred
/// rows from starving ready referrals), then delegates each referral to QualifyReferral inside an
/// independent DI scope / IUnitOfWork transaction (acquiring a per-referrer advisory lock for the
/// 20/year cap) so one failing referral never halts the batch.
/// </summary>
public sealed partial class QualifyReferralsJob(
    IServiceScopeFactory scopeFactory,
    IConfiguration configuration,
    IHostEnvironment hostEnvironment,
    TimeProvider timeProvider,
    IClock clock,
    ILogger<QualifyReferralsJob> logger)
    : PeriodicJob(JobName, ResolvePollInterval(configuration, hostEnvironment), scopeFactory, configuration, timeProvider, logger)
{
    public const string JobName = "QualifyReferrals";
    public const string PollIntervalConfigKey = "Jobs:QualifyReferrals:PollIntervalSeconds";
    public const int MinNonProductionPollIntervalSeconds = 1;
    public const int MaxNonProductionPollIntervalSeconds = 3600;
    public const int BatchSize = 100;
    public static readonly TimeSpan PollInterval = TimeSpan.FromHours(1);

    private readonly IServiceScopeFactory _scopeFactory = scopeFactory;
    private QualifyReferralsRunSummary? _pendingSummary;

    public TimeSpan EffectivePollInterval { get; } = ResolvePollInterval(configuration, hostEnvironment);

    public QualifyReferralsRunSummary? LastCommittedSummary { get; private set; }

    public static TimeSpan ResolvePollInterval(IConfiguration configuration, IHostEnvironment? hostEnvironment)
    {
        ArgumentNullException.ThrowIfNull(configuration);
        if (hostEnvironment is null || hostEnvironment.IsProduction())
        {
            return PollInterval;
        }

        var raw = configuration[PollIntervalConfigKey];
        if (string.IsNullOrWhiteSpace(raw)
            || !int.TryParse(raw.Trim(), NumberStyles.Integer, CultureInfo.InvariantCulture, out var seconds))
        {
            return PollInterval;
        }

        var clamped = Math.Clamp(seconds, MinNonProductionPollIntervalSeconds, MaxNonProductionPollIntervalSeconds);
        return TimeSpan.FromSeconds(clamped);
    }

    protected override async Task ExecuteJobAsync(AppDbContext db, CancellationToken cancellationToken)
    {
        _pendingSummary = null;

        var nowUtc = clock.UtcNow;
        var qualifyAfterDays = await ReadQualifyAfterDaysAsync(db, cancellationToken);
        var deliveredCutoffUtc = nowUtc.AddDays(-qualifyAfterDays).UtcDateTime;

        var candidateIds = await (
            from r in db.Set<Referral>().AsNoTracking()
            join o in db.Set<PersistenceOrder>().AsNoTracking() on r.FirstOrderId equals o.Id
            where r.Status == ReferralRules.StatusPending
                && (
                    o.Status == OrderStatus.Cancelled
                    || o.Status == OrderStatus.DeliveryFailed
                    || db.Set<Refund>().AsNoTracking().Any(rf =>
                        rf.OrderId == o.Id
                        && (rf.Kind == RefundKind.Return || rf.Kind == RefundKind.Adjustment))
                    || (
                        o.Status == OrderStatus.Delivered
                        && o.DeliveredAt != null
                        && o.DeliveredAt <= deliveredCutoffUtc
                        && !db.Set<ReturnRequest>().AsNoTracking().Any(rr =>
                            rr.OrderId == o.Id
                            && (rr.Status == ReturnRequestStatus.Requested || rr.Status == ReturnRequestStatus.Approved))
                    )
                )
            orderby r.CreatedAt, r.Id
            select r.Id)
            .Take(BatchSize)
            .ToArrayAsync(cancellationToken);

        var rewarded = 0;
        var capReached = 0;
        var rejected = 0;
        var deferred = 0;
        var skipped = 0;
        var failed = 0;

        foreach (var referralId in candidateIds)
        {
            cancellationToken.ThrowIfCancellationRequested();
            try
            {
                await using var scope = _scopeFactory.CreateAsyncScope();
                var handler = scope.ServiceProvider.GetRequiredService<ICommandHandler<QualifyReferral, QualifyReferralOutcome>>();
                var result = await handler.Handle(new QualifyReferral(referralId), cancellationToken);
                if (!result.IsSuccess)
                {
                    failed++;
                    continue;
                }

                switch (result.Value.Status)
                {
                    case QualifyReferralStatus.Rewarded: rewarded++; break;
                    case QualifyReferralStatus.QualifiedCapReached: capReached++; break;
                    case QualifyReferralStatus.Rejected: rejected++; break;
                    case QualifyReferralStatus.Deferred: deferred++; break;
                    default: skipped++; break;
                }
            }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
            {
                throw;
            }
            catch (Exception)
            {
                failed++;
                LogReferralQualificationFailed(logger, referralId);
            }
        }

        _pendingSummary = new QualifyReferralsRunSummary(
            candidateIds.Length,
            rewarded,
            capReached,
            rejected,
            deferred,
            skipped,
            failed);
    }

    private static async Task<int> ReadQualifyAfterDaysAsync(AppDbContext db, CancellationToken cancellationToken)
    {
        var raw = await db.Set<Setting>().AsNoTracking()
            .Where(s => s.Key == ReferralRules.QualifyAfterDaysSettingKey)
            .Select(s => s.Value)
            .SingleOrDefaultAsync(cancellationToken)
            ?? SettingsCatalog.Defaults[ReferralRules.QualifyAfterDaysSettingKey];

        using var doc = JsonDocument.Parse(raw);
        return (int)Math.Clamp(doc.RootElement.GetInt64(), 0, 365);
    }

    protected override void OnJobCommitted()
    {
        if (_pendingSummary is { } summary)
        {
            _pendingSummary = null;
            LastCommittedSummary = summary;
            if (summary.CandidateCount > 0)
            {
                LogBatchCompleted(
                    logger,
                    summary.CandidateCount,
                    summary.RewardedCount,
                    summary.CapReachedCount,
                    summary.RejectedCount,
                    summary.DeferredCount,
                    summary.SkippedCount,
                    summary.FailedCount);
            }
        }
    }

    [LoggerMessage(
        EventId = 1,
        EventName = "QualifyReferralsCompleted",
        Level = LogLevel.Information,
        Message = "QualifyReferrals batch completed: candidates={CandidateCount} rewarded={RewardedCount} capReached={CapReachedCount} rejected={RejectedCount} deferred={DeferredCount} skipped={SkippedCount} failed={FailedCount}")]
    private static partial void LogBatchCompleted(
        ILogger logger,
        int candidateCount,
        int rewardedCount,
        int capReachedCount,
        int rejectedCount,
        int deferredCount,
        int skippedCount,
        int failedCount);

    [LoggerMessage(
        EventId = 2,
        EventName = "QualifyReferralFailed",
        Level = LogLevel.Warning,
        Message = "QualifyReferrals failed for referralId={ReferralId}; continuing batch.")]
    private static partial void LogReferralQualificationFailed(ILogger logger, Guid referralId);
}
