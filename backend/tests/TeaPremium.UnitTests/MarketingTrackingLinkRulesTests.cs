using TeaPremium.Application.Retention;
using TeaPremium.Domain.Marketing;
using TeaPremium.Domain.Orders;

namespace TeaPremium.UnitTests;

public sealed class MarketingTrackingLinkRulesTests
{
    [Theory]
    [InlineData("/", true)]
    [InlineData("/san-pham/am-tu-sa", true)]
    [InlineData("/danh-muc/am?page=2&sort=newest", true)]
    [InlineData("/kien-thuc/tra-dao#phan-1", true)]
    [InlineData("", false)]
    [InlineData(" ", false)]
    [InlineData("san-pham/am-tu-sa", false)]
    [InlineData("//evil.example/phish", false)]
    [InlineData("https://evil.example/phish", false)]
    [InlineData("http://evil.example/phish", false)]
    [InlineData("javascript:alert(1)", false)]
    [InlineData("/\\evil.example", false)]
    [InlineData("/san-pham/../admin", false)]
    [InlineData("/san-pham/./am", false)]
    [InlineData("/san-pham/am tu sa", false)]
    [InlineData("/san-pham/am\r\nSet-Cookie:evil=1", false)]
    public void IsSafeInternalRedirectPathDefendsAgainstOpenRedirect(string path, bool expected)
        => Assert.Equal(expected, TrackingLinkRules.IsSafeInternalRedirectPath(path));

    [Fact]
    public void IsSafeInternalRedirectPathRejectsOverlongPaths()
        => Assert.False(TrackingLinkRules.IsSafeInternalRedirectPath("/" + new string('a', TrackingLinkRules.MaxTargetPathLength)));

    [Theory]
    [InlineData("AbCd1234", true)]
    [InlineData("123456", true)]
    [InlineData("AbCdEf123456", true)]
    [InlineData("short", false)]
    [InlineData("TooLongCode13", false)]
    [InlineData("bad-code", false)]
    [InlineData("bad_code", false)]
    [InlineData("bad/code", false)]
    public void IsValidCodeEnforcesBase62Length6To12(string code, bool expected)
        => Assert.Equal(expected, TrackingLinkRules.IsValidCode(code));

    [Fact]
    public void GenerateCodeProducesValidRandomBase62Codes()
    {
        var codes = Enumerable.Range(0, 64).Select(_ => TrackingLinkRules.GenerateCode()).ToArray();
        Assert.All(codes, code =>
        {
            Assert.Equal(TrackingLinkRules.DefaultCodeLength, code.Length);
            Assert.True(TrackingLinkRules.IsValidCode(code));
        });
        Assert.Equal(64, codes.Distinct(StringComparer.Ordinal).Count());
    }

    [Theory]
    [InlineData("Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)", true)]
    [InlineData("Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)", true)]
    [InlineData("facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)", true)]
    [InlineData("ZaloPreview/1.0", true)]
    [InlineData("Mozilla/5.0 (compatible; ZaloPreview/1.0; +https://zalo.me)", true)]
    [InlineData("ZaloPC-LinkPreview", true)]
    [InlineData("ZaloBot/1.0", true)]
    [InlineData("ZaloCrawler/1.0", true)]
    [InlineData("Zalo/1.0", true)]
    [InlineData("Zalo/24.08", true)]
    [InlineData("TelegramBot (like TwitterBot)", true)]
    [InlineData("curl/8.5.0", true)]
    [InlineData("python-requests/2.32.3", true)]
    [InlineData("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 HeadlessChrome/131.0.0.0 Safari/537.36", true)]
    [InlineData("Mozilla/5.0 (Linux; Android 11) Chrome-Lighthouse", true)]
    [InlineData("Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Zalo/24.08 ZaloTheme/light", false)]
    [InlineData("Zalo/24.08 (iPhone; iOS 17.5)", false)]
    [InlineData("Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/AP2A.240805.005; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/128.0.6613.88 Mobile Safari/537.36 Zalo/24.08 ZaloTheme/dark", false)]
    [InlineData("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36", false)]
    [InlineData("Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Mobile/15E148 Safari/604.1", false)]
    [InlineData(null, false)]
    [InlineData("", false)]
    public void BotUserAgentDetectorClassifiesBotsAndHumansAccurately(string? userAgent, bool expectedBot)
        => Assert.Equal(expectedBot, BotUserAgentDetector.IsBot(userAgent));

