using System.Net;
using System.Diagnostics;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;

namespace TeaPremium.IntegrationTests;

public sealed class OpenApiTests
{
    private static readonly string[] PublicSettingsFields = ["paymentMethodsEnabled", "shippingFlatFeeVnd", "shippingFreeThresholdVnd", "site"];
    private static readonly string[] JsonTypes = ["array", "boolean", "null", "number", "object", "string"];
    private static readonly string[] CodSettlementRequestProperties = ["carrierName", "feeVnd", "paymentIds", "reference", "settledAt"];

    [Fact]
    public async Task StorePublishesSixteenReadOperations()
    {
        await using var factory = new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
            builder.UseEnvironment("CI").UseSetting("ConnectionStrings:Default", ""));
        using var client = factory.CreateClient();
        using var document = JsonDocument.Parse(await client.GetStringAsync("/openapi/v1.json"));
        var paths = document.RootElement.GetProperty("paths");
        var store = paths.EnumerateObject().Where(p => p.Name.StartsWith("/api/v1/store/", StringComparison.Ordinal)).ToArray();
        Assert.Equal(16, store.Length);
        Assert.False(paths.TryGetProperty("/health/live", out _));
        Assert.False(paths.TryGetProperty("/health/ready", out _));
        var settings = paths.GetProperty("/api/v1/store/settings").GetProperty("get");
        Assert.Equal("#/components/schemas/PublicSettings", settings.GetProperty("responses").GetProperty("200")
            .GetProperty("content").GetProperty("application/json").GetProperty("schema").GetProperty("$ref").GetString());
        var storeSchemas = document.RootElement.GetProperty("components").GetProperty("schemas");
        Assert.Equal(PublicSettingsFields,
            storeSchemas.GetProperty("PublicSettings").GetProperty("properties").EnumerateObject().Select(x => x.Name).Order().ToArray());
        Assert.All(store, path => Assert.Equal("get", Assert.Single(path.Value.EnumerateObject()).Name));
        Assert.True(paths.TryGetProperty("/api/v1/store/provinces", out var storeProvincesPath));
        Assert.True(storeProvincesPath.TryGetProperty("get", out _));
        Assert.True(paths.TryGetProperty("/api/v1/store/provinces/{code}/wards", out var storeWardsPath));
        Assert.True(storeWardsPath.TryGetProperty("get", out _));
        Assert.True(paths.TryGetProperty("/api/v1/admin/inventory", out _));
        Assert.True(paths.TryGetProperty("/api/v1/admin/inventory/alerts", out var alertsPath));
        Assert.True(paths.TryGetProperty("/api/v1/admin/inventory/opening-import", out _));
        var totalOperations = paths.EnumerateObject().Sum(p => p.Value.EnumerateObject()
            .Count(o => o.Name is "get" or "post" or "patch" or "put" or "delete"));
        Assert.Equal(181, totalOperations);
        Assert.True(paths.TryGetProperty("/api/v1/admin/dashboard", out var dashboardPath));
        var dashboardGet = Assert.Single(dashboardPath.EnumerateObject());
        Assert.Equal("get", dashboardGet.Name);
        var dashboardResponses = dashboardGet.Value.GetProperty("responses");
        Assert.Equal("#/components/schemas/DashboardView", dashboardResponses.GetProperty("200")
            .GetProperty("content").GetProperty("application/json").GetProperty("schema").GetProperty("$ref").GetString());
        Assert.True(dashboardResponses.TryGetProperty("401", out _));
        Assert.True(dashboardResponses.TryGetProperty("403", out _));
        var articlePatch = paths.GetProperty("/api/v1/admin/articles/{id}").GetProperty("patch").GetProperty("requestBody");
        Assert.True(articlePatch.GetProperty("required").GetBoolean());
        Assert.Equal("#/components/schemas/ArticlePatch", articlePatch.GetProperty("content").GetProperty("application/json")
            .GetProperty("schema").GetProperty("$ref").GetString());
        Assert.True(paths.GetProperty("/api/v1/store/redirects").TryGetProperty("get", out _));
        string[] replayPaths =
        [
            "/api/v1/admin/cod-settlements",
            "/api/v1/admin/orders",
            "/api/v1/admin/orders/{id}/payments",
            "/api/v1/admin/orders/{id}/refunds",
            "/api/v1/admin/orders/{id}/reorder",
            "/api/v1/admin/receipts/{id}/post",
            "/api/v1/admin/returns"
        ];
        var documentedReplayPaths = new List<string>();
        foreach (var endpoint in paths.EnumerateObject())
        {
            foreach (var operation in endpoint.Value.EnumerateObject())
            {
                if (!operation.Value.TryGetProperty("parameters", out var operationParameters)) continue;
                var modes = operationParameters.EnumerateArray().Where(p => p.GetProperty("name").GetString() == "Idempotency-Mode").ToArray();
                if (modes.Length == 0) continue;
                var mode = Assert.Single(modes);
                Assert.Equal("post", operation.Name);
                Assert.Equal("header", mode.GetProperty("in").GetString());
                Assert.False(mode.TryGetProperty("required", out var required) && required.GetBoolean());
                Assert.Equal("replay-only", Assert.Single(mode.GetProperty("schema").GetProperty("enum").EnumerateArray()).GetString());
                Assert.Contains("idempotency_reconciliation_required", operation.Value.GetProperty("responses").GetProperty("409")
                    .GetProperty("description").GetString());
                documentedReplayPaths.Add(endpoint.Name);
            }
        }
        Assert.Equal(replayPaths, documentedReplayPaths.Order(StringComparer.Ordinal));
        Assert.True(paths.GetProperty("/api/v1/admin/returns").TryGetProperty("get", out _));
        Assert.True(paths.GetProperty("/api/v1/admin/returns/{id}").TryGetProperty("get", out _));
        foreach (var path in new[] { "", "/{id}/approve", "/{id}/reject", "/{id}/receive-goods", "/{id}/resolve", "/{id}/shipments" })
        {
            var mutation = paths.GetProperty("/api/v1/admin/returns" + path).GetProperty("post");
            var returnParameters = mutation.GetProperty("parameters").EnumerateArray().ToArray();
            Assert.Contains(returnParameters, p => p.GetProperty("name").GetString() == "X-CSRF-TOKEN" && p.GetProperty("required").GetBoolean());
            if (path == "")
            {
                Assert.Contains(returnParameters, p => p.GetProperty("name").GetString() == "Idempotency-Key" && p.GetProperty("required").GetBoolean());
                var responses = mutation.GetProperty("responses");
                Assert.False(responses.TryGetProperty("200", out _));
                var created = responses.GetProperty("201");
                Assert.True(created.GetProperty("headers").GetProperty("Location").GetProperty("required").GetBoolean());
                Assert.Equal("#/components/schemas/ReturnSummary", created.GetProperty("content")
                    .GetProperty("application/json").GetProperty("schema").GetProperty("$ref").GetString());
                foreach (var code in new[] { "400", "401", "403", "404", "409", "415", "422" })
                    Assert.True(responses.TryGetProperty(code, out _), code);
            }
            else
            {
                Assert.DoesNotContain(returnParameters, p => p.GetProperty("name").GetString() == "Idempotency-Key");
            }
            Assert.True(mutation.GetProperty("requestBody").GetProperty("required").GetBoolean());
        }
        Assert.True(paths.TryGetProperty("/api/v1/admin/orders", out var adminOrdersPath));
        Assert.True(adminOrdersPath.TryGetProperty("get", out var listOrdersOp));
        Assert.True(adminOrdersPath.TryGetProperty("post", out var createOrderOp));
        Assert.True(paths.TryGetProperty("/api/v1/admin/orders/{id}", out var adminOrderItemPath));
        Assert.True(adminOrderItemPath.TryGetProperty("get", out _));
        Assert.True(adminOrderItemPath.TryGetProperty("patch", out _));
        Assert.True(paths.TryGetProperty("/api/v1/admin/orders/{id}/confirm", out var confirmOrderPath));
        Assert.True(confirmOrderPath.TryGetProperty("post", out _));
        Assert.True(paths.TryGetProperty("/api/v1/admin/orders/{id}/cancel", out var cancelOrderPath));
        Assert.True(cancelOrderPath.TryGetProperty("post", out _));
        Assert.True(paths.TryGetProperty("/api/v1/admin/orders/{id}/reorder", out var reorderOrderPath));
        Assert.True(reorderOrderPath.TryGetProperty("post", out var reorderOrderOp));
        Assert.Contains(reorderOrderOp.GetProperty("parameters").EnumerateArray(), parameter =>
            parameter.GetProperty("name").GetString() == "Idempotency-Key" && parameter.GetProperty("required").GetBoolean());
        var reorderResponses = reorderOrderOp.GetProperty("responses");
        Assert.False(reorderResponses.TryGetProperty("200", out _));
        var reorderCreated = reorderResponses.GetProperty("201");
        Assert.Equal("#/components/schemas/AdminOrderCreatedView", reorderCreated.GetProperty("content")
            .GetProperty("application/json").GetProperty("schema").GetProperty("$ref").GetString());
        Assert.True(reorderCreated.GetProperty("headers").GetProperty("Location").GetProperty("required").GetBoolean());
        Assert.True(paths.GetProperty("/api/v1/admin/audit").TryGetProperty("get", out _));
        foreach (var root in new[] { "/api/v1/admin/orders", "/api/v1/admin/customers" })
        {
            Assert.DoesNotContain(paths.GetProperty(root).GetProperty("get").GetProperty("parameters").EnumerateArray(),
                parameter => parameter.GetProperty("name").GetString() == "q");
            var search = paths.GetProperty(root + "/search").GetProperty("post");
            Assert.True(search.GetProperty("requestBody").GetProperty("required").GetBoolean());
        }
        Assert.True(paths.TryGetProperty("/api/v1/admin/orders/{id}/packing-slip", out var packingSlipPath));
        Assert.True(packingSlipPath.TryGetProperty("get", out var packingSlipOp));
        Assert.True(packingSlipOp.GetProperty("responses").GetProperty("200").GetProperty("content").TryGetProperty("text/html", out _));
        // O6a = A: extend-payment stays in P3-03 (07-roadmap.md:125), MUST NOT exist in P2-06.
        Assert.False(paths.TryGetProperty("/api/v1/admin/orders/{id}/extend-payment", out _));
        Assert.Contains(createOrderOp.GetProperty("parameters").EnumerateArray(),
            x => x.GetProperty("name").GetString() == "Idempotency-Key"
                && x.GetProperty("in").GetString() == "header"
                && x.GetProperty("required").GetBoolean());
        var listOrderParams = listOrdersOp.GetProperty("parameters").EnumerateArray()
            .ToDictionary(x => x.GetProperty("name").GetString()!);
        AssertOpenApiEnum(listOrderParams["flag"].GetProperty("schema"), "needs_refund", "overpaid", "expiring");
        AssertOpenApiEnum(listOrderParams["sort"].GetProperty("schema"),
            "placedAt:desc", "placedAt:asc", "totalVnd:desc", "totalVnd:asc", "deliveredAt:desc", "deliveredAt:asc");
        AssertOpenApiEnum(listOrderParams["origin"].GetProperty("schema"), "web", "admin");
        Assert.True(paths.TryGetProperty("/api/v1/admin/orders/{id}/shipments", out var createShipmentPath));
        Assert.True(createShipmentPath.TryGetProperty("post", out _));
        Assert.True(paths.TryGetProperty("/api/v1/admin/shipments/{id}", out var patchShipmentPath));
        Assert.True(patchShipmentPath.TryGetProperty("patch", out _));
        Assert.True(paths.TryGetProperty("/api/v1/admin/shipments/{id}/events", out var shipmentEventsPath));
        Assert.True(shipmentEventsPath.TryGetProperty("post", out _));
        Assert.True(paths.TryGetProperty("/api/v1/admin/orders/{id}/payments", out var recordPaymentPath));
        Assert.True(paths.TryGetProperty("/api/v1/admin/payments/{id}/void", out _));
        Assert.True(paths.TryGetProperty("/api/v1/admin/payments/awaiting", out var awaitingPaymentsPath));
        Assert.True(paths.TryGetProperty("/api/v1/admin/orders/{id}/refunds", out var createRefundPath));
        // P2-09 (ASSUMPTION-P209-02 = A): ONLY POST /api/v1/admin/cod-settlements [idem] (no GET route, 201 only).
        Assert.True(paths.TryGetProperty("/api/v1/admin/cod-settlements", out var codSettlementPath));
        Assert.True(codSettlementPath.TryGetProperty("post", out var createCodSettlementOp));
        Assert.False(codSettlementPath.TryGetProperty("get", out _));
        Assert.Contains(createCodSettlementOp.GetProperty("parameters").EnumerateArray(),
            x => x.GetProperty("name").GetString() == "Idempotency-Key"
                && x.GetProperty("in").GetString() == "header"
                && x.GetProperty("required").GetBoolean());
        var codSettlementResponses = createCodSettlementOp.GetProperty("responses");
        Assert.False(codSettlementResponses.TryGetProperty("200", out _));
        Assert.Equal("#/components/schemas/CodSettlementCreatedView",
            codSettlementResponses.GetProperty("201").GetProperty("content").GetProperty("application/json").GetProperty("schema").GetProperty("$ref").GetString());
        Assert.Contains(recordPaymentPath.GetProperty("post").GetProperty("parameters").EnumerateArray(),
            x => x.GetProperty("name").GetString() == "Idempotency-Key"
                && x.GetProperty("in").GetString() == "header"
                && x.GetProperty("required").GetBoolean());
        Assert.Contains(createRefundPath.GetProperty("post").GetProperty("parameters").EnumerateArray(),
            x => x.GetProperty("name").GetString() == "Idempotency-Key"
                && x.GetProperty("in").GetString() == "header"
                && x.GetProperty("required").GetBoolean());
        var awaitingParams = awaitingPaymentsPath.GetProperty("get").GetProperty("parameters")
            .EnumerateArray().ToDictionary(x => x.GetProperty("name").GetString()!);
        Assert.True(awaitingParams["type"].GetProperty("required").GetBoolean());
        AssertOpenApiEnum(awaitingParams["type"].GetProperty("schema"), "bank_transfer", "cod");
        Assert.True(paths.TryGetProperty("/api/v1/admin/customers", out var customersPath));
        Assert.True(paths.TryGetProperty("/api/v1/admin/customers/import", out var customerImportPath));
        Assert.True(paths.TryGetProperty("/api/v1/admin/customers/{id}", out _));
        Assert.True(paths.TryGetProperty("/api/v1/admin/customers/{id}/correct-identity", out _));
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
        Assert.False(paths.TryGetProperty("/api/v1/admin/customers/{id}/campaigns", out _));
        Assert.True(interactionsPath.TryGetProperty("get", out _));
        Assert.True(interactionsPath.TryGetProperty("post", out _));
        Assert.True(interactionItemPath.TryGetProperty("patch", out _));
        Assert.True(completeFollowUpPath.TryGetProperty("post", out _));
        var followUpParams = followUpsPath.GetProperty("get").GetProperty("parameters")
            .EnumerateArray().ToDictionary(x => x.GetProperty("name").GetString()!);
        AssertOpenApiEnum(followUpParams["due"].GetProperty("schema"), "today", "overdue", "week");
        Assert.True(paths.TryGetProperty("/api/v1/admin/customers/{id}/tags", out _));
        Assert.True(paths.TryGetProperty("/api/v1/admin/customers/{id}/addresses", out _));
        Assert.True(paths.TryGetProperty("/api/v1/admin/customers/{id}/addresses/{aid}", out _));
        Assert.True(paths.TryGetProperty("/api/v1/admin/tags", out _));
        Assert.True(paths.TryGetProperty("/api/v1/admin/tags/{id}", out _));
        var customerListParams = customersPath.GetProperty("get").GetProperty("parameters")
            .EnumerateArray().ToDictionary(x => x.GetProperty("name").GetString()!);
        AssertOpenApiEnum(customerListParams["group"].GetProperty("schema"), "retail", "wholesale", "reseller");
        AssertOpenApiEnum(customerListParams["contactStatus"].GetProperty("schema"), "active", "do_not_contact", "erased");
        var alertsGet = Assert.Single(alertsPath.EnumerateObject());
        Assert.Equal("get", alertsGet.Name);
        Assert.Contains(alertsGet.Value.GetProperty("parameters").EnumerateArray(),
            x => x.GetProperty("name").GetString() == "limit" && x.GetProperty("in").GetString() == "query");

