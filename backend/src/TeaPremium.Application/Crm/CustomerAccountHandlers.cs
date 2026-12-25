using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using TeaPremium.Application.AdministrativeData;
using TeaPremium.Application.Cart;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Marketing;
using TeaPremium.Application.Notifications;
using TeaPremium.Application.Outbox;
using TeaPremium.Application.Results;
using TeaPremium.Application.Time;
using TeaPremium.Application.UseCases;
using TeaPremium.Domain.Crm;

namespace TeaPremium.Application.Crm;

public sealed class RegisterCustomerAccountHandler(
    ICustomerAccountStore store,
    ICustomerAccountPasswordHasher passwordHasher,
    ICustomerAccountTokenService tokenService,
    ICartMergeService cartMerge,
    IMarketingAttributionPort marketingAttribution,
    IOutboxWriter outbox,
    IClock clock) : ICommandHandler<RegisterCustomerAccount, AccountAuthOutcome>
{
    public async Task<Result<AccountAuthOutcome>> Handle(RegisterCustomerAccount command, CancellationToken cancellationToken)
    {
        var ct = cancellationToken;
        if (!CustomerRules.TryNormalizePhone(command.Phone, out var phoneE164) || string.IsNullOrEmpty(phoneE164))
        {
            return ValidationError("phone", "invalid_phone");
        }

        var fullName = command.FullName.Trim();
        var normalizedEmail = string.IsNullOrWhiteSpace(command.Email)
            ? null
            : NotificationContracts.NormalizeEmail(command.Email);

        await store.AcquirePhoneRegistrationLockAsync(phoneE164, ct);

        var securityStamp = CustomerAccountRules.GenerateSecurityStamp();
        var passwordHash = passwordHasher.HashPassword(Guid.Empty, command.Password);
        var nowUtc = clock.UtcNow.UtcDateTime;

        var visit = await VisitAttribution.ResolveAsync(marketingAttribution, command.Attribution ?? new(), clock.UtcNow, ct);

        var registerResult = await store.RegisterWithPasswordAsync(
            phoneE164,
            fullName,
            passwordHash,
            normalizedEmail,
            securityStamp,
            visit.AcquisitionSource(),
            nowUtc,
            ct);

        if (!registerResult.IsSuccess)
        {
            return Result.Failure<AccountAuthOutcome>(registerResult.Error);
        }

        var profile = registerResult.Value;

        if (normalizedEmail is not null)
        {
            var token = tokenService.CreateEmailVerificationToken(profile.AccountId, securityStamp, normalizedEmail);
            AccountEmailOutbox.Enqueue(
                outbox,
                NotificationTemplateNames.AccountEmailVerification,
                profile.AccountId,
                normalizedEmail,
                token);
        }

        var hasGuestCookie = !string.IsNullOrEmpty(command.GuestCartToken);
        if (hasGuestCookie)
        {
            await cartMerge.MergeGuestCartAsync(profile.AccountId, command.GuestCartToken, ct);
        }

        return Result.Success(new AccountAuthOutcome(
            profile,
            new CustomerSessionCredentials(profile.AccountId, securityStamp),
            hasGuestCookie));
    }

    private static Result<AccountAuthOutcome> ValidationError(string field, string code) =>
        Result.Failure<AccountAuthOutcome>(new Error(
            "validation_failed",
            "Dữ liệu không hợp lệ.",
            ErrorType.Validation,
            new Dictionary<string, string[]>(StringComparer.Ordinal) { [field] = [code] }));
}