    [Fact]
    public void AttributionCookieParserValidates30DayWindowAndRejectsMalformedOrExpired()
    {
        var now = new DateTimeOffset(2026, 12, 7, 10, 0, 0, TimeSpan.Zero);
        var validRaw = """{"link_code":"ZaloTp01","clicked_at":"2026-11-15T10:00:00Z"}""";
        var parsed = AttributionCookieData.ParseAttrCookie(validRaw, now);
        Assert.NotNull(parsed);
        Assert.Equal("ZaloTp01", parsed.LinkCode);

        var urlEncoded = Uri.EscapeDataString(validRaw);
        Assert.Equal(parsed, AttributionCookieData.ParseAttrCookie(urlEncoded, now));

        var expiredRaw = """{"link_code":"ZaloTp01","clicked_at":"2026-11-01T10:00:00Z"}""";
        Assert.Null(AttributionCookieData.ParseAttrCookie(expiredRaw, now));

        var futureRaw = """{"link_code":"ZaloTp01","clicked_at":"2026-12-07T12:00:00Z"}""";
        Assert.Null(AttributionCookieData.ParseAttrCookie(futureRaw, now));

        var badCodeRaw = """{"link_code":"../bad","clicked_at":"2026-12-07T09:00:00Z"}""";
        Assert.Null(AttributionCookieData.ParseAttrCookie(badCodeRaw, now));
    }

    [Theory]
    [InlineData("{\"v\":1,\"analytics\":true}", true)]
    [InlineData("%7B%22v%22%3A1%2C%22analytics%22%3Atrue%7D", true)]
    [InlineData("{\"v\":1,\"analytics\":false}", false)]
    [InlineData("{\"v\":2,\"analytics\":true}", false)]
    [InlineData("invalid", false)]
    [InlineData(null, false)]
    public void CookieConsentParserIsFailClosed(string? raw, bool expected)
        => Assert.Equal(expected, AttributionCookieData.IsCookieConsentGranted(raw));

    [Theory]
    [InlineData("REF123", "zalo_personal", "facebook", null, null, OrderAcquisitionSource.Referral)]
    [InlineData(null, "zalo_personal", "google", "cpc", "google.com.vn", OrderAcquisitionSource.ZaloPersonal)]
    [InlineData(null, "zalo_oa", "facebook", null, null, OrderAcquisitionSource.ZaloOa)]
    [InlineData(null, "offline", "facebook", null, null, OrderAcquisitionSource.Offline)]
    [InlineData(null, "email", null, null, null, OrderAcquisitionSource.Other)]
    [InlineData(null, null, "google", "cpc", null, OrderAcquisitionSource.GoogleAds)]
    [InlineData(null, null, "facebook", null, null, OrderAcquisitionSource.Facebook)]
    [InlineData(null, null, null, null, "www.google.com.vn", OrderAcquisitionSource.GoogleOrganic)]
    [InlineData(null, null, null, null, null, OrderAcquisitionSource.Direct)]
    public void AcquisitionSourcePrecedenceFollowsBrMkt09(
        string? referralCode,
        string? trackingLinkChannel,
        string? utmSource,
        string? utmMedium,
        string? referrerHost,
        string expected)
    {
        var utm = new CheckoutUtmData(utmSource, utmMedium, null, referrerHost);
        Assert.Equal(expected, utm.ResolveAcquisitionSource(referralCode, trackingLinkChannel));
    }

    [Fact]
    public void DataRetentionSettingsParsesLinkClicksDaysWith400Default()
    {
        var defaults = DataRetentionSettings.FromRaw(new Dictionary<string, string>());
        Assert.Equal(400, defaults.LinkClicksDays);

        var custom = DataRetentionSettings.FromRaw(new Dictionary<string, string>
        {
            ["retention.link_clicks_days"] = "180"
        });
        Assert.Equal(180, custom.LinkClicksDays);
    }
}
