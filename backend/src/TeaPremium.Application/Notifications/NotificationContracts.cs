using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace TeaPremium.Application.Notifications;

public static class NotificationChannels
{
    public const string Telegram = "telegram";
    public const string Email = "email";
}

public static class NotificationTemplateNames
{
    // P2-13 shop templates (BR-PLT-03 + GAP-03 3A).
    public const string OrderPlacedShop = "order_placed_shop";
    public const string DailyDigestShop = "daily_digest_shop";
    public const string InventoryReconciliationShop = "inventory_reconciliation_shop";
    public const string OutboxDeadShop = "outbox_dead_shop";
    public const string SeoAuditWeeklyShop = "seo_audit_weekly_shop";
    public const string JobFailureShop = "job_failure_shop";

    // Reserved customer template keys from BR-PLT-03 for P3-06 / P5-05.
    public const string OrderPlacedCustomer = "order_placed_customer";
    public const string PaymentReceivedCustomer = "payment_received_customer";
    public const string OrderShippedCustomer = "order_shipped_customer";
    public const string OrderCancelledCustomer = "order_cancelled_customer";
    public const string ReferralRewardCustomer = "referral_reward_customer";
    public const string ReviewRequestCustomer = "review_request_customer";

    // P3-05 customer account security email templates (GAP-P305-01).
    public const string AccountPasswordReset = "account_password_reset";
    public const string AccountEmailVerification = "account_email_verification";

    public static bool IsCustomerOrderTemplate(string template) => template is
        OrderPlacedCustomer or PaymentReceivedCustomer or OrderShippedCustomer or OrderCancelledCustomer;

    public static bool IsCustomerAccountTemplate(string template) => template is
        AccountPasswordReset or AccountEmailVerification;

    public static bool IsReferralRewardTemplate(string template) =>
        string.Equals(template, ReferralRewardCustomer, StringComparison.Ordinal);

    public static bool IsReviewRequestTemplate(string template) =>
        string.Equals(template, ReviewRequestCustomer, StringComparison.Ordinal);
}

public static class NotificationRefTypes
{
    public const string Order = "order";
    public const string OrderLine = "order_line";
    public const string CustomerAccount = "customer_account";
    public const string Referral = "referral";
    public const string DailyDigest = "daily_digest";
    public const string InventoryReconciliation = "inventory_reconciliation";
    public const string OutboxDead = "outbox_dead";
    public const string SeoAuditWeekly = "seo_audit_weekly";
    public const string JobFailure = "job_failure";
}

public static class NotificationContracts
{
    public const string OrderPlacedMessageType = "OrderPlaced";
    public const string DeliveryMessageType = "NotificationDelivery";
    public const int DailyDigestLowStockMaxItems = 10;
    public const int TelegramMaxMessageLength = 4096;

    // GAP-02 = 2A (ASSUMPTION owner-approved 2026-11-23): shared 24-hour expiring payment window.
    public static readonly TimeSpan OrderPaymentExpiringWindow = TimeSpan.FromHours(24);
    public static readonly TimeOnly DailyDigestScheduledVietnamTime = new(8, 0);

    public static string NormalizeTelegramChatId(string chatId) => chatId.Trim();

    public static string NormalizeEmail(string email) => email.Trim().ToLowerInvariant();

