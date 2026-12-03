using TeaPremium.Api.Iam;
using TeaPremium.Api.Middleware;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Orders;
using TeaPremium.Application.Results;
using TeaPremium.Application.UseCases;

namespace TeaPremium.Api.Orders;

internal static class AdminOrderAuditEndpoints
{
    private static readonly HashSet<string> QueryParameters = new(StringComparer.OrdinalIgnoreCase)
    {
        "entityType", "entityId", "page", "pageSize"
    };

    internal static void MapAdminOrderAudit(this IEndpointRouteBuilder endpoints)
    {
        endpoints.MapGet("/api/v1/admin/audit", async (
            HttpContext http,
            IQueryHandler<ListAdminOrderAudit, CatalogPage<AdminOrderAuditEntry>> handler,
            string entityType,
            Guid entityId,
            CancellationToken ct,
            int page = 1,
            int pageSize = 20) =>
        {
            if (entityType != "sales.orders" || http.Request.Query.Any(parameter =>
                parameter.Value.Count != 1 || !QueryParameters.Contains(parameter.Key)))
                return new Error("validation_failed", "Tham số truy vấn audit đơn hàng không hợp lệ.", ErrorType.Validation).ToProblem(http);

            var result = await handler.Handle(new ListAdminOrderAudit(entityId, page, pageSize), ct);
            return result.IsSuccess ? Results.Ok(result.Value) : result.Error.ToProblem(http);
        })
        .WithTags("Admin orders")
        .RequireAuthorization(AdminSecurity.Ready, "orders.read", "audit.read")
        .Produces<CatalogPage<AdminOrderAuditEntry>>()
        .ProducesProblem(400).ProducesProblem(401).ProducesProblem(403);
    }
}
