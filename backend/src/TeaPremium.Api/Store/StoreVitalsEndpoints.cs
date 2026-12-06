using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.OpenApi;
using TeaPremium.Api.Middleware;
using TeaPremium.Application.Results;
using TeaPremium.Application.UseCases;
using TeaPremium.Application.Vitals;

namespace TeaPremium.Api.Store;

public sealed record StoreWebVitalRequest(
    string Metric,
    double Value,
    string Path,
    string Device);

public static class StoreVitalsEndpoints
{
    private const string VitalsPath = "/api/v1/store/vitals";
    public const int MaxBodyBytes = 1024;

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

    public static void MapStoreVitals(this IEndpointRouteBuilder endpoints)
    {
        // POST /api/v1/store/vitals (05-api.md:55, BR-SEO-88, GAP-P316-01):
        // Anonymous, CSRF-exempt (credentials: "omit" / sendBeacon compatibility), rate-limited 60/min/IP,
        // max body 1 KB, zero PII stored (only allowlisted page_type/metric/value/device).
        endpoints.MapPost(VitalsPath, async (
            HttpContext http,
            ICommandHandler<RecordWebVital, bool> handler,
            CancellationToken ct) =>
        {
            http.Response.Headers.CacheControl = "no-store";

            if (!HasAcceptedContentType(http.Request.ContentType))
            {
                return StoreSecurity.Problem(http, StatusCodes.Status415UnsupportedMediaType, "unsupported_media_type");
            }

            var (body, parseError) = await ReadStrictJsonAsync(http, ct);
            if (parseError is not null)
            {
                return parseError;
            }

            if (body is null || body.Metric is null || body.Path is null || body.Device is null)
            {
                return InvalidBody(http);
            }

            var result = await handler.Handle(
                new RecordWebVital(body.Metric, body.Value, body.Path, body.Device),
                ct);

            return result.IsSuccess ? Results.NoContent() : result.Error.ToProblem(http);
        })
        .WithTags("Store vitals")
        .AllowAnonymous()
        .WithMetadata(new SkipStoreCsrf())
        .RequireRateLimiting(StoreSecurity.VitalsRateLimitPolicy)
        .WithVitalsJsonRequest()
        .Produces(StatusCodes.Status204NoContent)
        .ProducesProblem(StatusCodes.Status400BadRequest)
        .ProducesProblem(StatusCodes.Status413PayloadTooLarge)
        .ProducesProblem(StatusCodes.Status415UnsupportedMediaType)
        .ProducesProblem(StatusCodes.Status429TooManyRequests);
    }

    private static bool HasAcceptedContentType(string? rawContentType)
    {
        if (string.IsNullOrWhiteSpace(rawContentType))
        {
            return false;
        }

        if (!MediaTypeHeaderValue.TryParse(rawContentType, out var parsed))
        {
            return false;
        }

        var mediaType = parsed.MediaType;
        return string.Equals(mediaType, "application/json", StringComparison.OrdinalIgnoreCase)
            || string.Equals(mediaType, "text/plain", StringComparison.OrdinalIgnoreCase);
    }

    private static async Task<(StoreWebVitalRequest? Body, IResult? Error)> ReadStrictJsonAsync(
        HttpContext http,
        CancellationToken ct)
    {
        if (http.Request.ContentLength > MaxBodyBytes)
        {
            return (null, PayloadTooLarge(http));
        }

        using var data = new MemoryStream();
        var buffer = new byte[MaxBodyBytes + 1];
        for (int read; (read = await http.Request.Body.ReadAsync(buffer, ct)) > 0;)
        {
            if (data.Length + read > MaxBodyBytes)
            {
                return (null, PayloadTooLarge(http));
            }

            data.Write(buffer, 0, read);
        }

        if (data.Length == 0)
        {
            return (null, InvalidBody(http));
        }

        var bytes = data.ToArray();
        try
        {
            _ = Encoding.UTF8.GetString(bytes);
            using var doc = JsonDocument.Parse(bytes, StrictDocOptions);
            if (doc.RootElement.ValueKind != JsonValueKind.Object)
            {
                return (null, InvalidBody(http));
            }

            var value = JsonSerializer.Deserialize<StoreWebVitalRequest>(bytes, StrictJsonOptions);
            return value is null ? (null, InvalidBody(http)) : (value, null);
        }
        catch (JsonException)
        {
            return (null, InvalidBody(http));
        }
    }

    private static RouteHandlerBuilder WithVitalsJsonRequest(this RouteHandlerBuilder route) =>
        route.AddOpenApiOperationTransformer(async (operation, context, ct) =>
        {
            const string schemaName = nameof(StoreWebVitalRequest);
            var document = context.Document ?? throw new InvalidOperationException("OpenAPI document is unavailable.");
            document.Components ??= new OpenApiComponents();
            document.Components.Schemas ??= new Dictionary<string, IOpenApiSchema>(StringComparer.Ordinal);
            if (!document.Components.Schemas.ContainsKey(schemaName))
            {
                document.Components.Schemas[schemaName] = await context.GetOrCreateSchemaAsync(typeof(StoreWebVitalRequest), cancellationToken: ct);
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

    private static IResult PayloadTooLarge(HttpContext http)
        => StoreSecurity.Problem(http, StatusCodes.Status413PayloadTooLarge, "payload_too_large");

    private static IResult InvalidBody(HttpContext http)
        => new Error("validation_failed", "Dữ liệu Web Vitals không hợp lệ.", ErrorType.Validation).ToProblem(http);
}
