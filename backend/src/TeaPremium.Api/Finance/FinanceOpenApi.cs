using System.Text.Json.Nodes;
using Microsoft.AspNetCore.OpenApi;
using Microsoft.OpenApi;
using TeaPremium.Application.Finance;
using TeaPremium.Domain.Finance;

namespace TeaPremium.Api.Finance;

public static class FinanceOpenApi
{
    public static Task TransformAsync(
        OpenApiDocument document,
        OpenApiDocumentTransformerContext context,
        CancellationToken ct)
    {
        var schemas = document.Components!.Schemas!;

        StripStringNumericType(schemas, nameof(ExpenseView), "amountVnd");
        StripStringNumericType(schemas, nameof(ExpensePage), "totalAmountVnd", "page", "pageSize", "totalItems");
        StripStringNumericType(schemas, nameof(CopyFixedExpensesResult), "copiedCount", "skippedDuplicateCount", "totalCopiedAmountVnd");
        StripStringNumericType(schemas, nameof(CreateExpenseRequest), "amountVnd");
        StripStringNumericType(schemas, nameof(PatchExpenseRequest), "amountVnd");
        StripStringNumericType(
            schemas,
            nameof(PnlReportView),
            "deliveredOrdersCount",
            "grossMerchandiseVnd",
            "shippingFeeRevenueVnd",
            "refundsVnd",
            "netRevenueVnd",
            "soldCogsVnd",
            "returnRestockCogsVnd",
            "cogsVnd",
            "grossProfitVnd",
            "operatingCostVnd",
            "contributionMargin1Vnd",
            "marketingExpenseVnd",
            "contributionMargin2Vnd",
            "fixedAndOtherExpenseVnd",
            "netProfitVnd");
        StripStringNumericType(
            schemas,
            nameof(PnlOperatingCostBreakdownView),
            "shipmentShippingCostVnd",
            "shipmentReturnCostVnd",
            "codSettlementFeesVnd",
            "replacementOutCostVnd",
            "replacementReturnedCostVnd",
            "damageMovementCostVnd",
            "adjustmentStocktakeNetCostVnd",
            "lostShipmentNetCostVnd",
            "costCorrectionNetVnd",
            "operatingExpensesVnd");
        StripStringNumericType(
            schemas,
            nameof(FinanceCompletenessView),
            "missingOrderLineCostCount",
            "missingMovementCostCount",
            "missingShippingCostCount",
            "unsettledCodOrdersCount",
            "staleShippingOrdersCount",
            "unreturnedFailedShipmentsCount");
        StripStringNumericType(
            schemas,
            nameof(ChannelReportView),
            "unmappedMarketingVnd");
        StripStringNumericType(
            schemas,
            nameof(ChannelReportRowView),
            "deliveredOrdersCount",
            "grossMerchandiseVnd",
            "shippingFeeRevenueVnd",
            "refundsVnd",
            "netRevenueVnd",
            "soldCogsVnd",
            "returnRestockCogsVnd",
            "cogsVnd",
            "grossProfitVnd",
            "marketingExpenseVnd",
            "profitAfterMarketingVnd");
        StripStringNumericType(
            schemas,
            nameof(UnmappedMarketingItemView),
            "marketingExpenseVnd");
        StripStringNumericType(
            schemas,
            nameof(ChannelReportTotalsView),
            "deliveredOrdersCount",
            "grossMerchandiseVnd",
            "shippingFeeRevenueVnd",
            "refundsVnd",
            "netRevenueVnd",
            "soldCogsVnd",
            "returnRestockCogsVnd",
            "cogsVnd",
            "grossProfitVnd",
            "mappedMarketingExpenseVnd",
            "unmappedMarketingVnd",
            "totalMarketingExpenseVnd",
            "profitAfterMarketingVnd");
        StripStringNumericType(
            schemas,
            nameof(CashflowReportView),
            "bankTransferInflowVnd",
            "bankTransferPaymentsCount",
            "cashInflowVnd",
            "cashPaymentsCount",
            "codSettlementGrossVnd",
            "codSettlementFeeVnd",
            "codSettlementNetReceivedVnd",
            "codSettlementsCount",
            "totalCashInflowVnd",
            "totalCashOutflowVnd",
            "netCashflowVnd",
            "pendingCodAmountVnd",
            "pendingCodPaymentsCount",
            "expensesInPeriodVnd");
        StripStringNumericType(
            schemas,
            nameof(CashflowRefundBreakdownView),
            "bankTransferVnd",
            "cashVnd",
            "overpaymentVnd",
            "returnVnd",
            "cancellationVnd",
            "adjustmentVnd",
            "refundsCount");
        StripStringNumericType(
            schemas,
            nameof(ProductReportView),
            "page",
            "pageSize",
            "totalItems");
        StripStringNumericType(
            schemas,
            nameof(ProductReportRowView),
            "ordersCount",
            "quantitySold",
            "grossLineTotalVnd",
            "allocatedDiscountVnd",
            "lineNetRevenueVnd",
            "soldCogsVnd",
            "lineGrossProfitVnd",
            "missingCostLinesCount");
        StripStringNumericType(
            schemas,
            nameof(ProductReportTotalsView),
            "deliveredOrdersCount",
            "quantitySold",
            "grossLineTotalVnd",
            "allocatedDiscountVnd",
            "lineNetRevenueVnd",
            "soldCogsVnd",
            "lineGrossProfitVnd",
            "missingCostLinesCount");
        StripStringNumericType(
            schemas,
            nameof(SlowStockReportView),
            "daysThreshold",
            "page",
            "pageSize",
            "totalItems",
            "totalOnHandQuantity",
            "inventoryValueVnd",
            "missingAvgCostCount");
        StripStringNumericType(
            schemas,
            nameof(SlowStockItemView),
            "onHand",
            "reserved",
            "available",
            "avgCostVnd",
            "inventoryValueVnd",
            "daysWithoutSale");
        StripStringNumericType(
            schemas,
            nameof(CustomerReportView),
            "deliveredOrdersCount",
            "grossMerchandiseVnd",
            "averageOrderValueVnd",
            "activeCustomersCount",
            "newCustomersCount",
            "returningCustomersCount",
            "newCustomerOrdersCount",
            "returningCustomerOrdersCount",
            "newCustomerGrossMerchandiseVnd",
            "returningCustomerGrossMerchandiseVnd",
            "customersWithPurchasesCount",
            "repeatCustomersCount",
            "repeatPurchaseRatePercent");

        RequireAllProperties(schemas, nameof(ExpenseView));
        RequireAllProperties(schemas, nameof(ExpensePage));
        RequireAllProperties(schemas, nameof(CopyFixedExpensesResult));
        RequireAllProperties(schemas, nameof(PnlReportView));
        RequireAllProperties(schemas, nameof(PnlOperatingCostBreakdownView));
        RequireAllProperties(schemas, nameof(FinanceCompletenessView));
        RequireAllProperties(schemas, nameof(ChannelReportView));
        RequireAllProperties(schemas, nameof(ChannelReportRowView));
        RequireAllProperties(schemas, nameof(UnmappedMarketingItemView));
        RequireAllProperties(schemas, nameof(ChannelReportTotalsView));
        RequireAllProperties(schemas, nameof(CashflowReportView));
        RequireAllProperties(schemas, nameof(CashflowRefundBreakdownView));
        RequireAllProperties(schemas, nameof(ProductReportView));
        RequireAllProperties(schemas, nameof(ProductReportRowView));
        RequireAllProperties(schemas, nameof(ProductReportTotalsView));
        RequireAllProperties(schemas, nameof(SlowStockReportView));
        RequireAllProperties(schemas, nameof(SlowStockItemView));
        RequireAllProperties(schemas, nameof(CustomerReportView));

        EnsureNullableString(schemas, nameof(FinanceCompletenessView), "warningMessage");
        EnsureNullableString(schemas, nameof(UnmappedMarketingItemView), "channel");
        EnsureNullableString(schemas, nameof(ProductReportRowView), "groupId", "code");
        EnsureNullableString(schemas, nameof(SlowStockReportView), "warningMessage");
        EnsureNullableString(schemas, nameof(SlowStockItemView), "variantName", "lastSaleAtUtc", "lastInboundAtUtc");

        ApplyEnum(schemas, nameof(ChannelReportView), "by", ChannelReportDimension.All, nullable: false);
        ApplyEnum(schemas, nameof(ProductReportView), "groupBy", ProductReportGroupBy.All, nullable: false);
        ApplyEnum(schemas, nameof(ProductReportView), "sortBy", ProductReportSortBy.All, nullable: false);
        ApplyEnum(schemas, nameof(ExpenseView), "category", ExpenseRules.Categories, nullable: false);
        ApplyEnum(schemas, nameof(ExpenseView), "channel", ExpenseRules.Channels, nullable: true);
        ApplyEnum(schemas, nameof(CreateExpenseRequest), "category", ExpenseRules.Categories, nullable: false);
        ApplyEnum(schemas, nameof(CreateExpenseRequest), "channel", ExpenseRules.Channels, nullable: true);
        ApplyEnum(schemas, nameof(PatchExpenseRequest), "category", ExpenseRules.Categories, nullable: true);
        ApplyEnum(schemas, nameof(PatchExpenseRequest), "channel", ExpenseRules.Channels, nullable: true);

        return Task.CompletedTask;
    }

