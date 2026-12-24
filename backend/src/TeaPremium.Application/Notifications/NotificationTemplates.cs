using System.Globalization;
using System.Net.Mail;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Unicode;

namespace TeaPremium.Application.Notifications;

public sealed record RenderedShopNotification(
    string TelegramHtml,
    string EmailSubject,
    string EmailPlainText,
    string EmailHtml);

public sealed record RenderedCustomerEmail(string Subject, string PlainText, string Html);

public sealed record ReviewInvitationProduct(string ProductName, string ProtectedToken);

public static class TelegramHtml
{
    public static string Escape(string? value) => EscapeCore(value, allowNewLines: false);

    public static string EscapeMultiline(string? value) => EscapeCore(value, allowNewLines: true);

    private static string EscapeCore(string? value, bool allowNewLines)
    {
        if (string.IsNullOrEmpty(value)) return string.Empty;
        var sb = new StringBuilder(value.Length + 8);
        foreach (var c in value)
        {
            if (char.IsControl(c))
            {
                if (allowNewLines && c == '\n') sb.Append('\n');
                continue;
            }
            switch (c)
            {
                case '&': sb.Append("&amp;"); break;
                case '<': sb.Append("&lt;"); break;
                case '>': sb.Append("&gt;"); break;
                case '"': sb.Append("&quot;"); break;
                default: sb.Append(c); break;
            }
        }
        return sb.ToString();
    }
}

public static class TelegramMarkdownV2
{
    // Reserved characters per Telegram Bot API MarkdownV2 specification plus backslash.
    private static readonly HashSet<char> Reserved =
    [
        '_', '*', '[', ']', '(', ')', '~', '`', '>', '#', '+', '-', '=', '|', '{', '}', '.', '!', '\\'
    ];

    public static string Escape(string? value)
    {
        if (string.IsNullOrEmpty(value)) return string.Empty;
        var sb = new StringBuilder(value.Length + 16);
        foreach (var c in value)
        {
            if (char.IsControl(c))
            {
                if (c == '\n') sb.Append('\n');
                continue;
            }
            if (Reserved.Contains(c))
                sb.Append('\\');
            sb.Append(c);
        }
        return sb.ToString();
    }
}

public static class EmailSecurity
{
    // Matches schema.sql:563 (^[^@\s]+@[^@\s]+\.[^@\s]+$) and blocks whitespace, angle brackets, quotes, and controls.
    public static bool IsValidEmailAddress(string? value)
    {
        if (string.IsNullOrWhiteSpace(value) || value.Length > 254)
            return false;

        foreach (var c in value)
        {
            if (char.IsControl(c) || char.IsWhiteSpace(c) || c is '<' or '>' or '"')
                return false;
        }

        var atIndex = value.IndexOf('@');
        if (atIndex <= 0 || atIndex != value.LastIndexOf('@'))
            return false;

        var domain = value.AsSpan(atIndex + 1);
        var dotIndex = domain.IndexOf('.');
        if (dotIndex <= 0 || domain[0] == '.' || domain[^1] == '.' || domain.Contains("..", StringComparison.Ordinal))
            return false;

        return MailAddress.TryCreate(value, out var parsed)
            && string.Equals(parsed.Address, value, StringComparison.Ordinal);
    }

    public static string ValidateHeaderValue(string? value)
    {
        if (string.IsNullOrWhiteSpace(value) || value.Any(char.IsControl))
            throw new NotificationDeliveryException("invalid_email_header");
        return value.Trim();
    }

    public static string ValidateRecipient(string? value)
    {
        if (string.IsNullOrWhiteSpace(value) || value.Any(char.IsControl))
            throw new NotificationDeliveryException("invalid_email_recipient");
        var trimmed = value.Trim();
        if (!IsValidEmailAddress(trimmed))
            throw new NotificationDeliveryException("invalid_email_recipient");
        return trimmed;
    }
}

// BR-PLT-03: Vietnamese notification templates stored in code.
public static class NotificationTemplates
{
    private static readonly HtmlEncoder VietnameseHtmlEncoder = HtmlEncoder.Create(UnicodeRanges.All);

