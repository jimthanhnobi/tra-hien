using System.Security.Claims;
using TeaPremium.Api.Iam;
using TeaPremium.Api.Middleware;
using TeaPremium.Application.Outbox;
using TeaPremium.Application.UseCases;

namespace TeaPremium.Api.Outbox;

internal static class SystemMessageEndpoints
{
    internal static void MapSystemMessages(this IEndpointRouteBuilder endpoints)
    {
        var group = endpoints.MapGroup("/api/v1/admin/system").WithTags("System").RequireAuthorization(AdminSecurity.Owner);

        group.MapGet("/outbox", async (
            HttpContext http,
            IQueryHandler<ListSystemOutbox, SystemOutboxPage> handler,
            CancellationToken ct,
            string status = OutboxStatuses.Dead,
            int page = 1,
            int pageSize = 20) =>
        {
            var result = await handler.Handle(new ListSystemOutbox(status, page, pageSize), ct);
            return result.IsSuccess ? Results.Ok(result.Value) : result.Error.ToProblem(http);
        })
        .WithDescription("status is dead (default) or pending. Message contents and recipients are never returned.")
        .Produces<SystemOutboxPage>()
        .ProducesProblem(400).ProducesProblem(401).ProducesProblem(403);

        group.MapPost("/outbox/{id:guid}/retry", async (
            Guid id,
            HttpContext http,
            ICommandHandler<RetrySystemOutboxMessage, SystemOutboxMessageView> handler,
            CancellationToken ct) =>
        {
            if (!Guid.TryParse(http.User.FindFirstValue(ClaimTypes.NameIdentifier), out var staffId))
                return AdminSecurity.Problem(http, 401, "unauthenticated");
            var result = await handler.Handle(new RetrySystemOutboxMessage(id, staffId), ct);
            return result.IsSuccess ? Results.Ok(result.Value) : result.Error.ToProblem(http);
        })
        .WithDescription("Only a dead message can be queued again; any other state is 409 invalid_status_transition.")
        .WithMetadata(new RequireCsrfHeader())
        .Produces<SystemOutboxMessageView>()
        .ProducesProblem(400).ProducesProblem(401).ProducesProblem(403).ProducesProblem(404).ProducesProblem(409);

        group.MapGet("/notifications", async (
            HttpContext http,
            IQueryHandler<ListSystemNotifications, SystemNotificationPage> handler,
            CancellationToken ct,
            string? channel = null,
            string? status = null,
            int page = 1,
            int pageSize = 20) =>
        {
            var result = await handler.Handle(new ListSystemNotifications(channel, status, page, pageSize), ct);
            return result.IsSuccess ? Results.Ok(result.Value) : result.Error.ToProblem(http);
        })
        .WithDescription("Delivery log. channel is email or telegram; status is queued, sent or failed.")
        .Produces<SystemNotificationPage>()
        .ProducesProblem(400).ProducesProblem(401).ProducesProblem(403);
    }
}
