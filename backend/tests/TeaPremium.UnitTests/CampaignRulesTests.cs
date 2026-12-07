using TeaPremium.Domain.Marketing;

namespace TeaPremium.UnitTests;

public sealed class CampaignRulesTests
{
    [Theory]
    [InlineData("am-tu-sa-2026", true)]
    [InlineData("abc", true)]
    [InlineData("ab", false)]
    [InlineData("UPPER-CASE", false)]
    [InlineData("has space", false)]
    [InlineData("special_char", false)]
    [InlineData("", false)]
    public void CodeValidationMatchesDatabaseConstraint(string code, bool expected)
        => Assert.Equal(expected, CampaignRules.IsValidCode(code));

    [Theory]
    [InlineData("draft", "draft", true)]
    [InlineData("draft", "active", true)]
    [InlineData("draft", "cancelled", true)]
    [InlineData("draft", "completed", false)]
    [InlineData("active", "active", true)]
    [InlineData("active", "completed", true)]
    [InlineData("active", "cancelled", true)]
    [InlineData("active", "draft", false)]
    [InlineData("completed", "draft", false)]
    [InlineData("completed", "active", false)]
    [InlineData("completed", "cancelled", false)]
    [InlineData("cancelled", "draft", false)]
    [InlineData("cancelled", "active", false)]
    [InlineData("cancelled", "completed", false)]
    public void GapP512StateMachineEnforcesStrictTransitionsAndTerminalStates(string current, string next, bool allowed)
    {
        Assert.Equal(allowed, CampaignRules.CanTransitionStatus(current, next));
        Assert.Equal(current is "completed" or "cancelled", CampaignRules.IsTerminalStatus(current));
        Assert.Equal(current is "draft" or "active", CampaignRules.CanAddRecipientsOrModifyProducts(current));
    }

    [Fact]
    public void GapP512DatesAndLandingPathEnforceBoundsAndOpenRedirectDefense()
    {
        var start = new DateTimeOffset(2026, 12, 10, 0, 0, 0, TimeSpan.Zero);
        Assert.True(CampaignRules.AreDatesValid(null, null));
        Assert.True(CampaignRules.AreDatesValid(start, null));
        Assert.True(CampaignRules.AreDatesValid(null, start));
        Assert.True(CampaignRules.AreDatesValid(start, start));
        Assert.True(CampaignRules.AreDatesValid(start, start.AddDays(1)));
        Assert.False(CampaignRules.AreDatesValid(start, start.AddSeconds(-1)));

        Assert.True(CampaignRules.TryNormalizeLandingPath(null, out var nullPath) && nullPath is null);
        Assert.True(CampaignRules.TryNormalizeLandingPath("  /san-pham/am-tu-sa  ", out var okPath) && okPath == "/san-pham/am-tu-sa");
        Assert.False(CampaignRules.TryNormalizeLandingPath("https://evil.example", out _));
        Assert.False(CampaignRules.TryNormalizeLandingPath("//evil.example", out _));
        Assert.False(CampaignRules.TryNormalizeLandingPath("/../secret", out _));
    }

