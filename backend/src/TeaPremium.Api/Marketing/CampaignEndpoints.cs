using System.Globalization;
using System.Net.Http.Headers;
using System.Security.Claims;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.OpenApi;
using TeaPremium.Api.Iam;
using TeaPremium.Api.Middleware;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Marketing;
using TeaPremium.Application.Results;
using TeaPremium.Application.UseCases;

namespace TeaPremium.Api.Marketing;

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record CreateCampaignRequest(
    string Code,
    string Name,
    string Kind,
    string Channel,
    string? MessageTemplate = null,
    string? LandingPath = null,
    DateTimeOffset? StartsAt = null,
    DateTimeOffset? EndsAt = null,
    [property: JsonNumberHandling(JsonNumberHandling.Strict)] long? BudgetVnd = null,
    Guid[]? ProductIds = null);

public sealed class PatchCampaignRequest
{
    public required string RowVersion { get; init; }
    public string? Name { get; init; }
    public string? Kind { get; init; }
    public string? Channel { get; init; }
    public string? Status { get; init; }
    public string? MessageTemplate { get; init; }
    public string? LandingPath { get; init; }
    public DateTimeOffset? StartsAt { get; init; }
    public DateTimeOffset? EndsAt { get; init; }

    [JsonNumberHandling(JsonNumberHandling.Strict)]
    public long? BudgetVnd { get; init; }
}

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record PutCampaignProductsRequest(
    Guid[]? ProductIds = null,
    string? RowVersion = null);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record CampaignInterestFilterDto(
    string? InterestType = null,
    Guid? RefId = null,
    string? PriceBand = null);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record CampaignRecipientFilterRequest(
    string?[]? CustomerGroups = null,
    bool? IsVip = null,
    Guid?[]? TagIds = null,
    CampaignInterestFilterDto?[]? Interests = null,
    [property: JsonNumberHandling(JsonNumberHandling.Strict)] int? PurchasedWithinDays = null,
    [property: JsonNumberHandling(JsonNumberHandling.Strict)] int? NotPurchasedForDays = null,
    DateTimeOffset? LastDeliveredAfter = null,
    DateTimeOffset? LastDeliveredBefore = null,
    [property: JsonNumberHandling(JsonNumberHandling.Strict)] long? MinLtvVnd = null,
    [property: JsonNumberHandling(JsonNumberHandling.Strict)] long? MaxLtvVnd = null);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record SkipCampaignRecipientRequest(string? Reason = null);

public static class CampaignEndpoints
{
    private const string Root = "/api/v1/admin/campaigns";
    private const int MaxBodyBytes = 64 * 1024;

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

