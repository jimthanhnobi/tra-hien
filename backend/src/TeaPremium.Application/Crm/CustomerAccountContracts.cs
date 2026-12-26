using System.Text.Json;
using TeaPremium.Application.Marketing;
using TeaPremium.Application.Results;
using TeaPremium.Application.UseCases;

namespace TeaPremium.Application.Crm;

// BR-IAM-04: the account exists, but nobody has confirmed that its holder owns the phone number yet.
public static class CustomerAccountErrors
{
    public static Error PhoneVerificationRequired() => new(
        "phone_verification_required",
        "Vui lòng nhắn shop xác minh số điện thoại để dùng mục này.",
        ErrorType.Forbidden);
}

// Public OpenAPI response DTOs (strictly zero secrets: no passwordHash, no securityStamp, no providerKey).
public sealed record AccountProfileView(
    Guid AccountId,
    Guid CustomerId,
    string? CustomerCode,
    string? FullName,
    string PhoneE164,
    string? Email,
    DateTimeOffset? EmailVerifiedAt,
    DateTimeOffset? PhoneVerifiedAt,
    DateTimeOffset? HistoryUnlockedAt,
    bool ProfileLocked,
    bool HasPassword,
    IReadOnlyList<string> LinkedProviders,
    DateTimeOffset CreatedAt,
    DateTimeOffset? LastLoginAt);

public sealed record AccountAuthResponse(
    AccountProfileView Account,
    string? ReturnUrl = null);

public sealed record AccountActionAcceptedResponse(bool Accepted);

public sealed record AccountEmailVerifiedResponse(DateTimeOffset EmailVerifiedAt);

public sealed record AccountAddressView(
    Guid Id,
    string? Label,
    string ReceiverName,
    string ReceiverPhone,
    string ProvinceCode,
    string ProvinceName,
    string? WardCode,
    string? WardName,
    string? WardNameText,
    string AddressLine,
    bool IsDefault,
    bool IsLocationActive,
    DateTimeOffset CreatedAt,
    DateTimeOffset UpdatedAt);

// P5-06 / GAP-P5-05: customer-facing consent matrix (zero internal evidence/staff IDs/rowVersion).
public sealed record AccountConsentItemView(
    string Channel,
    string Purpose,
    bool Granted,
    string Status,
    string? Source,
    DateTimeOffset? CapturedAt,
    DateTimeOffset? GrantedAt,
    DateTimeOffset? RevokedAt);

public sealed record AccountConsentsView(
    bool DoNotContact,
    IReadOnlyList<AccountConsentItemView> Items);

public sealed record AccountConsentPreferenceUpdate(
    string Channel,
    string Purpose,
    bool Granted);

// Internal application/endpoint coordination types (never exposed directly in OpenAPI).
public sealed record CustomerSessionCredentials(Guid AccountId, string SecurityStamp);

public sealed record AccountAuthOutcome(
    AccountProfileView? Account,
    CustomerSessionCredentials? Session,
    bool ShouldClearGuestCartCookie);

public enum GoogleCallbackOutcomeKind
{
    SignedIn,
    RequiresCompleteProfile
}

public sealed record GooglePendingProfilePayload(
    string Subject,
    string? Email,
    bool EmailVerified,
    string? FullName,
    string ReturnUrl);

public sealed record GoogleCallbackOutcome(
    GoogleCallbackOutcomeKind Kind,
    CustomerSessionCredentials? Session,
    GooglePendingProfilePayload? PendingProfile,
    string ReturnUrl,
    bool ShouldClearGuestCartCookie);

public sealed record GoogleOAuthIdentity(
    string Subject,
    string? Email,
    bool EmailVerified,
    string? FullName);

public sealed record CustomerAccountTokenPayload(
    Guid AccountId,
    string SecurityStamp,
    string EmailHash,
    string Purpose);

public sealed record CustomerAccountScope(
    Guid AccountId,
    Guid CustomerId,
    DateTime AccountCreatedAtUtc,
    DateTime? HistoryUnlockedAtUtc);

