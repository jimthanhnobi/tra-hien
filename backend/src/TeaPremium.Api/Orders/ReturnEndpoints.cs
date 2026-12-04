using System.Security.Claims;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.OpenApi;
using TeaPremium.Api.Iam;
using TeaPremium.Api.Idempotency;
using TeaPremium.Api.Middleware;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Orders;
using TeaPremium.Application.Results;
using TeaPremium.Application.UseCases;
using TeaPremium.Domain.Orders;

namespace TeaPremium.Api.Orders;

public sealed record CreateReturnRequest(
    Guid OrderId, string Reason, string Description, ReturnRequestedLine[] Lines, Guid[] EvidenceAssetIds,
    string? OverrideReason = null);
public sealed record ApproveReturnRequest(string RowVersion, string Resolution, ReturnApprovalLine[] Lines, string? Note = null);
public sealed record RejectReturnRequest(string RowVersion, string Note);
public sealed record ReturnVersionRequest(string RowVersion);
public sealed record CreateReplacementShipmentRequest(
    string RowVersion, string CarrierName, string? TrackingCode = null,
    [property: JsonNumberHandling(JsonNumberHandling.Strict)] long? ShippingCostVnd = null, string? Note = null);

public static class ReturnEndpoints
{
    public static void MapReturns(this IEndpointRouteBuilder endpoints)
    {
        var group = endpoints.MapGroup("/api/v1/admin/returns")
            .WithTags("Returns")
            .RequireAuthorization(AdminSecurity.Ready, "returns.write");

        group.MapGet("", async (
            Guid? orderId, string? status, int? page, int? pageSize,
            IQueryHandler<ListReturns, ReturnPage> handler, HttpContext http, CancellationToken ct) =>
            Respond(await handler.Handle(new ListReturns(orderId, status, page ?? 1, pageSize ?? 20), ct), http))
            .Produces<ReturnPage>()
            .ProducesProblem(400).ProducesProblem(401).ProducesProblem(403);

        group.MapGet("/{id:guid}", async (Guid id, IQueryHandler<GetReturn, ReturnDetail> handler, HttpContext http, CancellationToken ct) =>
            Respond(await handler.Handle(new GetReturn(id), ct), http))
            .Produces<ReturnDetail>()
            .ProducesProblem(401).ProducesProblem(403).ProducesProblem(404).ProducesProblem(503);

        group.MapPost("", async (ICommandHandler<CreateReturn, ReturnSummary> handler, HttpContext http, CancellationToken ct) =>
        {
            var (body, error) = await ShipmentEndpoints.ReadStrictJsonAsync<CreateReturnRequest>(http, null, ct);
            if (error is not null) return (object)error;
            if (body!.Lines is null || body.Lines.Any(x => x is null) || body.EvidenceAssetIds is null)
                return (object)Invalid(http);

            var result = await handler.Handle(new CreateReturn(body.OrderId, body.Reason, body.Description, body.Lines,
                body.EvidenceAssetIds, body.OverrideReason, Actor(http), http.User.IsInRole("owner")), ct);
            return result.IsSuccess
                ? (object)new IdempotentResponse(StatusCodes.Status201Created, result.Value)
                : result.Error.ToProblem(http);
        }).WriteReturn<CreateReturnRequest, ReturnSummary>(201)
            .AddEndpointFilter(AuthorizeCreateReturnReplayAsync)
            .WithIdempotency(new(
                "orders.admin.returns.create.v1",
                http => AdminSecurity.Scheme + ":" + Actor(http).ToString("D"),
                SafeCreatedReturn,
                json => $"/api/v1/admin/returns/{json.GetProperty("id").GetGuid():D}"))
            .AddOpenApiOperationTransformer((operation, _, _) =>
            {
                operation.Parameters ??= [];
                operation.Parameters.Add(new OpenApiParameter
                {
                    Name = "Idempotency-Key",
                    In = ParameterLocation.Header,
                    Required = true,
                    Schema = new OpenApiSchema { Type = JsonSchemaType.String, Format = "uuid" }
                });
                operation.Responses?.Remove("200");
                if (operation.Responses?["201"] is OpenApiResponse response)
                {
                    response.Headers ??= new Dictionary<string, IOpenApiHeader>();
                    response.Headers["Location"] = new OpenApiHeader
                    {
                        Required = true,
                        Schema = new OpenApiSchema { Type = JsonSchemaType.String }
                    };
                }
                return Task.CompletedTask;
            });

        group.MapPost("/{id:guid}/approve", async (
            Guid id, ICommandHandler<ApproveReturn, ReturnSummary> handler, HttpContext http, CancellationToken ct) =>
        {
            var (body, error) = await ShipmentEndpoints.ReadStrictJsonAsync<ApproveReturnRequest>(http, null, ct);
            if (error is not null) return error;
            if (!CatalogVersions.TryDecode(body!.RowVersion, out var version)
                || body.Lines is null || body.Lines.Any(x => x is null))
                return Invalid(http);
            return Respond(await handler.Handle(new ApproveReturn(id, version, body.Resolution, body.Lines, body.Note, Actor(http)), ct), http);
        }).WriteReturn<ApproveReturnRequest, ReturnSummary>();

        group.MapPost("/{id:guid}/reject", async (
            Guid id, ICommandHandler<RejectReturn, ReturnSummary> handler, HttpContext http, CancellationToken ct) =>
        {
            var (body, error) = await ShipmentEndpoints.ReadStrictJsonAsync<RejectReturnRequest>(http, null, ct);
            if (error is not null) return error;
            if (!CatalogVersions.TryDecode(body!.RowVersion, out var version)) return Invalid(http);
            return Respond(await handler.Handle(new RejectReturn(id, version, body.Note, Actor(http)), ct), http);
        }).WriteReturn<RejectReturnRequest, ReturnSummary>();

        group.MapPost("/{id:guid}/receive-goods", async (
            Guid id, ICommandHandler<ReceiveReturnGoods, ReturnSummary> handler, HttpContext http, CancellationToken ct) =>
        {
            var (body, error) = await ShipmentEndpoints.ReadStrictJsonAsync<ReturnVersionRequest>(http, null, ct);
            if (error is not null) return error;
            if (!CatalogVersions.TryDecode(body!.RowVersion, out var version)) return Invalid(http);
            return Respond(await handler.Handle(new ReceiveReturnGoods(id, version, Actor(http)), ct), http);
        }).WriteReturn<ReturnVersionRequest, ReturnSummary>();

        group.MapPost("/{id:guid}/resolve", async (
            Guid id, ICommandHandler<ResolveZeroReturn, ReturnSummary> handler, HttpContext http, CancellationToken ct) =>
        {
            var (body, error) = await ShipmentEndpoints.ReadStrictJsonAsync<ReturnVersionRequest>(http, null, ct);
            if (error is not null) return error;
            if (!CatalogVersions.TryDecode(body!.RowVersion, out var version)) return Invalid(http);
            return Respond(await handler.Handle(new ResolveZeroReturn(id, version), ct), http);
        })
            .RequireAuthorization(AdminSecurity.Owner, "refunds.write")
            .WriteReturn<ReturnVersionRequest, ReturnSummary>();

        group.MapPost("/{id:guid}/shipments", async (
            Guid id, ICommandHandler<CreateReplacementShipment, ReplacementShipmentCreated> handler, HttpContext http, CancellationToken ct) =>
        {
            var (body, error) = await ShipmentEndpoints.ReadStrictJsonAsync<CreateReplacementShipmentRequest>(http, null, ct);
            if (error is not null) return error;
            if (!CatalogVersions.TryDecode(body!.RowVersion, out var version) || string.IsNullOrWhiteSpace(body.CarrierName))
                return Invalid(http);
            var result = await handler.Handle(new CreateReplacementShipment(id, version, body.CarrierName, body.TrackingCode,
                body.ShippingCostVnd, body.Note, Actor(http)), ct);
            return result.IsSuccess
                ? Results.Created($"/api/v1/admin/shipments/{result.Value.Shipment.Id}", result.Value)
                : result.Error.ToProblem(http);
        }).WriteReturn<CreateReplacementShipmentRequest, ReplacementShipmentCreated>(201);
    }