    [Fact]
    public void BrMkt01BrCrm09AcP501ConsentGateAndExclusionPriorityWorkCorrectly()
    {
        var empty = new Dictionary<(string, string), string>();
        var zaloNewGranted = new Dictionary<(string, string), string>
        {
            [("zalo_personal", "marketing_new_products")] = "granted"
        };
        var zaloNewRevoked = new Dictionary<(string, string), string>
        {
            [("zalo_personal", "marketing_new_products")] = "revoked"
        };
        var zaloPromoGranted = new Dictionary<(string, string), string>
        {
            [("zalo_personal", "marketing_promotions")] = "granted"
        };

        // new_arrival: requires granted marketing_new_products on exact channel.
        Assert.Null(CampaignRules.EvaluateRecipientExclusionReason(
            "new_arrival", "zalo_personal", "active", false, false, "+84901234567", null, null, zaloNewGranted, false, false));
        Assert.Equal("no_consent", CampaignRules.EvaluateRecipientExclusionReason(
            "new_arrival", "zalo_personal", "active", false, false, "+84901234567", null, null, empty, false, false));
        Assert.Equal("no_consent", CampaignRules.EvaluateRecipientExclusionReason(
            "new_arrival", "zalo_personal", "active", false, false, "+84901234567", null, null, zaloNewRevoked, false, false));
        Assert.Equal("no_consent", CampaignRules.EvaluateRecipientExclusionReason(
            "new_arrival", "zalo_personal", "active", false, false, "+84901234567", null, null, zaloPromoGranted, false, false));

        // promotion: requires granted marketing_promotions.
        Assert.Null(CampaignRules.EvaluateRecipientExclusionReason(
            "promotion", "zalo_personal", "active", false, false, "+84901234567", null, null, zaloPromoGranted, false, false));
        Assert.Equal("no_consent", CampaignRules.EvaluateRecipientExclusionReason(
            "promotion", "zalo_personal", "active", false, false, "+84901234567", null, null, zaloNewGranted, false, false));

        // care: allows active without consent, blocks 180-day cooldown and explicit opt-out.
        Assert.Null(CampaignRules.EvaluateRecipientExclusionReason(
            "care", "zalo_personal", "active", false, false, "+84901234567", null, null, empty, false, false));
        Assert.Equal("care_cooldown_180d", CampaignRules.EvaluateRecipientExclusionReason(
            "care", "zalo_personal", "active", false, false, "+84901234567", null, null, empty, true, false));
        Assert.Equal("no_consent", CampaignRules.EvaluateRecipientExclusionReason(
            "care", "zalo_personal", "active", false, false, "+84901234567", null, null, zaloNewRevoked, false, false));

        // Priority checks: merged > erased > do_not_contact > already_in_campaign > missing_contact_channel > no_consent > recent_campaign_message.
        Assert.Equal("merged", CampaignRules.EvaluateRecipientExclusionReason(
            "new_arrival", "zalo_personal", "erased", true, true, null, null, null, empty, true, true));
        Assert.Equal("erased", CampaignRules.EvaluateRecipientExclusionReason(
            "new_arrival", "zalo_personal", "erased", false, true, null, null, null, empty, true, true));
        Assert.Equal("do_not_contact", CampaignRules.EvaluateRecipientExclusionReason(
            "new_arrival", "zalo_personal", "do_not_contact", false, false, "+84901234567", null, null, zaloNewGranted, false, false));
        Assert.Equal("already_in_campaign", CampaignRules.EvaluateRecipientExclusionReason(
            "new_arrival", "zalo_personal", "active", false, true, "+84901234567", null, null, zaloNewGranted, false, false));
        Assert.Equal("missing_contact_channel", CampaignRules.EvaluateRecipientExclusionReason(
            "email", "email", "active", false, false, "+84901234567", "Zalo", null, empty, false, false));
        Assert.Equal("recent_campaign_message", CampaignRules.EvaluateRecipientExclusionReason(
            "new_arrival", "zalo_personal", "active", false, false, "+84901234567", null, null, zaloNewGranted, false, true));
    }

    [Theory]
    [InlineData("sent", "sent", true)]
    [InlineData("sent", "selected", true)]
    [InlineData("sent", "skipped", true)]
    [InlineData("selected", "sent", false)]
    [InlineData("selected", "selected", true)]
    [InlineData("selected", "skipped", true)]
    [InlineData("skipped", "sent", false)]
    [InlineData("skipped", "selected", false)]
    [InlineData("skipped", "skipped", true)]
    public void GapP507G17MergePriorityPrefersSentOverSelectedOverSkippedWithTargetTieBreak(
        string targetStatus,
        string sourceStatus,
        bool targetWins)
        => Assert.Equal(targetWins, CampaignRules.TargetRecipientWinsOnMerge(targetStatus, sourceStatus));

    [Fact]
    public void P503GapP501RenderMessageTemplateIsSinglePassNonRecursiveAgainstInjection()
    {
        // Customer name contains "{link}" and "{san_pham}"; product name contains "{ten}" and "{link}".
        // 1-pass rendering must NEVER re-expand placeholders injected through values.
        const string template = "Chào {ten}, Trà Hiên vừa về {san_pham}. Xem tại {link} (kính gửi {ten}) — {unknown}";
        var rendered = CampaignRules.RenderMessageTemplate(
            template,
            "Anh {link} {san_pham}",
            "https://shop.trahien.vn/r/AbCd1234",
            ["Ấm {ten}", "Trà {link}"]);

        Assert.Equal(
            "Chào Anh {link} {san_pham}, Trà Hiên vừa về Ấm {ten}, Trà {link}. Xem tại https://shop.trahien.vn/r/AbCd1234 (kính gửi Anh {link} {san_pham}) — {unknown}",
            rendered);

        Assert.Equal(string.Empty, CampaignRules.RenderMessageTemplate(null, "An", "https://shop.trahien.vn/r/A1B2C3D4", ["Ấm"]));
        Assert.Equal(string.Empty, CampaignRules.RenderMessageTemplate("   ", "An", "https://shop.trahien.vn/r/A1B2C3D4", ["Ấm"]));
        Assert.Equal(
            "Chào An, xem  tại https://shop.trahien.vn/r/A1B2C3D4",
            CampaignRules.RenderMessageTemplate("Chào {ten}, xem {san_pham} tại {link}", " An ", "https://shop.trahien.vn/r/A1B2C3D4", []));
    }

