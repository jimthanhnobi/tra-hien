using System.Collections.Concurrent;
using System.Data.Common;
using System.Net;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using TeaPremium.Application.Media;
using TeaPremium.Application.Time;
using TeaPremium.Infrastructure.Media;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.IntegrationTests;

public sealed record TestAppScopeOptions(
    IClock? Clock = null,
    TimeProvider? TimeProvider = null,
    ILoggerProvider? LoggerProvider = null,
    IMediaStorage? MediaStorage = null,
    MediaStorageOptions? MediaOptions = null,
    IReadOnlyList<IInterceptor>? DbInterceptors = null,
    IDictionary<string, string?>? ConfigOverrides = null);

internal sealed class TestAppScope
{
    private static int _ipSequence;

    public string Id { get; } = Guid.NewGuid().ToString("N");
    public string RuntimeConnection { get; }
    public IPAddress SyntheticIp { get; }
    public FakeMediaStorage FakeMedia { get; } = new();
    public ConcurrentDictionary<string, string?> Values { get; }
    public IConfigurationRoot Configuration { get; }
    public IClock? ClockOverride { get; }
    public TimeProvider? TimeProviderOverride { get; }
    public ILoggerProvider? LoggerProviderOverride { get; }
    public IMediaStorage? MediaStorageOverride { get; }
    public MediaStorageOptions? MediaOptionsOverride { get; }
    public IReadOnlyList<IInterceptor>? DbInterceptors { get; }

    public TestAppScope(string runtimeConnection, IDictionary<string, string?> initialConfig, TestAppScopeOptions? options = null)
    {
        RuntimeConnection = runtimeConnection;
        var seq = Interlocked.Increment(ref _ipSequence) - 1;
        var last = (seq % 254) + 1;
        var high = seq / 254;
        SyntheticIp = new IPAddress([10, (byte)((high >> 8) & 0xFF), (byte)(high & 0xFF), (byte)last]);
        Values = new ConcurrentDictionary<string, string?>(initialConfig, StringComparer.OrdinalIgnoreCase);
        if (options?.ConfigOverrides is not null)
        {
            foreach (var (key, value) in options.ConfigOverrides)
                Values[key] = value;
        }
        Configuration = new ConfigurationBuilder()
            .Add(new DictionaryConfigurationSource(Values))
            .Build();
        ClockOverride = options?.Clock;
        TimeProviderOverride = options?.TimeProvider;
        LoggerProviderOverride = options?.LoggerProvider;
        MediaStorageOverride = options?.MediaStorage;
        MediaOptionsOverride = options?.MediaOptions;
        DbInterceptors = options?.DbInterceptors;
    }
}

public sealed class TestAppHost : IAsyncDisposable
{
    private readonly WebApplicationFactory<Program>? _ownedFactory;
    private readonly SharedTestAppHost? _sharedHost;
    private readonly TestAppScope? _scope;
    private readonly IServiceProvider _services;

    internal TestAppHost(WebApplicationFactory<Program> ownedFactory)
    {
        _ownedFactory = ownedFactory;
        _services = ownedFactory.Services;
    }

    internal TestAppHost(SharedTestAppHost sharedHost, TestAppScope scope)
    {
        _sharedHost = sharedHost;
        _scope = scope;
        _services = new ScopedTestServiceProvider(sharedHost.Factory.Services, scope);
    }

    public IServiceProvider Services => _services;

    public HttpClient CreateClient(WebApplicationFactoryClientOptions? options = null)
    {
        if (_ownedFactory is not null)
            return options is null ? _ownedFactory.CreateClient() : _ownedFactory.CreateClient(options);

        var client = options is null
            ? _sharedHost!.Factory.CreateClient()
            : _sharedHost!.Factory.CreateClient(options);
        client.DefaultRequestHeaders.Add(SharedTestAppHost.ScopeHeader, _scope!.Id);
        return client;
    }

    public async ValueTask DisposeAsync()
    {
        if (_ownedFactory is not null)
            await _ownedFactory.DisposeAsync();
        else if (_sharedHost is not null && _scope is not null)
            _sharedHost.Unregister(_scope.Id);
    }
}

