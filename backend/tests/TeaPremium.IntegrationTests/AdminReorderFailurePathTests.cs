using System.Data.Common;
using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using TeaPremium.Application.Orders;
using TeaPremium.Infrastructure.Persistence;
using static TeaPremium.IntegrationTests.AdminOrdersPricingSecurityAndBackfillTests;
using static TeaPremium.IntegrationTests.PaymentRecordingAndIdempotencyTests;

namespace TeaPremium.IntegrationTests;

public sealed class AdminReorderFailurePathTests(PlatformDatabaseFixture fixture) : IClassFixture<PlatformDatabaseFixture>
{
    private const string OrdersRoot = "/api/v1/admin/orders";
    private const string PrivateNote = "Synthetic private reorder note 0904888049";
    private static readonly JsonSerializerOptions WebJson = new(JsonSerializerDefaults.Web);

    [Fact]
    public async Task ReorderRollsBackLateWritesAndSameKeyRetryCommitsOnce()
    {
        var key = Guid.NewGuid();
        var fault = new ReorderCommitFault(key);
        await using var h = await CreateHarnessAsync(fault);
        var (source, variantId) = await SeedCancelledOrderAsync(h);
        var baseline = await ReadCommittedAsync(h, key, variantId);
        var csrf = await GetCsrfTokenAsync(h.Client);
        fault.Arm(variantId);

        using var request = MakeRequest(source.Id, key, csrf);
        using var failed = await h.Client.SendAsync(request);
        Assert.Equal(HttpStatusCode.InternalServerError, failed.StatusCode);
        Assert.False(fault.CommitObserved);
        Assert.NotNull(fault.BeforeCommit);
        var rolledBackId = AssertSingleWrite(baseline, fault.BeforeCommit).Id;
        Assert.Equal(baseline, await ReadCommittedAsync(h, key, variantId));

        using var retryRequest = MakeRequest(source.Id, key, csrf);
        using var retry = await h.Client.SendAsync(retryRequest);
        var committed = await ReadCommittedAsync(h, key, variantId);
        var created = AssertSingleWrite(baseline, committed);
        Assert.NotEqual(rolledBackId, created.Id);
        await AssertReplayResponseAsync(retry, committed, created.Id);
    }

    [Fact]
    public async Task ReorderReplaysCommittedResultWhenHttpResponseIsLost()
    {
        var key = Guid.NewGuid();
        using var responseLost = new CancellationTokenSource();
        var fault = new ReorderCommitFault(key, responseLost);
        await using var h = await CreateHarnessAsync(fault);
        var (source, variantId) = await SeedCancelledOrderAsync(h);
        var baseline = await ReadCommittedAsync(h, key, variantId);
        var csrf = await GetCsrfTokenAsync(h.Client);
        fault.Arm(variantId);

        using var request = MakeRequest(source.Id, key, csrf);
        await Assert.ThrowsAnyAsync<OperationCanceledException>(async () =>
        {
            using var unexpected = await h.Client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, responseLost.Token);
        });
        Assert.True(fault.CommitObserved);
        Assert.NotNull(fault.BeforeCommit);
        var committed = await ReadCommittedAsync(h, key, variantId);
        var original = AssertSingleWrite(baseline, committed);
        Assert.Equal(fault.BeforeCommit, committed);