public sealed class LoginCustomerAccountHandler(
    ICustomerAccountStore store,
    ICustomerAccountQueries queries,
    ICustomerAccountPasswordHasher passwordHasher,
    ICartMergeService cartMerge,
    IClock clock) : ICommandHandler<LoginCustomerAccount, AccountAuthOutcome>
{
    private static readonly AccountAuthOutcome Rejected = new(null, null, false);

    public async Task<Result<AccountAuthOutcome>> Handle(LoginCustomerAccount command, CancellationToken cancellationToken)
    {
        var ct = cancellationToken;
        if (!CustomerRules.TryNormalizePhone(command.Phone, out var phoneE164) || string.IsNullOrEmpty(phoneE164))
        {
            return Result.Failure<AccountAuthOutcome>(new Error(
                "validation_failed",
                "Số điện thoại không hợp lệ.",
                ErrorType.Validation,
                new Dictionary<string, string[]>(StringComparer.Ordinal) { ["phone"] = ["invalid_phone"] }));
        }

        var nowUtc = clock.UtcNow.UtcDateTime;
        var account = await store.LockByPhoneAsync(phoneE164, ct);

        // Equalize timing and never reveal whether phone exists, is Google-only, locked, or disabled (GAP-P305-03).
        if (account is null
            || !IsAccountUsable(account)
            || string.IsNullOrEmpty(account.PasswordHash)
            || (account.LockoutEnd is { } lockedUntil && lockedUntil > nowUtc))
        {
            passwordHasher.VerifyDummyPassword(command.Password);
            return Result.Success(Rejected);
        }

        var verify = passwordHasher.VerifyPassword(account.Id, account.PasswordHash, command.Password);
        if (verify == CustomerPasswordVerifyResult.Failed)
        {
            var baseCount = account.LockoutEnd is { } previousLock && previousLock <= nowUtc
                ? 0
                : account.FailedLoginCount;
            var nextCount = baseCount + 1;
            if (nextCount >= CustomerAccountRules.MaxFailedLoginAttempts)
            {
                await store.UpdateLoginFailureAsync(
                    account.Id,
                    failedCount: 0,
                    lockoutEndUtc: nowUtc.Add(CustomerAccountRules.LockoutDuration),
                    ct);
            }
            else
            {
                await store.UpdateLoginFailureAsync(
                    account.Id,
                    failedCount: nextCount,
                    lockoutEndUtc: null,
                    ct);
            }

            // Return Result.Success(Rejected) so TransactionCommandDecorator commits the lockout counter!
            return Result.Success(Rejected);
        }

        var rehashed = verify == CustomerPasswordVerifyResult.SuccessRehashNeeded
            ? passwordHasher.HashPassword(account.Id, command.Password)
            : null;
        await store.UpdateLoginSuccessAsync(account.Id, rehashed, nowUtc, ct);

        var hasGuestCookie = !string.IsNullOrEmpty(command.GuestCartToken);
        if (hasGuestCookie)
        {
            await cartMerge.MergeGuestCartAsync(account.Id, command.GuestCartToken, ct);
        }

        var profile = await queries.GetProfileAsync(account.Id, ct);
        if (profile is null)
        {
            return Result.Success(Rejected);
        }

        return Result.Success(new AccountAuthOutcome(
            profile,
            new CustomerSessionCredentials(account.Id, account.SecurityStamp),
            hasGuestCookie));
    }

    internal static bool IsAccountUsable(CustomerAccountRecord account) =>
        string.Equals(account.Status, CustomerAccountRules.StatusActive, StringComparison.Ordinal)
        && !string.Equals(account.CustomerContactStatus, "erased", StringComparison.Ordinal)
        && account.CustomerMergedIntoId is null;
}

public sealed class ForgotCustomerPasswordHandler(
    ICustomerAccountStore store,
    ICustomerAccountTokenService tokenService,
    IOutboxWriter outbox) : ICommandHandler<ForgotCustomerPassword, AccountActionAcceptedResponse>
{
    public async Task<Result<AccountActionAcceptedResponse>> Handle(ForgotCustomerPassword command, CancellationToken cancellationToken)
    {
        var ct = cancellationToken;
        var normalizedEmail = NotificationContracts.NormalizeEmail(command.Email);
        var account = await store.LockByEmailAsync(normalizedEmail, ct);

        // G31 / GAP-P305-01: only send to active account with verified email; always return 202 Accepted neutral.
        if (account is not null
            && LoginCustomerAccountHandler.IsAccountUsable(account)
            && account.EmailVerifiedAt is not null
            && !string.IsNullOrWhiteSpace(account.Email))
        {
            var token = tokenService.CreatePasswordResetToken(account.Id, account.SecurityStamp, normalizedEmail);
            AccountEmailOutbox.Enqueue(
                outbox,
                NotificationTemplateNames.AccountPasswordReset,
                account.Id,
                normalizedEmail,
                token);
        }

        return Result.Success(new AccountActionAcceptedResponse(true));
    }
}

public sealed class ResetCustomerPasswordHandler(
    ICustomerAccountStore store,
    ICustomerAccountPasswordHasher passwordHasher,
    ICustomerAccountTokenService tokenService,
    IClock clock) : ICommandHandler<ResetCustomerPassword, bool>
{
    public async Task<Result<bool>> Handle(ResetCustomerPassword command, CancellationToken cancellationToken)
    {
        var ct = cancellationToken;
        if (!tokenService.TryValidatePasswordResetToken(command.Token, out var payload))
        {
            return InvalidToken();
        }

        var account = await store.LockByIdAsync(payload.AccountId, ct);
        if (account is null
            || !LoginCustomerAccountHandler.IsAccountUsable(account)
            || account.EmailVerifiedAt is null
            || string.IsNullOrWhiteSpace(account.Email))
        {
            return InvalidToken();
        }

        var currentEmailHash = CustomerAccountRules.ComputeEmailHash(account.Email);
        if (!FixedTimeEquals(account.SecurityStamp, payload.SecurityStamp)
            || !FixedTimeEquals(currentEmailHash, payload.EmailHash))
        {
            return InvalidToken();
        }

        var newHash = passwordHasher.HashPassword(account.Id, command.NewPassword);
        var newStamp = CustomerAccountRules.GenerateSecurityStamp();
        await store.UpdatePasswordAndStampAsync(
            account.Id,
            newHash,
            newStamp,
            clearLockout: true,
            clock.UtcNow.UtcDateTime,
            ct);

        return Result.Success(true);
    }

    private static Result<bool> InvalidToken() =>
        Result.Failure<bool>(new Error("invalid_token", "Liên kết đặt lại mật khẩu không hợp lệ hoặc đã hết hạn.", ErrorType.Validation));

    internal static bool FixedTimeEquals(string left, string right) =>
        CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(left), Encoding.UTF8.GetBytes(right));
}