    private static readonly NumberFormatInfo VndNumberFormat = new()
    {
        NumberGroupSeparator = ".",
        NumberDecimalDigits = 0
    };

    public static string FormatVnd(long amountVnd) =>
        amountVnd.ToString("N0", VndNumberFormat) + " đ";

    // BR-PLT-03: only the order code and the original carrier/tracking fields enter these templates.
    public static RenderedCustomerEmail RenderCustomerOrder(
        string template, string orderCode, bool paymentExpired, string? carrierName = null, string? trackingCode = null)
    {
        var (title, content) = template switch
        {
            NotificationTemplateNames.OrderPlacedCustomer =>
                ("Đã đặt đơn", "Trà Tâm Giao đã tiếp nhận đơn hàng của bạn."),
            NotificationTemplateNames.PaymentReceivedCustomer =>
                ("Đã nhận thanh toán", "Trà Tâm Giao đã nhận đủ tiền thanh toán cho đơn hàng của bạn."),
            NotificationTemplateNames.OrderShippedCustomer =>
                ("Đơn hàng đang giao", "Đơn hàng của bạn đang được giao."),
            NotificationTemplateNames.OrderCancelledCustomer when paymentExpired =>
                ("Đơn hàng đã hủy", "Đơn hàng của bạn đã được hủy do hết hạn thanh toán."),
            NotificationTemplateNames.OrderCancelledCustomer =>
                ("Đơn hàng đã hủy", "Đơn hàng của bạn đã được hủy."),
            _ => throw new NotificationDeliveryException("invalid_notification_payload")
        };

        var subject = EmailSecurity.ValidateHeaderValue($"{title} #{orderCode}");
        var lines = new List<string> { content };
        if (template == NotificationTemplateNames.OrderShippedCustomer)
        {
            if (!string.IsNullOrWhiteSpace(carrierName))
                lines.Add($"Đơn vị vận chuyển: {carrierName}");
            if (!string.IsNullOrWhiteSpace(trackingCode))
                lines.Add($"Mã vận đơn: {trackingCode}");
        }

        var encoder = VietnameseHtmlEncoder;
        return new(subject, subject + "\n\n" + string.Join('\n', lines),
            $"<h2>{encoder.Encode(subject)}</h2>" + string.Concat(lines.Select(line => $"<p>{encoder.Encode(line)}</p>")));
    }

    // GAP-P305-01: customer account security emails (password reset 30m, email verification 24h).
    // Only the protected ciphertext token and safe store link enter these templates (no PII or raw secrets).
    public static RenderedCustomerEmail RenderCustomerAccountEmail(
        string template, string protectedToken, string? storeBaseUrl)
    {
        if (string.IsNullOrWhiteSpace(protectedToken) || protectedToken.Any(char.IsControl))
            throw new NotificationDeliveryException("invalid_notification_payload");

        var encodedToken = Uri.EscapeDataString(protectedToken);
        var (subjectRaw, intro, actionLabel, expiryNote, relativePath) = template switch
        {
            NotificationTemplateNames.AccountPasswordReset => (
                "Trà Tâm Giao — Đặt lại mật khẩu tài khoản",
                "Bạn (hoặc ai đó) vừa yêu cầu đặt lại mật khẩu cho tài khoản Trà Tâm Giao của bạn.",
                "Đặt lại mật khẩu",
                "Liên kết này có hiệu lực trong 30 phút và chỉ sử dụng được một lần. Nếu bạn không yêu cầu, hãy bỏ qua email này.",
                $"/tai-khoan/dat-lai-mat-khau?token={encodedToken}"),
            NotificationTemplateNames.AccountEmailVerification => (
                "Trà Tâm Giao — Xác minh địa chỉ email tài khoản",
                "Vui lòng xác minh địa chỉ email cho tài khoản Trà Tâm Giao của bạn để bật tính năng khôi phục mật khẩu và liên kết đăng nhập an toàn.",
                "Xác minh email",
                "Liên kết này có hiệu lực trong 24 giờ. Nếu bạn không yêu cầu, hãy bỏ qua email này.",
                $"/tai-khoan/xac-minh-email?token={encodedToken}"),
            _ => throw new NotificationDeliveryException("invalid_notification_payload")
        };

        var subject = EmailSecurity.ValidateHeaderValue(subjectRaw);
        var link = BuildSafeStoreLink(storeBaseUrl, relativePath);

        var plainLines = new List<string> { intro };
        if (link is not null)
        {
            plainLines.Add($"{actionLabel}: {link}");
        }
        plainLines.Add(expiryNote);

        var encoder = VietnameseHtmlEncoder;
        var html = new StringBuilder(512);
        html.Append("<!DOCTYPE html><html lang=\"vi\"><body>");
        html.Append("<h2>").Append(encoder.Encode(subject)).Append("</h2>");
        html.Append("<p>").Append(encoder.Encode(intro)).Append("</p>");
        if (link is not null)
        {
            html.Append("<p><a href=\"").Append(encoder.Encode(link)).Append("\">")
                .Append(encoder.Encode(actionLabel)).Append("</a></p>");
        }
        html.Append("<p>").Append(encoder.Encode(expiryNote)).Append("</p>");
        html.Append("</body></html>");

        return new(subject, subject + "\n\n" + string.Join("\n\n", plainLines), html.ToString());
    }

