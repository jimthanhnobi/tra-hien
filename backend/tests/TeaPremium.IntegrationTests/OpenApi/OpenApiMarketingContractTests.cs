namespace TeaPremium.IntegrationTests.OpenApi;

public sealed class OpenApiMarketingContractTests
{
    [Fact]
    public async Task MarketingTrackingLinkEndpointsPublishStrictSchemasWithoutPii()
    {
        using var document = await OpenApiContractFixture.GetDocumentAsync();
        var paths = document.RootElement.GetProperty("paths");
        var schemas = document.RootElement.GetProperty("components").GetProperty("schemas");

        var listPath = paths.GetProperty("/api/v1/admin/tracking-links");
        Assert.True(listPath.TryGetProperty("get", out _));
        var postOp = listPath.GetProperty("post");
        Assert.Equal("#/components/schemas/CreateTrackingLinkRequest", postOp.GetProperty("requestBody")
            .GetProperty("content").GetProperty("application/json").GetProperty("schema").GetProperty("$ref").GetString());

        var itemPath = paths.GetProperty("/api/v1/admin/tracking-links/{id}");
        Assert.True(itemPath.TryGetProperty("get", out _));
        Assert.True(itemPath.TryGetProperty("patch", out _));
        Assert.True(itemPath.TryGetProperty("delete", out _));

        var clickPath = paths.GetProperty("/api/v1/store/links/{code}/click");
        var clickPost = clickPath.GetProperty("post");
        Assert.Equal("#/components/schemas/StoreLinkClickRequest", clickPost.GetProperty("requestBody")
            .GetProperty("content").GetProperty("application/json").GetProperty("schema").GetProperty("$ref").GetString());
        var clickResponses = clickPost.GetProperty("responses");
        foreach (var status in new[] { "200", "400", "401", "403", "413", "415", "429" })
        {
            Assert.True(clickResponses.TryGetProperty(status, out _), $"Missing status {status} on store click endpoint.");
        }

        var createSchema = schemas.GetProperty("CreateTrackingLinkRequest");
        Assert.False(createSchema.GetProperty("additionalProperties").GetBoolean());
        Assert.Equal(["targetPath"], createSchema.GetProperty("required").EnumerateArray().Select(x => x.GetString()!).ToArray());

        var updateSchema = schemas.GetProperty("UpdateTrackingLinkRequest");
        Assert.False(updateSchema.GetProperty("additionalProperties").GetBoolean());

        var viewSchema = schemas.GetProperty("TrackingLinkView");
        Assert.False(viewSchema.GetProperty("additionalProperties").GetBoolean());
        var viewProps = viewSchema.GetProperty("properties");
        foreach (var forbidden in new[] { "customerId", "phone", "phoneE164", "email", "fullName", "zaloName", "ip", "ipAddress" })
        {
            Assert.False(viewProps.TryGetProperty(forbidden, out _), $"TrackingLinkView must not leak {forbidden}.");
        }

        var clickReqSchema = schemas.GetProperty("StoreLinkClickRequest");
        Assert.False(clickReqSchema.GetProperty("additionalProperties").GetBoolean());
        var clickResSchema = schemas.GetProperty("StoreLinkClickResponse");
        Assert.False(clickResSchema.GetProperty("additionalProperties").GetBoolean());
    }