public sealed class ChangeCustomerPasswordHandler(
    ICustomerAccountStore store,
    ICustomerAccountPasswordHasher passwordHasher,
    IClock clock) : ICommandHandler<ChangeCustomerPassword, CustomerSessionCredentials>
{
    public async Task<Result<CustomerSessionCredentials>> Handle(ChangeCustomerPassword command, CancellationToken cancellationToken)
    {
        var ct = cancellationToken;
        var account = await store.LockByIdAsync(command.AccountId, ct);
        if (account is null || !LoginCustomerAccountHandler.IsAccountUsable(account))
        {
            return Result.Failure<CustomerSessionCredentials>(new Error(
                "forbidden",
                "Tài khoản không khả dụng.",
                ErrorType.Forbidden));
        }

        if (string.IsNullOrEmpty(account.PasswordHash))
        {
            return Result.Failure<CustomerSessionCredentials>(new Error(
                "password_not_set",
                "Tài khoản chưa thiết lập mật khẩu. Vui lòng dùng chức năng đặt lại mật khẩu qua email đã xác minh.",
                ErrorType.BusinessRule));
        }

        var verify = passwordHasher.VerifyPassword(account.Id, account.PasswordHash, command.CurrentPassword);
        if (verify == CustomerPasswordVerifyResult.Failed)
        {
            return Result.Failure<CustomerSessionCredentials>(new Error(
                "validation_failed",
                "Mật khẩu hiện tại không đúng.",
                ErrorType.Validation,
                new Dictionary<string, string[]>(StringComparer.Ordinal) { ["currentPassword"] = ["invalid_current_password"] }));
        }

        var newHash = passwordHasher.HashPassword(account.Id, command.NewPassword);
        var newStamp = CustomerAccountRules.GenerateSecurityStamp();
        await store.UpdatePasswordAndStampAsync(
            account.Id,
            newHash,
            newStamp,
            clearLockout: false,
            clock.UtcNow.UtcDateTime,
            ct);

        return Result.Success(new CustomerSessionCredentials(account.Id, newStamp));
    }
}

public sealed class SendCustomerEmailVerificationHandler(
    ICustomerAccountStore store,
    ICustomerAccountTokenService tokenService,
    IOutboxWriter outbox) : ICommandHandler<SendCustomerEmailVerification, AccountActionAcceptedResponse>
{
    public async Task<Result<AccountActionAcceptedResponse>> Handle(SendCustomerEmailVerification command, CancellationToken cancellationToken)
    {
        var ct = cancellationToken;
        var account = await store.LockByIdAsync(command.AccountId, ct);
        if (account is null || !LoginCustomerAccountHandler.IsAccountUsable(account))
        {
            return Result.Failure<AccountActionAcceptedResponse>(new Error(
                "forbidden",
                "Tài khoản không khả dụng.",
                ErrorType.Forbidden));
        }

        if (string.IsNullOrWhiteSpace(account.Email))
        {
            return Result.Failure<AccountActionAcceptedResponse>(new Error(
                "email_not_set",
                "Tài khoản chưa có địa chỉ email để xác minh.",
                ErrorType.BusinessRule));
        }

        if (account.EmailVerifiedAt is not null)
        {
            return Result.Failure<AccountActionAcceptedResponse>(new Error(
                "email_already_verified",
                "Địa chỉ email đã được xác minh trước đó.",
                ErrorType.Conflict));
        }

        var normalizedEmail = NotificationContracts.NormalizeEmail(account.Email);
        var token = tokenService.CreateEmailVerificationToken(account.Id, account.SecurityStamp, normalizedEmail);
        AccountEmailOutbox.Enqueue(
            outbox,
            NotificationTemplateNames.AccountEmailVerification,
            account.Id,
            normalizedEmail,
            token);

        return Result.Success(new AccountActionAcceptedResponse(true));
    }
}