        using var retryRequest = MakeRequest(source.Id, key, csrf);
        using var retry = await h.Client.SendAsync(retryRequest);
        await AssertReplayResponseAsync(retry, committed, original.Id);
        Assert.Equal(committed, await ReadCommittedAsync(h, key, variantId));
    }

    private Task<P009Harness> CreateHarnessAsync(ReorderCommitFault fault) =>
        P009Harness.CreateAsync(fixture, services =>
            services.AddDbContext<AppDbContext>(options => options.AddInterceptors(fault)));

    private static async Task<(AdminOrderCreatedView Order, Guid VariantId)> SeedCancelledOrderAsync(P009Harness h)
    {
        await SeedAdminLocationsAsync(h);
        await h.LoginAsync();
        var customerId = await CreateHttpCustomerAsync(h, "Khách kiểm thử lỗi tạo lại đơn", "0904888049");
        var variantId = await SeedVariantOnlyAsync(h, isUniquePiece: false, onHand: 5, priceVnd: 500_000L, avgCostVnd: 200_000L, suffix: "reorderfault");
        using var response = await PostIdempotentJsonAsync(h.Client, OrdersRoot, new
        {
            customerId,
            salesChannel = "phone",
            paymentMethod = "cod",
            lines = new[] { new { variantId, quantity = 1 } },
            shipping = DefaultShipping()
        }, Guid.NewGuid().ToString("D"));
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        var source = (await response.Content.ReadFromJsonAsync<AdminOrderCreatedView>())!;
        using var cancelled = await h.MutateAsync(HttpMethod.Post, $"{OrdersRoot}/{source.Id:D}/cancel",
            new { source.RowVersion, reason = "Fixture đơn gốc đã hủy" });
        Assert.Equal(HttpStatusCode.OK, cancelled.StatusCode);
        return (source, variantId);
    }

    private static HttpRequestMessage MakeRequest(Guid orderId, Guid key, string csrf)
    {
        var request = new HttpRequestMessage(HttpMethod.Post, $"{OrdersRoot}/{orderId:D}/reorder")
        {
            Content = JsonContent.Create(new { internalNote = PrivateNote })
        };
        request.Headers.Add("Idempotency-Key", key.ToString("D"));
        request.Headers.Add("X-CSRF-TOKEN", csrf);
        return request;
    }

    private static AdminOrderCreatedView AssertSingleWrite(PersistedEffects baseline, PersistedEffects actual)
    {
        Assert.Equal(baseline.Orders + 1, actual.Orders);
        Assert.Equal(baseline.Reservations + 1, actual.Reservations);
        Assert.Equal(baseline.ReservedStock + 1, actual.ReservedStock);
        Assert.Equal(baseline.OrderCreateAudit + 1, actual.OrderCreateAudit);
        Assert.Equal(baseline.OrderPlaced + 1, actual.OrderPlaced);
        Assert.Equal(baseline.Idempotency + 1, actual.Idempotency);
        Assert.Null(baseline.ResponseStatus);
        Assert.Equal((int)HttpStatusCode.Created, actual.ResponseStatus);
        Assert.NotNull(actual.ResponseBase64);
        return JsonSerializer.Deserialize<AdminOrderCreatedView>(Convert.FromBase64String(actual.ResponseBase64), WebJson)!;
    }

    private static async Task AssertReplayResponseAsync(HttpResponseMessage response, PersistedEffects committed, Guid orderId)
    {
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        Assert.Equal($"{OrdersRoot}/{orderId:D}", response.Headers.Location?.OriginalString);
        var bytes = await response.Content.ReadAsByteArrayAsync();
        Assert.Equal(Convert.FromBase64String(committed.ResponseBase64!), bytes);
        using var document = JsonDocument.Parse(bytes);
        Assert.True(AdminOrderIdempotencyPolicy.SafeCreateOrderResponse(document.RootElement));
        Assert.Equal(orderId, document.RootElement.GetProperty("id").GetGuid());
        Assert.DoesNotContain("0904888049", Encoding.UTF8.GetString(bytes), StringComparison.Ordinal);
    }

    private static async Task<PersistedEffects> ReadCommittedAsync(P009Harness h, Guid key, Guid variantId)
    {
        // The test's owner connection is independent of the API's tp_app connection and transaction.
        await using var connection = new NpgsqlConnection(h.OwnerConnection);
        await connection.OpenAsync();
        return await ReadEffectsAsync(connection, null, key, variantId, default);
    }

    private static async Task<PersistedEffects> ReadEffectsAsync(DbConnection connection,
        DbTransaction? transaction, Guid key, Guid variantId, CancellationToken ct)
    {
        await using var command = new NpgsqlCommand("""
            SELECT (SELECT count(*) FROM sales.orders),
                   (SELECT count(*) FROM inventory.reservations WHERE variant_id = @variant),
                   (SELECT reserved FROM inventory.stock_levels WHERE variant_id = @variant),
                   (SELECT count(*) FROM platform.audit_logs WHERE entity_type = 'sales.orders' AND action = 'create'),
                   (SELECT count(*) FROM platform.outbox_messages WHERE type = 'OrderPlaced'),
                   (SELECT count(*) FROM platform.idempotency_keys),
                   (SELECT response_status FROM platform.idempotency_keys WHERE key = @key),
                   (SELECT response_body ->> 'bodyBase64' FROM platform.idempotency_keys WHERE key = @key)
            """, (NpgsqlConnection)connection, (NpgsqlTransaction?)transaction);
        command.Parameters.AddWithValue("variant", variantId);
        command.Parameters.AddWithValue("key", key);
        await using var reader = await command.ExecuteReaderAsync(ct);
        Assert.True(await reader.ReadAsync(ct));
        return new(reader.GetInt64(0), reader.GetInt64(1), reader.GetInt32(2), reader.GetInt64(3),
            reader.GetInt64(4), reader.GetInt64(5), reader.IsDBNull(6) ? null : reader.GetInt32(6),
            reader.IsDBNull(7) ? null : reader.GetString(7));
    }

    private sealed record PersistedEffects(long Orders, long Reservations, int ReservedStock, long OrderCreateAudit,
        long OrderPlaced, long Idempotency, int? ResponseStatus, string? ResponseBase64);

    // Same EF fault-injection points as IdempotencyTests.CommitFault. This probe targets
    // the real reorder receipt and observes the writes before permitting or failing commit.
    private sealed class ReorderCommitFault(Guid key, CancellationTokenSource? responseLost = null) : DbTransactionInterceptor
    {
        private Guid? _variantId;
        private DbTransaction? _target;
        public PersistedEffects? BeforeCommit { get; private set; }
        public bool CommitObserved { get; private set; }

        public void Arm(Guid variantId) => _variantId = variantId;

        public override async ValueTask<InterceptionResult> TransactionCommittingAsync(DbTransaction transaction,
            TransactionEventData eventData, InterceptionResult result, CancellationToken cancellationToken = default)
        {
            if (_variantId is not { } variantId) return result;
            var observed = await ReadEffectsAsync(transaction.Connection!, transaction, key, variantId, cancellationToken);
            if (observed.ResponseStatus is null) return result;

            _variantId = null;
            BeforeCommit = observed;
            if (responseLost is null) throw new InvalidOperationException("Injected failure after reorder writes.");
            _target = transaction;
            return result;
        }

        public override Task TransactionCommittedAsync(DbTransaction transaction, TransactionEndEventData eventData,
            CancellationToken cancellationToken = default)
        {
            if (ReferenceEquals(_target, transaction))
            {
                CommitObserved = true;
                responseLost!.Cancel();
            }
            return Task.CompletedTask;
        }
    }
}
