using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Npgsql;
using TeaPremium.Infrastructure.Jobs;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.IntegrationTests;

public sealed class RuntimeConnectionPoolTests(PlatformDatabaseFixture fixture) : IClassFixture<PlatformDatabaseFixture>
{
    private const string Installed = "Host=postgres;Port=5432;Database=teapremium;Username=tp_app;Password=synthetic";

    [Theory]
    [InlineData("", 40)]
    [InlineData(";Maximum Pool Size=12", 12)]
    [InlineData(";maximum pool size=12", 12)]
    [InlineData(";MaxPoolSize=12", 12)]
    [InlineData(";Maximum Pool Size=100", 100)]
    public void PoolIsLimitedUnlessTheConfigurationNamesASize(string option, int expected)
    {
        foreach (var production in new[] { true, false })
        {
            var actual = new NpgsqlConnectionStringBuilder(RuntimeConnectionString.Create(Installed + option, production));
            Assert.Equal(expected, actual.MaxPoolSize);
            Assert.Equal("synthetic", actual.Password);
            Assert.False(actual.Multiplexing);
        }
    }

    [Fact]
    public async Task RequestsAndPeriodicJobsShareOneLimitedPool()
    {
        var installed = new NpgsqlConnectionStringBuilder(fixture.ConnectionString)
        {
            ApplicationName = "pool-" + Guid.NewGuid().ToString("N"),
            Timeout = 2
        };
        installed.Remove("Maximum Pool Size");
        var configuration = new ConfigurationBuilder().AddInMemoryCollection(
            new Dictionary<string, string?> { ["ConnectionStrings:Default"] = installed.ConnectionString }).Build();
        await using var provider = new ServiceCollection().AddPlatformPersistence(configuration).BuildServiceProvider();
        using var job = new EmptyJob(provider.GetRequiredService<IServiceScopeFactory>(), configuration);
        var scopes = new List<AsyncServiceScope>();
        try
        {
            for (var index = 0; index < 40; index++)
            {
                scopes.Add(provider.CreateAsyncScope());
                await scopes[^1].ServiceProvider.GetRequiredService<AppDbContext>().Database.OpenConnectionAsync();
            }
            var error = await Assert.ThrowsAsync<NpgsqlException>(() => job.RunOnceAsync());
            Assert.Contains("pool", error.Message, StringComparison.OrdinalIgnoreCase);

            await scopes[^1].DisposeAsync();
            scopes.RemoveAt(scopes.Count - 1);
            Assert.True(await job.RunOnceAsync());
        }
        finally
        {
            foreach (var scope in scopes) await scope.DisposeAsync();
            await using var pool = new NpgsqlConnection(RuntimeConnectionString.Create(installed.ConnectionString, production: false));
            NpgsqlConnection.ClearPool(pool);
        }
    }

    private sealed class EmptyJob(IServiceScopeFactory scopes, IConfiguration configuration)
        : PeriodicJob("RuntimeConnectionPool", TimeSpan.FromMinutes(1), scopes, configuration, TimeProvider.System, NullLogger.Instance)
    {
        protected override Task ExecuteJobAsync(AppDbContext db, CancellationToken cancellationToken) => Task.CompletedTask;
    }
}