    // Authorization middleware and CSRF run before this filter. Recheck the
    // conditional Owner rule before the idempotency filter can read a receipt.
    private static async ValueTask<object?> AuthorizeCreateReturnReplayAsync(
        EndpointFilterInvocationContext context, EndpointFilterDelegate next)
    {
        var http = context.HttpContext;
        if (!http.User.IsInRole("owner"))
        {
            var input = http.Request.Body;
            try
            {
                var (body, error) = await ShipmentEndpoints.ReadStrictJsonAsync<CreateReturnRequest>(http, null, http.RequestAborted);
                if (error is not null) return error;
                if (body!.OverrideReason is not null)
                    return new Error("forbidden", "Chỉ chủ shop được dùng ngoại lệ đổi trả.", ErrorType.Forbidden).ToProblem(http);
            }
            finally { input.Position = 0; }
        }

        return await next(context);
    }

    internal static bool SafeCreatedReturn(JsonElement value)
    {
        if (value.ValueKind != JsonValueKind.Object) return false;
        var seen = new HashSet<string>(StringComparer.Ordinal);
        foreach (var property in value.EnumerateObject())
        {
            var field = property.Value;
            if (!seen.Add(property.Name)) return false;
            if (property.Name is "resolvedAt" or "resolution")
            {
                if (field.ValueKind != JsonValueKind.Null) return false;
                continue;
            }

            if (field.ValueKind != JsonValueKind.String) return false;
            var text = field.GetString();
            var valid = property.Name switch
            {
                "id" or "orderId" => field.TryGetGuid(out var id) && id != Guid.Empty,
                "code" => ReturnCode.IsValid(text) && text!.Length <= 29,
                "reason" => ReturnReason.IsValid(text),
                "status" => text == ReturnRequestStatus.Requested,
                "requestedAt" => field.TryGetDateTimeOffset(out var requested) && requested > DateTimeOffset.MinValue,
                "rowVersion" => CatalogVersions.TryDecode(text, out var version) && CatalogVersions.Encode(version) == text,
                _ => false
            };
            if (!valid) return false;
        }
        return seen.Count == 9;
    }

    private static RouteHandlerBuilder WriteReturn<TRequest, TResponse>(this RouteHandlerBuilder route, int status = 200) =>
        route.WithStrictJsonRequest<TRequest>()
            .WithMetadata(new RequireCsrfHeader())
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
            })
            .Produces<TResponse>(status)
            .ProducesProblem(400)
            .ProducesProblem(401)
            .ProducesProblem(403)
            .ProducesProblem(404)
            .ProducesProblem(409)
            .ProducesProblem(415)
            .ProducesProblem(422);

    private static Guid Actor(HttpContext http) => Guid.Parse(http.User.FindFirstValue(ClaimTypes.NameIdentifier)!);

    private static IResult Respond<T>(Result<T> result, HttpContext http) =>
        result.IsSuccess ? Results.Ok(result.Value) : result.Error.ToProblem(http);

    private static IResult Invalid(HttpContext http) =>
        new Error("validation_failed", "Nội dung yêu cầu đổi trả không hợp lệ.", ErrorType.Validation).ToProblem(http);
}
