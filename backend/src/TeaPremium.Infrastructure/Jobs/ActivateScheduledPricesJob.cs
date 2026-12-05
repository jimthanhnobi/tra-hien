using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using TeaPremium.Application.Outbox;
using TeaPremium.Application.Time;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.Infrastructure.Jobs;

public sealed record ActivateScheduledPricesRunSummary(
    int CrossedSalePriceCount,
    int InvalidatedProductCount,
    int EnqueuedBatchCount,
    DateTime WindowStartUtc,
    DateTime WindowEndUtc);

/// <summary>
/// P3-09 / 02-architecture.md §5.5 &amp; §5.8 / AC-P3-07:
/// Runs every 5 minutes under PeriodicJob session advisory lock and JobExecutionGuard.
/// Scans pricing.sale_prices whose starts_at or ends_at crossed within (lastCheckpointUtc, nowUtc]
/// using pure LINQ and tracked OutboxMessages writes, enqueueing StorefrontInvalidate batches
/// (&lt;= 200 tags each) for affected active products, their visible categories, catalog, sitemap, and feed.
/// </summary>
public sealed partial class ActivateScheduledPricesJob(
    IServiceScopeFactory scopeFactory,
    IConfiguration configuration,
    TimeProvider timeProvider,
    IClock clock,
    ILogger<ActivateScheduledPricesJob> logger)
    : PeriodicJob(JobName, PollInterval, scopeFactory, configuration, timeProvider, logger)
{
    public const string JobName = "ActivateScheduledPrices";
    public const string CheckpointMessageType = "ActivateScheduledPricesCheckpoint";
    public static readonly TimeSpan PollInterval = TimeSpan.FromMinutes(5);

    private ActivateScheduledPricesRunSummary? _pendingSummary;
    public ActivateScheduledPricesRunSummary? LastCommittedSummary { get; private set; }

    protected override async Task ExecuteJobAsync(AppDbContext db, CancellationToken cancellationToken)
    {
        _pendingSummary = null;
        var nowUtc = clock.UtcNow.UtcDateTime;

        var checkpoint = await db.OutboxMessages
            .Where(x => x.Type == CheckpointMessageType && x.Status == "processed")
            .OrderByDescending(x => x.OccurredAt)
            .ThenByDescending(x => x.Id)
            .FirstOrDefaultAsync(cancellationToken);

        DateTime windowStartUtc;
        if (checkpoint is not null)
        {
            if (checkpoint.OccurredAt >= nowUtc)
            {
                _pendingSummary = new(0, 0, 0, checkpoint.OccurredAt, nowUtc);
                return;
            }
            windowStartUtc = checkpoint.OccurredAt;
        }
        else
        {
            windowStartUtc = nowUtc - PollInterval;
        }

        var crossed = await (
            from sale in db.Set<SalePrice>().AsNoTracking()
            join variant in db.Set<Variant>().AsNoTracking() on sale.VariantId equals variant.Id
            join product in db.Set<Product>().AsNoTracking() on variant.ProductId equals product.Id
            where product.Status == "active"
                && variant.Status == "active"
                && variant.PriceVnd != null
                && variant.PriceVnd >= 1
                && variant.PriceVnd <= 10_000_000_000L
                && ((sale.StartsAt > windowStartUtc && sale.StartsAt <= nowUtc)
                    || (sale.EndsAt > windowStartUtc && sale.EndsAt <= nowUtc))
            select new { sale.Id, ProductId = product.Id, product.Slug })
            .ToArrayAsync(cancellationToken);

        var distinctProducts = crossed
            .DistinctBy(x => x.ProductId)
            .ToArray();

        var batchCount = 0;
        if (distinctProducts.Length > 0)
        {
            var productIds = distinctProducts.Select(x => x.ProductId).ToArray();
            var categorySlugs = await (
                from link in db.Set<ProductCategory>().AsNoTracking()
                join category in db.Set<Category>().AsNoTracking().Where(c => c.Status == "visible") on link.CategoryId equals category.Id
                where productIds.Contains(link.ProductId)
                select category.Slug)
                .Distinct()
                .ToArrayAsync(cancellationToken);

            var tags = distinctProducts.Select(p => "product:" + p.Slug)
                .Concat(categorySlugs.Select(slug => "category:" + slug))
                .Concat(["catalog", "sitemap", "feed"])
                .Distinct(StringComparer.Ordinal)
                .Order(StringComparer.Ordinal)
                .ToArray();

            foreach (var batch in tags.Chunk(200))
            {
                db.OutboxMessages.Add(new OutboxMessage
                {
                    Id = Guid.CreateVersion7(),
                    Type = StorefrontInvalidate.Message,
                    Payload = JsonSerializer.Serialize(new StorefrontInvalidate(batch)),
                    OccurredAt = nowUtc,
                    AvailableAt = nowUtc,
                    Attempts = 0,
                    Status = "pending"
                });
                batchCount++;
            }
        }

        if (checkpoint is null)
        {
            db.OutboxMessages.Add(new OutboxMessage
            {
                Id = Guid.CreateVersion7(),
                Type = CheckpointMessageType,
                Payload = JsonSerializer.Serialize(new { crossed = crossed.Length, products = distinctProducts.Length }),
                OccurredAt = nowUtc,
                AvailableAt = nowUtc,
                ProcessedAt = nowUtc,
                Attempts = 0,
                Status = "processed"
            });
        }
        else
        {
            checkpoint.OccurredAt = nowUtc;
            checkpoint.AvailableAt = nowUtc;
            checkpoint.ProcessedAt = nowUtc;
            checkpoint.Payload = JsonSerializer.Serialize(new { crossed = crossed.Length, products = distinctProducts.Length });
        }

        _pendingSummary = new(crossed.Length, distinctProducts.Length, batchCount, windowStartUtc, nowUtc);
    }

    protected override void OnJobCommitted()
    {
        if (_pendingSummary is { } summary)
        {
            _pendingSummary = null;
            LastCommittedSummary = summary;
            if (summary.CrossedSalePriceCount > 0)
            {
                LogScheduledPricesInvalidated(logger, summary.CrossedSalePriceCount, summary.InvalidatedProductCount, summary.EnqueuedBatchCount);
            }
        }
    }

    [LoggerMessage(
        EventId = 1,
        EventName = "ActivateScheduledPricesInvalidated",
        Level = LogLevel.Information,
        Message = "ActivateScheduledPrices invalidated storefront cache: crossedSalePrices={CrossedCount} products={ProductCount} batches={BatchCount}")]
    private static partial void LogScheduledPricesInvalidated(
        ILogger logger,
        int crossedCount,
        int productCount,
        int batchCount);
}
