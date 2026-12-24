using System.Net;
using System.Net.Http.Json;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using TeaPremium.Application.Notifications;
using TeaPremium.Application.Outbox;
using TeaPremium.Infrastructure.Notifications;
using TeaPremium.Infrastructure.Outbox;
using TeaPremium.Infrastructure.Persistence;
using static TeaPremium.IntegrationTests.CustomersApiTests;

namespace TeaPremium.IntegrationTests;

public sealed class SystemMessagesApiTests(PlatformDatabaseFixture fixture) : IClassFixture<PlatformDatabaseFixture>
{
    private const string Outbox = "/api/v1/admin/system/outbox";
    private const string Notifications = "/api/v1/admin/system/notifications";
    private const string ChatId = "-100777888";
    private static readonly string[] NoEmails = [];

    [Fact]
    public async Task ListsShowStateWithoutRecipientContentOrToken()
    {
        await using var h = await P009Harness.CreateAsync(fixture);
        await h.LoginAsync();
        var orderId = Guid.CreateVersion7();
        var hash = NotificationContracts.HashRecipient(ChatId);
        var dead = await InsertDeliveryAsync(h, orderId, hash, "dead", "telegram_timeout");
        await InsertMessageAsync(h, "OrderPlaced", """{"secret":"PayloadMarker"}""", "dead", "System.Exception: 0904999999");
        await InsertMessageAsync(h, "OrderPlaced", "{}", "processed", null);
        await InsertLogAsync(h, orderId, hash, "failed", "telegram_timeout");
        await InsertLogAsync(h, Guid.CreateVersion7(), hash, "sent", null);

        var outboxJson = await h.Client.GetStringAsync(Outbox);
        var logJson = await h.Client.GetStringAsync(Notifications);
        foreach (var json in new[] { outboxJson, logJson })
        {
            Assert.DoesNotContain(hash, json, StringComparison.Ordinal);
            Assert.DoesNotContain("BodyMarker", json, StringComparison.Ordinal);
            Assert.DoesNotContain("PayloadMarker", json, StringComparison.Ordinal);
            Assert.DoesNotContain("0904999999", json, StringComparison.Ordinal);
        }

        var outbox = (await h.Client.GetFromJsonAsync<SystemOutboxPage>(Outbox + "?status=dead"))!;
        Assert.Equal(2, outbox.TotalItems);
        Assert.Equal(new SystemNotificationRef("telegram", "order_placed_shop", "order", orderId), outbox.Items.Single(x => x.Id == dead).Notification);
        var other = outbox.Items.Single(x => x.Id != dead);
        Assert.Null(other.Notification);
        Assert.Equal("unknown", other.LastError);

        var failed = Assert.Single((await h.Client.GetFromJsonAsync<SystemNotificationPage>(Notifications + "?status=failed&channel=telegram"))!.Items);
        Assert.Equal(("telegram_timeout", dead, "dead"), (failed.Error, failed.OutboxMessageId, failed.OutboxStatus));
        var sent = Assert.Single((await h.Client.GetFromJsonAsync<SystemNotificationPage>(Notifications + "?status=sent"))!.Items);
        Assert.Null(sent.OutboxMessageId);

        foreach (var invalid in new[] { Outbox + "?status=processed", Outbox + "?page=0", Notifications + "?channel=sms", Notifications + "?status=dead", Notifications + "?pageSize=101" })
        {
            using var rejected = await h.Client.GetAsync(invalid);
            Assert.Equal(HttpStatusCode.BadRequest, rejected.StatusCode);
        }
    }

