using System.Buffers.Binary;
using System.Runtime.ExceptionServices;
using System.Security.Cryptography;
using System.Text;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Npgsql;
using NpgsqlTypes;
using TeaPremium.Infrastructure.Diagnostics;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.Infrastructure.Jobs;

/// <summary>
/// Base for future scheduled jobs. A named job owns one PostgreSQL session advisory lock
/// for its entire execution. Protected work is database-only and uses the supplied
/// context on that same session and transaction. Jobs must not open independent
/// contexts, manage the transaction, or perform external side effects; enqueue outbox
/// messages for future external delivery instead.
/// No business job is registered by P0-06.
/// </summary>
public abstract class PeriodicJob : BackgroundService
{
    private static readonly Action<ILogger, string, string, Exception?> LogJobFailure =
        LoggerMessage.Define<string, string>(LogLevel.Error, new EventId(1, "PeriodicJobFailure"),
            "Periodic job {JobName} failed ({FailureKind}); it will retry on the next interval.");
    private readonly IServiceScopeFactory _scopeFactory;
    private readonly TimeProvider _timeProvider;
    private readonly ILogger _logger;
    private readonly string _connectionString;
    private readonly bool _requireRuntimeRole;
    private readonly TimeSpan _interval;
    private readonly long _lockKey;

    protected PeriodicJob(string name, TimeSpan interval, IServiceScopeFactory scopeFactory,
        IConfiguration configuration, TimeProvider timeProvider, ILogger logger)
    {
        if (string.IsNullOrWhiteSpace(name) || name.Any(c => !char.IsAsciiLetterOrDigit(c) && c is not ('.' or '_' or '-')))
            throw new ArgumentException("Job name must be a stable ASCII identifier.", nameof(name));
        ArgumentOutOfRangeException.ThrowIfLessThanOrEqual(interval, TimeSpan.Zero);
        Name = name;
        _interval = interval;
        _scopeFactory = scopeFactory;
        _timeProvider = timeProvider;
        _logger = logger;
        var connectionString = configuration.GetConnectionString("Default");
        if (string.IsNullOrWhiteSpace(connectionString))
            throw new InvalidOperationException("ConnectionStrings:Default is required for periodic jobs.");
        // Session locks require a pinned physical connection, never multiplexed commands.
        using var scope = scopeFactory.CreateScope();
        _requireRuntimeRole = scope.ServiceProvider.GetService<RuntimeDatabaseRoleGuard>() is not null;
        var connectionOptions = new NpgsqlConnectionStringBuilder(connectionString) { Multiplexing = false };
        if (_requireRuntimeRole)
            connectionOptions.NoResetOnClose = false;
        _connectionString = connectionOptions.ConnectionString;
        _lockKey = AdvisoryLockKey(name);
    }

    public string Name { get; }