internal sealed class SharedTestAppHost
{
    internal const string ScopeHeader = "X-TeaPremium-Test-Scope";
    internal static readonly AsyncLocal<TestAppScope?> CurrentScope = new();

    private readonly ConcurrentDictionary<string, TestAppScope> _scopes = new(StringComparer.Ordinal);
    private readonly DelegatingCommandInterceptor _commandInterceptor = new();
    private readonly DelegatingTransactionInterceptor _transactionInterceptor = new();

    public WebApplicationFactory<Program> Factory { get; }

    public SharedTestAppHost(SharedPostgresServer server, string keyringRuntimeConnection)
    {
        Factory = new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment("Test");
            builder.ConfigureAppConfiguration((_, configuration) =>
            {
                configuration.AddInMemoryCollection(new Dictionary<string, string?>
                {
                    ["ConnectionStrings:Default"] = keyringRuntimeConnection,
                    ["Iam:KeyCertificatePath"] = server.CertificatePath
                });
                configuration.Add(new AsyncLocalScopeConfigurationSource());
            });
            builder.ConfigureLogging(logging =>
            {
                logging.AddProvider(new AsyncLocalLoggerProvider());
            });
            builder.ConfigureServices(services =>
            {
                services.RemoveAll<IHostedService>();
                services.Configure<PasswordHasherOptions>(o => o.IterationCount = 1_000);
                services.RemoveAll<IClock>();
                services.RemoveAll<TimeProvider>();
                services.AddSingleton<TimeProvider, AsyncLocalTimeProvider>();
                services.AddSingleton<IClock, AsyncLocalClock>();
                services.AddSingleton<IStartupFilter>(new ScopeMiddlewareFilter(_scopes));
                services.AddDbContext<AppDbContext>(options =>
                {
                    var connectionString = CurrentScope.Value?.RuntimeConnection ?? keyringRuntimeConnection;
                    options.UseNpgsql(connectionString);
                    options.UseModel(SharedPostgresServer.SharedModel);
                    options.AddInterceptors(_commandInterceptor, _transactionInterceptor);
                });
                services.RemoveAll<MediaStorageOptions>();
                services.RemoveAll<IMediaStorage>();
                services.RemoveAll<IMediaContentValidator>();
                services.AddScoped(provider =>
                {
                    if (CurrentScope.Value?.MediaOptionsOverride is { } overrideOptions)
                        return overrideOptions;
                    var options = new MediaStorageOptions();
                    provider.GetRequiredService<IConfiguration>().GetSection("MediaStorage").Bind(options);
                    return options;
                });
                services.AddScoped<IMediaStorage>(provider =>
                {
                    if (CurrentScope.Value?.MediaStorageOverride is { } overrideStorage)
                        return overrideStorage;
                    var options = provider.GetRequiredService<MediaStorageOptions>();
                    if (options.Provider == "Fake")
                        return CurrentScope.Value?.FakeMedia ?? provider.GetRequiredService<FakeMediaStorage>();
                    if (options.Provider != "R2") throw new MediaStorageException();
                    options.Validate(false);
                    return new R2MediaStorage(options);
                });
                services.AddScoped<IMediaContentValidator, FfmpegContentValidator>();
                services.AddDataProtection().SetApplicationName("teapremium").PersistKeysToDbContext<AppDbContext>()
                    .ProtectKeysWithCertificate(server.Certificate);
            });
        });

        // Warm up host & Data Protection keyring once.
        _ = Factory.Server;
    }

    public TestAppHost Register(TestAppScope scope)
    {
        _scopes[scope.Id] = scope;
        return new TestAppHost(this, scope);
    }

    public void Unregister(string id) => _scopes.TryRemove(id, out _);

    private sealed class AsyncLocalClock : IClock
    {
        public DateTimeOffset UtcNow =>
            CurrentScope.Value?.ClockOverride?.UtcNow
            ?? CurrentScope.Value?.TimeProviderOverride?.GetUtcNow()
            ?? DateTimeOffset.UtcNow;
    }

    private sealed class AsyncLocalTimeProvider : TimeProvider
    {
        private static TimeProvider Active => CurrentScope.Value?.TimeProviderOverride ?? System;
        public override DateTimeOffset GetUtcNow() => CurrentScope.Value?.ClockOverride?.UtcNow ?? Active.GetUtcNow();
        public override TimeZoneInfo LocalTimeZone => Active.LocalTimeZone;
        public override long GetTimestamp() => Active.GetTimestamp();
        public override long TimestampFrequency => Active.TimestampFrequency;
        public override ITimer CreateTimer(TimerCallback callback, object? state, TimeSpan dueTime, TimeSpan period) =>
            Active.CreateTimer(callback, state, dueTime, period);
    }

    private sealed class AsyncLocalLoggerProvider : ILoggerProvider
    {
        public ILogger CreateLogger(string categoryName) => new AsyncLocalLogger(categoryName);
        public void Dispose() { }

        private sealed class AsyncLocalLogger(string categoryName) : ILogger
        {
            public IDisposable? BeginScope<TState>(TState state) where TState : notnull =>
                CurrentScope.Value?.LoggerProviderOverride?.CreateLogger(categoryName).BeginScope(state);

            public bool IsEnabled(LogLevel logLevel) =>
                CurrentScope.Value?.LoggerProviderOverride?.CreateLogger(categoryName).IsEnabled(logLevel) ?? false;

            public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter) =>
                CurrentScope.Value?.LoggerProviderOverride?.CreateLogger(categoryName).Log(logLevel, eventId, state, exception, formatter);
        }
    }

    private sealed class DelegatingCommandInterceptor : DbCommandInterceptor
    {
        private static IReadOnlyList<IInterceptor>? Active => CurrentScope.Value?.DbInterceptors;

        public override InterceptionResult<DbDataReader> ReaderExecuting(DbCommand command, CommandEventData eventData, InterceptionResult<DbDataReader> result)
        {
            if (Active is not { Count: > 0 } list) return result;
            foreach (var item in list)
                if (item is IDbCommandInterceptor interceptor) result = interceptor.ReaderExecuting(command, eventData, result);
            return result;
        }

        public override async ValueTask<InterceptionResult<DbDataReader>> ReaderExecutingAsync(DbCommand command, CommandEventData eventData, InterceptionResult<DbDataReader> result, CancellationToken cancellationToken = default)
        {
            if (Active is not { Count: > 0 } list) return result;
            foreach (var item in list)
                if (item is IDbCommandInterceptor interceptor) result = await interceptor.ReaderExecutingAsync(command, eventData, result, cancellationToken);
            return result;
        }

        public override DbDataReader ReaderExecuted(DbCommand command, CommandExecutedEventData eventData, DbDataReader result)
        {
            if (Active is not { Count: > 0 } list) return result;
            foreach (var item in list)
                if (item is IDbCommandInterceptor interceptor) result = interceptor.ReaderExecuted(command, eventData, result);
            return result;
        }

        public override async ValueTask<DbDataReader> ReaderExecutedAsync(DbCommand command, CommandExecutedEventData eventData, DbDataReader result, CancellationToken cancellationToken = default)
        {
            if (Active is not { Count: > 0 } list) return result;
            foreach (var item in list)
                if (item is IDbCommandInterceptor interceptor) result = await interceptor.ReaderExecutedAsync(command, eventData, result, cancellationToken);
            return result;
        }

        public override InterceptionResult<int> NonQueryExecuting(DbCommand command, CommandEventData eventData, InterceptionResult<int> result)
        {
            if (Active is not { Count: > 0 } list) return result;
            foreach (var item in list)
                if (item is IDbCommandInterceptor interceptor) result = interceptor.NonQueryExecuting(command, eventData, result);
            return result;
        }

        public override async ValueTask<InterceptionResult<int>> NonQueryExecutingAsync(DbCommand command, CommandEventData eventData, InterceptionResult<int> result, CancellationToken cancellationToken = default)
        {
            if (Active is not { Count: > 0 } list) return result;
            foreach (var item in list)
                if (item is IDbCommandInterceptor interceptor) result = await interceptor.NonQueryExecutingAsync(command, eventData, result, cancellationToken);
            return result;
        }

        public override int NonQueryExecuted(DbCommand command, CommandExecutedEventData eventData, int result)
        {
            if (Active is not { Count: > 0 } list) return result;
            foreach (var item in list)
                if (item is IDbCommandInterceptor interceptor) result = interceptor.NonQueryExecuted(command, eventData, result);
            return result;
        }

        public override async ValueTask<int> NonQueryExecutedAsync(DbCommand command, CommandExecutedEventData eventData, int result, CancellationToken cancellationToken = default)
        {
            if (Active is not { Count: > 0 } list) return result;
            foreach (var item in list)
                if (item is IDbCommandInterceptor interceptor) result = await interceptor.NonQueryExecutedAsync(command, eventData, result, cancellationToken);
            return result;
        }

        public override InterceptionResult<object> ScalarExecuting(DbCommand command, CommandEventData eventData, InterceptionResult<object> result)
        {
            if (Active is not { Count: > 0 } list) return result;
            foreach (var item in list)
                if (item is IDbCommandInterceptor interceptor) result = interceptor.ScalarExecuting(command, eventData, result);
            return result;
        }

        public override async ValueTask<InterceptionResult<object>> ScalarExecutingAsync(DbCommand command, CommandEventData eventData, InterceptionResult<object> result, CancellationToken cancellationToken = default)
        {
            if (Active is not { Count: > 0 } list) return result;
            foreach (var item in list)
                if (item is IDbCommandInterceptor interceptor) result = await interceptor.ScalarExecutingAsync(command, eventData, result, cancellationToken);
            return result;
        }

        public override object? ScalarExecuted(DbCommand command, CommandExecutedEventData eventData, object? result)
        {
            if (Active is not { Count: > 0 } list) return result;
            foreach (var item in list)
                if (item is IDbCommandInterceptor interceptor) result = interceptor.ScalarExecuted(command, eventData, result);
            return result;
        }

        public override async ValueTask<object?> ScalarExecutedAsync(DbCommand command, CommandExecutedEventData eventData, object? result, CancellationToken cancellationToken = default)
        {
            if (Active is not { Count: > 0 } list) return result;
            foreach (var item in list)
                if (item is IDbCommandInterceptor interceptor) result = await interceptor.ScalarExecutedAsync(command, eventData, result, cancellationToken);
            return result;
        }

        public override void CommandFailed(DbCommand command, CommandErrorEventData eventData)
        {
            if (Active is not { Count: > 0 } list) return;
            foreach (var item in list)
                if (item is IDbCommandInterceptor interceptor) interceptor.CommandFailed(command, eventData);
        }

        public override async Task CommandFailedAsync(DbCommand command, CommandErrorEventData eventData, CancellationToken cancellationToken = default)
        {
            if (Active is not { Count: > 0 } list) return;
            foreach (var item in list)
                if (item is IDbCommandInterceptor interceptor) await interceptor.CommandFailedAsync(command, eventData, cancellationToken);
        }
    }

    private sealed class DelegatingTransactionInterceptor : DbTransactionInterceptor
    {
        private static IReadOnlyList<IInterceptor>? Active => CurrentScope.Value?.DbInterceptors;

        public override InterceptionResult<DbTransaction> TransactionStarting(DbConnection connection, TransactionStartingEventData eventData, InterceptionResult<DbTransaction> result)
        {
            if (Active is not { Count: > 0 } list) return result;
            foreach (var item in list)
                if (item is IDbTransactionInterceptor interceptor) result = interceptor.TransactionStarting(connection, eventData, result);
            return result;
        }

        public override async ValueTask<InterceptionResult<DbTransaction>> TransactionStartingAsync(DbConnection connection, TransactionStartingEventData eventData, InterceptionResult<DbTransaction> result, CancellationToken cancellationToken = default)
        {
            if (Active is not { Count: > 0 } list) return result;
            foreach (var item in list)
                if (item is IDbTransactionInterceptor interceptor) result = await interceptor.TransactionStartingAsync(connection, eventData, result, cancellationToken);
            return result;
        }

        public override DbTransaction TransactionStarted(DbConnection connection, TransactionEndEventData eventData, DbTransaction result)
        {
            if (Active is not { Count: > 0 } list) return result;
            foreach (var item in list)
                if (item is IDbTransactionInterceptor interceptor) result = interceptor.TransactionStarted(connection, eventData, result);
            return result;
        }

        public override async ValueTask<DbTransaction> TransactionStartedAsync(DbConnection connection, TransactionEndEventData eventData, DbTransaction result, CancellationToken cancellationToken = default)
        {
            if (Active is not { Count: > 0 } list) return result;
            foreach (var item in list)
                if (item is IDbTransactionInterceptor interceptor) result = await interceptor.TransactionStartedAsync(connection, eventData, result, cancellationToken);
            return result;
        }

        public override InterceptionResult TransactionCommitting(DbTransaction transaction, TransactionEventData eventData, InterceptionResult result)
        {
            if (Active is not { Count: > 0 } list) return result;
            foreach (var item in list)
                if (item is IDbTransactionInterceptor interceptor) result = interceptor.TransactionCommitting(transaction, eventData, result);
            return result;
        }

        public override async ValueTask<InterceptionResult> TransactionCommittingAsync(DbTransaction transaction, TransactionEventData eventData, InterceptionResult result, CancellationToken cancellationToken = default)
        {
            if (Active is not { Count: > 0 } list) return result;
            foreach (var item in list)
                if (item is IDbTransactionInterceptor interceptor) result = await interceptor.TransactionCommittingAsync(transaction, eventData, result, cancellationToken);
            return result;
        }

        public override void TransactionCommitted(DbTransaction transaction, TransactionEndEventData eventData)
        {
            if (Active is not { Count: > 0 } list) return;
            foreach (var item in list)
                if (item is IDbTransactionInterceptor interceptor) interceptor.TransactionCommitted(transaction, eventData);
        }

        public override async Task TransactionCommittedAsync(DbTransaction transaction, TransactionEndEventData eventData, CancellationToken cancellationToken = default)
        {
            if (Active is not { Count: > 0 } list) return;
            foreach (var item in list)
                if (item is IDbTransactionInterceptor interceptor) await interceptor.TransactionCommittedAsync(transaction, eventData, cancellationToken);
        }

        public override InterceptionResult TransactionRollingBack(DbTransaction transaction, TransactionEventData eventData, InterceptionResult result)
        {
            if (Active is not { Count: > 0 } list) return result;
            foreach (var item in list)
                if (item is IDbTransactionInterceptor interceptor) result = interceptor.TransactionRollingBack(transaction, eventData, result);
            return result;
        }

        public override async ValueTask<InterceptionResult> TransactionRollingBackAsync(DbTransaction transaction, TransactionEventData eventData, InterceptionResult result, CancellationToken cancellationToken = default)
        {
            if (Active is not { Count: > 0 } list) return result;
            foreach (var item in list)
                if (item is IDbTransactionInterceptor interceptor) result = await interceptor.TransactionRollingBackAsync(transaction, eventData, result, cancellationToken);
            return result;
        }

        public override void TransactionRolledBack(DbTransaction transaction, TransactionEndEventData eventData)
        {
            if (Active is not { Count: > 0 } list) return;
            foreach (var item in list)
                if (item is IDbTransactionInterceptor interceptor) interceptor.TransactionRolledBack(transaction, eventData);
        }

        public override async Task TransactionRolledBackAsync(DbTransaction transaction, TransactionEndEventData eventData, CancellationToken cancellationToken = default)
        {
            if (Active is not { Count: > 0 } list) return;
            foreach (var item in list)
                if (item is IDbTransactionInterceptor interceptor) await interceptor.TransactionRolledBackAsync(transaction, eventData, cancellationToken);
        }
    }

    private sealed class ScopeMiddlewareFilter(ConcurrentDictionary<string, TestAppScope> scopes) : IStartupFilter
    {
        public Action<IApplicationBuilder> Configure(Action<IApplicationBuilder> next) => app =>
        {
            app.Use(async (context, continuation) =>
            {
                if (context.Request.Headers.TryGetValue(ScopeHeader, out var values))
                {
                    var scopeId = values.ToString();
                    if (!scopes.TryGetValue(scopeId, out var scope))
                        throw new InvalidOperationException($"Unknown or disposed test scope '{scopeId}'.");
                    context.Request.Headers.Remove(ScopeHeader);
                    var previous = CurrentScope.Value;
                    CurrentScope.Value = scope;
                    context.Connection.RemoteIpAddress ??= scope.SyntheticIp;
                    try { await continuation(); }
                    finally { CurrentScope.Value = previous; }
                    return;
                }
                await continuation();
            });
            next(app);
        };
    }
}

