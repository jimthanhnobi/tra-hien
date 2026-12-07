using TeaPremium.Application.Crm;
using TeaPremium.Application.Notifications;
using TeaPremium.Application.Orders;
using TeaPremium.Domain.Crm;

namespace TeaPremium.UnitTests;

public sealed class CustomerAccountRulesAndTemplatesTests
{
    [Theory]
    [InlineData("MatKhau123", true)]
    [InlineData("12345678", true)]
    [InlineData("Trà Hiên 2026!", true)]
    [InlineData("1234567", false)] // < 8 chars
    [InlineData("", false)]
    [InlineData("        ", false)] // whitespace-only
    [InlineData("abc\0defgh", false)] // NUL byte blocked by Postgres text rule
    public void IsValidPasswordEnforcesLengthWhitespaceAndPostgresTextRules(string password, bool expected)
    {
        Assert.Equal(expected, CustomerAccountRules.IsValidPassword(password));
        Assert.False(CustomerAccountRules.IsValidPassword(null));
        Assert.True(CustomerAccountRules.IsValidPassword(new string('a', CustomerAccountRules.MaxPasswordLength)));
        Assert.False(CustomerAccountRules.IsValidPassword(new string('a', CustomerAccountRules.MaxPasswordLength + 1)));
    }

    [Theory]
    [InlineData("/", true)]
    [InlineData("/tai-khoan", true)]
    [InlineData("/tai-khoan/don-hang?page=2", true)]
    [InlineData("/san-pham/am-tu-sa#mo-ta", true)]
    [InlineData("", false)]
    [InlineData("tai-khoan", false)]
    [InlineData("//evil.com", false)]
    [InlineData("//evil.com/tai-khoan", false)]
    [InlineData("https://evil.com", false)]
    [InlineData("http://evil.com/tai-khoan", false)]
    [InlineData("/\\evil.com", false)]
    [InlineData("\\evil", false)]
    [InlineData("/tai-khoan\\evil", false)]
    [InlineData("javascript:alert(1)", false)]
    [InlineData("/tai-khoan\r\nSet-Cookie: a=1", false)]
    [InlineData("/tai-khoan\0", false)]
    public void IsSafeRelativeReturnUrlBlocksOpenRedirectsAndControlCharacters(string url, bool expected)
    {
        Assert.Equal(expected, CustomerAccountRules.IsSafeRelativeReturnUrl(url));
        Assert.False(CustomerAccountRules.IsSafeRelativeReturnUrl(null));
        Assert.False(CustomerAccountRules.IsSafeRelativeReturnUrl("/" + new string('a', CustomerAccountRules.MaxReturnUrlLength)));
    }

    [Fact]
    public void EmailHashAndOpaqueGeneratorsProduceSafeNonDeterministicTokensAndStableHash()
    {
        var hash1 = CustomerAccountRules.ComputeEmailHash("  Khach@Example.Invalid ");
        var hash2 = CustomerAccountRules.ComputeEmailHash("khach@example.invalid");
        Assert.Equal(hash1, hash2);
        Assert.Equal(64, hash1.Length);
        Assert.DoesNotContain("khach", hash1, StringComparison.OrdinalIgnoreCase);

        var stamp1 = CustomerAccountRules.GenerateSecurityStamp();
        var stamp2 = CustomerAccountRules.GenerateSecurityStamp();
        Assert.NotEqual(stamp1, stamp2);
        Assert.True(stamp1.Length >= 32);
        Assert.DoesNotContain("+", stamp1, StringComparison.Ordinal);
        Assert.DoesNotContain("/", stamp1, StringComparison.Ordinal);
        Assert.DoesNotContain("=", stamp1, StringComparison.Ordinal);

        var token1 = CustomerAccountRules.GenerateOpaqueToken();
        var token2 = CustomerAccountRules.GenerateOpaqueToken();
        Assert.NotEqual(token1, token2);
    }

