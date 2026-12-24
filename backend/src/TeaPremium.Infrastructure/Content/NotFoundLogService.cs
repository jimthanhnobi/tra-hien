using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using NpgsqlTypes;
using TeaPremium.Application.Results;
using TeaPremium.Application.Seo;
using TeaPremium.Application.Time;
using TeaPremium.Application.UseCases;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.Infrastructure.Content;

public sealed class NotFoundLogService(
    AppDbContext db,
    IUnitOfWork work,
    ContentRouting routing,
    IClock clock,
    IAuditContext actor) : INotFoundLogService
{
    private const string UpsertSql = """
        WITH existing AS (
            UPDATE content.not_found_logs
            SET hits = hits + 1,
                bot_hits = bot_hits + @botIncrement,
                last_referrer_host = COALESCE(@refHost, last_referrer_host),
                last_seen_at = @now
            WHERE path = @path
            RETURNING 1
        ),
        -- At the cap a new path replaces the least useful open one: fewest visits by people, then fewest visits, then oldest.
        surplus AS MATERIALIZED (
            SELECT path FROM content.not_found_logs
            WHERE NOT resolved AND NOT EXISTS (SELECT 1 FROM existing)
            ORDER BY hits - bot_hits, hits, last_seen_at
            LIMIT GREATEST((SELECT COUNT(*) FROM content.not_found_logs WHERE NOT resolved) - @cap + 1, 0)
            FOR UPDATE SKIP LOCKED
        ),
        replaced AS (
            DELETE FROM content.not_found_logs AS log USING surplus WHERE log.path = surplus.path
        )
        INSERT INTO content.not_found_logs (path, hits, bot_hits, last_referrer_host, first_seen_at, last_seen_at, resolved)
        SELECT @path, 1, @botIncrement, @refHost, @now, @now, false
        WHERE NOT EXISTS (SELECT 1 FROM existing)
        ON CONFLICT (path) DO UPDATE
        SET hits = content.not_found_logs.hits + 1,
            bot_hits = content.not_found_logs.bot_hits + @botIncrement,
            last_referrer_host = COALESCE(@refHost, content.not_found_logs.last_referrer_host),
            last_seen_at = @now;
        """;

    public async Task<Result<bool>> RecordAsync(string path, string? referrerHost, bool isBot, CancellationToken ct)
    {
        if (!NotFoundRules.TryNormalizePath(path, out var normalizedPath))
        {
            return Result.Failure<bool>(ContentRules.Bad("path"));
        }

        if (NotFoundRules.ShouldIgnorePath(normalizedPath))
        {
            return Result.Success(false);
        }

        var normalizedHost = NotFoundRules.NormalizeReferrerHost(referrerHost);
        var nowUtc = clock.UtcNow.UtcDateTime;

        await db.Database.ExecuteSqlRawAsync(
            UpsertSql,
            [
                new NpgsqlParameter("path", NpgsqlDbType.Text) { Value = normalizedPath },
                new NpgsqlParameter("botIncrement", NpgsqlDbType.Bigint) { Value = isBot ? 1L : 0L },
                new NpgsqlParameter("refHost", NpgsqlDbType.Text) { Value = (object?)normalizedHost ?? DBNull.Value },
                new NpgsqlParameter("now", NpgsqlDbType.TimestampTz) { Value = nowUtc },
                new NpgsqlParameter("cap", NpgsqlDbType.Bigint) { Value = (long)NotFoundRules.MaxUnresolvedRows }
            ],
            ct);

        return Result.Success(true);
    }

    public async Task<Result<NotFoundLogList>> ListAsync(bool? resolved, int page, int pageSize, CancellationToken ct)
    {
        if (!ContentRules.ValidPage(page, pageSize))
        {
            return Result.Failure<NotFoundLogList>(ContentRules.Bad("page"));
        }

        var filterResolved = resolved ?? false;
        var query = db.NotFoundLogs.AsNoTracking().Where(x => x.Resolved == filterResolved);
        var total = await query.CountAsync(ct);
        var items = await query
            .OrderByDescending(x => x.Hits)
            .ThenByDescending(x => x.LastSeenAt)
            .ThenBy(x => x.Path)
            .Skip((page - 1) * pageSize)
            .Take(pageSize)
            .Select(x => new NotFoundLogEntry(
                x.Path,
                x.Hits,
                x.BotHits,
                x.LastReferrerHost,
                x.FirstSeenAt,
                x.LastSeenAt,
                x.Resolved))
            .ToArrayAsync(ct);

        return Result.Success(new NotFoundLogList(items, page, pageSize, total));
    }

    public Task<Result<ResolveNotFoundResponse>> ResolveAsync(string path, string? targetPath, CancellationToken ct) =>
        ContentRules.Execute(work, async token =>
        {
            if (!NotFoundRules.TryNormalizePath(path, out var normalizedPath))
            {
                return Result.Failure<ResolveNotFoundResponse>(ContentRules.Bad("path"));
            }

            var cleanedTarget = ContentRules.Clean(targetPath);

            var row = await db.NotFoundLogs.SingleOrDefaultAsync(x => x.Path == normalizedPath, token);
            if (row is null)
            {
                return Result.Failure<ResolveNotFoundResponse>(ContentRules.Missing);
            }

            string? createdTarget = null;
            if (cleanedTarget is not null)
            {
                var redirectResult = await routing.CreateWithinUnitOfWorkAsync(normalizedPath, cleanedTarget, token);
                if (!redirectResult.IsSuccess)
                {
                    return Result.Failure<ResolveNotFoundResponse>(redirectResult.Error);
                }

                createdTarget = redirectResult.Value.TargetPath;
            }

            row.Resolved = true;
            db.AuditLogs.Add(new AuditLog
            {
                Id = Guid.CreateVersion7(),
                EntityType = "content.not_found_logs",
                EntityKey = normalizedPath,
                Action = "state_change",
                ActorId = actor.ActorId,
                ActorType = actor.ActorType,
                OccurredAt = clock.UtcNow.UtcDateTime,
                Changes = JsonSerializer.Serialize(new
                {
                    resolved = true,
                    targetPath = createdTarget
                })
            });

            return Result.Success(new ResolveNotFoundResponse(normalizedPath, true, createdTarget));
        }, ct);
}