internal sealed class ScopedTestServiceProvider(IServiceProvider inner, TestAppScope scope) : IServiceProvider
{
    private readonly Lazy<IConfiguration> _boundConfiguration = new(() =>
        new ConfigurationBuilder()
            .AddConfiguration(inner.GetRequiredService<IConfiguration>())
            .Add(new DictionaryConfigurationSource(scope.Values))
            .Build(),
        LazyThreadSafetyMode.ExecutionAndPublication);

    private readonly IClock _boundClock = new BoundScopeClock(scope);
    private readonly TimeProvider _boundTimeProvider = new BoundScopeTimeProvider(scope);

    public object? GetService(Type serviceType)
    {
        if (serviceType == typeof(IServiceScopeFactory))
            return new ScopedTestServiceScopeFactory(inner.GetRequiredService<IServiceScopeFactory>(), scope, this);
        if (serviceType == typeof(IConfiguration))
            return _boundConfiguration.Value;
        if (serviceType == typeof(IClock))
            return _boundClock;
        if (serviceType == typeof(TimeProvider))
            return _boundTimeProvider;

        var previous = SharedTestAppHost.CurrentScope.Value;
        SharedTestAppHost.CurrentScope.Value = scope;
        try { return inner.GetService(serviceType); }
        finally { SharedTestAppHost.CurrentScope.Value = previous; }
    }