    public static string HashRecipient(string normalizedRecipient)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(normalizedRecipient);
        return Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(normalizedRecipient)));
    }

    public static bool ShouldDeliverForWatermark(DateTime occurredAtUtc, DateTime? settingUpdatedAtUtc) =>
        settingUpdatedAtUtc is { } updatedAt && occurredAtUtc >= updatedAt;

    public static IReadOnlyList<string> DeduplicateShopEmails(IEnumerable<string?> rawEmails)
    {
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var result = new List<string>();
        foreach (var raw in rawEmails)
        {
            if (string.IsNullOrWhiteSpace(raw) || raw.Any(char.IsControl)) continue;
            var trimmed = raw.Trim();
            if (!EmailSecurity.IsValidEmailAddress(trimmed)) continue;
            if (seen.Add(trimmed))
                result.Add(trimmed);
        }
        return result;
    }

    public static Guid DailyDigestRefId(DateOnly vietnamDate) =>
        DeterministicGuid($"TeaPremium.Notification:{NotificationTemplateNames.DailyDigestShop}:{vietnamDate.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)}");

    public static Guid SeoAuditWeeklyRefId(DateOnly vietnamMondayDate) =>
        DeterministicGuid($"TeaPremium.Notification:{NotificationTemplateNames.SeoAuditWeeklyShop}:{vietnamMondayDate.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)}");

    public static Guid JobFailureRefId(string jobName, DateOnly vietnamDate) =>
        DeterministicGuid($"TeaPremium.Notification:{NotificationTemplateNames.JobFailureShop}:{jobName}:{vietnamDate.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)}");

    public static Guid InventoryReconciliationRefId(Guid variantId, DateOnly vietnamDate) =>
        DeterministicGuid($"TeaPremium.Notification:{NotificationTemplateNames.InventoryReconciliationShop}:{variantId:D}:{vietnamDate.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)}");

    public static Guid CustomerOrderDeliveryId(Guid orderId, string template) =>
        DeterministicGuid($"TeaPremium.NotificationDelivery:{NotificationChannels.Email}:{orderId:D}:{template}");

    public static Guid ReferralRewardDeliveryId(Guid referralId) =>
        DeterministicGuid($"TeaPremium.NotificationDelivery:{NotificationChannels.Email}:{referralId:D}:{NotificationTemplateNames.ReferralRewardCustomer}");

    public static Guid ReviewRequestDeliveryId(Guid orderLineId) =>
        DeterministicGuid($"TeaPremium.NotificationDelivery:{NotificationChannels.Email}:{orderLineId:D}:{NotificationTemplateNames.ReviewRequestCustomer}");

    private static Guid DeterministicGuid(string input)
    {
        Span<byte> hash = stackalloc byte[32];
        SHA256.HashData(Encoding.UTF8.GetBytes(input), hash);
        Span<byte> bytes = stackalloc byte[16];
        hash[..16].CopyTo(bytes);
        // Set RFC 4122 version 5 / variant bits for stable UUID formatting.
        bytes[6] = (byte)((bytes[6] & 0x0F) | 0x50);
        bytes[8] = (byte)((bytes[8] & 0x3F) | 0x80);
        return new Guid(bytes, bigEndian: true);
    }
}

// BR-PLT-03 order_placed_shop: statically excludes customer PII (phone, address, name, email, notes) and costs.
public sealed record OrderPlacedNotification(
    Guid OrderId,
    string OrderCode,
    long TotalVnd,
    string PaymentMethod,
    int ItemCount,
    bool IsBackfilled = false)
{
    private static readonly JsonSerializerOptions WriteOptions = new(JsonSerializerDefaults.Web);
    private static readonly JsonSerializerOptions ReadOptions = new(JsonSerializerDefaults.Web)
    {
        PropertyNameCaseInsensitive = true,
        AllowDuplicateProperties = false,
        NumberHandling = JsonNumberHandling.Strict
    };

    public static string Serialize(OrderPlacedNotification value) =>
        JsonSerializer.Serialize(value, WriteOptions);

    public static bool TryParse(string? payload, out OrderPlacedNotification value)
    {
        value = null!;
        if (string.IsNullOrWhiteSpace(payload)) return false;
        try
        {
            using var document = JsonDocument.Parse(payload);
            if (document.RootElement.ValueKind != JsonValueKind.Object) return false;
            var parsed = document.RootElement.Deserialize<OrderPlacedNotification>(ReadOptions);
            if (parsed is null
                || parsed.OrderId == Guid.Empty
                || string.IsNullOrWhiteSpace(parsed.OrderCode)
                || parsed.OrderCode.Length > 40
                || parsed.OrderCode.Any(char.IsControl)
                || parsed.TotalVnd < 0
                || parsed.PaymentMethod is not ("cod" or "bank_transfer")
                || parsed.ItemCount <= 0)
                return false;
            value = parsed;
            return true;
        }
        catch (JsonException)
        {
            return false;
        }
    }
}

public sealed record CustomerOrderDelivery(DateTimeOffset OccurredAt, bool PaymentExpired);

