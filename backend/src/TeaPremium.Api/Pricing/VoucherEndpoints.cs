using System.Globalization;
using System.Net.Http.Headers;
using System.Security.Claims;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.OpenApi;
using TeaPremium.Api.Iam;
using TeaPremium.Api.Middleware;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Pricing;
using TeaPremium.Application.Results;
using TeaPremium.Application.UseCases;

namespace TeaPremium.Api.Pricing;

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record CreateVoucherRequest(
    string Code,
    string DiscountType,
    [property: JsonNumberHandling(JsonNumberHandling.Strict)] long DiscountValue,
    DateTimeOffset StartsAt,
    DateTimeOffset EndsAt,
    [property: JsonNumberHandling(JsonNumberHandling.Strict)] long? MaxDiscountVnd = null,
    [property: JsonNumberHandling(JsonNumberHandling.Strict)] long MinOrderVnd = 0,
    [property: JsonNumberHandling(JsonNumberHandling.Strict)] int? UsageLimit = null,
    [property: JsonNumberHandling(JsonNumberHandling.Strict)] int PerCustomerLimit = 1,
    Guid? BoundCustomerId = null,
    string? Status = null);

public sealed class PatchVoucherRequest
{
    public required string RowVersion { get; init; }
    public string? DiscountType { get; init; }

    [JsonNumberHandling(JsonNumberHandling.Strict)]
    public long? DiscountValue { get; init; }

    [JsonNumberHandling(JsonNumberHandling.Strict)]
    public long? MaxDiscountVnd { get; init; }

    [JsonNumberHandling(JsonNumberHandling.Strict)]
    public long? MinOrderVnd { get; init; }

    public DateTimeOffset? StartsAt { get; init; }
    public DateTimeOffset? EndsAt { get; init; }

    [JsonNumberHandling(JsonNumberHandling.Strict)]
    public int? UsageLimit { get; init; }

    [JsonNumberHandling(JsonNumberHandling.Strict)]
    public int? PerCustomerLimit { get; init; }

    public Guid? BoundCustomerId { get; init; }
    public string? Status { get; init; }
}

/// <summary>
/// P5-05 / GAP-P5-09 / 05-api.md:260 (FR-PRC-03):
/// Admin Vouchers CRUD protected strictly by AdminSecurity.Ready + pricing.write.
/// </summary>
public static class VoucherEndpoints
{
    private const string Root = "/api/v1/admin/vouchers";
    private const int MaxBodyBytes = 32 * 1024;

    private static readonly JsonDocumentOptions StrictDocOptions = new()
    {
        AllowDuplicateProperties = false,
        AllowTrailingCommas = false,
        CommentHandling = JsonCommentHandling.Disallow,
        MaxDepth = 16
    };

    private static readonly JsonSerializerOptions StrictJsonOptions = new(JsonSerializerDefaults.Web)
    {
        PropertyNameCaseInsensitive = false,
        AllowDuplicateProperties = false,
        UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow,
        RespectRequiredConstructorParameters = true,
        NumberHandling = JsonNumberHandling.Strict
    };