    public static string? BuildSafeStoreLink(string? storeBaseUrl, string relativePath) =>
        BuildSafeAdminLink(storeBaseUrl, relativePath);

    // P5-05 / BR-MKT-07 / BR-PLT-03: Vietnamese reward email for referral_reward_customer (zero customer PII).
    public static RenderedCustomerEmail RenderReferralRewardCustomer(
        string voucherCode,
        string discountType,
        long discountValue,
        long? maxDiscountVnd,
        long minOrderVnd,
        DateTimeOffset endsAtUtc,
        string? storeBaseUrl)
    {
        var safeCode = SanitizeSingleLine(voucherCode);
        if (string.IsNullOrWhiteSpace(safeCode))
            throw new NotificationDeliveryException("invalid_notification_payload");

        var discountSummary = string.Equals(discountType, "percent", StringComparison.Ordinal)
            ? maxDiscountVnd is { } maxCap
                ? $"Giảm {discountValue}% (tối đa {FormatVnd(maxCap)})"
                : $"Giảm {discountValue}%"
            : $"Giảm {FormatVnd(discountValue)}";

        var vietnamExpiry = TeaPremium.Application.Time.BusinessCalendar.ToVietnamDate(endsAtUtc)
            .ToString("dd/MM/yyyy", CultureInfo.InvariantCulture);

        var subject = EmailSecurity.ValidateHeaderValue($"Trà Tâm Giao — Quà cảm ơn giới thiệu bạn bè ({safeCode})");
        var accountLink = BuildSafeStoreLink(storeBaseUrl, "/tai-khoan?tab=referral");

        var lines = new List<string>
        {
            "Cảm ơn bạn đã giới thiệu bạn bè đến với Trà Tâm Giao. Đơn hàng của bạn bè bạn đã hoàn tất và bạn vừa nhận được một mã quà tặng tri ân:",
            $"Mã giảm giá của bạn: {safeCode}",
            $"Mức ưu đãi: {discountSummary}",
            $"Áp dụng cho đơn hàng từ: {FormatVnd(minOrderVnd)}",
            $"Hạn sử dụng đến hết ngày: {vietnamExpiry} (giờ Việt Nam)"
        };
        if (accountLink is not null)
        {
            lines.Add($"Xem mã quà tặng trong tài khoản: {accountLink}");
        }

        var encoder = VietnameseHtmlEncoder;
        var html = new StringBuilder(640);
        html.Append("<!DOCTYPE html><html lang=\"vi\"><body>");
        html.Append("<h2>").Append(encoder.Encode(subject)).Append("</h2>");
        html.Append("<p>").Append(encoder.Encode(lines[0])).Append("</p>");
        html.Append("<ul>");
        html.Append("<li><strong>Mã giảm giá:</strong> <code>").Append(encoder.Encode(safeCode)).Append("</code></li>");
        html.Append("<li><strong>Mức ưu đãi:</strong> ").Append(encoder.Encode(discountSummary)).Append("</li>");
        html.Append("<li><strong>Đơn tối thiểu:</strong> ").Append(encoder.Encode(FormatVnd(minOrderVnd))).Append("</li>");
        html.Append("<li><strong>Hạn sử dụng:</strong> ").Append(encoder.Encode(vietnamExpiry)).Append("</li>");
        html.Append("</ul>");
        if (accountLink is not null)
        {
            html.Append("<p><a href=\"").Append(encoder.Encode(accountLink)).Append("\">Xem ưu đãi tại Tài khoản Trà Tâm Giao</a></p>");
        }
        html.Append("</body></html>");

        return new(subject, subject + "\n\n" + string.Join('\n', lines), html.ToString());
    }

