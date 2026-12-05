using System.Data.Common;
using System.Globalization;
using System.Net;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Antiforgery;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.Routing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using TeaPremium.Api.Idempotency;
using TeaPremium.Api.Middleware;
using TeaPremium.Application.Outbox;
using TeaPremium.Application.Results;
using TeaPremium.Application.Time;
using TeaPremium.Application.UseCases;
using TeaPremium.Infrastructure.Jobs;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.IntegrationTests;

public sealed class IdempotencyTests(IdempotencyHostFixture hostFixture) : IClassFixture<IdempotencyHostFixture>
{
    private readonly PlatformDatabaseFixture fixture = hostFixture.Database;
    [Fact]
    public async Task T01T02FirstAndReplayHaveIdenticalCommittedBytesAndAtomicAuditOutbox()
    {
        var probe = new Probe();
        using var factory = Factory(probe);
        using var client = factory.CreateClient();
        var key = Guid.NewGuid();
        using var first = await Send(client, key);
        var bytes = await first.Content.ReadAsByteArrayAsync();
        using var replay = await Send(client, key);
        Assert.Equal(HttpStatusCode.Created, first.StatusCode);
        Assert.Equal(first.StatusCode, replay.StatusCode);
        Assert.Equal(bytes, await replay.Content.ReadAsByteArrayAsync());
        Assert.Equal("application/json", replay.Content.Headers.ContentType?.MediaType);
        Assert.Equal(1, probe.Executions);
        await AssertCommitted(probe, key, 1);
    }

    [Fact]
    public async Task T03ChangedRequestIdentityConflictsWithoutExecution()
    {
        var probe = new Probe();
        using var factory = Factory(probe);
        using var client = factory.CreateClient();
        var key = Guid.NewGuid();
        using var first = await Send(client, key);
        using var changed = await Send(client, key, "{\"value\":2}");
        await AssertProblem(changed, HttpStatusCode.Conflict, "idempotency_key_reused");
        using var query = await Send(client, key, path: "/__idem/work?changed=true");
        await AssertProblem(query, HttpStatusCode.Conflict, "idempotency_key_reused");
        using var route = await Send(client, key, path: "/__idem/alias");
        await AssertProblem(route, HttpStatusCode.Conflict, "idempotency_key_reused");
        Assert.Equal(1, probe.Executions);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("bad-key")]
    [InlineData("00000000000000000000000000000000")]
    [InlineData("00000000-0000-0000-0000-000000000000,00000000-0000-0000-0000-000000000001")]
    public async Task T04RequiredUuidRejected(string? key)
    {
        var probe = new Probe();
        using var factory = Factory(probe);
        using var client = factory.CreateClient();
        using var request = Request(key);
        using var response = await client.SendAsync(request);
        await AssertProblem(response, HttpStatusCode.BadRequest, "validation_failed");
        Assert.Equal(0, probe.Executions);
    }

    [Fact]
    public async Task T05OperationsAndAuthenticatedActorsAreIsolated()
    {
        var probe = new Probe();
        using var factory = Factory(probe);
        using var client = factory.CreateClient();
        var key = Guid.NewGuid();
        using var one = await Send(client, key);
        using var two = await Send(client, key, path: "/__idem/other");
        using var three = await Send(client, key, actor: "bob");
        using var replay = await Send(client, key);
        Assert.Equal(HttpStatusCode.Created, two.StatusCode);
        Assert.Equal(HttpStatusCode.Created, three.StatusCode);
        Assert.Equal(await one.Content.ReadAsStringAsync(), await replay.Content.ReadAsStringAsync());
        Assert.Equal(3, probe.Executions);
        await AssertCommitted(probe, key, 3);
    }

    [Fact]
    public async Task T06TwoHostsTwentyConcurrentIdenticalRequestsHaveOneSideEffect()
    {
        var probe = new Probe { Pause = true };
        using var factory1 = CreateDedicatedFactory(probe);
        using var factory2 = CreateDedicatedFactory(probe);
        using var client1 = factory1.CreateClient();
        using var client2 = factory2.CreateClient();
        var key = Guid.NewGuid();
        var first = Send(client1, key);
        await probe.Entered.Task.WaitAsync(TimeSpan.FromSeconds(10));
        var others = Enumerable.Range(0, 19).Select(i => Send(i % 2 == 0 ? client1 : client2, key)).ToArray();
        // Ensure at least one independent backend is actually waiting on the PostgreSQL lock.
        await WaitForLockWaiter();
        Assert.Equal(1, probe.Executions);
        probe.Release.TrySetResult();
        var responses = await Task.WhenAll(others.Prepend(first));
        try
        {
            var bodies = await Task.WhenAll(responses.Select(x => x.Content.ReadAsStringAsync()));
            Assert.All(responses, x => Assert.Equal(HttpStatusCode.Created, x.StatusCode));
            Assert.Single(bodies.Distinct(StringComparer.Ordinal));
            Assert.Equal(1, probe.Executions);
            await AssertCommitted(probe, key, 1);
        }
        finally { foreach (var response in responses) response.Dispose(); }
    }