    [Fact]
    public void AddressVisibilityEnforcesBrIam04MicrosecondBoundaryAndHistoryUnlock()
    {
        var accountCreatedAt = new DateTime(2026, 12, 5, 10, 0, 0, DateTimeKind.Utc).AddTicks(1234); // 123.4 us -> truncates to 123 us
        var olderAddress = accountCreatedAt.AddSeconds(-1);
        var exactSameMicrosecond = new DateTime(2026, 12, 5, 10, 0, 0, DateTimeKind.Utc).AddTicks(1230);
        var newerAddress = accountCreatedAt.AddSeconds(1);

        Assert.False(CustomerAccountRules.IsAddressVisibleToAccount(olderAddress, accountCreatedAt, null));
        Assert.True(CustomerAccountRules.IsAddressVisibleToAccount(exactSameMicrosecond, accountCreatedAt, null));
        Assert.True(CustomerAccountRules.IsAddressVisibleToAccount(newerAddress, accountCreatedAt, null));

        // Once unlocked, even legacy addresses become visible.
        Assert.True(CustomerAccountRules.IsAddressVisibleToAccount(olderAddress, accountCreatedAt, accountCreatedAt.AddHours(1)));
    }

    [Fact]
    public void AccountValidatorsRejectMalformedPhonePasswordEmailNoteAndAcceptValidInputs()
    {
        var registerValidator = new RegisterCustomerAccountValidator();
        Assert.True(registerValidator.Validate(new RegisterCustomerAccount("0901234567", "Nguyễn Minh Quân", "MatKhau123", "quan@example.invalid", null)).IsValid);
        Assert.True(registerValidator.Validate(new RegisterCustomerAccount("+84901234567", "Nguyễn Minh Quân", "MatKhau123", null, null)).IsValid);
        Assert.False(registerValidator.Validate(new RegisterCustomerAccount("0123456789", "Nguyễn Minh Quân", "MatKhau123", null, null)).IsValid);
        Assert.False(registerValidator.Validate(new RegisterCustomerAccount("0901234567", "A", "MatKhau123", null, null)).IsValid);
        Assert.False(registerValidator.Validate(new RegisterCustomerAccount("0901234567", "Nguyễn Minh Quân", "short7", null, null)).IsValid);
        Assert.False(registerValidator.Validate(new RegisterCustomerAccount("0901234567", "Nguyễn Minh Quân", "MatKhau123", "bad-email\r\n", null)).IsValid);

        var forgotValidator = new ForgotCustomerPasswordValidator();
        Assert.True(forgotValidator.Validate(new ForgotCustomerPassword("user@example.invalid")).IsValid);
        Assert.False(forgotValidator.Validate(new ForgotCustomerPassword("not-an-email")).IsValid);
        Assert.False(forgotValidator.Validate(new ForgotCustomerPassword("user@example.invalid\r\nBcc: evil@example.invalid")).IsValid);

        var resetValidator = new ResetCustomerPasswordValidator();
        Assert.True(resetValidator.Validate(new ResetCustomerPassword("CfDJ8_valid_token", "NewPass123")).IsValid);
        Assert.False(resetValidator.Validate(new ResetCustomerPassword("", "NewPass123")).IsValid);
        Assert.False(resetValidator.Validate(new ResetCustomerPassword("tok\nen", "NewPass123")).IsValid);
        Assert.False(resetValidator.Validate(new ResetCustomerPassword("CfDJ8_valid_token", "short")).IsValid);

        var changeValidator = new ChangeCustomerPasswordValidator();
        Assert.True(changeValidator.Validate(new ChangeCustomerPassword(Guid.CreateVersion7(), "OldPass123", "NewPass123")).IsValid);
        Assert.False(changeValidator.Validate(new ChangeCustomerPassword(Guid.CreateVersion7(), "", "NewPass123")).IsValid);
        Assert.False(changeValidator.Validate(new ChangeCustomerPassword(Guid.CreateVersion7(), "OldPass123", "1234567")).IsValid);

        var verifyPhoneValidator = new VerifyCustomerAccountPhoneValidator();
        Assert.True(verifyPhoneValidator.Validate(new VerifyCustomerAccountPhone(Guid.CreateVersion7(), "Xác minh qua Zalo", null)).IsValid);
        Assert.False(verifyPhoneValidator.Validate(new VerifyCustomerAccountPhone(Guid.CreateVersion7(), "ab", null)).IsValid);
        Assert.False(verifyPhoneValidator.Validate(new VerifyCustomerAccountPhone(Guid.CreateVersion7(), new string('x', 501), null)).IsValid);

        var listOrdersValidator = new ListAccountOrdersValidator();
        Assert.True(listOrdersValidator.Validate(new ListAccountOrders(Guid.CreateVersion7(), 1, 20)).IsValid);
        Assert.False(listOrdersValidator.Validate(new ListAccountOrders(Guid.CreateVersion7(), 0, 20)).IsValid);
        Assert.False(listOrdersValidator.Validate(new ListAccountOrders(Guid.CreateVersion7(), 1, 101)).IsValid);
    }