    public static void MapAdminVouchers(this IEndpointRouteBuilder endpoints)
    {
        var group = endpoints.MapGroup(Root)
            .WithTags("Admin pricing")
            .RequireAuthorization(AdminSecurity.Ready, "pricing.write")
            .AddEndpointFilter(EnsureNoStoreFilter);

        group.MapGet("", async (
            string? status,
            string? kind,
            string? q,
            int? page,
            int? pageSize,
            HttpContext http,
            IQueryHandler<ListVouchers, VoucherPage> handler,
            CancellationToken ct) =>
        {
            var result = await handler.Handle(new ListVouchers(status, kind, q, page ?? 1, pageSize ?? 20), ct);
            return result.IsSuccess ? Results.Ok(result.Value) : result.Error.ToProblem(http);
        })
        .Produces<VoucherPage>(StatusCodes.Status200OK)
        .ProducesProblem(StatusCodes.Status400BadRequest)
        .ProducesProblem(StatusCodes.Status401Unauthorized)
        .ProducesProblem(StatusCodes.Status403Forbidden);

        group.MapGet("/{id:guid}", async (
            Guid id,
            HttpContext http,
            IQueryHandler<GetVoucher, VoucherView> handler,
            CancellationToken ct) =>
        {
            var result = await handler.Handle(new GetVoucher(id), ct);
            return result.IsSuccess ? Results.Ok(result.Value) : result.Error.ToProblem(http);
        })
        .Produces<VoucherView>(StatusCodes.Status200OK)
        .ProducesProblem(StatusCodes.Status401Unauthorized)
        .ProducesProblem(StatusCodes.Status403Forbidden)
        .ProducesProblem(StatusCodes.Status404NotFound);

        group.MapPost("", async (
            HttpContext http,
            ICommandHandler<CreateVoucher, VoucherView> handler,
            CancellationToken ct) =>
        {
            var (body, error) = await ReadStrictJsonAsync<CreateVoucherRequest>(http, ct);
            if (error is not null) return error;

            if (body is null || body.Code is null || body.DiscountType is null)
            {
                return InvalidBody(http);
            }

            if (!TryActor(http, out var staffId))
            {
                return AdminSecurity.Problem(http, StatusCodes.Status401Unauthorized, "unauthenticated");
            }

            var result = await handler.Handle(new CreateVoucher(
                body.Code,
                body.DiscountType,
                body.DiscountValue,
                body.MaxDiscountVnd,
                body.MinOrderVnd,
                body.StartsAt,
                body.EndsAt,
                body.UsageLimit,
                body.PerCustomerLimit,
                body.BoundCustomerId,
                body.Status,
                staffId), ct);

            return result.IsSuccess
                ? Results.Created($"{Root}/{result.Value.Id:D}", result.Value)
                : result.Error.ToProblem(http);
        })
        .WithCsrfHeader()
        .WithJsonRequest<CreateVoucherRequest>()
        .Produces<VoucherView>(StatusCodes.Status201Created)
        .ProducesProblem(StatusCodes.Status400BadRequest)
        .ProducesProblem(StatusCodes.Status401Unauthorized)
        .ProducesProblem(StatusCodes.Status403Forbidden)
        .ProducesProblem(StatusCodes.Status409Conflict)
        .ProducesProblem(StatusCodes.Status415UnsupportedMediaType)
        .ProducesProblem(StatusCodes.Status422UnprocessableEntity);

        group.MapPatch("/{id:guid}", async (
            Guid id,
            HttpContext http,
            ICommandHandler<PatchVoucher, VoucherView> handler,
            CancellationToken ct) =>
        {
            var (changes, error) = await ReadPatchChangesAsync(http, ct);
            if (error is not null) return error;

            var result = await handler.Handle(new PatchVoucher(id, changes!), ct);
            return result.IsSuccess ? Results.Ok(result.Value) : result.Error.ToProblem(http);
        })
        .WithCsrfHeader()
        .WithJsonRequest<PatchVoucherRequest>()
        .Produces<VoucherView>(StatusCodes.Status200OK)
        .ProducesProblem(StatusCodes.Status400BadRequest)
        .ProducesProblem(StatusCodes.Status401Unauthorized)
        .ProducesProblem(StatusCodes.Status403Forbidden)
        .ProducesProblem(StatusCodes.Status404NotFound)
        .ProducesProblem(StatusCodes.Status409Conflict)
        .ProducesProblem(StatusCodes.Status415UnsupportedMediaType)
        .ProducesProblem(StatusCodes.Status422UnprocessableEntity);
    }

    private static async ValueTask<object?> EnsureNoStoreFilter(
        EndpointFilterInvocationContext context,
        EndpointFilterDelegate next)
    {
        context.HttpContext.Response.Headers.CacheControl = "no-store";
        return await next(context);
    }

