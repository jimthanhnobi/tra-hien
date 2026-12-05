using System.Text.Json.Nodes;
using Microsoft.AspNetCore.OpenApi;
using Microsoft.OpenApi;
using TeaPremium.Application.Orders;
using TeaPremium.Domain.Orders;

namespace TeaPremium.Api.Store;

internal static class StoreOrderLookupOpenApi
{
    private static readonly string[] OrderPaymentMethods = [OrderPaymentMethod.Cod, OrderPaymentMethod.BankTransfer];
    private static readonly string[] OrderStatuses =
    [
        OrderStatus.Pending, OrderStatus.Confirmed, OrderStatus.Shipping,
        OrderStatus.Delivered, OrderStatus.DeliveryFailed, OrderStatus.Cancelled
    ];
    private static readonly string[] OrderPaymentStatuses =
    [
        OrderPaymentStatus.Unpaid, OrderPaymentStatus.PartiallyPaid, OrderPaymentStatus.Paid,
        OrderPaymentStatus.PartiallyRefunded, OrderPaymentStatus.Refunded
    ];

    public static Task TransformAsync(OpenApiDocument document, OpenApiDocumentTransformerContext context, CancellationToken ct)
    {
        var schemas = document.Components!.Schemas!;

        foreach (var requestName in new[]
        {
            nameof(StoreOrderLookupRequest),
            nameof(StoreOrderLookupCancelRequest)
        })
        {
            if (schemas.TryGetValue(requestName, out var raw) && raw is OpenApiSchema schema)
            {
                schema.AdditionalPropertiesAllowed = false;
            }
        }

        ConfigureRequired(schemas, nameof(StoreOrderLookupRequest), ["code", "phone"], ["code", "phone"]);
        ConfigureRequired(schemas, nameof(StoreOrderLookupCancelRequest), ["code", "phone"], ["code", "phone"]);

        // Response schemas
        SetEnum(schemas, nameof(StoreOrderLookupView), "status", OrderStatuses, nullable: false);
        SetEnum(schemas, nameof(StoreOrderLookupView), "paymentMethod", OrderPaymentMethods, nullable: false);
        SetEnum(schemas, nameof(StoreOrderLookupView), "paymentStatus", OrderPaymentStatuses, nullable: false);
        StripStringNumericType(
            schemas,
            nameof(StoreOrderLookupView),
            "subtotalVnd",
            "discountVnd",
            "shippingFeeVnd",
            "totalVnd",
            "paidVnd",
            "remainingVnd");

        StripStringNumericType(
            schemas,
            nameof(StoreOrderLookupLineView),
            "quantity",
            "unitPriceVnd",
            "lineTotalVnd");

        SetEnum(schemas, nameof(StoreOrderLookupShipmentView), "purpose", ShipmentPurpose.All, nullable: false);
        SetEnum(schemas, nameof(StoreOrderLookupShipmentView), "status", ShipmentStatus.All, nullable: false);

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
}
