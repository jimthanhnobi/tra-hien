using System.Security.Cryptography;
using System.Text;

namespace TeaPremium.Domain.Crm;

public static class CustomerAccountRules
{
    public const string StatusActive = "active";
    public const string StatusLocked = "locked";
    public const string StatusDisabled = "disabled";

    public const string ProviderGoogle = "google";
    public const string ProviderZalo = "zalo";

    public const int MinPasswordLength = 8;
    public const int MaxPasswordLength = 128;
    public const int MinFullNameLength = 2;
    public const int MaxFullNameLength = 100;
    public const int MaxAddressLabelLength = 60;
    public const int MinAddressLineLength = 5;
    public const int MaxAddressLineLength = 255;
    public const int MaxAddressesPerAccount = 20;
    public const int MinVerifyNoteLength = 3;
    public const int MaxVerifyNoteLength = 500;
    public const int MaxReturnUrlLength = 256;

    public const int MaxFailedLoginAttempts = 5;
    public static readonly TimeSpan LockoutDuration = TimeSpan.FromMinutes(15);
    public static readonly TimeSpan PasswordResetTokenTtl = TimeSpan.FromMinutes(30);
    public static readonly TimeSpan EmailVerificationTokenTtl = TimeSpan.FromHours(24);
    public static readonly TimeSpan GoogleOidcCookieTtl = TimeSpan.FromMinutes(10);
    public static readonly TimeSpan GooglePendingCookieTtl = TimeSpan.FromMinutes(15);

    public const string DefaultReturnUrl = "/tai-khoan";
    public const string CompleteProfilePath = "/tai-khoan/hoan-tat-ho-so";
    public const string LoginPagePath = "/tai-khoan/dang-nhap";

    // P5-06 / GAP-P5-05 (Owner-approved Option A): full 4 channels x 2 marketing purposes matrix on /api/v1/account/consents.
    public const string ConsentStatusGranted = "granted";
    public const string ConsentStatusRevoked = "revoked";
    public const string ConsentStatusNotSet = "not_set";
    public const string AccountConsentSource = "account";
    public const string AccountConsentEvidence = "account_settings";
    public const string WithdrawConsentRequestType = "withdraw_consent";
    public const string WithdrawConsentRequestStatus = "completed";
    public const string WithdrawConsentRequestChannel = "account";

    public static readonly IReadOnlyList<string> AccountConsentChannels =
    [
        "zalo_personal", "email", "sms", "zalo_oa"
    ];

    public static readonly IReadOnlySet<string> AccountConsentChannelSet =
        new HashSet<string>(AccountConsentChannels, StringComparer.Ordinal);

    public static readonly IReadOnlyList<string> AccountConsentPurposes =
    [
        "marketing_new_products", "marketing_promotions"
    ];

    public static readonly IReadOnlySet<string> AccountConsentPurposeSet =
        new HashSet<string>(AccountConsentPurposes, StringComparer.Ordinal);

    public static readonly int MaxAccountConsentMatrixSize =
        AccountConsentChannels.Count * AccountConsentPurposes.Count;

    public static bool IsValidAccountConsentChannel(string? channel) =>
        channel is not null && AccountConsentChannelSet.Contains(channel);

    public static bool IsValidAccountConsentPurpose(string? purpose) =>
        purpose is not null && AccountConsentPurposeSet.Contains(purpose);

    public static string BuildWithdrawConsentNote(IReadOnlyCollection<(string Channel, string Purpose)> withdrawnPairs)
    {
        ArgumentNullException.ThrowIfNull(withdrawnPairs);
        if (withdrawnPairs.Count == 0)
        {
            throw new ArgumentException("At least one withdrawn consent pair is required.", nameof(withdrawnPairs));
        }

        var ordered = withdrawnPairs
            .Select(p => $"{p.Channel}:{p.Purpose}")
            .Distinct(StringComparer.Ordinal)
            .OrderBy(x => x, StringComparer.Ordinal);
        return $"{AccountConsentEvidence}:{string.Join(",", ordered)}";
    }

    public static readonly IReadOnlySet<string> AccountStatuses = new HashSet<string>(StringComparer.Ordinal)
    {
        StatusActive, StatusLocked, StatusDisabled
    };

    public static readonly IReadOnlySet<string> LoginProviders = new HashSet<string>(StringComparer.Ordinal)
    {
        ProviderGoogle, ProviderZalo
    };

