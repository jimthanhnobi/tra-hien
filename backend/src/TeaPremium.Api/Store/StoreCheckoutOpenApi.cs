using System.Text.Json.Nodes;
using Microsoft.AspNetCore.OpenApi;
using Microsoft.OpenApi;
using TeaPremium.Application.Orders;
using TeaPremium.Domain.Orders;

namespace TeaPremium.Api.Store;

internal static class StoreCheckoutOpenApi
{
    private static readonly string[] OrderPaymentMethods = [OrderPaymentMethod.Cod, OrderPaymentMethod.BankTransfer];
    private static readonly string[] OrderStatuses =
    [
        OrderStatus.Pending, OrderStatus.Confirmed, OrderStatus.Shipping,
        OrderStatus.Delivered, OrderStatus.DeliveryFailed, OrderStatus.Cancelled
    ];
    private static readonly string[] WebPriceSources = [OrderPriceSource.List, OrderPriceSource.Sale];

    public static Task TransformAsync(OpenApiDocument document, OpenApiDocumentTransformerContext context, CancellationToken ct)
    {
        var schemas = document.Components!.Schemas!;

        foreach (var requestName in new[]
        {
            nameof(StoreCheckoutQuoteRequest),
            nameof(StoreCheckoutContactRequest),
            nameof(StoreCheckoutShippingRequest),
            nameof(PlaceStoreOrderRequest)
        })
        {
            if (schemas.TryGetValue(requestName, out var raw) && raw is OpenApiSchema schema)
            {
                schema.AdditionalPropertiesAllowed = false;
            }
        }

        ConfigureRequired(schemas, nameof(StoreCheckoutQuoteRequest), ["provinceCode"], ["provinceCode"]);
        ConfigureRequired(schemas, nameof(StoreCheckoutContactRequest), ["name", "phone"], ["name", "phone"]);
        ConfigureRequired(
            schemas,
            nameof(StoreCheckoutShippingRequest),
            ["receiverName", "receiverPhone", "provinceCode", "wardCode", "addressLine"],
            ["receiverName", "receiverPhone", "provinceCode", "wardCode", "addressLine"]);

        ConfigureRequired(
            schemas,
            nameof(PlaceStoreOrderRequest),
            ["contact", "shipping", "paymentMethod", "acceptTerms", "marketingConsent", "expectedTotalVnd"],
            ["contact", "shipping", "paymentMethod", "acceptTerms", "marketingConsent", "expectedTotalVnd", "saveAddress"]);
        ClearDefault(schemas, nameof(PlaceStoreOrderRequest), "saveAddress");
        SetEnum(schemas, nameof(PlaceStoreOrderRequest), "paymentMethod", OrderPaymentMethods, nullable: false);
        SetStrictMinimum(schemas, nameof(PlaceStoreOrderRequest), "expectedTotalVnd", "0");
        DisallowInlineObjectAdditionalProperties(schemas, nameof(PlaceStoreOrderRequest), "contact", "shipping");

        // Response schemas
        SetEnum(schemas, nameof(StoreCheckoutQuoteLineView), "priceSource", WebPriceSources, nullable: false);
        SetEnum(schemas, nameof(StoreCheckoutQuoteLineView), "unavailableReason", ["variant_not_sellable", "out_of_stock"], nullable: true);
        StripStringNumericType(schemas, nameof(StoreCheckoutQuoteLineView), "quantity", "listPriceVnd", "unitPriceVnd", "lineTotalVnd");

        StripStringNumericType(schemas, nameof(StoreCheckoutQuoteView), "merchandiseVnd", "discountVnd", "shippingFeeVnd", "totalVnd");

        SetEnum(schemas, nameof(StoreOrderCreatedView), "status", OrderStatuses, nullable: false);
        SetEnum(schemas, nameof(StoreOrderCreatedView), "paymentMethod", OrderPaymentMethods, nullable: false);
        StripStringNumericType(schemas, nameof(StoreOrderCreatedView), "totalVnd");

        StripStringNumericType(schemas, nameof(StorePaymentInstructionsView), "amountVnd");

        // Remove phantom 200 on POST /api/v1/store/checkout/orders so 201 is the sole 2xx response.
        if (document.Paths.TryGetValue("/api/v1/store/checkout/orders", out var orderPath)
            && orderPath.Operations is not null
            && orderPath.Operations.TryGetValue(HttpMethod.Post, out var placeOp)
            && placeOp.Responses is not null)
        {
            placeOp.Responses.Remove("200");
        }

        return Task.CompletedTask;
    }

