using TeaPremium.Api.Iam;
using TeaPremium.Api.Middleware;
using TeaPremium.Application.Reports;
using TeaPremium.Application.UseCases;

namespace TeaPremium.Api.Reports;

public static class DashboardEndpoints
{
    public static void MapDashboard(this IEndpointRouteBuilder endpoints)
    {
        endpoints.MapGet("/api/v1/admin/dashboard", GetAsync)
            .WithTags("Reports")
            .RequireAuthorization(AdminSecurity.Ready)
            .WithDescription(
                "Permission-scoped operational and monthly revenue summary (FR-FIN-08). " +
                "Missing permissions return null sections or null *Vnd fields, never 0. " +
                "Never includes PII or cost/profit fields. Always served with Cache-Control: no-store.")
            .Produces<DashboardView>()
            .ProducesProblem(401)
            .ProducesProblem(403);
    }

    private static async Task<IResult> GetAsync(
        HttpContext http,
        IQueryHandler<GetDashboardQuery, DashboardView> handler,
        CancellationToken ct)
    {
        var scope = new DashboardScope(
            CanReadOrders: Has(http, "orders.read"),
            CanWritePayments: Has(http, "payments.write"),
            CanReadFinance: Has(http, "finance.read"),
            CanReadInventoryAlerts: Has(http, "inventory.read") && Has(http, "inventory.write"),
            CanReadCustomers: Has(http, "customers.read"),
            CanManageStaff: Has(http, "staff.manage"));

        var result = await handler.Handle(new GetDashboardQuery(scope), ct);
        return result.IsSuccess ? Results.Ok(result.Value) : result.Error.ToProblem(http);
    }

    private static bool Has(HttpContext http, string permission) =>
        http.User.HasClaim("permission", permission);
}
