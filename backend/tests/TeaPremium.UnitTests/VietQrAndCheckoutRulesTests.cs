using System.Globalization;
using System.Text;
using System.Text.Json;
using TeaPremium.Application.Orders;
using TeaPremium.Application.Payments;
using TeaPremium.Application.Settings;
using TeaPremium.Domain;
using TeaPremium.Domain.Orders;

namespace TeaPremium.UnitTests;

public sealed class VietQrAndCheckoutRulesTests
{
    [Fact]
    public void Crc16CcittFalseMatchesStandardTestVector()
    {
        var check = VietQrPayloadBuilder.ComputeCrc16Ccitt(Encoding.ASCII.GetBytes("123456789"));
        Assert.Equal((ushort)0x29B1, check);
    }

    [Fact]
    public void VietQrPayloadMatchesNapasEmvCoQribfttaStructureAndVerifiesCrc()
    {
        var payload = VietQrPayloadBuilder.Build(
            bankBin: "970436",
            accountNumber: "0123456789",
            amountVnd: 150_000L,
            transferContent: "TP261205A7K2");

        Assert.True(VietQrPayloadBuilder.VerifyCrc(payload));

        var tags = ParseTlv(payload);
        Assert.Equal("01", tags["00"]);
        Assert.Equal("12", tags["01"]);
        Assert.Equal("704", tags["53"]);
        Assert.Equal("150000", tags["54"]);
        Assert.Equal("VN", tags["58"]);
        Assert.Equal(4, tags["63"].Length);

        var merchantInfo = ParseTlv(tags["38"]);
        Assert.Equal("A000000727", merchantInfo["00"]);
        Assert.Equal("QRIBFTTA", merchantInfo["02"]);

        var beneficiary = ParseTlv(merchantInfo["01"]);
        Assert.Equal("970436", beneficiary["00"]);
        Assert.Equal("0123456789", beneficiary["01"]);

        var additional = ParseTlv(tags["62"]);
        Assert.Equal("TP261205A7K2", additional["08"]);

        // Tampering a single digit in the payload must invalidate CRC.
        var tampered = payload.Replace("150000", "150001", StringComparison.Ordinal);
        Assert.False(VietQrPayloadBuilder.VerifyCrc(tampered));
    }

    [Fact]
    public void VietQrEnforcesAccountNumberMaxNineteenCharsAndValidBin()
    {
        var maxAccount = new string('9', 19);
        var validPayload = VietQrPayloadBuilder.Build("970415", maxAccount, 50_000L, "TP261205BCDE");
        Assert.True(VietQrPayloadBuilder.VerifyCrc(validPayload));

        var tooLongAccount = new string('9', 20);
        var accountEx = Assert.Throws<DomainException>(() =>
            VietQrPayloadBuilder.Build("970415", tooLongAccount, 50_000L, "TP261205BCDE"));
        Assert.Equal("payment_method_unavailable", accountEx.Code);

        var binEx = Assert.Throws<DomainException>(() =>
            VietQrPayloadBuilder.Build("97041", "0123456789", 50_000L, "TP261205BCDE"));
        Assert.Equal("payment_method_unavailable", binEx.Code);

        var amountEx = Assert.Throws<DomainException>(() =>
            VietQrPayloadBuilder.Build("970415", "0123456789", 0L, "TP261205BCDE"));
        Assert.Equal("validation_failed", amountEx.Code);
    }

    [Fact]
    public void SettingsCatalogValidatesPaymentBankAccountNumberLengthUpToNineteen()
    {
        var validJson = """{"payment.bank":{"bin":"970436","bank_name":"Vietcombank","account_number":"1234567890123456789","account_name":"TRA HIEN"}}""";
        var invalidJson = """{"payment.bank":{"bin":"970436","bank_name":"Vietcombank","account_number":"12345678901234567890","account_name":"TRA HIEN"}}""";

        Assert.Empty(SettingsCatalog.Validate("payment", JsonSerializer.Deserialize<JsonElement>(validJson)));
        Assert.NotEmpty(SettingsCatalog.Validate("payment", JsonSerializer.Deserialize<JsonElement>(invalidJson)));
    }

