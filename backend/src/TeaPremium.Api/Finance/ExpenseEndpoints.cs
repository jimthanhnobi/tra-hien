using System.Globalization;
using System.Security.Claims;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.Net.Http.Headers;
using Microsoft.OpenApi;
using TeaPremium.Api.Iam;
using TeaPremium.Api.Idempotency;
using TeaPremium.Api.Middleware;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Finance;
using TeaPremium.Application.Results;
using TeaPremium.Application.UseCases;
using TeaPremium.Domain.Finance;

namespace TeaPremium.Api.Finance;

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record CreateExpenseRequest(
    string Category,
    [property: JsonNumberHandling(JsonNumberHandling.Strict)] long AmountVnd,
    DateOnly IncurredOn,
    string Description,
    string? Subcategory = null,
    string? Channel = null,
    Guid? CampaignId = null);

public sealed class PatchExpenseRequest
{
    public required string RowVersion { get; init; }
    public string? Category { get; init; }
    public string? Subcategory { get; init; }

    [JsonNumberHandling(JsonNumberHandling.Strict)]
    public long? AmountVnd { get; init; }

    public DateOnly? IncurredOn { get; init; }
    public string? Channel { get; init; }
    public Guid? CampaignId { get; init; }
    public string? Description { get; init; }
}

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record DeleteExpenseRequest(string RowVersion);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record CopyFixedExpensesRequest(string SourceMonth, string TargetMonth);

public static class ExpenseEndpoints
{
    private const string Root = "/api/v1/admin/expenses";
    private const int MaxBodyBytes = 64 * 1024;

    private static readonly JsonDocumentOptions StrictDocOptions = new()
    {
        AllowTrailingCommas = false,
        CommentHandling = JsonCommentHandling.Disallow,
        MaxDepth = 16
    };

    private static readonly JsonSerializerOptions StrictJsonOptions = new(JsonSerializerDefaults.Web)
    {
        AllowDuplicateProperties = false,
        PropertyNameCaseInsensitive = false,
        NumberHandling = JsonNumberHandling.Strict,
        RespectRequiredConstructorParameters = true,
        UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow,
        Converters = { new StrictIsoDateOnlyConverter() }
    };