    private static async Task<(PatchVoucherChanges? Changes, IResult? Error)> ReadPatchChangesAsync(
        HttpContext http,
        CancellationToken ct)
    {
        var (bytes, readError) = await ReadBufferAsync(http, ct);
        if (readError is not null) return (null, readError);

        try
        {
            using var doc = JsonDocument.Parse(bytes!, StrictDocOptions);
            var root = doc.RootElement;
            if (root.ValueKind != JsonValueKind.Object) return (null, InvalidBody(http));

            uint? expectedVersion = null;
            bool hasDiscountType = false, hasDiscountValue = false, hasMaxDiscount = false, hasMinOrder = false;
            bool hasStartsAt = false, hasEndsAt = false, hasUsageLimit = false, hasPerCustomerLimit = false;
            bool hasBoundCustomer = false, hasStatus = false;

            string? discountType = null, status = null;
            long? discountValue = null, maxDiscountVnd = null, minOrderVnd = null;
            DateTimeOffset? startsAt = null, endsAt = null;
            int? usageLimit = null, perCustomerLimit = null;
            Guid? boundCustomerId = null;

            var seen = new HashSet<string>(StringComparer.Ordinal);
            foreach (var prop in root.EnumerateObject())
            {
                if (!seen.Add(prop.Name)) return (null, InvalidBody(http));

                switch (prop.Name)
                {
                    case "rowVersion":
                        if (prop.Value.ValueKind != JsonValueKind.String
                            || !CatalogVersions.TryDecode(prop.Value.GetString(), out var version))
                            return (null, InvalidBody(http));
                        expectedVersion = version;
                        break;

                    case "discountType":
                        hasDiscountType = true;
                        if (prop.Value.ValueKind == JsonValueKind.String) discountType = prop.Value.GetString();
                        else return (null, InvalidBody(http));
                        break;

                    case "discountValue":
                        hasDiscountValue = true;
                        if (prop.Value.ValueKind == JsonValueKind.Number && prop.Value.TryGetInt64(out var parsedVal))
                            discountValue = parsedVal;
                        else return (null, InvalidBody(http));
                        break;

                    case "maxDiscountVnd":
                        hasMaxDiscount = true;
                        if (prop.Value.ValueKind == JsonValueKind.Null) maxDiscountVnd = null;
                        else if (prop.Value.ValueKind == JsonValueKind.Number && prop.Value.TryGetInt64(out var parsedMax))
                            maxDiscountVnd = parsedMax;
                        else return (null, InvalidBody(http));
                        break;

                    case "minOrderVnd":
                        hasMinOrder = true;
                        if (prop.Value.ValueKind == JsonValueKind.Number && prop.Value.TryGetInt64(out var parsedMin))
                            minOrderVnd = parsedMin;
                        else return (null, InvalidBody(http));
                        break;

                    case "startsAt":
                        hasStartsAt = true;
                        if (prop.Value.ValueKind == JsonValueKind.String
                            && DateTimeOffset.TryParse(prop.Value.GetString(), CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind, out var parsedStart))
                            startsAt = parsedStart;
                        else return (null, InvalidBody(http));
                        break;

                    case "endsAt":
                        hasEndsAt = true;
                        if (prop.Value.ValueKind == JsonValueKind.String
                            && DateTimeOffset.TryParse(prop.Value.GetString(), CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind, out var parsedEnd))
                            endsAt = parsedEnd;
                        else return (null, InvalidBody(http));
                        break;

                    case "usageLimit":
                        hasUsageLimit = true;
                        if (prop.Value.ValueKind == JsonValueKind.Null) usageLimit = null;
                        else if (prop.Value.ValueKind == JsonValueKind.Number && prop.Value.TryGetInt32(out var parsedLimit))
                            usageLimit = parsedLimit;
                        else return (null, InvalidBody(http));
                        break;

                    case "perCustomerLimit":
                        hasPerCustomerLimit = true;
                        if (prop.Value.ValueKind == JsonValueKind.Number && prop.Value.TryGetInt32(out var parsedPerCust))
                            perCustomerLimit = parsedPerCust;
                        else return (null, InvalidBody(http));
                        break;

                    case "boundCustomerId":
                        hasBoundCustomer = true;
                        if (prop.Value.ValueKind == JsonValueKind.Null) boundCustomerId = null;
                        else if (prop.Value.ValueKind == JsonValueKind.String && Guid.TryParse(prop.Value.GetString(), out var parsedCust))
                            boundCustomerId = parsedCust;
                        else return (null, InvalidBody(http));
                        break;

                    case "status":
                        hasStatus = true;
                        if (prop.Value.ValueKind == JsonValueKind.String) status = prop.Value.GetString();
                        else return (null, InvalidBody(http));
                        break;

                    default:
                        return (null, InvalidBody(http));
                }
            }

            if (expectedVersion is null) return (null, InvalidBody(http));

            var changes = new PatchVoucherChanges(
                expectedVersion.Value,
                hasDiscountType, discountType,
                hasDiscountValue, discountValue,
                hasMaxDiscount, maxDiscountVnd,
                hasMinOrder, minOrderVnd,
                hasStartsAt, startsAt,
                hasEndsAt, endsAt,
                hasUsageLimit, usageLimit,
                hasPerCustomerLimit, perCustomerLimit,
                hasBoundCustomer, boundCustomerId,
                hasStatus, status);

            return !changes.HasAnyField ? (null, InvalidBody(http)) : (changes, null);
        }
        catch (JsonException)
        {
            return (null, InvalidBody(http));
        }
    }