    [Fact]
    public void PaymentBankConfigAndSettingsCatalogEnforceMaxLabelLengthOf200()
    {
        var exact200 = new string('A', PaymentBankConfig.MaxLabelLength);
        var over200 = new string('A', PaymentBankConfig.MaxLabelLength + 1);

        Assert.True(new PaymentBankConfig("970436", exact200, "0123456789", exact200).IsValid());
        Assert.False(new PaymentBankConfig("970436", over200, "0123456789", "TRA HIEN").IsValid());
        Assert.False(new PaymentBankConfig("970436", "Vietcombank", "0123456789", over200).IsValid());

        var validJson = JsonSerializer.Serialize(new Dictionary<string, object>
        {
            ["payment.bank"] = new { bin = "970436", bank_name = exact200, account_number = "0123456789", account_name = exact200 }
        });
        var invalidBankNameJson = JsonSerializer.Serialize(new Dictionary<string, object>
        {
            ["payment.bank"] = new { bin = "970436", bank_name = over200, account_number = "0123456789", account_name = "TRA HIEN" }
        });
        var invalidAccountNameJson = JsonSerializer.Serialize(new Dictionary<string, object>
        {
            ["payment.bank"] = new { bin = "970436", bank_name = "Vietcombank", account_number = "0123456789", account_name = over200 }
        });

        Assert.Empty(SettingsCatalog.Validate("payment", JsonSerializer.Deserialize<JsonElement>(validJson)));
        Assert.NotEmpty(SettingsCatalog.Validate("payment", JsonSerializer.Deserialize<JsonElement>(invalidBankNameJson)));
        Assert.NotEmpty(SettingsCatalog.Validate("payment", JsonSerializer.Deserialize<JsonElement>(invalidAccountNameJson)));
    }

    [Fact]
    public async Task PaymentProvidersReturnNullForCodAndZeroVndAndBuildValidInstructionsForPositiveBankTransfer()
    {
        var bankProvider = new ManualBankTransferPaymentProvider();
        var codProvider = new CodPaymentProvider();
        var resolver = new PaymentProviderResolver([bankProvider, codProvider]);
        var dueAt = new DateTimeOffset(2026, 12, 6, 8, 0, 0, TimeSpan.Zero);
        var bank = new PaymentBankConfig("970436", "Vietcombank", "0123456789", "TRA HIEN");

        Assert.Same(bankProvider, resolver.ResolveForOrderPaymentMethod(OrderPaymentMethod.BankTransfer));
        Assert.Same(codProvider, resolver.ResolveForOrderPaymentMethod(OrderPaymentMethod.Cod));

        // 0-VND order returns null instructions even without bank config.
        Assert.Null(bankProvider.BuildInstructions(new OrderPaymentContext("TP261205A7K2", 0L, dueAt, null)));
        Assert.Null(codProvider.BuildInstructions(new OrderPaymentContext("TP261205A7K2", 150_000L, null, bank)));

        var instructions = bankProvider.BuildInstructions(new OrderPaymentContext("TP261205A7K2", 150_000L, dueAt, bank));
        Assert.NotNull(instructions);
        Assert.Equal("Vietcombank", instructions.BankName);
        Assert.Equal("0123456789", instructions.AccountNumber);
        Assert.Equal("TRA HIEN", instructions.AccountName);
        Assert.Equal(150_000L, instructions.AmountVnd);
        Assert.Equal("TP261205A7K2", instructions.TransferContent);
        Assert.Equal(dueAt, instructions.DueAt);
        Assert.True(VietQrPayloadBuilder.VerifyCrc(instructions.VietQrPayload));

        await Assert.ThrowsAsync<NotSupportedException>(() =>
            bankProvider.HandleWebhookAsync(new PaymentWebhookPayload("manual_bank_transfer", "{}", new Dictionary<string, string>()), CancellationToken.None));
        await Assert.ThrowsAsync<NotSupportedException>(() =>
            codProvider.HandleWebhookAsync(new PaymentWebhookPayload("cod", "{}", new Dictionary<string, string>()), CancellationToken.None));
    }

