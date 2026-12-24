using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using TeaPremium.Infrastructure.Notifications;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.Infrastructure.Jobs;

/// <summary>
/// Counts consecutive failures of one background job and alerts the shop when they do not stop.
/// The notifier sends at most one alert a Vietnam day for each job, so every further failure may ask for it.
/// </summary>
internal sealed partial class JobFailureAlert(string jobName, IServiceScopeFactory scopes, ILogger logger)
{
    public const int AlertAfterFailures = 3;
    private int _failures;
    private bool _missingChannelLogged;

    public void Succeeded()
    {
        _failures = 0;
        _missingChannelLogged = false;
    }

    public async Task FailedAsync(string failureKind, CancellationToken cancellationToken)
    {
        _failures++;
        if (_failures < AlertAfterFailures) return;
        try
        {
            await using var scope = scopes.CreateAsyncScope();
            if (scope.ServiceProvider.GetService<IJobFailureNotifier>() is not { } notifier) return;
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            var channelReady = await notifier.TryEnqueueAsync(db, jobName, _failures, failureKind, cancellationToken);
            await db.SaveChangesAsync(cancellationToken);
            if (channelReady || _missingChannelLogged) return;
            _missingChannelLogged = true;
            LogNoChannel(logger, jobName, _failures);
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception exception)
        {
            // Usually the database itself is unavailable. The next failure tries again.
            LogAlertFailed(logger, jobName, Diagnostics.FailureKind.Of(exception));
        }
    }

    [LoggerMessage(EventId = 1, EventName = "JobFailureAlertNoChannel", Level = LogLevel.Warning,
        Message = "Background job {JobName} failed {Failures} times in a row and nobody was told: Telegram is not configured or not enabled.")]
    private static partial void LogNoChannel(ILogger logger, string jobName, int failures);

    [LoggerMessage(EventId = 2, EventName = "JobFailureAlertFailed", Level = LogLevel.Warning,
        Message = "The alert for background job {JobName} could not be queued: {FailureKind}")]
    private static partial void LogAlertFailed(ILogger logger, string jobName, string failureKind);
}