    private sealed class BoundScopeClock(TestAppScope scope) : IClock
    {
        public DateTimeOffset UtcNow =>
            scope.ClockOverride?.UtcNow
            ?? scope.TimeProviderOverride?.GetUtcNow()
            ?? DateTimeOffset.UtcNow;
    }

    private sealed class BoundScopeTimeProvider(TestAppScope scope) : TimeProvider
    {
        private TimeProvider Active => scope.TimeProviderOverride ?? System;
        public override DateTimeOffset GetUtcNow() => scope.ClockOverride?.UtcNow ?? Active.GetUtcNow();
        public override TimeZoneInfo LocalTimeZone => Active.LocalTimeZone;
        public override long GetTimestamp() => Active.GetTimestamp();
        public override long TimestampFrequency => Active.TimestampFrequency;
        public override ITimer CreateTimer(TimerCallback callback, object? state, TimeSpan dueTime, TimeSpan period) =>
            Active.CreateTimer(callback, state, dueTime, period);
    }

    private sealed class ScopedTestServiceScopeFactory(IServiceScopeFactory innerFactory, TestAppScope scope, ScopedTestServiceProvider rootProvider) : IServiceScopeFactory
    {
        public IServiceScope CreateScope()
        {
            var previous = SharedTestAppHost.CurrentScope.Value;
            SharedTestAppHost.CurrentScope.Value = scope;
            var innerScope = innerFactory.CreateScope();
            return new ScopedTestServiceScope(innerScope, scope, rootProvider, previous);
        }
    }

