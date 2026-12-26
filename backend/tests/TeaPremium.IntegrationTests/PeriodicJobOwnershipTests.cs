using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Npgsql;
using TeaPremium.Infrastructure.Diagnostics;
using TeaPremium.Infrastructure.Jobs;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.IntegrationTests;

// P0-06 / architecture 5.2, 5.5: a protected execution can never gain a second session/transaction.
public sealed class PeriodicJobOwnershipTests(PlatformDatabaseFixture fixture) : IClassFixture<PlatformDatabaseFixture>
{
    [Theory]
    [InlineData("close_reopen")]
    [InlineData("replacement_transaction")]
    [InlineData("reuse_transaction")]
    [InlineData("commit_transaction")]
    [InlineData("raw_sql_async")]
    [InlineData("raw_sql_sync")]
    [InlineData("raw_query")]
    [InlineData("execute_update")]
    [InlineData("execute_delete")]
    [InlineData("raw_transaction_control")]
    [InlineData("composed_raw_write")]
    public async Task UnsupportedOperationsPermanentlyRevokeWritesEvenIfCallbackSwallowsErrors(string operation)
    {
        var code = Guid.NewGuid().ToString("N");
        var connectionString = new NpgsqlConnectionStringBuilder(fixture.ConnectionString)
        {
            Multiplexing = false,
            NoResetOnClose = true,
            MaxPoolSize = 1,
            ApplicationName = code
        }.ConnectionString;
        var configuration = new ConfigurationBuilder().AddInMemoryCollection(
            new Dictionary<string, string?> { ["ConnectionStrings:Default"] = connectionString }).Build();
        using var provider = new ServiceCollection().AddPlatformPersistence(configuration).BuildServiceProvider();
        var attempts = 0;
        var ownerPid = 0;
        using var job = new TestJob(provider.GetRequiredService<IServiceScopeFactory>(), configuration, async (db, ct) =>
        {
            ownerPid = ((NpgsqlConnection)db.Database.GetDbConnection()).ProcessID;
            db.Provinces.Add(new Province { Code = code, Name = "must roll back" });
            await db.SaveChangesAsync(ct);
            switch (operation)
            {
                case "close_reopen":
                    // Simulate unexpected close of the actual PostgreSQL session.
                    await db.Database.GetDbConnection().CloseAsync();
                    await Assert.ThrowsAsync<InvalidOperationException>(() => db.Database.OpenConnectionAsync(ct));
                    break;
                case "replacement_transaction":
                    await db.Database.CurrentTransaction!.DisposeAsync();
                    await Assert.ThrowsAsync<InvalidOperationException>(() => db.Database.BeginTransactionAsync(ct));
                    break;
                case "reuse_transaction":
                    var original = db.Database.CurrentTransaction!.GetDbTransaction();
                    await db.Database.CurrentTransaction!.DisposeAsync();
                    await Assert.ThrowsAsync<InvalidOperationException>(() => db.Database.UseTransactionAsync(original, ct));
                    break;
                case "commit_transaction":
                    await Assert.ThrowsAsync<InvalidOperationException>(() => db.Database.CommitTransactionAsync(ct));
                    break;
                case "raw_sql_async":
                    await Assert.ThrowsAsync<InvalidOperationException>(() => db.Database.ExecuteSqlInterpolatedAsync(
                        $"INSERT INTO platform.provinces(code,name) VALUES ({code + "raw"}, 'private')", ct));
                    break;
                case "raw_sql_sync":
                    Assert.Throws<InvalidOperationException>(() => db.Database.ExecuteSqlInterpolated(
                        $"INSERT INTO platform.provinces(code,name) VALUES ({code + "raw"}, 'private')"));
                    break;
                case "raw_query":
                    await Assert.ThrowsAsync<InvalidOperationException>(() => db.Provinces
                        .FromSqlRaw("SELECT * FROM platform.provinces").ToListAsync(ct));
                    break;
                case "execute_update":
                    await Assert.ThrowsAsync<InvalidOperationException>(() => db.Provinces.Where(x => x.Code == code)
                        .ExecuteUpdateAsync(s => s.SetProperty(x => x.Name, "unsupported"), ct));
                    break;
                case "execute_delete":
                    await Assert.ThrowsAsync<InvalidOperationException>(() => db.Provinces.Where(x => x.Code == code)
                        .ExecuteDeleteAsync(ct));
                    break;
                case "raw_transaction_control":
                    await Assert.ThrowsAsync<InvalidOperationException>(() => db.Database.ExecuteSqlRawAsync("COMMIT", ct));
                    break;
                case "composed_raw_write":
                    // EF sends composed raw SQL as a subquery, and PostgreSQL refuses a write there.
                    await Assert.ThrowsAsync<PostgresException>(() => db.Database.SqlQuery<string>(
                        $"WITH w AS (INSERT INTO platform.provinces(code,name) VALUES ({code + "raw"}, 'private') RETURNING code) SELECT code AS \"Value\" FROM w")
                        .OrderBy(x => x).ToListAsync(ct));
                    break;
            }

            // Neither a caught exception nor a replacement EF transaction may restore Active.
            for (var attempt = 0; attempt < 5; attempt++)
            {
                await Assert.ThrowsAsync<InvalidOperationException>(() => db.SaveChangesAsync(ct));
                attempts++;
            }
            Assert.Throws<InvalidOperationException>(() => db.SaveChanges());
        });
        await Assert.ThrowsAnyAsync<Exception>(() => job.RunOnceAsync());
        Assert.Equal(5, attempts);
        await using var check = fixture.CreateContext();
        Assert.False(await check.Provinces.AnyAsync(x => x.Code == code || x.Code == code + "raw"));
        await using var pooled = new NpgsqlConnection(connectionString);
        await pooled.OpenAsync();
        await using var locks = new NpgsqlCommand(
            "SELECT count(*) FROM pg_locks WHERE locktype='advisory' AND granted AND pid=pg_backend_pid()", pooled);
        Assert.Equal(0L, await locks.ExecuteScalarAsync());
        if (operation == "close_reopen") Assert.NotEqual(ownerPid, pooled.ProcessID);
    }

