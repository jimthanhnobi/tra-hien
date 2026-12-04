using System.Buffers.Binary;
using System.Data.Common;
using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Npgsql;
using TeaPremium.Application.Time;
using TeaPremium.Infrastructure.Jobs;
using TeaPremium.Infrastructure.Persistence;
using static TeaPremium.IntegrationTests.CustomersApiTests;
using static TeaPremium.IntegrationTests.OrderConcurrencyTests;
using static TeaPremium.IntegrationTests.PaymentRecordingAndIdempotencyTests;

namespace TeaPremium.IntegrationTests;

public sealed class PaymentReplayExpiryTests(PlatformDatabaseFixture fixture) : IClassFixture<PlatformDatabaseFixture>
{
    [Fact]
    public async Task CashPaymentWithLostResponseCannotRunAgainWhenReplayCrossesExpiryWhileWaiting()
    {
        var clock = new ManualNotificationClock(new(2026, 12, 4, 1, 0, 0, TimeSpan.Zero));
        var key = Guid.NewGuid();
        using var lost = new CancellationTokenSource();
        var fault = new LosePaymentResponse(key, lost);
        await using var app = await P009Harness.CreateAsync(fixture, services =>
        {
            services.RemoveAll<TimeProvider>();
            services.RemoveAll<IClock>();
            services.AddSingleton<TimeProvider>(clock);
            services.AddSingleton<IClock>(clock);
            services.AddDbContext<AppDbContext>(options => options.AddInterceptors(fault));
        });
        await app.LoginAsync();
        var (customer, _, variant, _) = await SeedProductVariantAndCustomerAsync(app, false, 10, 500_000, "replaycash");
        var order = await CreateAdminOrderAsync(app, customer, variant, overrideShippingFeeVnd: 0);
        var path = $"/api/v1/admin/orders/{order.Id}/payments";
        var payload = new { method = "cash", amountVnd = 100_000, receivedAt = clock.UtcNow };
        var before = await ReadEffects();

        using (var request = await PaymentRequest(replayOnly: false))
            await Assert.ThrowsAnyAsync<OperationCanceledException>(async () =>
            {
                using var response = await app.Client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, lost.Token);
            });
        Assert.True(fault.CommitObserved);
        var committed = await ReadEffects();
        Assert.Equal(before.Payments + 1, committed.Payments);
        Assert.Equal(before.Receipts + 1, committed.Receipts);
        string scope;
        DateTime createdAt;
        await using (var db = app.OwnerContext())
        {
            var receipt = await db.IdempotencyKeys.AsNoTracking().SingleAsync(x => x.Key == key);
            scope = receipt.Scope;
            createdAt = receipt.CreatedAt;
        }

        clock.Advance(TimeSpan.FromHours(48) - TimeSpan.FromSeconds(1));
        await app.LoginAsync(); // The original authentication cookie has expired as well.
        var afterLogin = await ReadEffects();
        Assert.Equal(committed with { Audits = afterLogin.Audits }, afterLogin);
        using var beforeBoundary = await Replay();
        Assert.Equal(HttpStatusCode.OK, beforeBoundary.StatusCode);
        clock.Advance(TimeSpan.FromSeconds(1));
        Assert.Equal(createdAt.AddHours(48), clock.UtcNow.UtcDateTime);
        using var atBoundary = await Replay();
        Assert.Equal(HttpStatusCode.OK, atBoundary.StatusCode);
        Assert.Equal(await beforeBoundary.Content.ReadAsByteArrayAsync(), await atBoundary.Content.ReadAsByteArrayAsync());
        Assert.Equal(afterLogin, await ReadEffects());

