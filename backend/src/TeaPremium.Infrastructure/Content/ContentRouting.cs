using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Outbox;
using TeaPremium.Application.Results;
using TeaPremium.Application.Time;
using TeaPremium.Application.UseCases;
using TeaPremium.Domain.Catalog;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.Infrastructure.Content;

public sealed class ContentRouting(AppDbContext db, ICatalogStore graphStore, IUnitOfWork work, IOutboxWriter outbox,
    IClock clock, IAuditContext actor, RedirectLookupCache cache, RedirectHits hits)
{
    internal static readonly IReadOnlySet<string> LiveRoots = new HashSet<string>(StringComparer.Ordinal)
        { "/", "/cua-hang", "/chat-lieu", "/nghe-nhan", "/kien-thuc", "/tim-kiem", "/gio-hang", "/thanh-toan", "/tai-khoan", "/tra-cuu-don" };

    public static bool CanonicalPath(string? path)
    {
        if (path is null || path.Length is < 1 or > 240 || path[0] != '/') return false;
        if (path == "/") return true;
        var segments = path[1..].Split('/');
        return segments[0] is not ("api" or "admin" or "_next") && segments.All(TaxonomyRules.ValidSlug);
    }

    public async Task<Result<ContentList<RedirectEntry>>> List(int page, int pageSize, CancellationToken ct)
    {
        if (!ContentRules.ValidPage(page, pageSize)) return Result.Failure<ContentList<RedirectEntry>>(ContentRules.Bad("page"));
        var query = db.Set<Redirect>().AsNoTracking();
        var items = await query.OrderBy(x => x.SourcePath).Skip((page - 1) * pageSize).Take(pageSize)
            .Select(x => new RedirectEntry(x.SourcePath, x.TargetPath, x.CreatedAt, x.HitCount)).ToArrayAsync(ct);
        return Result.Success(new ContentList<RedirectEntry>(items, page, pageSize, await query.CountAsync(ct)));
    }

    public async Task<Result<RedirectLocation>> Lookup(string path, CancellationToken ct)
    {
        if (!CanonicalPath(path)) return Result.Failure<RedirectLocation>(ContentRules.Bad("path"));

        var version = cache.Generation;
        if (!cache.TryGet(path, version, out var row))
        {
            row = await db.Set<Redirect>().AsNoTracking().Where(x => x.SourcePath == path)
                .Select(x => new RedirectSnapshot(x.SourcePath, x.TargetPath, x.CreatedAt)).SingleOrDefaultAsync(ct);
            cache.Set(path, version, row);
        }
        if (row is null || await PublicPath(row.Source, false, ct) || !await PublicPath(row.Target, false, ct))
            return Result.Failure<RedirectLocation>(ContentRules.Missing);
        hits.Record(row);
        return Result.Success(new RedirectLocation(row.Target));
    }

    // Content and Catalog writers take the same graph lock, after acquiring any owning or destination row locks.
    public Task<Result<RedirectLocation>> Create(RedirectRequest request, CancellationToken ct) =>
        ContentRules.Execute(work, token => CreateWithinUnitOfWorkAsync(request.SourcePath, request.TargetPath, token), ct);

    internal async Task<Result<RedirectLocation>> CreateWithinUnitOfWorkAsync(string sourcePath, string targetPath, CancellationToken token)
    {
        if (!CanonicalPath(sourcePath)) return Result.Failure<RedirectLocation>(ContentRules.Bad("sourcePath"));
        if (!CanonicalPath(targetPath)) return Result.Failure<RedirectLocation>(ContentRules.Bad("targetPath"));
        if (sourcePath == targetPath) return Result.Failure<RedirectLocation>(ContentRules.RedirectConflict);
        if (!await PublicPath(targetPath, true, token)) return Result.Failure<RedirectLocation>(ContentRules.Bad("targetPath"));

        var graph = await graphStore.RedirectsAsync(token);
        if (graph.ContainsKey(sourcePath) || graph.ContainsKey(targetPath) ||
            await PublicPath(sourcePath, false, token))
            return Result.Failure<RedirectLocation>(ContentRules.RedirectConflict);
        if (!await PublicPath(targetPath, false, token))
            return Result.Failure<RedirectLocation>(ContentRules.Stale);
        var next = Copy(graph);
        next.Add(sourcePath, targetPath);
        await Apply(graph, next, token);
        Audit(sourcePath, "create");
        return Result.Success(new RedirectLocation(targetPath));
    }

    public Task<Result<bool>> Delete(string source, CancellationToken ct) =>
        ContentRules.Execute(work, async token =>
        {
            if (!CanonicalPath(source)) return Result.Failure<bool>(ContentRules.Bad("sourcePath"));
            var graph = await graphStore.RedirectsAsync(token);
            var next = Copy(graph);
            if (!next.Remove(source)) return Result.Failure<bool>(ContentRules.Missing);
            await Apply(graph, next, token);
            Audit(source, "delete");
            return Result.Success(true);
        }, ct);

    internal async Task Change(string? previous, string destination, CancellationToken ct)
    {
        var graph = await graphStore.RedirectsAsync(ct);
        var next = TaxonomyRules.Redirects(graph, previous, destination);
        await Apply(graph, next, ct);
    }

    private async Task Apply(IReadOnlyDictionary<string, string> graph, Dictionary<string, string> next, CancellationToken ct)
    {
        if (next.Any(x => x.Key == x.Value || next.ContainsKey(x.Value)))
            throw new ContentWriteException(ContentRules.RedirectConflict);
        await graphStore.SaveRedirectsAsync(graph, next, ct);
        if (db.RedirectMutationTransaction == db.Database.CurrentTransaction?.TransactionId)
            Invalidate(["redirects"]);
    }

    internal void Invalidate(IEnumerable<string> tags)
    {
        var distinct = tags.Where(x => !string.IsNullOrWhiteSpace(x))
            .Distinct(StringComparer.Ordinal)
            .Order(StringComparer.Ordinal)
            .ToArray();
        foreach (var batch in distinct.Chunk(200))
            outbox.Enqueue(StorefrontInvalidate.Message, JsonSerializer.Serialize(new StorefrontInvalidate(batch)));
    }

    internal Task<bool> IsLivePublicPathAsync(string path, bool protect, CancellationToken ct) => PublicPath(path, protect, ct);

    private void Audit(string source, string action) => db.Add(new AuditLog
    {
        Id = Guid.CreateVersion7(),
        EntityType = "content.redirects",
        EntityKey = source,
        Action = action,
        ActorId = actor.ActorId,
        ActorType = actor.ActorType,
        OccurredAt = clock.UtcNow.UtcDateTime,
        Changes = "{}"
    });

    private static Dictionary<string, string> Copy(IReadOnlyDictionary<string, string> values) => new(values, StringComparer.Ordinal);

    private async Task<bool> PublicPath(string path, bool protect, CancellationToken ct)
    {
        if (LiveRoots.Contains(path)) return true;
        if (!CanonicalPath(path)) return false;

        var tokens = path[1..].Split('/');
        string sql;
        if (tokens is ["danh-muc", _])
        {
            sql = """
                SELECT 1 AS "Value" FROM catalog.categories c
                WHERE c.slug = @slug AND c.status = 'visible'
                  AND (c.parent_id IS NULL OR EXISTS (
                    SELECT 1 FROM catalog.categories p
                    WHERE p.id = c.parent_id AND p.status = 'visible'
                      AND (p.parent_id IS NULL OR EXISTS (
                        SELECT 1 FROM catalog.categories gp
                        WHERE gp.id = p.parent_id AND gp.status = 'visible' AND gp.parent_id IS NULL
                      ))
                  ))
                """ + (protect ? " FOR SHARE NOWAIT" : "");
        }
        else
        {
            var route = tokens switch
            {
                ["kien-thuc", "chuyen-muc", _] => ("content.article_categories", "true"),
                ["kien-thuc", _] => ("content.articles", "status = 'published'"),
                ["trang", _] => ("content.pages", "status = 'published'"),
                ["chu-de", _] => ("content.landing_pages", "status = 'published'"),
                ["tac-gia", _] => ("content.authors", "status = 'published'"),
                ["san-pham", _] => ("catalog.products", "status = 'active'"),
                ["bo-suu-tap", _] => ("catalog.collections", "status = 'visible'"),
                ["chat-lieu", _] => ("catalog.materials", "status = 'published'"),
                ["nghe-nhan", _] => ("catalog.artisans", "status = 'published'"),
                _ => (null, null)
            };
            if (route.Item1 is null) return false;
            sql = $"SELECT 1 AS \"Value\" FROM {route.Item1} WHERE slug = @slug AND {route.Item2}" +
                (protect ? " FOR SHARE NOWAIT" : "");
        }
        try
        {
            var rows = await db.Database.SqlQueryRaw<int>(sql, new NpgsqlParameter("slug", tokens[^1])).ToArrayAsync(ct);
            return rows.Length == 1;
        }
        catch (Exception ex) when (ContentRules.Postgres(ex)?.SqlState == PostgresErrorCodes.LockNotAvailable)
        {
            throw new ContentWriteException(ContentRules.Stale);
        }
    }
}
