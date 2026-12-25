namespace TeaPremium.IntegrationTests.OpenApi;

public sealed class OpenApiStoreContractTests
{
    private static readonly string[] PublicSettingsFields = ["googleLoginEnabled", "marketing", "paymentMethodsEnabled", "returnsWindowDays", "seo", "shippingFlatFeeVnd", "shippingFreeThresholdVnd", "site"];

    [Fact]
    public async Task StorePublishesThirtyOperationsAndPublicSchemas()
    {
        using var document = await OpenApiContractFixture.GetDocumentAsync();
        var paths = document.RootElement.GetProperty("paths");
        var schemas = document.RootElement.GetProperty("components").GetProperty("schemas");

        var store = paths.EnumerateObject().Where(p => p.Name.StartsWith("/api/v1/store/", StringComparison.Ordinal)).ToArray();
        Assert.Equal(37, store.Length);
        var storeOps = store
            .SelectMany(path => path.Value.EnumerateObject().Select(op => $"{op.Name.ToUpperInvariant()} {path.Name}"))
            .OrderBy(x => x, StringComparer.Ordinal)
            .ToArray();
        Assert.Equal(38, storeOps.Length);
        Assert.Contains("GET /api/v1/store/sitemap-data", storeOps);
        Assert.Contains("GET /api/v1/store/qr/{code}", storeOps);
        Assert.Contains("GET /api/v1/store/feeds/google-merchant", storeOps);
        Assert.Contains("GET /api/v1/store/auth/csrf", storeOps);
        Assert.Contains("GET /api/v1/store/cart", storeOps);
        Assert.Contains("DELETE /api/v1/store/cart", storeOps);
        Assert.Contains("PUT /api/v1/store/cart/items/{variantId}", storeOps);
        Assert.Contains("POST /api/v1/store/checkout/quote", storeOps);
        Assert.Contains("POST /api/v1/store/checkout/orders", storeOps);
        Assert.Contains("POST /api/v1/store/orders/lookup", storeOps);
        Assert.Contains("POST /api/v1/store/orders/lookup/cancel", storeOps);
        Assert.Contains("POST /api/v1/store/vitals", storeOps);
        Assert.Contains("POST /api/v1/store/not-found", storeOps);
        Assert.Contains("POST /api/v1/store/links/{code}/click", storeOps);
        Assert.Contains("GET /api/v1/store/products/{slug}/reviews", storeOps);
        Assert.Contains("GET /api/v1/store/reviews/request/{token}", storeOps);
        Assert.Contains("POST /api/v1/store/reviews/upload-intents", storeOps);
        Assert.Contains("POST /api/v1/store/reviews/upload-intents/{id}/complete", storeOps);
        Assert.Contains("POST /api/v1/store/reviews", storeOps);
        foreach (var path in store.Where(p => p.Name is not (
            "/api/v1/store/cart"
            or "/api/v1/store/cart/items/{variantId}"
            or "/api/v1/store/checkout/quote"
            or "/api/v1/store/checkout/orders"
            or "/api/v1/store/orders/lookup"
            or "/api/v1/store/orders/lookup/cancel"
            or "/api/v1/store/vitals"
            or "/api/v1/store/not-found"
            or "/api/v1/store/links/{code}/click"
            or "/api/v1/store/reviews/upload-intents"
            or "/api/v1/store/reviews/upload-intents/{id}/complete"
            or "/api/v1/store/reviews")))
            Assert.Equal("get", Assert.Single(path.Value.EnumerateObject()).Name);

        // P3-04: Public order lookup & self-cancel contracts (strict JSON, masked PII, no cost/street/email/note leaks).
        var lookupPost = paths.GetProperty("/api/v1/store/orders/lookup").GetProperty("post");
        Assert.Equal("#/components/schemas/StoreOrderLookupRequest", lookupPost.GetProperty("requestBody")
            .GetProperty("content").GetProperty("application/json").GetProperty("schema").GetProperty("$ref").GetString());
        var lookupResponses = lookupPost.GetProperty("responses");
        Assert.Equal("#/components/schemas/StoreOrderLookupView", lookupResponses.GetProperty("200")
            .GetProperty("content").GetProperty("application/json").GetProperty("schema").GetProperty("$ref").GetString());
        foreach (var status in new[] { "400", "404", "415", "429" })
            Assert.True(lookupResponses.TryGetProperty(status, out _));

        var cancelPost = paths.GetProperty("/api/v1/store/orders/lookup/cancel").GetProperty("post");
        Assert.Equal("#/components/schemas/StoreOrderLookupCancelRequest", cancelPost.GetProperty("requestBody")
            .GetProperty("content").GetProperty("application/json").GetProperty("schema").GetProperty("$ref").GetString());
        var cancelResponses = cancelPost.GetProperty("responses");
        Assert.Equal("#/components/schemas/StoreOrderLookupView", cancelResponses.GetProperty("200")
            .GetProperty("content").GetProperty("application/json").GetProperty("schema").GetProperty("$ref").GetString());
        foreach (var status in new[] { "400", "404", "409", "415", "429" })
            Assert.True(cancelResponses.TryGetProperty(status, out _));

        var lookupReqSchema = schemas.GetProperty("StoreOrderLookupRequest");
        Assert.False(lookupReqSchema.GetProperty("additionalProperties").GetBoolean());
        Assert.Equal(["code", "phone"], lookupReqSchema.GetProperty("required").EnumerateArray().Select(x => x.GetString()!).Order().ToArray());

        var cancelReqSchema = schemas.GetProperty("StoreOrderLookupCancelRequest");
        Assert.False(cancelReqSchema.GetProperty("additionalProperties").GetBoolean());
        Assert.Equal(["code", "phone"], cancelReqSchema.GetProperty("required").EnumerateArray().Select(x => x.GetString()!).Order().ToArray());
        Assert.True(cancelReqSchema.GetProperty("properties").TryGetProperty("reason", out _));

        var lookupViewProps = schemas.GetProperty("StoreOrderLookupView").GetProperty("properties");
        OpenApiContractFixture.AssertOpenApiEnum(lookupViewProps.GetProperty("status"),
            "pending", "confirmed", "shipping", "delivered", "delivery_failed", "cancelled");
        OpenApiContractFixture.AssertOpenApiEnum(lookupViewProps.GetProperty("paymentMethod"), "cod", "bank_transfer");
        OpenApiContractFixture.AssertOpenApiEnum(lookupViewProps.GetProperty("paymentStatus"),
            "unpaid", "partially_paid", "paid", "partially_refunded", "refunded");
        foreach (var intField in new[] { "subtotalVnd", "discountVnd", "shippingFeeVnd", "totalVnd", "paidVnd", "remainingVnd" })
            Assert.Equal("integer", lookupViewProps.GetProperty(intField).GetProperty("type").GetString());

        var lookupShippingProps = schemas.GetProperty("StoreOrderLookupShippingView").GetProperty("properties");
        Assert.Equal(
            ["provinceName", "receiverNameMasked", "receiverPhoneMasked", "wardName"],
            lookupShippingProps.EnumerateObject().Select(x => x.Name).Order(StringComparer.Ordinal).ToArray());

        var lookupShipmentProps = schemas.GetProperty("StoreOrderLookupShipmentView").GetProperty("properties");
        OpenApiContractFixture.AssertOpenApiEnum(lookupShipmentProps.GetProperty("purpose"), "order", "replacement");
        OpenApiContractFixture.AssertOpenApiEnum(lookupShipmentProps.GetProperty("status"),
            "created", "picked_up", "in_transit", "delivered", "failed", "returned", "lost", "cancelled");

        var lookupLineProps = schemas.GetProperty("StoreOrderLookupLineView").GetProperty("properties");
        foreach (var forbidden in new[]
        {
            "addressLine", "street", "line1", "contactEmail", "email", "contactPhone", "receiverPhone",
            "contactName", "receiverName", "unitCostVnd", "avgCostVnd", "costVnd", "shippingCostVnd",
            "returnCostVnd", "internalNote", "customerNote", "discountNote", "statusReason",
            "priceOverrideReason", "note", "customerId", "customerAccountId", "createdByStaffId",
            "createdBy", "id", "orderId", "variantId", "productId", "rowVersion", "utm",
            "trackingLinkId", "campaignId"
        })
        {
            Assert.False(lookupViewProps.TryGetProperty(forbidden, out _));
            Assert.False(lookupShippingProps.TryGetProperty(forbidden, out _));
            Assert.False(lookupLineProps.TryGetProperty(forbidden, out _));
            Assert.False(lookupShipmentProps.TryGetProperty(forbidden, out _));
        }

        // P3-02: Store Checkout quote & place order contracts (anti-oracle, idempotency, strict enums, no stock/cost leaks).
        var quotePost = paths.GetProperty("/api/v1/store/checkout/quote").GetProperty("post");
        Assert.Equal("#/components/schemas/StoreCheckoutQuoteRequest", quotePost.GetProperty("requestBody")
            .GetProperty("content").GetProperty("application/json").GetProperty("schema").GetProperty("$ref").GetString());
        Assert.Equal("#/components/schemas/StoreCheckoutQuoteView", quotePost.GetProperty("responses").GetProperty("200")
            .GetProperty("content").GetProperty("application/json").GetProperty("schema").GetProperty("$ref").GetString());
        Assert.True(quotePost.GetProperty("responses").TryGetProperty("400", out _));
        Assert.True(quotePost.GetProperty("responses").TryGetProperty("422", out _));

        var quoteReqSchema = schemas.GetProperty("StoreCheckoutQuoteRequest");
        Assert.False(quoteReqSchema.GetProperty("additionalProperties").GetBoolean());
        var quoteReqProps = quoteReqSchema.GetProperty("properties");
        Assert.True(quoteReqProps.TryGetProperty("provinceCode", out _));
        Assert.True(quoteReqProps.TryGetProperty("discountCode", out _));
        Assert.True(quoteReqProps.TryGetProperty("referralCode", out _));
        Assert.False(quoteReqProps.TryGetProperty("phone", out _));

        var quoteLineProps = schemas.GetProperty("StoreCheckoutQuoteLineView").GetProperty("properties");
        OpenApiContractFixture.AssertOpenApiEnum(quoteLineProps.GetProperty("priceSource"), "list", "sale");
        foreach (var forbidden in new[] { "onHand", "reserved", "available", "avgCostVnd", "lowStockThreshold", "costVnd", "tokenHash", "phone", "email" })
        {
            Assert.False(quoteLineProps.TryGetProperty(forbidden, out _));
            Assert.False(schemas.GetProperty("StoreCheckoutQuoteView").GetProperty("properties").TryGetProperty(forbidden, out _));
        }

        var placeOrderPost = paths.GetProperty("/api/v1/store/checkout/orders").GetProperty("post");
        Assert.Equal("#/components/schemas/PlaceStoreOrderRequest", placeOrderPost.GetProperty("requestBody")
            .GetProperty("content").GetProperty("application/json").GetProperty("schema").GetProperty("$ref").GetString());
        var placeOrderResponses = placeOrderPost.GetProperty("responses");
        Assert.False(placeOrderResponses.TryGetProperty("200", out _));
        Assert.Equal("#/components/schemas/StoreOrderCreatedView", placeOrderResponses.GetProperty("201")
            .GetProperty("content").GetProperty("application/json").GetProperty("schema").GetProperty("$ref").GetString());
        foreach (var status in new[] { "400", "403", "409", "415", "422", "429" })
            Assert.True(placeOrderResponses.TryGetProperty(status, out _));
        var placeOrderHeaders = placeOrderPost.GetProperty("parameters").EnumerateArray()
            .Select(p => p.GetProperty("name").GetString()).ToHashSet(StringComparer.Ordinal);
        Assert.Contains("Idempotency-Key", placeOrderHeaders);
        Assert.Contains("Idempotency-Mode", placeOrderHeaders);

        var placeOrderReqSchema = schemas.GetProperty("PlaceStoreOrderRequest");
        Assert.False(placeOrderReqSchema.GetProperty("additionalProperties").GetBoolean());
        var placeOrderReqProps = placeOrderReqSchema.GetProperty("properties");
        OpenApiContractFixture.AssertOpenApiEnum(placeOrderReqProps.GetProperty("paymentMethod"), "cod", "bank_transfer");
        Assert.True(placeOrderReqProps.TryGetProperty("discountCode", out _));
        Assert.True(placeOrderReqProps.TryGetProperty("referralCode", out _));
        Assert.True(placeOrderReqProps.TryGetProperty("marketingConsent", out _));
        Assert.True(placeOrderReqProps.TryGetProperty("website", out _));
        Assert.Equal("integer", placeOrderReqProps.GetProperty("expectedTotalVnd").GetProperty("type").GetString());

        var createdViewProps = schemas.GetProperty("StoreOrderCreatedView").GetProperty("properties");
        OpenApiContractFixture.AssertOpenApiEnum(createdViewProps.GetProperty("paymentMethod"), "cod", "bank_transfer");
        OpenApiContractFixture.AssertOpenApiEnum(createdViewProps.GetProperty("status"),
            "pending", "confirmed", "shipping", "delivered", "delivery_failed", "cancelled");
        Assert.True(createdViewProps.TryGetProperty("paymentInstructions", out _));
        var instProps = schemas.GetProperty("StorePaymentInstructionsView").GetProperty("properties");
        foreach (var field in new[] { "bankName", "accountNumber", "accountName", "amountVnd", "transferContent", "vietQrPayload", "dueAt" })
            Assert.True(instProps.TryGetProperty(field, out _));

        // P3-01: Store CSRF and Cart contract assertions (no raw stock, cost, or internal token fields).
        var storeCsrfGet = paths.GetProperty("/api/v1/store/auth/csrf").GetProperty("get");
        Assert.Equal("#/components/schemas/CsrfResponse", storeCsrfGet.GetProperty("responses").GetProperty("200")
            .GetProperty("content").GetProperty("application/json").GetProperty("schema").GetProperty("$ref").GetString());

        var storeCartGet = paths.GetProperty("/api/v1/store/cart").GetProperty("get");
        Assert.Equal("#/components/schemas/StoreCartView", storeCartGet.GetProperty("responses").GetProperty("200")
            .GetProperty("content").GetProperty("application/json").GetProperty("schema").GetProperty("$ref").GetString());
        Assert.True(paths.GetProperty("/api/v1/store/cart").GetProperty("delete").GetProperty("responses").TryGetProperty("204", out _));

        var storeCartItemPut = paths.GetProperty("/api/v1/store/cart/items/{variantId}").GetProperty("put");
        Assert.Equal("#/components/schemas/PutCartItemRequest", storeCartItemPut.GetProperty("requestBody")
            .GetProperty("content").GetProperty("application/json").GetProperty("schema").GetProperty("$ref").GetString());
        Assert.Equal("#/components/schemas/StoreCartView", storeCartItemPut.GetProperty("responses").GetProperty("200")
            .GetProperty("content").GetProperty("application/json").GetProperty("schema").GetProperty("$ref").GetString());
        Assert.True(storeCartItemPut.GetProperty("responses").TryGetProperty("409", out _));
        Assert.True(storeCartItemPut.GetProperty("responses").TryGetProperty("422", out _));

        var cartItemProps = schemas.GetProperty("StoreCartItemView").GetProperty("properties");
        OpenApiContractFixture.AssertOpenApiEnum(cartItemProps.GetProperty("availability"), "in_stock", "out_of_stock", "sold");
        var unavailableReasonSchema = cartItemProps.GetProperty("unavailableReason");
        Assert.Equal(["null", "string"], unavailableReasonSchema.GetProperty("type").EnumerateArray().Select(x => x.GetString()!).Order().ToArray());
        Assert.Equal(["out_of_stock", "variant_not_sellable"], unavailableReasonSchema.GetProperty("enum").EnumerateArray().Select(x => x.GetString()!).Order().ToArray());
        foreach (var forbidden in new[] { "onHand", "reserved", "available", "avgCostVnd", "lowStockThreshold", "costVnd", "tokenHash" })
        {
            Assert.False(cartItemProps.TryGetProperty(forbidden, out _));
            Assert.False(schemas.GetProperty("StoreCartView").GetProperty("properties").TryGetProperty(forbidden, out _));
        }

        var settings = paths.GetProperty("/api/v1/store/settings").GetProperty("get");
        Assert.Equal("#/components/schemas/PublicSettings", settings.GetProperty("responses").GetProperty("200")
            .GetProperty("content").GetProperty("application/json").GetProperty("schema").GetProperty("$ref").GetString());
        Assert.Equal(PublicSettingsFields,
            schemas.GetProperty("PublicSettings").GetProperty("properties").EnumerateObject().Select(x => x.Name).Order().ToArray());

        Assert.True(paths.TryGetProperty("/api/v1/store/provinces", out var storeProvincesPath));
        Assert.True(storeProvincesPath.TryGetProperty("get", out _));
        Assert.True(paths.TryGetProperty("/api/v1/store/provinces/{code}/wards", out var storeWardsPath));
        Assert.True(storeWardsPath.TryGetProperty("get", out _));
        Assert.True(paths.GetProperty("/api/v1/store/redirects").TryGetProperty("get", out _));

        // P3-14: 3 new Store read operations (landing-pages list/detail + author profile).
        Assert.True(paths.GetProperty("/api/v1/store/landing-pages").TryGetProperty("get", out var storeLandingsGet));
        var landingListParams = storeLandingsGet.GetProperty("parameters").EnumerateArray().Select(x => x.GetProperty("name").GetString()).ToArray();
        Assert.Contains("category", landingListParams);
        Assert.Contains("material", landingListParams);
        Assert.True(paths.GetProperty("/api/v1/store/landing-pages/{slug}").TryGetProperty("get", out _));
        Assert.True(paths.GetProperty("/api/v1/store/authors/{slug}").TryGetProperty("get", out _));

        var storeLandingProps = schemas.GetProperty("StoreLandingPage").GetProperty("properties")
            .EnumerateObject().Select(x => x.Name).ToHashSet(StringComparer.Ordinal);
        Assert.Contains("indexable", storeLandingProps);
        Assert.Contains("robotsNoindex", storeLandingProps);
        Assert.Contains("matchingProductCount", storeLandingProps);
        Assert.Contains("belowMinimumProducts", storeLandingProps);
        Assert.Contains("seo", storeLandingProps);
        Assert.DoesNotContain("id", storeLandingProps);
        Assert.DoesNotContain("rowVersion", storeLandingProps);
        Assert.DoesNotContain("filter", storeLandingProps);
        Assert.DoesNotContain("introJson", storeLandingProps);
        Assert.DoesNotContain("bodyJson", storeLandingProps);

        var storeAuthorProps = schemas.GetProperty("StoreAuthorDetail").GetProperty("properties")
            .EnumerateObject().Select(x => x.Name).ToHashSet(StringComparer.Ordinal);
        Assert.Contains("slug", storeAuthorProps);
        Assert.Contains("name", storeAuthorProps);
        Assert.Contains("articles", storeAuthorProps);
        Assert.DoesNotContain("id", storeAuthorProps);
        Assert.DoesNotContain("staffId", storeAuthorProps);
        Assert.DoesNotContain("rowVersion", storeAuthorProps);

        var productsGet = paths.GetProperty("/api/v1/store/products").GetProperty("get");
        Assert.True(productsGet.GetProperty("responses").TryGetProperty("404", out _));
        var parameters = productsGet.GetProperty("parameters").EnumerateArray().ToDictionary(x => x.GetProperty("name").GetString()!);
        Assert.True(parameters.ContainsKey("landing"));
        OpenApiContractFixture.AssertOpenApiEnum(parameters["sort"].GetProperty("schema"), "newest", "price_asc", "price_desc");
        var attributes = parameters["attributes"];
        Assert.Equal("query", attributes.GetProperty("in").GetString());
        // form and explode=true are the OpenAPI defaults for a query parameter.
        if (attributes.TryGetProperty("style", out var style)) Assert.Equal("form", style.GetString());
        if (attributes.TryGetProperty("explode", out var explode)) Assert.True(explode.GetBoolean());
        var schema = attributes.GetProperty("schema");
        Assert.Equal("object", schema.GetProperty("type").GetString());
        Assert.False(schema.GetProperty("additionalProperties").GetBoolean());
        Assert.Equal("string", schema.GetProperty("patternProperties").GetProperty(@"^attr\.[a-z0-9_]{2,40}$").GetProperty("type").GetString());

        foreach (var name in new[] { "StoreProductCard", "StoreVariant", "StoreEmbeddedProductCard" })
            OpenApiContractFixture.AssertOpenApiEnum(schemas.GetProperty(name).GetProperty("properties").GetProperty("availability"), "in_stock", "out_of_stock", "sold");

        // P3-09: Sitemap data + additive Store DTO schemas (strict public fields only).
        var sitemapGet = paths.GetProperty("/api/v1/store/sitemap-data").GetProperty("get");
        var sitemapTypeParam = Assert.Single(sitemapGet.GetProperty("parameters").EnumerateArray(), p => p.GetProperty("name").GetString() == "type");
        OpenApiContractFixture.AssertOpenApiEnum(sitemapTypeParam.GetProperty("schema"),
            "products", "categories", "collections", "landing", "materials", "artisans", "articles", "authors", "pages");
        Assert.True(sitemapGet.GetProperty("responses").TryGetProperty("400", out _));

        var productDetailProps = schemas.GetProperty("StoreProductDetail").GetProperty("properties");
        Assert.True(productDetailProps.TryGetProperty("categoryBreadcrumb", out _));
        Assert.True(productDetailProps.TryGetProperty("collections", out _));
        Assert.True(productDetailProps.TryGetProperty("relatedArticles", out _));
        Assert.True(schemas.GetProperty("StoreProductTaxonomySummary").GetProperty("properties").TryGetProperty("excerpt", out _));
        Assert.True(schemas.GetProperty("StoreRelatedArticle").GetProperty("properties").TryGetProperty("publishedAt", out _));
        Assert.True(schemas.GetProperty("StoreProductSeo").GetProperty("properties").TryGetProperty("canonicalUrl", out _));
        Assert.True(schemas.GetProperty("StoreVariant").GetProperty("properties").TryGetProperty("saleEndsAt", out _));
        Assert.True(schemas.GetProperty("StoreAttributeValue").GetProperty("properties").TryGetProperty("isVariantAxis", out _));
        Assert.True(schemas.GetProperty("StoreTaxonomyDetail").GetProperty("properties").TryGetProperty("ancestors", out _));
        Assert.True(schemas.GetProperty("StoreTaxonomyDetail").GetProperty("properties").TryGetProperty("relatedArticles", out _));
        var storeArticlesGet = paths.GetProperty("/api/v1/store/articles").GetProperty("get");
        Assert.Equal("#/components/schemas/StoreArticleList", storeArticlesGet.GetProperty("responses").GetProperty("200")
            .GetProperty("content").GetProperty("application/json").GetProperty("schema").GetProperty("$ref").GetString());
        Assert.True(schemas.GetProperty("StoreArticleList").GetProperty("properties").TryGetProperty("category", out _));
        Assert.True(schemas.GetProperty("StoreArticleCategory").GetProperty("properties").TryGetProperty("description", out _));
        var storeArticleProps = schemas.GetProperty("StoreArticle").GetProperty("properties");
        Assert.True(storeArticleProps.TryGetProperty("indexable", out _));
        Assert.True(storeArticleProps.TryGetProperty("embeddedProducts", out _));
        var embeddedProps = schemas.GetProperty("StoreEmbeddedProductCard").GetProperty("properties");
        foreach (var forbidden in new[] { "avgCostVnd", "onHand", "reserved", "available", "lowStockThreshold", "costVnd" })
            Assert.False(embeddedProps.TryGetProperty(forbidden, out _));

        // P3-15: Google Merchant feed contract (strict public fields, mapped availability enum, zero cost/stock leaks).
        var merchantGet = paths.GetProperty("/api/v1/store/feeds/google-merchant").GetProperty("get");
        Assert.Equal("#/components/schemas/StoreMerchantFeed", merchantGet.GetProperty("responses").GetProperty("200")
            .GetProperty("content").GetProperty("application/json").GetProperty("schema").GetProperty("$ref").GetString());
        var merchantFeedProps = schemas.GetProperty("StoreMerchantFeed").GetProperty("properties");
        foreach (var field in new[] { "siteIndexable", "brandName", "shippingFlatFeeVnd", "shippingFreeThresholdVnd", "generatedAt", "items" })
            Assert.True(merchantFeedProps.TryGetProperty(field, out _));
        var merchantItemProps = schemas.GetProperty("StoreMerchantFeedItem").GetProperty("properties");
        OpenApiContractFixture.AssertOpenApiEnum(merchantItemProps.GetProperty("availability"), "in_stock", "out_of_stock");
        OpenApiContractFixture.AssertOpenApiEnum(merchantItemProps.GetProperty("condition"), "new");
        foreach (var field in new[]
        {
            "id", "itemGroupId", "productSlug", "title", "description", "path", "imageLink",
            "additionalImageLinks", "priceVnd", "salePriceVnd", "salePriceStartsAt", "salePriceEndsAt",
            "identifierExists", "googleProductCategory", "productType", "shippingFeeVnd",
            "weightG", "material", "size"
        })
            Assert.True(merchantItemProps.TryGetProperty(field, out _));
        foreach (var forbidden in new[] { "brand", "avgCostVnd", "onHand", "reserved", "available", "lowStockThreshold", "costVnd", "soldOutAt" })
            Assert.False(merchantItemProps.TryGetProperty(forbidden, out _));

        // P3-16: Web Vitals ingestion contract (strict enums, additionalProperties=false, 204/400/413/415/429) & ProductImage width/height.
        var vitalsPost = paths.GetProperty("/api/v1/store/vitals").GetProperty("post");
        Assert.Equal("#/components/schemas/StoreWebVitalRequest", vitalsPost.GetProperty("requestBody")
            .GetProperty("content").GetProperty("application/json").GetProperty("schema").GetProperty("$ref").GetString());
        var vitalsResponses = vitalsPost.GetProperty("responses");
        foreach (var status in new[] { "204", "400", "413", "415", "429" })
            Assert.True(vitalsResponses.TryGetProperty(status, out _));
        var vitalsReqSchema = schemas.GetProperty("StoreWebVitalRequest");
        Assert.False(vitalsReqSchema.GetProperty("additionalProperties").GetBoolean());
        Assert.Equal(["device", "metric", "path", "value"], vitalsReqSchema.GetProperty("required").EnumerateArray().Select(x => x.GetString()!).Order().ToArray());
        var vitalsProps = vitalsReqSchema.GetProperty("properties");
        OpenApiContractFixture.AssertOpenApiEnum(vitalsProps.GetProperty("metric"), "LCP", "INP", "CLS", "TTFB", "FCP");
        OpenApiContractFixture.AssertOpenApiEnum(vitalsProps.GetProperty("device"), "mobile", "desktop");
        Assert.Equal("number", vitalsProps.GetProperty("value").GetProperty("type").GetString());

        var adminProductImageProps = schemas.GetProperty("ProductImage").GetProperty("properties");
        Assert.True(adminProductImageProps.TryGetProperty("width", out _));
        Assert.True(adminProductImageProps.TryGetProperty("height", out _));

        foreach (var name in new[] { "StoreProvinceListView", "StoreWardListView", "AdministrativeProvinceItem", "AdministrativeWardItem" })
        {
            var props = schemas.GetProperty(name).GetProperty("properties");
            Assert.All(props.EnumerateObject(), prop =>
            {
                Assert.DoesNotContain("cost", prop.Name, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain("profit", prop.Name, StringComparison.OrdinalIgnoreCase);
            });
        }
        Assert.Equal("integer", schemas.GetProperty("AdministrativeProvinceItem").GetProperty("properties").GetProperty("sortOrder").GetProperty("type").GetString());
    }
}
