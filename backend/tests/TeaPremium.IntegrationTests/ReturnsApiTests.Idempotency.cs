using System.Data.Common;
using System.Net;
using System.Net.Http.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using TeaPremium.Application.Orders;
using TeaPremium.Infrastructure.Persistence;
using static TeaPremium.IntegrationTests.CustomersApiTests;
using static TeaPremium.IntegrationTests.OrderConcurrencyTests;
using static TeaPremium.IntegrationTests.PaymentRecordingAndIdempotencyTests;

namespace TeaPremium.IntegrationTests;

public sealed partial class ReturnsApiTests
{
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task CreateReturnKeepsBusinessEffectsAndReceiptAtomic(bool loseResponseAfterCommit)
    {
        var key = Guid.NewGuid();
        using var responseLost = new CancellationTokenSource();
        var interceptor = new ReturnCommitFault(key, loseResponseAfterCommit ? responseLost : null);
        var clock = new TestClock();
        await using var app = await OpenAsync(clock, services =>
            services.AddDbContext<AppDbContext>(options => options.AddInterceptors(interceptor)));
        var (_, _, order, _) = await DeliveredAsync(app, clock, "returnatomic");
        var evidence = Guid.CreateVersion7();
        await app.ExecuteAsync($"""
            INSERT INTO media.assets(id, storage_key, mime_type, byte_size, purpose, created_by)
            VALUES ('{evidence}','synthetic-return-atomic-evidence','image/png',1000,'evidence','{app.OwnerId}');
            """);
        var payload = NewReturn(order, evidence: [evidence], overrideReason: "Synthetic confidential override");
        var csrf = await GetCsrfTokenAsync(app.Client);
        interceptor.Arm(order.Id);

        using var original = MakeReturnRequest(payload, key, csrf);
        if (loseResponseAfterCommit)
        {
            await Assert.ThrowsAnyAsync<OperationCanceledException>(async () =>
            {
                using var discarded = await app.Client.SendAsync(original, HttpCompletionOption.ResponseHeadersRead, responseLost.Token);
            });
        }
        else
        {
            using var error = await app.Client.SendAsync(original);
            Assert.Equal(HttpStatusCode.InternalServerError, error.StatusCode);
        }
        var before = Assert.IsType<ReturnEffects>(interceptor.BeforeCommit);
        Assert.Equal((1L, 1L, 1L, 1L), (before.Returns, before.Lines, before.Evidence, before.Audits));
        Assert.NotNull(before.EntityId);
        Assert.NotNull(before.StoredBody);
        Assert.Equal(loseResponseAfterCommit, interceptor.CommitObserved);
        await using var owner = new NpgsqlConnection(app.OwnerConnection);
        await owner.OpenAsync();
        var observed = await ReadReturnEffects(owner, null, key, order.Id, default);
        if (loseResponseAfterCommit) Assert.Equal(before, observed);
        else Assert.Equal(new ReturnEffects(0, 0, 0, 0, null, null), observed);

        using var retry = MakeReturnRequest(payload, key, csrf);
        using var response = await app.Client.SendAsync(retry);
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        var final = await ReadReturnEffects(owner, null, key, order.Id, default);
        Assert.Equal((1L, 1L, 1L, 1L), (final.Returns, final.Lines, final.Evidence, final.Audits));
        if (loseResponseAfterCommit) Assert.Equal(before, final);
        else Assert.NotEqual(before.EntityId, final.EntityId);
        Assert.Equal($"{Returns}/{final.EntityId:D}", response.Headers.Location?.OriginalString);
        var bytes = await response.Content.ReadAsByteArrayAsync();
        Assert.Equal(Convert.FromBase64String(final.StoredBody!), bytes);
        var result = System.Text.Encoding.UTF8.GetString(bytes);
        Assert.DoesNotContain("Synthetic confidential override", result);
        Assert.DoesNotContain("synthetic-return-atomic-evidence", result);
        Assert.DoesNotContain(evidence.ToString("D"), result);
        Assert.DoesNotContain("Phiếu kiểm thử", result);
    }

