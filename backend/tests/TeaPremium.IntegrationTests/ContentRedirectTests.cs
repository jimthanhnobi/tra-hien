using System.Data.Common;
using System.Net;
using System.Net.Http.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.DependencyInjection;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Time;
using TeaPremium.Infrastructure.Content;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.IntegrationTests;

public sealed class ContentRedirectTests(PlatformDatabaseFixture fixture) : IClassFixture<PlatformDatabaseFixture>
{
    private const string Admin = "/api/v1/admin";
    private const string Lookup = "/api/v1/store/redirects?path=";

    [Fact]
    public async Task GraphRejectsInvalidOrLiveRedirectPathsAndInvalidatesWarmHitsAndMisses()
    {
        await using var app = await P009Harness.CreateAsync(fixture, services =>
            services.AddHostedService(p => p.GetRequiredService<RedirectHits>()));
        await app.LoginAsync();
        await LookupAt(app, "/kien-thuc/chuyen-muc/second", null);
        var row = await Send<NamedContent>(app, HttpMethod.Post, "/article-categories", new { name = "Test", slug = "first" }, HttpStatusCode.Created);
        await Redirect(app, "/first-alias", "/kien-thuc/chuyen-muc/first", HttpStatusCode.OK);
        await LookupAt(app, "/first-alias", "/kien-thuc/chuyen-muc/first");
        await Redirect(app, "/cycle", "/cycle", HttpStatusCode.Conflict);
        await Redirect(app, "/chain", "/first-alias", HttpStatusCode.BadRequest);
        await Redirect(app, "/kien-thuc", "/kien-thuc/chuyen-muc/first", HttpStatusCode.Conflict);
        await Redirect(app, "/missing", "/khong-co", HttpStatusCode.BadRequest);
        await Redirect(app, "/invalid", "//example.invalid", HttpStatusCode.BadRequest);
        await Redirect(app, "/invalid", "/%2f", HttpStatusCode.BadRequest);
        await LookupAt(app, "/kien-thuc/chuyen-muc/first", null);
        var updated = await Send<NamedContent>(app, HttpMethod.Patch, $"/article-categories/{row.Id}",
            new { row.Name, slug = "second", row.RowVersion });
        await LookupAt(app, "/first-alias", "/kien-thuc/chuyen-muc/second");
        await LookupAt(app, "/kien-thuc/chuyen-muc/first", "/kien-thuc/chuyen-muc/second");
        await LookupAt(app, "/kien-thuc/chuyen-muc/second", null);
        await using var db = app.OwnerContext();
        var counted = false;
        for (var i = 0; i < 120 && !counted; i++)
        {
            counted = await db.Set<Redirect>().AnyAsync(x => x.SourcePath == "/first-alias" && x.HitCount > 0);
            if (!counted) await Task.Delay(20);
        }
        Assert.True(counted);
        using var deleted = await app.MutateAsync(HttpMethod.Delete, Admin + "/redirects/first-alias", new { });
        Assert.Equal(HttpStatusCode.NoContent, deleted.StatusCode);
        await LookupAt(app, "/first-alias", null);
        using var stale = await app.MutateAsync(HttpMethod.Patch, Admin + $"/article-categories/{row.Id}",
            new { row.Name, slug = "third", row.RowVersion });
        Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
        Assert.NotEqual(row.RowVersion, updated.RowVersion);
    }

    [Fact]
    public async Task CachedRedirectHitsAndMissesExpireAtFiveMinutes()
    {
        var start = new DateTimeOffset(2026, 12, 3, 8, 0, 0, TimeSpan.Zero);
        var clock = new ManualNotificationClock(start);
        await using var app = await P009Harness.CreateAsync(fixture, services => services.AddSingleton<IClock>(clock));
        await app.ExecuteAsync("""
INSERT INTO content.redirects(source_path,target_path) VALUES ('/ttl-hit','/kien-thuc');
""");
        await LookupAt(app, "/ttl-hit", "/kien-thuc");
        await LookupAt(app, "/ttl-miss", null);

        // Raw fixture SQL bypasses the writer so only expiration can refresh the cached results.
        await app.ExecuteAsync("""
DELETE FROM content.redirects WHERE source_path='/ttl-hit';
INSERT INTO content.redirects(source_path,target_path) VALUES ('/ttl-miss','/kien-thuc');
""");
        clock.SetUtc(start.AddMinutes(5).AddTicks(-1));
        await LookupAt(app, "/ttl-hit", "/kien-thuc");
        await LookupAt(app, "/ttl-miss", null);

        clock.SetUtc(start.AddMinutes(5));
        await LookupAt(app, "/ttl-hit", null);
        await LookupAt(app, "/ttl-miss", "/kien-thuc");
    }

