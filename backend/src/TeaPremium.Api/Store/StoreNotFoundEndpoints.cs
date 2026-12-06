using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.OpenApi;
using TeaPremium.Api.Middleware;
using TeaPremium.Application.Results;
using TeaPremium.Application.Seo;

namespace TeaPremium.Api.Store;

public sealed record StoreNotFoundRequest(
    string Path,
    string? ReferrerHost = null,
    bool IsBot = false);

public static class StoreNotFoundEndpoints
{
    public const string SecretHeaderName = "X-Store-Internal-Secret";
    public const string SecretConfigKey = "STORE_INTERNAL_SECRET";
    private const string EndpointPath = "/api/v1/store/not-found";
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

    public static void MapStoreNotFound(this IEndpointRouteBuilder endpoints)
    {
        // POST /api/v1/store/not-found (BR-SEO-96, GAP-P317-01):
        // Server-to-server from Next.js storefront not-found.tsx only.
        // Fail-closed X-Store-Internal-Secret (SHA-256 + FixedTimeEquals), CSRF-exempt, 0 PII, max 1 KB.
        endpoints.MapPost(EndpointPath, async (
            HttpContext http,
            IConfiguration config,
            INotFoundLogService notFoundService,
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

            if (body is null || body.Path is null)
            {
                return InvalidBody(http);
            }

            var result = await notFoundService.RecordAsync(body.Path, body.ReferrerHost, body.IsBot, ct);
            return result.IsSuccess ? Results.NoContent() : result.Error.ToProblem(http);
        })
        .WithTags("Store seo")
        .AllowAnonymous()
        .WithMetadata(new SkipStoreCsrf())
        .WithNotFoundJsonRequest()
        .Produces(StatusCodes.Status204NoContent)
        .ProducesProblem(StatusCodes.Status400BadRequest)
        .ProducesProblem(StatusCodes.Status401Unauthorized)
        .ProducesProblem(StatusCodes.Status403Forbidden)
        .ProducesProblem(StatusCodes.Status413PayloadTooLarge)
        .ProducesProblem(StatusCodes.Status415UnsupportedMediaType);
    }

    private static IResult? ValidateInternalSecret(HttpContext http, IConfiguration config)
    {
        var expected = config[SecretConfigKey];
        if (string.IsNullOrWhiteSpace(expected))
        {
            return StoreSecurity.Problem(http, StatusCodes.Status403Forbidden, "forbidden");
        }

        var suppliedValues = http.Request.Headers[SecretHeaderName];
        if (suppliedValues.Count != 1)
        {
            return StoreSecurity.Problem(http, StatusCodes.Status401Unauthorized, "unauthenticated");
        }

        var supplied = suppliedValues.ToString();
        if (string.IsNullOrWhiteSpace(supplied))
        {
            return StoreSecurity.Problem(http, StatusCodes.Status401Unauthorized, "unauthenticated");
        }

        // Compare SHA-256 digests so FixedTimeEquals always runs on fixed 32-byte spans (no length oracle).
        Span<byte> expectedHash = stackalloc byte[32];
        Span<byte> suppliedHash = stackalloc byte[32];
        SHA256.HashData(Encoding.UTF8.GetBytes(expected), expectedHash);
        SHA256.HashData(Encoding.UTF8.GetBytes(supplied), suppliedHash);

        return CryptographicOperations.FixedTimeEquals(expectedHash, suppliedHash)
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

    private static async Task<(StoreNotFoundRequest? Body, IResult? Error)> ReadStrictJsonAsync(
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

            var value = JsonSerializer.Deserialize<StoreNotFoundRequest>(bytes, StrictJsonOptions);
            return value is null ? (null, InvalidBody(http)) : (value, null);
        }
        catch (JsonException)
        {
            return (null, InvalidBody(http));
        }
    }

    private static RouteHandlerBuilder WithNotFoundJsonRequest(this RouteHandlerBuilder route) =>
        route.AddOpenApiOperationTransformer(async (operation, context, ct) =>
        {
            const string schemaName = nameof(StoreNotFoundRequest);
            var document = context.Document ?? throw new InvalidOperationException("OpenAPI document is unavailable.");
            document.Components ??= new OpenApiComponents();
            document.Components.Schemas ??= new Dictionary<string, IOpenApiSchema>(StringComparer.Ordinal);
            if (!document.Components.Schemas.ContainsKey(schemaName))
            {
                document.Components.Schemas[schemaName] = await context.GetOrCreateSchemaAsync(typeof(StoreNotFoundRequest), cancellationToken: ct);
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
        new Error("validation_failed", "Dữ liệu ghi nhận 404 không hợp lệ.", ErrorType.Validation).ToProblem(http);
}