    // P5-07 / BR-SEO-90 / GAP-P5-11: Vietnamese review invitation email (zero customer PII; only orderCode, productName, protected link).
    public static RenderedCustomerEmail RenderReviewRequestCustomer(
        string orderCode,
        IReadOnlyList<ReviewInvitationProduct> products,
        string? storeBaseUrl)
    {
        var safeCode = SanitizeSingleLine(orderCode);
        if (string.IsNullOrWhiteSpace(safeCode)
            || products.Count == 0
            || products.Any(x => string.IsNullOrWhiteSpace(SanitizeSingleLine(x.ProductName))
                || string.IsNullOrWhiteSpace(x.ProtectedToken)
                || x.ProtectedToken.Any(char.IsControl)))
        {
            throw new NotificationDeliveryException("invalid_notification_payload");
        }

        var links = products
            .Select(x => (
                Name: SanitizeSingleLine(x.ProductName),
                Url: BuildSafeStoreLink(storeBaseUrl, $"/danh-gia/{Uri.EscapeDataString(x.ProtectedToken)}")))
            .ToArray();
        var several = links.Length > 1;
        var subject = EmailSecurity.ValidateHeaderValue($"Trà Tâm Giao — Mời bạn đánh giá sản phẩm trong đơn #{safeCode}");

        var lines = new List<string>
        {
            several
                ? $"Cảm ơn bạn đã tin chọn {links.Length} sản phẩm tại Trà Tâm Giao (đơn hàng #{safeCode})."
                : $"Cảm ơn bạn đã tin chọn {links[0].Name} tại Trà Tâm Giao (đơn hàng #{safeCode}).",
            "Chia sẻ trải nghiệm thực tế của bạn sẽ giúp cộng đồng yêu trà chọn được trà cụ phù hợp hơn."
        };
        lines.AddRange(links
            .Where(x => x.Url is not null)
            .Select(x => several ? $"Gửi đánh giá {x.Name} tại: {x.Url}" : $"Gửi đánh giá tại: {x.Url}"));
        lines.Add(several
            ? "Mỗi liên kết đánh giá có hiệu lực trong 60 ngày và áp dụng cho một lần gửi."
            : "Liên kết đánh giá có hiệu lực trong 60 ngày và áp dụng cho một lần gửi.");

        var encoder = VietnameseHtmlEncoder;
        var html = new StringBuilder(640);
        html.Append("<!DOCTYPE html><html lang=\"vi\"><body>");
        html.Append("<h2>").Append(encoder.Encode(subject)).Append("</h2>");
        html.Append("<p>").Append(encoder.Encode(lines[0])).Append("</p>");
        html.Append("<p>").Append(encoder.Encode(lines[1])).Append("</p>");
        foreach (var (name, url) in links)
        {
            if (url is null) continue;
            html.Append("<p><a href=\"").Append(encoder.Encode(url)).Append("\">")
                .Append(several ? encoder.Encode($"Viết đánh giá {name}") : "Viết đánh giá sản phẩm").Append("</a></p>");
        }
        html.Append("<p>").Append(encoder.Encode(lines[^1])).Append("</p>");
        html.Append("</body></html>");

        return new(subject, subject + "\n\n" + string.Join("\n\n", lines), html.ToString());
    }