    /// <summary>Deterministic across processes and deployments while the job name remains stable.</summary>
    public static long AdvisoryLockKey(string name)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(name);
        var bytes = SHA256.HashData(Encoding.UTF8.GetBytes("TeaPremium.PeriodicJob:" + name));
        return BinaryPrimitives.ReadInt64BigEndian(bytes);
    }

    /// <summary>Returns false if another instance owns this job's lock.</summary>
    public async Task<bool> RunOnceAsync(CancellationToken cancellationToken = default)
    {
        await using var connection = new NpgsqlConnection(_connectionString);
        await connection.OpenAsync(cancellationToken);
        if (_requireRuntimeRole)
            await RuntimeDatabaseRoleGuard.RequireAsync(connection, cancellationToken);

        try
        {
            if (!await LockAsync(connection, "SELECT pg_try_advisory_lock(@key)", cancellationToken)) return false;
        }
        catch
        {
            // The server may have acquired the lock before the response was lost.
            NpgsqlConnection.ClearPool(connection);
            throw;
        }

        ExceptionDispatchInfo? workFailure = null;
        try
        {
            await ExecuteProtectedAsync(connection, cancellationToken);
        }
        catch (Exception error)
        {
            workFailure = ExceptionDispatchInfo.Capture(error);
        }

        // Cancellation of the work must not cancel the unlock. Closing a broken
        // physical connection releases the session lock if the unlock fails.
        try
        {
            using var cleanupTimeout = new CancellationTokenSource(TimeSpan.FromSeconds(5));
            if (!await LockAsync(connection, "SELECT pg_advisory_unlock(@key)", cleanupTimeout.Token))
                throw new InvalidOperationException("Periodic job advisory lock was not owned at cleanup.");
        }
        catch (Exception cleanupFailure)
        {
            NpgsqlConnection.ClearPool(connection);
            if (workFailure is null)
                throw new InvalidOperationException("Periodic job advisory lock cleanup failed.");
            workFailure.SourceException.Data["TeaPremium.PeriodicJobUnlockFailure"] = cleanupFailure;
        }

        workFailure?.Throw();
        return true;
    }

    /// <summary>
    /// Use only this context for protected work; it already owns the transaction.
    /// Session termination fences its writes and prevents stale-owner commits.
    /// An executing callback may still unwind after lock loss; it has no independent
    /// database write boundary and must not perform external effects.
    /// </summary>
    protected abstract Task ExecuteJobAsync(AppDbContext db, CancellationToken cancellationToken);

    // Fixed coordination commands on the guarded session and transaction. Call before any business reads or writes.
    private protected static async Task<DateTimeOffset> AcquireTransactionLockAndReadUtcAsync(
        AppDbContext db, long advisoryLockKey, CancellationToken cancellationToken)
    {
        if (db.Database.CurrentTransaction?.GetDbTransaction() is not NpgsqlTransaction transaction
            || transaction.Connection is not { } connection
            || !ReferenceEquals(db.Database.GetDbConnection(), connection))
        {
            throw new InvalidOperationException("Periodic job coordination requires the active job transaction.");
        }

        await using (var advisoryLock = new NpgsqlCommand(
            "SELECT pg_catalog.pg_advisory_xact_lock(@key)", connection, transaction))
        {
            advisoryLock.Parameters.Add("key", NpgsqlDbType.Bigint).Value = advisoryLockKey;
            await advisoryLock.ExecuteNonQueryAsync(cancellationToken);
        }

        await using var command = new NpgsqlCommand("SELECT pg_catalog.clock_timestamp()", connection, transaction);
        var timestamp = await command.ExecuteScalarAsync(cancellationToken);
        return timestamp is DateTime { Kind: DateTimeKind.Utc } utc
            ? new DateTimeOffset(utc)
            : throw new InvalidOperationException("PostgreSQL did not return a UTC timestamp for job coordination.");
    }

    protected virtual void OnJobCommitted() { }

    private async Task ExecuteProtectedAsync(NpgsqlConnection connection, CancellationToken cancellationToken)
    {
        await using var scope = _scopeFactory.CreateAsyncScope();
        // The owner creates the only transaction before handing a guarded context to work.
        // EF must never replace it or recover by opening a new session/implicit transaction.
        await using var transaction = await connection.BeginTransactionAsync(cancellationToken);
        using var ownership = new JobExecutionGuard(connection, transaction);
        var options = new DbContextOptionsBuilder<AppDbContext>().UseNpgsql(connection)
            .AddInterceptors(ownership.Interceptors)
            .AddInterceptors(scope.ServiceProvider.GetRequiredService<AuditSaveChangesInterceptor>()).Options;
        await using var db = new AppDbContext(options);
        await db.Database.UseTransactionAsync(transaction, cancellationToken);
        ownership.Activate(db);
        try
        {
            await ExecuteJobAsync(db, cancellationToken);
            cancellationToken.ThrowIfCancellationRequested();
            ownership.Validate();
            await db.SaveChangesAsync(cancellationToken);
            ownership.Validate();
            await transaction.CommitAsync(cancellationToken);
            ownership.Complete();
            OnJobCommitted();
        }
        catch
        {
            ownership.Revoke();
            try
            {
                using var cleanupTimeout = new CancellationTokenSource(TimeSpan.FromSeconds(5));
                await transaction.RollbackAsync(cleanupTimeout.Token);
            }
            catch (Exception)
            {
                // A lost session cannot commit its transaction. Discard this connector;
                // never return a possibly locked session after failed cleanup.
                NpgsqlConnection.ClearPool(connection);
            }
            db.ChangeTracker.Clear();
            throw;
        }
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(_interval, _timeProvider);
        var failureAlert = new JobFailureAlert(Name, _scopeFactory, _logger);
        do
        {
            try
            {
                if (await RunOnceAsync(stoppingToken)) failureAlert.Succeeded();
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
            catch (Exception exception)
            {
                // A provider or job exception may contain PII or credentials, so only its kind is recorded.
                var kind = FailureKind.Of(exception);
                LogJobFailure(_logger, Name, kind, null);
                await failureAlert.FailedAsync(kind, stoppingToken);
            }
        } while (await timer.WaitForNextTickAsync(stoppingToken));
    }

    private async Task<bool> LockAsync(NpgsqlConnection connection, string sql, CancellationToken cancellationToken)
    {
        await using var command = new NpgsqlCommand(sql, connection);
        command.Parameters.Add("key", NpgsqlDbType.Bigint).Value = _lockKey;
        return (bool)(await command.ExecuteScalarAsync(cancellationToken)
            ?? throw new InvalidOperationException("PostgreSQL advisory lock returned no result."));
    }
}