    [Fact]
    public void AccountEmailTemplatesRenderPasswordResetAndVerificationWithSafeLinksAndZeroPiiOrRawSecrets()
    {
        const string protectedToken = "CfDJ8_Ciphertext+With/Special=Chars";

        var reset = NotificationTemplates.RenderCustomerAccountEmail(
            NotificationTemplateNames.AccountPasswordReset,
            protectedToken,
            "https://trahien.example.test/");

        Assert.Contains("Đặt lại mật khẩu", reset.Subject, StringComparison.Ordinal);
        Assert.Contains("30 phút", reset.PlainText, StringComparison.Ordinal);
        Assert.Contains("https://trahien.example.test/tai-khoan/dat-lai-mat-khau?token=CfDJ8_Ciphertext%2BWith%2FSpecial%3DChars", reset.PlainText, StringComparison.Ordinal);
        Assert.Contains("https://trahien.example.test/tai-khoan/dat-lai-mat-khau?token=CfDJ8_Ciphertext%2BWith%2FSpecial%3DChars", reset.Html, StringComparison.Ordinal);

        var verify = NotificationTemplates.RenderCustomerAccountEmail(
            NotificationTemplateNames.AccountEmailVerification,
            protectedToken,
            "https://trahien.example.test");

        Assert.Contains("Xác minh địa chỉ email", verify.Subject, StringComparison.Ordinal);
        Assert.Contains("24 giờ", verify.PlainText, StringComparison.Ordinal);
        Assert.Contains("https://trahien.example.test/tai-khoan/xac-minh-email?token=CfDJ8_Ciphertext%2BWith%2FSpecial%3DChars", verify.PlainText, StringComparison.Ordinal);
        Assert.Contains("https://trahien.example.test/tai-khoan/xac-minh-email?token=CfDJ8_Ciphertext%2BWith%2FSpecial%3DChars", verify.Html, StringComparison.Ordinal);

        // Unsafe storeBaseUrl must never render a javascript: or credential-bearing href.
        var unsafeBase = NotificationTemplates.RenderCustomerAccountEmail(
            NotificationTemplateNames.AccountPasswordReset,
            protectedToken,
            "javascript:alert(1)");
        Assert.DoesNotContain("javascript:", unsafeBase.Html, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("href=", unsafeBase.Html, StringComparison.OrdinalIgnoreCase);

        // Control chars in token or unknown template fail closed.
        Assert.Throws<NotificationDeliveryException>(() =>
            NotificationTemplates.RenderCustomerAccountEmail(NotificationTemplateNames.AccountPasswordReset, "bad\r\ntoken", "https://trahien.example.test"));
        Assert.Throws<NotificationDeliveryException>(() =>
            NotificationTemplates.RenderCustomerAccountEmail("unknown_template", protectedToken, "https://trahien.example.test"));

        // Payload model check: CustomerAccountDelivery stores only AccountId + ProtectedToken (zero email, phone, passwordHash, securityStamp).
        var accountId = Guid.CreateVersion7();
        var serialized = NotificationDeliveryPayload.Serialize(new NotificationDeliveryPayload(
            Channel: NotificationChannels.Email,
            Template: NotificationTemplateNames.AccountPasswordReset,
            RefType: NotificationRefTypes.CustomerAccount,
            RefId: Guid.CreateVersion7(),
            RecipientHash: NotificationContracts.HashRecipient("secret@example.invalid"),
            Subject: null,
            TextBody: "",
            HtmlBody: null,
            CustomerOrder: null,
            CustomerAccount: new CustomerAccountDelivery(accountId, protectedToken)));

        Assert.DoesNotContain("secret@example.invalid", serialized, StringComparison.OrdinalIgnoreCase);
        Assert.True(NotificationDeliveryPayload.TryParse(serialized, out var parsed));
        Assert.NotNull(parsed.CustomerAccount);
        Assert.Equal(accountId, parsed.CustomerAccount.AccountId);
        Assert.Equal(protectedToken, parsed.CustomerAccount.ProtectedToken);
    }

    [Fact]
    public void AccountConsentMatrixRulesAndWithdrawNoteAreCanonicalAndDeterministic()
    {
        Assert.Equal(["zalo_personal", "email", "sms", "zalo_oa"], CustomerAccountRules.AccountConsentChannels);
        Assert.Equal(["marketing_new_products", "marketing_promotions"], CustomerAccountRules.AccountConsentPurposes);
        Assert.Equal(8, CustomerAccountRules.MaxAccountConsentMatrixSize);

        foreach (var ch in CustomerAccountRules.AccountConsentChannels)
        {
            Assert.True(CustomerAccountRules.IsValidAccountConsentChannel(ch));
        }

        Assert.False(CustomerAccountRules.IsValidAccountConsentChannel("phone"));
        Assert.False(CustomerAccountRules.IsValidAccountConsentChannel("facebook"));
        Assert.False(CustomerAccountRules.IsValidAccountConsentChannel("ZALO_PERSONAL"));
        Assert.False(CustomerAccountRules.IsValidAccountConsentChannel(null));

        foreach (var purpose in CustomerAccountRules.AccountConsentPurposes)
        {
            Assert.True(CustomerAccountRules.IsValidAccountConsentPurpose(purpose));
        }

        Assert.False(CustomerAccountRules.IsValidAccountConsentPurpose("customer_care"));
        Assert.False(CustomerAccountRules.IsValidAccountConsentPurpose(""));
        Assert.False(CustomerAccountRules.IsValidAccountConsentPurpose(null));

        var note = CustomerAccountRules.BuildWithdrawConsentNote(
        [
            ("zalo_personal", "marketing_new_products"),
            ("email", "marketing_promotions"),
            ("zalo_personal", "marketing_new_products")
        ]);
        Assert.Equal("account_settings:email:marketing_promotions,zalo_personal:marketing_new_products", note);
        Assert.Throws<ArgumentException>(() => CustomerAccountRules.BuildWithdrawConsentNote([]));
    }

    [Fact]
    public void UpdateAccountConsentsValidatorEnforcesMatrixBoundsPairsAndUniqueness()
    {
        var validator = new UpdateAccountConsentsValidator();
        var accountId = Guid.CreateVersion7();

        var fullMatrix = CustomerAccountRules.AccountConsentChannels
            .SelectMany(ch => CustomerAccountRules.AccountConsentPurposes.Select(p => new AccountConsentPreferenceUpdate(ch, p, true)))
            .ToArray();
        Assert.True(validator.Validate(new UpdateAccountConsents(accountId, fullMatrix)).IsValid);
        Assert.True(validator.Validate(new UpdateAccountConsents(accountId, [new("zalo_personal", "marketing_new_products", false)])).IsValid);

        // Empty list rejected
        Assert.False(validator.Validate(new UpdateAccountConsents(accountId, [])).IsValid);

        // Unsupported channel or purpose rejected
        Assert.False(validator.Validate(new UpdateAccountConsents(accountId, [new("phone", "marketing_new_products", true)])).IsValid);
        Assert.False(validator.Validate(new UpdateAccountConsents(accountId, [new("zalo_personal", "customer_care", true)])).IsValid);

        // Duplicate pairs rejected
        Assert.False(validator.Validate(new UpdateAccountConsents(accountId,
        [
            new("email", "marketing_promotions", true),
            new("email", "marketing_promotions", false)
        ])).IsValid);

        // Exceeding matrix size rejected
        var nineItems = fullMatrix.Append(new AccountConsentPreferenceUpdate("email", "marketing_promotions", false)).ToArray();
        Assert.False(validator.Validate(new UpdateAccountConsents(accountId, nineItems)).IsValid);
    }
}