    public static string PaymentMethodLabel(string paymentMethod) => paymentMethod switch
    {
        "cod" => "COD (thu hộ)",
        "bank_transfer" => "Chuyển khoản",
        _ => "Khác"
    };

    public static string? BuildSafeAdminLink(string? adminBaseUrl, string relativePath)
    {
        if (string.IsNullOrWhiteSpace(adminBaseUrl) || string.IsNullOrWhiteSpace(relativePath))
            return null;
        if (!relativePath.StartsWith('/') || relativePath.Any(char.IsControl))
            return null;
        if (!Uri.TryCreate(adminBaseUrl.Trim(), UriKind.Absolute, out var baseUri)
            || baseUri.Scheme is not ("http" or "https")
            || !string.IsNullOrEmpty(baseUri.UserInfo)
            || !string.IsNullOrEmpty(baseUri.Query)
            || !string.IsNullOrEmpty(baseUri.Fragment))
            return null;
        var root = baseUri.GetLeftPart(UriPartial.Authority) + baseUri.AbsolutePath.TrimEnd('/');
        return root + relativePath;
    }

    // BR-PLT-03 order_placed_shop: only order code, total VND, payment method, item count, Admin link.
    // Strictly no phone, address, customer name, customer email, notes, artisan name or cost.
    public static RenderedShopNotification RenderOrderPlacedShop(OrderPlacedNotification order, string? adminBaseUrl)
    {
        ArgumentNullException.ThrowIfNull(order);
        var safeCode = SanitizeSingleLine(order.OrderCode);
        var totalText = FormatVnd(order.TotalVnd);
        var paymentLabel = PaymentMethodLabel(order.PaymentMethod);
        var adminLink = BuildSafeAdminLink(adminBaseUrl, $"/orders/{order.OrderId:D}");

        var tg = new StringBuilder(256);
        tg.Append("<b>Đơn hàng mới #").Append(TelegramHtml.Escape(safeCode)).Append("</b>\n");
        tg.Append("• Tổng tiền: <b>").Append(TelegramHtml.Escape(totalText)).Append("</b>\n");
        tg.Append("• Thanh toán: ").Append(TelegramHtml.Escape(paymentLabel)).Append('\n');
        tg.Append("• Số món: ").Append(order.ItemCount.ToString(CultureInfo.InvariantCulture));
        if (adminLink is not null)
            tg.Append("\n• <a href=\"").Append(TelegramHtml.Escape(adminLink)).Append("\">Mở đơn trong Admin</a>");

        var subject = EmailSecurity.ValidateHeaderValue($"Trà Tâm Giao — Đơn hàng mới #{safeCode}");

        var plain = new StringBuilder(256);
        plain.Append("Đơn hàng mới #").AppendLine(safeCode);
        plain.Append("Tổng tiền: ").AppendLine(totalText);
        plain.Append("Phương thức thanh toán: ").AppendLine(paymentLabel);
        plain.Append("Số món: ").AppendLine(order.ItemCount.ToString(CultureInfo.InvariantCulture));
        if (adminLink is not null)
            plain.Append("Xem chi tiết trong Admin: ").AppendLine(adminLink);

        var enc = VietnameseHtmlEncoder;
        var html = new StringBuilder(512);
        html.Append("<!DOCTYPE html><html lang=\"vi\"><body>");
        html.Append("<h2>Đơn hàng mới #").Append(enc.Encode(safeCode)).Append("</h2>");
        html.Append("<ul>");
        html.Append("<li><strong>Tổng tiền:</strong> ").Append(enc.Encode(totalText)).Append("</li>");
        html.Append("<li><strong>Phương thức thanh toán:</strong> ").Append(enc.Encode(paymentLabel)).Append("</li>");
        html.Append("<li><strong>Số món:</strong> ").Append(order.ItemCount.ToString(CultureInfo.InvariantCulture)).Append("</li>");
        html.Append("</ul>");
        if (adminLink is not null)
            html.Append("<p><a href=\"").Append(enc.Encode(adminLink)).Append("\">Mở đơn trong Admin</a></p>");
        html.Append("</body></html>");

        return new(tg.ToString(), subject, plain.ToString().TrimEnd(), html.ToString());
    }