// GAP-P305-01: outbox carries only ciphertext ProtectedToken from ITimeLimitedDataProtector (zero plaintext email/password/secret).
public sealed record CustomerAccountDelivery(Guid AccountId, string ProtectedToken);

// P5-05 / BR-MKT-07 / BR-PLT-03: outbox carries only non-PII IDs; live email and reward voucher details are loaded at delivery time.
public sealed record ReferralRewardDelivery(Guid ReferrerCustomerId, Guid VoucherId);

// P5-07 / BR-SEO-90 / GAP-P5-11: outbox carries only non-PII IDs + ciphertext ProtectedToken; live contact_email and product snapshot are loaded at delivery time.
// MoreItems holds the other products of the same order, so one order gets one email; it is absent for a single product.
public sealed record ReviewRequestDelivery(
    Guid OrderLineId,
    Guid OrderId,
    string ProtectedToken,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] IReadOnlyList<ReviewRequestItem>? MoreItems = null)
{
    [JsonIgnore]
    public IEnumerable<ReviewRequestItem> Items => [new(OrderLineId, ProtectedToken), .. MoreItems ?? []];
}

public sealed record ReviewRequestItem(Guid OrderLineId, string ProtectedToken);

// Customer content is rendered at delivery time. The payload carries no plaintext recipient or tracking data.
public sealed record NotificationDeliveryPayload(
    string Channel,
    string Template,
    string RefType,
    Guid RefId,
    string RecipientHash,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Subject,
    string TextBody,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? HtmlBody,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] CustomerOrderDelivery? CustomerOrder = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] CustomerAccountDelivery? CustomerAccount = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] ReferralRewardDelivery? ReferralReward = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] ReviewRequestDelivery? ReviewRequest = null)
{
    private static readonly JsonSerializerOptions WriteOptions = new(JsonSerializerDefaults.Web);
    private static readonly JsonSerializerOptions ReadOptions = new(JsonSerializerDefaults.Web)
    {
        PropertyNameCaseInsensitive = true,
        AllowDuplicateProperties = false,
        UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow,
        NumberHandling = JsonNumberHandling.Strict
    };

    public static string Serialize(NotificationDeliveryPayload value) =>
        JsonSerializer.Serialize(value, WriteOptions);

    public static bool TryParse(string? payload, out NotificationDeliveryPayload value)
    {
        value = null!;
        if (string.IsNullOrWhiteSpace(payload)) return false;
        try
        {
            using var document = JsonDocument.Parse(payload);
            if (document.RootElement.ValueKind != JsonValueKind.Object) return false;
            var parsed = document.RootElement.Deserialize<NotificationDeliveryPayload>(ReadOptions);
            if (parsed is null
                || parsed.Channel is not (NotificationChannels.Telegram or NotificationChannels.Email)
                || string.IsNullOrWhiteSpace(parsed.Template)
                || parsed.Template.Length > 64
                || parsed.Template.Any(char.IsControl)
                || string.IsNullOrWhiteSpace(parsed.RefType)
                || parsed.RefType.Length > 64
                || parsed.RefType.Any(char.IsControl)
                || parsed.RefId == Guid.Empty
                || !IsSha256Hex(parsed.RecipientHash)
                || !HasValidContent(parsed))
                return false;
            value = parsed;
            return true;
        }
        catch (JsonException)
        {
            return false;
        }
    }

    private static bool HasValidContent(NotificationDeliveryPayload delivery)
    {
        if (NotificationTemplateNames.IsCustomerOrderTemplate(delivery.Template))
        {
            return delivery.Channel == NotificationChannels.Email
                && delivery.RefType == NotificationRefTypes.Order
                && delivery.CustomerOrder is { } order
                && delivery.CustomerAccount is null
                && delivery.ReferralReward is null
                && delivery.ReviewRequest is null
                && order.OccurredAt != default
                && (!order.PaymentExpired || delivery.Template == NotificationTemplateNames.OrderCancelledCustomer)
                && delivery.Subject is null && delivery.TextBody == "" && delivery.HtmlBody is null;
        }

        if (NotificationTemplateNames.IsCustomerAccountTemplate(delivery.Template))
        {
            return delivery.Channel == NotificationChannels.Email
                && delivery.RefType == NotificationRefTypes.CustomerAccount
                && delivery.CustomerOrder is null
                && delivery.ReferralReward is null
                && delivery.ReviewRequest is null
                && delivery.CustomerAccount is { } account
                && account.AccountId != Guid.Empty
                && !string.IsNullOrWhiteSpace(account.ProtectedToken)
                && account.ProtectedToken.Length <= 4096
                && !account.ProtectedToken.Any(char.IsControl)
                && delivery.Subject is null && delivery.TextBody == "" && delivery.HtmlBody is null;
        }

        if (NotificationTemplateNames.IsReferralRewardTemplate(delivery.Template))
        {
            return delivery.Channel == NotificationChannels.Email
                && delivery.RefType == NotificationRefTypes.Referral
                && delivery.CustomerOrder is null
                && delivery.CustomerAccount is null
                && delivery.ReviewRequest is null
                && delivery.ReferralReward is { } reward
                && reward.ReferrerCustomerId != Guid.Empty
                && reward.VoucherId != Guid.Empty
                && delivery.Subject is null && delivery.TextBody == "" && delivery.HtmlBody is null;
        }

        if (NotificationTemplateNames.IsReviewRequestTemplate(delivery.Template))
        {
            return delivery.Channel == NotificationChannels.Email
                && delivery.RefType == NotificationRefTypes.OrderLine
                && delivery.CustomerOrder is null
                && delivery.CustomerAccount is null
                && delivery.ReferralReward is null
                && delivery.ReviewRequest is { } review
                && review.OrderId != Guid.Empty
                && review.Items.All(item => item is not null
                    && item.OrderLineId != Guid.Empty
                    && !string.IsNullOrWhiteSpace(item.ProtectedToken)
                    && item.ProtectedToken.Length <= 4096
                    && !item.ProtectedToken.Any(char.IsControl))
                && delivery.Subject is null && delivery.TextBody == "" && delivery.HtmlBody is null;
        }

        return delivery.CustomerOrder is null
            && delivery.CustomerAccount is null
            && delivery.ReferralReward is null
            && delivery.ReviewRequest is null
            && !string.IsNullOrWhiteSpace(delivery.TextBody);
    }

    private static bool IsSha256Hex(string? value) =>
        value is { Length: 64 } && value.All(c => c is (>= '0' and <= '9') or (>= 'a' and <= 'f'));
}

