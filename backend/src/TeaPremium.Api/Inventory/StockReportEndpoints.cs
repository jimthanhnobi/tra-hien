using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Mvc;
using Microsoft.OpenApi;
using TeaPremium.Api.Iam;
using TeaPremium.Api.Middleware;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Inventory;
using TeaPremium.Application.Results;
using TeaPremium.Application.Time;
using TeaPremium.Domain.Finance;
using TeaPremium.Domain.Inventory;

namespace TeaPremium.Api.Inventory;

/// <param name="Date">Any day of the period (yyyy-MM-dd, Vietnam); today when left out. Not for a custom period.</param>
/// <param name="From">First day of a custom period.</param>
/// <param name="To">Last day of a custom period, included.</param>
public sealed record StockReportRequest(
    [FromQuery(Name = "period")] string? Period, [FromQuery(Name = "date")] string? Date, [FromQuery(Name = "from")] string? From, [FromQuery(Name = "to")] string? To,
    [FromQuery(Name = "q")] string? Q, [FromQuery(Name = "typeId")] Guid? TypeId, [FromQuery(Name = "categoryId")] Guid? CategoryId, [FromQuery(Name = "categoryOnly")] bool? CategoryOnly, [FromQuery(Name = "uncategorized")] bool? Uncategorized, [FromQuery(Name = "show")] string? Show);

/// <summary>BR-INV-16: every answer carries purchase costs, so both rights are required and nothing is cached.</summary>
public static class StockReportEndpoints
{
    private const string PeriodText = " Period: day, week (from Monday), month, quarter or year containing date, or custom with from and to included; Vietnam calendar.";

    public static void MapStockReports(this IEndpointRouteBuilder endpoints)
    {
        var group = endpoints.MapGroup("/api/v1/admin/inventory/report").WithTags("Inventory")
            .RequireAuthorization(AdminSecurity.Ready, "inventory.read", "costs.read");

        group.MapGet("", async ([AsParameters] StockReportRequest request, HttpContext http, IStockReportQuery reports, IClock clock, CancellationToken ct,
            string? view = null, string? sort = null, bool? descending = null, int page = 1, int pageSize = 20) =>
        {
            if (!TryRead(request, clock, http, out var period, out var filter, out var problem)) return problem!;
            if (view is not null && !StockReportOptions.Views.Contains(view)) return Invalid("view", http);
            if (sort is not null && !StockReportOptions.Sorts.Contains(sort)) return Invalid("sort", http);
            if (!ValidPage(page, pageSize)) return Invalid("page", http);
            return Answer(await reports.ReadAsync(period, filter, view ?? StockReportOptions.ByProduct, sort ?? "value", descending ?? true, page, pageSize, ct), http);
        })
            .WithDescription("Stock report of one period: totals compared with the period before, chart steps, and lines by product, product type or main category. categoryId includes the categories below it unless categoryOnly=true. 422 report_total_too_large when the figures cannot be added up. Requires inventory.read and costs.read." + PeriodText)
            .Produces<StockReportView>().ProducesProblem(400).ProducesProblem(401).ProducesProblem(403).ProducesProblem(422)
            .AddOpenApiOperationTransformer((operation, _, _) => Enums(operation, ("view", StockReportOptions.Views), ("sort", StockReportOptions.Sorts)));

        group.MapGet("/discrepancies", async ([AsParameters] StockReportRequest request, HttpContext http, IStockReportQuery reports, IClock clock, CancellationToken ct,
            int page = 1, int pageSize = 20) =>
        {
            if (!TryRead(request, clock, http, out var period, out var filter, out var problem)) return problem!;
            if (!ValidPage(page, pageSize)) return Invalid("page", http);
            return Answer(await reports.DiscrepanciesAsync(period, filter, page, pageSize, ct), http);
        })
            .WithDescription("Stocktakes and hand adjustments that changed stock in the period, newest first. Requires inventory.read and costs.read." + PeriodText)
            .Produces<CatalogPage<StockDiscrepancy>>().ProducesProblem(400).ProducesProblem(401).ProducesProblem(403).ProducesProblem(422)
            .AddOpenApiOperationTransformer((operation, _, _) => Enums(operation));

        group.MapGet("/export", async ([AsParameters] StockReportRequest request, HttpContext http, IStockReportQuery reports, IClock clock, CancellationToken ct) =>
        {
            if (!TryRead(request, clock, http, out var period, out var filter, out var problem)) return problem!;
            var result = await reports.ExportAsync(period, filter, ct);
            if (!result.IsSuccess) return result.Error.ToProblem(http);
            http.Response.Headers["X-Content-Type-Options"] = "nosniff";
            http.Response.Headers.ContentDisposition = $"attachment; filename=\"{result.Value.FileName}\"";
            return Results.Bytes(result.Value.Content, RevenueExportConstants.XlsxContentType);
        })
            .WithDescription("The stock report as an Excel file with the same period and filters: overview, by product, type and category, discrepancies, and receipts with yuan price and rate. At most 50,000 rows and 32 MiB (422 export_limit_exceeded). Requires inventory.read and costs.read." + PeriodText)
            .Produces(StatusCodes.Status200OK, contentType: RevenueExportConstants.XlsxContentType)
            .ProducesProblem(400).ProducesProblem(401).ProducesProblem(403).ProducesProblem(422)
            .AddOpenApiOperationTransformer((operation, _, _) =>
            {
                operation.Responses ??= new OpenApiResponses();
                operation.Responses["200"] = new OpenApiResponse
                {
                    Description = "OK",
                    Content = new Dictionary<string, OpenApiMediaType>(StringComparer.Ordinal)
                    {
                        [RevenueExportConstants.XlsxContentType] = new() { Schema = new OpenApiSchema { Type = JsonSchemaType.String, Format = "binary" } }
                    }
                };
                return Enums(operation);
            });
    }

