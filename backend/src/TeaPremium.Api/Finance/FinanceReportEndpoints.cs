using TeaPremium.Api.Iam;
using TeaPremium.Api.Middleware;
using TeaPremium.Application.Finance;
using TeaPremium.Application.UseCases;

namespace TeaPremium.Api.Finance;

public static class FinanceReportEndpoints
{
    public static void MapFinanceReports(this IEndpointRouteBuilder endpoints)
    {
        var group = endpoints.MapGroup("/api/v1/admin/reports")
            .WithTags("Reports");

        group.MapGet("/pnl", async (
            string? from,
            string? to,
            bool? includeBackfilled,
            IQueryHandler<GetPnlReportQuery, PnlReportView> handler,
            HttpContext http,
            CancellationToken ct) =>
        {
            var result = await handler.Handle(
                new GetPnlReportQuery(from, to, includeBackfilled ?? false),
                ct);
            return result.IsSuccess ? Results.Ok(result.Value) : result.Error.ToProblem(http);
        })
            .RequireAuthorization(AdminSecurity.Ready, "finance.read", "costs.read")
            .WithDescription(
                "Profit & Loss report (BR-FIN-01..03, GAP-P4-01/07/08) over half-open Vietnam calendar range [from, to) " +
                "(default: current Vietnam month, max 5 years). Requires both finance.read and costs.read (fail-closed). " +
                "Executes inside a read-only RepeatableRead snapshot using signed checked long arithmetic (no clamping < 0) " +
                "and includes BR-FIN-03 + G16 data completeness indicators.")
            .Produces<PnlReportView>()
            .ProducesProblem(400)
            .ProducesProblem(401)
            .ProducesProblem(403);
    }
}
