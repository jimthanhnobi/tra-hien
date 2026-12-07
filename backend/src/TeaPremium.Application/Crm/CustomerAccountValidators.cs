using FluentValidation;
using TeaPremium.Application.Notifications;
using TeaPremium.Domain.Crm;

namespace TeaPremium.Application.Crm;

public sealed class RegisterCustomerAccountValidator : AbstractValidator<RegisterCustomerAccount>
{
    public RegisterCustomerAccountValidator()
    {
        RuleFor(x => x.Phone)
            .Must(phone => !string.IsNullOrWhiteSpace(phone) && CustomerRules.TryNormalizePhone(phone, out var e164) && !string.IsNullOrEmpty(e164))
            .OverridePropertyName("phone")
            .WithMessage("invalid_phone");

        RuleFor(x => x.FullName)
            .Must(CustomerAccountRules.IsValidFullName)
            .OverridePropertyName("fullName")
            .WithMessage("invalid_full_name");

        RuleFor(x => x.Password)
            .Must(CustomerAccountRules.IsValidPassword)
            .OverridePropertyName("password")
            .WithMessage("invalid_password");

        RuleFor(x => x.Email)
            .Must(email => string.IsNullOrWhiteSpace(email)
                || (CustomerRules.IsValidPostgresText(email)
                    && CustomerRules.IsValidEmail(email.Trim())
                    && EmailSecurity.IsValidEmailAddress(email.Trim())))
            .OverridePropertyName("email")
            .WithMessage("invalid_email");
    }
}

public sealed class LoginCustomerAccountValidator : AbstractValidator<LoginCustomerAccount>
{
    public LoginCustomerAccountValidator()
    {
        RuleFor(x => x.Phone)
            .Must(phone => !string.IsNullOrWhiteSpace(phone) && CustomerRules.TryNormalizePhone(phone, out var e164) && !string.IsNullOrEmpty(e164))
            .OverridePropertyName("phone")
            .WithMessage("invalid_phone");

        RuleFor(x => x.Password)
            .Must(password => !string.IsNullOrEmpty(password) && password.Length <= CustomerAccountRules.MaxPasswordLength && CustomerRules.IsValidPostgresText(password))
            .OverridePropertyName("password")
            .WithMessage("invalid_password");
    }
}

public sealed class ForgotCustomerPasswordValidator : AbstractValidator<ForgotCustomerPassword>
{
    public ForgotCustomerPasswordValidator()
    {
        RuleFor(x => x.Email)
            .Must(email => !string.IsNullOrWhiteSpace(email)
                && CustomerRules.IsValidPostgresText(email)
                && CustomerRules.IsValidEmail(email.Trim())
                && EmailSecurity.IsValidEmailAddress(email.Trim()))
            .OverridePropertyName("email")
            .WithMessage("invalid_email");
    }
}

public sealed class ResetCustomerPasswordValidator : AbstractValidator<ResetCustomerPassword>
{
    public ResetCustomerPasswordValidator()
    {
        RuleFor(x => x.Token)
            .Must(token => !string.IsNullOrWhiteSpace(token) && token.Length <= 4096 && !token.Any(char.IsControl))
            .OverridePropertyName("token")
            .WithMessage("invalid_token");

        RuleFor(x => x.NewPassword)
            .Must(CustomerAccountRules.IsValidPassword)
            .OverridePropertyName("newPassword")
            .WithMessage("invalid_password");
    }
}

public sealed class ChangeCustomerPasswordValidator : AbstractValidator<ChangeCustomerPassword>
{
    public ChangeCustomerPasswordValidator()
    {
        RuleFor(x => x.CurrentPassword)
            .Must(password => !string.IsNullOrEmpty(password) && password.Length <= CustomerAccountRules.MaxPasswordLength && CustomerRules.IsValidPostgresText(password))
            .OverridePropertyName("currentPassword")
            .WithMessage("invalid_current_password");

        RuleFor(x => x.NewPassword)
            .Must(CustomerAccountRules.IsValidPassword)
            .OverridePropertyName("newPassword")
            .WithMessage("invalid_password");
    }
}

public sealed class VerifyCustomerEmailValidator : AbstractValidator<VerifyCustomerEmail>
{
    public VerifyCustomerEmailValidator()
    {
        RuleFor(x => x.Token)
            .Must(token => !string.IsNullOrWhiteSpace(token) && token.Length <= 4096 && !token.Any(char.IsControl))
            .OverridePropertyName("token")
            .WithMessage("invalid_token");
    }
}