public sealed class VerifyCustomerEmailHandler(
    ICustomerAccountStore store,
    ICustomerAccountTokenService tokenService,
    IClock clock) : ICommandHandler<VerifyCustomerEmail, AccountEmailVerifiedResponse>
{
    public async Task<Result<AccountEmailVerifiedResponse>> Handle(VerifyCustomerEmail command, CancellationToken cancellationToken)
    {
        var ct = cancellationToken;
        if (!tokenService.TryValidateEmailVerificationToken(command.Token, out var payload))
        {
            return InvalidToken();
        }

        var account = await store.LockByIdAsync(payload.AccountId, ct);
        if (account is null
            || !LoginCustomerAccountHandler.IsAccountUsable(account)
            || string.IsNullOrWhiteSpace(account.Email))
        {
            return InvalidToken();
        }

        var currentEmailHash = CustomerAccountRules.ComputeEmailHash(account.Email);
        if (!ResetCustomerPasswordHandler.FixedTimeEquals(account.SecurityStamp, payload.SecurityStamp)
            || !ResetCustomerPasswordHandler.FixedTimeEquals(currentEmailHash, payload.EmailHash))
        {
            return InvalidToken();
        }

        if (account.EmailVerifiedAt is { } existingVerified)
        {
            return Result.Success(new AccountEmailVerifiedResponse(
                new DateTimeOffset(DateTime.SpecifyKind(existingVerified, DateTimeKind.Utc))));
        }

        var now = clock.UtcNow;
        await store.MarkEmailVerifiedAsync(account.Id, now.UtcDateTime, ct);
        return Result.Success(new AccountEmailVerifiedResponse(now));
    }

    private static Result<AccountEmailVerifiedResponse> InvalidToken() =>
        Result.Failure<AccountEmailVerifiedResponse>(new Error(
            "invalid_token",
            "Liên kết xác minh email không hợp lệ hoặc đã hết hạn.",
            ErrorType.Validation));
}

public sealed class HandleGoogleOAuthCallbackHandler(
    ICustomerAccountStore store,
    ICartMergeService cartMerge,
    IClock clock) : ICommandHandler<HandleGoogleOAuthCallback, GoogleCallbackOutcome>
{
    public async Task<Result<GoogleCallbackOutcome>> Handle(HandleGoogleOAuthCallback command, CancellationToken cancellationToken)
    {
        var ct = cancellationToken;
        ArgumentNullException.ThrowIfNull(command.Identity);

        var identity = command.Identity;
        var normalizedEmail = !string.IsNullOrWhiteSpace(identity.Email)
            && CustomerRules.IsValidEmail(identity.Email.Trim())
            && EmailSecurity.IsValidEmailAddress(identity.Email.Trim())
            ? NotificationContracts.NormalizeEmail(identity.Email)
            : null;
        var nowUtc = clock.UtcNow.UtcDateTime;
        var hasGuestCookie = !string.IsNullOrEmpty(command.GuestCartToken);

        // Case 1: Existing Google login link.
        var existingLogin = await store.LockByExternalLoginAsync(CustomerAccountRules.ProviderGoogle, identity.Subject, ct);
        if (existingLogin is not null)
        {
            if (!LoginCustomerAccountHandler.IsAccountUsable(existingLogin))
            {
                return Result.Failure<GoogleCallbackOutcome>(new Error(
                    "account_not_active",
                    "Tài khoản khách hàng đã bị khóa hoặc không còn hoạt động.",
                    ErrorType.Forbidden));
            }

            await store.UpdateLoginSuccessAsync(existingLogin.Id, null, nowUtc, ct);
            if (hasGuestCookie)
            {
                await cartMerge.MergeGuestCartAsync(existingLogin.Id, command.GuestCartToken, ct);
            }

            return Result.Success(new GoogleCallbackOutcome(
                GoogleCallbackOutcomeKind.SignedIn,
                new CustomerSessionCredentials(existingLogin.Id, existingLogin.SecurityStamp),
                null,
                command.ReturnUrl,
                hasGuestCookie));
        }

        // Case 2: Existing account matching email -> auto-link ONLY when BOTH Google and target account have verified email & active (GAP-P305-02).
        if (normalizedEmail is not null)
        {
            var existingByEmail = await store.LockByEmailAsync(normalizedEmail, ct);
            if (existingByEmail is not null)
            {
                if (!LoginCustomerAccountHandler.IsAccountUsable(existingByEmail))
                {
                    return Result.Failure<GoogleCallbackOutcome>(new Error(
                        "account_not_active",
                        "Tài khoản khách hàng đã bị khóa hoặc không còn hoạt động.",
                        ErrorType.Forbidden));
                }

                if (!identity.EmailVerified || existingByEmail.EmailVerifiedAt is null)
                {
                    return Result.Failure<GoogleCallbackOutcome>(new Error(
                        "account_email_not_verified",
                        "Email này đã được đăng ký nhưng chưa xác minh. Vui lòng đăng nhập bằng số điện thoại và xác minh email trước khi liên kết Google.",
                        ErrorType.Conflict));
                }

                var linkResult = await store.LinkExternalLoginAsync(
                    existingByEmail.Id,
                    CustomerAccountRules.ProviderGoogle,
                    identity.Subject,
                    normalizedEmail,
                    nowUtc,
                    ct);
                if (!linkResult.IsSuccess)
                {
                    return Result.Failure<GoogleCallbackOutcome>(linkResult.Error);
                }

                await store.UpdateLoginSuccessAsync(existingByEmail.Id, null, nowUtc, ct);
                if (hasGuestCookie)
                {
                    await cartMerge.MergeGuestCartAsync(existingByEmail.Id, command.GuestCartToken, ct);
                }

                return Result.Success(new GoogleCallbackOutcome(
                    GoogleCallbackOutcomeKind.SignedIn,
                    new CustomerSessionCredentials(existingByEmail.Id, existingByEmail.SecurityStamp),
                    null,
                    command.ReturnUrl,
                    hasGuestCookie));
            }
        }

        // Case 3: New user -> issue pending cookie and redirect to complete-profile (BR-IAM-03 #3).
        return Result.Success(new GoogleCallbackOutcome(
            GoogleCallbackOutcomeKind.RequiresCompleteProfile,
            null,
            new GooglePendingProfilePayload(
                identity.Subject,
                normalizedEmail,
                identity.EmailVerified && normalizedEmail is not null,
                string.IsNullOrWhiteSpace(identity.FullName) ? null : identity.FullName.Trim(),
                command.ReturnUrl),
            CustomerAccountRules.CompleteProfilePath,
            false));
    }
}