    [Fact]
    public void CheckoutUtmAllowlistsFourAsciiKeysSanitizesInjectionAndResolvesAcquisitionSource()
    {
        // Unknown keys, SQL/XSS injection, control chars and non-ASCII are dropped or stripped.
        var maliciousCookie = """
            {
              "utm_source": "Google<script>alert(1)</script>",
              "utm_medium": "CPC; DROP TABLE sales.orders--",
              "utm_campaign": "Tet_2026\r\nInjected",
              "referrer_host": "https://www.google.com.vn/search?q=am+tu+sa",
              "utm_content": "should_be_dropped",
              "email": "leak@example.invalid",
              "__proto__": "polluted"
            }
            """;

        var parsed = CheckoutUtmData.ParseCookie(maliciousCookie);
        Assert.Equal("googlescriptalert1script", parsed.UtmSource);
        Assert.Equal("cpcdroptablesales.orders--", parsed.UtmMedium);
        Assert.Equal("tet_2026injected", parsed.UtmCampaign);
        Assert.Equal("www.google.com.vn", parsed.ReferrerHost);

        var json = parsed.ToCanonicalJson();
        Assert.NotNull(json);
        Assert.DoesNotContain("utm_content", json, StringComparison.Ordinal);
        Assert.DoesNotContain("email", json, StringComparison.Ordinal);
        Assert.DoesNotContain("__proto__", json, StringComparison.Ordinal);
        Assert.DoesNotContain('<', json);
        Assert.DoesNotContain(';', json);

        // URL-encoded valid Google Ads cookie -> google_ads.
        var encoded = Uri.EscapeDataString("""{"utm_source":"Google","utm_medium":"cpc","utm_campaign":"winter_2026"}""");
        var googleAds = CheckoutUtmData.ParseCookie(encoded);
        Assert.Equal(OrderAcquisitionSource.GoogleAds, googleAds.ResolveAcquisitionSource());
        Assert.Equal(OrderAcquisitionSource.Referral, googleAds.ResolveAcquisitionSource("REF999"));

        // Facebook UTM -> facebook.
        var fb = CheckoutUtmData.ParseCookie("""{"utm_source":"Facebook","utm_medium":"social"}""");
        Assert.Equal(OrderAcquisitionSource.Facebook, fb.ResolveAcquisitionSource());

        // Google organic referrer_host -> google_organic.
        var organic = CheckoutUtmData.ParseCookie("""{"referrer_host":"www.google.com.vn"}""");
        Assert.Equal(OrderAcquisitionSource.GoogleOrganic, organic.ResolveAcquisitionSource());

        // Malformed / oversized cookies -> Empty -> direct.
        Assert.Equal(CheckoutUtmData.Empty, CheckoutUtmData.ParseCookie("not-json"));
        Assert.Equal(CheckoutUtmData.Empty, CheckoutUtmData.ParseCookie(new string('a', CheckoutUtmData.MaxRawCookieLength + 1)));
        Assert.Equal(OrderAcquisitionSource.Direct, CheckoutUtmData.Empty.ResolveAcquisitionSource());
    }

    [Fact]
    public void DiscountAndReferralMutualExclusionAndPlaceholderFollowG10()
    {
        var both = CheckoutCalculator.Calculate(new CheckoutCalculationInput(
            CheckoutMode.WebQuote,
            new DateTimeOffset(2026, 12, 5, 8, 0, 0, TimeSpan.Zero),
            [],
            new CheckoutDiscountInput(
                Voucher: new VoucherDiscountInput("TEA10", null, null, 0),
                ReferralCode: "REF123"),
            new ShippingRuleInput(30_000L, 1_000_000L)));
        Assert.False(both.IsSuccess);
        Assert.Equal("validation_failed", both.ErrorCode);

        var referralOnly = CheckoutCalculator.Calculate(new CheckoutCalculationInput(
            CheckoutMode.WebQuote,
            new DateTimeOffset(2026, 12, 5, 8, 0, 0, TimeSpan.Zero),
            [],
            new CheckoutDiscountInput(Referral: new("REF123", false, false, false, true, 100_000L, 500_000L)),
            new ShippingRuleInput(30_000L, 1_000_000L)));
        Assert.False(referralOnly.IsSuccess);
        Assert.Equal("referral_not_found", referralOnly.ErrorCode);
    }

    private static Dictionary<string, string> ParseTlv(string input)
    {
        var result = new Dictionary<string, string>(StringComparer.Ordinal);
        var pos = 0;
        while (pos < input.Length)
        {
            Assert.True(pos + 4 <= input.Length, $"Truncated TLV header at {pos}");
            var tag = input.Substring(pos, 2);
            var len = int.Parse(input.AsSpan(pos + 2, 2), CultureInfo.InvariantCulture);
            Assert.True(pos + 4 + len <= input.Length, $"Truncated TLV value for tag {tag}");
            result[tag] = input.Substring(pos + 4, len);
            pos += 4 + len;
        }

        return result;
    }
}
