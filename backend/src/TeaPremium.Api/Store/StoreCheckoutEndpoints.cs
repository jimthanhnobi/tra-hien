using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.OpenApi;
using TeaPremium.Api.Idempotency;
using TeaPremium.Api.Middleware;
using TeaPremium.Application.Cart;
using TeaPremium.Application.Orders;
using TeaPremium.Application.Results;
using TeaPremium.Application.UseCases;
using TeaPremium.Domain.Marketing;
using TeaPremium.Domain.Orders;

namespace TeaPremium.Api.Store;

public sealed record StoreCheckoutQuoteRequest(
    string ProvinceCode,
    string? DiscountCode = null,
    string? ReferralCode = null);

public sealed record StoreCheckoutContactRequest(
    string Name,
    string Phone,
    string? Email = null);

public sealed record StoreCheckoutShippingRequest(
    string ReceiverName,
    string ReceiverPhone,
    string ProvinceCode,
    string WardCode,
    string AddressLine);

public sealed record PlaceStoreOrderRequest(
    StoreCheckoutContactRequest Contact,
    StoreCheckoutShippingRequest Shipping,
    string PaymentMethod,
    bool AcceptTerms,
    bool MarketingConsent,
    [property: JsonNumberHandling(JsonNumberHandling.Strict)] long ExpectedTotalVnd,
    bool SaveAddress = false,
    string? CustomerNote = null,
    string? DiscountCode = null,
    string? ReferralCode = null,
    string? Website = null);

public static class StoreCheckoutEndpoints
{
    private const string CheckoutRoot = "/api/v1/store/checkout";
    private const int MaxBodyBytes = 64 * 1024;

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