    private sealed class ScopedTestServiceScope(IServiceScope innerScope, TestAppScope scope, ScopedTestServiceProvider rootProvider, TestAppScope? previous) : IServiceScope, IAsyncDisposable
    {
        public IServiceProvider ServiceProvider { get; } = new BoundServiceProvider(innerScope.ServiceProvider, scope, rootProvider);

        public void Dispose()
        {
            try { innerScope.Dispose(); }
            finally { SharedTestAppHost.CurrentScope.Value = previous; }
        }

        public ValueTask DisposeAsync()
        {
            try
            {
                if (innerScope is IAsyncDisposable asyncDisposable)
                    return asyncDisposable.DisposeAsync();
                innerScope.Dispose();
                return ValueTask.CompletedTask;
            }
            finally
            {
                SharedTestAppHost.CurrentScope.Value = previous;
            }
        }
    }

    private sealed class BoundServiceProvider(IServiceProvider inner, TestAppScope scope, ScopedTestServiceProvider rootProvider) : IServiceProvider
    {
        public object? GetService(Type serviceType)
        {
            if (serviceType == typeof(IConfiguration)) return rootProvider._boundConfiguration.Value;
            if (serviceType == typeof(IClock)) return rootProvider._boundClock;
            if (serviceType == typeof(TimeProvider)) return rootProvider._boundTimeProvider;
            SharedTestAppHost.CurrentScope.Value = scope;
            return inner.GetService(serviceType);
        }
    }
}