    // BR-PLT-03 daily_digest_shop (08:00 Asia/Ho_Chi_Minh, Telegram only, zero PII/artisan/cost).
    public static string RenderDailyDigestShop(DailyDigestSnapshot snapshot, string? adminBaseUrl)
    {
        ArgumentNullException.ThrowIfNull(snapshot);
        var dateLabel = snapshot.VietnamDate.ToString("dd/MM/yyyy", CultureInfo.InvariantCulture);
        var sb = new StringBuilder(1024);
        sb.Append("<b>Tổng hợp vận hành ngày ").Append(dateLabel).Append(" (08:00)</b>\n");
        sb.Append("• Đơn chờ xác nhận: <b>").Append(snapshot.PendingConfirmationOrders.ToString(CultureInfo.InvariantCulture)).Append("</b>\n");
        sb.Append("• Chờ thanh toán sắp hết hạn (24h): <b>").Append(snapshot.ExpiringPaymentOrders.ToString(CultureInfo.InvariantCulture)).Append("</b>\n");
        sb.Append("• COD chưa đối soát: <b>").Append(snapshot.UnsettledCodCount.ToString(CultureInfo.InvariantCulture)).Append("</b>");
        if (snapshot.UnsettledCodCount > 0)
            sb.Append(" (").Append(TelegramHtml.Escape(FormatVnd(snapshot.UnsettledCodTotalVnd))).Append(')');
        sb.Append('\n');
        sb.Append("• Hẹn chăm sóc hôm nay: <b>").Append(snapshot.FollowUpsDueToday.ToString(CultureInfo.InvariantCulture)).Append("</b>\n");
        sb.Append("• Tồn kho thấp: <b>").Append(snapshot.LowStockTotal.ToString(CultureInfo.InvariantCulture)).Append(" SKU</b>");

        var maxItems = Math.Min(snapshot.LowStockItems.Count, NotificationContracts.DailyDigestLowStockMaxItems);
        var shown = 0;
        for (var i = 0; i < maxItems; i++)
        {
            var item = snapshot.LowStockItems[i];
            var line = $"\n  - <code>{TelegramHtml.Escape(SanitizeSingleLine(item.Sku))}</code>: {item.Available.ToString(CultureInfo.InvariantCulture)}/{item.LowStockThreshold.ToString(CultureInfo.InvariantCulture)}";
            if (sb.Length + line.Length + 256 >= NotificationContracts.TelegramMaxMessageLength)
                break;
            sb.Append(line);
            shown++;
        }

        if (snapshot.LowStockTotal > shown)
        {
            var remaining = snapshot.LowStockTotal - shown;
            sb.Append("\n  ... và ").Append(remaining.ToString(CultureInfo.InvariantCulture)).Append(" SKU khác");
        }

        if (snapshot.ReconciliationMismatchTotal > 0)
        {
            sb.Append("\n• Lệch đối soát sổ kho: <b>")
              .Append(snapshot.ReconciliationMismatchTotal.ToString(CultureInfo.InvariantCulture))
              .Append(" SKU</b>");
        }

        sb.Append("\n• Outbox dead: <b>").Append(snapshot.DeadOutboxCount.ToString(CultureInfo.InvariantCulture)).Append("</b>");

        var adminLink = BuildSafeAdminLink(adminBaseUrl, "/inventory");
        if (adminLink is not null)
        {
            var linkLine = $"\n• <a href=\"{TelegramHtml.Escape(adminLink)}\">Mở trang quản trị</a>";
            if (sb.Length + linkLine.Length < NotificationContracts.TelegramMaxMessageLength)
                sb.Append(linkLine);
        }

        return sb.ToString();
    }

