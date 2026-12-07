using System.Text.Json.Nodes;
using Microsoft.AspNetCore.OpenApi;
using Microsoft.OpenApi;
using TeaPremium.Api.Pricing;
using TeaPremium.Application.Marketing;
using TeaPremium.Application.Marketing.Contracts;
using TeaPremium.Application.Pricing;
using TeaPremium.Domain.Marketing;
using TeaPremium.Domain.Pricing;

namespace TeaPremium.Api.Marketing;

internal static class MarketingOpenApi
{
    public static Task TransformAsync(OpenApiDocument document, OpenApiDocumentTransformerContext context, CancellationToken ct)
    {
        var schemas = document.Components?.Schemas;
        if (schemas is null)
        {
            return Task.CompletedTask;
        }

        // Tracking Links (P5-01)
        if (schemas.TryGetValue(nameof(CreateTrackingLinkRequest), out var rawCreate)
            && rawCreate is OpenApiSchema createSchema
            && createSchema.Properties is not null)
        {
            createSchema.AdditionalPropertiesAllowed = false;
            createSchema.Required = new HashSet<string>(["targetPath"], StringComparer.Ordinal);
            ApplyEnum(createSchema.Properties, "channel", CampaignRules.Channels, nullable: true);
        }

        if (schemas.TryGetValue(nameof(UpdateTrackingLinkRequest), out var rawUpdate)
            && rawUpdate is OpenApiSchema updateSchema
            && updateSchema.Properties is not null)
        {
            updateSchema.AdditionalPropertiesAllowed = false;
            ApplyEnum(updateSchema.Properties, "channel", CampaignRules.Channels, nullable: true);
        }

        if (schemas.TryGetValue(nameof(TrackingLinkView), out var rawView)
            && rawView is OpenApiSchema viewSchema
            && viewSchema.Properties is not null)
        {
            viewSchema.AdditionalPropertiesAllowed = false;
            ApplyEnum(viewSchema.Properties, "channel", CampaignRules.Channels, nullable: true);
        }

        // Campaigns (P5-02)
        if (schemas.TryGetValue(nameof(CreateCampaignRequest), out var rawCreateCamp)
            && rawCreateCamp is OpenApiSchema createCampSchema
            && createCampSchema.Properties is not null)
        {
            createCampSchema.AdditionalPropertiesAllowed = false;
            createCampSchema.Required = new HashSet<string>(["code", "name", "kind", "channel"], StringComparer.Ordinal);
            ApplyEnum(createCampSchema.Properties, "kind", CampaignRules.Kinds, nullable: false);
            ApplyEnum(createCampSchema.Properties, "channel", CampaignRules.Channels, nullable: false);
            StripStringNumericType(createCampSchema.Properties, "budgetVnd");
        }

        if (schemas.TryGetValue(nameof(PatchCampaignRequest), out var rawPatchCamp)
            && rawPatchCamp is OpenApiSchema patchCampSchema
            && patchCampSchema.Properties is not null)
        {
            patchCampSchema.AdditionalPropertiesAllowed = false;
            patchCampSchema.Required = new HashSet<string>(["rowVersion"], StringComparer.Ordinal);
            ApplyEnum(patchCampSchema.Properties, "kind", CampaignRules.Kinds, nullable: true);
            ApplyEnum(patchCampSchema.Properties, "channel", CampaignRules.Channels, nullable: true);
            ApplyEnum(patchCampSchema.Properties, "status", CampaignRules.Statuses, nullable: true);
            StripStringNumericType(patchCampSchema.Properties, "budgetVnd");
        }

        if (schemas.TryGetValue(nameof(PutCampaignProductsRequest), out var rawPutProds)
            && rawPutProds is OpenApiSchema putProdsSchema)
        {
            putProdsSchema.AdditionalPropertiesAllowed = false;
            putProdsSchema.Required = new HashSet<string>(["productIds"], StringComparer.Ordinal);
        }

        if (schemas.TryGetValue(nameof(CampaignInterestFilterDto), out var rawInterestDto)
            && rawInterestDto is OpenApiSchema interestDtoSchema)
        {
            interestDtoSchema.AdditionalPropertiesAllowed = false;
        }

        if (schemas.TryGetValue(nameof(CampaignRecipientFilterRequest), out var rawFilterReq)
            && rawFilterReq is OpenApiSchema filterReqSchema
            && filterReqSchema.Properties is not null)
        {
            filterReqSchema.AdditionalPropertiesAllowed = false;
            StripStringNumericType(filterReqSchema.Properties, "purchasedWithinDays", "notPurchasedForDays", "minLtvVnd", "maxLtvVnd");
        }

        if (schemas.TryGetValue(nameof(SkipCampaignRecipientRequest), out var rawSkipReq)
            && rawSkipReq is OpenApiSchema skipReqSchema
            && skipReqSchema.Properties is not null)
        {
            skipReqSchema.AdditionalPropertiesAllowed = false;
            skipReqSchema.Required = new HashSet<string>(["reason"], StringComparer.Ordinal);
            if (skipReqSchema.Properties.TryGetValue("reason", out var rawReason))
            {
                var copy = (OpenApiSchema)rawReason.CreateShallowCopy();
                copy.Type = JsonSchemaType.String;
                copy.MinLength = 1;
                copy.MaxLength = CampaignRules.MaxSkipReasonLength;
                skipReqSchema.Properties["reason"] = copy;
            }
        }

        if (schemas.TryGetValue(nameof(CampaignSummaryView), out var rawSummary)
            && rawSummary is OpenApiSchema summarySchema
            && summarySchema.Properties is not null)
        {
            summarySchema.AdditionalPropertiesAllowed = false;
            RequireAllProperties(summarySchema);
            ApplyEnum(summarySchema.Properties, "kind", CampaignRules.Kinds, nullable: false);
            ApplyEnum(summarySchema.Properties, "channel", CampaignRules.Channels, nullable: false);
            ApplyEnum(summarySchema.Properties, "status", CampaignRules.Statuses, nullable: false);
            StripStringNumericType(summarySchema.Properties, "budgetVnd", "productCount", "recipientCount", "sentCount");
        }

        if (schemas.TryGetValue(nameof(CampaignDetailView), out var rawDetail)
            && rawDetail is OpenApiSchema detailSchema
            && detailSchema.Properties is not null)
        {
            detailSchema.AdditionalPropertiesAllowed = false;
            RequireAllProperties(detailSchema);
            ApplyEnum(detailSchema.Properties, "kind", CampaignRules.Kinds, nullable: false);
            ApplyEnum(detailSchema.Properties, "channel", CampaignRules.Channels, nullable: false);
            ApplyEnum(detailSchema.Properties, "status", CampaignRules.Statuses, nullable: false);
            StripStringNumericType(detailSchema.Properties, "budgetVnd");
        }

        if (schemas.TryGetValue(nameof(CampaignPage), out var rawPage)
            && rawPage is OpenApiSchema pageSchema
            && pageSchema.Properties is not null)
        {
            pageSchema.AdditionalPropertiesAllowed = false;
            RequireAllProperties(pageSchema);
            StripStringNumericType(pageSchema.Properties, "page", "pageSize", "totalItems");
        }

        if (schemas.TryGetValue(nameof(CampaignRecipientStatsView), out var rawStats)
            && rawStats is OpenApiSchema statsSchema
            && statsSchema.Properties is not null)
        {
            statsSchema.AdditionalPropertiesAllowed = false;
            RequireAllProperties(statsSchema);
            StripStringNumericType(statsSchema.Properties, "total", "selected", "sent", "skipped");
        }

        if (schemas.TryGetValue(nameof(CampaignRecipientPreviewSampleView), out var rawSample)
            && rawSample is OpenApiSchema sampleSchema
            && sampleSchema.Properties is not null)
        {
            sampleSchema.AdditionalPropertiesAllowed = false;
            RequireAllProperties(sampleSchema);
            StripStringNumericType(sampleSchema.Properties, "lifetimeValueVnd");
        }

        if (schemas.TryGetValue(nameof(CampaignRecipientPreviewView), out var rawPreview)
            && rawPreview is OpenApiSchema previewSchema
            && previewSchema.Properties is not null)
        {
            previewSchema.AdditionalPropertiesAllowed = false;
            RequireAllProperties(previewSchema);
            StripStringNumericType(previewSchema.Properties, "matchedCount", "eligibleCount");
        }

        if (schemas.TryGetValue(nameof(GenerateCampaignRecipientsResult), out var rawGen)
            && rawGen is OpenApiSchema genSchema
            && genSchema.Properties is not null)
        {
            genSchema.AdditionalPropertiesAllowed = false;
            RequireAllProperties(genSchema);
            StripStringNumericType(genSchema.Properties, "matchedCount", "eligibleCount", "createdCount", "totalRecipientsCount");
        }

        if (schemas.TryGetValue(nameof(CampaignRecipientItemView), out var rawRecItem)
            && rawRecItem is OpenApiSchema recItemSchema
            && recItemSchema.Properties is not null)
        {
            recItemSchema.AdditionalPropertiesAllowed = false;
            RequireAllProperties(recItemSchema);
            ApplyEnum(recItemSchema.Properties, "status", CampaignRules.RecipientStatuses, nullable: false);
            StripStringNumericType(recItemSchema.Properties, "clickCount");
        }

        if (schemas.TryGetValue(nameof(CampaignRecipientPage), out var rawRecPage)
            && rawRecPage is OpenApiSchema recPageSchema
            && recPageSchema.Properties is not null)
        {
            recPageSchema.AdditionalPropertiesAllowed = false;
            RequireAllProperties(recPageSchema);
            StripStringNumericType(recPageSchema.Properties, "page", "pageSize", "totalItems");
        }

        if (schemas.TryGetValue(nameof(CustomerCampaignHistoryItemView), out var rawCustCamp)
            && rawCustCamp is OpenApiSchema custCampSchema
            && custCampSchema.Properties is not null)
        {
            custCampSchema.AdditionalPropertiesAllowed = false;
            RequireAllProperties(custCampSchema);
            ApplyEnum(custCampSchema.Properties, "kind", CampaignRules.Kinds, nullable: false);
            ApplyEnum(custCampSchema.Properties, "channel", CampaignRules.Channels, nullable: false);
            ApplyEnum(custCampSchema.Properties, "campaignStatus", CampaignRules.Statuses, nullable: false);
            ApplyEnum(custCampSchema.Properties, "recipientStatus", CampaignRules.RecipientStatuses, nullable: false);
            StripStringNumericType(custCampSchema.Properties, "clickCount");
        }

        // Campaign Metrics (P5-04, BR-MKT-10, GAP-P5-08)
        if (schemas.TryGetValue(nameof(CampaignMetricsView), out var rawMetrics)
            && rawMetrics is OpenApiSchema metricsSchema
            && metricsSchema.Properties is not null)
        {
            metricsSchema.AdditionalPropertiesAllowed = false;
            HashSet<string> costGatedFields = new(
            [
                "soldCogsVnd",
                "returnRestockCogsVnd",
                "cogsVnd",
                "grossProfitVnd",
                "profitAfterMarketingVnd",
                "roiPercent",
                "missingOrderLineCostCount",
                "profitDefinitionNote",
                "profitWarningMessage"
            ], StringComparer.Ordinal);

            metricsSchema.Required = metricsSchema.Properties.Keys
                .Where(k => !costGatedFields.Contains(k))
                .ToHashSet(StringComparer.Ordinal);

            ApplyEnum(metricsSchema.Properties, "kind", CampaignRules.Kinds, nullable: false);
            ApplyEnum(metricsSchema.Properties, "channel", CampaignRules.Channels, nullable: false);
            ApplyEnum(metricsSchema.Properties, "status", CampaignRules.Statuses, nullable: false);

            StripStringNumericType(
                metricsSchema.Properties,
                "budgetVnd",
                "recipientsCount",
                "selectedRecipientsCount",
                "sentRecipientsCount",
                "skippedRecipientsCount",
                "clickedRecipientsCount",
                "totalNonBotClicksCount",
                "clickRatePercent",
                "attributedOrdersCount",
                "deliveredOrdersCount",
                "conversionRatePercent",
                "grossMerchandiseVnd",
                "shippingFeeRevenueVnd",
                "refundsVnd",
                "netRevenueVnd",
                "marketingExpenseVnd",
                "soldCogsVnd",
                "returnRestockCogsVnd",
                "cogsVnd",
                "grossProfitVnd",
                "profitAfterMarketingVnd",
                "roiPercent",
                "missingOrderLineCostCount");

            StripNullType(
                metricsSchema.Properties,
                "soldCogsVnd",
                "returnRestockCogsVnd",
                "cogsVnd",
                "grossProfitVnd",
                "profitAfterMarketingVnd",
                "missingOrderLineCostCount",
                "profitDefinitionNote");
        }

        // Referrals & Vouchers CRUD (P5-05 / GAP-P5-09)
        if (schemas.TryGetValue(nameof(AdminReferralItemView), out var rawRefItem)
            && rawRefItem is OpenApiSchema refItemSchema
            && refItemSchema.Properties is not null)
        {
            refItemSchema.AdditionalPropertiesAllowed = false;
            RequireAllProperties(refItemSchema);
            ApplyEnum(refItemSchema.Properties, "status", ReferralRules.Statuses, nullable: false);
            StripStringNumericType(refItemSchema.Properties, "welcomeDiscountVnd");
        }

        if (schemas.TryGetValue(nameof(AdminReferralPage), out var rawRefPage)
            && rawRefPage is OpenApiSchema refPageSchema
            && refPageSchema.Properties is not null)
        {
            refPageSchema.AdditionalPropertiesAllowed = false;
            RequireAllProperties(refPageSchema);
            StripStringNumericType(refPageSchema.Properties, "page", "pageSize", "totalItems");
        }

        if (schemas.TryGetValue(nameof(CustomerReferralCodeView), out var rawRefCode)
            && rawRefCode is OpenApiSchema refCodeSchema
            && refCodeSchema.Properties is not null)
        {
            refCodeSchema.AdditionalPropertiesAllowed = false;
            RequireAllProperties(refCodeSchema);
        }

        if (schemas.TryGetValue(nameof(CreateVoucherRequest), out var rawCreateVoucher)
            && rawCreateVoucher is OpenApiSchema createVoucherSchema
            && createVoucherSchema.Properties is not null)
        {
            createVoucherSchema.AdditionalPropertiesAllowed = false;
            createVoucherSchema.Required = new HashSet<string>(["code", "discountType", "discountValue", "startsAt", "endsAt"], StringComparer.Ordinal);
            ApplyEnum(createVoucherSchema.Properties, "discountType", VoucherRules.DiscountTypes, nullable: false);
            ApplyEnum(createVoucherSchema.Properties, "status", VoucherRules.Statuses, nullable: true);
            StripStringNumericType(createVoucherSchema.Properties, "discountValue", "maxDiscountVnd", "minOrderVnd", "usageLimit", "perCustomerLimit");
        }

        if (schemas.TryGetValue(nameof(PatchVoucherRequest), out var rawPatchVoucher)
            && rawPatchVoucher is OpenApiSchema patchVoucherSchema
            && patchVoucherSchema.Properties is not null)
        {
            patchVoucherSchema.AdditionalPropertiesAllowed = false;
            patchVoucherSchema.Required = new HashSet<string>(["rowVersion"], StringComparer.Ordinal);
            ApplyEnum(patchVoucherSchema.Properties, "discountType", VoucherRules.DiscountTypes, nullable: true);
            ApplyEnum(patchVoucherSchema.Properties, "status", VoucherRules.Statuses, nullable: true);
            StripStringNumericType(patchVoucherSchema.Properties, "discountValue", "maxDiscountVnd", "minOrderVnd", "usageLimit", "perCustomerLimit");
        }

        if (schemas.TryGetValue(nameof(VoucherView), out var rawVoucher)
            && rawVoucher is OpenApiSchema voucherSchema
            && voucherSchema.Properties is not null)
        {
            voucherSchema.AdditionalPropertiesAllowed = false;
            RequireAllProperties(voucherSchema);
            ApplyEnum(voucherSchema.Properties, "kind", VoucherRules.Kinds, nullable: false);
            ApplyEnum(voucherSchema.Properties, "discountType", VoucherRules.DiscountTypes, nullable: false);
            ApplyEnum(voucherSchema.Properties, "status", VoucherRules.Statuses, nullable: false);
            StripStringNumericType(voucherSchema.Properties, "discountValue", "maxDiscountVnd", "minOrderVnd", "usageLimit", "perCustomerLimit", "usedCount");
        }

        if (schemas.TryGetValue(nameof(VoucherPage), out var rawVoucherPage)
            && rawVoucherPage is OpenApiSchema voucherPageSchema
            && voucherPageSchema.Properties is not null)
        {
            voucherPageSchema.AdditionalPropertiesAllowed = false;
            RequireAllProperties(voucherPageSchema);
            StripStringNumericType(voucherPageSchema.Properties, "page", "pageSize", "totalItems");
        }

        return Task.CompletedTask;
    }