    public static void MapAdminCampaigns(this IEndpointRouteBuilder endpoints)
    {
        var group = endpoints.MapGroup(Root)
            .WithTags("Admin marketing")
            .RequireAuthorization(AdminSecurity.Ready, "marketing.write")
            .AddEndpointFilter(EnsureNoStoreFilter);

        group.MapGet("", async (
            string? status,
            string? kind,
            string? channel,
            int? page,
            int? pageSize,
            HttpContext http,
            IQueryHandler<ListCampaigns, CampaignPage> handler,
            CancellationToken ct) =>
        {
            var result = await handler.Handle(new ListCampaigns(
                status,
                kind,
                channel,
                page ?? 1,
                pageSize ?? 20), ct);

            return result.IsSuccess ? Results.Ok(result.Value) : result.Error.ToProblem(http);
        })
        .Produces<CampaignPage>(StatusCodes.Status200OK)
        .ProducesProblem(StatusCodes.Status400BadRequest)
        .ProducesProblem(StatusCodes.Status401Unauthorized)
        .ProducesProblem(StatusCodes.Status403Forbidden);

        group.MapGet("/{id:guid}", async (
            Guid id,
            HttpContext http,
            IQueryHandler<GetCampaign, CampaignDetailView> handler,
            CancellationToken ct) =>
        {
            var result = await handler.Handle(new GetCampaign(id), ct);
            return result.IsSuccess ? Results.Ok(result.Value) : result.Error.ToProblem(http);
        })
        .Produces<CampaignDetailView>(StatusCodes.Status200OK)
        .ProducesProblem(StatusCodes.Status401Unauthorized)
        .ProducesProblem(StatusCodes.Status403Forbidden)
        .ProducesProblem(StatusCodes.Status404NotFound);

        group.MapPost("", async (
            HttpContext http,
            ICommandHandler<CreateCampaign, CampaignDetailView> handler,
            CancellationToken ct) =>
        {
            var (body, error) = await ReadStrictJsonAsync<CreateCampaignRequest>(http, ct);
            if (error is not null) return error;

            if (body is null || body.Code is null || body.Name is null || body.Kind is null || body.Channel is null)
            {
                return InvalidBody(http);
            }

            if (!TryActor(http, out var staffId))
            {
                return AdminSecurity.Problem(http, StatusCodes.Status401Unauthorized, "unauthenticated");
            }

            var result = await handler.Handle(new CreateCampaign(
                body.Code,
                body.Name,
                body.Kind,
                body.Channel,
                body.MessageTemplate,
                body.LandingPath,
                body.StartsAt,
                body.EndsAt,
                body.BudgetVnd,
                body.ProductIds,
                staffId), ct);

            return result.IsSuccess
                ? Results.Created($"{Root}/{result.Value.Id:D}", result.Value)
                : result.Error.ToProblem(http);
        })
        .WithCsrfHeader()
        .WithJsonRequest<CreateCampaignRequest>()
        .Produces<CampaignDetailView>(StatusCodes.Status201Created)
        .ProducesProblem(StatusCodes.Status400BadRequest)
        .ProducesProblem(StatusCodes.Status401Unauthorized)
        .ProducesProblem(StatusCodes.Status403Forbidden)
        .ProducesProblem(StatusCodes.Status409Conflict)
        .ProducesProblem(StatusCodes.Status415UnsupportedMediaType);

        group.MapPatch("/{id:guid}", async (
            Guid id,
            HttpContext http,
            ICommandHandler<PatchCampaign, CampaignDetailView> handler,
            CancellationToken ct) =>
        {
            var (changes, error) = await ReadPatchChangesAsync(http, ct);
            if (error is not null) return error;

            var result = await handler.Handle(new PatchCampaign(id, changes!), ct);
            return result.IsSuccess ? Results.Ok(result.Value) : result.Error.ToProblem(http);
        })
        .WithCsrfHeader()
        .WithJsonRequest<PatchCampaignRequest>()
        .Produces<CampaignDetailView>(StatusCodes.Status200OK)
        .ProducesProblem(StatusCodes.Status400BadRequest)
        .ProducesProblem(StatusCodes.Status401Unauthorized)
        .ProducesProblem(StatusCodes.Status403Forbidden)
        .ProducesProblem(StatusCodes.Status404NotFound)
        .ProducesProblem(StatusCodes.Status409Conflict)
        .ProducesProblem(StatusCodes.Status415UnsupportedMediaType);

        group.MapPut("/{id:guid}/products", async (
            Guid id,
            HttpContext http,
            ICommandHandler<PutCampaignProducts, CampaignDetailView> handler,
            CancellationToken ct) =>
        {
            var (body, error) = await ReadStrictJsonAsync<PutCampaignProductsRequest>(http, ct);
            if (error is not null) return error;

            if (body?.ProductIds is null)
            {
                return InvalidBody(http);
            }

            uint? expectedVersion = null;
            if (body.RowVersion is not null)
            {
                if (!CatalogVersions.TryDecode(body.RowVersion, out var parsed))
                {
                    return InvalidBody(http);
                }

                expectedVersion = parsed;
            }

            var result = await handler.Handle(new PutCampaignProducts(id, body.ProductIds, expectedVersion), ct);
            return result.IsSuccess ? Results.Ok(result.Value) : result.Error.ToProblem(http);
        })
        .WithCsrfHeader()
        .WithJsonRequest<PutCampaignProductsRequest>()
        .Produces<CampaignDetailView>(StatusCodes.Status200OK)
        .ProducesProblem(StatusCodes.Status400BadRequest)
        .ProducesProblem(StatusCodes.Status401Unauthorized)
        .ProducesProblem(StatusCodes.Status403Forbidden)
        .ProducesProblem(StatusCodes.Status404NotFound)
        .ProducesProblem(StatusCodes.Status409Conflict)
        .ProducesProblem(StatusCodes.Status415UnsupportedMediaType);

        group.MapPost("/{id:guid}/recipients/preview", async (
            Guid id,
            HttpContext http,
            IQueryHandler<PreviewCampaignRecipients, CampaignRecipientPreviewView> handler,
            CancellationToken ct) =>
        {
            var (filters, error) = await ReadRecipientFilterAsync(http, ct);
            if (error is not null) return error;

            var result = await handler.Handle(new PreviewCampaignRecipients(id, filters!), ct);
            return result.IsSuccess ? Results.Ok(result.Value) : result.Error.ToProblem(http);
        })
        .WithCsrfHeader()
        .WithJsonRequest<CampaignRecipientFilterRequest>()
        .Produces<CampaignRecipientPreviewView>(StatusCodes.Status200OK)
        .ProducesProblem(StatusCodes.Status400BadRequest)
        .ProducesProblem(StatusCodes.Status401Unauthorized)
        .ProducesProblem(StatusCodes.Status403Forbidden)
        .ProducesProblem(StatusCodes.Status404NotFound)
        .ProducesProblem(StatusCodes.Status415UnsupportedMediaType);

        group.MapPost("/{id:guid}/recipients", async (
            Guid id,
            HttpContext http,
            ICommandHandler<GenerateCampaignRecipients, GenerateCampaignRecipientsResult> handler,
            CancellationToken ct) =>
        {
            var (filters, error) = await ReadRecipientFilterAsync(http, ct);
            if (error is not null) return error;

            if (!TryActor(http, out var staffId))
            {
                return AdminSecurity.Problem(http, StatusCodes.Status401Unauthorized, "unauthenticated");
            }

            var result = await handler.Handle(new GenerateCampaignRecipients(id, filters!, staffId), ct);
            return result.IsSuccess ? Results.Ok(result.Value) : result.Error.ToProblem(http);
        })
        .WithCsrfHeader()
        .WithJsonRequest<CampaignRecipientFilterRequest>()
        .Produces<GenerateCampaignRecipientsResult>(StatusCodes.Status200OK)
        .ProducesProblem(StatusCodes.Status400BadRequest)
        .ProducesProblem(StatusCodes.Status401Unauthorized)
        .ProducesProblem(StatusCodes.Status403Forbidden)
        .ProducesProblem(StatusCodes.Status404NotFound)
        .ProducesProblem(StatusCodes.Status409Conflict)
        .ProducesProblem(StatusCodes.Status415UnsupportedMediaType);

        group.MapGet("/{id:guid}/recipients", async (
            Guid id,
            string? status,
            int? page,
            int? pageSize,
            HttpContext http,
            IQueryHandler<ListCampaignRecipients, CampaignRecipientPage> handler,
            CancellationToken ct) =>
        {
            var result = await handler.Handle(new ListCampaignRecipients(
                id,
                status,
                page ?? 1,
                pageSize ?? 20), ct);

            return result.IsSuccess ? Results.Ok(result.Value) : result.Error.ToProblem(http);
        })
        .Produces<CampaignRecipientPage>(StatusCodes.Status200OK)
        .ProducesProblem(StatusCodes.Status400BadRequest)
        .ProducesProblem(StatusCodes.Status401Unauthorized)
        .ProducesProblem(StatusCodes.Status403Forbidden)
        .ProducesProblem(StatusCodes.Status404NotFound);

        group.MapPost("/{id:guid}/recipients/{rid:guid}/mark-sent", async (
            Guid id,
            Guid rid,
            HttpContext http,
            ICommandHandler<MarkCampaignRecipientSent, CampaignRecipientItemView> handler,
            CancellationToken ct) =>
        {
            if (!TryActor(http, out var staffId))
            {
                return AdminSecurity.Problem(http, StatusCodes.Status401Unauthorized, "unauthenticated");
            }

            var result = await handler.Handle(new MarkCampaignRecipientSent(id, rid, staffId), ct);
            return result.IsSuccess ? Results.Ok(result.Value) : result.Error.ToProblem(http);
        })
        .WithCsrfHeader()
        .Produces<CampaignRecipientItemView>(StatusCodes.Status200OK)
        .ProducesProblem(StatusCodes.Status400BadRequest)
        .ProducesProblem(StatusCodes.Status401Unauthorized)
        .ProducesProblem(StatusCodes.Status403Forbidden)
        .ProducesProblem(StatusCodes.Status404NotFound)
        .ProducesProblem(StatusCodes.Status409Conflict);

        group.MapPost("/{id:guid}/recipients/{rid:guid}/skip", async (
            Guid id,
            Guid rid,
            HttpContext http,
            ICommandHandler<SkipCampaignRecipient, CampaignRecipientItemView> handler,
            CancellationToken ct) =>
        {
            var (body, error) = await ReadStrictJsonAsync<SkipCampaignRecipientRequest>(http, ct);
            if (error is not null) return error;

            if (body?.Reason is null)
            {
                return InvalidBody(http);
            }

            if (!TryActor(http, out var staffId))
            {
                return AdminSecurity.Problem(http, StatusCodes.Status401Unauthorized, "unauthenticated");
            }

            var result = await handler.Handle(new SkipCampaignRecipient(id, rid, body.Reason, staffId), ct);
            return result.IsSuccess ? Results.Ok(result.Value) : result.Error.ToProblem(http);
        })
        .WithCsrfHeader()
        .WithJsonRequest<SkipCampaignRecipientRequest>()
        .Produces<CampaignRecipientItemView>(StatusCodes.Status200OK)
        .ProducesProblem(StatusCodes.Status400BadRequest)
        .ProducesProblem(StatusCodes.Status401Unauthorized)
        .ProducesProblem(StatusCodes.Status403Forbidden)
        .ProducesProblem(StatusCodes.Status404NotFound)
        .ProducesProblem(StatusCodes.Status409Conflict)
        .ProducesProblem(StatusCodes.Status415UnsupportedMediaType);

        group.MapGet("/{id:guid}/metrics", async (
            Guid id,
            HttpContext http,
            IQueryHandler<GetCampaignMetrics, CampaignMetricsView> handler,
            CancellationToken ct) =>
        {
            var canReadCosts = http.User.HasClaim("permission", "costs.read");
            var result = await handler.Handle(new GetCampaignMetrics(id, canReadCosts), ct);
            if (!result.IsSuccess)
            {
                return result.Error.ToProblem(http);
            }

            return canReadCosts
                ? Results.Ok(result.Value)
                : Results.Ok(result.Value.WithoutCostFields());
        })
        .WithDescription(
            "Campaign effectiveness metrics (BR-MKT-10, GAP-P5-08). Runs in RepeatableRead read-only snapshot with " +
            "signed checked long arithmetic matching P4-02/P4-03. Requires marketing.write; cost/COGS/profit/ROI fields " +
            "are included ONLY when the caller also holds costs.read and omitted completely from raw JSON otherwise. Zero PII.")
        .Produces<CampaignMetricsView>(StatusCodes.Status200OK)
        .ProducesProblem(StatusCodes.Status401Unauthorized)
        .ProducesProblem(StatusCodes.Status403Forbidden)
        .ProducesProblem(StatusCodes.Status404NotFound);
    }

