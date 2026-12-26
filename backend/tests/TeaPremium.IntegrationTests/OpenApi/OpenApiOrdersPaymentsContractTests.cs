namespace TeaPremium.IntegrationTests.OpenApi;

public sealed class OpenApiOrdersPaymentsContractTests
{
    private static readonly string[] CodSettlementRequestProperties = ["carrierName", "feeVnd", "paymentIds", "reference", "settledAt"];

    [Fact]
    public async Task OrdersReturnsShipmentsPaymentsAndCodSettlementSchemasMatchContract()
    {
        using var document = await OpenApiContractFixture.GetDocumentAsync();
        var paths = document.RootElement.GetProperty("paths");
        var schemas = document.RootElement.GetProperty("components").GetProperty("schemas");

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
        Assert.DoesNotContain(listOrdersOp.GetProperty("parameters").EnumerateArray(),
            parameter => parameter.GetProperty("name").GetString() == "q");
        Assert.True(paths.GetProperty("/api/v1/admin/orders/search").GetProperty("post").GetProperty("requestBody").GetProperty("required").GetBoolean());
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
        Assert.True(paths.TryGetProperty("/api/v1/admin/orders/{id}/packing-slip", out var packingSlipPath));
        Assert.True(packingSlipPath.TryGetProperty("get", out var packingSlipOp));
        Assert.True(packingSlipOp.GetProperty("responses").GetProperty("200").GetProperty("content").TryGetProperty("text/html", out _));
        // P3-03 / BR-ORD-06: POST /api/v1/admin/orders/{id}/extend-payment returns AdminOrderDetailView.
        Assert.True(paths.TryGetProperty("/api/v1/admin/orders/{id}/extend-payment", out var extendPaymentPath));
        Assert.True(extendPaymentPath.TryGetProperty("post", out var extendPaymentOp));
        Assert.True(extendPaymentOp.GetProperty("requestBody").GetProperty("required").GetBoolean());
        Assert.Equal("#/components/schemas/ExtendOrderPaymentRequest",
            extendPaymentOp.GetProperty("requestBody").GetProperty("content").GetProperty("application/json").GetProperty("schema").GetProperty("$ref").GetString());
        Assert.Equal("#/components/schemas/AdminOrderDetailView",
            extendPaymentOp.GetProperty("responses").GetProperty("200").GetProperty("content").GetProperty("application/json").GetProperty("schema").GetProperty("$ref").GetString());
        var extendSchema = schemas.GetProperty("ExtendOrderPaymentRequest");
        Assert.False(extendSchema.GetProperty("additionalProperties").GetBoolean());
        var extendRequired = extendSchema.GetProperty("required").EnumerateArray().Select(x => x.GetString()!).Order(StringComparer.Ordinal).ToArray();
        Assert.Equal(["hours", "reason", "rowVersion"], extendRequired);
        var extendHours = extendSchema.GetProperty("properties").GetProperty("hours");
        Assert.Equal("integer", extendHours.GetProperty("type").GetString());
        Assert.Equal(1, extendHours.GetProperty("minimum").GetInt32());
        Assert.Equal(72, extendHours.GetProperty("maximum").GetInt32());
        Assert.Contains(createOrderOp.GetProperty("parameters").EnumerateArray(),
            x => x.GetProperty("name").GetString() == "Idempotency-Key"
                && x.GetProperty("in").GetString() == "header"
                && x.GetProperty("required").GetBoolean());
        var listOrderParams = listOrdersOp.GetProperty("parameters").EnumerateArray()
            .ToDictionary(x => x.GetProperty("name").GetString()!);
        OpenApiContractFixture.AssertOpenApiEnum(listOrderParams["flag"].GetProperty("schema"), "needs_refund", "overpaid", "expiring");
        OpenApiContractFixture.AssertOpenApiEnum(listOrderParams["sort"].GetProperty("schema"),
            "placedAt:desc", "placedAt:asc", "totalVnd:desc", "totalVnd:asc", "deliveredAt:desc", "deliveredAt:asc");
        OpenApiContractFixture.AssertOpenApiEnum(listOrderParams["origin"].GetProperty("schema"), "web", "admin");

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
        OpenApiContractFixture.AssertOpenApiEnum(awaitingParams["type"].GetProperty("schema"), "bank_transfer", "cod");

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
        OpenApiContractFixture.AssertOpenApiEnum(schemas.GetProperty("CodSettlementPaymentItemView").GetProperty("properties").GetProperty("paymentStatus"), "confirmed");
        OpenApiContractFixture.AssertOpenApiEnum(schemas.GetProperty("RecordOrderPaymentRequest").GetProperty("properties").GetProperty("method"), "bank_transfer", "cash");
        OpenApiContractFixture.AssertOpenApiEnum(schemas.GetProperty("CreateOrderRefundRequest").GetProperty("properties").GetProperty("kind"), "overpayment", "return", "cancellation", "adjustment");
        OpenApiContractFixture.AssertOpenApiEnum(schemas.GetProperty("CreateOrderRefundRequest").GetProperty("properties").GetProperty("method"), "bank_transfer", "cash");
        Assert.Equal("integer", schemas.GetProperty("CreateOrderRefundRequest").GetProperty("properties").GetProperty("shippingAmountVnd").GetProperty("type").GetString());
        OpenApiContractFixture.AssertOpenApiEnum(schemas.GetProperty("RefundRecordedView").GetProperty("properties").GetProperty("kind"), "overpayment", "return", "cancellation", "adjustment");
        Assert.Equal("integer", schemas.GetProperty("RefundRecordedView").GetProperty("properties").GetProperty("shippingAmountVnd").GetProperty("type").GetString());
        Assert.Equal("integer", schemas.GetProperty("AwaitingBankTransferItem").GetProperty("properties").GetProperty("effectivePaidVnd").GetProperty("type").GetString());
        OpenApiContractFixture.AssertOpenApiEnum(schemas.GetProperty("PaymentVoidedView").GetProperty("properties").GetProperty("status"), "voided");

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

        foreach (var schemaName in new[] { "PatchShipmentRequest", "ShipmentDetailView" })
        {
            var versioned = schemas.GetProperty(schemaName);
            Assert.Contains("rowVersion", versioned.GetProperty("required").EnumerateArray().Select(x => x.GetString()));
            Assert.Equal("string", versioned.GetProperty("properties").GetProperty("rowVersion").GetProperty("type").GetString());
        }

        foreach (var name in new[] { "CreateOrderShipmentRequest", "PatchShipmentRequest", "RecordShipmentEventRequest" })
            Assert.False(schemas.GetProperty(name).GetProperty("additionalProperties").GetBoolean());
        OpenApiContractFixture.AssertOpenApiEnum(
            schemas.GetProperty("RecordShipmentEventRequest").GetProperty("properties").GetProperty("status"),
            "picked_up", "in_transit", "delivered", "failed", "returned", "lost");
        OpenApiContractFixture.AssertOpenApiEnum(
            schemas.GetProperty("ShipmentDetailView").GetProperty("properties").GetProperty("purpose"),
            "order", "replacement");
        OpenApiContractFixture.AssertOpenApiEnum(
            schemas.GetProperty("ShipmentDetailView").GetProperty("properties").GetProperty("provider"),
            "manual", "ghn", "ghtk");
        OpenApiContractFixture.AssertOpenApiEnum(
            schemas.GetProperty("ShipmentDetailView").GetProperty("properties").GetProperty("status"),
            "created", "picked_up", "in_transit", "delivered", "failed", "returned", "lost", "cancelled");
        OpenApiContractFixture.AssertOpenApiEnum(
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

        // P2-06 / P3-03 Admin Orders schemas
        foreach (var name in new[] { "CreateAdminOrderRequest", "PatchAdminOrderRequest", "ConfirmAdminOrderRequest", "CancelAdminOrderRequest", "ExtendOrderPaymentRequest", "ReorderAdminOrderRequest" })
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

        foreach (var name in new[] { "AdminOrderListItemView", "AdminOrderCreatedView" })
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

        OpenApiContractFixture.AssertOpenApiEnum(schemas.GetProperty("CreateAdminOrderRequest").GetProperty("properties").GetProperty("salesChannel"),
            "zalo_personal", "zalo_oa", "facebook", "phone", "in_person", "other");
        OpenApiContractFixture.AssertOpenApiEnum(schemas.GetProperty("CreateAdminOrderRequest").GetProperty("properties").GetProperty("paymentMethod"),
            "cod", "bank_transfer");
    }
}