    [Fact]
    public async Task T07ConcurrentConflictingRequestsNeverBothExecute()
    {
        var probe = new Probe { Pause = true };
        using var factory = Factory(probe);
        using var client = factory.CreateClient();
        var key = Guid.NewGuid();
        var first = Send(client, key);
        await probe.Entered.Task.WaitAsync(TimeSpan.FromSeconds(10));
        var conflict = Send(client, key, "{\"value\":2}");
        await WaitForLockWaiter();
        probe.Release.TrySetResult();
        using var success = await first;
        using var rejected = await conflict;
        Assert.Equal(HttpStatusCode.Created, success.StatusCode);
        await AssertProblem(rejected, HttpStatusCode.Conflict, "idempotency_key_reused");
        Assert.Equal(1, probe.Executions);
        await AssertCommitted(probe, key, 1);
    }

    [Theory]
    [InlineData("failure", HttpStatusCode.UnprocessableEntity)]
    [InlineData("exception", HttpStatusCode.InternalServerError)]
    [InlineData("swallowed", HttpStatusCode.InternalServerError)]
    public async Task T08T09FailureAfterSaveDoesNotPoisonRetry(string failure, HttpStatusCode status)
    {
        var probe = new Probe { FailFirst = failure };
        using var factory = Factory(probe);
        using var client = factory.CreateClient();
        var key = Guid.NewGuid();
        using var failed = await Send(client, key);
        Assert.Equal(status, failed.StatusCode);
        await AssertCommitted(probe, key, 0);
        using var retry = await Send(client, key);
        Assert.Equal(HttpStatusCode.Created, retry.StatusCode);
        Assert.Equal(2, probe.Executions);
        await AssertCommitted(probe, key, 1);
    }