    [Fact]
    public async Task OnlyTheOwnerCanReadOrRetry()
    {
        await using var h = await P009Harness.CreateAsync(fixture);
        await h.LoginAsync();
        var sales = await CreateStaffAsync(h, "sales");
        var id = await InsertMessageAsync(h, "OrderPlaced", "{}", "dead", "handler_failed");

        using (var withoutCsrf = await h.Client.PostAsync($"{Outbox}/{id}/retry", null))
            Assert.False(withoutCsrf.IsSuccessStatusCode);
        using var anonymous = h.Factory.CreateClient(new WebApplicationFactoryClientOptions { BaseAddress = new Uri("https://localhost") });
        using (var unauthenticated = await anonymous.GetAsync(Outbox))
            Assert.Equal(HttpStatusCode.Unauthorized, unauthenticated.StatusCode);

        await h.LoginAsync(sales, StaffNewPassword);
        foreach (var path in new[] { Outbox, Notifications })
        {
            using var denied = await h.Client.GetAsync(path);
            Assert.Equal(HttpStatusCode.Forbidden, denied.StatusCode);
        }

        using (var denied = await h.MutateAsync(HttpMethod.Post, $"{Outbox}/{id}/retry", new { }))
            Assert.Equal(HttpStatusCode.Forbidden, denied.StatusCode);
        await using var db = h.OwnerContext();
        Assert.Equal("dead", (await db.OutboxMessages.SingleAsync(x => x.Id == id)).Status);
    }

    [Fact]
    public async Task RepeatedOrConcurrentRetrySendsOnce()
    {
        var telegram = new FakeTelegramHttpMessageHandler();
        await using var h = await CreateTelegramHarnessAsync(telegram);
        var orderId = Guid.CreateVersion7();
        var hash = NotificationContracts.HashRecipient(ChatId);
        var id = await InsertDeliveryAsync(h, orderId, hash, "dead", "telegram_server_error");
        await InsertLogAsync(h, orderId, hash, "failed", "telegram_server_error");

        // Two clicks at once: one is accepted, the other is told the message is already queued.
        var answers = await Task.WhenAll(
            h.MutateAsync(HttpMethod.Post, $"{Outbox}/{id}/retry", new { }),
            h.MutateAsync(HttpMethod.Post, $"{Outbox}/{id}/retry", new { }));
        Assert.Equal([HttpStatusCode.OK, HttpStatusCode.Conflict], answers.Select(x => x.StatusCode).Order());
        await AssertProblemAsync(answers.Single(x => x.StatusCode == HttpStatusCode.Conflict), HttpStatusCode.Conflict, "invalid_status_transition");
        foreach (var answer in answers) answer.Dispose();

        await DispatchAsync(h);
        // The first answer was lost and the person clicks again after the send.
        using (var late = await h.MutateAsync(HttpMethod.Post, $"{Outbox}/{id}/retry", new { }))
            await AssertProblemAsync(late, HttpStatusCode.Conflict, "invalid_status_transition");
        await DispatchAsync(h);

        Assert.Single(telegram.Requests);
        var log = Assert.Single((await h.Client.GetFromJsonAsync<SystemNotificationPage>(Notifications))!.Items);
        Assert.Equal(("sent", null, null), (log.Status, log.Error, log.OutboxMessageId?.ToString()));

        using var missing = await h.MutateAsync(HttpMethod.Post, $"{Outbox}/{Guid.CreateVersion7()}/retry", new { });
        await AssertProblemAsync(missing, HttpStatusCode.NotFound, "not_found");
    }

    [Fact]
    public async Task RetryOfAMessageThatWasInFactDeliveredDoesNotSendAgain()
    {
        var telegram = new FakeTelegramHttpMessageHandler();
        await using var h = await CreateTelegramHarnessAsync(telegram);
        var orderId = Guid.CreateVersion7();
        var hash = NotificationContracts.HashRecipient(ChatId);
        var id = await InsertDeliveryAsync(h, orderId, hash, "dead", "handler_failed");
        await InsertLogAsync(h, orderId, hash, "sent", null);

        using (var retry = await h.MutateAsync(HttpMethod.Post, $"{Outbox}/{id}/retry", new { }))
            Assert.Equal(HttpStatusCode.OK, retry.StatusCode);
        await DispatchAsync(h);

        Assert.Empty(telegram.Requests);
        await using var db = h.OwnerContext();
        Assert.Equal("processed", (await db.OutboxMessages.SingleAsync(x => x.Id == id)).Status);
    }