    public static void MapExpenses(this IEndpointRouteBuilder endpoints)
    {
        var readGroup = endpoints.MapGroup(Root)
            .WithTags("Finance")
            .RequireAuthorization(AdminSecurity.Ready, "finance.read");

        readGroup.MapGet("", async (
            string? from,
            string? to,
            string? category,
            string? channel,
            int? page,
            int? pageSize,
            IQueryHandler<ListExpensesQuery, ExpensePage> handler,
            HttpContext http,
            CancellationToken ct) =>
        {
            var result = await handler.Handle(
                new ListExpensesQuery(from, to, category, channel, page ?? 1, pageSize ?? 20),
                ct);
            return result.IsSuccess ? Results.Ok(result.Value) : result.Error.ToProblem(http);
        })
            .WithDescription(
                "List finance.expenses filtered by half-open Vietnam date range [from, to) (default: current Vietnam month, max 5 years), " +
                "optional category and 9-value channel enum (GAP-P4-05/06/07/08). Requires finance.read.")
            .Produces<ExpensePage>()
            .ProducesProblem(400)
            .ProducesProblem(401)
            .ProducesProblem(403);

        readGroup.MapGet("/{id:guid}", async (
            Guid id,
            IQueryHandler<GetExpenseQuery, ExpenseView> handler,
            HttpContext http,
            CancellationToken ct) =>
        {
            var result = await handler.Handle(new GetExpenseQuery(id), ct);
            return result.IsSuccess ? Results.Ok(result.Value) : result.Error.ToProblem(http);
        })
            .WithDescription("Get a single expense by id including its xmin rowVersion. Requires finance.read.")
            .Produces<ExpenseView>()
            .ProducesProblem(401)
            .ProducesProblem(403)
            .ProducesProblem(404);

        var writeGroup = endpoints.MapGroup(Root)
            .WithTags("Finance")
            .RequireAuthorization(AdminSecurity.Ready, AdminSecurity.FinanceWriteOrMarketingSpend);

        writeGroup.MapPost("", async (
            ICommandHandler<CreateExpenseCommand, ExpenseView> handler,
            HttpContext http,
            CancellationToken ct) =>
        {
            var (body, error) = await ReadStrictJsonAsync<CreateExpenseRequest>(http, ct);
            if (error is not null) return error;

            var result = await handler.Handle(new CreateExpenseCommand(
                body!.Category,
                body.Subcategory,
                body.AmountVnd,
                body.IncurredOn,
                body.Channel,
                body.CampaignId,
                body.Description,
                Actor(http),
                CanWriteFinance(http),
                CanSpendMarketing(http)), ct);

            return result.IsSuccess
                ? Results.Created($"{Root}/{result.Value.Id:D}", result.Value)
                : result.Error.ToProblem(http);
        })
            .WithStrictJsonRequest<CreateExpenseRequest>()
            .WithCsrfHeader()
            .WithDescription(
                "Create a finance.expenses record (GAP-P4-05/06/07, GAP-P5-06). Requires marketing.spend for category='marketing' and finance.write for other categories. " +
                "When campaignId != null, requires category='marketing', existing campaign, and channel matching campaign.channel (auto-filled when omitted).")
            .Produces<ExpenseView>(StatusCodes.Status201Created)
            .ProducesProblem(400)
            .ProducesProblem(401)
            .ProducesProblem(403)
            .ProducesProblem(415)
            .ProducesProblem(422)
            .AddOpenApiOperationTransformer((operation, _, _) =>
            {
                if (operation.Responses?.TryGetValue("201", out var raw) == true && raw is OpenApiResponse created)
                {
                    created.Headers ??= new Dictionary<string, IOpenApiHeader>();
                    created.Headers["Location"] = new OpenApiHeader
                    {
                        Required = true,
                        Schema = new OpenApiSchema { Type = JsonSchemaType.String }
                    };
                }
                return Task.CompletedTask;
            });

        writeGroup.MapPatch("/{id:guid}", async (
            Guid id,
            ICommandHandler<PatchExpenseCommand, ExpenseView> handler,
            HttpContext http,
            CancellationToken ct) =>
        {
            var (changes, error) = await ReadPatchChangesAsync(http, ct);
            if (error is not null) return error;

            var result = await handler.Handle(new PatchExpenseCommand(
                id,
                changes!,
                CanWriteFinance(http),
                CanSpendMarketing(http)), ct);
            return result.IsSuccess ? Results.Ok(result.Value) : result.Error.ToProblem(http);
        })
            .WithStrictJsonRequest<PatchExpenseRequest>()
            .WithCsrfHeader()
            .WithDescription(
                "Update an expense within <= 30 days of created_at (UTC) using optimistic concurrency rowVersion (xmin). " +
                "Enforces marketing.spend / finance.write separation (GAP-P5-06), returns 409 concurrency_conflict on stale rowVersion, " +
                "422 expense_window_expired after 30 days, and validates campaignId/channel alignment.")
            .Produces<ExpenseView>()
            .ProducesProblem(400)
            .ProducesProblem(401)
            .ProducesProblem(403)
            .ProducesProblem(404)
            .ProducesProblem(409)
            .ProducesProblem(415)
            .ProducesProblem(422);

        writeGroup.MapDelete("/{id:guid}", async (
            Guid id,
            ICommandHandler<DeleteExpenseCommand, bool> handler,
            HttpContext http,
            CancellationToken ct) =>
        {
            var (body, error) = await ReadStrictJsonAsync<DeleteExpenseRequest>(http, ct);
            if (error is not null) return error;
            if (!CatalogVersions.TryDecode(body!.RowVersion, out var expectedVersion))
                return InvalidBody(http);

            var result = await handler.Handle(new DeleteExpenseCommand(
                id,
                expectedVersion,
                CanWriteFinance(http),
                CanSpendMarketing(http)), ct);
            return result.IsSuccess ? Results.NoContent() : result.Error.ToProblem(http);
        })
            .WithStrictJsonRequest<DeleteExpenseRequest>()
            .WithCsrfHeader()
            .WithDescription(
                "Delete an expense within <= 30 days of created_at (UTC) using optimistic concurrency rowVersion (xmin). " +
                "Requires marketing.spend for marketing expenses and finance.write for other expenses. Writes redacted audit log atomically.")
            .Produces(StatusCodes.Status204NoContent)
            .ProducesProblem(400)
            .ProducesProblem(401)
            .ProducesProblem(403)
            .ProducesProblem(404)
            .ProducesProblem(409)
            .ProducesProblem(415)
            .ProducesProblem(422);

        var fixedWriteGroup = endpoints.MapGroup(Root)
            .WithTags("Finance")
            .RequireAuthorization(AdminSecurity.Ready, "finance.write");

        fixedWriteGroup.MapPost("/fixed/copy-from-month", async (
            ICommandHandler<CopyFixedExpensesCommand, CopyFixedExpensesResult> handler,
            HttpContext http,
            CancellationToken ct) =>
        {
            var (body, error) = await ReadStrictJsonAsync<CopyFixedExpensesRequest>(http, ct);
            if (error is not null) return (object)error;

            var result = await handler.Handle(new CopyFixedExpensesCommand(
                body!.SourceMonth,
                body.TargetMonth,
                Actor(http)), ct);

            return result.IsSuccess
                ? (object)new IdempotentResponse(StatusCodes.Status200OK, result.Value)
                : result.Error.ToProblem(http);
        })
            .WithStrictJsonRequest<CopyFixedExpensesRequest>()
            .WithCsrfHeader()
            .WithDescription(
                "Deterministically copy category='fixed' expenses from sourceMonth (YYYY-MM) to day 01 of targetMonth (YYYY-MM). " +
                "Requires Idempotency-Key (UUID) and guards against unintended duplicates under repeat or concurrent invocations.")
            .Produces<CopyFixedExpensesResult>()
            .ProducesProblem(400)
            .ProducesProblem(401)
            .ProducesProblem(403)
            .ProducesProblem(409)
            .ProducesProblem(415)
            .ProducesProblem(422)
            .WithIdempotency(new IdempotencyEndpoint(
                "finance.admin.expenses.copy_fixed.v1",
                http => AdminSecurity.Scheme + ":" + Actor(http).ToString("D"),
                SafeCopyFixedExpensesResponse))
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
                return Task.CompletedTask;
            });
    }

    internal static bool SafeCopyFixedExpensesResponse(JsonElement value)
    {
        if (value.ValueKind != JsonValueKind.Object) return false;
        var seen = new HashSet<string>(StringComparer.Ordinal);
        int? copiedCount = null;
        int? createdIdsCount = null;

        foreach (var property in value.EnumerateObject())
        {
            if (!seen.Add(property.Name)) return false;
            var field = property.Value;

            switch (property.Name)
            {
                case "sourceMonth":
                case "targetMonth":
                    if (field.ValueKind != JsonValueKind.String
                        || !ExpenseRules.TryParseMonth(field.GetString(), out _, out var canonical)
                        || !string.Equals(field.GetString(), canonical, StringComparison.Ordinal))
                        return false;
                    break;

                case "targetIncurredOn":
                    if (field.ValueKind != JsonValueKind.String
                        || !DateOnly.TryParseExact(field.GetString(), "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var incurredOn)
                        || incurredOn.Day != 1)
                        return false;
                    break;

                case "copiedCount":
                    if (field.ValueKind != JsonValueKind.Number || !field.TryGetInt32(out var copied) || copied < 0)
                        return false;
                    copiedCount = copied;
                    break;

                case "skippedDuplicateCount":
                    if (field.ValueKind != JsonValueKind.Number || !field.TryGetInt32(out var skipped) || skipped < 0)
                        return false;
                    break;

                case "totalCopiedAmountVnd":
                    if (field.ValueKind != JsonValueKind.Number || !field.TryGetInt64(out var total) || total < 0)
                        return false;
                    break;

                case "createdIds":
                    if (field.ValueKind != JsonValueKind.Array)
                        return false;
                    var count = 0;
                    foreach (var item in field.EnumerateArray())
                    {
                        if (item.ValueKind != JsonValueKind.String || !item.TryGetGuid(out var id) || id == Guid.Empty)
                            return false;
                        count++;
                    }
                    createdIdsCount = count;
                    break;

                default:
                    return false;
            }
        }

        return seen.Count == 7 && copiedCount.HasValue && createdIdsCount.HasValue && copiedCount.Value == createdIdsCount.Value;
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
                return (null, InvalidBody(http));

            var value = JsonSerializer.Deserialize<T>(bytes!, StrictJsonOptions);
            return value is null ? (null, InvalidBody(http)) : (value, null);
        }
        catch (JsonException)
        {
            return (null, InvalidBody(http));
        }
    }

    private static async Task<(PatchExpenseChanges? Changes, IResult? Error)> ReadPatchChangesAsync(
        HttpContext http,
        CancellationToken ct)
    {
        var (bytes, readError) = await ReadBufferAsync(http, ct);
        if (readError is not null) return (null, readError);

        try
        {
            using var doc = JsonDocument.Parse(bytes!, StrictDocOptions);
            var root = doc.RootElement;
            if (root.ValueKind != JsonValueKind.Object)
                return (null, InvalidBody(http));

            uint? expectedVersion = null;
            bool hasCategory = false, hasSubcategory = false, hasAmountVnd = false, hasIncurredOn = false;
            bool hasChannel = false, hasCampaignId = false, hasDescription = false;
            string? category = null, subcategory = null, channel = null, description = null;
            long? amountVnd = null;
            DateOnly? incurredOn = null;
            Guid? campaignId = null;
            var seen = new HashSet<string>(StringComparer.Ordinal);

            foreach (var prop in root.EnumerateObject())
            {
                if (!seen.Add(prop.Name))
                    return (null, InvalidBody(http));

                switch (prop.Name)
                {
                    case "rowVersion":
                        if (prop.Value.ValueKind != JsonValueKind.String
                            || !CatalogVersions.TryDecode(prop.Value.GetString(), out var version))
                            return (null, InvalidBody(http));
                        expectedVersion = version;
                        break;

                    case "category":
                        hasCategory = true;
                        if (prop.Value.ValueKind == JsonValueKind.Null)
                            category = null;
                        else if (prop.Value.ValueKind == JsonValueKind.String)
                            category = prop.Value.GetString();
                        else
                            return (null, InvalidBody(http));
                        break;

                    case "subcategory":
                        hasSubcategory = true;
                        if (prop.Value.ValueKind == JsonValueKind.Null)
                            subcategory = null;
                        else if (prop.Value.ValueKind == JsonValueKind.String)
                            subcategory = prop.Value.GetString();
                        else
                            return (null, InvalidBody(http));
                        break;

                    case "amountVnd":
                        hasAmountVnd = true;
                        if (prop.Value.ValueKind == JsonValueKind.Null)
                            amountVnd = null;
                        else if (prop.Value.ValueKind == JsonValueKind.Number && prop.Value.TryGetInt64(out var parsedAmount))
                            amountVnd = parsedAmount;
                        else
                            return (null, InvalidBody(http));
                        break;

                    case "incurredOn":
                        hasIncurredOn = true;
                        if (prop.Value.ValueKind == JsonValueKind.Null)
                            incurredOn = null;
                        else if (prop.Value.ValueKind == JsonValueKind.String
                            && DateOnly.TryParseExact(prop.Value.GetString(), "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var parsedDate))
                            incurredOn = parsedDate;
                        else
                            return (null, InvalidBody(http));
                        break;

                    case "channel":
                        hasChannel = true;
                        if (prop.Value.ValueKind == JsonValueKind.Null)
                            channel = null;
                        else if (prop.Value.ValueKind == JsonValueKind.String)
                            channel = prop.Value.GetString();
                        else
                            return (null, InvalidBody(http));
                        break;

                    case "campaignId":
                        hasCampaignId = true;
                        if (prop.Value.ValueKind == JsonValueKind.Null)
                            campaignId = null;
                        else if (prop.Value.ValueKind == JsonValueKind.String && prop.Value.TryGetGuid(out var parsedCampaign))
                            campaignId = parsedCampaign;
                        else
                            return (null, InvalidBody(http));
                        break;

                    case "description":
                        hasDescription = true;
                        if (prop.Value.ValueKind == JsonValueKind.Null)
                            description = null;
                        else if (prop.Value.ValueKind == JsonValueKind.String)
                            description = prop.Value.GetString();
                        else
                            return (null, InvalidBody(http));
                        break;

                    default:
                        return (null, InvalidBody(http));
                }
            }

            if (expectedVersion is null)
                return (null, InvalidBody(http));

            var changes = new PatchExpenseChanges(
                expectedVersion.Value,
                hasCategory,
                category,
                hasSubcategory,
                subcategory,
                hasAmountVnd,
                amountVnd,
                hasIncurredOn,
                incurredOn,
                hasChannel,
                channel,
                hasCampaignId,
                campaignId,
                hasDescription,
                description);

            return !changes.HasAnyField ? (null, InvalidBody(http)) : (changes, null);
        }
        catch (JsonException)
        {
            return (null, InvalidBody(http));
        }
    }

    private static async Task<(byte[]? Bytes, IResult? Error)> ReadBufferAsync(HttpContext http, CancellationToken ct)
    {
        if (UnsupportedContentType(http.Request))
            return (null, AdminSecurity.Problem(http, StatusCodes.Status415UnsupportedMediaType, "unsupported_media_type"));

        if (!http.Request.HasJsonContentType())
            return (null, AdminSecurity.Problem(http, StatusCodes.Status415UnsupportedMediaType, "unsupported_media_type"));

        if (http.Request.Body.CanSeek)
            http.Request.Body.Position = 0;

        using var ms = new MemoryStream();
        var buffer = new byte[8192];
        int read;
        while ((read = await http.Request.Body.ReadAsync(buffer, ct)) > 0)
        {
            if (ms.Length + read > MaxBodyBytes)
                return (null, InvalidBody(http));
            ms.Write(buffer, 0, read);
        }

        if (http.Request.Body.CanSeek)
            http.Request.Body.Position = 0;

        return ms.Length == 0 ? (null, InvalidBody(http)) : (ms.ToArray(), null);
    }

    private static bool UnsupportedContentType(HttpRequest request) =>
        !string.IsNullOrEmpty(request.ContentType) &&
        (!MediaTypeHeaderValue.TryParse(request.ContentType, out var mediaType)
            || !mediaType.MediaType.Equals("application/json", StringComparison.OrdinalIgnoreCase));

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

    private static RouteHandlerBuilder WithStrictJsonRequest<T>(this RouteHandlerBuilder builder) =>
        builder.AddOpenApiOperationTransformer(async (operation, context, ct) =>
        {
            var document = context.Document!;
            var schemaName = typeof(T).Name;
            document.AddComponent(schemaName, await context.GetOrCreateSchemaAsync(typeof(T), cancellationToken: ct));
            operation.RequestBody = new OpenApiRequestBody
            {
                Required = true,
                Content = new Dictionary<string, OpenApiMediaType>
                {
                    ["application/json"] = new() { Schema = new OpenApiSchemaReference(schemaName, document) }
                }
            };
        });

    private static Guid Actor(HttpContext http) =>
        Guid.Parse(http.User.FindFirstValue(ClaimTypes.NameIdentifier)!);

    private static bool CanWriteFinance(HttpContext http) =>
        http.User.HasClaim("permission", "finance.write");

    private static bool CanSpendMarketing(HttpContext http) =>
        http.User.HasClaim("permission", "marketing.spend");

    private static IResult InvalidBody(HttpContext http) =>
        new Error("validation_failed", "Nội dung yêu cầu chi phí không hợp lệ.", ErrorType.Validation).ToProblem(http);

    private sealed class StrictIsoDateOnlyConverter : JsonConverter<DateOnly>
    {
        public override DateOnly Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options)
        {
            if (reader.TokenType == JsonTokenType.String
                && DateOnly.TryParseExact(reader.GetString(), "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var value))
                return value;

            throw new JsonException("ISO date YYYY-MM-DD is required.");
        }

        public override void Write(Utf8JsonWriter writer, DateOnly value, JsonSerializerOptions options) =>
            writer.WriteStringValue(value.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture));
    }
}
