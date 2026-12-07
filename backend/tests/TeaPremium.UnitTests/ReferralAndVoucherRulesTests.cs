using TeaPremium.Application.Notifications;
using TeaPremium.Application.Orders;
using TeaPremium.Domain.Marketing;
using TeaPremium.Domain.Orders;
using TeaPremium.Domain.Pricing;

namespace TeaPremium.UnitTests;

[System.Diagnostics.CodeAnalysis.SuppressMessage("Naming", "CA1707", Justification = "Preserve required BR/FR/GAP identifiers in test names.")]
public sealed class ReferralAndVoucherRulesTests
{
    private static readonly DateTimeOffset Now = new(2026, 12, 10, 8, 0, 0, TimeSpan.Zero);

    [Fact]
    public void BR_MKT_06_GenerateRandomCodeUsesUnambiguousSixCharacterAlphabet()
    {
        var seen = new HashSet<string>(StringComparer.Ordinal);
        for (var i = 0; i < 64; i++)
        {
            var code = ReferralRules.GenerateRandomCode();
            Assert.Equal(ReferralRules.GeneratedCodeLength, code.Length);
            Assert.True(ReferralRules.IsValidCodeFormat(code));
            Assert.All(code, ch => Assert.Contains(ch, ReferralRules.CodeAlphabet));
            Assert.DoesNotContain('0', code);
            Assert.DoesNotContain('1', code);
            Assert.DoesNotContain('I', code);
            Assert.DoesNotContain('L', code);
            Assert.DoesNotContain('O', code);
            seen.Add(code);
        }

        Assert.True(seen.Count > 1);
        Assert.False(ReferralRules.IsValidCodeFormat("AB123"));
        Assert.False(ReferralRules.IsValidCodeFormat("abc123"));
        Assert.True(ReferralRules.IsValidCodeFormat("234ABC"));
    }

    [Fact]
    public void BR_MKT_05_SelfReferralDetectsCustomerIdContactPhoneAndReceiverPhone()
    {
        var referrerId = Guid.CreateVersion7();
        var otherId = Guid.CreateVersion7();

        Assert.True(ReferralRules.IsSelfReferral(referrerId, "+84901111111", referrerId, "+84902222222", "+84903333333", "+84904444444"));
        Assert.True(ReferralRules.IsSelfReferral(referrerId, "+84901111111", otherId, "+84901111111", "+84903333333", "+84904444444"));
        Assert.True(ReferralRules.IsSelfReferral(referrerId, "+84901111111", otherId, "+84902222222", "+84901111111", "+84904444444"));
        Assert.True(ReferralRules.IsSelfReferral(referrerId, "+84901111111", otherId, "+84902222222", "+84903333333", "+84901111111"));
        Assert.False(ReferralRules.IsSelfReferral(referrerId, "+84901111111", otherId, "+84902222222", "+84903333333", "+84904444444"));
        Assert.False(ReferralRules.IsSelfReferral(referrerId, null, otherId, null, "+84903333333", "+84904444444"));
    }

    [Fact]
    public void BR_MKT_05_RefereeEligibilityRejectsLegacyPriorDeliveredAndPriorReferral()
    {
        Assert.True(ReferralRules.IsEligibleReferee("web", hadLegacyPurchase: false, deliveredOrdersCount: 0, hasPriorReferral: false));
        Assert.False(ReferralRules.IsEligibleReferee("legacy_import", hadLegacyPurchase: false, deliveredOrdersCount: 0, hasPriorReferral: false));
        Assert.False(ReferralRules.IsEligibleReferee("web", hadLegacyPurchase: true, deliveredOrdersCount: 0, hasPriorReferral: false));
        Assert.False(ReferralRules.IsEligibleReferee("web", hadLegacyPurchase: false, deliveredOrdersCount: 1, hasPriorReferral: false));
        Assert.False(ReferralRules.IsEligibleReferee("web", hadLegacyPurchase: false, deliveredOrdersCount: 0, hasPriorReferral: true));
    }