    private static async Task<(T? Body, IResult? Error)> ReadStrictJsonAsync<T>(HttpContext http, CancellationToken ct)
        where T : class
    {
        var (bytes, readError) = await ReadBufferAsync(http, ct);
        if (readError is not null) return (null, readError);

        try
        {
            using var doc = JsonDocument.Parse(bytes!, StrictDocOptions);
            if (doc.RootElement.ValueKind != JsonValueKind.Object)
            {
                return (null, InvalidBody(http));
            }

            var value = JsonSerializer.Deserialize<T>(bytes!, StrictJsonOptions);
            return value is null ? (null, InvalidBody(http)) : (value, null);
        }
        catch (JsonException)
        {
            return (null, InvalidBody(http));
        }
    }

    private static async Task<(byte[]? Bytes, IResult? Error)> ReadBufferAsync(HttpContext http, CancellationToken ct)
    {
        if (!HasJsonContentType(http.Request.ContentType))
        {
            return (null, AdminSecurity.Problem(http, StatusCodes.Status415UnsupportedMediaType, "unsupported_media_type"));
        }

        if (http.Request.ContentLength > MaxBodyBytes)
        {
            return (null, InvalidBody(http));
        }

        using var ms = new MemoryStream();
        var buffer = new byte[8192];
        int read;
        while ((read = await http.Request.Body.ReadAsync(buffer, ct)) > 0)
        {
            if (ms.Length + read > MaxBodyBytes)
            {
                return (null, InvalidBody(http));
            }

            ms.Write(buffer, 0, read);
        }

        return ms.Length == 0 ? (null, InvalidBody(http)) : (ms.ToArray(), null);
    }

    private static bool HasJsonContentType(string? rawContentType)
    {
        if (string.IsNullOrWhiteSpace(rawContentType))
        {
            return false;
        }

        return MediaTypeHeaderValue.TryParse(rawContentType, out var parsed)
            && string.Equals(parsed.MediaType, "application/json", StringComparison.OrdinalIgnoreCase);
    }

    private static bool TryActor(HttpContext http, out Guid staffId)
        => Guid.TryParse(http.User.FindFirstValue(ClaimTypes.NameIdentifier), out staffId) && staffId != Guid.Empty;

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

    private static RouteHandlerBuilder WithJsonRequest<TRequest>(this RouteHandlerBuilder route) =>
        route.AddOpenApiOperationTransformer(async (operation, context, ct) =>
        {
            var schemaName = typeof(TRequest).Name;
            var document = context.Document ?? throw new InvalidOperationException("OpenAPI document is unavailable.");
            document.Components ??= new OpenApiComponents();
            document.Components.Schemas ??= new Dictionary<string, IOpenApiSchema>(StringComparer.Ordinal);
            if (!document.Components.Schemas.ContainsKey(schemaName))
            {
                document.Components.Schemas[schemaName] = await context.GetOrCreateSchemaAsync(typeof(TRequest), cancellationToken: ct);
            }

            operation.RequestBody = new OpenApiRequestBody
            {
                Required = true,
                Content = new Dictionary<string, OpenApiMediaType>
                {
                    ["application/json"] = new() { Schema = new OpenApiSchemaReference(schemaName, document) }
                }
            };
        });

    private static IResult InvalidBody(HttpContext http) =>
        new Error("validation_failed", "Dữ liệu mã giảm giá không hợp lệ.", ErrorType.Validation).ToProblem(http);
}
