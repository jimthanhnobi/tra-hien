namespace TeaPremium.IntegrationTests.OpenApi;

public sealed class OpenApiCrmContractTests
{
    [Fact]
    public async Task CustomersInteractionsImportsInterestsAndPrivacySchemasMatchContract()
    {
        using var document = await OpenApiContractFixture.GetDocumentAsync();
        var paths = document.RootElement.GetProperty("paths");
        var schemas = document.RootElement.GetProperty("components").GetProperty("schemas");

        Assert.DoesNotContain(paths.GetProperty("/api/v1/admin/customers").GetProperty("get").GetProperty("parameters").EnumerateArray(),
            parameter => parameter.GetProperty("name").GetString() == "q");
        Assert.True(paths.GetProperty("/api/v1/admin/customers/search").GetProperty("post").GetProperty("requestBody").GetProperty("required").GetBoolean());

        Assert.True(paths.TryGetProperty("/api/v1/admin/customers", out var customersPath));
        Assert.True(paths.TryGetProperty("/api/v1/admin/customers/import", out var customerImportPath));
        Assert.True(paths.TryGetProperty("/api/v1/admin/customers/{id}", out _));
        Assert.True(paths.TryGetProperty("/api/v1/admin/customers/{id}/correct-identity", out _));
        Assert.True(paths.TryGetProperty("/api/v1/admin/customers/{id}/verify-account-phone", out var verifyAccountPhonePath));
        Assert.True(verifyAccountPhonePath.TryGetProperty("post", out var verifyAccountPhoneOp));
        Assert.Equal("#/components/schemas/VerifyCustomerAccountPhoneRequest",
            verifyAccountPhoneOp.GetProperty("requestBody").GetProperty("content").GetProperty("application/json").GetProperty("schema").GetProperty("$ref").GetString());
        Assert.Equal("#/components/schemas/CustomerDetailView",
            verifyAccountPhoneOp.GetProperty("responses").GetProperty("200").GetProperty("content").GetProperty("application/json").GetProperty("schema").GetProperty("$ref").GetString());
        foreach (var status in new[] { "400", "401", "403", "404", "409", "415", "422" })
            Assert.True(verifyAccountPhoneOp.GetProperty("responses").TryGetProperty(status, out _));
        Assert.True(paths.TryGetProperty("/api/v1/admin/customers/{id}/orders", out _));
        Assert.True(paths.TryGetProperty("/api/v1/admin/customers/{id}/consents", out var customerConsentsPath));
        Assert.True(customerConsentsPath.TryGetProperty("put", out _));
        Assert.True(paths.TryGetProperty("/api/v1/admin/customers/{id}/merge", out var customerMergePath));
        Assert.True(customerMergePath.TryGetProperty("post", out _));
        Assert.True(paths.TryGetProperty("/api/v1/admin/customers/{id}/erase", out var customerErasePath));
        Assert.True(customerErasePath.TryGetProperty("post", out _));
        Assert.True(paths.TryGetProperty("/api/v1/admin/customers/{id}/export", out var customerExportPath));
        Assert.True(customerExportPath.TryGetProperty("get", out var customerExportOp));
        Assert.True(customerExportOp.GetProperty("responses").GetProperty("200").GetProperty("content").TryGetProperty("application/json", out _));
        Assert.True(paths.TryGetProperty("/api/v1/admin/customers/{id}/interests", out var customerInterestsPath));
        Assert.True(customerInterestsPath.TryGetProperty("post", out var createInterestOp));
        Assert.False(createInterestOp.GetProperty("responses").TryGetProperty("200", out _));
        Assert.Equal("#/components/schemas/CustomerInterestView",
            createInterestOp.GetProperty("responses").GetProperty("201").GetProperty("content").GetProperty("application/json").GetProperty("schema").GetProperty("$ref").GetString());
        Assert.True(paths.TryGetProperty("/api/v1/admin/customers/{id}/interests/{iid}", out var customerInterestItemPath));
        Assert.True(customerInterestItemPath.TryGetProperty("delete", out var deleteInterestOp));
        Assert.True(deleteInterestOp.GetProperty("responses").TryGetProperty("204", out _));
        Assert.True(paths.TryGetProperty("/api/v1/admin/customers/{id}/interactions", out var interactionsPath));
        Assert.True(paths.TryGetProperty("/api/v1/admin/customers/{id}/interactions/{iid}", out var interactionItemPath));
        Assert.True(paths.TryGetProperty("/api/v1/admin/customers/{id}/interactions/{iid}/complete-follow-up", out var completeFollowUpPath));
        Assert.True(paths.TryGetProperty("/api/v1/admin/follow-ups", out var followUpsPath));
        Assert.True(paths.TryGetProperty("/api/v1/admin/customers/{id}/campaigns", out var customerCampaignsPath));
        Assert.True(customerCampaignsPath.TryGetProperty("get", out var customerCampaignsOp));
        Assert.Equal("#/components/schemas/CatalogPageOfCustomerCampaignHistoryItemView",
            customerCampaignsOp.GetProperty("responses").GetProperty("200").GetProperty("content")
                .GetProperty("application/json").GetProperty("schema").GetProperty("$ref").GetString());
        Assert.True(interactionsPath.TryGetProperty("get", out _));
        Assert.True(interactionsPath.TryGetProperty("post", out _));
        Assert.True(interactionItemPath.TryGetProperty("patch", out _));
        Assert.True(completeFollowUpPath.TryGetProperty("post", out _));
        var followUpParams = followUpsPath.GetProperty("get").GetProperty("parameters")
            .EnumerateArray().ToDictionary(x => x.GetProperty("name").GetString()!);
        OpenApiContractFixture.AssertOpenApiEnum(followUpParams["due"].GetProperty("schema"), "today", "overdue", "week");
        Assert.True(paths.TryGetProperty("/api/v1/admin/customers/{id}/tags", out _));
        Assert.True(paths.TryGetProperty("/api/v1/admin/customers/{id}/addresses", out _));
        Assert.True(paths.TryGetProperty("/api/v1/admin/customers/{id}/addresses/{aid}", out _));
        Assert.True(paths.TryGetProperty("/api/v1/admin/tags", out _));
        Assert.True(paths.TryGetProperty("/api/v1/admin/tags/{id}", out _));
        var customerListParams = customersPath.GetProperty("get").GetProperty("parameters")
            .EnumerateArray().ToDictionary(x => x.GetProperty("name").GetString()!);
        OpenApiContractFixture.AssertOpenApiEnum(customerListParams["group"].GetProperty("schema"), "retail", "wholesale", "reseller");
        OpenApiContractFixture.AssertOpenApiEnum(customerListParams["contactStatus"].GetProperty("schema"), "active", "do_not_contact", "erased");

        foreach (var name in new[] { "CustomerSummaryView", "CustomerDetailView", "CustomerAccountSummaryView", "CustomerOrderSummaryView", "CustomerImportResult", "CustomerImportSummary", "CustomerImportRow", "CustomerInteractionView", "FollowUpItemView" })
        {
            var props = schemas.GetProperty(name).GetProperty("properties");
            Assert.All(props.EnumerateObject(), prop =>
            {
                Assert.DoesNotContain("cost", prop.Name, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain("profit", prop.Name, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain("password", prop.Name, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain("securityStamp", prop.Name, StringComparison.OrdinalIgnoreCase);
            });
        }

        var createInteractionSchema = schemas.GetProperty("CreateCustomerInteractionRequest");
        Assert.False(createInteractionSchema.GetProperty("additionalProperties").GetBoolean());
        Assert.False(createInteractionSchema.GetProperty("properties").TryGetProperty("campaignId", out _));
        OpenApiContractFixture.AssertOpenApiEnum(createInteractionSchema.GetProperty("properties").GetProperty("channel"),
            "zalo_personal", "zalo_oa", "phone", "facebook", "in_person", "email", "web", "other");
        OpenApiContractFixture.AssertOpenApiEnum(createInteractionSchema.GetProperty("properties").GetProperty("kind"),
            "inquiry", "consultation", "quote", "follow_up", "complaint", "note");
        var patchInteractionSchema = schemas.GetProperty("PatchCustomerInteractionRequest");
        Assert.False(patchInteractionSchema.GetProperty("additionalProperties").GetBoolean());
        Assert.False(patchInteractionSchema.GetProperty("properties").TryGetProperty("campaignId", out _));
        Assert.False(patchInteractionSchema.GetProperty("properties").TryGetProperty("followUpDoneAt", out _));
        Assert.False(patchInteractionSchema.GetProperty("properties").TryGetProperty("followUpResult", out _));
        OpenApiContractFixture.AssertOpenApiEnum(patchInteractionSchema.GetProperty("properties").GetProperty("kind"),
            "inquiry", "consultation", "quote", "follow_up", "complaint", "note");
        OpenApiContractFixture.AssertOpenApiEnum(schemas.GetProperty("CustomerInteractionView").GetProperty("properties").GetProperty("kind"),
            "inquiry", "consultation", "quote", "follow_up", "complaint", "note", "campaign_message");
        OpenApiContractFixture.AssertOpenApiEnum(schemas.GetProperty("FollowUpItemView").GetProperty("properties").GetProperty("kind"),
            "inquiry", "consultation", "quote", "follow_up", "complaint", "note", "campaign_message");
        OpenApiContractFixture.AssertOpenApiEnum(schemas.GetProperty("FollowUpItemView").GetProperty("properties").GetProperty("customerContactStatus"),
            "active", "do_not_contact");
        OpenApiContractFixture.AssertOpenApiEnum(schemas.GetProperty("CustomerDetailView").GetProperty("properties").GetProperty("customerGroup"), "retail", "wholesale", "reseller");
        OpenApiContractFixture.AssertOpenApiEnum(schemas.GetProperty("CustomerDetailView").GetProperty("properties").GetProperty("origin"), "legacy_import", "web", "admin");
        OpenApiContractFixture.AssertOpenApiEnum(schemas.GetProperty("CustomerDetailView").GetProperty("properties").GetProperty("contactStatus"), "active", "do_not_contact", "erased");

        var importPost = customerImportPath.GetProperty("post");
        var importDryRun = importPost.GetProperty("parameters").EnumerateArray().Single(x => x.GetProperty("name").GetString() == "dryRun");
        Assert.Equal("query", importDryRun.GetProperty("in").GetString());
        Assert.True(importDryRun.GetProperty("required").GetBoolean());
        Assert.Equal("boolean", importDryRun.GetProperty("schema").GetProperty("type").GetString());
        var importFile = importPost.GetProperty("requestBody").GetProperty("content").GetProperty("multipart/form-data")
            .GetProperty("schema").GetProperty("properties").GetProperty("file");
        Assert.Equal("string", importFile.GetProperty("type").GetString());
        Assert.Equal("binary", importFile.GetProperty("format").GetString());
        OpenApiContractFixture.AssertOpenApiEnum(schemas.GetProperty("CustomerImportRow").GetProperty("properties").GetProperty("status"),
            "imported", "would_import", "skipped", "error");
        OpenApiContractFixture.AssertOpenApiEnum(schemas.GetProperty("CustomerImportRow").GetProperty("properties").GetProperty("reasonCode"),
            "imported", "would_import", "duplicate_in_file", "existing_phone_skipped",
            "missing_full_name", "invalid_full_name", "missing_contact", "invalid_phone",
            "invalid_zalo_name", "invalid_customer_group", "invalid_tag", "invalid_note", "invalid_had_purchase");
        var importWarnings = schemas.GetProperty("CustomerImportRow").GetProperty("properties").GetProperty("warnings");
        Assert.Equal("array", importWarnings.GetProperty("type").GetString());
        OpenApiContractFixture.AssertOpenApiEnum(importWarnings.GetProperty("items"),
            "zalo_only_reimport_risk", "possible_duplicate_zalo_customer");

        var importSummarySchema = schemas.GetProperty("CustomerImportSummary");
        var importSummaryProps = importSummarySchema.GetProperty("properties");
        var importSummaryRequired = importSummarySchema.GetProperty("required").EnumerateArray().Select(x => x.GetString()).ToHashSet(StringComparer.Ordinal);
        Assert.Contains("committed", importSummaryRequired);
        Assert.Contains("newTags", importSummaryRequired);
        Assert.Equal("boolean", importSummaryProps.GetProperty("committed").GetProperty("type").GetString());
        var importNewTags = importSummaryProps.GetProperty("newTags");
        Assert.Equal("array", importNewTags.GetProperty("type").GetString());
        Assert.Equal("string", importNewTags.GetProperty("items").GetProperty("type").GetString());

        // P2-12 Customer Privacy schemas (consents, merge, erase, export)
        foreach (var name in new[] { "PutCustomerConsentRequest", "MergeCustomersRequest", "EraseCustomerRequest" })
            Assert.False(schemas.GetProperty(name).GetProperty("additionalProperties").GetBoolean());

        var putConsentSchema = schemas.GetProperty("PutCustomerConsentRequest");
        OpenApiContractFixture.AssertOpenApiEnum(putConsentSchema.GetProperty("properties").GetProperty("channel"), "zalo_personal", "zalo_oa", "sms", "email", "phone");
        OpenApiContractFixture.AssertOpenApiEnum(putConsentSchema.GetProperty("properties").GetProperty("purpose"), "marketing_new_products", "marketing_promotions", "customer_care");
        OpenApiContractFixture.AssertOpenApiEnum(putConsentSchema.GetProperty("properties").GetProperty("status"), "granted", "revoked");
        var putConsentRequired = putConsentSchema.GetProperty("required").EnumerateArray().Select(x => x.GetString()).ToHashSet(StringComparer.Ordinal);
        Assert.DoesNotContain("rowVersion", putConsentRequired);

        var mergeRequired = schemas.GetProperty("MergeCustomersRequest").GetProperty("required").EnumerateArray().Select(x => x.GetString()).ToHashSet(StringComparer.Ordinal);
        Assert.Contains("mergeCustomerId", mergeRequired);
        Assert.DoesNotContain("rowVersion", mergeRequired);
        Assert.DoesNotContain("mergeRowVersion", mergeRequired);

        var eraseSchema = schemas.GetProperty("EraseCustomerRequest");
        OpenApiContractFixture.AssertOpenApiEnum(eraseSchema.GetProperty("properties").GetProperty("requestChannel"),
            "zalo_personal", "zalo_oa", "phone", "facebook", "in_person", "email", "web", "account", "other");
        var eraseRequired = eraseSchema.GetProperty("required").EnumerateArray().Select(x => x.GetString()).ToHashSet(StringComparer.Ordinal);
        Assert.DoesNotContain("rowVersion", eraseRequired);

        OpenApiContractFixture.AssertOpenApiEnum(schemas.GetProperty("CustomerConsentItemView").GetProperty("properties").GetProperty("source"),
            "checkout", "account", "staff", "import", "link");
        OpenApiContractFixture.AssertOpenApiEnum(schemas.GetProperty("CustomerEraseResult").GetProperty("properties").GetProperty("contactStatus"), "erased");
        Assert.Equal("integer", schemas.GetProperty("CustomerEraseResult").GetProperty("properties").GetProperty("anonymizedOrdersCount").GetProperty("type").GetString());
        Assert.Equal("integer", schemas.GetProperty("CustomerEraseResult").GetProperty("properties").GetProperty("scrubbedMergedStubsCount").GetProperty("type").GetString());
        Assert.Equal("integer", schemas.GetProperty("CustomerExportProfileView").GetProperty("properties").GetProperty("lifetimeValueVnd").GetProperty("type").GetString());
        Assert.Equal("integer", schemas.GetProperty("CustomerExportOrderView").GetProperty("properties").GetProperty("totalVnd").GetProperty("type").GetString());
        Assert.Equal("integer", schemas.GetProperty("CustomerExportOrderLineView").GetProperty("properties").GetProperty("unitPriceVnd").GetProperty("type").GetString());

        // ASSUMPTION-P212-02 = A / BR-CRM-13: ZERO secrets, costs, profit, priceOverrideReason, or internalNote anywhere in CustomerDataExportView tree
        foreach (var exportSchemaName in new[]
        {
            "CustomerDataExportView",
            "CustomerExportProfileView",
            "CustomerExportAccountView",
            "CustomerExportLoginView",
            "CustomerExportInteractionView",
            "CustomerExportDataRequestView",
            "CustomerExportOrderView",
            "CustomerExportOrderLineView",
            "CustomerConsentItemView",
            "CustomerInterestView",
            "CustomerTagView",
            "CustomerAddressView"
        })
        {
            var props = schemas.GetProperty(exportSchemaName).GetProperty("properties");
            Assert.All(props.EnumerateObject(), prop =>
            {
                Assert.DoesNotContain("cost", prop.Name, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain("profit", prop.Name, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain("password", prop.Name, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain("securityStamp", prop.Name, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain("providerKey", prop.Name, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain("priceOverrideReason", prop.Name, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain("internalNote", prop.Name, StringComparison.OrdinalIgnoreCase);
            });
        }

        // P2-11 Customer Interest schemas (manual POST/DELETE)
        foreach (var name in new[] { "CreateCustomerInterestRequest", "DeleteCustomerInterestRequest", "VerifyCustomerAccountPhoneRequest" })
            Assert.False(schemas.GetProperty(name).GetProperty("additionalProperties").GetBoolean());

        // P3-05 Admin Verify Account Phone schema (BR-IAM-04 b / GAP-P305-03)
        var verifyPhoneSchema = schemas.GetProperty("VerifyCustomerAccountPhoneRequest");
        var verifyPhoneRequired = verifyPhoneSchema.GetProperty("required").EnumerateArray().Select(x => x.GetString()).ToHashSet(StringComparer.Ordinal);
        Assert.Contains("note", verifyPhoneRequired);
        Assert.DoesNotContain("rowVersion", verifyPhoneRequired);
        Assert.True(verifyPhoneSchema.GetProperty("properties").TryGetProperty("note", out _));
        Assert.True(verifyPhoneSchema.GetProperty("properties").TryGetProperty("rowVersion", out _));

        var createInterestSchema = schemas.GetProperty("CreateCustomerInterestRequest");
        OpenApiContractFixture.AssertOpenApiEnum(createInterestSchema.GetProperty("properties").GetProperty("interestType"),
            "material", "artisan", "product_type", "category", "price_band");
        OpenApiContractFixture.AssertPriceBandSchema(createInterestSchema.GetProperty("properties").GetProperty("priceBand"));
        var createInterestRequired = createInterestSchema.GetProperty("required").EnumerateArray().Select(x => x.GetString()).ToHashSet(StringComparer.Ordinal);
        Assert.Contains("interestType", createInterestRequired);
        Assert.DoesNotContain("rowVersion", createInterestRequired);

        var interestViewProps = schemas.GetProperty("CustomerInterestView").GetProperty("properties");
        OpenApiContractFixture.AssertOpenApiEnum(interestViewProps.GetProperty("interestType"),
            "material", "artisan", "product_type", "category", "price_band");
        OpenApiContractFixture.AssertPriceBandSchema(interestViewProps.GetProperty("priceBand"));
        OpenApiContractFixture.AssertOpenApiEnum(interestViewProps.GetProperty("source"), "order", "manual");
        Assert.Equal("integer", interestViewProps.GetProperty("score").GetProperty("type").GetString());
    }
}
