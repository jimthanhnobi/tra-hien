using System.Buffers.Text;
using System.Net;
using System.Text.RegularExpressions;

namespace TeaPremium.Application.Catalog;

/// <summary>
/// BR-CAT-16: one QR code per variant, https://&lt;shop&gt;/q/&lt;code&gt;. The code is the variant id itself in base64url,
/// so a printed label stays right after the name, SKU or slug has changed.
/// </summary>
public static partial class ProductQrCode
{
    /// <summary>The longest text a label or a pasted address can hold.</summary>
    public const int MaxAddressLength = 512;

    public static string Encode(Guid variantId) => Base64Url.EncodeToString(variantId.ToByteArray(bigEndian: true));

    public static bool TryDecode(string? code, out Guid variantId)
    {
        variantId = Guid.Empty;
        if (code is null || !CodePattern().IsMatch(code)) return false;
        variantId = new Guid(Base64Url.DecodeFromChars(code), bigEndian: true);
        return variantId != Guid.Empty;
    }

    public static string Url(string storeBaseUrl, Guid variantId) => $"{storeBaseUrl.Trim().TrimEnd('/')}/q/{Encode(variantId)}";

    /// <summary>
    /// Reads the address in a label: the current one, or the one printed before 25/12/2026, which opened the Admin adjustment page.
    /// The host is not compared: only a variant that exists here can match, and labels must survive a change of domain.
    /// </summary>
    public static bool TryReadAddress(string text, out Guid variantId, out Guid? productId)
    {
        (variantId, productId) = (Guid.Empty, null);
        if (text.Length > MaxAddressLength) return false;
        if (LabelPattern().Match(text) is { Success: true } label) return TryDecode(label.Groups[1].Value, out variantId);
        if (OldLabelPattern().Match(text) is not { Success: true } old) return false;
        foreach (var pair in old.Groups[1].Value.Split('&'))
        {
            var parts = pair.Split('=');
            if (parts.Length != 2 || !Guid.TryParseExact(parts[1], "D", out var id) || id == Guid.Empty) return false;
            if (parts[0] == "productId" && productId is null) productId = id;
            else if (parts[0] == "variantId" && variantId == Guid.Empty) variantId = id;
            else return false;
        }
        return productId is not null && variantId != Guid.Empty;
    }

    /// <summary>A label with this address cannot be opened by a customer, so it must not go on goods.</summary>
    public static bool IsTestAddress(string storeBaseUrl)
    {
        if (!Uri.TryCreate(storeBaseUrl.Trim(), UriKind.Absolute, out var uri) || uri.Scheme != Uri.UriSchemeHttps || !uri.IsDefaultPort) return true;
        var labels = uri.IdnHost.ToLowerInvariant().Split('.');
        return labels.Length < 2 || IPAddress.TryParse(uri.IdnHost.Trim('[', ']'), out _)
            || labels[^1] is "localhost" or "local" or "test" or "example" or "invalid" or "internal"
            || labels[..^1].Any(x => x is "test" or "staging" or "dev" or "demo" or "preview" or "sandbox");
    }

    // The last character carries only two bits, so four spellings are the canonical ones.
    [GeneratedRegex(@"\A[A-Za-z0-9_-]{21}[AQgw]\z", RegexOptions.CultureInvariant)] private static partial Regex CodePattern();
    [GeneratedRegex(@"\A(?:https?://)?[a-z0-9.-]+(?::\d{1,5})?/q/([A-Za-z0-9_-]{22})/?(?:[?#]\S*)?\z", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)] private static partial Regex LabelPattern();
    [GeneratedRegex(@"\A(?:https?://[a-z0-9.-]+(?::\d{1,5})?)?/inventory/adjustments\?([^#\s]+)\z", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)] private static partial Regex OldLabelPattern();
}