    // GAP-03 3A immediate Telegram alert for active reconciliation_mismatch (zero PII/product/artisan/cost).
    public static string RenderInventoryReconciliationShop(InventoryReconciliationAlertModel alert, string? adminBaseUrl)
    {
        ArgumentNullException.ThrowIfNull(alert);
        var delta = alert.LedgerQuantity - alert.OnHand;
        var deltaText = delta > 0
            ? "+" + delta.ToString(CultureInfo.InvariantCulture)
            : delta.ToString(CultureInfo.InvariantCulture);
        var dateLabel = alert.VietnamDate.ToString("dd/MM/yyyy", CultureInfo.InvariantCulture);

        var sb = new StringBuilder(256);
        sb.Append("<b>Cảnh báo lệch đối soát sổ kho (").Append(dateLabel).Append(")</b>\n");
        sb.Append("• SKU: <code>").Append(TelegramHtml.Escape(SanitizeSingleLine(alert.Sku))).Append("</code>\n");
        sb.Append("• Tồn hiện tại (on_hand): ").Append(alert.OnHand.ToString(CultureInfo.InvariantCulture)).Append('\n');
        sb.Append("• Tổng sổ kho (ledger): ").Append(alert.LedgerQuantity.ToString(CultureInfo.InvariantCulture)).Append('\n');
        sb.Append("• Chênh lệch: <b>").Append(TelegramHtml.Escape(deltaText)).Append("</b>");
        var reservedDelta = alert.ActiveReservationQuantity - alert.Reserved;
        if (reservedDelta != 0)
        {
            var reservedDeltaText = reservedDelta > 0
                ? "+" + reservedDelta.ToString(CultureInfo.InvariantCulture)
                : reservedDelta.ToString(CultureInfo.InvariantCulture);
            sb.Append("\n• Giữ hàng (reserved): ").Append(alert.Reserved.ToString(CultureInfo.InvariantCulture))
              .Append(" / active reservations: ").Append(alert.ActiveReservationQuantity.ToString(CultureInfo.InvariantCulture))
              .Append(" (lệch <b>").Append(TelegramHtml.Escape(reservedDeltaText)).Append("</b>)");
        }
        var adminLink = BuildSafeAdminLink(adminBaseUrl, "/inventory");
        if (adminLink is not null)
            sb.Append("\n• <a href=\"").Append(TelegramHtml.Escape(adminLink)).Append("\">Kiểm tra cảnh báo kho</a>");
        return sb.ToString();
    }

    // GAP-03 3A immediate Telegram alert for non-NotificationDelivery outbox dead-letter (zero payload/PII/secrets).
    public static string RenderOutboxDeadShop(OutboxDeadAlertModel alert, string? adminBaseUrl)
    {
        ArgumentNullException.ThrowIfNull(alert);
        var sb = new StringBuilder(256);
        sb.Append("<b>Sự cố Outbox chuyển dead</b>\n");
        sb.Append("• Loại message: <code>").Append(TelegramHtml.Escape(SanitizeSingleLine(alert.MessageType))).Append("</code>\n");
        sb.Append("• Mã message: <code>").Append(alert.MessageId.ToString("D")).Append("</code>\n");
        sb.Append("• Số lần thử: ").Append(alert.Attempts.ToString(CultureInfo.InvariantCulture)).Append('\n');
        sb.Append("• Mã lỗi: <code>").Append(TelegramHtml.Escape(SanitizeSingleLine(alert.ErrorCode))).Append("</code>");
        var adminLink = BuildSafeAdminLink(adminBaseUrl, "/system/outbox");
        if (adminLink is not null)
            sb.Append("\n• <a href=\"").Append(TelegramHtml.Escape(adminLink)).Append("\">Xem Sự cố hệ thống</a>");
        return sb.ToString();
    }

