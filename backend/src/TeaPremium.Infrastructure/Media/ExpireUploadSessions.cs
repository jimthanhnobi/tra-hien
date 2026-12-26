using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using TeaPremium.Application.Media;
using TeaPremium.Application.Outbox;
using TeaPremium.Application.Time;
using TeaPremium.Domain.Catalog;
using TeaPremium.Infrastructure.Diagnostics;
using TeaPremium.Infrastructure.Jobs;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.Infrastructure.Media;

// P1-02 / 02 §5.5 / 03 §7. External deletes are idempotent and only affect terminal/expired uploads.
public sealed class UploadCleanup(AppDbContext db, IMediaStorage storage, IOutboxWriter outbox, IClock clock)
{
    public async Task<int> RunAsync(CancellationToken ct)
    {
        await using var transaction = await db.Database.BeginTransactionAsync(ct);
        var cutoff = clock.UtcNow.UtcDateTime.AddHours(-24);
        var sessions = await db.Set<UploadSession>().FromSqlInterpolated($"""
            SELECT * FROM media.upload_sessions WHERE created_at < {cutoff} AND status IN ('pending','failed','completed')
            ORDER BY created_at LIMIT 100 FOR UPDATE SKIP LOCKED
            """).ToListAsync(ct);
        foreach (var session in sessions)
        {
            await storage.DeleteStagingAsync(MediaKeys.Staging(session), ct);
            if (session.Status == "completed")
            {
                if (await RemoveUnusedReviewPhotoAsync(session, ct)) db.Remove(session);
            }
            else
            {
                // A suffix collision must never delete an asset belonging to another successful intent.
                if (!await db.Set<MediaAsset>().AnyAsync(x => x.StorageKey == session.StorageKey, ct))
                    await storage.DeleteAssetAsync(session.StorageKey, session.Purpose, ct);
                session.Status = "expired";
            }
        }
        await db.SaveChangesAsync(ct);
        await transaction.CommitAsync(ct);
        return sessions.Count;
    }

    // A customer photo that never made it into a review has no reason to stay public. False = busy, retry next run.
    private async Task<bool> RemoveUnusedReviewPhotoAsync(UploadSession session, CancellationToken ct)
    {
        if (session.Purpose != ProductReviewRules.MediaPurpose || session.AssetId is not { } assetId) return true;
        // Same lock as review submission and customer erase. Those lock the line first and this job the session first,
        // so waiting here could deadlock.
        var line = await db.Database.SqlQuery<Guid>(
            $"SELECT id AS \"Value\" FROM sales.order_lines WHERE id = {session.CreatedBy} FOR UPDATE SKIP LOCKED").ToArrayAsync(ct);
        if (line.Length == 0) return false;
        if (await db.Set<ReviewMedia>().AnyAsync(x => x.AssetId == assetId, ct)) return true;
        if (await db.Set<MediaAsset>().SingleOrDefaultAsync(x => x.Id == assetId, ct) is not { } asset) return true;
        db.Remove(asset);
        outbox.Enqueue(DeleteMediaFiles.Message, JsonSerializer.Serialize(new DeleteMediaFiles(asset.Purpose, [asset.StorageKey])));
        return true;
    }
}

public sealed class ExpireUploadSessions(IServiceScopeFactory scopes, TimeProvider time, ILogger<ExpireUploadSessions> logger) : BackgroundService
{
    private static readonly Action<ILogger, string, Exception?> Failed = LoggerMessage.Define<string>(LogLevel.Error, new(1, "MediaCleanupFailed"), "Media cleanup failed ({FailureKind}); retry next interval.");
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromHours(1), time);
        var failureAlert = new JobFailureAlert(nameof(ExpireUploadSessions), scopes, logger);
        do
        {
            try
            {
                await using var scope = scopes.CreateAsyncScope();
                // Bounded batches; row locks coordinate multiple hosts and foreground complete calls.
                await scope.ServiceProvider.GetRequiredService<UploadCleanup>().RunAsync(stoppingToken);
                failureAlert.Succeeded();
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { break; }
            catch (Exception exception)
            {
                var kind = FailureKind.Of(exception);
                Failed(logger, kind, null);
                await failureAlert.FailedAsync(kind, stoppingToken);
            }
        } while (await timer.WaitForNextTickAsync(stoppingToken));
    }
}
