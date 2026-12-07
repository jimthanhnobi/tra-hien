using System.Net.Http.Headers;
using System.Security.Claims;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.OpenApi;
using TeaPremium.Api.Iam;
using TeaPremium.Api.Middleware;
using TeaPremium.Application.Marketing;
using TeaPremium.Application.Results;
using TeaPremium.Application.UseCases;

namespace TeaPremium.Api.Marketing;

public sealed record CreateTrackingLinkRequest(
    string TargetPath,
    string? Channel = null,
    string? Label = null,
    DateTimeOffset? ExpiresAt = null,
    string? Code = null);

public sealed record UpdateTrackingLinkRequest(
    string? TargetPath = null,
    string? Channel = null,
    string? Label = null,
    DateTimeOffset? ExpiresAt = null);

public static class TrackingLinkEndpoints
{
    private const string Root = "/api/v1/admin/tracking-links";
    private const int MaxBodyBytes = 8 * 1024;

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

    public static void MapAdminTrackingLinks(this IEndpointRouteBuilder endpoints)
    {
        var group = endpoints.MapGroup(Root)
            .WithTags("Admin marketing")
            .RequireAuthorization(AdminSecurity.Ready, "marketing.write")
            .AddEndpointFilter(EnsureNoStoreFilter);

        group.MapGet("", async (
            string? channel,
            bool? includeExpired,
            int? page,
            int? pageSize,
            HttpContext http,
            IQueryHandler<ListTrackingLinks, TrackingLinkPage> handler,
            CancellationToken ct) =>
        {
            var result = await handler.Handle(new ListTrackingLinks(
                channel,
                includeExpired ?? true,
                page ?? 1,
                pageSize ?? 20), ct);

            return result.IsSuccess ? Results.Ok(result.Value) : result.Error.ToProblem(http);
        })
        .Produces<TrackingLinkPage>(StatusCodes.Status200OK)
        .ProducesProblem(StatusCodes.Status400BadRequest)
        .ProducesProblem(StatusCodes.Status401Unauthorized)
        .ProducesProblem(StatusCodes.Status403Forbidden);

        group.MapGet("/{id:guid}", async (
            Guid id,
            HttpContext http,
            IQueryHandler<GetTrackingLink, TrackingLinkView> handler,
            CancellationToken ct) =>
        {
            var result = await handler.Handle(new GetTrackingLink(id), ct);
            return result.IsSuccess ? Results.Ok(result.Value) : result.Error.ToProblem(http);
        })
        .Produces<TrackingLinkView>(StatusCodes.Status200OK)
        .ProducesProblem(StatusCodes.Status401Unauthorized)
        .ProducesProblem(StatusCodes.Status403Forbidden)
        .ProducesProblem(StatusCodes.Status404NotFound);

        group.MapPost("", async (
            HttpContext http,
            ICommandHandler<CreateTrackingLink, TrackingLinkView> handler,
            CancellationToken ct) =>
        {
            if (!HasJsonContentType(http.Request.ContentType))
            {
                return AdminSecurity.Problem(http, StatusCodes.Status415UnsupportedMediaType, "unsupported_media_type");
            }

            var (body, _, parseError) = await ReadStrictJsonAsync<CreateTrackingLinkRequest>(http, ct);
            if (parseError is not null)
            {
                return parseError;
            }

            if (body is null || body.TargetPath is null)
            {
                return InvalidBody(http);
            }

            if (!Guid.TryParse(http.User.FindFirstValue(ClaimTypes.NameIdentifier), out var staffId) || staffId == Guid.Empty)
            {
                return AdminSecurity.Problem(http, StatusCodes.Status401Unauthorized, "unauthenticated");
            }

            var result = await handler.Handle(new CreateTrackingLink(
                body.TargetPath,
                body.Channel,
                body.Label,
                body.ExpiresAt,
                body.Code,
                staffId), ct);

            return result.IsSuccess
                ? Results.Created($"{Root}/{result.Value.Id:D}", result.Value)
                : result.Error.ToProblem(http);
        })
        .WithJsonRequest<CreateTrackingLinkRequest>()
        .Produces<TrackingLinkView>(StatusCodes.Status201Created)
        .ProducesProblem(StatusCodes.Status400BadRequest)
        .ProducesProblem(StatusCodes.Status401Unauthorized)
        .ProducesProblem(StatusCodes.Status403Forbidden)
        .ProducesProblem(StatusCodes.Status409Conflict)
        .ProducesProblem(StatusCodes.Status415UnsupportedMediaType);

        group.MapPatch("/{id:guid}", async (
            Guid id,
            HttpContext http,
            ICommandHandler<UpdateTrackingLink, TrackingLinkView> handler,
            CancellationToken ct) =>
        {
            if (!HasJsonContentType(http.Request.ContentType))
            {
                return AdminSecurity.Problem(http, StatusCodes.Status415UnsupportedMediaType, "unsupported_media_type");
            }

            var (body, presentKeys, parseError) = await ReadStrictJsonAsync<UpdateTrackingLinkRequest>(http, ct);
            if (parseError is not null)
            {
                return parseError;
            }

            if (body is null || presentKeys is null)
            {
                return InvalidBody(http);
            }

            if (presentKeys.Contains("targetPath") && body.TargetPath is null)
            {
                return InvalidBody(http);
            }

            var result = await handler.Handle(new UpdateTrackingLink(
                id,
                presentKeys.Contains("targetPath") ? body.TargetPath : null,
                presentKeys.Contains("channel"),
                body.Channel,
                presentKeys.Contains("label"),
                body.Label,
                presentKeys.Contains("expiresAt"),
                body.ExpiresAt), ct);

            return result.IsSuccess ? Results.Ok(result.Value) : result.Error.ToProblem(http);
        })
        .WithJsonRequest<UpdateTrackingLinkRequest>()
        .Produces<TrackingLinkView>(StatusCodes.Status200OK)
        .ProducesProblem(StatusCodes.Status400BadRequest)
        .ProducesProblem(StatusCodes.Status401Unauthorized)
        .ProducesProblem(StatusCodes.Status403Forbidden)
        .ProducesProblem(StatusCodes.Status404NotFound)
        .ProducesProblem(StatusCodes.Status415UnsupportedMediaType);

        group.MapDelete("/{id:guid}", async (
            Guid id,
            HttpContext http,
            ICommandHandler<DeleteTrackingLink, bool> handler,
            CancellationToken ct) =>
        {
            var result = await handler.Handle(new DeleteTrackingLink(id), ct);
            return result.IsSuccess ? Results.NoContent() : result.Error.ToProblem(http);
        })
        .Produces(StatusCodes.Status204NoContent)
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

    private static bool HasJsonContentType(string? rawContentType)
    {
        if (string.IsNullOrWhiteSpace(rawContentType))
        {
            return false;
        }

        return MediaTypeHeaderValue.TryParse(rawContentType, out var parsed)
            && string.Equals(parsed.MediaType, "application/json", StringComparison.OrdinalIgnoreCase);
    }

    private static async Task<(T? Body, HashSet<string>? PresentKeys, IResult? Error)> ReadStrictJsonAsync<T>(
        HttpContext http,
        CancellationToken ct)
    {
        if (http.Request.ContentLength > MaxBodyBytes)
        {
            return (default, null, InvalidBody(http));
        }

        using var data = new MemoryStream();
        var buffer = new byte[MaxBodyBytes + 1];
        for (int read; (read = await http.Request.Body.ReadAsync(buffer, ct)) > 0;)
        {
            if (data.Length + read > MaxBodyBytes)
            {
                return (default, null, InvalidBody(http));
            }

            data.Write(buffer, 0, read);
        }

        if (data.Length == 0)
        {
            return (default, null, InvalidBody(http));
        }

        var bytes = data.ToArray();
        try
        {
            using var doc = JsonDocument.Parse(bytes, StrictDocOptions);
            if (doc.RootElement.ValueKind != JsonValueKind.Object)
            {
                return (default, null, InvalidBody(http));
            }

            var keys = new HashSet<string>(StringComparer.Ordinal);
            foreach (var prop in doc.RootElement.EnumerateObject())
            {
                keys.Add(prop.Name);
            }

            var value = JsonSerializer.Deserialize<T>(bytes, StrictJsonOptions);
            return value is null ? (default, null, InvalidBody(http)) : (value, keys, null);
        }
        catch (JsonException)
        {
            return (default, null, InvalidBody(http));
        }
    }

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
        new Error("validation_failed", "Dữ liệu liên kết theo dõi không hợp lệ.", ErrorType.Validation).ToProblem(http);
}