    public static string RenderJobFailureShop(JobFailureAlertModel alert)
    {
        ArgumentNullException.ThrowIfNull(alert);
        var sb = new StringBuilder(256);
        sb.Append("<b>Việc chạy nền bị lỗi liên tục</b>\n");
        sb.Append("• Tên việc: <code>").Append(TelegramHtml.Escape(SanitizeSingleLine(alert.JobName))).Append("</code>\n");
        sb.Append("• Số lần lỗi liền nhau: ").Append(alert.Failures.ToString(CultureInfo.InvariantCulture)).Append('\n');
        sb.Append("• Loại lỗi: <code>").Append(TelegramHtml.Escape(SanitizeSingleLine(alert.FailureKind))).Append("</code>\n");
        sb.Append("Hệ thống vẫn tự thử lại. Mỗi việc chỉ báo tối đa một lần mỗi ngày.");
        return sb.ToString();
    }

    // BR-SEO-60 weekly Monday 08:00 VN Telegram summary: strictly zero PII, entity names, or secrets.
    public static string RenderSeoAuditWeeklyShop(SeoAuditWeeklySummaryModel model, string? adminBaseUrl)
    {
        ArgumentNullException.ThrowIfNull(model);
        var dateLabel = model.VietnamDate.ToString("dd/MM/yyyy", CultureInfo.InvariantCulture);
        var sb = new StringBuilder(512);
        sb.Append("<b>Báo cáo SEO Audit hàng tuần (").Append(dateLabel).Append(")</b>\n");
        sb.Append("• Số trang kiểm tra: <b>").Append(model.AuditedPages.ToString(CultureInfo.InvariantCulture)).Append("</b>\n");
        sb.Append("• Lỗi mức Lỗi: <b>").Append(model.TotalErrors.ToString(CultureInfo.InvariantCulture)).Append("</b>\n");
        sb.Append("• Cảnh báo: <b>").Append(model.TotalWarnings.ToString(CultureInfo.InvariantCulture)).Append("</b>");

        if (model.ErrorsByCode.Count > 0)
        {
            sb.Append("\n<b>Nhóm lỗi chính:</b>");
            foreach (var pair in model.ErrorsByCode.OrderByDescending(x => x.Value).ThenBy(x => x.Key, StringComparer.Ordinal).Take(6))
            {
                var label = TeaPremium.Application.Seo.SeoAuditCodes.Label(pair.Key);
                var line = $"\n  - {TelegramHtml.Escape(label)}: <b>{pair.Value.ToString(CultureInfo.InvariantCulture)}</b>";
                if (sb.Length + line.Length + 256 >= NotificationContracts.TelegramMaxMessageLength)
                    break;
                sb.Append(line);
            }
        }

        if (model.WarningsByCode.Count > 0)
        {
            sb.Append("\n<b>Nhóm cảnh báo chính:</b>");
            foreach (var pair in model.WarningsByCode.OrderByDescending(x => x.Value).ThenBy(x => x.Key, StringComparer.Ordinal).Take(6))
            {
                var label = TeaPremium.Application.Seo.SeoAuditCodes.Label(pair.Key);
                var line = $"\n  - {TelegramHtml.Escape(label)}: <b>{pair.Value.ToString(CultureInfo.InvariantCulture)}</b>";
                if (sb.Length + line.Length + 160 >= NotificationContracts.TelegramMaxMessageLength)
                    break;
                sb.Append(line);
            }
        }

        var adminLink = BuildSafeAdminLink(adminBaseUrl, "/seo");
        if (adminLink is not null)
        {
            var linkLine = $"\n• <a href=\"{TelegramHtml.Escape(adminLink)}\">Mở SEO Audit trong Admin</a>";
            if (sb.Length + linkLine.Length < NotificationContracts.TelegramMaxMessageLength)
                sb.Append(linkLine);
        }

        return sb.ToString();
    }

    private static string SanitizeSingleLine(string value)
    {
        if (string.IsNullOrEmpty(value)) return string.Empty;
        var sb = new StringBuilder(value.Length);
        foreach (var c in value)
        {
            if (!char.IsControl(c)) sb.Append(c);
        }
        return sb.ToString().Trim();
    }
}