public sealed class CustomerAccountRecord
{
    public Guid Id { get; set; }
    public Guid CustomerId { get; set; }
    public string? LoginPhone { get; set; }
    public string? PasswordHash { get; set; }
    public string? Email { get; set; }
    public DateTime? EmailVerifiedAt { get; set; }
    public DateTime? PhoneVerifiedAt { get; set; }
    public DateTime? HistoryUnlockedAt { get; set; }
    public string Status { get; set; } = "";
    public int FailedLoginCount { get; set; }
    public DateTime? LockoutEnd { get; set; }
    public string SecurityStamp { get; set; } = "";
    public DateTime CreatedAt { get; set; }
    public DateTime? LastLoginAt { get; set; }
    public string CustomerContactStatus { get; set; } = "";
    public Guid? CustomerMergedIntoId { get; set; }
    public string CustomerFullName { get; set; } = "";
    public string? CustomerEmail { get; set; }
}

public enum CustomerPasswordVerifyResult
{
    Failed,
    Success,
    SuccessRehashNeeded
}

// Commands & Queries
public sealed record RegisterCustomerAccount(
    string Phone,
    string FullName,
    string Password,
    string? Email,
    string? GuestCartToken,
    AttributionCookies? Attribution = null) : ICommand<AccountAuthOutcome>;

public sealed record LoginCustomerAccount(
    string Phone,
    string Password,
    string? GuestCartToken) : ICommand<AccountAuthOutcome>;

public sealed record ForgotCustomerPassword(string Email) : ICommand<AccountActionAcceptedResponse>;

public sealed record ResetCustomerPassword(string Token, string NewPassword) : ICommand<bool>;

public sealed record ChangeCustomerPassword(
    Guid AccountId,
    string CurrentPassword,
    string NewPassword) : ICommand<CustomerSessionCredentials>;

public sealed record VerifyCustomerEmail(string Token) : ICommand<AccountEmailVerifiedResponse>;

public sealed record SendCustomerEmailVerification(Guid AccountId) : ICommand<AccountActionAcceptedResponse>;

public sealed record HandleGoogleOAuthCallback(
    GoogleOAuthIdentity Identity,
    string ReturnUrl,
    string? GuestCartToken) : ICommand<GoogleCallbackOutcome>;

public sealed record CompleteGoogleProfile(
    GooglePendingProfilePayload Pending,
    string Phone,
    string FullName,
    string? GuestCartToken,
    AttributionCookies? Attribution = null) : ICommand<AccountAuthOutcome>;

public sealed record GetAccountProfile(Guid AccountId) : IQuery<AccountProfileView>;

public sealed record PatchAccountProfile(Guid AccountId, JsonElement Fields) : ICommand<AccountProfileView>;

public sealed record ListAccountAddresses(Guid AccountId) : IQuery<IReadOnlyList<AccountAddressView>>;

public sealed record CreateAccountAddress(
    Guid AccountId,
    string? Label,
    string ReceiverName,
    string ReceiverPhone,
    string ProvinceCode,
    string WardCode,
    string AddressLine,
    bool IsDefault) : ICommand<AccountAddressView>;

public sealed record PatchAccountAddress(
    Guid AccountId,
    Guid AddressId,
    JsonElement Fields) : ICommand<AccountAddressView>;

public sealed record DeleteAccountAddress(Guid AccountId, Guid AddressId) : ICommand<bool>;

public sealed record GetAccountConsents(Guid AccountId) : IQuery<AccountConsentsView>;

public sealed record UpdateAccountConsents(
    Guid AccountId,
    IReadOnlyList<AccountConsentPreferenceUpdate> Items) : ICommand<AccountConsentsView>;

public sealed record VerifyCustomerAccountPhone(
    Guid CustomerId,
    string Note,
    string? RowVersion) : ICommand<CustomerDetailView>;

// Ports
public interface ICustomerAccountPasswordHasher
{
    string HashPassword(Guid accountId, string password);
    CustomerPasswordVerifyResult VerifyPassword(Guid accountId, string passwordHash, string providedPassword);
    void VerifyDummyPassword(string providedPassword);
}

public interface ICustomerAccountTokenService
{
    string CreatePasswordResetToken(Guid accountId, string securityStamp, string normalizedEmail);
    bool TryValidatePasswordResetToken(string token, out CustomerAccountTokenPayload payload);
    string CreateEmailVerificationToken(Guid accountId, string securityStamp, string normalizedEmail);
    bool TryValidateEmailVerificationToken(string token, out CustomerAccountTokenPayload payload);
}