    private async Task<P009Harness> CreateTelegramHarnessAsync(FakeTelegramHttpMessageHandler telegram)
    {
        var h = await P009Harness.CreateAsync(fixture, services =>
        {
            services.RemoveAll<NotificationOptions>();
            services.RemoveAll<TelegramHttpClient>();
            services.RemoveAll<TelegramRateLimiter>();
            var options = new NotificationOptions
            {
                TelegramBotToken = "999999:TEST-ONLY-TOKEN",
                TelegramBaseUrl = NotificationOptions.DefaultTelegramBaseUrl,
                AdminBaseUrl = "https://admin.example.test"
            };
            services.AddSingleton(options);
            services.AddSingleton(new TelegramHttpClient(telegram, options, disposeHandler: false));
            services.AddSingleton(provider => new TelegramRateLimiter(
                provider.GetRequiredService<TeaPremium.Application.Time.IClock>(), TimeProvider.System, TimeSpan.Zero));
        });
        await h.LoginAsync();
        var current = (await h.Client.GetFromJsonAsync<TeaPremium.Application.Settings.SettingsGroup>("/api/v1/admin/settings/notify"))!;
        using var put = await h.MutateAsync(HttpMethod.Put, "/api/v1/admin/settings/notify", new
        {
            version = current.Version,
            values = new Dictionary<string, object?> { ["notify.telegram_chat_id"] = ChatId, ["notify.shop_emails"] = NoEmails }
        });
        Assert.Equal(HttpStatusCode.OK, put.StatusCode);
        return h;
    }

    private static async Task DispatchAsync(P009Harness h)
    {
        await using var scope = h.Factory.Services.CreateAsyncScope();
        await scope.ServiceProvider.GetRequiredService<OutboxBatchProcessor>().ProcessAsync(20, default);
    }

    private static Task<Guid> InsertDeliveryAsync(P009Harness h, Guid orderId, string recipientHash, string status, string? error) =>
        InsertMessageAsync(h, NotificationContracts.DeliveryMessageType,
            NotificationDeliveryPayload.Serialize(new NotificationDeliveryPayload(
                NotificationChannels.Telegram, NotificationTemplateNames.OrderPlacedShop, NotificationRefTypes.Order,
                orderId, recipientHash, null, "<b>BodyMarker</b>", null)), status, error);

    private static async Task<Guid> InsertMessageAsync(P009Harness h, string type, string payload, string status, string? error)
    {
        var id = Guid.CreateVersion7();
        var time = DateTime.UtcNow.AddMinutes(-5);
        await using var db = h.OwnerContext();
        db.OutboxMessages.Add(new OutboxMessage
        {
            Id = id,
            Type = type,
            Payload = payload,
            OccurredAt = time,
            AvailableAt = time,
            Attempts = status == "dead" ? 10 : 0,
            Status = status,
            LastError = error,
            ProcessedAt = status == "processed" ? time : null
        });
        await db.SaveChangesAsync();
        return id;
    }

    private static async Task InsertLogAsync(P009Harness h, Guid orderId, string recipientHash, string status, string? error)
    {
        await using var db = h.OwnerContext();
        db.NotificationLogs.Add(new NotificationLog
        {
            Id = Guid.CreateVersion7(),
            Channel = "telegram",
            Template = NotificationTemplateNames.OrderPlacedShop,
            RecipientHash = recipientHash,
            RefType = "order",
            RefId = orderId,
            Status = status,
            Error = error,
            CreatedAt = DateTime.UtcNow,
            SentAt = status == "sent" ? DateTime.UtcNow : null
        });
        await db.SaveChangesAsync();
    }
}