public sealed class CompleteGoogleProfileHandler(
    ICustomerAccountStore store,
    ICartMergeService cartMerge,
    IMarketingAttributionPort marketingAttribution,
    IClock clock) : ICommandHandler<CompleteGoogleProfile, AccountAuthOutcome>
{
    public async Task<Result<AccountAuthOutcome>> Handle(CompleteGoogleProfile command, CancellationToken cancellationToken)
    {
        var ct = cancellationToken;
        if (!CustomerRules.TryNormalizePhone(command.Phone, out var phoneE164) || string.IsNullOrEmpty(phoneE164))
        {
            return Result.Failure<AccountAuthOutcome>(new Error(
                "validation_failed",
                "Số điện thoại không hợp lệ.",
                ErrorType.Validation,
                new Dictionary<string, string[]>(StringComparer.Ordinal) { ["phone"] = ["invalid_phone"] }));
        }

        var fullName = command.FullName.Trim();
        await store.AcquirePhoneRegistrationLockAsync(phoneE164, ct);

        var securityStamp = CustomerAccountRules.GenerateSecurityStamp();
        var nowUtc = clock.UtcNow.UtcDateTime;

        var visit = await VisitAttribution.ResolveAsync(marketingAttribution, command.Attribution ?? new(), clock.UtcNow, ct);

        var createResult = await store.CompleteGoogleRegistrationAsync(
            command.Pending.Subject,
            command.Pending.Email,
            command.Pending.EmailVerified,
            phoneE164,
            fullName,
            securityStamp,
            visit.AcquisitionSource(),
            nowUtc,
            ct);

        if (!createResult.IsSuccess)
        {
            return Result.Failure<AccountAuthOutcome>(createResult.Error);
        }

        var profile = createResult.Value;
        var hasGuestCookie = !string.IsNullOrEmpty(command.GuestCartToken);
        if (hasGuestCookie)
        {
            await cartMerge.MergeGuestCartAsync(profile.AccountId, command.GuestCartToken, ct);
        }

        return Result.Success(new AccountAuthOutcome(
            profile,
            new CustomerSessionCredentials(profile.AccountId, securityStamp),
            hasGuestCookie));
    }
}

public sealed class GetAccountProfileHandler(ICustomerAccountQueries queries)
    : IQueryHandler<GetAccountProfile, AccountProfileView>
{
    public async Task<Result<AccountProfileView>> Handle(GetAccountProfile query, CancellationToken cancellationToken)
    {
        var profile = await queries.GetProfileAsync(query.AccountId, cancellationToken);
        return profile is null
            ? Result.Failure<AccountProfileView>(new Error("not_found", "Không tìm thấy tài khoản.", ErrorType.NotFound))
            : Result.Success(profile);
    }
}