    [Fact]
    public void BR_MKT_08_VietnamYearRangeRespectsUtcPlus7Boundary()
    {
        // 2026-12-31T16:59:59Z = 2026-12-31 23:59:59 VN -> year 2026
        var endOf2026Vn = new DateTimeOffset(2026, 12, 31, 16, 59, 59, TimeSpan.Zero);
        var (start2026, end2026) = ReferralRules.ComputeVietnamYearRangeUtc(endOf2026Vn);
        Assert.Equal(new DateTimeOffset(2025, 12, 31, 17, 0, 0, TimeSpan.Zero), start2026);
        Assert.Equal(new DateTimeOffset(2026, 12, 31, 17, 0, 0, TimeSpan.Zero), end2026);

        // 2026-12-31T17:00:00Z = 2027-01-01 00:00:00 VN -> year 2027
        var startOf2027Vn = new DateTimeOffset(2026, 12, 31, 17, 0, 0, TimeSpan.Zero);
        var (start2027, end2027) = ReferralRules.ComputeVietnamYearRangeUtc(startOf2027Vn);
        Assert.Equal(new DateTimeOffset(2026, 12, 31, 17, 0, 0, TimeSpan.Zero), start2027);
        Assert.Equal(new DateTimeOffset(2027, 12, 31, 17, 0, 0, TimeSpan.Zero), end2027);
    }

    [Fact]
    public void GAP_P5_09_FollowUpIsScheduledOneMonthAheadAndNameAbbreviationMasksPii()
    {
        var followUp = ReferralRules.ComputeFollowUpAtUtc(new DateTimeOffset(2026, 12, 15, 9, 30, 0, TimeSpan.Zero));
        Assert.Equal(new DateTimeOffset(2027, 1, 15, 9, 30, 0, TimeSpan.Zero), followUp);

        Assert.Equal("Nguyễn V. M.", ReferralRules.AbbreviateCustomerName("Nguyễn Văn Minh"));
        Assert.Equal("T.", ReferralRules.AbbreviateCustomerName("Trà"));
        Assert.Equal("Bạn bè", ReferralRules.AbbreviateCustomerName("   "));
    }

    [Fact]
    public void BR_MKT_05_CheckoutCalculatorEnforcesReferralPrecedenceAndDiscountCap()
    {
        var line = new CheckoutLineInput(
            Guid.CreateVersion7(), Guid.CreateVersion7(), "SKU-REF-1", "Ấm Tử Sa", null,
            true, true, 600_000L, [], false, 5, 1);
        var shipping = new ShippingRuleInput(30_000L, 1_000_000L);

        CheckoutCalculationResult Calc(ReferralDiscountInput input, CheckoutMode mode = CheckoutMode.WebPlaceOrder) =>
            CheckoutCalculator.Calculate(new(mode, Now, [line], new(Referral: input), shipping));

        Assert.Equal("referral_not_found", Calc(new("ABC234", false, false, true, false, 100_000L, 999_999L)).ErrorCode);
        Assert.Equal("referral_disabled", Calc(new("ABC234", true, false, true, false, 100_000L, 999_999L)).ErrorCode);
        Assert.Equal("referral_self_not_allowed", Calc(new("ABC234", true, true, true, false, 100_000L, 999_999L)).ErrorCode);
        Assert.Equal("referral_not_eligible", Calc(new("ABC234", true, true, false, false, 100_000L, 999_999L)).ErrorCode);
        Assert.Equal("referral_min_order", Calc(new("ABC234", true, true, false, true, 100_000L, 700_000L)).ErrorCode);
        Assert.Equal("referral_not_available", Calc(new("ABC234", true, true, false, true, 100_000L, 500_000L), CheckoutMode.AdminOrder).ErrorCode);

        var ok = Calc(new("ABC234", true, true, false, true, 100_000L, 500_000L));
        Assert.True(ok.IsSuccess);
        Assert.Equal(100_000L, ok.DiscountVnd);
        Assert.Equal("ABC234", ok.AppliedReferralCode);
        Assert.Equal(30_000L, ok.ShippingFeeVnd);
        Assert.Equal(530_000L, ok.TotalVnd);

        // Welcome discount capped at merchandise subtotal
        var capped = Calc(new("ABC234", true, true, false, true, 900_000L, 500_000L));
        Assert.True(capped.IsSuccess);
        Assert.Equal(600_000L, capped.DiscountVnd);
        Assert.Equal(30_000L, capped.TotalVnd);
    }