    [Fact]
    public async Task CreateReturnChecksActorReadyPermissionCsrfAndOwnerBeforeReplay()
    {
        var clock = new TestClock();
        await using var app = await OpenAsync(clock);
        var (_, _, order, _) = await DeliveredAsync(app, clock, "returnauth");
        var sales = await CreateStaffAsync(app, "sales");
        var content = await CreateStaffAsync(app, "content");
        var notReady = await CreateStaffAsync(app, "sales", ready: false);
        var salesId = await ScalarAsync<Guid>(app, $"SELECT id FROM iam.staff_users WHERE email='{sales}'");
        var evidence = Guid.CreateVersion7();
        await app.ExecuteAsync($"""
            INSERT INTO media.assets(id, storage_key, mime_type, byte_size, purpose, created_by)
            VALUES ('{evidence}','synthetic-return-auth-evidence','image/png',1000,'evidence','{salesId}');
            """);
        var ownerPayload = NewReturn(order, overrideReason: "Owner exception");
        var key = Guid.NewGuid().ToString("D");
        using var first = await PostIdempotentJsonAsync(app.Client, Returns, ownerPayload, key);
        Assert.Equal(HttpStatusCode.Created, first.StatusCode);
        using (var noCsrf = new HttpRequestMessage(HttpMethod.Post, Returns) { Content = JsonContent.Create(ownerPayload) })
        {
            noCsrf.Headers.Add("Idempotency-Key", key);
            using var denied = await app.Client.SendAsync(noCsrf);
            await AssertProblemAsync(denied, HttpStatusCode.BadRequest, "csrf_invalid");
        }

        await app.LoginAsync(content, StaffNewPassword);
        using (var denied = await PostIdempotentJsonAsync(app.Client, Returns, ownerPayload, key))
            Assert.Equal(HttpStatusCode.Forbidden, denied.StatusCode);
        await app.LoginAsync(notReady, StaffInitialPassword);
        using (var denied = await PostIdempotentJsonAsync(app.Client, Returns, ownerPayload, key))
            Assert.Equal(HttpStatusCode.Forbidden, denied.StatusCode);

        await app.LoginAsync(sales, StaffNewPassword);
        using (var denied = await PostIdempotentJsonAsync(app.Client, Returns, ownerPayload, key))
            Assert.Equal(HttpStatusCode.Forbidden, denied.StatusCode);
        using var isolated = await PostIdempotentJsonAsync(app.Client, Returns, NewReturn(order, evidence: [evidence]), key);
        Assert.Equal(HttpStatusCode.Created, isolated.StatusCode);
        Assert.NotEqual(first.Headers.Location, isolated.Headers.Location);

        await app.ExecuteAsync($"""
            DELETE FROM iam.user_roles WHERE user_id='{app.OwnerId}';
            INSERT INTO iam.user_roles(user_id, role_id)
            SELECT '{app.OwnerId}', id FROM iam.roles WHERE normalized_name='SALES';
            """);
        await app.LoginAsync();
        using var revoked = await PostIdempotentJsonAsync(app.Client, Returns, ownerPayload, key);
        Assert.Equal(HttpStatusCode.Forbidden, revoked.StatusCode);
        Assert.Equal(2L, await ScalarAsync<long>(app, $"SELECT count(*) FROM sales.return_requests WHERE order_id='{order.Id}'"));
    }

    private static HttpRequestMessage MakeReturnRequest(object payload, Guid key, string csrf)
    {
        var request = new HttpRequestMessage(HttpMethod.Post, Returns) { Content = JsonContent.Create(payload) };
        request.Headers.Add("Idempotency-Key", key.ToString("D"));
        request.Headers.Add("X-CSRF-TOKEN", csrf);
        return request;
    }

    private sealed record ReturnEffects(long Returns, long Lines, long Evidence, long Audits, Guid? EntityId, string? StoredBody);

    private static async Task<ReturnEffects> ReadReturnEffects(DbConnection connection, DbTransaction? tx, Guid key, Guid order, CancellationToken ct)
    {
        await using var command = new NpgsqlCommand("""
            WITH target AS (SELECT id FROM sales.return_requests WHERE order_id = @order)
            SELECT (SELECT count(*) FROM target),
                   (SELECT count(*) FROM sales.return_lines WHERE return_request_id IN (SELECT id FROM target)),
                   (SELECT count(*) FROM sales.return_evidence WHERE return_request_id IN (SELECT id FROM target)),
                   (SELECT count(*) FROM platform.audit_logs WHERE entity_type = 'sales.return_requests' AND action = 'create'
                    AND entity_id IN (SELECT id FROM target)),
                   (SELECT id FROM target LIMIT 1),
                   (SELECT response_body ->> 'bodyBase64' FROM platform.idempotency_keys WHERE key = @key)
            """, (NpgsqlConnection)connection, (NpgsqlTransaction?)tx);
        command.Parameters.AddWithValue("order", order);
        command.Parameters.AddWithValue("key", key);
        await using var reader = await command.ExecuteReaderAsync(ct);
        Assert.True(await reader.ReadAsync(ct));
        return new(reader.GetInt64(0), reader.GetInt64(1), reader.GetInt64(2), reader.GetInt64(3),
            reader.IsDBNull(4) ? null : reader.GetGuid(4), reader.IsDBNull(5) ? null : reader.GetString(5));
    }

    private sealed class ReturnCommitFault(Guid key, CancellationTokenSource? responseLost) : DbTransactionInterceptor
    {
        private Guid? _order;
        private DbTransaction? _target;
        public ReturnEffects? BeforeCommit { get; private set; }
        public bool CommitObserved { get; private set; }

        public void Arm(Guid order) => _order = order;

        public override async ValueTask<InterceptionResult> TransactionCommittingAsync(DbTransaction transaction,
            TransactionEventData eventData, InterceptionResult result, CancellationToken cancellationToken = default)
        {
            if (_order is not { } order) return result;
            var effects = await ReadReturnEffects(transaction.Connection!, transaction, key, order, cancellationToken);
            if (effects.StoredBody is null) return result;
            _order = null;
            BeforeCommit = effects;
            if (responseLost is null) throw new InvalidOperationException("Injected failure before return commit.");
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