    private static void ConfigureRequired(
        IDictionary<string, IOpenApiSchema> schemas,
        string schemaName,
        string[] required,
        string[] nonNullable)
    {
        if (!schemas.TryGetValue(schemaName, out var raw) || raw is not OpenApiSchema schema || schema.Properties is null)
        {
            return;
        }

        schema.Required = required.ToHashSet(StringComparer.Ordinal);
        foreach (var field in nonNullable)
        {
            if (schema.Properties.TryGetValue(field, out var prop))
            {
                var copy = (OpenApiSchema)prop.CreateShallowCopy();
                copy.Type &= ~JsonSchemaType.Null;
                schema.Properties[field] = copy;
            }
        }
    }

    private static void SetStrictMinimum(
        IDictionary<string, IOpenApiSchema> schemas,
        string schemaName,
        string field,
        string minimum)
    {
        if (!schemas.TryGetValue(schemaName, out var raw) || raw is not OpenApiSchema schema
            || schema.Properties is null || !schema.Properties.TryGetValue(field, out var prop))
        {
            return;
        }

        var copy = (OpenApiSchema)prop.CreateShallowCopy();
        copy.Type &= ~JsonSchemaType.String;
        copy.Pattern = null;
        copy.Minimum = minimum;
        schema.Properties[field] = copy;
    }

    private static void StripStringNumericType(
        IDictionary<string, IOpenApiSchema> schemas,
        string schemaName,
        params string[] fields)
    {
        if (!schemas.TryGetValue(schemaName, out var raw) || raw is not OpenApiSchema schema || schema.Properties is null)
        {
            return;
        }

        foreach (var field in fields)
        {
            if (!schema.Properties.TryGetValue(field, out var prop))
            {
                continue;
            }

            var copy = (OpenApiSchema)prop.CreateShallowCopy();
            copy.Type &= ~JsonSchemaType.String;
            copy.Pattern = null;
            schema.Properties[field] = copy;
        }
    }

    private static void SetEnum(
        IDictionary<string, IOpenApiSchema> schemas,
        string schemaName,
        string field,
        string[] values,
        bool nullable)
    {
        if (!schemas.TryGetValue(schemaName, out var raw) || raw is not OpenApiSchema schema
            || schema.Properties is null || !schema.Properties.TryGetValue(field, out var prop))
        {
            return;
        }

        var copy = (OpenApiSchema)prop.CreateShallowCopy();
        copy.Type = nullable ? JsonSchemaType.String | JsonSchemaType.Null : JsonSchemaType.String;
        copy.Enum = values.Select(v => (JsonNode)JsonValue.Create(v)!).ToList();
        schema.Properties[field] = copy;
    }

    private static void ClearDefault(
        IDictionary<string, IOpenApiSchema> schemas,
        string schemaName,
        params string[] fields)
    {
        if (!schemas.TryGetValue(schemaName, out var raw) || raw is not OpenApiSchema schema || schema.Properties is null)
        {
            return;
        }

        foreach (var field in fields)
        {
            if (!schema.Properties.TryGetValue(field, out var prop))
            {
                continue;
            }

            var copy = (OpenApiSchema)prop.CreateShallowCopy();
            copy.Default = null;
            schema.Properties[field] = copy;
        }
    }

    private static void DisallowInlineObjectAdditionalProperties(
        IDictionary<string, IOpenApiSchema> schemas,
        string schemaName,
        params string[] fields)
    {
        if (!schemas.TryGetValue(schemaName, out var raw) || raw is not OpenApiSchema schema || schema.Properties is null)
        {
            return;
        }

        foreach (var field in fields)
        {
            if (schema.Properties.TryGetValue(field, out var prop) && prop is OpenApiSchema objSchema)
            {
                objSchema.AdditionalPropertiesAllowed = false;
            }
        }
    }
}