    private static void StripNullType(IDictionary<string, IOpenApiSchema> properties, params string[] fields)
    {
        foreach (var field in fields)
        {
            if (!properties.TryGetValue(field, out var raw))
            {
                continue;
            }

            var copy = (OpenApiSchema)raw.CreateShallowCopy();
            copy.Type &= ~JsonSchemaType.Null;
            properties[field] = copy;
        }
    }

    private static void RequireAllProperties(OpenApiSchema schema)
    {
        if (schema.Properties is not null)
        {
            schema.Required = schema.Properties.Keys.ToHashSet(StringComparer.Ordinal);
        }
    }

    private static void StripStringNumericType(IDictionary<string, IOpenApiSchema> properties, params string[] fields)
    {
        foreach (var field in fields)
        {
            if (!properties.TryGetValue(field, out var raw))
            {
                continue;
            }

            var copy = (OpenApiSchema)raw.CreateShallowCopy();
            copy.Type &= ~JsonSchemaType.String;
            copy.Pattern = null;
            properties[field] = copy;
        }
    }

    private static void ApplyEnum(
        IDictionary<string, IOpenApiSchema> properties,
        string name,
        IReadOnlyList<string> values,
        bool nullable)
    {
        if (!properties.TryGetValue(name, out var raw))
        {
            return;
        }

        var copy = (OpenApiSchema)raw.CreateShallowCopy();
        copy.Type = nullable ? JsonSchemaType.String | JsonSchemaType.Null : JsonSchemaType.String;
        copy.Enum = values.Select(c => (JsonNode)JsonValue.Create(c)!).ToList();
        if (nullable)
        {
            copy.Enum.Add(null!);
        }

        properties[name] = copy;
    }
}