// BR-PLT-03 daily_digest_shop: statically excludes PII, artisan/product names, and cost fields.
public sealed record DailyDigestLowStockItem(string Sku, int Available, int LowStockThreshold);

public sealed record DailyDigestSnapshot(
    DateOnly VietnamDate,
    long PendingConfirmationOrders,
    long ExpiringPaymentOrders,
    long UnsettledCodCount,
    long UnsettledCodTotalVnd,
    long FollowUpsDueToday,
    long LowStockTotal,
    IReadOnlyList<DailyDigestLowStockItem> LowStockItems,
    long ReconciliationMismatchTotal,
    long DeadOutboxCount);

public interface IDailyDigestRead
{
    Task<DailyDigestSnapshot> ReadAsync(DateTimeOffset nowUtc, CancellationToken cancellationToken);
}

// GAP-03 3A immediate technical shop alerts: statically free of PII, artisan/product names, and costs.
public sealed record InventoryReconciliationAlertModel(
    Guid VariantId,
    string Sku,
    int OnHand,
    long LedgerQuantity,
    DateOnly VietnamDate,
    int Reserved = 0,
    long ActiveReservationQuantity = 0);

public sealed record OutboxDeadAlertModel(
    Guid MessageId,
    string MessageType,
    int Attempts,
    string ErrorCode);

// FailureKind holds exception type names and a PostgreSQL error code, never a message.
public sealed record JobFailureAlertModel(string JobName, int Failures, string FailureKind);

// BR-SEO-60 weekly Monday 08:00 VN Telegram summary: strictly zero PII, entity titles, or customer data.
public sealed record SeoAuditWeeklySummaryModel(
    DateOnly VietnamDate,
    int AuditedPages,
    int TotalErrors,
    int TotalWarnings,
    IReadOnlyDictionary<string, int> ErrorsByCode,
    IReadOnlyDictionary<string, int> WarningsByCode);
