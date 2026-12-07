using System.Net.Http.Headers;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.OpenApi;
using TeaPremium.Api.Middleware;
using TeaPremium.Application.Marketing;
using TeaPremium.Application.Results;

namespace TeaPremium.Api.Store;

public sealed record StoreLinkClickRequest(
    Guid? VisitorId = null,
    string? UserAgent = null,
    string? ReferrerHost = null,
    bool HasCookieConsent = false);

public sealed record StoreLinkClickResponse(
    string TargetPath,
    bool SetAttribution,
    Guid? VisitorId,
    DateTimeOffset? ClickedAt);

public static class StoreTrackingLinkEndpoints
{
    public const int MaxBodyBytes = 2048;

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

    public static void MapStoreTrackingLinks(this IEndpointRouteBuilder endpoints)
    {
        // POST /api/v1/store/links/{code}/click (BR-MKT-04, GAP-P5-03, GAP-P5-04):
        // Server-to-server from Next.js storefront /r/[code] only.
        // Fail-closed X-Store-Internal-Secret (SHA-256 + FixedTimeEquals), CSRF-exempt, rate-limited 60/min/IP, 0 PII.
        endpoints.MapPost("/api/v1/store/links/{code}/click", async (
            string code,
            HttpContext http,
            IConfiguration config,
            ITrackingLinkClickService clickService,
            CancellationToken ct) =>
        {
            http.Response.Headers.CacheControl = "no-store";

            var authError = ValidateInternalSecret(http, config);
            if (authError is not null)
            {
                return authError;
            }

            if (!HasJsonContentType(http.Request.ContentType))
            {
                return StoreSecurity.Problem(http, StatusCodes.Status415UnsupportedMediaType, "unsupported_media_type");
            }

            var (body, parseError) = await ReadStrictJsonAsync(http, ct);
            if (parseError is not null)
            {
                return parseError;
            }

            if (body is null)
            {
                return InvalidBody(http);
            }

            var result = await clickService.RecordClickAsync(
                code,
                body.VisitorId,
                body.UserAgent,
                body.ReferrerHost,
                body.HasCookieConsent,
                ct);

            return Results.Ok(new StoreLinkClickResponse(
                result.TargetPath,
                result.SetAttribution,
                result.VisitorId,
                result.ClickedAt));
        })
        .WithTags("Store marketing")
        .AllowAnonymous()
        .RequireRateLimiting(StoreSecurity.LinkClickRateLimitPolicy)
        .WithMetadata(new SkipStoreCsrf())
        .WithLinkClickJsonRequest()
        .Produces<StoreLinkClickResponse>(StatusCodes.Status200OK)
        .ProducesProblem(StatusCodes.Status400BadRequest)
        .ProducesProblem(StatusCodes.Status401Unauthorized)
        .ProducesProblem(StatusCodes.Status403Forbidden)
        .ProducesProblem(StatusCodes.Status413PayloadTooLarge)
        .ProducesProblem(StatusCodes.Status415UnsupportedMediaType)
        .ProducesProblem(StatusCodes.Status429TooManyRequests);
    }

    private static IResult? ValidateInternalSecret(HttpContext http, IConfiguration config)
    {
        var expected = config[StoreNotFoundEndpoints.SecretConfigKey];
        if (string.IsNullOrWhiteSpace(expected))
        {
            return StoreSecurity.Problem(http, StatusCodes.Status403Forbidden, "forbidden");
        }

        var suppliedValues = http.Request.Headers[StoreNotFoundEndpoints.SecretHeaderName];
        if (suppliedValues.Count != 1)
        {
            return StoreSecurity.Problem(http, StatusCodes.Status401Unauthorized, "unauthenticated");
        }

        var supplied = suppliedValues.ToString();
        if (string.IsNullOrWhiteSpace(supplied))
        {
            return StoreSecurity.Problem(http, StatusCodes.Status401Unauthorized, "unauthenticated");
        }

        return StoreSecurity.FixedTimeSecretEquals(expected, supplied)
            ? null
            : StoreSecurity.Problem(http, StatusCodes.Status403Forbidden, "forbidden");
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

    private static async Task<(StoreLinkClickRequest? Body, IResult? Error)> ReadStrictJsonAsync(
        HttpContext http,
        CancellationToken ct)
    {
        if (http.Request.ContentLength > MaxBodyBytes)
        {
            return (null, StoreSecurity.Problem(http, StatusCodes.Status413PayloadTooLarge, "payload_too_large"));
        }

        using var data = new MemoryStream();
        var buffer = new byte[MaxBodyBytes + 1];
        for (int read; (read = await http.Request.Body.ReadAsync(buffer, ct)) > 0;)
        {
            if (data.Length + read > MaxBodyBytes)
            {
                return (null, StoreSecurity.Problem(http, StatusCodes.Status413PayloadTooLarge, "payload_too_large"));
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
            using var doc = JsonDocument.Parse(bytes, StrictDocOptions);
            if (doc.RootElement.ValueKind != JsonValueKind.Object)
            {
                return (null, InvalidBody(http));
            }

            var value = JsonSerializer.Deserialize<StoreLinkClickRequest>(bytes, StrictJsonOptions);
            return value is null ? (null, InvalidBody(http)) : (value, null);
        }
        catch (JsonException)
        {
            return (null, InvalidBody(http));
        }
    }

    private static RouteHandlerBuilder WithLinkClickJsonRequest(this RouteHandlerBuilder route) =>
        route.AddOpenApiOperationTransformer(async (operation, context, ct) =>
        {
            const string schemaName = nameof(StoreLinkClickRequest);
            var document = context.Document ?? throw new InvalidOperationException("OpenAPI document is unavailable.");
            document.Components ??= new OpenApiComponents();
            document.Components.Schemas ??= new Dictionary<string, IOpenApiSchema>(StringComparer.Ordinal);
            if (!document.Components.Schemas.ContainsKey(schemaName))
            {
                document.Components.Schemas[schemaName] = await context.GetOrCreateSchemaAsync(typeof(StoreLinkClickRequest), cancellationToken: ct);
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
        new Error("validation_failed", "Dữ liệu ghi nhận lượt bấm không hợp lệ.", ErrorType.Validation).ToProblem(http);
}