    [Fact]
    public async Task T09RequestCancellationAfterSaveRollsBackAndCanRetry()
    {
        var probe = new Probe { Pause = true };
        using var factory = Factory(probe);
        using var client = factory.CreateClient();
        var key = Guid.NewGuid();
        using var cts = new CancellationTokenSource();
        using var request = Request(key.ToString("D"));
        var pending = client.SendAsync(request, cts.Token);
        await probe.Entered.Task.WaitAsync(TimeSpan.FromSeconds(10));
        await cts.CancelAsync();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => pending);
        // The retry waits for the original transaction's rollback through the same DB lock.
        probe.Pause = false;
        using var retry = await Send(client, key);
        Assert.Equal(HttpStatusCode.Created, retry.StatusCode);
        await AssertCommitted(probe, key, 1);
    }

    [Theory]
    [InlineData("handler", false)]
    [InlineData("handler", true)]
    [InlineData("unit_of_work_save", false)]
    [InlineData("unit_of_work_save", true)]
    public async Task T09CommandTokenCancellationRollsBackEvenIfEndpointAttemptsSuccess(string stage, bool catchCancellation)
    {
        var probe = new Probe { CommandCancellationStage = stage, CatchCommandCancellation = catchCancellation };
        using var factory = Factory(probe);
        using var client = factory.CreateClient();
        var key = Guid.NewGuid();

        using var failed = await Send(client, key);
        Assert.Equal(1, probe.CommandCancellationsObserved);
        Assert.Equal(catchCancellation, probe.SuccessAttemptedAfterCancellation);
        await AssertProblem(failed, HttpStatusCode.InternalServerError, "internal_error");
        await AssertCommitted(probe, key, 0);

        using var retry = await Send(client, key);
        Assert.Equal(HttpStatusCode.Created, retry.StatusCode);
        using var replay = await Send(client, key);
        Assert.Equal(retry.StatusCode, replay.StatusCode);
        Assert.Equal(await retry.Content.ReadAsByteArrayAsync(), await replay.Content.ReadAsByteArrayAsync());
        Assert.Equal(2, probe.Executions);
        Assert.Equal(1, probe.CommandCancellationsObserved);
        await AssertCommitted(probe, key, 1);
    }

    [Theory]
    [InlineData("handler")]
    [InlineData("unit_of_work_save")]
    public async Task T09OrdinaryCommandCancellationStillRollsBackAndCanRetry(string stage)
    {
        var probe = new Probe { CommandCancellationStage = stage };
        using var factory = Factory(probe);
        // Initialize the same production host/DI, but invoke the decorator without the filter's outer transaction.
        using var client = factory.CreateClient();
        var key = Guid.NewGuid();
        using (var scope = factory.Services.CreateScope())
        using (var commandCancellation = new CancellationTokenSource())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            var handler = new TransactionCommandDecorator<TestCommand, Guid>(
                new TestHandler(db, scope.ServiceProvider.GetRequiredService<IOutboxWriter>(), probe, commandCancellation),
                scope.ServiceProvider.GetRequiredService<IUnitOfWork>());
            await Assert.ThrowsAnyAsync<OperationCanceledException>(() => handler.Handle(new TestCommand(1), commandCancellation.Token));
            Assert.True(commandCancellation.IsCancellationRequested);
        }
        await AssertCommitted(probe, key, 0);
        using (var scope = factory.Services.CreateScope())
        using (var retryCancellation = new CancellationTokenSource())
        {
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            var handler = new TransactionCommandDecorator<TestCommand, Guid>(
                new TestHandler(db, scope.ServiceProvider.GetRequiredService<IOutboxWriter>(), probe, retryCancellation),
                scope.ServiceProvider.GetRequiredService<IUnitOfWork>());
            Assert.True((await handler.Handle(new TestCommand(1), retryCancellation.Token)).IsSuccess);
        }
        await using var reader = fixture.CreateContext();
        Assert.Equal(1, await reader.Settings.CountAsync(x => x.Key.StartsWith(probe.Prefix)));
        Assert.Equal(1, await reader.AuditLogs.CountAsync(x => x.EntityKey != null && x.EntityKey.StartsWith(probe.Prefix)));
        Assert.Equal(1, await reader.OutboxMessages.CountAsync(x => x.Type == probe.Prefix));
        Assert.False(await reader.IdempotencyKeys.AnyAsync(x => x.Key == key));
        Assert.Equal(2, probe.Executions);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task T10CommitFailureOrLostAcknowledgementIsSafeForClientRetry(bool afterCommit)
    {
        var probe = new Probe { CommitFailure = afterCommit ? "after" : "before" };
        using var factory = Factory(probe);
        using var client = factory.CreateClient();
        var key = Guid.NewGuid();
        using var failed = await Send(client, key);
        await AssertProblem(failed, HttpStatusCode.InternalServerError, "internal_error");
        await AssertCommitted(probe, key, afterCommit ? 1 : 0);
        using var retry = await Send(client, key);
        Assert.Equal(HttpStatusCode.Created, retry.StatusCode);
        Assert.Equal(afterCommit ? 1 : 2, probe.Executions);
        await AssertCommitted(probe, key, 1);
    }

    [Fact]
    public async Task T10LostPostgresSessionCannotCommitAndRetryUsesFreshConnection()
    {
        var probe = new Probe { CommitFailure = "disconnect" };
        using var factory = Factory(probe);
        using var client = factory.CreateClient();
        var key = Guid.NewGuid();
        using var failed = await Send(client, key);
        await AssertProblem(failed, HttpStatusCode.InternalServerError, "internal_error");
        await AssertCommitted(probe, key, 0);
        using var retry = await Send(client, key);
        Assert.Equal(HttpStatusCode.Created, retry.StatusCode);
        Assert.Equal(2, probe.Executions);
        await AssertCommitted(probe, key, 1);
    }

    [Fact]
    public async Task T11Exact48HoursReplaysThenExpiresEvenWithoutCleanup()
    {
        var probe = new Probe();
        using var factory = Factory(probe);
        using var client = factory.CreateClient();
        var key = Guid.NewGuid();
        using var first = await Send(client, key);
        probe.Clock.Advance(TimeSpan.FromHours(48));
        using var atBoundary = await Send(client, key);
        Assert.Equal(1, probe.Executions);
        Assert.Equal(await first.Content.ReadAsStringAsync(), await atBoundary.Content.ReadAsStringAsync());
        probe.Clock.Advance(TimeSpan.FromSeconds(1));
        using var expired = await Send(client, key);
        Assert.Equal(HttpStatusCode.Created, expired.StatusCode);
        Assert.Equal(2, probe.Executions);
        await using var db = fixture.CreateContext();
        Assert.Equal(1, await db.IdempotencyKeys.CountAsync(x => x.Key == key));
    }

    [Fact]
    public async Task T11HourlyPeriodicCleanupKeepsBoundaryAndRecentRows()
    {
        var probe = new Probe();
        using var factory = Factory(probe);
        using var client = factory.CreateClient();
        var old = Guid.NewGuid();
        var boundary = Guid.NewGuid();
        var fresh = Guid.NewGuid();
        using var first = await Send(client, old);
        probe.Clock.Advance(TimeSpan.FromSeconds(1));
        using var second = await Send(client, boundary);
        probe.Clock.Advance(TimeSpan.FromHours(48));
        using var third = await Send(client, fresh);
        var job = ActivatorUtilities.CreateInstance<PurgeIdempotencyKeys>(factory.Services);
        Assert.True(await job.RunOnceAsync());
        await using var db = fixture.CreateContext();
        Assert.False(await db.IdempotencyKeys.AnyAsync(x => x.Key == old));
        Assert.True(await db.IdempotencyKeys.AnyAsync(x => x.Key == boundary));
        Assert.True(await db.IdempotencyKeys.AnyAsync(x => x.Key == fresh));
    }

    [Fact]
    public async Task T11StaleCleanupCannotDeleteFreshReplacement()
    {
        var probe = new Probe();
        using var factory = Factory(probe);
        using var client = factory.CreateClient();
        var key = Guid.NewGuid();
        using var first = await Send(client, key);
        probe.Clock.Advance(TimeSpan.FromHours(49));
        await using var cleanup = fixture.CreateContext();
        var expired = await cleanup.IdempotencyKeys.SingleAsync(x => x.Key == key);
        using var replacement = await Send(client, key);
        cleanup.IdempotencyKeys.Remove(expired);
        await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() => cleanup.SaveChangesAsync());
        using var replay = await Send(client, key);
        Assert.Equal(HttpStatusCode.Created, replay.StatusCode);
        Assert.Equal(await replacement.Content.ReadAsStringAsync(), await replay.Content.ReadAsStringAsync());
        Assert.Equal(2, probe.Executions);
    }

    [Fact]
    public async Task ReplayOnlyReturnsOriginalBytesAndLocationAndRejectsOtherActorOrFingerprint()
    {
        var probe = new Probe();
        using var factory = Factory(probe);
        using var client = factory.CreateClient();
        var key = Guid.NewGuid();
        using var first = await Send(client, key);
        Assert.Equal(HttpStatusCode.Created, first.StatusCode);
        Assert.NotNull(first.Headers.Location);

        using var replay = await Send(client, key, replayOnly: true);
        Assert.Equal(first.StatusCode, replay.StatusCode);
        Assert.Equal(first.Headers.Location, replay.Headers.Location);
        Assert.Equal(await first.Content.ReadAsByteArrayAsync(), await replay.Content.ReadAsByteArrayAsync());

        using var changed = await Send(client, key, "{\"value\":2}", replayOnly: true);
        await AssertProblem(changed, HttpStatusCode.Conflict, "idempotency_key_reused");
        using var otherActor = await Send(client, key, actor: "other-actor", replayOnly: true);
        await AssertProblem(otherActor, HttpStatusCode.Conflict, "idempotency_reconciliation_required");
        using var denied = await Send(client, key, actor: "denied", replayOnly: true);
        Assert.Equal(HttpStatusCode.Forbidden, denied.StatusCode);

        Assert.Equal(1, probe.Executions);
        await AssertCommitted(probe, key, 1);
    }

    [Fact]
    public async Task ReplayOnlyWaitsForConcurrentOriginalAndNeverExecutesAgain()
    {
        var probe = new Probe { Pause = true };
        using var factory = Factory(probe);
        using var client = factory.CreateClient();
        var key = Guid.NewGuid();
        var original = Send(client, key);
        Task<HttpResponseMessage> retry;
        try
        {
            await probe.Entered.Task.WaitAsync(TimeSpan.FromSeconds(10));
            retry = Send(client, key, replayOnly: true);
            await WaitForLockWaiter();
        }
        finally { probe.Release.TrySetResult(); }

        using var first = await original;
        using var replay = await retry;
        Assert.Equal(HttpStatusCode.Created, first.StatusCode);
        Assert.Equal(first.StatusCode, replay.StatusCode);
        Assert.Equal(first.Headers.Location, replay.Headers.Location);
        Assert.Equal(await first.Content.ReadAsByteArrayAsync(), await replay.Content.ReadAsByteArrayAsync());
        Assert.Equal(1, probe.Executions);
        await AssertCommitted(probe, key, 1);
    }

    [Fact]
    public async Task ReplayOnlyAfterRollbackDoesNotStartANewTransactionForBusiness()
    {
        var probe = new Probe { CommitFailure = "before" };
        using var factory = Factory(probe);
        using var client = factory.CreateClient();
        var key = Guid.NewGuid();
        using var first = await Send(client, key);
        await AssertProblem(first, HttpStatusCode.InternalServerError, "internal_error");
        await AssertCommitted(probe, key, 0);

        using var replay = await Send(client, key, replayOnly: true);
        await AssertProblem(replay, HttpStatusCode.Conflict, "idempotency_reconciliation_required");
        Assert.Equal(1, probe.Executions);
        await AssertCommitted(probe, key, 0);

        using var newInitial = await Send(client, key);
        Assert.Equal(HttpStatusCode.Created, newInitial.StatusCode);
        Assert.Equal(2, probe.Executions);
        await AssertCommitted(probe, key, 1);
    }

    [Theory]
    [InlineData("Replay-Only")]
    [InlineData("initial")]
    [InlineData("replay-only, replay-only")]
    [InlineData("replay-only", "replay-only")]
    public async Task InvalidReplayModeReturnsValidationFailureBeforeExecuting(string mode, string? duplicate = null)
    {
        var probe = new Probe();
        using var factory = Factory(probe);
        using var client = factory.CreateClient();
        var key = Guid.NewGuid();
        using var request = Request(key.ToString("D"));
        request.Headers.TryAddWithoutValidation("Idempotency-Mode", duplicate is null ? [mode] : [mode, duplicate]);
        using var response = await client.SendAsync(request);
        await AssertProblem(response, HttpStatusCode.BadRequest, "validation_failed");
        Assert.Equal(0, probe.Executions);
        await AssertCommitted(probe, key, 0);
    }

    [Fact]
    public async Task EmptyReplayModeReturnsValidationFailureBeforeExecuting()
    {
        var probe = new Probe();
        using var factory = Factory(probe);
        var key = Guid.NewGuid();
        using var request = Request(key.ToString("D"));
        using var body = await request.Content!.ReadAsStreamAsync();

        // The TestServer HttpClient bridge drops empty header values before routing.
        var context = await factory.Server.SendAsync(http =>
        {
            http.Request.Method = request.Method.Method;
            http.Request.Path = request.RequestUri!.OriginalString;
            foreach (var header in request.Headers)
                http.Request.Headers[header.Key] = header.Value.ToArray();
            http.Request.ContentType = request.Content.Headers.ContentType!.ToString();
            http.Request.ContentLength = body.Length;
            http.Request.Body = body;
            http.Request.Headers["Idempotency-Mode"] = string.Empty;
        });

        Assert.Equal(StatusCodes.Status400BadRequest, context.Response.StatusCode);
        Assert.StartsWith("application/problem+json", context.Response.ContentType);
        using var problem = await JsonDocument.ParseAsync(context.Response.Body);
        Assert.Equal("validation_failed", problem.RootElement.GetProperty("code").GetString());
        Assert.True(problem.RootElement.TryGetProperty("traceId", out _));
        Assert.Equal(0, probe.Executions);
        await AssertCommitted(probe, key, 0);
    }

    [Fact]
    public async Task IntegrityAssertionsDetectDeliberateDuplicateBusinessExecution()
    {
        var probe = new Probe { Duplicate = true };
        using var factory = Factory(probe);
        using var client = factory.CreateClient();
        var key = Guid.NewGuid();
        using var response = await Send(client, key);
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        Assert.Equal(2, probe.Executions);
        await Assert.ThrowsAnyAsync<Xunit.Sdk.XunitException>(() => AssertCommitted(probe, key, 1));
    }

    [Fact]
    public async Task T12FailureAndReplayLogsNeverContainBodyKeyTokenOrActor()
    {
        var probe = new Probe { FailFirst = "exception" };
        using var factory = Factory(probe);
        using var client = factory.CreateClient();
        var key = Guid.NewGuid();
        const string body = "{\"value\":1,\"notes\":\"private-person@example.com\"}";
        using var failed = await Send(client, key, body);
        using var success = await Send(client, key, body);
        using var replay = await Send(client, key, body);
        var logs = string.Join('\n', probe.Logs.Messages);
        Assert.Contains("Unhandled request failure", logs, StringComparison.Ordinal);
        Assert.DoesNotContain("private-person@example.com", logs, StringComparison.Ordinal);
        Assert.DoesNotContain(key.ToString("D"), logs, StringComparison.Ordinal);
        Assert.DoesNotContain("test-secret-token", logs, StringComparison.Ordinal);
        Assert.DoesNotContain("private-actor", logs, StringComparison.Ordinal);
    }

    [Fact]
    public async Task T13RealAuthorizationAndAntiforgeryRunBeforeEveryReplay()
    {
        var probe = new Probe();
        using var factory = Factory(probe);
        using var client = factory.CreateClient(new WebApplicationFactoryClientOptions { BaseAddress = new Uri("https://localhost") });
        var key = Guid.NewGuid();
        using var anonymous = await Send(client, key, actor: "");
        Assert.Equal(HttpStatusCode.Unauthorized, anonymous.StatusCode);
        using var forbidden = await Send(client, key, actor: "denied");
        Assert.Equal(HttpStatusCode.Forbidden, forbidden.StatusCode);
        using var noCsrf = await Send(client, key, path: "/__idem/secure");
        Assert.Equal(HttpStatusCode.Forbidden, noCsrf.StatusCode);
        using var csrfRequest = new HttpRequestMessage(HttpMethod.Get, "/__idem/csrf");
        csrfRequest.Headers.Add("X-Test-Actor", "private-actor");
        using var csrfResponse = await client.SendAsync(csrfRequest);
        var csrf = await csrfResponse.Content.ReadFromJsonAsync<CsrfReply>();
        using var validRequest = Request(key.ToString("D"), path: "/__idem/secure");
        validRequest.Headers.Add("X-CSRF-TOKEN", csrf!.Token);
        using var success = await client.SendAsync(validRequest);
        Assert.Equal(HttpStatusCode.Created, success.StatusCode);
        foreach (var replayOnly in new[] { false, true })
        {
            using var deniedReplay = await Send(client, key, actor: "denied", path: "/__idem/secure", replayOnly: replayOnly);
            Assert.Equal(HttpStatusCode.Forbidden, deniedReplay.StatusCode);
            using var invalidCsrfReplay = await Send(client, key, path: "/__idem/secure", replayOnly: replayOnly);
            Assert.Equal(HttpStatusCode.Forbidden, invalidCsrfReplay.StatusCode);
            using var replayRequest = Request(key.ToString("D"), path: "/__idem/secure", replayOnly: replayOnly);
            replayRequest.Headers.Add("X-CSRF-TOKEN", csrf.Token);
            using var replay = await client.SendAsync(replayRequest);
            Assert.Equal(await success.Content.ReadAsStringAsync(), await replay.Content.ReadAsStringAsync());
        }
        Assert.Equal(1, probe.Executions);
    }

    [Theory]
    [InlineData("secret")]
    [InlineData("large")]
    [InlineData("arbitrary")]
    [InlineData("headers")]
    [InlineData("write")]
    [InlineData("start")]
    public async Task UnsafeOrUnboundedResponsesRollback(string mode)
    {
        var probe = new Probe { ResponseMode = mode };
        using var factory = Factory(probe);
        using var client = factory.CreateClient();
        var key = Guid.NewGuid();
        using var failed = await Send(client, key);
        Assert.Equal(HttpStatusCode.InternalServerError, failed.StatusCode);
        Assert.False(failed.Headers.Contains("Set-Cookie"));
        await AssertCommitted(probe, key, 0);
    }

    [Fact]
    public async Task OversizedRequestRejectedBeforeBindingAndExecution()
    {
        var probe = new Probe();
        using var factory = Factory(probe);
        using var client = factory.CreateClient();
        using var rejected = await Send(client, Guid.NewGuid(), JsonSerializer.Serialize(new { notes = new string('x', 65536) }));
        await AssertProblem(rejected, HttpStatusCode.BadRequest, "validation_failed");
        Assert.Equal(0, probe.Executions);
    }

    [Fact]
    public async Task UnmarkedEndpointDoesNotRequireKeyOrPublishDemoInProduction()
    {
        using var factory = Factory(new Probe());
        using var client = factory.CreateClient();
        using var response = await client.PostAsync("/__idem/plain", null);
        Assert.Equal(HttpStatusCode.NoContent, response.StatusCode);
        using var production = new WebApplicationFactory<Program>();
        using var productionClient = production.CreateClient();
        using var absent = await productionClient.PostAsync("/__idem/work", null);
        Assert.Equal(HttpStatusCode.NotFound, absent.StatusCode);
    }

    private IdempotencyHostFixture.HostHandle Factory(Probe probe) => hostFixture.Use(probe);

    private WebApplicationFactory<Program> CreateDedicatedFactory(Probe probe) => IdempotencyHostFixture.BuildFactory(
        fixture.ConnectionString,
        () => probe,
        new DelegatingClock(() => probe.Clock),
        new DelegatingLoggerProvider(() => probe.Logs),
        new CommitFault(() => probe, fixture.ConnectionString));

    private async Task WaitForLockWaiter()
    {
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        while (Convert.ToInt32(await fixture.ScalarAsync("SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND wait_event = 'advisory'"), CultureInfo.InvariantCulture) == 0)
            await Task.Delay(20, timeout.Token);
    }

    private async Task AssertCommitted(Probe probe, Guid key, int count)
    {
        await using var db = fixture.CreateContext();
        Assert.Equal(count, await db.IdempotencyKeys.CountAsync(x => x.Key == key));
        Assert.Equal(count, await db.Settings.CountAsync(x => x.Key.StartsWith(probe.Prefix)));
        Assert.Equal(count, await db.AuditLogs.CountAsync(x => x.EntityKey != null && x.EntityKey.StartsWith(probe.Prefix)));
        Assert.Equal(count, await db.OutboxMessages.CountAsync(x => x.Type == probe.Prefix));
    }

    private static async Task AssertProblem(HttpResponseMessage response, HttpStatusCode status, string code)
    {
        Assert.Equal(status, response.StatusCode);
        Assert.Equal("application/problem+json", response.Content.Headers.ContentType?.MediaType);
        using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.Equal(code, json.RootElement.GetProperty("code").GetString());
        Assert.True(json.RootElement.TryGetProperty("traceId", out _));
    }

    private static async Task<HttpResponseMessage> Send(HttpClient client, Guid key, string body = "{\"value\":1}",
        string path = "/__idem/work", string actor = "private-actor", bool replayOnly = false)
    {
        using var request = Request(key.ToString("D"), body, path, actor, replayOnly);
        return await client.SendAsync(request);
    }

    private static HttpRequestMessage Request(string? key, string body = "{\"value\":1}",
        string path = "/__idem/work", string actor = "private-actor", bool replayOnly = false)
    {
        var request = new HttpRequestMessage(HttpMethod.Post, path) { Content = new StringContent(body, Encoding.UTF8, "application/json") };
        if (key is not null) request.Headers.TryAddWithoutValidation("Idempotency-Key", key);
        if (replayOnly) request.Headers.Add("Idempotency-Mode", "replay-only");
        request.Headers.Add("X-Test-Actor", actor);
        request.Headers.Add("Authorization", "Bearer test-secret-token");
        return request;
    }

    private sealed class TestEndpoints : IStartupFilter
    {
        public Action<IApplicationBuilder> Configure(Action<IApplicationBuilder> next) => app =>
        {
            app.Map("/__idem", branch =>
            {
                branch.UseRouting();
                branch.UseMiddleware<CorrelationIdMiddleware>();
                branch.UseMiddleware<ProblemExceptionMiddleware>();
                branch.UseAuthentication();
                branch.UseAuthorization();
                branch.UseMiddleware<IdempotencyRequestBufferingMiddleware>();
                branch.UseEndpoints(endpoints =>
                {
                    Map(endpoints, "/work", "work:v1");
                    Map(endpoints, "/alias", "work:v1");
                    Map(endpoints, "/other", "other:v1");
                    Map(endpoints, "/secure", "secure:v1", csrf: true);
                    endpoints.MapGet("/csrf", (HttpContext http, IAntiforgery antiforgery) =>
                        new CsrfReply(antiforgery.GetAndStoreTokens(http).RequestToken!));
                    endpoints.MapPost("/plain", () => Results.NoContent());
                });
            });
            next(app);
        };

        private static void Map(IEndpointRouteBuilder endpoints, string path, string operation, bool csrf = false)
        {
            var endpoint = endpoints.MapPost(path, async (Input input, HttpContext http, AppDbContext db,
                IUnitOfWork uow, IOutboxWriter outbox, Probe probe, CancellationToken ct) =>
            {
                using var commandCancellation = new CancellationTokenSource();
                var commandToken = probe.CommandCancellationStage is null ? ct : commandCancellation.Token;
                var handler = new TransactionCommandDecorator<TestCommand, Guid>(new TestHandler(db, outbox, probe, commandCancellation), uow);
                Result<Guid> result;
                try { result = await handler.Handle(new TestCommand(input.Value), commandToken); }
                catch (OperationCanceledException exception) when (probe.CommandCancellationStage is not null)
                {
                    Assert.Equal(commandToken, exception.CancellationToken);
                    Assert.True(commandToken.IsCancellationRequested);
                    Assert.False(http.RequestAborted.IsCancellationRequested);
                    probe.CommandCancellationsObserved++;
                    if (!probe.CatchCommandCancellation) throw;
                    probe.SuccessAttemptedAfterCancellation = true;
                    return new IdempotentResponse(201, new { id = Guid.Empty });
                }
                if (probe.Duplicate) await handler.Handle(new TestCommand(input.Value), ct);
                if (!result.IsSuccess && probe.FailFirst != "swallowed") return (object)result.Error.ToProblem(http);
                if (probe.ResponseMode == "arbitrary") return Results.Ok(new { token = "secret" });
                if (probe.ResponseMode == "headers") http.Response.Headers.Append("Set-Cookie", "secret=cookie");
                if (probe.ResponseMode == "write") await http.Response.WriteAsync("secret", ct);
                if (probe.ResponseMode == "start") await http.Response.StartAsync(ct);
                return probe.ResponseMode switch
                {
                    "secret" => new IdempotentResponse(201, new { token = "secret" }),
                    "large" => new IdempotentResponse(201, new { id = new string('x', 65537) }),
                    _ => new IdempotentResponse(201, new { id = result.IsSuccess ? result.Value : Guid.Empty })
                };
            }).RequireAuthorization("allowed");
            if (csrf)
                endpoint.AddEndpointFilter(async (context, next) =>
                {
                    try { await context.HttpContext.RequestServices.GetRequiredService<IAntiforgery>().ValidateRequestAsync(context.HttpContext); }
                    catch (AntiforgeryValidationException)
                    {
                        return new Error("forbidden", "CSRF không hợp lệ.", ErrorType.Forbidden).ToProblem(context.HttpContext);
                    }
                    return await next(context);
                });
            endpoint.WithIdempotency(new IdempotencyEndpoint(operation,
                http => http.User.Identity?.IsAuthenticated == true
                    ? "test:issuer:" + http.User.FindFirstValue(ClaimTypes.NameIdentifier) : null,
                json => json.ValueKind == JsonValueKind.Object && json.EnumerateObject().Count() == 1
                    && json.TryGetProperty("id", out var id) && id.TryGetGuid(out _),
                json => "/__idem/receipt/" + json.GetProperty("id").GetGuid().ToString("D")));
        }
    }

    private sealed record Input(int Value);
    private sealed record CsrfReply(string Token);
    private sealed record TestCommand(int Value) : ICommand<Guid>;
    private sealed class TestHandler(AppDbContext db, IOutboxWriter outbox, Probe probe,
        CancellationTokenSource? commandCancellation = null) : ICommandHandler<TestCommand, Guid>
    {
        public async Task<Result<Guid>> Handle(TestCommand command, CancellationToken cancellationToken)
        {
            var execution = Interlocked.Increment(ref probe.Executions);
            var id = Guid.NewGuid();
            db.Settings.Add(new Setting { Key = probe.Prefix + id.ToString("N"), Value = "{}" });
            outbox.Enqueue(probe.Prefix, JsonSerializer.Serialize(new { id }));
            await db.SaveChangesAsync(cancellationToken);
            probe.Entered.TrySetResult();
            if (probe.Pause) await probe.Release.Task.WaitAsync(cancellationToken);
            if (execution == 1)
            {
                if (probe.CommandCancellationStage == "handler") commandCancellation!.Cancel();
                if (probe.CommandCancellationStage == "unit_of_work_save")
                {
                    // Cancel after the UoW's next save completes, before it can return Success.
                    void CancelAfterSave(object? sender, SavedChangesEventArgs args)
                    {
                        db.SavedChanges -= CancelAfterSave;
                        commandCancellation!.Cancel();
                    }
                    db.SavedChanges += CancelAfterSave;
                }
                if (probe.FailFirst == "exception") throw new InvalidOperationException("private-person@example.com");
                if (probe.FailFirst is "failure" or "swallowed")
                    return Result.Failure<Guid>(Error.BusinessRule("test_failed", "Thất bại."));
            }
            return Result.Success(id);
        }
    }

    internal sealed class Probe
    {
        public string Prefix { get; } = "idem." + Guid.NewGuid().ToString("N") + ".";
        public int Executions;
        public bool Pause { get; set; }
        public bool Duplicate { get; init; }
        public string? CommandCancellationStage { get; init; }
        public bool CatchCommandCancellation { get; init; }
        public int CommandCancellationsObserved;
        public bool SuccessAttemptedAfterCancellation { get; set; }
        public string? FailFirst { get; init; }
        public string? ResponseMode { get; init; }
        public string? CommitFailure { get; init; }
        public int CommitFaultUsed;
        public TestClock Clock { get; } = new();
        public LogCapture Logs { get; } = new();
        public TaskCompletionSource Entered { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource Release { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
    }

    internal sealed class TestClock : IClock
    {
        public DateTimeOffset UtcNow { get; private set; } = new(2026, 11, 17, 9, 0, 0, TimeSpan.Zero);
        public void Advance(TimeSpan duration) => UtcNow += duration;
    }

    internal sealed class DelegatingClock(Func<IClock> current) : IClock
    {
        public DateTimeOffset UtcNow => current().UtcNow;
    }

    internal sealed class DelegatingLoggerProvider(Func<ILoggerProvider> current) : ILoggerProvider
    {
        public ILogger CreateLogger(string categoryName) => new DelegatingLogger(current, categoryName);
        public void Dispose() { }

        private sealed class DelegatingLogger(Func<ILoggerProvider> current, string categoryName) : ILogger
        {
            public IDisposable? BeginScope<TState>(TState state) where TState : notnull => current().CreateLogger(categoryName).BeginScope(state);
            public bool IsEnabled(LogLevel logLevel) => current().CreateLogger(categoryName).IsEnabled(logLevel);
            public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter)
                => current().CreateLogger(categoryName).Log(logLevel, eventId, state, exception, formatter);
        }
    }

    internal sealed class CommitFault(Func<Probe> getProbe, string connectionString) : DbTransactionInterceptor
    {
        public override async ValueTask<InterceptionResult> TransactionCommittingAsync(DbTransaction transaction,
            TransactionEventData eventData, InterceptionResult result, CancellationToken cancellationToken = default)
        {
            var probe = getProbe();
            if (probe.CommitFailure == "before" && Interlocked.Exchange(ref probe.CommitFaultUsed, 1) == 0)
                throw new InvalidOperationException("injected pre-commit failure");
            if (probe.CommitFailure == "disconnect" && Interlocked.Exchange(ref probe.CommitFaultUsed, 1) == 0)
            {
                var pid = ((Npgsql.NpgsqlConnection)transaction.Connection!).ProcessID;
                await using var killer = new Npgsql.NpgsqlConnection(connectionString);
                await killer.OpenAsync(cancellationToken);
                await using var command = new Npgsql.NpgsqlCommand("SELECT pg_terminate_backend(@pid)", killer);
                command.Parameters.AddWithValue("pid", pid);
                Assert.Equal(true, await command.ExecuteScalarAsync(cancellationToken));
            }
            return result;
        }
        public override Task TransactionCommittedAsync(DbTransaction transaction, TransactionEndEventData eventData,
            CancellationToken cancellationToken = default)
        {
            var probe = getProbe();
            if (probe.CommitFailure == "after" && Interlocked.Exchange(ref probe.CommitFaultUsed, 1) == 0)
                throw new InvalidOperationException("injected lost commit acknowledgement");
            return Task.CompletedTask;
        }
    }

    internal sealed class TestAuthentication(IOptionsMonitor<AuthenticationSchemeOptions> options,
        ILoggerFactory logger, System.Text.Encodings.Web.UrlEncoder encoder)
        : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
    {
        protected override Task<AuthenticateResult> HandleAuthenticateAsync()
        {
            var actor = Request.Headers["X-Test-Actor"].ToString();
            if (actor.Length == 0) return Task.FromResult(AuthenticateResult.NoResult());
            var identity = new ClaimsIdentity([new Claim(ClaimTypes.NameIdentifier, actor),
                new Claim("allowed", actor == "denied" ? "no" : "yes")], "test");
            return Task.FromResult(AuthenticateResult.Success(new AuthenticationTicket(new ClaimsPrincipal(identity), "test")));
        }
    }

    internal sealed class LogCapture : ILoggerProvider
    {
        public System.Collections.Concurrent.ConcurrentQueue<string> Messages { get; } = new();
        public ILogger CreateLogger(string categoryName) => new Capture(Messages);
        public void Dispose() { }
        private sealed class Capture(System.Collections.Concurrent.ConcurrentQueue<string> messages) : ILogger
        {
            public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
            public bool IsEnabled(LogLevel logLevel) => true;
            public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter)
                => messages.Enqueue(formatter(state, exception) + exception?.ToString());
        }
    }

    internal static IStartupFilter CreateTestEndpoints() => new TestEndpoints();
}