public interface IGoogleOAuthProvider
{
    bool IsConfigured { get; }
    string BuildAuthorizationUrl(string state, string nonce, string codeChallenge);
    Task<Result<GoogleOAuthIdentity>> ExchangeCodeAsync(
        string code,
        string codeVerifier,
        string expectedNonce,
        CancellationToken ct);
}

public interface ICustomerAccountSessionValidator
{
    Task<bool> IsSessionValidAsync(Guid accountId, string securityStamp, CancellationToken ct);
}

public interface ICustomerAccountQueries
{
    Task<AccountProfileView?> GetProfileAsync(Guid accountId, CancellationToken ct);
    Task<CustomerAccountScope?> GetActiveScopeAsync(Guid accountId, CancellationToken ct);
    Task<IReadOnlyList<AccountAddressView>> ListAddressesAsync(Guid accountId, CancellationToken ct);
    Task<Result<AccountConsentsView>> GetConsentsAsync(Guid accountId, CancellationToken ct);
}

public interface ICustomerAccountStore
{
    Task AcquirePhoneRegistrationLockAsync(string phoneE164, CancellationToken ct);
    Task<CustomerAccountRecord?> LockByIdAsync(Guid accountId, CancellationToken ct);
    Task<CustomerAccountRecord?> LockByPhoneAsync(string phoneE164, CancellationToken ct);
    Task<CustomerAccountRecord?> LockByEmailAsync(string normalizedEmail, CancellationToken ct);
    Task<CustomerAccountRecord?> LockByExternalLoginAsync(string provider, string providerKey, CancellationToken ct);

    Task<Result<AccountProfileView>> RegisterWithPasswordAsync(
        string phoneE164,
        string fullName,
        string passwordHash,
        string? normalizedEmail,
        string securityStamp,
        string acquisitionSource,
        DateTime nowUtc,
        CancellationToken ct);

    Task<Result<AccountProfileView>> CompleteGoogleRegistrationAsync(
        string providerKey,
        string? googleEmail,
        bool googleEmailVerified,
        string phoneE164,
        string fullName,
        string securityStamp,
        string acquisitionSource,
        DateTime nowUtc,
        CancellationToken ct);

    Task<Result<bool>> LinkExternalLoginAsync(
        Guid accountId,
        string provider,
        string providerKey,
        string? email,
        DateTime nowUtc,
        CancellationToken ct);

    Task UpdateLoginFailureAsync(Guid accountId, int failedCount, DateTime? lockoutEndUtc, CancellationToken ct);
    Task UpdateLoginSuccessAsync(Guid accountId, string? rehashedPassword, DateTime nowUtc, CancellationToken ct);
    Task UpdatePasswordAndStampAsync(Guid accountId, string newPasswordHash, string newSecurityStamp, bool clearLockout, DateTime nowUtc, CancellationToken ct);
    Task MarkEmailVerifiedAsync(Guid accountId, DateTime verifiedAtUtc, CancellationToken ct);

    Task<Result<AccountProfileView>> UpdateProfileAsync(
        Guid accountId,
        string? newFullName,
        bool hasFullName,
        string? newNormalizedEmail,
        bool hasEmail,
        DateTime nowUtc,
        CancellationToken ct);

    Task<CustomerAddressRecord?> LoadVisibleAddressForAccountAsync(Guid accountId, Guid addressId, CancellationToken ct);
    Task<int> CountVisibleAddressesForAccountAsync(Guid accountId, CancellationToken ct);
    Task<Result<AccountAddressView>> CreateAccountAddressAsync(Guid accountId, CustomerAddressRecord address, DateTime nowUtc, CancellationToken ct);
    Task<Result<AccountAddressView>> UpdateAccountAddressAsync(Guid accountId, CustomerAddressRecord address, DateTime nowUtc, CancellationToken ct);
    Task<Result<bool>> DeleteAccountAddressAsync(Guid accountId, Guid addressId, CancellationToken ct);
    Task<Result<AccountConsentsView>> UpdateConsentsAsync(
        Guid accountId,
        IReadOnlyList<AccountConsentPreferenceUpdate> items,
        DateTime nowUtc,
        CancellationToken ct);

    Task<Result<CustomerDetailView>> VerifyAccountPhoneByStaffAsync(
        Guid customerId,
        uint? expectedCustomerVersion,
        DateTime nowUtc,
        CancellationToken ct);
}