    [Fact]
    public void FR_PRC_03_VoucherRulesValidateCodePercentBoundsAndGeneratedRewardCode()
    {
        Assert.True(VoucherRules.IsValidCode("TET2026"));
        Assert.False(VoucherRules.IsValidCode("AB1"));
        Assert.False(VoucherRules.IsValidCode("bad-code"));
        Assert.True(VoucherRules.IsValidDiscountValue("percent", 50));
        Assert.False(VoucherRules.IsValidDiscountValue("percent", 51));
        Assert.False(VoucherRules.IsValidDiscountValue("percent", 0));
        Assert.True(VoucherRules.IsValidDiscountValue("fixed", 100_000L));
        Assert.False(VoucherRules.IsValidDiscountValue("fixed", 0L));

        var rewardCode = VoucherRules.GenerateReferralRewardCode();
        Assert.StartsWith("GT", rewardCode, StringComparison.Ordinal);
        Assert.Equal(10, rewardCode.Length);
        Assert.True(VoucherRules.IsValidCode(rewardCode));
    }

    [Fact]
    public void BR_PLT_03_ReferralRewardEmailRendersVietnameseContentWithoutPii()
    {
        var rendered = NotificationTemplates.RenderReferralRewardCustomer(
            "GT2345ABCD",
            "percent",
            15,
            200_000L,
            500_000L,
            new DateTimeOffset(2027, 3, 15, 10, 0, 0, TimeSpan.Zero),
            "https://shop.trahien.vn");

        Assert.Contains("GT2345ABCD", rendered.Subject, StringComparison.Ordinal);
        Assert.Contains("15%", rendered.PlainText, StringComparison.Ordinal);
        Assert.Contains("200.000 đ", rendered.PlainText, StringComparison.Ordinal);
        Assert.Contains("500.000 đ", rendered.PlainText, StringComparison.Ordinal);
        Assert.Contains("15/03/2027", rendered.PlainText, StringComparison.Ordinal);
        Assert.Contains("https://shop.trahien.vn/tai-khoan?tab=referral", rendered.Html, StringComparison.Ordinal);
    }

    [Fact]
    public void BR_MKT_05_CheckoutCustomerMutationLockIncludesReferralCode()
    {
        Assert.False(PlaceWebOrderHttpHandler.RequiresCustomerMutationLock(
            marketingConsent: false,
            customerAccountId: null,
            saveAddress: false,
            normalizedEmail: null,
            normalizedReferralCode: null));

        Assert.True(PlaceWebOrderHttpHandler.RequiresCustomerMutationLock(
            marketingConsent: false,
            customerAccountId: null,
            saveAddress: false,
            normalizedEmail: null,
            normalizedReferralCode: "ABC234"));

        Assert.True(PlaceWebOrderHttpHandler.RequiresCustomerMutationLock(
            marketingConsent: false,
            customerAccountId: Guid.CreateVersion7(),
            saveAddress: false,
            normalizedEmail: null,
            normalizedReferralCode: "ABC234"));

        Assert.False(PlaceWebOrderHttpHandler.RequiresCustomerMutationLock(
            marketingConsent: false,
            customerAccountId: null,
            saveAddress: true,
            normalizedEmail: null,
            normalizedReferralCode: null));

        Assert.True(PlaceWebOrderHttpHandler.RequiresCustomerMutationLock(
            marketingConsent: false,
            customerAccountId: Guid.CreateVersion7(),
            saveAddress: true,
            normalizedEmail: null,
            normalizedReferralCode: null));
    }
}
