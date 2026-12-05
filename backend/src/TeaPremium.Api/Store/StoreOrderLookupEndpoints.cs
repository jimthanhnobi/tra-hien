using System.Globalization;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.OpenApi;
using TeaPremium.Api.Middleware;
using TeaPremium.Application.Orders;
using TeaPremium.Application.Results;
using TeaPremium.Application.UseCases;

namespace TeaPremium.Api.Store;

public sealed record StoreOrderLookupRequest(
    string Code,
    string Phone);

public sealed record StoreOrderLookupCancelRequest(
    string Code,
    string Phone,
    string? Reason = null);

public static class StoreOrderLookupEndpoints
{
    private const string LookupRoot = "/api/v1/store/orders/lookup";
    private const int MaxBodyBytes = 16 * 1024;

    private static readonly JsonDocumentOptions StrictDocOptions = new()
    {
        AllowDuplicateProperties = false
    };

    private static readonly JsonSerializerOptions StrictJsonOptions = new(JsonSerializerDefaults.Web)
    {
        PropertyNameCaseInsensitive = false,
        AllowDuplicateProperties = false,
        UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow,
        RespectRequiredConstructorParameters = true,
        RespectNullableAnnotations = true,
        NumberHandling = JsonNumberHandling.Strict
    };

    public static void MapStoreOrderLookup(this IEndpointRouteBuilder endpoints)
    {
        // 1. POST /api/v1/store/orders/lookup (05-api.md:76, BR-IAM-05, BR-ORD-11, GAP-P304-01)
        endpoints.MapPost(LookupRoot, async (
            HttpContext http,
            IQueryHandler<LookupPublicOrder, StoreOrderLookupView> handler,
            IPublicOrderLookupThrottle throttle,
            CancellationToken ct) =>
        {
            var (body, parseError) = await ReadStrictJsonAsync<StoreOrderLookupRequest>(http, ct);
            if (parseError is not null)
            {
                return parseError;
            }

            if (body is null || body.Code is null || body.Phone is null)
            {
                return InvalidBody(http);
            }

            var result = await handler.Handle(new LookupPublicOrder(body.Code, body.Phone), ct);
            if (!result.IsSuccess)
            {
                if (result.Error.Type == ErrorType.NotFound)
                {
                    throttle.RecordFailure(ResolveClientIp(http));
                }

                return result.Error.ToProblem(http);
            }

            return Results.Ok(result.Value);
        })
        .WithTags("Store orders")
        .AllowAnonymous()
        .AddEndpointFilter(EnsureNoStoreFilter)
        .AddEndpointFilter(EnforceThrottleFilter)
        .RequireJsonContentType()
        .WithJsonRequest<StoreOrderLookupRequest>()
        .Produces<StoreOrderLookupView>(StatusCodes.Status200OK)
        .ProducesProblem(StatusCodes.Status400BadRequest)
        .ProducesProblem(StatusCodes.Status404NotFound)
        .ProducesProblem(StatusCodes.Status415UnsupportedMediaType)
        .ProducesProblem(StatusCodes.Status429TooManyRequests);

        // 2. POST /api/v1/store/orders/lookup/cancel (05-api.md:77, BR-IAM-05, GAP-P304-01)
        endpoints.MapPost($"{LookupRoot}/cancel", async (
            HttpContext http,
            ICommandHandler<CancelPublicOrder, StoreOrderLookupView> handler,
            IPublicOrderLookupThrottle throttle,
            CancellationToken ct) =>
        {
            var (body, parseError) = await ReadStrictJsonAsync<StoreOrderLookupCancelRequest>(http, ct);
            if (parseError is not null)
            {
                return parseError;
            }

            if (body is null || body.Code is null || body.Phone is null)
            {
                return InvalidBody(http);
            }

            var result = await handler.Handle(new CancelPublicOrder(body.Code, body.Phone, body.Reason), ct);
            if (!result.IsSuccess)
            {
                if (result.Error.Type == ErrorType.NotFound)
                {
                    throttle.RecordFailure(ResolveClientIp(http));
                }

                return result.Error.ToProblem(http);
            }

            return Results.Ok(result.Value);
        })
        .WithTags("Store orders")
        .AllowAnonymous()
        .AddEndpointFilter(EnsureNoStoreFilter)
        .AddEndpointFilter(EnforceThrottleFilter)
        .RequireJsonContentType()
        .WithJsonRequest<StoreOrderLookupCancelRequest>()
        .Produces<StoreOrderLookupView>(StatusCodes.Status200OK)
        .ProducesProblem(StatusCodes.Status400BadRequest)
        .ProducesProblem(StatusCodes.Status404NotFound)
        .ProducesProblem(StatusCodes.Status409Conflict)
        .ProducesProblem(StatusCodes.Status415UnsupportedMediaType)
        .ProducesProblem(StatusCodes.Status429TooManyRequests);
    }