public sealed class CompleteGoogleProfileValidator : AbstractValidator<CompleteGoogleProfile>
{
    public CompleteGoogleProfileValidator()
    {
        RuleFor(x => x.Phone)
            .Must(phone => !string.IsNullOrWhiteSpace(phone) && CustomerRules.TryNormalizePhone(phone, out var e164) && !string.IsNullOrEmpty(e164))
            .OverridePropertyName("phone")
            .WithMessage("invalid_phone");

        RuleFor(x => x.FullName)
            .Must(CustomerAccountRules.IsValidFullName)
            .OverridePropertyName("fullName")
            .WithMessage("invalid_full_name");
    }
}

public sealed class CreateAccountAddressValidator : AbstractValidator<CreateAccountAddress>
{
    public CreateAccountAddressValidator()
    {
        RuleFor(x => x.Label)
            .Must(label => label is null || (CustomerRules.IsValidPostgresText(label) && label.Trim().Length <= CustomerAccountRules.MaxAddressLabelLength))
            .OverridePropertyName("label")
            .WithMessage("invalid_label");

        RuleFor(x => x.ReceiverName)
            .Must(CustomerAccountRules.IsValidFullName)
            .OverridePropertyName("receiverName")
            .WithMessage("invalid_receiver_name");

        RuleFor(x => x.ReceiverPhone)
            .Must(phone => !string.IsNullOrWhiteSpace(phone) && CustomerRules.TryNormalizePhone(phone, out var e164) && !string.IsNullOrEmpty(e164))
            .OverridePropertyName("receiverPhone")
            .WithMessage("invalid_phone");

        RuleFor(x => x.ProvinceCode)
            .Must(code => !string.IsNullOrWhiteSpace(code) && CustomerRules.IsValidProvinceCode(code.Trim()))
            .OverridePropertyName("provinceCode")
            .WithMessage("invalid_province_code");

        RuleFor(x => x.WardCode)
            .Must(code => !string.IsNullOrWhiteSpace(code) && CustomerRules.IsValidWardCode(code.Trim()))
            .OverridePropertyName("wardCode")
            .WithMessage("invalid_ward_code");

        RuleFor(x => x.AddressLine)
            .Must(line => !string.IsNullOrWhiteSpace(line)
                && CustomerRules.IsValidPostgresText(line)
                && line.Trim().Length is >= CustomerAccountRules.MinAddressLineLength and <= CustomerAccountRules.MaxAddressLineLength)
            .OverridePropertyName("addressLine")
            .WithMessage("invalid_address_line");
    }
}

public sealed class VerifyCustomerAccountPhoneValidator : AbstractValidator<VerifyCustomerAccountPhone>
{
    public VerifyCustomerAccountPhoneValidator()
    {
        RuleFor(x => x.Note)
            .Must(note => !string.IsNullOrWhiteSpace(note)
                && CustomerRules.IsValidPostgresText(note)
                && note.Trim().Length is >= CustomerAccountRules.MinVerifyNoteLength and <= CustomerAccountRules.MaxVerifyNoteLength)
            .OverridePropertyName("note")
            .WithMessage("invalid_verify_note");
    }
}

public sealed class UpdateAccountConsentsValidator : AbstractValidator<UpdateAccountConsents>
{
    public UpdateAccountConsentsValidator()
    {
        RuleFor(x => x.Items)
            .Must(items => items is { Count: >= 1 } && items.Count <= CustomerAccountRules.MaxAccountConsentMatrixSize)
            .OverridePropertyName("items")
            .WithMessage("invalid_consent_items");

        RuleFor(x => x.Items)
            .Must(items => items is null || items.All(item => item is not null && CustomerAccountRules.IsValidAccountConsentChannel(item.Channel)))
            .OverridePropertyName("channel")
            .WithMessage("invalid_consent_channel");

        RuleFor(x => x.Items)
            .Must(items => items is null || items.All(item => item is not null && CustomerAccountRules.IsValidAccountConsentPurpose(item.Purpose)))
            .OverridePropertyName("purpose")
            .WithMessage("invalid_consent_purpose");

        RuleFor(x => x.Items)
            .Must(HasNoDuplicatePairs)
            .OverridePropertyName("items")
            .WithMessage("duplicate_consent_pair");
    }

    private static bool HasNoDuplicatePairs(IReadOnlyList<AccountConsentPreferenceUpdate>? items)
    {
        if (items is null || items.Count <= 1)
        {
            return true;
        }

        var seen = new HashSet<(string Channel, string Purpose)>();
        foreach (var item in items)
        {
            if (item is null)
            {
                return false;
            }

            if (!seen.Add((item.Channel ?? "", item.Purpose ?? "")))
            {
                return false;
            }
        }

        return true;
    }
}