    private static async ValueTask<object?> EnsureNoStoreFilter(
        EndpointFilterInvocationContext context,
        EndpointFilterDelegate next)
    {
        context.HttpContext.Response.Headers.CacheControl = "no-store";
        return await next(context);
    }

    private static async Task<(CampaignRecipientFilterInput? Filter, IResult? Error)> ReadRecipientFilterAsync(
        HttpContext http,
        CancellationToken ct)
    {
        var (body, error) = await ReadStrictJsonAsync<CampaignRecipientFilterRequest>(http, ct);
        if (error is not null) return (null, error);
        if (body is null) return (null, InvalidBody(http));

        // Guard against null elements inside JSON arrays (0 NRE invariant).
        List<string>? customerGroups = null;
        if (body.CustomerGroups is not null)
        {
            customerGroups = new List<string>(body.CustomerGroups.Length);
            foreach (var g in body.CustomerGroups)
            {
                if (g is null) return (null, InvalidBody(http));
                customerGroups.Add(g);
            }
        }

        List<Guid>? tagIds = null;
        if (body.TagIds is not null)
        {
            tagIds = new List<Guid>(body.TagIds.Length);
            foreach (var tagId in body.TagIds)
            {
                if (tagId is null || tagId.Value == Guid.Empty) return (null, InvalidBody(http));
                tagIds.Add(tagId.Value);
            }
        }

        List<CampaignInterestFilterInput>? interests = null;
        if (body.Interests is not null)
        {
            interests = new List<CampaignInterestFilterInput>(body.Interests.Length);
            foreach (var item in body.Interests)
            {
                if (item is null || string.IsNullOrWhiteSpace(item.InterestType))
                {
                    return (null, InvalidBody(http));
                }

                interests.Add(new CampaignInterestFilterInput(item.InterestType, item.RefId, item.PriceBand));
            }
        }

        return (new CampaignRecipientFilterInput(
            customerGroups,
            body.IsVip,
            tagIds,
            interests,
            body.PurchasedWithinDays,
            body.NotPurchasedForDays,
            body.LastDeliveredAfter,
            body.LastDeliveredBefore,
            body.MinLtvVnd,
            body.MaxLtvVnd), null);
    }