    public static void MapStoreCheckout(this IEndpointRouteBuilder endpoints)
    {
        // 1. POST /api/v1/store/checkout/quote (05-api.md:74, BR-CRT-05, G09, G10)
        endpoints.MapPost($"{CheckoutRoot}/quote", async (
            HttpContext http,
            IQueryHandler<QuoteWebCheckout, StoreCheckoutQuoteView> handler,
            CancellationToken ct) =>
        {
            var (body, parseError) = await ReadStrictJsonAsync<StoreCheckoutQuoteRequest>(http, ct);
            if (parseError is not null)
            {
                return parseError;
            }

            if (body is null || body.ProvinceCode is null)
            {
                return InvalidBody(http);
            }

            var result = await handler.Handle(new QuoteWebCheckout(
                ResolveCartActor(http),
                body.ProvinceCode,
                body.DiscountCode,
                body.ReferralCode), ct);

            return result.IsSuccess ? Results.Ok(result.Value) : result.Error.ToProblem(http);
        })
        .WithTags("Store checkout")
        .AllowAnonymous()
        .RequireRateLimiting(StoreSecurity.CheckoutQuoteRateLimitPolicy)
        .AddEndpointFilter(EnsureNoStoreFilter)
        .RequireJsonContentType()
        .WithJsonRequest<StoreCheckoutQuoteRequest>()
        .Produces<StoreCheckoutQuoteView>(StatusCodes.Status200OK)
        .ProducesProblem(StatusCodes.Status400BadRequest)
        .ProducesProblem(StatusCodes.Status415UnsupportedMediaType)
        .ProducesProblem(StatusCodes.Status422UnprocessableEntity)
        .ProducesProblem(StatusCodes.Status429TooManyRequests);

        // 2. POST /api/v1/store/checkout/orders [idem] (05-api.md:75, BR-CRT-06..09, AC-P3-01, G06, G09, G10)
        endpoints.MapPost($"{CheckoutRoot}/orders", async (
            HttpContext http,
            ICommandHandler<PlaceWebOrderHttp, StoreOrderCreatedView> handler,
            CancellationToken ct) =>
        {
            var (body, parseError) = await ReadStrictJsonAsync<PlaceStoreOrderRequest>(http, ct);
            if (parseError is not null)
            {
                return (object)parseError;
            }

            if (body is null
                || body.Contact is null
                || body.Shipping is null
                || body.PaymentMethod is null
                || body.Contact.Name is null
                || body.Contact.Phone is null
                || body.Shipping.ReceiverName is null
                || body.Shipping.ReceiverPhone is null
                || body.Shipping.ProvinceCode is null
                || body.Shipping.WardCode is null
                || body.Shipping.AddressLine is null)
            {
                return (object)InvalidBody(http);
            }

            http.Request.Cookies.TryGetValue(CheckoutUtmData.CookieName, out var rawUtmCookie);
            http.Request.Cookies.TryGetValue(AttributionCookieData.AttrCookieName, out var rawAttrCookie);
            http.Request.Cookies.TryGetValue(AttributionCookieData.ConsentCookieName, out var rawConsentCookie);

            var result = await handler.Handle(new PlaceWebOrderHttp(
                ResolveCartActor(http),
                new StoreCheckoutContactInput(body.Contact.Name, body.Contact.Phone, body.Contact.Email),
                new StoreCheckoutShippingInput(
                    body.Shipping.ReceiverName,
                    body.Shipping.ReceiverPhone,
                    body.Shipping.ProvinceCode,
                    body.Shipping.WardCode,
                    body.Shipping.AddressLine),
                body.PaymentMethod,
                body.AcceptTerms,
                body.MarketingConsent,
                body.ExpectedTotalVnd,
                body.SaveAddress,
                body.CustomerNote,
                body.DiscountCode,
                body.ReferralCode,
                body.Website,
                rawUtmCookie,
                rawAttrCookie,
                rawConsentCookie), ct);

            // Preserve tp_cart cookie on 201 so guest idempotent retries resolve the exact same ActorScope.
            return result.IsSuccess
                ? (object)new IdempotentResponse(StatusCodes.Status201Created, result.Value)
                : result.Error.ToProblem(http);
        })
        .WithTags("Store checkout")
        .AllowAnonymous()
        .RequireRateLimiting(StoreSecurity.CheckoutRateLimitPolicy)
        .AddEndpointFilter(EnsureNoStoreFilter)
        .RequireJsonContentType()
        .WithJsonRequest<PlaceStoreOrderRequest>()
        .Produces<StoreOrderCreatedView>(StatusCodes.Status201Created)
        .ProducesProblem(StatusCodes.Status400BadRequest)
        .ProducesProblem(StatusCodes.Status403Forbidden)
        .ProducesProblem(StatusCodes.Status409Conflict)
        .ProducesProblem(StatusCodes.Status415UnsupportedMediaType)
        .ProducesProblem(StatusCodes.Status422UnprocessableEntity)
        .ProducesProblem(StatusCodes.Status429TooManyRequests)
        .WithIdempotency(new IdempotencyEndpoint(
            "orders.store.checkout.v1",
            ResolveIdempotencyActorScope,
            SafePlaceWebOrderResponse))
        .AddIdempotencyKeyHeaderParameter();
    }

    private static async ValueTask<object?> EnsureNoStoreFilter(
        EndpointFilterInvocationContext context,
        EndpointFilterDelegate next)
    {
        context.HttpContext.Response.Headers.CacheControl = "no-store";
        return await next(context);
    }

    private static StoreCartActor ResolveCartActor(HttpContext http)
    {
        var accountId = StoreSecurity.CustomerActorId(http.User);
        http.Request.Cookies.TryGetValue(CartToken.CookieName, out var rawToken);
        return new StoreCartActor(accountId, rawToken);
    }

    private static string? ResolveIdempotencyActorScope(HttpContext http)
    {
        var accountId = StoreSecurity.CustomerActorId(http.User);
        if (accountId is { } id)
        {
            return StoreSecurity.CustomerScheme + ":" + id.ToString("D");
        }

        if (http.Request.Cookies.TryGetValue(CartToken.CookieName, out var rawToken)
            && CartToken.IsValidFormat(rawToken))
        {
            return "StoreCart:" + CartToken.Hash(rawToken);
        }

        return null;
    }