        // Start a separate attempt one second before expiry. Move the server
        // clock past expiry only once PostgreSQL confirms the replay is waiting.
        clock.SetUtc(clock.UtcNow.AddSeconds(-1));
        var advisoryKey = BinaryPrimitives.ReadInt64BigEndian(SHA256.HashData(
            Encoding.UTF8.GetBytes("TeaPremium.Idempotency:" + scope + key.ToString("D"))));
        await using var blocker = new NpgsqlConnection(app.RuntimeConnection);
        await blocker.OpenAsync();
        await using var transaction = await blocker.BeginTransactionAsync();
        await using var lockCommand = new NpgsqlCommand("SELECT pg_advisory_xact_lock(@key)", blocker, transaction);
        lockCommand.Parameters.AddWithValue("key", advisoryKey);
        await lockCommand.ExecuteNonQueryAsync();
        var pending = Replay();
        try
        {
            await using var observer = new NpgsqlConnection(app.RuntimeConnection);
            await observer.OpenAsync();
            await using var waiting = new NpgsqlCommand("""
                SELECT EXISTS (
                    SELECT 1 FROM pg_stat_activity WHERE datname = current_database()
                      AND wait_event = 'advisory' AND @blocker = ANY(pg_blocking_pids(pid)))
                """, observer);
            waiting.Parameters.AddWithValue("blocker", blocker.ProcessID);
            using var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(15));
            while (await waiting.ExecuteScalarAsync(deadline.Token) is not true)
            {
                Assert.False(pending.IsCompleted, "The replay must contend for the original advisory lock.");
                await Task.Delay(40, deadline.Token);
            }
            clock.Advance(TimeSpan.FromSeconds(2));
        }
        finally { await transaction.RollbackAsync(); }
        using var expired = await pending;
        // Assert on the real cash ledger before checking HTTP status. The old
        // implementation writes a second payment here, even with the same key.
        Assert.Equal(afterLogin, await ReadEffects());
        await AssertProblemAsync(expired, HttpStatusCode.Conflict, "idempotency_reconciliation_required");
        await using (var db = app.OwnerContext())
            Assert.Equal(createdAt, (await db.IdempotencyKeys.AsNoTracking().SingleAsync(x => x.Key == key)).CreatedAt);

        var purge = ActivatorUtilities.CreateInstance<PurgeIdempotencyKeys>(app.Factory.Services);
        Assert.True(await purge.RunOnceAsync());
        var purged = await ReadEffects();
        Assert.Equal(afterLogin with { Receipts = afterLogin.Receipts - 1 }, purged);
        using var missing = await Replay();
        await AssertProblemAsync(missing, HttpStatusCode.Conflict, "idempotency_reconciliation_required");
        Assert.Equal(purged, await ReadEffects());

        async Task<HttpRequestMessage> PaymentRequest(bool replayOnly)
        {
            var token = await GetCsrfTokenAsync(app.Client);
            var request = new HttpRequestMessage(HttpMethod.Post, path) { Content = JsonContent.Create(payload) };
            request.Headers.Add("X-CSRF-TOKEN", token);
            request.Headers.Add("Idempotency-Key", key.ToString("D"));
            if (replayOnly) request.Headers.Add("Idempotency-Mode", "replay-only");
            return request;
        }

        async Task<HttpResponseMessage> Replay()
        {
            using var request = await PaymentRequest(replayOnly: true);
            return await app.Client.SendAsync(request);
        }

        async Task<Effects> ReadEffects()
        {
            await using var db = app.OwnerContext();
            return new(await db.Set<Payment>().CountAsync(x => x.OrderId == order.Id),
                await db.AuditLogs.CountAsync(), await db.OutboxMessages.CountAsync(), await db.IdempotencyKeys.CountAsync());
        }
    }

    private sealed record Effects(int Payments, int Audits, int Outbox, int Receipts);

    private sealed class LosePaymentResponse(Guid key, CancellationTokenSource lost) : DbTransactionInterceptor
    {
        private DbTransaction? _paymentTransaction;

        public bool CommitObserved { get; private set; }

        public override ValueTask<InterceptionResult> TransactionCommittingAsync(DbTransaction transaction,
            TransactionEventData eventData, InterceptionResult result, CancellationToken cancellationToken = default)
        {
            if (!CommitObserved && eventData.Context?.ChangeTracker.Entries<IdempotencyKey>()
                .Any(entry => entry.Entity.Key == key && entry.Entity.ResponseBody is not null) == true)
                _paymentTransaction = transaction;
            return ValueTask.FromResult(result);
        }

        public override Task TransactionCommittedAsync(DbTransaction transaction, TransactionEndEventData eventData,
            CancellationToken cancellationToken = default)
        {
            if (ReferenceEquals(transaction, _paymentTransaction))
            {
                CommitObserved = true;
                lost.Cancel();
            }
            return Task.CompletedTask;
        }
    }
}