internal sealed class DictionaryConfigurationSource(ConcurrentDictionary<string, string?> values) : IConfigurationSource
{
    public IConfigurationProvider Build(IConfigurationBuilder builder) => new DictionaryConfigurationProvider(values);

    private sealed class DictionaryConfigurationProvider(ConcurrentDictionary<string, string?> values) : ConfigurationProvider
    {
        public override bool TryGet(string key, out string? value) => values.TryGetValue(key, out value);

        public override void Set(string key, string? value) => values[key] = value;

        public override IEnumerable<string> GetChildKeys(IEnumerable<string> earlierKeys, string? parentPath)
        {
            var prefix = parentPath is null ? string.Empty : parentPath + ConfigurationPath.KeyDelimiter;
            var results = new List<string>();
            foreach (var key in values.Keys)
            {
                if (key.Length > prefix.Length && key.StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
                {
                    var segment = Segment(key, prefix.Length);
                    results.Add(segment);
                }
            }
            results.AddRange(earlierKeys);
            results.Sort(ConfigurationKeyComparer.Instance);
            return results;
        }

        private static string Segment(string key, int prefixLength)
        {
            var indexOf = key.IndexOf(ConfigurationPath.KeyDelimiter, prefixLength, StringComparison.OrdinalIgnoreCase);
            return indexOf < 0 ? key[prefixLength..] : key[prefixLength..indexOf];
        }
    }
}

internal sealed class AsyncLocalScopeConfigurationSource : IConfigurationSource
{
    public IConfigurationProvider Build(IConfigurationBuilder builder) => new AsyncLocalScopeConfigurationProvider();

    private sealed class AsyncLocalScopeConfigurationProvider : ConfigurationProvider
    {
        public override bool TryGet(string key, out string? value)
        {
            var scope = SharedTestAppHost.CurrentScope.Value;
            if (scope is not null && scope.Values.TryGetValue(key, out value))
                return true;
            value = null;
            return false;
        }

        public override IEnumerable<string> GetChildKeys(IEnumerable<string> earlierKeys, string? parentPath)
        {
            var scope = SharedTestAppHost.CurrentScope.Value;
            if (scope is null) return earlierKeys;
            var prefix = parentPath is null ? string.Empty : parentPath + ConfigurationPath.KeyDelimiter;
            var results = new List<string>();
            foreach (var key in scope.Values.Keys)
            {
                if (key.Length > prefix.Length && key.StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
                {
                    var indexOf = key.IndexOf(ConfigurationPath.KeyDelimiter, prefix.Length, StringComparison.OrdinalIgnoreCase);
                    results.Add(indexOf < 0 ? key[prefix.Length..] : key[prefix.Length..indexOf]);
                }
            }
            results.AddRange(earlierKeys);
            results.Sort(ConfigurationKeyComparer.Instance);
            return results;
        }
    }
}
