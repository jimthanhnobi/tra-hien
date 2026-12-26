namespace TeaPremium.IntegrationTests.OpenApi;

public sealed class OpenApiAccountContractTests
{
    private static readonly string[] ExpectedAccountOperations =
    [
        "DELETE /api/v1/account/addresses/{id}",
        "GET /api/v1/account/addresses",
        "GET /api/v1/account/auth/csrf",
        "GET /api/v1/account/auth/google/callback",
        "GET /api/v1/account/auth/google/start",
        "GET /api/v1/account/consents",
        "GET /api/v1/account/orders",
        "GET /api/v1/account/orders/{code}",
        "GET /api/v1/account/profile",
        "GET /api/v1/account/referral",
        "PATCH /api/v1/account/addresses/{id}",
        "PATCH /api/v1/account/profile",
        "POST /api/v1/account/addresses",
        "POST /api/v1/account/auth/change-password",
        "POST /api/v1/account/auth/complete-profile",
        "POST /api/v1/account/auth/forgot-password",
        "POST /api/v1/account/auth/login",
        "POST /api/v1/account/auth/logout",
        "POST /api/v1/account/auth/register",
        "POST /api/v1/account/auth/reset-password",
        "POST /api/v1/account/auth/verify-email",
        "POST /api/v1/account/orders/{code}/cancel",
        "POST /api/v1/account/profile/send-email-verification",
        "PUT /api/v1/account/consents"
    ];