    [Fact]
    public async Task MarketingCampaignEndpointsPublishStrictSchemasStateEnumsAndNoPiiLeaks()
    {
        using var document = await OpenApiContractFixture.GetDocumentAsync();
        var paths = document.RootElement.GetProperty("paths");
        var schemas = document.RootElement.GetProperty("components").GetProperty("schemas");

        var campaignsPath = paths.GetProperty("/api/v1/admin/campaigns");
        Assert.True(campaignsPath.TryGetProperty("get", out _));
        Assert.True(campaignsPath.TryGetProperty("post", out var createOp));
        Assert.Equal("#/components/schemas/CreateCampaignRequest", createOp.GetProperty("requestBody")
            .GetProperty("content").GetProperty("application/json").GetProperty("schema").GetProperty("$ref").GetString());

        var campaignItemPath = paths.GetProperty("/api/v1/admin/campaigns/{id}");
        Assert.True(campaignItemPath.TryGetProperty("get", out _));
        Assert.True(campaignItemPath.TryGetProperty("patch", out _));

        Assert.True(paths.GetProperty("/api/v1/admin/campaigns/{id}/products").TryGetProperty("put", out _));
        Assert.True(paths.GetProperty("/api/v1/admin/campaigns/{id}/recipients/preview").TryGetProperty("post", out _));
        var recipientsPath = paths.GetProperty("/api/v1/admin/campaigns/{id}/recipients");
        Assert.True(recipientsPath.TryGetProperty("post", out _));
        Assert.True(recipientsPath.TryGetProperty("get", out _));

        // P5-03 manual send endpoints: mark-sent (no required requestBody) & skip (strict SkipCampaignRecipientRequest)
        var markSentOp = paths.GetProperty("/api/v1/admin/campaigns/{id}/recipients/{rid}/mark-sent").GetProperty("post");
        Assert.False(markSentOp.TryGetProperty("requestBody", out _));
        foreach (var status in new[] { "200", "400", "401", "403", "404", "409" })
        {
            Assert.True(markSentOp.GetProperty("responses").TryGetProperty(status, out _), $"Missing status {status} on mark-sent.");
        }

        var skipOp = paths.GetProperty("/api/v1/admin/campaigns/{id}/recipients/{rid}/skip").GetProperty("post");
        Assert.Equal("#/components/schemas/SkipCampaignRecipientRequest", skipOp.GetProperty("requestBody")
            .GetProperty("content").GetProperty("application/json").GetProperty("schema").GetProperty("$ref").GetString());
        foreach (var status in new[] { "200", "400", "401", "403", "404", "409", "415" })
        {
            Assert.True(skipOp.GetProperty("responses").TryGetProperty(status, out _), $"Missing status {status} on skip.");
        }

        foreach (var strictSchema in new[]
        {
            "CreateCampaignRequest",
            "PatchCampaignRequest",
            "PutCampaignProductsRequest",
            "CampaignRecipientFilterRequest",
            "SkipCampaignRecipientRequest",
            "CampaignSummaryView",
            "CampaignDetailView",
            "CampaignRecipientPreviewView",
            "GenerateCampaignRecipientsResult",
            "CampaignRecipientItemView",
            "CustomerCampaignHistoryItemView"
        })
        {
            Assert.False(schemas.GetProperty(strictSchema).GetProperty("additionalProperties").GetBoolean(),
                $"{strictSchema} must disallow additionalProperties.");
        }

        var skipRequired = schemas.GetProperty("SkipCampaignRecipientRequest").GetProperty("required")
            .EnumerateArray().Select(x => x.GetString()).ToHashSet(StringComparer.Ordinal);
        Assert.Contains("reason", skipRequired);

        var recipientProps = schemas.GetProperty("CampaignRecipientItemView").GetProperty("properties");
        foreach (var requiredProp in new[] { "renderedMessage", "trackingUrl", "zaloUrl", "zaloName", "sentBy" })
        {
            Assert.True(recipientProps.TryGetProperty(requiredProp, out _), $"CampaignRecipientItemView missing P5-03 property {requiredProp}.");
        }

        var patchRequired = schemas.GetProperty("PatchCampaignRequest").GetProperty("required")
            .EnumerateArray().Select(x => x.GetString()).ToHashSet(StringComparer.Ordinal);
        Assert.Contains("rowVersion", patchRequired);

        var detailProps = schemas.GetProperty("CampaignDetailView").GetProperty("properties");
        OpenApiContractFixture.AssertOpenApiEnum(detailProps.GetProperty("kind"),
            "new_arrival", "promotion", "care", "reactivation", "content", "other");
        OpenApiContractFixture.AssertOpenApiEnum(detailProps.GetProperty("status"),
            "draft", "active", "completed", "cancelled");

        foreach (var safeView in new[] { "CampaignSummaryView", "CampaignDetailView", "CampaignRecipientItemView", "CustomerCampaignHistoryItemView", "CampaignMetricsView" })
        {
            var props = schemas.GetProperty(safeView).GetProperty("properties");
            foreach (var forbidden in new[] { "phone", "phoneE164", "email", "password", "securityStamp" })
            {
                Assert.False(props.TryGetProperty(forbidden, out _), $"{safeView} must not expose {forbidden}.");
            }
        }

        // P5-04: GET /api/v1/admin/campaigns/{id}/metrics (BR-MKT-10, GAP-P5-08)
        var metricsOp = paths.GetProperty("/api/v1/admin/campaigns/{id}/metrics").GetProperty("get");
        foreach (var status in new[] { "200", "401", "403", "404" })
        {
            Assert.True(metricsOp.GetProperty("responses").TryGetProperty(status, out _), $"Missing status {status} on campaign metrics.");
        }

        var metricsSchema = schemas.GetProperty("CampaignMetricsView");
        Assert.False(metricsSchema.GetProperty("additionalProperties").GetBoolean());
        var metricsRequired = metricsSchema.GetProperty("required")
            .EnumerateArray().Select(x => x.GetString()!).ToHashSet(StringComparer.Ordinal);
        var metricsProps = metricsSchema.GetProperty("properties");

        foreach (var baseField in new[]
        {
            "campaignId", "campaignCode", "campaignName", "kind", "channel", "status",
            "recipientsCount", "sentRecipientsCount", "clickedRecipientsCount", "totalNonBotClicksCount",
            "attributedOrdersCount", "deliveredOrdersCount", "grossMerchandiseVnd", "shippingFeeRevenueVnd",
            "refundsVnd", "netRevenueVnd", "marketingExpenseVnd"
        })
        {
            Assert.True(metricsProps.TryGetProperty(baseField, out _), $"CampaignMetricsView missing base property {baseField}.");
            Assert.Contains(baseField, metricsRequired);
        }

        // Cost/profit/ROI properties must exist in schema AND stay optional (omitted from raw JSON when caller lacks costs.read).
        foreach (var costField in new[]
        {
            "soldCogsVnd", "returnRestockCogsVnd", "cogsVnd", "grossProfitVnd",
            "profitAfterMarketingVnd", "roiPercent", "missingOrderLineCostCount",
            "profitDefinitionNote", "profitWarningMessage"
        })
        {
            Assert.True(metricsProps.TryGetProperty(costField, out _), $"CampaignMetricsView missing cost-gated property {costField}.");
            Assert.DoesNotContain(costField, metricsRequired);
        }

        // P5-05: Referrals & Admin Vouchers CRUD strict schemas + zero PII on customer referral view
        Assert.True(paths.GetProperty("/api/v1/admin/referrals").TryGetProperty("get", out _));
        Assert.True(paths.GetProperty("/api/v1/admin/customers/{id}/referral-code").TryGetProperty("post", out _));
        var vouchersPath = paths.GetProperty("/api/v1/admin/vouchers");
        Assert.True(vouchersPath.TryGetProperty("get", out _));
        Assert.True(vouchersPath.TryGetProperty("post", out _));
        var voucherItemPath = paths.GetProperty("/api/v1/admin/vouchers/{id}");
        Assert.True(voucherItemPath.TryGetProperty("get", out _));
        Assert.True(voucherItemPath.TryGetProperty("patch", out _));

        foreach (var strictSchema in new[]
        {
            "AdminReferralItemView",
            "CustomerReferralCodeView",
            "VoucherView",
            "CreateVoucherRequest",
            "PatchVoucherRequest"
        })
        {
            Assert.False(schemas.GetProperty(strictSchema).GetProperty("additionalProperties").GetBoolean(),
                $"{strictSchema} must disallow additionalProperties.");
        }

        Assert.True(schemas.TryGetProperty("AccountReferralView", out _));
        Assert.True(schemas.TryGetProperty("AccountAvailableVoucherView", out _));

        var patchVoucherReq = schemas.GetProperty("PatchVoucherRequest").GetProperty("required")
            .EnumerateArray().Select(x => x.GetString()).ToHashSet(StringComparer.Ordinal);
        Assert.Contains("rowVersion", patchVoucherReq);

        var accountHistoryProps = schemas.GetProperty("AccountReferralHistoryItemView").GetProperty("properties");
        foreach (var forbidden in new[] { "phone", "phoneE164", "email", "fullName", "refereeName", "refereePhone" })
        {
            Assert.False(accountHistoryProps.TryGetProperty(forbidden, out _),
                $"AccountReferralHistoryItemView must not expose PII {forbidden}.");
        }
    }
}
