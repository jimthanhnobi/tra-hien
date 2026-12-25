using System.Text.Json.Nodes;
using Microsoft.OpenApi;
using TeaPremium.Api.Iam;
using TeaPremium.Api.Middleware;
using TeaPremium.Application.Finance;
using TeaPremium.Application.Results;
using TeaPremium.Application.Time;
using TeaPremium.Application.UseCases;
using TeaPremium.Domain.Finance;

namespace TeaPremium.Api.Finance;

public static partial class FinanceReportEndpoints
{
    [LoggerMessage(
        EventId = 51,
        Level = LogLevel.Information,
        Message = "Revenue export generated; correlation_id={CorrelationId} year={Year} month={Month} include_backfilled={IncludeBackfilled} orders={OrderCount} prior_refunds={PriorRefundCount} bytes={ByteLength}")]
    private static partial void LogRevenueExportGenerated(
        ILogger logger,
        string correlationId,
        int year,
        int? month,
        bool includeBackfilled,
        long orderCount,
        long priorRefundCount,
        int byteLength);

    [LoggerMessage(
        EventId = 52,
        Level = LogLevel.Information,
        Message = "Finance export generated; correlation_id={CorrelationId} period={Period} from={From} to={To} bytes={ByteLength}")]
    private static partial void LogFinanceExportGenerated(ILogger logger, string correlationId, string period, DateOnly from, DateOnly to, int byteLength);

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

        group.MapGet("/finance-export", async (
            string? period,
            string? date,
            string? from,
            string? to,
            bool? includeBackfilled,
            IFinanceExportQuery reports,
            IClock clock,
            ILoggerFactory loggerFactory,
            HttpContext http,
            CancellationToken ct) =>
        {
            var now = clock.UtcNow;
            http.Response.Headers.CacheControl = "no-store";
            if (!ReportPeriod.TryParse(period, date, from, to, now, out var selected, out var error)) return error!.ToProblem(http);
            var result = await reports.ExportAsync(selected, includeBackfilled ?? false, now, ct);
            if (!result.IsSuccess) return result.Error.ToProblem(http);

            http.Response.Headers["X-Content-Type-Options"] = "nosniff";
            http.Response.Headers.ContentDisposition = $"attachment; filename=\"{result.Value.FileName}\"";
            // Sizes only: expense descriptions are free text and never reach the log.
            var logger = loggerFactory.CreateLogger("TeaPremium.Api.Finance.FinanceExport");
            if (logger.IsEnabled(LogLevel.Information))
                LogFinanceExportGenerated(logger, http.TraceIdentifier, selected.Kind, selected.From, selected.To, result.Value.Content.Length);
            return Results.Bytes(result.Value.Content, RevenueExportConstants.XlsxContentType);
        })
            .RequireAuthorization(AdminSecurity.Ready, "finance.read", "costs.read")
            .WithDescription(
                "Every finance report of one period in a single Excel (.xlsx) file (BR-FIN-09), read in one read-only RepeatableRead snapshot by the same queries as the screens. " +
                "Period: day, week (from Monday), month, quarter or year containing date, or custom with from and to included; Vietnam calendar. " +
                "Requires finance.read and costs.read (fail-closed). No customer data; expense descriptions are included as typed. " +
                "At most 50,000 rows and 32 MiB (422 export_limit_exceeded).")
            .Produces(StatusCodes.Status200OK, contentType: RevenueExportConstants.XlsxContentType)
            .ProducesProblem(400)
            .ProducesProblem(401)
            .ProducesProblem(403)
            .ProducesProblem(422)
            .AddOpenApiOperationTransformer((operation, _, _) =>
            {
                if (operation.Parameters?.SingleOrDefault(x => x.Name == "period") is OpenApiParameter kind)
                    kind.Schema = new OpenApiSchema { Type = JsonSchemaType.String, Enum = ReportPeriod.Kinds.Select(v => (JsonNode)JsonValue.Create(v)!).ToList() };
                operation.Responses ??= new OpenApiResponses();
                operation.Responses["200"] = new OpenApiResponse
                {
                    Description = "OK",
                    Content = new Dictionary<string, OpenApiMediaType>(StringComparer.Ordinal)
                    {
                        [RevenueExportConstants.XlsxContentType] = new OpenApiMediaType { Schema = new OpenApiSchema { Type = JsonSchemaType.String, Format = "binary" } }
                    }
                };
                return Task.CompletedTask;
            });