    [Fact]
    public async Task CatalogAndContentShareTheGraphLockAndRollbackRestoresGraphAndCache()
    {
        var gate = new GraphGate();
        await using var app = await P009Harness.CreateAsync(fixture, services =>
            services.AddDbContext<AppDbContext>(options => options.AddInterceptors(gate)));
        await app.LoginAsync();
        var category = await Send<NamedContent>(app, HttpMethod.Post, "/article-categories", new { name = "Test", slug = "old" }, HttpStatusCode.Created);
        var material = await Send<CatalogView>(app, HttpMethod.Post, "/materials", new { name = "Test", slug = "old", kind = "clay" }, HttpStatusCode.Created);
        var published = await Send<CatalogPublication>(app, HttpMethod.Post, $"/materials/{material.Id}/publish", new { material.RowVersion });
        await Redirect(app, "/warm", "/kien-thuc/chuyen-muc/old", HttpStatusCode.OK);
        await LookupAt(app, "/warm", "/kien-thuc/chuyen-muc/old");
        await LookupAt(app, "/chat-lieu/old", null);
        await app.ExecuteAsync("""
CREATE FUNCTION content.reject_fixture_route() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN IF NEW.source_path = '/kien-thuc/chuyen-muc/old' THEN RAISE EXCEPTION 'fixture failure'; END IF; RETURN NEW; END $$;
CREATE TRIGGER reject_fixture_route BEFORE INSERT ON content.redirects FOR EACH ROW EXECUTE FUNCTION content.reject_fixture_route();
""");
        gate.Enabled = true;
        var first = app.MutateAsync(HttpMethod.Patch, Admin + $"/article-categories/{category.Id}", new { category.Name, slug = "new", category.RowVersion });
        Task<HttpResponseMessage>? second = null;
        var waited = false;
        try
        {
            await gate.Captured.Task.WaitAsync(TimeSpan.FromSeconds(10));
            second = app.MutateAsync(HttpMethod.Patch, Admin + $"/materials/{material.Id}", new { slug = "new", published.RowVersion });
            await using var db = app.OwnerContext();
            for (var i = 0; i < 300 && !waited; i++)
            {
                waited = await db.Database.SqlQueryRaw<bool>("""
SELECT EXISTS(SELECT FROM pg_locks WHERE NOT granted AND locktype='advisory' AND classid=8104 AND objid=100
AND objsubid=2 AND database=(SELECT oid FROM pg_database WHERE datname=current_database())) AS "Value"
""").SingleAsync();
                if (!waited) await Task.Delay(20);
            }
        }
        finally { gate.Release.TrySetResult(); }
        using var failed = await first.WaitAsync(TimeSpan.FromSeconds(10));
        using var committed = await (second ?? throw new InvalidOperationException()).WaitAsync(TimeSpan.FromSeconds(10));
        Assert.True(waited);
        Assert.Equal(HttpStatusCode.InternalServerError, failed.StatusCode);
        Assert.Equal(HttpStatusCode.OK, committed.StatusCode);
        await LookupAt(app, "/warm", "/kien-thuc/chuyen-muc/old");
        await LookupAt(app, "/chat-lieu/old", "/chat-lieu/new");
        await using var check = app.OwnerContext();
        Assert.False(await check.Set<Redirect>().AnyAsync(x => x.SourcePath == "/kien-thuc/chuyen-muc/old"));
        var graph = await check.Set<Redirect>().ToDictionaryAsync(x => x.SourcePath, x => x.TargetPath);
        Assert.All(graph, x => Assert.False(graph.ContainsKey(x.Value)));
        Assert.Equal(category.RowVersion, (await app.Client.GetFromJsonAsync<NamedContent>(Admin + $"/article-categories/{category.Id}"))!.RowVersion);
    }

    private static async Task Redirect(P009Harness app, string source, string target, HttpStatusCode status)
    {
        using var response = await app.MutateAsync(HttpMethod.Post, Admin + "/redirects", new RedirectRequest(source, target));
        Assert.True(response.StatusCode == status, $"{source}: {(int)response.StatusCode} {await response.Content.ReadAsStringAsync()}");
    }

    private static async Task LookupAt(P009Harness app, string path, string? target)
    {
        using var response = await app.Client.GetAsync(Lookup + Uri.EscapeDataString(path));
        Assert.Equal(target is null ? HttpStatusCode.NotFound : HttpStatusCode.OK, response.StatusCode);
        if (target is not null) Assert.Equal(target, (await response.Content.ReadFromJsonAsync<RedirectLocation>())!.TargetPath);
    }

    private static async Task<T> Send<T>(P009Harness app, HttpMethod method, string path, object body, HttpStatusCode status = HttpStatusCode.OK)
    {
        using var result = await app.MutateAsync(method, Admin + path, body);
        Assert.True(result.StatusCode == status, $"{path} {(int)result.StatusCode}: {await result.Content.ReadAsStringAsync()}");
        return (await result.Content.ReadFromJsonAsync<T>())!;
    }

    private sealed class GraphGate : DbCommandInterceptor
    {
        public bool Enabled { get; set; }
        private int _gated;
        public TaskCompletionSource Captured { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource Release { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);

        public override async ValueTask<DbDataReader> ReaderExecutedAsync(DbCommand command, CommandExecutedEventData eventData,
            DbDataReader result, CancellationToken ct = default)
        {
            if (Enabled && command.CommandText.Contains("FROM content.redirects", StringComparison.Ordinal) &&
                command.CommandText.Contains("target_path", StringComparison.Ordinal) && Interlocked.Exchange(ref _gated, 1) == 0)
            {
                Captured.TrySetResult();
                await Release.Task.WaitAsync(ct);
            }
            return result;
        }
    }
}