    private static async ValueTask<object?> EnsureNoStoreFilter(
        EndpointFilterInvocationContext context,
        EndpointFilterDelegate next)
    {
        context.HttpContext.Response.Headers.CacheControl = "no-store";
        return await next(context);
    }

    private static async ValueTask<object?> EnforceThrottleFilter(
        EndpointFilterInvocationContext context,
        EndpointFilterDelegate next)
    {
        var http = context.HttpContext;
        var throttle = http.RequestServices.GetRequiredService<IPublicOrderLookupThrottle>();
        var decision = throttle.CheckAccess(ResolveClientIp(http));
        if (!decision.IsAllowed)
        {
            http.Response.Headers.RetryAfter = decision.RetryAfterSeconds.ToString(CultureInfo.InvariantCulture);
            return StoreSecurity.Problem(http, StatusCodes.Status429TooManyRequests, "rate_limited");
        }

        return await next(context);
    }

    private static string ResolveClientIp(HttpContext http)
    {
        var ip = http.Connection.RemoteIpAddress;
        if (ip is null)
        {
            return "unknown";
        }

        return ip.IsIPv4MappedToIPv6 ? ip.MapToIPv4().ToString() : ip.ToString();
    }

    private static RouteHandlerBuilder RequireJsonContentType(this RouteHandlerBuilder route) =>
        route.AddEndpointFilter(async (context, next) =>
        {
            var http = context.HttpContext;
            if (!http.Request.HasJsonContentType())
            {
                return StoreSecurity.Problem(http, StatusCodes.Status415UnsupportedMediaType, "unsupported_media_type");
            }

            return await next(context);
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

    private static async Task<(T? Body, IResult? Error)> ReadStrictJsonAsync<T>(HttpContext http, CancellationToken ct)
    {
        if (http.Request.ContentLength > MaxBodyBytes)
        {
            return (default, InvalidBody(http));
        }

        using var data = new MemoryStream();
        var buffer = new byte[4096];
        for (int read; (read = await http.Request.Body.ReadAsync(buffer, ct)) > 0;)
        {
            if (data.Length + read > MaxBodyBytes)
            {
                return (default, InvalidBody(http));
            }

            data.Write(buffer, 0, read);
        }

        if (data.Length == 0)
        {
            return (default, InvalidBody(http));
        }

        var bytes = data.ToArray();
        try
        {
            _ = Encoding.UTF8.GetString(bytes);
            using var doc = JsonDocument.Parse(bytes, StrictDocOptions);
            if (doc.RootElement.ValueKind != JsonValueKind.Object)
            {
                return (default, InvalidBody(http));
            }

            var value = JsonSerializer.Deserialize<T>(bytes, StrictJsonOptions);
            return value is null ? (default, InvalidBody(http)) : (value, null);
        }
        catch (JsonException)
        {
            return (default, InvalidBody(http));
        }
    }

    private static IResult InvalidBody(HttpContext http) =>
        new Error("validation_failed", "Nội dung yêu cầu không hợp lệ.", ErrorType.Validation).ToProblem(http);
}