    private static bool TryRead(StockReportRequest request, IClock clock, HttpContext http, out ReportPeriod period, out StockReportFilter filter, out IResult? problem)
    {
        http.Response.Headers.CacheControl = "no-store";
        filter = new(request.Q, request.TypeId, request.CategoryId, request.Uncategorized == true, request.Show ?? "all", request.CategoryOnly == true);
        problem = null;
        if (!ReportPeriod.TryParse(request.Period, request.Date, request.From, request.To, clock.UtcNow, out period, out var error)) problem = error!.ToProblem(http);
        else if (request.Q is { } q && (q.Length > 200 || q.Any(char.IsControl))) problem = Invalid("q", http);
        else if (request.TypeId == Guid.Empty) problem = Invalid("typeId", http);
        else if (request.CategoryId == Guid.Empty || request.CategoryId is not null && filter.Uncategorized) problem = Invalid("categoryId", http);
        else if (!StockReportOptions.Shows.Contains(filter.Show)) problem = Invalid("show", http);
        return problem is null;
    }

    private static Task Enums(OpenApiOperation operation, params (string Name, string[] Values)[] more)
    {
        foreach (var (name, values) in more.Append(("period", ReportPeriod.Kinds)).Append(("show", StockReportOptions.Shows)))
        {
            if (operation.Parameters?.SingleOrDefault(x => string.Equals(x.Name, name, StringComparison.OrdinalIgnoreCase)) is not OpenApiParameter parameter) continue;
            parameter.Schema = new OpenApiSchema { Type = JsonSchemaType.String, Enum = values.Select(x => (JsonNode)JsonValue.Create(x)!).ToList() };
        }
        return Task.CompletedTask;
    }

    private static IResult Answer<T>(Result<T> result, HttpContext http) => result.IsSuccess ? Results.Ok(result.Value) : result.Error.ToProblem(http);

    private static bool ValidPage(int page, int pageSize) => page is >= 1 and <= int.MaxValue / 100 && pageSize is >= 1 and <= 100;

    private static IResult Invalid(string field, HttpContext http) => InventoryDocuments.Invalid(field).ToProblem(http);
}