    public static string GenerateSecurityStamp()
    {
        var bytes = RandomNumberGenerator.GetBytes(32);
        return Convert.ToBase64String(bytes)
            .TrimEnd('=')
            .Replace('+', '-')
            .Replace('/', '_');
    }

    public static string GenerateOpaqueToken(int byteLength = 32)
    {
        var bytes = RandomNumberGenerator.GetBytes(byteLength);
        return Convert.ToBase64String(bytes)
            .TrimEnd('=')
            .Replace('+', '-')
            .Replace('/', '_');
    }

    public static string ComputeEmailHash(string normalizedEmail)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(normalizedEmail);
        return Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(normalizedEmail.Trim().ToLowerInvariant())));
    }

    public static bool IsValidPassword(string? password)
    {
        if (string.IsNullOrEmpty(password))
        {
            return false;
        }

        if (password.Length is < MinPasswordLength or > MaxPasswordLength)
        {
            return false;
        }

        if (string.IsNullOrWhiteSpace(password))
        {
            return false;
        }

        return CustomerRules.IsValidPostgresText(password);
    }

    public static bool IsValidFullName(string? fullName)
    {
        if (string.IsNullOrWhiteSpace(fullName) || !CustomerRules.IsValidPostgresText(fullName))
        {
            return false;
        }

        var trimmed = fullName.Trim();
        return trimmed.Length is >= MinFullNameLength and <= MaxFullNameLength;
    }

    // Strict relative-path check to prevent open redirects (GAP-P305-02).
    // Allows only paths starting with single '/' (not '//', not '/\'), no backslashes, no control chars, no scheme.
    public static bool IsSafeRelativeReturnUrl(string? value)
    {
        if (string.IsNullOrEmpty(value) || value.Length > MaxReturnUrlLength)
        {
            return false;
        }

        if (value[0] != '/')
        {
            return false;
        }

        if (value.Length >= 2 && (value[1] == '/' || value[1] == '\\'))
        {
            return false;
        }

        foreach (var ch in value)
        {
            if (char.IsControl(ch) || ch == '\\')
            {
                return false;
            }
        }

        // Resolve against a synthetic origin to verify OS-independent same-origin relativity
        // (on Linux, Uri.TryCreate("/path", UriKind.Absolute, ...) treats Unix paths as file:// URIs).
        var syntheticOrigin = new Uri("https://return-url.invalid", UriKind.Absolute);
        if (!Uri.TryCreate(syntheticOrigin, value, out var resolved))
        {
            return false;
        }

        return string.Equals(resolved.Scheme, Uri.UriSchemeHttps, StringComparison.Ordinal)
            && string.Equals(resolved.Host, "return-url.invalid", StringComparison.Ordinal)
            && resolved.IsDefaultPort
            && string.IsNullOrEmpty(resolved.UserInfo);
    }

    // BR-IAM-04: PostgreSQL timestamptz stores microsecond precision.
    public static DateTime TruncateToMicrosecondsUtc(DateTime value)
    {
        var utc = value.Kind == DateTimeKind.Utc
            ? value
            : DateTime.SpecifyKind(value, DateTimeKind.Utc);
        return new DateTime(utc.Ticks - (utc.Ticks % TimeSpan.TicksPerMicrosecond), DateTimeKind.Utc);
    }

    /// <summary>
    /// BR-IAM-04: phone ownership is unproven until staff/OTP unlocks the account, so an account linked to a
    /// customer profile that already existed must not read or change that profile. A profile created by the
    /// registration itself shares the account's exact creation instant and stays usable.
    /// </summary>
    public static bool OwnsCustomerProfile(
        DateTime customerCreatedAtUtc,
        DateTime accountCreatedAtUtc,
        DateTime? historyUnlockedAtUtc) =>
        historyUnlockedAtUtc is not null
        || TruncateToMicrosecondsUtc(customerCreatedAtUtc) == TruncateToMicrosecondsUtc(accountCreatedAtUtc);

    public static bool IsAddressVisibleToAccount(
        DateTime addressCreatedAtUtc,
        DateTime accountCreatedAtUtc,
        DateTime? historyUnlockedAtUtc)
    {
        if (historyUnlockedAtUtc is not null)
        {
            return true;
        }

        return TruncateToMicrosecondsUtc(addressCreatedAtUtc) >= TruncateToMicrosecondsUtc(accountCreatedAtUtc);
    }
}