        group.MapGet("/revenue-export", async (
            string? year,
            string? month,
            string? includeBackfilled,
            IQueryHandler<GetRevenueExportQuery, RevenueExportFile> handler,
            ILoggerFactory loggerFactory,
            HttpContext http,
            CancellationToken ct) =>
        {
            if (http.Request.Query["year"].Count > 1
                || http.Request.Query["month"].Count > 1
                || http.Request.Query["includeBackfilled"].Count > 1)
            {
                return new Error(
                    "validation_failed",
                    "Không được truyền trùng tham số truy vấn year, month hoặc includeBackfilled.",
                    ErrorType.Validation).ToProblem(http);
            }

            var result = await handler.Handle(
                new GetRevenueExportQuery(year, month, includeBackfilled),
                ct);
            if (!result.IsSuccess)
                return result.Error.ToProblem(http);

            var file = result.Value;
            http.Response.Headers.CacheControl = "no-store";
            http.Response.Headers["X-Content-Type-Options"] = "nosniff";
            http.Response.Headers.ContentDisposition = $"attachment; filename=\"{file.FileName}\"";

            var logger = loggerFactory.CreateLogger("TeaPremium.Api.Finance.RevenueExport");
            if (logger.IsEnabled(LogLevel.Information))
            {
                LogRevenueExportGenerated(
                    logger,
                    http.TraceIdentifier,
                    file.Year,
                    file.Month,
                    file.IncludeBackfilled,
                    file.OrderCount,
                    file.PriorPeriodRefundCount,
                    file.Content.Length);
            }

            return Results.Bytes(file.Content, file.ContentType);
        })
            .RequireAuthorization(AdminSecurity.Ready, "finance.read")
            .WithDescription(
                "Monthly or annual revenue Excel (.xlsx) export (BR-FIN-08, Q6, O3b, GAP-P4-04/07/08/09). " +
                "Requires finance.read only (does not require costs.read; exposes zero PII, zero COGS/profit, and writes zero audit_logs rows per B01). " +
                "Requires integer year (2000..2100); optional month (1..12, omit for full year) and includeBackfilled (default false). " +
                "Runs in a read-only RepeatableRead snapshot, emits pure-BCL OOXML with #,##0 numeric formatting, t=\"inlineStr\" text cells, zero <f> formulas, " +
                "formula-injection prefixing, Vietnam-time payment received date (Q6), separate prior-period refunds sheet reconciling 100% with P&L.NR, " +
                "mandatory BR-FIN-08 accounting note, and hard 50,000-row / 32 MiB limits (422 export_limit_exceeded).")
            .Produces(StatusCodes.Status200OK, contentType: RevenueExportConstants.XlsxContentType)
            .ProducesProblem(400)
            .ProducesProblem(401)
            .ProducesProblem(403)
            .ProducesProblem(422)
            .AddOpenApiOperationTransformer((operation, _, _) =>
            {
                if (operation.Parameters is not null)
                {
                    foreach (var p in operation.Parameters)
                    {
                        if (p is not OpenApiParameter param)
                            continue;

                        if (string.Equals(param.Name, "year", StringComparison.Ordinal))
                        {
                            param.Required = true;
                            param.Schema = new OpenApiSchema
                            {
                                Type = JsonSchemaType.Integer,
                                Format = "int32"
                            };
                        }
                        else if (string.Equals(param.Name, "month", StringComparison.Ordinal))
                        {
                            param.Required = false;
                            param.Schema = new OpenApiSchema
                            {
                                Type = JsonSchemaType.Integer,
                                Format = "int32"
                            };
                        }
                        else if (string.Equals(param.Name, "includeBackfilled", StringComparison.Ordinal))
                        {
                            param.Required = false;
                            param.Schema = new OpenApiSchema
                            {
                                Type = JsonSchemaType.Boolean,
                                Default = JsonValue.Create(false)
                            };
                        }
                    }
                }

                operation.Responses ??= new OpenApiResponses();
                operation.Responses["200"] = new OpenApiResponse
                {
                    Description = "OK",
                    Content = new Dictionary<string, OpenApiMediaType>(StringComparer.Ordinal)
                    {
                        [RevenueExportConstants.XlsxContentType] = new OpenApiMediaType
                        {
                            Schema = new OpenApiSchema
                            {
                                Type = JsonSchemaType.String,
                                Format = "binary"
                            }
                        }
                    }
                };

                return Task.CompletedTask;
            });
    }
}
