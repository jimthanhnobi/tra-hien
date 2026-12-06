using System.Text.Json;
using Microsoft.AspNetCore.Mvc;
using TeaPremium.Api.Iam;
using TeaPremium.Api.Middleware;
using TeaPremium.Api.Orders;
using TeaPremium.Application.Results;
using TeaPremium.Application.Seo;

namespace TeaPremium.Api.Content;

public sealed record ResolveNotFoundRequest(string Path, string? TargetPath = null);

public static class AdminSeoEndpoints
{
    private const string ContentWrite = "content.write";

    public static void MapAdminSeo(this IEndpointRouteBuilder endpoints)
    {
        var seo = endpoints.MapGroup("/api/v1/admin/seo")
            .WithTags("Admin SEO")
            .RequireAuthorization(AdminSecurity.Ready);

        seo.AddEndpointFilter(async (context, next) =>
        {
            context.HttpContext.Response.Headers.CacheControl = "no-store";
            return await next(context);
        });

        // GET /api/v1/admin/seo/audit?level=error|warning&type= (catalog.read || content.write)
        seo.MapGet("/audit", async (
            ISeoAuditService auditService,
            HttpContext http,
            CancellationToken ct,
            string? level = null,
            string? type = null) =>
        {
            var result = await auditService.GetAuditAsync(level, type, ct);
            return result.IsSuccess ? Results.Ok(result.Value) : result.Error.ToProblem(http);
        })
        .RequireAuthorization(AdminSecurity.SeoReadOrContentWrite)
        .Produces<SeoAuditReport>()
        .ProducesProblem(StatusCodes.Status400BadRequest)
        .ProducesProblem(StatusCodes.Status401Unauthorized)
        .ProducesProblem(StatusCodes.Status403Forbidden);

        // POST /api/v1/admin/seo/audit/run (catalog.read || content.write)
        seo.MapPost("/audit/run", async (
            ISeoAuditService auditService,
            CancellationToken ct) =>
        {
            var report = await auditService.RunAuditAsync(ct);
            return Results.Ok(report);
        })
        .RequireAuthorization(AdminSecurity.SeoReadOrContentWrite)
        .WithMetadata(new RequireCsrfHeader())
        .Produces<SeoAuditReport>()
        .ProducesProblem(StatusCodes.Status400BadRequest)
        .ProducesProblem(StatusCodes.Status401Unauthorized)
        .ProducesProblem(StatusCodes.Status403Forbidden);

        // GET /api/v1/admin/seo/page-check?type=&id= (catalog.read || content.write, BR-SEO-61)
        seo.MapGet("/page-check", async (
            string? type,
            Guid? id,
            ISeoAuditService auditService,
            HttpContext http,
            CancellationToken ct) =>
        {
            if (string.IsNullOrWhiteSpace(type) || !id.HasValue || id.Value == Guid.Empty)
            {
                return new Error("validation_failed", "Thiếu tham số type hoặc id hợp lệ.", ErrorType.Validation).ToProblem(http);
            }

            var result = await auditService.CheckPageAsync(type.Trim(), id.Value, ct);
            return result.IsSuccess ? Results.Ok(result.Value) : result.Error.ToProblem(http);
        })
        .RequireAuthorization(AdminSecurity.SeoReadOrContentWrite)
        .Produces<SeoPageCheckResult>()
        .ProducesProblem(StatusCodes.Status400BadRequest)
        .ProducesProblem(StatusCodes.Status401Unauthorized)
        .ProducesProblem(StatusCodes.Status403Forbidden)
        .ProducesProblem(StatusCodes.Status404NotFound);

        // GET /api/v1/admin/seo/not-found?resolved=false (content.write strictly)
        seo.MapGet("/not-found", async (
            INotFoundLogService notFoundService,
            HttpContext http,
            CancellationToken ct,
            bool? resolved = false,
            int page = 1,
            int pageSize = 20) =>
        {
            var result = await notFoundService.ListAsync(resolved, page, pageSize, ct);
            return result.IsSuccess ? Results.Ok(result.Value) : result.Error.ToProblem(http);
        })
        .RequireAuthorization(ContentWrite)
        .Produces<NotFoundLogList>()
        .ProducesProblem(StatusCodes.Status400BadRequest)
        .ProducesProblem(StatusCodes.Status401Unauthorized)
        .ProducesProblem(StatusCodes.Status403Forbidden);

        // POST /api/v1/admin/seo/not-found/resolve (content.write strictly, GAP-P317-02)
        seo.MapPost("/not-found/resolve", async (
            INotFoundLogService notFoundService,
            HttpContext http,
            CancellationToken ct) =>
        {
            if (!http.Request.HasJsonContentType())
            {
                return Results.StatusCode(StatusCodes.Status415UnsupportedMediaType);
            }

            ResolveNotFoundRequest? body;
            try
            {
                body = await http.Request.ReadFromJsonAsync<ResolveNotFoundRequest>(ct);
            }
            catch (JsonException)
            {
                return InvalidBody(http);
            }

            if (body is null || string.IsNullOrWhiteSpace(body.Path))
            {
                return InvalidBody(http);
            }

            var result = await notFoundService.ResolveAsync(body.Path, body.TargetPath, ct);
            return result.IsSuccess ? Results.Ok(result.Value) : result.Error.ToProblem(http);
        })
        .RequireAuthorization(ContentWrite)
        .WithMetadata(new RequireCsrfHeader(), new RequestSizeLimitAttribute(16 * 1024))
        .WithStrictJsonRequest<ResolveNotFoundRequest>()
        .Produces<ResolveNotFoundResponse>()
        .ProducesProblem(StatusCodes.Status400BadRequest)
        .ProducesProblem(StatusCodes.Status401Unauthorized)
        .ProducesProblem(StatusCodes.Status403Forbidden)
        .ProducesProblem(StatusCodes.Status404NotFound)
        .ProducesProblem(StatusCodes.Status409Conflict);
    }

    private static IResult InvalidBody(HttpContext http) =>
        new Error("validation_failed", "Nội dung yêu cầu xử lý 404 không hợp lệ.", ErrorType.Validation).ToProblem(http);
}