    [Theory]
    [InlineData("+84901234567", "https://zalo.me/0901234567")]
    [InlineData("+84381234567", "https://zalo.me/0381234567")]
    [InlineData("0901 234 567", "https://zalo.me/0901234567")]
    [InlineData("84791234567", "https://zalo.me/0791234567")]
    [InlineData(null, null)]
    [InlineData("", null)]
    [InlineData("   ", null)]
    [InlineData("+84000000000", null)]
    [InlineData("+842812345678", null)]
    [InlineData("+14155551234", null)]
    [InlineData("090123456", null)]
    [InlineData("javascript:alert(1)", null)]
    public void P503GapP501BuildZaloUrlEmitsNormalizedLinkOnlyForValidVietnameseMobilePhones(string? rawPhone, string? expectedUrl)
        => Assert.Equal(expectedUrl, CampaignRules.BuildZaloUrl(rawPhone));

    [Fact]
    public void P503SkipReasonInteractionContentChannelMappingAndActiveStatusRulesWorkCorrectly()
    {
        Assert.True(CampaignRules.CanSendOrSkipInCampaignStatus("active"));
        Assert.False(CampaignRules.CanSendOrSkipInCampaignStatus("draft"));
        Assert.False(CampaignRules.CanSendOrSkipInCampaignStatus("completed"));
        Assert.False(CampaignRules.CanSendOrSkipInCampaignStatus("cancelled"));

        Assert.True(CampaignRules.TryNormalizeSkipReason("  Khách đã rút đồng ý  ", out var reason) && reason == "Khách đã rút đồng ý");
        Assert.False(CampaignRules.TryNormalizeSkipReason(null, out _));
        Assert.False(CampaignRules.TryNormalizeSkipReason("   ", out _));
        Assert.False(CampaignRules.TryNormalizeSkipReason("bad\0reason", out _));
        Assert.True(CampaignRules.TryNormalizeSkipReason(new string('a', CampaignRules.MaxSkipReasonLength), out _));
        Assert.False(CampaignRules.TryNormalizeSkipReason(new string('a', CampaignRules.MaxSkipReasonLength + 1), out _));

        // Interaction content fallback & 4000-rune ceiling.
        var fallback = CampaignRules.BuildInteractionContent("", "tet-2026", "https://shop.trahien.vn/r/AbCd1234");
        Assert.Contains("tet-2026", fallback, StringComparison.Ordinal);
        Assert.Contains("https://shop.trahien.vn/r/AbCd1234", fallback, StringComparison.Ordinal);

        var oversized = new string('é', 4500);
        var clamped = CampaignRules.BuildInteractionContent(oversized, "tet-2026", "https://shop.trahien.vn/r/AbCd1234");
        Assert.Equal(4000, clamped.EnumerateRunes().Count());

        // Interaction channel mapping stays strictly inside crm.interactions CHECK constraint.
        Assert.Equal("zalo_personal", CampaignRules.MapCampaignChannelToInteractionChannel("zalo_personal"));
        Assert.Equal("zalo_oa", CampaignRules.MapCampaignChannelToInteractionChannel("zalo_oa"));
        Assert.Equal("facebook", CampaignRules.MapCampaignChannelToInteractionChannel("facebook"));
        Assert.Equal("email", CampaignRules.MapCampaignChannelToInteractionChannel("email"));
        Assert.Equal("in_person", CampaignRules.MapCampaignChannelToInteractionChannel("offline"));
        Assert.Equal("other", CampaignRules.MapCampaignChannelToInteractionChannel("sms"));
        Assert.Equal("other", CampaignRules.MapCampaignChannelToInteractionChannel("google_ads"));
    }
}
