using System.Text.Json.Nodes;
using Microsoft.OpenApi;
using TeaPremium.Api.Iam;
using TeaPremium.Api.Middleware;
using TeaPremium.Application.Finance;
using TeaPremium.Application.UseCases;
using TeaPremium.Domain.Finance;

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

        group.MapGet("/channels", async (
            string? from,
            string? to,
            string? by,
            bool? includeBackfilled,
            IQueryHandler<GetChannelReportQuery, ChannelReportView> handler,
            HttpContext http,
            CancellationToken ct) =>
        {
            var result = await handler.Handle(
                new GetChannelReportQuery(from, to, by, includeBackfilled ?? false),
                ct);
            return result.IsSuccess ? Results.Ok(result.Value) : result.Error.ToProblem(http);
        })
            .RequireAuthorization(AdminSecurity.Ready, "finance.read", "costs.read")
            .WithDescription(
                "Channel or acquisition-source profitability report (BR-FIN-05, AC-P4-03, GAP-P4-02/05/07/08) over half-open Vietnam calendar range [from, to). " +
                "Requires by=sales_channel|acquisition_source and both finance.read and costs.read (fail-closed). " +
                "Reconciles 100% of Net Revenue, COGS, Gross Profit, and Marketing (mapped + unmappedMarketingVnd) with P&L, " +
                "reports profitAfterMarketingVnd = GP - M (excludes F and X; never named CM2), and includes BR-FIN-03 + G16 completeness.")
            .Produces<ChannelReportView>()
            .ProducesProblem(400)
            .ProducesProblem(401)
            .ProducesProblem(403)
            .AddOpenApiOperationTransformer((operation, _, _) =>
            {
                if (operation.Parameters is not null)
                {
                    for (var i = 0; i < operation.Parameters.Count; i++)
                    {
                        if (operation.Parameters[i] is OpenApiParameter param
                            && string.Equals(param.Name, "by", StringComparison.Ordinal))
                        {
                            param.Required = true;
                            param.Schema = new OpenApiSchema
                            {
                                Type = JsonSchemaType.String,
                                Enum = ChannelReportDimension.All.Select(v => (JsonNode)JsonValue.Create(v)!).ToList()
                            };
                            break;
                        }
                    }
                }
                return Task.CompletedTask;
            });

        group.MapGet("/cashflow", async (
            string? from,
            string? to,
            IQueryHandler<GetCashflowReportQuery, CashflowReportView> handler,
            HttpContext http,
            CancellationToken ct) =>
        {
            var result = await handler.Handle(
                new GetCashflowReportQuery(from, to),
                ct);
            return result.IsSuccess ? Results.Ok(result.Value) : result.Error.ToProblem(http);
        })
            .RequireAuthorization(AdminSecurity.Ready, "finance.read")
            .WithDescription(
                "Cashflow report (BR-FIN-04, GAP-P4-07/08/11) over half-open Vietnam calendar range [from, to). " +
                "Requires finance.read only (does not require costs.read; never exposes COGS, profit, or PII). " +
                "Prevents COD double-counting by summing confirmed bank_transfer/cash payments plus cod_settlements.net_received_vnd " +
                "(excluding payments.method='cod'), deducts all refunds, reports live awaiting_settlement COD balance, " +
                "and separates expensesInPeriodVnd as a reference figure.")
            .Produces<CashflowReportView>()
            .ProducesProblem(400)
            .ProducesProblem(401)
            .ProducesProblem(403);

        group.MapGet("/products", async (
            string? from,
            string? to,
            string? groupBy,
            string? sortBy,
            bool? includeBackfilled,
            int? page,
            int? pageSize,
            IQueryHandler<GetProductReportQuery, ProductReportView> handler,
            HttpContext http,
            CancellationToken ct) =>
        {
            var result = await handler.Handle(
                new GetProductReportQuery(
                    from,
                    to,
                    groupBy,
                    sortBy,
                    includeBackfilled ?? false,
                    page ?? 1,
                    pageSize ?? 50),
                ct);
            return result.IsSuccess ? Results.Ok(result.Value) : result.Error.ToProblem(http);
        })
            .RequireAuthorization(AdminSecurity.Ready, "finance.read", "costs.read")
            .WithDescription(
                "Product/type/material/artisan profitability report (BR-FIN-07, GAP-P4-03/07/08/09) over half-open Vietnam calendar range [from, to). " +
                "Requires both finance.read and costs.read (fail-closed). Allocates order.discount_vnd across order lines via Largest Remainder " +
                "(tie-break order_lines.id ASC) so sum(line_R1) == P&L.R1 and sum(line_C1) == P&L.C1 across all 4 groupBy dimensions, " +
                "groups NULL material/artisan into \"Chưa phân loại\", preserves signed line_GP without clamping, and includes BR-FIN-03 + G16 completeness.")
            .Produces<ProductReportView>()
            .ProducesProblem(400)
            .ProducesProblem(401)
            .ProducesProblem(403)
            .AddOpenApiOperationTransformer((operation, _, _) =>
            {
                if (operation.Parameters is not null)
                {
                    foreach (var p in operation.Parameters)
                    {
                        if (p is not OpenApiParameter param)
                            continue;

                        if (string.Equals(param.Name, "groupBy", StringComparison.Ordinal))
                        {
                            param.Required = false;
                            param.Schema = new OpenApiSchema
                            {
                                Type = JsonSchemaType.String,
                                Enum = ProductReportGroupBy.All.Select(v => (JsonNode)JsonValue.Create(v)!).ToList(),
                                Default = JsonValue.Create(ProductReportGroupBy.Product)
                            };
                        }
                        else if (string.Equals(param.Name, "sortBy", StringComparison.Ordinal))
                        {
                            param.Required = false;
                            param.Schema = new OpenApiSchema
                            {
                                Type = JsonSchemaType.String,
                                Enum = ProductReportSortBy.All.Select(v => (JsonNode)JsonValue.Create(v)!).ToList(),
                                Default = JsonValue.Create(ProductReportSortBy.Revenue)
                            };
                        }
                    }
                }
                return Task.CompletedTask;
            });

        group.MapGet("/slow-stock", async (
            int? days,
            int? page,
            int? pageSize,
            IQueryHandler<GetSlowStockReportQuery, SlowStockReportView> handler,
            HttpContext http,
            CancellationToken ct) =>
        {
            var result = await handler.Handle(
                new GetSlowStockReportQuery(
                    days ?? SlowStockCalculator.DefaultDays,
                    page ?? 1,
                    pageSize ?? 50),
                ct);
            return result.IsSuccess ? Results.Ok(result.Value) : result.Error.ToProblem(http);
        })
            .RequireAuthorization(AdminSecurity.Ready, "finance.read", "costs.read")
            .WithDescription(
                "Slow-moving inventory report (BR-FIN-07, GAP-P4-03/07/09). Requires both finance.read and costs.read (fail-closed). " +
                "Filters variants with on_hand > 0 and COALESCE(last_sale_at, last_inbound_at, variant.created_at) <= cutoff(days) " +
                "(default days=90, range 1..3650), retains inactive variants still holding stock capital, and reports inventoryValueVnd and missingAvgCostCount.")
            .Produces<SlowStockReportView>()
            .ProducesProblem(400)
            .ProducesProblem(401)
            .ProducesProblem(403)
            .AddOpenApiOperationTransformer((operation, _, _) =>
            {
                if (operation.Parameters is not null)
                {
                    foreach (var p in operation.Parameters)
                    {
                        if (p is OpenApiParameter param && string.Equals(param.Name, "days", StringComparison.Ordinal))
                        {
                            param.Required = false;
                            param.Schema = new OpenApiSchema
                            {
                                Type = JsonSchemaType.Integer,
                                Format = "int32",
                                Default = JsonValue.Create(SlowStockCalculator.DefaultDays)
                            };
                            break;
                        }
                    }
                }
                return Task.CompletedTask;
            });

        group.MapGet("/customers", async (
            string? from,
            string? to,
            bool? includeBackfilled,
            IQueryHandler<GetCustomerReportQuery, CustomerReportView> handler,
            HttpContext http,
            CancellationToken ct) =>
        {
            var result = await handler.Handle(
                new GetCustomerReportQuery(from, to, includeBackfilled ?? false),
                ct);
            return result.IsSuccess ? Results.Ok(result.Value) : result.Error.ToProblem(http);
        })
            .RequireAuthorization(AdminSecurity.Ready, "finance.read")
            .WithDescription(
                "Customer analytics report (BR-FIN-06, GAP-P4-03/07/08/09) over half-open Vietnam calendar range [from, to). " +
                "Requires finance.read only (does not require costs.read; exposes zero PII and zero COGS/profit). " +
                "Partitions active customers in period into mutually exclusive returning (had_legacy_purchase or >= 1 valid BR-RET-04 delivered order before fromUtc, incl. backfill) " +
                "and new (complement, guaranteeing new + returning == activeCustomers), plus repeat purchase rate and half-up AOV.")
            .Produces<CustomerReportView>()
            .ProducesProblem(400)
            .ProducesProblem(401)
            .ProducesProblem(403);
    }
}
