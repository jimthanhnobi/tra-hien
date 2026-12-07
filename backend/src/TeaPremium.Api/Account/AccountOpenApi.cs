using System.Text.Json.Nodes;
using Microsoft.AspNetCore.OpenApi;
using Microsoft.OpenApi;
using TeaPremium.Application.Crm;
using TeaPremium.Application.Marketing;
using TeaPremium.Application.Orders;
using TeaPremium.Application.Pricing.Contracts;
using TeaPremium.Domain.Crm;
using TeaPremium.Domain.Marketing;
using TeaPremium.Domain.Orders;
using TeaPremium.Domain.Pricing;

namespace TeaPremium.Api.Account;

internal static class AccountOpenApi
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
    private static readonly string[] LoginProviders = [CustomerAccountRules.ProviderGoogle, CustomerAccountRules.ProviderZalo];
    private static readonly string[] AccountConsentChannels = [.. CustomerAccountRules.AccountConsentChannels];
    private static readonly string[] AccountConsentPurposes = [.. CustomerAccountRules.AccountConsentPurposes];
    private static readonly string[] AccountConsentStatuses =
    [
        CustomerAccountRules.ConsentStatusGranted,
        CustomerAccountRules.ConsentStatusRevoked,
        CustomerAccountRules.ConsentStatusNotSet
    ];
    private static readonly string[] AccountConsentSources = ["checkout", "account", "staff", "import", "link"];

    public static Task TransformAsync(OpenApiDocument document, OpenApiDocumentTransformerContext context, CancellationToken ct)
    {
        var schemas = document.Components!.Schemas!;

        foreach (var requestName in new[]
        {
            nameof(AccountRegisterRequest),
            nameof(AccountLoginRequest),
            nameof(AccountForgotPasswordRequest),
            nameof(AccountResetPasswordRequest),
            nameof(AccountChangePasswordRequest),
            nameof(AccountVerifyEmailRequest),
            nameof(AccountCompleteProfileRequest),
            nameof(AccountPatchProfileRequest),
            nameof(AccountCreateAddressRequest),
            nameof(AccountPatchAddressRequest),
            nameof(AccountCancelOrderRequest),
            nameof(AccountPutConsentsRequest)
        })
        {
            if (schemas.TryGetValue(requestName, out var raw) && raw is OpenApiSchema schema)
            {
                schema.AdditionalPropertiesAllowed = false;
            }
        }

        ConfigureRequired(schemas, nameof(AccountRegisterRequest), ["phone", "fullName", "password"], ["phone", "fullName", "password"]);
        ConfigureRequired(schemas, nameof(AccountLoginRequest), ["phone", "password"], ["phone", "password"]);
        ConfigureRequired(schemas, nameof(AccountForgotPasswordRequest), ["email"], ["email"]);
        ConfigureRequired(schemas, nameof(AccountResetPasswordRequest), ["token", "newPassword"], ["token", "newPassword"]);
        ConfigureRequired(schemas, nameof(AccountChangePasswordRequest), ["currentPassword", "newPassword"], ["currentPassword", "newPassword"]);
        ConfigureRequired(schemas, nameof(AccountVerifyEmailRequest), ["token"], ["token"]);
        ConfigureRequired(schemas, nameof(AccountCompleteProfileRequest), ["phone", "fullName"], ["phone", "fullName"]);
        ConfigureRequired(schemas, nameof(AccountPatchProfileRequest), [], ["fullName"]);
        ConfigureRequired(
            schemas,
            nameof(AccountCreateAddressRequest),
            ["receiverName", "receiverPhone", "provinceCode", "wardCode", "addressLine"],
            ["receiverName", "receiverPhone", "provinceCode", "wardCode", "addressLine", "isDefault"]);
        ConfigureRequired(
            schemas,
            nameof(AccountPatchAddressRequest),
            [],
            ["receiverName", "receiverPhone", "provinceCode", "wardCode", "addressLine", "isDefault"]);
        ConfigureRequired(schemas, nameof(AccountCancelOrderRequest), [], []);
        ConfigureRequired(schemas, nameof(AccountPutConsentsRequest), ["items"], ["items"]);
        ConfigurePutConsentsItemsSchema(schemas);

        // Account profile & consents enums
        SetArrayItemEnum(schemas, nameof(AccountProfileView), "linkedProviders", LoginProviders);
        SetEnum(schemas, nameof(AccountConsentItemView), "channel", AccountConsentChannels, nullable: false);
        SetEnum(schemas, nameof(AccountConsentItemView), "purpose", AccountConsentPurposes, nullable: false);
        SetEnum(schemas, nameof(AccountConsentItemView), "status", AccountConsentStatuses, nullable: false);
        SetEnum(schemas, nameof(AccountConsentItemView), "source", AccountConsentSources, nullable: true);

        // Account order summary & detail enums + numeric types
        SetEnum(schemas, nameof(AccountOrderSummaryView), "status", OrderStatuses, nullable: false);
        SetEnum(schemas, nameof(AccountOrderSummaryView), "paymentMethod", OrderPaymentMethods, nullable: false);
        SetEnum(schemas, nameof(AccountOrderSummaryView), "paymentStatus", OrderPaymentStatuses, nullable: false);
        StripStringNumericType(schemas, nameof(AccountOrderSummaryView), "totalVnd", "itemCount");

        SetEnum(schemas, nameof(AccountOrderDetailView), "status", OrderStatuses, nullable: false);
        SetEnum(schemas, nameof(AccountOrderDetailView), "paymentMethod", OrderPaymentMethods, nullable: false);
        SetEnum(schemas, nameof(AccountOrderDetailView), "paymentStatus", OrderPaymentStatuses, nullable: false);
        StripStringNumericType(
            schemas,
            nameof(AccountOrderDetailView),
            "subtotalVnd",
            "discountVnd",
            "shippingFeeVnd",
            "totalVnd",
            "paidVnd",
            "remainingVnd");

        StripStringNumericType(
            schemas,
            nameof(AccountOrderLineView),
            "quantity",
            "unitPriceVnd",
            "lineTotalVnd");

        SetEnum(schemas, nameof(AccountOrderShipmentView), "purpose", ShipmentPurpose.All, nullable: false);
        SetEnum(schemas, nameof(AccountOrderShipmentView), "status", ShipmentStatus.All, nullable: false);

        // Account referral & customer-bound vouchers (P5-05 / GAP-P5-09)
        StripStringNumericType(
            schemas,
            nameof(AccountReferralView),
            "welcomeDiscountVnd",
            "welcomeMinOrderVnd",
            "qualifyAfterDays",
            "maxRewardsPerYear",
            "rewardedThisYearCount");
        StripStringNumericType(
            schemas,
            nameof(AccountReferralSummaryView),
            "totalReferrals",
            "pendingCount",
            "qualifiedCount",
            "rewardedCount",
            "rejectedCount");
        SetEnum(schemas, nameof(AccountReferralHistoryItemView), "status", [.. ReferralRules.Statuses], nullable: false);
        StripStringNumericType(schemas, nameof(AccountReferralHistoryItemView), "welcomeDiscountVnd");
        SetEnum(schemas, nameof(AccountAvailableVoucherView), "kind", [.. VoucherRules.Kinds], nullable: false);
        SetEnum(schemas, nameof(AccountAvailableVoucherView), "discountType", [.. VoucherRules.DiscountTypes], nullable: false);
        SetEnum(schemas, nameof(AccountAvailableVoucherView), "status", [.. VoucherRules.Statuses], nullable: false);
        StripStringNumericType(
            schemas,
            nameof(AccountAvailableVoucherView),
            "discountValue",
            "maxDiscountVnd",
            "minOrderVnd",
            "usageLimit",
            "usedCount",
            "perCustomerLimit",
            "customerUsedCount");

        return Task.CompletedTask;
    }

    private static void ConfigurePutConsentsItemsSchema(IDictionary<string, IOpenApiSchema> schemas)
    {
        if (!schemas.TryGetValue(nameof(AccountPutConsentsRequest), out var raw)
            || raw is not OpenApiSchema requestSchema
            || requestSchema.Properties is null
            || !requestSchema.Properties.TryGetValue("items", out var itemsProp))
        {
            return;
        }

        var itemsArray = (OpenApiSchema)itemsProp.CreateShallowCopy();
        itemsArray.Type = JsonSchemaType.Array;
        itemsArray.Items = new OpenApiSchema
        {
            Type = JsonSchemaType.Object,
            AdditionalPropertiesAllowed = false,
            Required = new HashSet<string>(StringComparer.Ordinal) { "channel", "purpose", "granted" },
            Properties = new Dictionary<string, IOpenApiSchema>(StringComparer.Ordinal)
            {
                ["channel"] = new OpenApiSchema
                {
                    Type = JsonSchemaType.String,
                    Enum = AccountConsentChannels.Select(v => (JsonNode)JsonValue.Create(v)!).ToList()
                },
                ["purpose"] = new OpenApiSchema
                {
                    Type = JsonSchemaType.String,
                    Enum = AccountConsentPurposes.Select(v => (JsonNode)JsonValue.Create(v)!).ToList()
                },
                ["granted"] = new OpenApiSchema
                {
                    Type = JsonSchemaType.Boolean
                }
            }
        };
        requestSchema.Properties["items"] = itemsArray;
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

        if (required.Length > 0)
        {
            schema.Required = required.ToHashSet(StringComparer.Ordinal);
        }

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

    private static void SetArrayItemEnum(
        IDictionary<string, IOpenApiSchema> schemas,
        string schemaName,
        string field,
        string[] values)
    {
        if (!schemas.TryGetValue(schemaName, out var raw) || raw is not OpenApiSchema schema
            || schema.Properties is null || !schema.Properties.TryGetValue(field, out var prop))
        {
            return;
        }

        var copy = (OpenApiSchema)prop.CreateShallowCopy();
        copy.Type = JsonSchemaType.Array;
        copy.Items = new OpenApiSchema
        {
            Type = JsonSchemaType.String,
            Enum = values.Select(v => (JsonNode)JsonValue.Create(v)!).ToList()
        };
        schema.Properties[field] = copy;
    }
}