        var parameters = paths.GetProperty("/api/v1/store/products").GetProperty("get")
            .GetProperty("parameters").EnumerateArray().ToDictionary(x => x.GetProperty("name").GetString()!);
        AssertOpenApiEnum(parameters["sort"].GetProperty("schema"), "newest", "price_asc", "price_desc");
        var attributes = parameters["attributes"];
        Assert.Equal("query", attributes.GetProperty("in").GetString());
        // form and explode=true are the OpenAPI defaults for a query parameter.
        if (attributes.TryGetProperty("style", out var style)) Assert.Equal("form", style.GetString());
        if (attributes.TryGetProperty("explode", out var explode)) Assert.True(explode.GetBoolean());
        var schema = attributes.GetProperty("schema");
        Assert.Equal("object", schema.GetProperty("type").GetString());
        Assert.False(schema.GetProperty("additionalProperties").GetBoolean());
        Assert.Equal("string", schema.GetProperty("patternProperties").GetProperty(@"^attr\.[a-z0-9_]{2,40}$").GetProperty("type").GetString());

        var schemas = document.RootElement.GetProperty("components").GetProperty("schemas");
        foreach (var name in new[] { "StoreProductCard", "StoreVariant" })
            AssertOpenApiEnum(schemas.GetProperty(name).GetProperty("properties").GetProperty("availability"), "in_stock", "out_of_stock", "sold");
        foreach (var name in new[] { "InventoryAlertsView", "LowStockAlertItem", "InventoryMismatchItem" })
        {
            var props = schemas.GetProperty(name).GetProperty("properties");
            Assert.All(props.EnumerateObject(), prop =>
                Assert.DoesNotContain("cost", prop.Name, StringComparison.OrdinalIgnoreCase));
        }