public sealed class PatchAccountProfileHandler(
    ICustomerAccountStore store,
    IClock clock) : ICommandHandler<PatchAccountProfile, AccountProfileView>
{
    private static readonly HashSet<string> AllowedFields = new(StringComparer.Ordinal)
    {
        "fullName", "email"
    };

    public async Task<Result<AccountProfileView>> Handle(PatchAccountProfile command, CancellationToken cancellationToken)
    {
        var ct = cancellationToken;
        if (command.Fields.ValueKind != JsonValueKind.Object)
        {
            return ValidationError("body", "invalid_body");
        }

        var errors = new Dictionary<string, string[]>(StringComparer.Ordinal);
        string? fullName = null;
        var hasFullName = false;
        string? normalizedEmail = null;
        var hasEmail = false;

        foreach (var prop in command.Fields.EnumerateObject())
        {
            if (!AllowedFields.Contains(prop.Name))
            {
                errors[prop.Name] = ["unsupported_field"];
                continue;
            }

            if (prop.Name == "fullName")
            {
                hasFullName = true;
                if (prop.Value.ValueKind != JsonValueKind.String
                    || !CustomerAccountRules.IsValidFullName(prop.Value.GetString()))
                {
                    errors["fullName"] = ["invalid_full_name"];
                }
                else
                {
                    fullName = prop.Value.GetString()!.Trim();
                }
            }
            else if (prop.Name == "email")
            {
                hasEmail = true;
                if (prop.Value.ValueKind == JsonValueKind.Null)
                {
                    normalizedEmail = null;
                }
                else if (prop.Value.ValueKind == JsonValueKind.String)
                {
                    var raw = prop.Value.GetString();
                    if (string.IsNullOrWhiteSpace(raw))
                    {
                        normalizedEmail = null;
                    }
                    else if (!CustomerRules.IsValidPostgresText(raw)
                        || !CustomerRules.IsValidEmail(raw.Trim())
                        || !EmailSecurity.IsValidEmailAddress(raw.Trim()))
                    {
                        errors["email"] = ["invalid_email"];
                    }
                    else
                    {
                        normalizedEmail = NotificationContracts.NormalizeEmail(raw);
                    }
                }
                else
                {
                    errors["email"] = ["invalid_email"];
                }
            }
        }

        if (errors.Count > 0)
        {
            return Result.Failure<AccountProfileView>(new Error(
                "validation_failed",
                "Dữ liệu cập nhật hồ sơ không hợp lệ.",
                ErrorType.Validation,
                errors));
        }

        return await store.UpdateProfileAsync(
            command.AccountId,
            fullName,
            hasFullName,
            normalizedEmail,
            hasEmail,
            clock.UtcNow.UtcDateTime,
            ct);
    }

    private static Result<AccountProfileView> ValidationError(string field, string code) =>
        Result.Failure<AccountProfileView>(new Error(
            "validation_failed",
            "Dữ liệu cập nhật hồ sơ không hợp lệ.",
            ErrorType.Validation,
            new Dictionary<string, string[]>(StringComparer.Ordinal) { [field] = [code] }));
}

public sealed class ListAccountAddressesHandler(ICustomerAccountQueries queries)
    : IQueryHandler<ListAccountAddresses, IReadOnlyList<AccountAddressView>>
{
    public async Task<Result<IReadOnlyList<AccountAddressView>>> Handle(ListAccountAddresses query, CancellationToken cancellationToken)
    {
        var items = await queries.ListAddressesAsync(query.AccountId, cancellationToken);
        return Result.Success(items);
    }
}

public sealed class CreateAccountAddressHandler(
    ICustomerAccountStore store,
    IAdministrativeReferenceData adminRef,
    IClock clock) : ICommandHandler<CreateAccountAddress, AccountAddressView>
{
    public async Task<Result<AccountAddressView>> Handle(CreateAccountAddress command, CancellationToken cancellationToken)
    {
        var ct = cancellationToken;
        if (!CustomerRules.TryNormalizePhone(command.ReceiverPhone, out var receiverPhoneE164) || string.IsNullOrEmpty(receiverPhoneE164))
        {
            return ValidationError("receiverPhone", "invalid_phone");
        }

        var provinceCode = command.ProvinceCode.Trim();
        var wardCode = command.WardCode.Trim();
        if (!await adminRef.IsActiveSelectionAsync(provinceCode, wardCode, ct))
        {
            return ValidationError("wardCode", "invalid_administrative_location");
        }

        var visibleCount = await store.CountVisibleAddressesForAccountAsync(command.AccountId, ct);
        if (visibleCount >= CustomerAccountRules.MaxAddressesPerAccount)
        {
            return Result.Failure<AccountAddressView>(new Error(
                "address_limit_exceeded",
                $"Mỗi tài khoản chỉ được lưu tối đa {CustomerAccountRules.MaxAddressesPerAccount} địa chỉ.",
                ErrorType.BusinessRule));
        }

        var nowUtc = clock.UtcNow.UtcDateTime;
        var label = string.IsNullOrWhiteSpace(command.Label) ? null : command.Label.Trim();
        var record = new CustomerAddressRecord
        {
            Id = Guid.CreateVersion7(),
            Label = label,
            ReceiverName = command.ReceiverName.Trim(),
            ReceiverPhone = receiverPhoneE164,
            ProvinceCode = provinceCode,
            WardCode = wardCode,
            WardNameText = null,
            AddressLine = command.AddressLine.Trim(),
            IsDefault = command.IsDefault,
            CreatedAt = nowUtc,
            UpdatedAt = nowUtc
        };

        return await store.CreateAccountAddressAsync(command.AccountId, record, nowUtc, ct);
    }

    private static Result<AccountAddressView> ValidationError(string field, string code) =>
        Result.Failure<AccountAddressView>(new Error(
            "validation_failed",
            "Dữ liệu địa chỉ không hợp lệ.",
            ErrorType.Validation,
            new Dictionary<string, string[]>(StringComparer.Ordinal) { [field] = [code] }));
}