    internal static void StripStringNumericType(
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

    internal static void RequireAllProperties(IDictionary<string, IOpenApiSchema> schemas, string schemaName)
    {
        if (!schemas.TryGetValue(schemaName, out var raw) || raw is not OpenApiSchema schema || schema.Properties is null)
            return;

        schema.Required = schema.Properties.Keys.ToHashSet(StringComparer.Ordinal);
    }

    private static void ApplyEnum(
        IDictionary<string, IOpenApiSchema> schemas,
        string schemaName,
        string field,
        IReadOnlyList<string> values,
        bool nullable)
    {
        if (!schemas.TryGetValue(schemaName, out var raw) || raw is not OpenApiSchema schema || schema.Properties is null)
            return;

        if (!schema.Properties.TryGetValue(field, out var prop))
            return;

        var copy = (OpenApiSchema)prop.CreateShallowCopy();
        copy.Type = nullable ? JsonSchemaType.String | JsonSchemaType.Null : JsonSchemaType.String;
        copy.Enum = values.Select(v => (JsonNode)JsonValue.Create(v)!).ToList();
        schema.Properties[field] = copy;
    }

    internal static void EnsureNullableString(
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
            copy.Type = JsonSchemaType.String | JsonSchemaType.Null;
            schema.Properties[field] = copy;
        }
    }
}
