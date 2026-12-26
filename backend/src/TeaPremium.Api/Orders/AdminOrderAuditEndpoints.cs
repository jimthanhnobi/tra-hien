using TeaPremium.Api.Iam;
using TeaPremium.Api.Middleware;
using TeaPremium.Application.Audit;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Orders;
using TeaPremium.Application.Results;
using TeaPremium.Application.UseCases;

namespace TeaPremium.Api.Orders;

internal static class AdminOrderAuditEndpoints
{
    private static readonly HashSet<string> QueryParameters = new(StringComparer.OrdinalIgnoreCase)
    {
        "entityType", "entityId", "actorId", "from", "to", "page", "pageSize"
    };

    // audit.read alone does not open the records of a module: its own read permission is needed as well.
    private static readonly (string Module, string Permission)[] ModulePermissions =
    [
        ("sales", "orders.read"),
        ("crm", "customers.read"),
        ("finance", "finance.read"),
        ("marketing", "marketing.write")
    ];

    internal static void MapAdminOrderAudit(this IEndpointRouteBuilder endpoints)
    {
        endpoints.MapGet("/api/v1/admin/audit", async (
            HttpContext http,
            IQueryHandler<ListAdminOrderAudit, CatalogPage<AdminOrderAuditEntry>> orderHandler,
            IQueryHandler<ListAuditLog, CatalogPage<AdminOrderAuditEntry>> handler,
            CancellationToken ct,
            string? entityType = null,
            Guid? entityId = null,
            Guid? actorId = null,
            DateOnly? from = null,
            DateOnly? to = null,
            int page = 1,
            int pageSize = 20) =>
        {
            if (http.Request.Query.Any(parameter =>
                parameter.Value.Count != 1 || !QueryParameters.Contains(parameter.Key)))
                return Invalid(http);

            var hiddenModules = ModulePermissions
                .Where(x => !http.User.HasClaim("permission", x.Permission))
                .Select(x => x.Module)
                .ToArray();
            if (entityType is not null && hiddenModules.Contains(entityType.Split('.')[0]))
                return AdminSecurity.Problem(http, 403, "forbidden");
            if (entityType == "sales.orders")
            {
                // The history of an order is read one order at a time.
                if (entityId is null || actorId is not null || from is not null || to is not null) return Invalid(http);
                var orderResult = await orderHandler.Handle(new ListAdminOrderAudit(entityId.Value, page, pageSize), ct);
                return orderResult.IsSuccess ? Results.Ok(orderResult.Value) : orderResult.Error.ToProblem(http);
            }

            var result = await handler.Handle(new ListAuditLog(
                entityType, entityId, actorId, from, to, hiddenModules,
                http.User.HasClaim("permission", "costs.read"), page, pageSize), ct);
            return result.IsSuccess ? Results.Ok(result.Value) : result.Error.ToProblem(http);
        })
        .WithTags("Admin orders")
        .WithDescription("Newest first. from and to are Vietnam dates and to is exclusive. Order, customer, finance and marketing records also need orders.read, customers.read, finance.read or marketing.write. entityType=sales.orders needs entityId and takes no other filter.")
        .RequireAuthorization(AdminSecurity.Ready, "audit.read")
        .Produces<CatalogPage<AdminOrderAuditEntry>>()
        .ProducesProblem(400).ProducesProblem(401).ProducesProblem(403);
    }

    private static IResult Invalid(HttpContext http) =>
        new Error("validation_failed", "Tham số truy vấn nhật ký không hợp lệ.", ErrorType.Validation).ToProblem(http);
}