public sealed class IdempotencyHostFixture : IAsyncLifetime
{
    private WebApplicationFactory<Program> _factory = null!;
    private IdempotencyTests.Probe _current = new();

    public PlatformDatabaseFixture Database { get; } = new();

    public async Task InitializeAsync()
    {
        await Database.InitializeAsync();
        _factory = BuildFactory(
            Database.ConnectionString,
            () => _current,
            new IdempotencyTests.DelegatingClock(() => _current.Clock),
            new IdempotencyTests.DelegatingLoggerProvider(() => _current.Logs),
            new IdempotencyTests.CommitFault(() => _current, Database.ConnectionString));
        _ = _factory.Server;
    }

    public async Task DisposeAsync()
    {
        await _factory.DisposeAsync();
        await Database.DisposeAsync();
    }

    internal HostHandle Use(IdempotencyTests.Probe probe)
    {
        _current = probe;
        return new HostHandle(_factory);
    }

    internal static WebApplicationFactory<Program> BuildFactory(
        string connectionString,
        Func<IdempotencyTests.Probe> getProbe,
        IClock clock,
        ILoggerProvider loggerProvider,
        DbTransactionInterceptor interceptor) => new WebApplicationFactory<Program>()
        .WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment("Test");
            builder.ConfigureAppConfiguration((_, configuration) => configuration.AddInMemoryCollection(
                new Dictionary<string, string?> { ["ConnectionStrings:Default"] = connectionString }));
            builder.ConfigureServices(services =>
            {
                services.RemoveAll<IHostedService>();
                services.AddScoped(_ => getProbe());
                services.AddSingleton(clock);
                services.AddSingleton(loggerProvider);
                services.AddDbContext<AppDbContext>(options => options
                    .UseModel(SharedPostgresServer.SharedModel)
                    .AddInterceptors(interceptor));
                services.AddAuthentication("test").AddScheme<AuthenticationSchemeOptions, IdempotencyTests.TestAuthentication>("test", _ => { });
                services.AddAuthorization(options => options.AddPolicy("allowed", policy => policy.RequireAuthenticatedUser().RequireClaim("allowed", "yes")));
                services.AddAntiforgery(options => options.HeaderName = "X-CSRF-TOKEN");
                services.AddSingleton(IdempotencyTests.CreateTestEndpoints());
            });
        });

    internal sealed class HostHandle(WebApplicationFactory<Program> factory) : IDisposable
    {
        public IServiceProvider Services => factory.Services;
        public TestServer Server => factory.Server;
        public HttpClient CreateClient() => factory.CreateClient();
        public HttpClient CreateClient(WebApplicationFactoryClientOptions options) => factory.CreateClient(options);
        public void Dispose() { }
    }
}