    private static bool SafePlaceWebOrderResponse(JsonElement root)
    {
        if (root.ValueKind != JsonValueKind.Object)
        {
            return false;
        }

        var count = 0;
        foreach (var prop in root.EnumerateObject())
        {
            count++;
            if (prop.Name is not ("orderCode" or "status" or "totalVnd" or "paymentMethod" or "paymentInstructions"))
            {
                return false;
            }
        }

        if (count != 5)
        {
            return false;
        }

        if (!root.TryGetProperty("orderCode", out var codeEl)
            || codeEl.ValueKind != JsonValueKind.String
            || !OrderCode.IsValid(codeEl.GetString()))
        {
            return false;
        }

        var orderCode = codeEl.GetString()!;

        if (!root.TryGetProperty("status", out var statusEl)
            || statusEl.ValueKind != JsonValueKind.String
            || !OrderStatus.IsValid(statusEl.GetString()))
        {
            return false;
        }

        if (!root.TryGetProperty("totalVnd", out var totalEl)
            || totalEl.ValueKind != JsonValueKind.Number
            || !totalEl.TryGetInt64(out var totalVnd)
            || totalVnd < 0)
        {
            return false;
        }

        if (!root.TryGetProperty("paymentMethod", out var methodEl)
            || methodEl.ValueKind != JsonValueKind.String
            || !OrderPaymentMethod.IsValid(methodEl.GetString()))
        {
            return false;
        }

        if (!root.TryGetProperty("paymentInstructions", out var instEl))
        {
            return false;
        }

        if (instEl.ValueKind == JsonValueKind.Null)
        {
            return true;
        }

        if (instEl.ValueKind != JsonValueKind.Object)
        {
            return false;
        }

        var instCount = 0;
        foreach (var prop in instEl.EnumerateObject())
        {
            instCount++;
            if (prop.Name is not ("bankName" or "accountNumber" or "accountName" or "amountVnd" or "transferContent" or "vietQrPayload" or "dueAt"))
            {
                return false;
            }
        }

        if (instCount != 7)
        {
            return false;
        }

        return IsSafeBoundedString(instEl, "bankName", 200)
            && IsSafeBoundedString(instEl, "accountName", 200)
            && instEl.TryGetProperty("accountNumber", out var acctEl)
            && acctEl.ValueKind == JsonValueKind.String
            && VietQrPayloadBuilder.IsValidAccountNumber(acctEl.GetString())
            && instEl.TryGetProperty("amountVnd", out var amountEl)
            && amountEl.ValueKind == JsonValueKind.Number
            && amountEl.TryGetInt64(out var amountVnd)
            && amountVnd > 0
            && instEl.TryGetProperty("transferContent", out var contentEl)
            && contentEl.ValueKind == JsonValueKind.String
            && string.Equals(contentEl.GetString(), orderCode, StringComparison.Ordinal)
            && instEl.TryGetProperty("vietQrPayload", out var qrEl)
            && qrEl.ValueKind == JsonValueKind.String
            && qrEl.GetString() is { Length: <= 512 } qrPayload
            && VietQrPayloadBuilder.VerifyCrc(qrPayload)
            && instEl.TryGetProperty("dueAt", out var dueEl)
            && dueEl.ValueKind == JsonValueKind.String
            && DateTimeOffset.TryParse(dueEl.GetString(), out _);
    }

    private static bool IsSafeBoundedString(JsonElement parent, string name, int maxLength)
    {
        if (!parent.TryGetProperty(name, out var el) || el.ValueKind != JsonValueKind.String)
        {
            return false;
        }

        var value = el.GetString();
        return !string.IsNullOrWhiteSpace(value) && value.Length <= maxLength && !value.Any(char.IsControl);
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

    private static RouteHandlerBuilder AddIdempotencyKeyHeaderParameter(this RouteHandlerBuilder route) =>
        route.AddOpenApiOperationTransformer((operation, _, _) =>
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

    private static async Task<(T? Body, IResult? Error)> ReadStrictJsonAsync<T>(HttpContext http, CancellationToken ct)
    {
        if (http.Request.ContentLength > MaxBodyBytes)
        {
            return (default, InvalidBody(http));
        }

        using var data = new MemoryStream();
        var buffer = new byte[8192];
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