public sealed class PatchAccountAddressHandler(
    ICustomerAccountStore store,
    IAdministrativeReferenceData adminRef,
    IClock clock) : ICommandHandler<PatchAccountAddress, AccountAddressView>
{
    private static readonly HashSet<string> AllowedFields = new(StringComparer.Ordinal)
    {
        "label", "receiverName", "receiverPhone", "provinceCode", "wardCode", "addressLine", "isDefault"
    };

    public async Task<Result<AccountAddressView>> Handle(PatchAccountAddress command, CancellationToken cancellationToken)
    {
        var ct = cancellationToken;
        if (command.Fields.ValueKind != JsonValueKind.Object)
        {
            return ValidationError("body", "invalid_body");
        }

        var existing = await store.LoadVisibleAddressForAccountAsync(command.AccountId, command.AddressId, ct);
        if (existing is null)
        {
            return Result.Failure<AccountAddressView>(new Error(
                "not_found",
                "Không tìm thấy địa chỉ.",
                ErrorType.NotFound));
        }

        var errors = new Dictionary<string, string[]>(StringComparer.Ordinal);
        var locationChanged = false;

        foreach (var prop in command.Fields.EnumerateObject())
        {
            if (!AllowedFields.Contains(prop.Name))
            {
                errors[prop.Name] = ["unsupported_field"];
                continue;
            }

            switch (prop.Name)
            {
                case "label":
                    if (prop.Value.ValueKind == JsonValueKind.Null)
                    {
                        existing.Label = null;
                    }
                    else if (prop.Value.ValueKind == JsonValueKind.String)
                    {
                        var raw = prop.Value.GetString();
                        if (string.IsNullOrWhiteSpace(raw))
                        {
                            existing.Label = null;
                        }
                        else if (!CustomerRules.IsValidPostgresText(raw) || raw.Trim().Length > CustomerAccountRules.MaxAddressLabelLength)
                        {
                            errors["label"] = ["invalid_label"];
                        }
                        else
                        {
                            existing.Label = raw.Trim();
                        }
                    }
                    else
                    {
                        errors["label"] = ["invalid_label"];
                    }
                    break;

                case "receiverName":
                    if (prop.Value.ValueKind != JsonValueKind.String || !CustomerAccountRules.IsValidFullName(prop.Value.GetString()))
                    {
                        errors["receiverName"] = ["invalid_receiver_name"];
                    }
                    else
                    {
                        existing.ReceiverName = prop.Value.GetString()!.Trim();
                    }
                    break;

                case "receiverPhone":
                    if (prop.Value.ValueKind != JsonValueKind.String
                        || !CustomerRules.TryNormalizePhone(prop.Value.GetString(), out var normalizedPhone)
                        || string.IsNullOrEmpty(normalizedPhone))
                    {
                        errors["receiverPhone"] = ["invalid_phone"];
                    }
                    else
                    {
                        existing.ReceiverPhone = normalizedPhone;
                    }
                    break;

                case "provinceCode":
                    if (prop.Value.ValueKind != JsonValueKind.String
                        || !CustomerRules.IsValidProvinceCode(prop.Value.GetString()?.Trim()))
                    {
                        errors["provinceCode"] = ["invalid_province_code"];
                    }
                    else
                    {
                        existing.ProvinceCode = prop.Value.GetString()!.Trim();
                        locationChanged = true;
                    }
                    break;

                case "wardCode":
                    if (prop.Value.ValueKind != JsonValueKind.String
                        || !CustomerRules.IsValidWardCode(prop.Value.GetString()?.Trim()))
                    {
                        errors["wardCode"] = ["invalid_ward_code"];
                    }
                    else
                    {
                        existing.WardCode = prop.Value.GetString()!.Trim();
                        existing.WardNameText = null;
                        locationChanged = true;
                    }
                    break;

                case "addressLine":
                    if (prop.Value.ValueKind != JsonValueKind.String
                        || !CustomerRules.IsValidPostgresText(prop.Value.GetString())
                        || string.IsNullOrWhiteSpace(prop.Value.GetString())
                        || prop.Value.GetString()!.Trim().Length is < CustomerAccountRules.MinAddressLineLength or > CustomerAccountRules.MaxAddressLineLength)
                    {
                        errors["addressLine"] = ["invalid_address_line"];
                    }
                    else
                    {
                        existing.AddressLine = prop.Value.GetString()!.Trim();
                    }
                    break;

                case "isDefault":
                    if (prop.Value.ValueKind is not (JsonValueKind.True or JsonValueKind.False))
                    {
                        errors["isDefault"] = ["invalid_is_default"];
                    }
                    else
                    {
                        existing.IsDefault = prop.Value.GetBoolean();
                    }
                    break;
            }
        }

        if (errors.Count > 0)
        {
            return Result.Failure<AccountAddressView>(new Error(
                "validation_failed",
                "Dữ liệu cập nhật địa chỉ không hợp lệ.",
                ErrorType.Validation,
                errors));
        }

        if (locationChanged && !await adminRef.IsActiveSelectionAsync(existing.ProvinceCode, existing.WardCode, ct))
        {
            return ValidationError("wardCode", "invalid_administrative_location");
        }

        var nowUtc = clock.UtcNow.UtcDateTime;
        existing.UpdatedAt = nowUtc;
        return await store.UpdateAccountAddressAsync(command.AccountId, existing, nowUtc, ct);
    }

    private static Result<AccountAddressView> ValidationError(string field, string code) =>
        Result.Failure<AccountAddressView>(new Error(
            "validation_failed",
            "Dữ liệu cập nhật địa chỉ không hợp lệ.",
            ErrorType.Validation,
            new Dictionary<string, string[]>(StringComparer.Ordinal) { [field] = [code] }));
}