    [Fact]
    public async Task GuardedTrackedWritesAndLinqCommandsCommitOnOriginalTransaction()
    {
        var configuration = new ConfigurationBuilder().AddInMemoryCollection(
            new Dictionary<string, string?> { ["ConnectionStrings:Default"] = fixture.ConnectionString }).Build();
        using var provider = new ServiceCollection().AddPlatformPersistence(configuration).BuildServiceProvider();
        var code = Guid.NewGuid().ToString("N");
        using var job = new TestJob(provider.GetRequiredService<IServiceScopeFactory>(), configuration, async (db, ct) =>
        {
            var session = ((NpgsqlConnection)db.Database.GetDbConnection()).ProcessID;
            db.Provinces.Add(new Province { Code = code, Name = "first" });
            await db.SaveChangesAsync(ct);
            var province = await db.Provinces.SingleAsync(x => x.Code == code, ct);
            province.Name = "updated";
            await db.SaveChangesAsync(ct);
            Assert.Equal("updated", await db.Provinces.AsNoTracking().Where(x => x.Code == code).Select(x => x.Name).SingleAsync(ct));
            Assert.Equal(session, ((NpgsqlConnection)db.Database.GetDbConnection()).ProcessID);
        });
        Assert.True(await job.RunOnceAsync());
        await using var check = fixture.CreateContext();
        Assert.Equal("updated", await check.Provinces.Where(x => x.Code == code).Select(x => x.Name).SingleAsync());
    }

    [Fact]
    public async Task ComposedRawReadIsAllowedAndARefusedCommandNamesItsReasonWithoutSqlOrData()
    {
        var configuration = new ConfigurationBuilder().AddInMemoryCollection(
            new Dictionary<string, string?> { ["ConnectionStrings:Default"] = fixture.ConnectionString }).Build();
        using var provider = new ServiceCollection().AddPlatformPersistence(configuration).BuildServiceProvider();
        var scopes = provider.GetRequiredService<IServiceScopeFactory>();
        string[] values = ["b", "a"];
        string[] read = [];
        using var allowed = new TestJob(scopes, configuration, async (db, ct) => read = await db.Database
            .SqlQuery<string>($"SELECT v AS \"Value\" FROM unnest({values}) v").OrderBy(x => x).ToArrayAsync(ct));
        Assert.True(await allowed.RunOnceAsync());
        Assert.Equal(["a", "b"], read);

        using var refused = new TestJob(scopes, configuration, (db, ct) => db.Database
            .SqlQuery<string>($"SELECT {"0901234567"} AS \"Value\"").ToListAsync(ct));
        var error = await Assert.ThrowsAsync<InvalidOperationException>(() => refused.RunOnceAsync());
        Assert.Equal("InvalidOperationException(job_guard:command_FromSqlQuery)", FailureKind.Of(error));
    }

    private sealed class TestJob(IServiceScopeFactory scopes, IConfiguration configuration,
        Func<AppDbContext, CancellationToken, Task> work)
        : PeriodicJob("P0_06_OwnershipBoundary", TimeSpan.FromMinutes(1), scopes, configuration,
            TimeProvider.System, NullLogger.Instance)
    {
        protected override Task ExecuteJobAsync(AppDbContext db, CancellationToken cancellationToken) => work(db, cancellationToken);
    }
}
