using Microsoft.AspNetCore.OpenApi;
using Microsoft.OpenApi;
using TeaPremium.Application.Reports;

namespace TeaPremium.Api.Reports;

public static class DashboardOpenApi
{
    public static Task TransformAsync(OpenApiDocument document, OpenApiDocumentTransformerContext context, CancellationToken ct)
    {
        var schemas = document.Components!.Schemas!;

        StripStringNumericType(
            schemas,
            nameof(DashboardOrdersSummary),
            "pendingConfirmationOrders", "confirmedOrders", "awaitingBankTransferOrders", "needsRefundOrders");

        StripStringNumericType(
            schemas,
            nameof(DashboardPaymentsSummary),
            "unsettledCodCount", "unsettledCodAmountVnd", "awaitingBankTransferAmountVnd");

        StripStringNumericType(
            schemas,
            nameof(DashboardInventorySummary),
            "lowStockCount", "inventoryMismatchCount");

        StripStringNumericType(
            schemas,
            nameof(DashboardCustomerCareSummary),
            "followUpsDueTodayCount");

        StripStringNumericType(
            schemas,
            nameof(DashboardMonthlyRevenueSummary),
            "deliveredOrdersCount", "grossMerchandiseVnd", "shippingFeeVnd", "refundsVnd", "netRevenueVnd");

        StripStringNumericType(
            schemas,
            nameof(DashboardOperationsSummary),
            "deadOutboxCount");

        // Ensure all response keys are explicitly listed as required (so nullable keys emit `T | null`, not optional-only).
        RequireAllProperties(schemas, nameof(DashboardView));
        RequireAllProperties(schemas, nameof(DashboardOrdersSummary));
        RequireAllProperties(schemas, nameof(DashboardPaymentsSummary));
        RequireAllProperties(schemas, nameof(DashboardInventorySummary));
        RequireAllProperties(schemas, nameof(DashboardCustomerCareSummary));
        RequireAllProperties(schemas, nameof(DashboardMonthlyRevenueSummary));
        RequireAllProperties(schemas, nameof(DashboardOperationsSummary));

        // Normalize nullable integer fields on DashboardPaymentsSummary explicitly to ["integer", "null"].
        EnsureNullableInteger(schemas, nameof(DashboardPaymentsSummary), "unsettledCodAmountVnd", "awaitingBankTransferAmountVnd");

        // Ensure nullable section properties on DashboardView explicitly allow null alongside their schema reference.
        EnsureNullableRef(schemas, nameof(DashboardView), "orders", nameof(DashboardOrdersSummary));
        EnsureNullableRef(schemas, nameof(DashboardView), "payments", nameof(DashboardPaymentsSummary));
        EnsureNullableRef(schemas, nameof(DashboardView), "inventory", nameof(DashboardInventorySummary));
        EnsureNullableRef(schemas, nameof(DashboardView), "customerCare", nameof(DashboardCustomerCareSummary));
        EnsureNullableRef(schemas, nameof(DashboardView), "monthlyRevenue", nameof(DashboardMonthlyRevenueSummary));
        EnsureNullableRef(schemas, nameof(DashboardView), "operations", nameof(DashboardOperationsSummary));

        return Task.CompletedTask;
    }

    private static void StripStringNumericType(
        IDictionary<string, IOpenApiSchema> schemas,
        string schemaName,
        params string[] fields)
    {
        if (!schemas.TryGetValue(schemaName, out var raw) || raw is not OpenApiSchema schema || schema.Properties is null)
            return;

        foreach (var field in fields)
        {
            if (!schema.Properties.TryGetValue(field, out var prop))
                continue;
            var copy = (OpenApiSchema)prop.CreateShallowCopy();
            copy.Type &= ~JsonSchemaType.String;
            copy.Pattern = null;
            schema.Properties[field] = copy;
        }
    }

    private static void RequireAllProperties(IDictionary<string, IOpenApiSchema> schemas, string schemaName)
    {
        if (!schemas.TryGetValue(schemaName, out var raw) || raw is not OpenApiSchema schema || schema.Properties is null)
            return;

        schema.Required = schema.Properties.Keys.ToHashSet(StringComparer.Ordinal);
    }

    private static void EnsureNullableInteger(
        IDictionary<string, IOpenApiSchema> schemas,
        string schemaName,
        params string[] fields)
    {
        if (!schemas.TryGetValue(schemaName, out var raw) || raw is not OpenApiSchema schema || schema.Properties is null)
            return;

        foreach (var field in fields)
        {
            if (!schema.Properties.TryGetValue(field, out var prop))
                continue;
            var copy = (OpenApiSchema)prop.CreateShallowCopy();
            copy.Type = JsonSchemaType.Integer | JsonSchemaType.Null;
            copy.Pattern = null;
            schema.Properties[field] = copy;
        }
    }

    private static void EnsureNullableRef(
        IDictionary<string, IOpenApiSchema> schemas,
        string schemaName,
        string field,
        string refSchemaName)
    {
        if (!schemas.TryGetValue(schemaName, out var raw) || raw is not OpenApiSchema schema || schema.Properties is null)
            return;

        schema.Properties[field] = new OpenApiSchema
        {
            OneOf =
            [
                new OpenApiSchema { Type = JsonSchemaType.Null },
                new OpenApiSchemaReference(refSchemaName)
            ]
        };
    }
}