        // Dashboard schemas (P2-16 FR-FIN-08): explicit nullability for permission-gated sections & money fields, zero PII/cost/profit fields.
        var dashboardViewSchema = schemas.GetProperty("DashboardView");
        var dashboardViewProps = dashboardViewSchema.GetProperty("properties");
        var dashboardViewRequired = dashboardViewSchema.GetProperty("required").EnumerateArray().Select(x => x.GetString()).ToHashSet(StringComparer.Ordinal);
        foreach (var section in new[] { "orders", "payments", "inventory", "customerCare", "monthlyRevenue", "operations" })
        {
            Assert.Contains(section, dashboardViewRequired);
            var sectionProp = dashboardViewProps.GetProperty(section);
            Assert.True(sectionProp.TryGetProperty("oneOf", out var oneOf), $"DashboardView.{section} must be nullable via oneOf");
            Assert.Contains(oneOf.EnumerateArray(), branch => branch.TryGetProperty("type", out var t) && t.GetString() == "null");
        }
        var dashboardPaymentsProps = schemas.GetProperty("DashboardPaymentsSummary").GetProperty("properties");
        foreach (var moneyField in new[] { "unsettledCodAmountVnd", "awaitingBankTransferAmountVnd" })
        {
            var types = dashboardPaymentsProps.GetProperty(moneyField).GetProperty("type").EnumerateArray().Select(x => x.GetString()!).Order().ToArray();
            Assert.Equal(["integer", "null"], types);
        }
        foreach (var name in new[]
        {
            "DashboardView", "DashboardOrdersSummary", "DashboardPaymentsSummary", "DashboardInventorySummary",
            "DashboardCustomerCareSummary", "DashboardMonthlyRevenueSummary", "DashboardOperationsSummary"
        })
        {
            var props = schemas.GetProperty(name).GetProperty("properties");
            Assert.All(props.EnumerateObject(), prop =>
            {
                Assert.DoesNotContain("cost", prop.Name, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain("profit", prop.Name, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain("cogs", prop.Name, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain("phone", prop.Name, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain("email", prop.Name, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain("address", prop.Name, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain("password", prop.Name, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain("customerName", prop.Name, StringComparison.OrdinalIgnoreCase);
            });
        }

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
        AssertOpenApiEnum(createInteractionSchema.GetProperty("properties").GetProperty("channel"),
            "zalo_personal", "zalo_oa", "phone", "facebook", "in_person", "email", "web", "other");
        AssertOpenApiEnum(createInteractionSchema.GetProperty("properties").GetProperty("kind"),
            "inquiry", "consultation", "quote", "follow_up", "complaint", "note");
        var patchInteractionSchema = schemas.GetProperty("PatchCustomerInteractionRequest");
        Assert.False(patchInteractionSchema.GetProperty("additionalProperties").GetBoolean());
        Assert.False(patchInteractionSchema.GetProperty("properties").TryGetProperty("campaignId", out _));
        Assert.False(patchInteractionSchema.GetProperty("properties").TryGetProperty("followUpDoneAt", out _));
        Assert.False(patchInteractionSchema.GetProperty("properties").TryGetProperty("followUpResult", out _));
        AssertOpenApiEnum(patchInteractionSchema.GetProperty("properties").GetProperty("kind"),
            "inquiry", "consultation", "quote", "follow_up", "complaint", "note");
        AssertOpenApiEnum(schemas.GetProperty("CustomerInteractionView").GetProperty("properties").GetProperty("kind"),
            "inquiry", "consultation", "quote", "follow_up", "complaint", "note", "campaign_message");
        AssertOpenApiEnum(schemas.GetProperty("FollowUpItemView").GetProperty("properties").GetProperty("kind"),
            "inquiry", "consultation", "quote", "follow_up", "complaint", "note", "campaign_message");
        AssertOpenApiEnum(schemas.GetProperty("FollowUpItemView").GetProperty("properties").GetProperty("customerContactStatus"),
            "active", "do_not_contact");
        AssertOpenApiEnum(schemas.GetProperty("CustomerDetailView").GetProperty("properties").GetProperty("customerGroup"), "retail", "wholesale", "reseller");
        AssertOpenApiEnum(schemas.GetProperty("CustomerDetailView").GetProperty("properties").GetProperty("origin"), "legacy_import", "web", "admin");
        AssertOpenApiEnum(schemas.GetProperty("CustomerDetailView").GetProperty("properties").GetProperty("contactStatus"), "active", "do_not_contact", "erased");

        var importPost = customerImportPath.GetProperty("post");
        var importDryRun = importPost.GetProperty("parameters").EnumerateArray().Single(x => x.GetProperty("name").GetString() == "dryRun");
        Assert.Equal("query", importDryRun.GetProperty("in").GetString());
        Assert.True(importDryRun.GetProperty("required").GetBoolean());
        Assert.Equal("boolean", importDryRun.GetProperty("schema").GetProperty("type").GetString());
        var importFile = importPost.GetProperty("requestBody").GetProperty("content").GetProperty("multipart/form-data")
            .GetProperty("schema").GetProperty("properties").GetProperty("file");
        Assert.Equal("string", importFile.GetProperty("type").GetString());
        Assert.Equal("binary", importFile.GetProperty("format").GetString());
        AssertOpenApiEnum(schemas.GetProperty("CustomerImportRow").GetProperty("properties").GetProperty("status"),
            "imported", "would_import", "skipped", "error");
        AssertOpenApiEnum(schemas.GetProperty("CustomerImportRow").GetProperty("properties").GetProperty("reasonCode"),
            "imported", "would_import", "duplicate_in_file", "existing_phone_skipped",
            "missing_full_name", "invalid_full_name", "missing_contact", "invalid_phone",
            "invalid_zalo_name", "invalid_customer_group", "invalid_tag", "invalid_note", "invalid_had_purchase");
        var importWarnings = schemas.GetProperty("CustomerImportRow").GetProperty("properties").GetProperty("warnings");
        Assert.Equal("array", importWarnings.GetProperty("type").GetString());
        AssertOpenApiEnum(importWarnings.GetProperty("items"),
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

        foreach (var name in new[] { "PaymentRecordedView", "PaymentVoidedView", "RefundRecordedView", "AwaitingPaymentsPage", "AwaitingBankTransferItem", "AwaitingCodPaymentItem", "CodSettlementCreatedView", "CodSettlementPaymentItemView" })
        {
            var props = schemas.GetProperty(name).GetProperty("properties");
            Assert.All(props.EnumerateObject(), prop =>
            {
                Assert.DoesNotContain("cost", prop.Name, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain("profit", prop.Name, StringComparison.OrdinalIgnoreCase);
            });
        }
        var codReqSchema = schemas.GetProperty("CreateCodSettlementRequest");
        Assert.False(codReqSchema.GetProperty("additionalProperties").GetBoolean());
        var codReqRequired = codReqSchema.GetProperty("required").EnumerateArray().Select(x => x.GetString()).ToHashSet(StringComparer.Ordinal);
        Assert.Contains("carrierName", codReqRequired);
        Assert.Contains("settledAt", codReqRequired);
        Assert.Contains("paymentIds", codReqRequired);
        Assert.Contains("feeVnd", codReqRequired);
        Assert.DoesNotContain("reference", codReqRequired);
        var codReqProps = codReqSchema.GetProperty("properties");
        Assert.Equal(
            CodSettlementRequestProperties,
            codReqProps.EnumerateObject().Select(prop => prop.Name).Order(StringComparer.Ordinal).ToArray());
        Assert.Equal("integer", codReqProps.GetProperty("feeVnd").GetProperty("type").GetString());
        Assert.Equal(1, codReqProps.GetProperty("paymentIds").GetProperty("minItems").GetInt32());
        // NFR-04: CodSettlementCreatedView (cached in idempotency_keys) has 0 PII / untrusted free-text fields.
        var codResProps = schemas.GetProperty("CodSettlementCreatedView").GetProperty("properties");
        Assert.Equal(9, codResProps.EnumerateObject().Count());
        foreach (var omitted in new[] { "carrierName", "reference", "note" })
            Assert.False(codResProps.TryGetProperty(omitted, out _));
        Assert.Equal("integer", codResProps.GetProperty("grossCodVnd").GetProperty("type").GetString());
        Assert.Equal("integer", codResProps.GetProperty("feeVnd").GetProperty("type").GetString());
        Assert.Equal("integer", codResProps.GetProperty("netReceivedVnd").GetProperty("type").GetString());
        AssertOpenApiEnum(schemas.GetProperty("CodSettlementPaymentItemView").GetProperty("properties").GetProperty("paymentStatus"), "confirmed");
        AssertOpenApiEnum(schemas.GetProperty("RecordOrderPaymentRequest").GetProperty("properties").GetProperty("method"), "bank_transfer", "cash");
        AssertOpenApiEnum(schemas.GetProperty("CreateOrderRefundRequest").GetProperty("properties").GetProperty("kind"), "overpayment", "return", "cancellation", "adjustment");
        AssertOpenApiEnum(schemas.GetProperty("CreateOrderRefundRequest").GetProperty("properties").GetProperty("method"), "bank_transfer", "cash");
        Assert.Equal("integer", schemas.GetProperty("CreateOrderRefundRequest").GetProperty("properties").GetProperty("shippingAmountVnd").GetProperty("type").GetString());
        AssertOpenApiEnum(schemas.GetProperty("RefundRecordedView").GetProperty("properties").GetProperty("kind"), "overpayment", "return", "cancellation", "adjustment");
        Assert.Equal("integer", schemas.GetProperty("RefundRecordedView").GetProperty("properties").GetProperty("shippingAmountVnd").GetProperty("type").GetString());
        Assert.Equal("integer", schemas.GetProperty("AwaitingBankTransferItem").GetProperty("properties").GetProperty("effectivePaidVnd").GetProperty("type").GetString());
        AssertOpenApiEnum(schemas.GetProperty("PaymentVoidedView").GetProperty("properties").GetProperty("status"), "voided");

        var replacementRequest = schemas.GetProperty("CreateReplacementShipmentRequest");
        var replacementCost = replacementRequest.GetProperty("properties").GetProperty("shippingCostVnd");
        Assert.DoesNotContain(replacementRequest.GetProperty("required").EnumerateArray(), x => x.GetString() == "shippingCostVnd");
        var replacementCostTypes = replacementCost.GetProperty("type").EnumerateArray().Select(x => x.GetString()).ToArray();
        Assert.Equal(2, replacementCostTypes.Length);
        Assert.Contains("integer", replacementCostTypes);
        Assert.Contains("null", replacementCostTypes);
        Assert.False(replacementCost.TryGetProperty("pattern", out _));
        Assert.Equal("int64", replacementCost.GetProperty("format").GetString());
        Assert.Equal(0, replacementCost.GetProperty("minimum").GetInt64());

        var csrfSchema = schemas.GetProperty("CsrfResponse");
        var csrfActor = csrfSchema.GetProperty("properties").GetProperty("actorId");
        Assert.Equal("uuid", csrfActor.GetProperty("format").GetString());
        Assert.Contains("actorId", csrfSchema.GetProperty("required").EnumerateArray().Select(x => x.GetString()));
        foreach (var schemaName in new[] { "PatchShipmentRequest", "ShipmentDetailView" })
        {
            var versioned = schemas.GetProperty(schemaName);
            Assert.Contains("rowVersion", versioned.GetProperty("required").EnumerateArray().Select(x => x.GetString()));
            Assert.Equal("string", versioned.GetProperty("properties").GetProperty("rowVersion").GetProperty("type").GetString());
        }

        foreach (var name in new[] { "CreateOrderShipmentRequest", "PatchShipmentRequest", "RecordShipmentEventRequest" })
            Assert.False(schemas.GetProperty(name).GetProperty("additionalProperties").GetBoolean());
        AssertOpenApiEnum(
            schemas.GetProperty("RecordShipmentEventRequest").GetProperty("properties").GetProperty("status"),
            "picked_up", "in_transit", "delivered", "failed", "returned");
        AssertOpenApiEnum(
            schemas.GetProperty("ShipmentDetailView").GetProperty("properties").GetProperty("purpose"),
            "order", "replacement");
        AssertOpenApiEnum(
            schemas.GetProperty("ShipmentDetailView").GetProperty("properties").GetProperty("provider"),
            "manual", "ghn", "ghtk");
        AssertOpenApiEnum(
            schemas.GetProperty("ShipmentDetailView").GetProperty("properties").GetProperty("status"),
            "created", "picked_up", "in_transit", "delivered", "failed", "returned", "cancelled");
        AssertOpenApiEnum(
            schemas.GetProperty("ShipmentEventView").GetProperty("properties").GetProperty("source"),
            "manual", "webhook");
        foreach (var name in new[] { "ShipmentDetailView", "ShipmentEventView" })
        {
            var props = schemas.GetProperty(name).GetProperty("properties");
            Assert.All(props.EnumerateObject(), prop =>
            {
                Assert.DoesNotContain("unitCost", prop.Name, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain("avgCost", prop.Name, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain("profit", prop.Name, StringComparison.OrdinalIgnoreCase);
            });
        }

        // P2-06 Admin Orders & GAP-P214-01 Store Administrative schemas
        foreach (var name in new[] { "CreateAdminOrderRequest", "PatchAdminOrderRequest", "ConfirmAdminOrderRequest", "CancelAdminOrderRequest", "ReorderAdminOrderRequest" })
            Assert.False(schemas.GetProperty(name).GetProperty("additionalProperties").GetBoolean());

        // POST /api/v1/admin/orders has 201 (AdminOrderCreatedView) as sole 2xx response and NO phantom 200
        var adminOrdersPostResponses = paths.GetProperty("/api/v1/admin/orders").GetProperty("post").GetProperty("responses");
        Assert.False(adminOrdersPostResponses.TryGetProperty("200", out _));
        Assert.Equal("#/components/schemas/AdminOrderCreatedView",
            adminOrdersPostResponses.GetProperty("201").GetProperty("content").GetProperty("application/json").GetProperty("schema").GetProperty("$ref").GetString());

        // PatchAdminOrderRequest non-nullable vs nullable fields match runtime JsonDocument parser
        var patchOrderProps = schemas.GetProperty("PatchAdminOrderRequest").GetProperty("properties");
        Assert.Equal("string", patchOrderProps.GetProperty("rowVersion").GetProperty("type").GetString());
        Assert.Equal("array", patchOrderProps.GetProperty("lines").GetProperty("type").GetString());
        Assert.Equal("integer", patchOrderProps.GetProperty("discountVnd").GetProperty("type").GetString());
        Assert.Equal("object", patchOrderProps.GetProperty("shipping").GetProperty("type").GetString());
        foreach (var nullableField in new[] { "discountNote", "shippingFeeVnd", "internalNote" })
            Assert.Contains("null", patchOrderProps.GetProperty(nullableField).GetProperty("type").EnumerateArray().Select(x => x.GetString()));
        var patchShippingProps = patchOrderProps.GetProperty("shipping").GetProperty("properties");
        foreach (var nonNullShippingField in new[] { "receiverName", "receiverPhone", "provinceCode", "addressLine" })
            Assert.Equal("string", patchShippingProps.GetProperty(nonNullShippingField).GetProperty("type").GetString());
        foreach (var nullableShippingField in new[] { "wardCode", "wardNameText", "customerNote" })
            Assert.Contains("null", patchShippingProps.GetProperty(nullableShippingField).GetProperty("type").EnumerateArray().Select(x => x.GetString()));

        foreach (var name in new[] { "AdminOrderListItemView", "AdminOrderCreatedView", "StoreProvinceListView", "StoreWardListView", "AdministrativeProvinceItem", "AdministrativeWardItem" })
        {
            var props = schemas.GetProperty(name).GetProperty("properties");
            Assert.All(props.EnumerateObject(), prop =>
            {
                Assert.DoesNotContain("cost", prop.Name, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain("profit", prop.Name, StringComparison.OrdinalIgnoreCase);
            });
        }

        // AdminOrderCreatedView (stored in idempotency_keys) has 0 PII fields
        var createdOrderProps = schemas.GetProperty("AdminOrderCreatedView").GetProperty("properties");
        Assert.Equal(18, createdOrderProps.EnumerateObject().Count());
        foreach (var piiField in new[] { "contactName", "contactPhone", "contactEmail", "receiverName", "receiverPhone", "addressLine", "customerNote", "internalNote", "discountNote" })
            Assert.False(createdOrderProps.TryGetProperty(piiField, out _));

        // AdminOrderLineView.unitCostVnd is optional (omitted when actor lacks costs.read)
        var orderLineSchema = schemas.GetProperty("AdminOrderLineView");
        Assert.True(orderLineSchema.GetProperty("properties").TryGetProperty("unitCostVnd", out _));
        if (orderLineSchema.TryGetProperty("required", out var lineRequired))
            Assert.DoesNotContain("unitCostVnd", lineRequired.EnumerateArray().Select(x => x.GetString()));

        AssertOpenApiEnum(schemas.GetProperty("CreateAdminOrderRequest").GetProperty("properties").GetProperty("salesChannel"),
            "zalo_personal", "zalo_oa", "facebook", "phone", "in_person", "other");
        AssertOpenApiEnum(schemas.GetProperty("CreateAdminOrderRequest").GetProperty("properties").GetProperty("paymentMethod"),
            "cod", "bank_transfer");
        Assert.Equal("integer", schemas.GetProperty("AdministrativeProvinceItem").GetProperty("properties").GetProperty("sortOrder").GetProperty("type").GetString());

        // P2-12 Customer Privacy schemas (consents, merge, erase, export)
        foreach (var name in new[] { "PutCustomerConsentRequest", "MergeCustomersRequest", "EraseCustomerRequest" })
            Assert.False(schemas.GetProperty(name).GetProperty("additionalProperties").GetBoolean());

        var putConsentSchema = schemas.GetProperty("PutCustomerConsentRequest");
        AssertOpenApiEnum(putConsentSchema.GetProperty("properties").GetProperty("channel"), "zalo_personal", "zalo_oa", "sms", "email", "phone");
        AssertOpenApiEnum(putConsentSchema.GetProperty("properties").GetProperty("purpose"), "marketing_new_products", "marketing_promotions", "customer_care");
        AssertOpenApiEnum(putConsentSchema.GetProperty("properties").GetProperty("status"), "granted", "revoked");
        var putConsentRequired = putConsentSchema.GetProperty("required").EnumerateArray().Select(x => x.GetString()).ToHashSet(StringComparer.Ordinal);
        Assert.DoesNotContain("rowVersion", putConsentRequired);

        var mergeRequired = schemas.GetProperty("MergeCustomersRequest").GetProperty("required").EnumerateArray().Select(x => x.GetString()).ToHashSet(StringComparer.Ordinal);
        Assert.Contains("mergeCustomerId", mergeRequired);
        Assert.DoesNotContain("rowVersion", mergeRequired);
        Assert.DoesNotContain("mergeRowVersion", mergeRequired);

        var eraseSchema = schemas.GetProperty("EraseCustomerRequest");
        AssertOpenApiEnum(eraseSchema.GetProperty("properties").GetProperty("requestChannel"),
            "zalo_personal", "zalo_oa", "phone", "facebook", "in_person", "email", "web", "account", "other");
        var eraseRequired = eraseSchema.GetProperty("required").EnumerateArray().Select(x => x.GetString()).ToHashSet(StringComparer.Ordinal);
        Assert.DoesNotContain("rowVersion", eraseRequired);

        AssertOpenApiEnum(schemas.GetProperty("CustomerConsentItemView").GetProperty("properties").GetProperty("source"),
            "checkout", "account", "staff", "import", "link");
        AssertOpenApiEnum(schemas.GetProperty("CustomerEraseResult").GetProperty("properties").GetProperty("contactStatus"), "erased");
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
        foreach (var name in new[] { "CreateCustomerInterestRequest", "DeleteCustomerInterestRequest" })
            Assert.False(schemas.GetProperty(name).GetProperty("additionalProperties").GetBoolean());

        var createInterestSchema = schemas.GetProperty("CreateCustomerInterestRequest");
        AssertOpenApiEnum(createInterestSchema.GetProperty("properties").GetProperty("interestType"),
            "material", "artisan", "product_type", "category", "price_band");
        AssertPriceBandSchema(createInterestSchema.GetProperty("properties").GetProperty("priceBand"));
        var createInterestRequired = createInterestSchema.GetProperty("required").EnumerateArray().Select(x => x.GetString()).ToHashSet(StringComparer.Ordinal);
        Assert.Contains("interestType", createInterestRequired);
        Assert.DoesNotContain("rowVersion", createInterestRequired);

        var interestViewProps = schemas.GetProperty("CustomerInterestView").GetProperty("properties");
        AssertOpenApiEnum(interestViewProps.GetProperty("interestType"),
            "material", "artisan", "product_type", "category", "price_band");
        AssertPriceBandSchema(interestViewProps.GetProperty("priceBand"));
        AssertOpenApiEnum(interestViewProps.GetProperty("source"), "order", "manual");
        Assert.Equal("integer", interestViewProps.GetProperty("score").GetProperty("type").GetString());
    }

    private static void AssertPriceBandSchema(JsonElement schema)
    {
        Assert.Equal(["null", "string"], schema.GetProperty("type").EnumerateArray()
            .Select(value => value.GetString()).Order(StringComparer.Ordinal));
        Assert.Equal(new string?[] { "under_1m", "1m_3m", "3m_10m", "over_10m", null },
            schema.GetProperty("enum").EnumerateArray().Select(value => value.GetString()));
    }

    private static void AssertOpenApiEnum(JsonElement schema, params string[] values)
    {
        Assert.Equal("string", schema.GetProperty("type").GetString());
        Assert.Equal(values, schema.GetProperty("enum").EnumerateArray().Select(value => value.GetString()));
    }

    [Fact]
    public async Task NormalApiStartupRetainsCommandLineHostOptions()
    {
        var start = new ProcessStartInfo("dotnet")
        {
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            UseShellExecute = false
        };
        foreach (var argument in new[] { typeof(Program).Assembly.Location, "--environment", "CI", "--urls", "http://127.0.0.1:0", "--ConnectionStrings:Default=" })
            start.ArgumentList.Add(argument);
        start.Environment["DOTNET_ENVIRONMENT"] = "Production";
        start.Environment["ASPNETCORE_ENVIRONMENT"] = "Production";
        start.Environment["ConnectionStrings__Default"] = "";
        start.Environment["Logging__LogLevel__Default"] = "Information";
        using var process = Process.Start(start)!;
        var stderr = process.StandardError.ReadToEndAsync();
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(30));
        try
        {
            string? address = null;
            while (await process.StandardOutput.ReadLineAsync(timeout.Token) is { } line)
            {
                using var log = JsonDocument.Parse(line);
                if (log.RootElement.GetProperty("Message").GetString() is { } message
                    && message.StartsWith("Now listening on: ", StringComparison.Ordinal))
                { address = message["Now listening on: ".Length..]; break; }
            }
            Assert.NotNull(address);
            using var client = new HttpClient { BaseAddress = new(address) };
            using var response = await client.GetAsync("/openapi/v1.json", timeout.Token);
            Assert.Equal(HttpStatusCode.OK, response.StatusCode); // Command-line CI wins only for ordinary API startup.
        }
        finally
        {
            if (!process.HasExited) process.Kill(entireProcessTree: true);
            await process.WaitForExitAsync(CancellationToken.None);
            _ = await stderr;
        }
    }
    [Theory]
    [InlineData("Development")]
    [InlineData("CI")]
    public async Task ContractIsGeneratedWithoutDatabase(string environment)
    {
        await using var factory = new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
            builder.UseEnvironment(environment).UseSetting("ConnectionStrings:Default", ""));
        using var client = factory.CreateClient();
        using var response = await client.GetAsync("/openapi/v1.json");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        using var document = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.StartsWith("3.1.", document.RootElement.GetProperty("openapi").GetString(), StringComparison.Ordinal);
        Assert.Equal(JsonValueKind.Object, document.RootElement.GetProperty("paths").ValueKind);
    }

    [Fact]
    public async Task SettingsValuesAreExplicitRecursiveJsonForBothGetAndPut()
    {
        await using var factory = new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
            builder.UseEnvironment("CI").UseSetting("ConnectionStrings:Default", ""));
        using var client = factory.CreateClient();
        using var document = JsonDocument.Parse(await client.GetStringAsync("/openapi/v1.json"));
        var schemas = document.RootElement.GetProperty("components").GetProperty("schemas");
        foreach (var name in new[] { "SettingsGroup", "UpdateSettingsRequest" })
        {
            var values = schemas.GetProperty(name).GetProperty("properties").GetProperty("values");
            Assert.Equal("object", values.GetProperty("type").GetString());
            Assert.Equal("#/components/schemas/SettingsJsonValue", values.GetProperty("additionalProperties").GetProperty("$ref").GetString());
        }
        var types = schemas.GetProperty("SettingsJsonValue").GetProperty("anyOf").EnumerateArray().ToArray();
        Assert.Equal(JsonTypes, types.Select(x => x.GetProperty("type").GetString()).Order().ToArray());
        Assert.Equal("#/components/schemas/SettingsJsonValue", types.Single(x => x.GetProperty("type").GetString() == "array").GetProperty("items").GetProperty("$ref").GetString());
        Assert.Equal("#/components/schemas/SettingsJsonValue", types.Single(x => x.GetProperty("type").GetString() == "object").GetProperty("additionalProperties").GetProperty("$ref").GetString());
    }

    [Fact]
    public async Task ProductionDoesNotPublishContract()
    {
        await using var factory = new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
            builder.UseEnvironment("Production").UseSetting("ConnectionStrings:Default", ""));
        using var client = factory.CreateClient();
        using var response = await client.GetAsync("/openapi/v1.json");
        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
    }
}
