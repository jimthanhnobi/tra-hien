using Microsoft.OpenApi;
using TeaPremium.Api.Iam;
using TeaPremium.Api.Middleware;
using TeaPremium.Application.Marketing;
using TeaPremium.Application.UseCases;

namespace TeaPremium.Api.Marketing;

public static class ReferralEndpoints
{
    public static void MapAdminReferrals(this IEndpointRouteBuilder endpoints)
    {
        // GET /api/v1/admin/referrals?status=&page=&pageSize= (05-api.md:259, BR-MKT-05..08, GAP-P5-09)
        endpoints.MapGet("/api/v1/admin/referrals", async (
            string? status,
            int? page,
            int? pageSize,
            HttpContext http,
            IQueryHandler<ListAdminReferrals, AdminReferralPage> handler,
            CancellationToken ct) =>
        {
            var result = await handler.Handle(new ListAdminReferrals(status, page ?? 1, pageSize ?? 20), ct);
            return result.IsSuccess ? Results.Ok(result.Value) : result.Error.ToProblem(http);
        })
        .WithTags("Admin marketing")
        .RequireAuthorization(AdminSecurity.Ready, "marketing.write")
        .AddEndpointFilter(EnsureNoStoreFilter)
        .Produces<AdminReferralPage>(StatusCodes.Status200OK)
        .ProducesProblem(StatusCodes.Status400BadRequest)
        .ProducesProblem(StatusCodes.Status401Unauthorized)
        .ProducesProblem(StatusCodes.Status403Forbidden);

        // POST /api/v1/admin/customers/{id}/referral-code (05-api.md:259, BR-MKT-06)
        endpoints.MapPost("/api/v1/admin/customers/{id:guid}/referral-code", async (
            Guid id,
            HttpContext http,
            ICommandHandler<IssueCustomerReferralCode, CustomerReferralCodeView> handler,
            CancellationToken ct) =>
        {
            var result = await handler.Handle(new IssueCustomerReferralCode(id), ct);
            if (!result.IsSuccess)
            {
                return result.Error.ToProblem(http);
            }

            return result.Value.Created
                ? Results.Created($"/api/v1/admin/customers/{id:D}/referral-code", result.Value)
                : Results.Ok(result.Value);
        })
        .WithTags("Admin marketing")
        .RequireAuthorization(AdminSecurity.Ready, "marketing.write")
        .AddEndpointFilter(EnsureNoStoreFilter)
        .WithCsrfHeader()
        .Produces<CustomerReferralCodeView>(StatusCodes.Status200OK)
        .Produces<CustomerReferralCodeView>(StatusCodes.Status201Created)
        .ProducesProblem(StatusCodes.Status400BadRequest)
        .ProducesProblem(StatusCodes.Status401Unauthorized)
        .ProducesProblem(StatusCodes.Status403Forbidden)
        .ProducesProblem(StatusCodes.Status404NotFound)
        .ProducesProblem(StatusCodes.Status409Conflict);
    }

    private static async ValueTask<object?> EnsureNoStoreFilter(
        EndpointFilterInvocationContext context,
        EndpointFilterDelegate next)
    {
        context.HttpContext.Response.Headers.CacheControl = "no-store";
        return await next(context);
    }

    private static RouteHandlerBuilder WithCsrfHeader(this RouteHandlerBuilder builder) =>
        builder.WithMetadata(new RequireCsrfHeader())
            .AddOpenApiOperationTransformer((operation, _, _) =>
            {
                operation.Parameters ??= [];
                operation.Parameters.Add(new OpenApiParameter
                {
                    Name = "X-CSRF-TOKEN",
                    In = ParameterLocation.Header,
                    Required = true,
                    Schema = new OpenApiSchema { Type = JsonSchemaType.String }
                });
                return Task.CompletedTask;
            });
}