    [Fact]
    public async Task AccountPublishesTwentyThreeOperationsAndStrictSchemasWithoutSecretsOrCosts()
    {
        using var document = await OpenApiContractFixture.GetDocumentAsync();
        var paths = document.RootElement.GetProperty("paths");
        var schemas = document.RootElement.GetProperty("components").GetProperty("schemas");

        var accountOps = paths.EnumerateObject()
            .Where(p => p.Name.StartsWith("/api/v1/account/", StringComparison.Ordinal))
            .SelectMany(path => path.Value.EnumerateObject()
                .Where(op => op.Name is "get" or "post" or "put" or "patch" or "delete")
                .Select(op => $"{op.Name.ToUpperInvariant()} {path.Name}"))
            .OrderBy(x => x, StringComparer.Ordinal)
            .ToArray();

        Assert.Equal(ExpectedAccountOperations, accountOps);

        // Shared CSRF contract
        var accountCsrf = paths.GetProperty("/api/v1/account/auth/csrf").GetProperty("get");
        Assert.Equal("#/components/schemas/CsrfResponse", accountCsrf.GetProperty("responses").GetProperty("200")
            .GetProperty("content").GetProperty("application/json").GetProperty("schema").GetProperty("$ref").GetString());

        // Neutral 202 Accepted contracts (G31 / GAP-P305-01)
        var forgotPost = paths.GetProperty("/api/v1/account/auth/forgot-password").GetProperty("post");
        var forgotResponses = forgotPost.GetProperty("responses");
        Assert.True(forgotResponses.TryGetProperty("202", out var forgot202));
        Assert.False(forgotResponses.TryGetProperty("200", out _));
        Assert.False(forgotResponses.TryGetProperty("404", out _));
        Assert.Equal("#/components/schemas/AccountActionAcceptedResponse",
            forgot202.GetProperty("content").GetProperty("application/json").GetProperty("schema").GetProperty("$ref").GetString());

        var sendVerifyPost = paths.GetProperty("/api/v1/account/profile/send-email-verification").GetProperty("post");
        Assert.Equal("#/components/schemas/AccountActionAcceptedResponse",
            sendVerifyPost.GetProperty("responses").GetProperty("202")
                .GetProperty("content").GetProperty("application/json").GetProperty("schema").GetProperty("$ref").GetString());

        // Google OAuth redirect contracts (GAP-P305-02)
        Assert.True(paths.GetProperty("/api/v1/account/auth/google/start").GetProperty("get").GetProperty("responses").TryGetProperty("302", out _));
        Assert.True(paths.GetProperty("/api/v1/account/auth/google/callback").GetProperty("get").GetProperty("responses").TryGetProperty("302", out _));

        // 201 Created contracts
        Assert.Equal("#/components/schemas/AccountAuthResponse",
            paths.GetProperty("/api/v1/account/auth/register").GetProperty("post").GetProperty("responses").GetProperty("201")
                .GetProperty("content").GetProperty("application/json").GetProperty("schema").GetProperty("$ref").GetString());
        Assert.Equal("#/components/schemas/AccountAuthResponse",
            paths.GetProperty("/api/v1/account/auth/complete-profile").GetProperty("post").GetProperty("responses").GetProperty("201")
                .GetProperty("content").GetProperty("application/json").GetProperty("schema").GetProperty("$ref").GetString());
        Assert.Equal("#/components/schemas/AccountAddressView",
            paths.GetProperty("/api/v1/account/addresses").GetProperty("post").GetProperty("responses").GetProperty("201")
                .GetProperty("content").GetProperty("application/json").GetProperty("schema").GetProperty("$ref").GetString());

        // Strict JSON request schemas (additionalProperties: false)
        foreach (var reqName in new[]
        {
            "AccountRegisterRequest",
            "AccountLoginRequest",
            "AccountForgotPasswordRequest",
            "AccountResetPasswordRequest",
            "AccountChangePasswordRequest",
            "AccountVerifyEmailRequest",
            "AccountCompleteProfileRequest",
            "AccountPatchProfileRequest",
            "AccountCreateAddressRequest",
            "AccountPatchAddressRequest",
            "AccountCancelOrderRequest",
            "AccountPutConsentsRequest"
        })
        {
            Assert.False(schemas.GetProperty(reqName).GetProperty("additionalProperties").GetBoolean());
        }

        // PUT /api/v1/account/consents strict request item schema & response enums (P5-06 / GAP-P5-05)
        var putConsentsItemSchema = schemas.GetProperty("AccountPutConsentsRequest")
            .GetProperty("properties").GetProperty("items").GetProperty("items");
        Assert.False(putConsentsItemSchema.GetProperty("additionalProperties").GetBoolean());
        var putConsentItemProps = putConsentsItemSchema.GetProperty("properties");
        OpenApiContractFixture.AssertOpenApiEnum(putConsentItemProps.GetProperty("channel"), "zalo_personal", "email", "sms", "zalo_oa");
        OpenApiContractFixture.AssertOpenApiEnum(putConsentItemProps.GetProperty("purpose"), "marketing_new_products", "marketing_promotions");

        var consentItemProps = schemas.GetProperty("AccountConsentItemView").GetProperty("properties");
        OpenApiContractFixture.AssertOpenApiEnum(consentItemProps.GetProperty("channel"), "zalo_personal", "email", "sms", "zalo_oa");
        OpenApiContractFixture.AssertOpenApiEnum(consentItemProps.GetProperty("purpose"), "marketing_new_products", "marketing_promotions");
        OpenApiContractFixture.AssertOpenApiEnum(consentItemProps.GetProperty("status"), "granted", "revoked", "not_set");
        var sourceSchema = consentItemProps.GetProperty("source");
        Assert.Equal(
            ["null", "string"],
            sourceSchema.GetProperty("type").EnumerateArray().Select(v => v.GetString()).Order(StringComparer.Ordinal));
        Assert.Equal(
            ["checkout", "account", "staff", "import", "link"],
            sourceSchema.GetProperty("enum").EnumerateArray().Select(v => v.GetString()));
        Assert.False(consentItemProps.TryGetProperty("evidence", out _));
        Assert.False(consentItemProps.TryGetProperty("capturedBy", out _));

        // PATCH profile cannot change phone in Phase 2 (05-api.md §3)
        var patchProfileProps = schemas.GetProperty("AccountPatchProfileRequest").GetProperty("properties");
        Assert.True(patchProfileProps.TryGetProperty("fullName", out _));
        Assert.True(patchProfileProps.TryGetProperty("email", out _));
        Assert.False(patchProfileProps.TryGetProperty("phone", out _));
        Assert.False(patchProfileProps.TryGetProperty("phoneE164", out _));

        // Profile response enum & zero secrets
        var profileProps = schemas.GetProperty("AccountProfileView").GetProperty("properties");
        OpenApiContractFixture.AssertOpenApiEnum(profileProps.GetProperty("linkedProviders").GetProperty("items"), "google", "zalo");

        // Account order enums & strict integers
        var orderSummaryProps = schemas.GetProperty("AccountOrderSummaryView").GetProperty("properties");
        OpenApiContractFixture.AssertOpenApiEnum(orderSummaryProps.GetProperty("status"),
            "pending", "confirmed", "shipping", "delivered", "delivery_failed", "cancelled");
        OpenApiContractFixture.AssertOpenApiEnum(orderSummaryProps.GetProperty("paymentMethod"), "cod", "bank_transfer");
        OpenApiContractFixture.AssertOpenApiEnum(orderSummaryProps.GetProperty("paymentStatus"),
            "unpaid", "partially_paid", "paid", "partially_refunded", "refunded");
        Assert.Equal("integer", orderSummaryProps.GetProperty("totalVnd").GetProperty("type").GetString());
        Assert.Equal("integer", orderSummaryProps.GetProperty("itemCount").GetProperty("type").GetString());

        var orderDetailProps = schemas.GetProperty("AccountOrderDetailView").GetProperty("properties");
        OpenApiContractFixture.AssertOpenApiEnum(orderDetailProps.GetProperty("status"),
            "pending", "confirmed", "shipping", "delivered", "delivery_failed", "cancelled");
        OpenApiContractFixture.AssertOpenApiEnum(orderDetailProps.GetProperty("paymentMethod"), "cod", "bank_transfer");
        OpenApiContractFixture.AssertOpenApiEnum(orderDetailProps.GetProperty("paymentStatus"),
            "unpaid", "partially_paid", "paid", "partially_refunded", "refunded");
        foreach (var intField in new[] { "subtotalVnd", "discountVnd", "shippingFeeVnd", "totalVnd", "paidVnd", "remainingVnd" })
            Assert.Equal("integer", orderDetailProps.GetProperty(intField).GetProperty("type").GetString());

        var shipmentProps = schemas.GetProperty("AccountOrderShipmentView").GetProperty("properties");
        OpenApiContractFixture.AssertOpenApiEnum(shipmentProps.GetProperty("purpose"), "order", "replacement");
        OpenApiContractFixture.AssertOpenApiEnum(shipmentProps.GetProperty("status"),
            "created", "picked_up", "in_transit", "delivered", "failed", "returned", "lost", "cancelled");

        // Zero secrets, zero costs, zero internal staff fields across all Account response DTOs
        foreach (var viewName in new[]
        {
            "AccountProfileView",
            "AccountAuthResponse",
            "AccountAddressView",
            "AccountConsentsView",
            "AccountConsentItemView",
            "AccountOrderSummaryView",
            "AccountOrderDetailView",
            "AccountOrderShippingView",
            "AccountOrderLineView",
            "AccountOrderShipmentView"
        })
        {
            var props = schemas.GetProperty(viewName).GetProperty("properties");
            Assert.All(props.EnumerateObject(), prop =>
            {
                Assert.DoesNotContain("passwordHash", prop.Name, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain("securityStamp", prop.Name, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain("providerKey", prop.Name, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain("tokenHash", prop.Name, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain("cost", prop.Name, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain("profit", prop.Name, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain("internalNote", prop.Name, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain("discountNote", prop.Name, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain("statusReason", prop.Name, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain("priceOverrideReason", prop.Name, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain("createdByStaffId", prop.Name, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain("rowVersion", prop.Name, StringComparison.OrdinalIgnoreCase);
            });
        }
    }
}