public sealed class DeleteAccountAddressHandler(ICustomerAccountStore store)
    : ICommandHandler<DeleteAccountAddress, bool>
{
    public Task<Result<bool>> Handle(DeleteAccountAddress command, CancellationToken cancellationToken) =>
        store.DeleteAccountAddressAsync(command.AccountId, command.AddressId, cancellationToken);
}

public sealed class GetAccountConsentsHandler(ICustomerAccountQueries queries)
    : IQueryHandler<GetAccountConsents, AccountConsentsView>
{
    public Task<Result<AccountConsentsView>> Handle(GetAccountConsents query, CancellationToken cancellationToken) =>
        queries.GetConsentsAsync(query.AccountId, cancellationToken);
}

public sealed class UpdateAccountConsentsHandler(
    ICustomerAccountStore store,
    IClock clock) : ICommandHandler<UpdateAccountConsents, AccountConsentsView>
{
    public Task<Result<AccountConsentsView>> Handle(UpdateAccountConsents command, CancellationToken cancellationToken)
    {
        var nowUtc = CustomerAccountRules.TruncateToMicrosecondsUtc(clock.UtcNow.UtcDateTime);
        return store.UpdateConsentsAsync(command.AccountId, command.Items, nowUtc, cancellationToken);
    }
}

public sealed class VerifyCustomerAccountPhoneHandler(
    ICustomerAccountStore store,
    IClock clock) : ICommandHandler<VerifyCustomerAccountPhone, CustomerDetailView>
{
    public async Task<Result<CustomerDetailView>> Handle(VerifyCustomerAccountPhone command, CancellationToken cancellationToken)
    {
        uint? expectedVersion = null;
        if (command.RowVersion is not null)
        {
            if (!CatalogVersions.TryDecode(command.RowVersion, out var parsed))
            {
                return Result.Failure<CustomerDetailView>(new Error(
                    "validation_failed",
                    "rowVersion không hợp lệ.",
                    ErrorType.Validation,
                    new Dictionary<string, string[]>(StringComparer.Ordinal) { ["rowVersion"] = ["invalid_row_version"] }));
            }

            expectedVersion = parsed;
        }

        return await store.VerifyAccountPhoneByStaffAsync(
            command.CustomerId,
            expectedVersion,
            clock.UtcNow.UtcDateTime,
            cancellationToken);
    }
}

internal static class AccountEmailOutbox
{
    public static void Enqueue(
        IOutboxWriter outbox,
        string template,
        Guid accountId,
        string normalizedEmail,
        string protectedToken)
    {
        var delivery = new NotificationDeliveryPayload(
            Channel: NotificationChannels.Email,
            Template: template,
            RefType: NotificationRefTypes.CustomerAccount,
            RefId: Guid.CreateVersion7(),
            RecipientHash: NotificationContracts.HashRecipient(normalizedEmail),
            Subject: null,
            TextBody: "",
            HtmlBody: null,
            CustomerOrder: null,
            CustomerAccount: new CustomerAccountDelivery(accountId, protectedToken));

        outbox.Enqueue(
            NotificationContracts.DeliveryMessageType,
            NotificationDeliveryPayload.Serialize(delivery));
    }
}