    private static async Task<(PatchCampaignChanges? Changes, IResult? Error)> ReadPatchChangesAsync(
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
            bool hasName = false, hasKind = false, hasChannel = false, hasStatus = false;
            bool hasTemplate = false, hasLanding = false, hasStarts = false, hasEnds = false, hasBudget = false;
            string? name = null, kind = null, channel = null, status = null, template = null, landing = null;
            DateTimeOffset? startsAt = null, endsAt = null;
            long? budgetVnd = null;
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

                    case "name":
                        hasName = true;
                        if (prop.Value.ValueKind == JsonValueKind.Null) name = null;
                        else if (prop.Value.ValueKind == JsonValueKind.String) name = prop.Value.GetString();
                        else return (null, InvalidBody(http));
                        break;

                    case "kind":
                        hasKind = true;
                        if (prop.Value.ValueKind == JsonValueKind.Null) kind = null;
                        else if (prop.Value.ValueKind == JsonValueKind.String) kind = prop.Value.GetString();
                        else return (null, InvalidBody(http));
                        break;

                    case "channel":
                        hasChannel = true;
                        if (prop.Value.ValueKind == JsonValueKind.Null) channel = null;
                        else if (prop.Value.ValueKind == JsonValueKind.String) channel = prop.Value.GetString();
                        else return (null, InvalidBody(http));
                        break;

                    case "status":
                        hasStatus = true;
                        if (prop.Value.ValueKind == JsonValueKind.Null) status = null;
                        else if (prop.Value.ValueKind == JsonValueKind.String) status = prop.Value.GetString();
                        else return (null, InvalidBody(http));
                        break;

                    case "messageTemplate":
                        hasTemplate = true;
                        if (prop.Value.ValueKind == JsonValueKind.Null) template = null;
                        else if (prop.Value.ValueKind == JsonValueKind.String) template = prop.Value.GetString();
                        else return (null, InvalidBody(http));
                        break;

                    case "landingPath":
                        hasLanding = true;
                        if (prop.Value.ValueKind == JsonValueKind.Null) landing = null;
                        else if (prop.Value.ValueKind == JsonValueKind.String) landing = prop.Value.GetString();
                        else return (null, InvalidBody(http));
                        break;

                    case "startsAt":
                        hasStarts = true;
                        if (prop.Value.ValueKind == JsonValueKind.Null) startsAt = null;
                        else if (prop.Value.ValueKind == JsonValueKind.String
                            && DateTimeOffset.TryParse(prop.Value.GetString(), CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind, out var parsedStart))
                            startsAt = parsedStart;
                        else return (null, InvalidBody(http));
                        break;

                    case "endsAt":
                        hasEnds = true;
                        if (prop.Value.ValueKind == JsonValueKind.Null) endsAt = null;
                        else if (prop.Value.ValueKind == JsonValueKind.String
                            && DateTimeOffset.TryParse(prop.Value.GetString(), CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind, out var parsedEnd))
                            endsAt = parsedEnd;
                        else return (null, InvalidBody(http));
                        break;

                    case "budgetVnd":
                        hasBudget = true;
                        if (prop.Value.ValueKind == JsonValueKind.Null) budgetVnd = null;
                        else if (prop.Value.ValueKind == JsonValueKind.Number && prop.Value.TryGetInt64(out var parsedBudget))
                            budgetVnd = parsedBudget;
                        else return (null, InvalidBody(http));
                        break;

                    default:
                        return (null, InvalidBody(http));
                }
            }

            if (expectedVersion is null) return (null, InvalidBody(http));

            var changes = new PatchCampaignChanges(
                expectedVersion.Value,
                hasName, name,
                hasKind, kind,
                hasChannel, channel,
                hasStatus, status,
                hasTemplate, template,
                hasLanding, landing,
                hasStarts, startsAt,
                hasEnds, endsAt,
                hasBudget, budgetVnd);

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
        new Error("validation_failed", "Dữ liệu chiến dịch không hợp lệ.", ErrorType.Validation).ToProblem(http);
}
