using TeaPremium.Application.Vitals;

namespace TeaPremium.UnitTests;

[System.Diagnostics.CodeAnalysis.SuppressMessage("Naming", "CA1707", Justification = "Preserve required BR-* identifiers in test names.")]
public sealed class WebVitalsRulesTests
{
    [Theory]
    [InlineData("/", "home")]
    [InlineData("/?utm_source=zalo&phone=0912345678", "home")]
    [InlineData("/danh-muc/am-tu-sa", "category")]
    [InlineData("/danh-muc/am-tu-sa?trang=2", "category")]
    [InlineData("/bo-suu-tap/qua-tang-cao-cap", "category")]
    [InlineData("/cua-hang", "category")]
    [InlineData("/cua-hang?trang=2", "category")]
    [InlineData("/san-pham/am-van-lo-chu-ne", "product")]
    [InlineData("/SAN-PHAM/Am-Van-Lo-Chu-Ne/?bien-the=SKU-1#specs", "product")]
    [InlineData("/kien-thuc", "article")]
    [InlineData("/kien-thuc/cach-khai-am-tu-sa", "article")]
    [InlineData("/tac-gia/minh-tra", "article")]
    [InlineData("/chu-de/am-tu-sa-chu-ne", "landing")]
    [InlineData("/chat-lieu", "material")]
    [InlineData("/chat-lieu/chu-ne", "material")]
    [InlineData("/nghe-nhan", "artisan")]
    [InlineData("/nghe-nhan/chu-ban", "artisan")]
    [InlineData("/gio-hang", "other")]
    [InlineData("/thanh-toan", "other")]
    [InlineData("/tim-kiem?q=am+tu+sa", "other")]
    [InlineData("/trang/gioi-thieu", "other")]
    [InlineData("/tai-khoan", "other")]
    [InlineData("", "other")]
    [InlineData("https://evil.example/san-pham/x", "other")]
    public void BR_SEO_88_ClassifyPageTypeMapsToStrictAllowlistAndDropsQueries(string path, string expected)
    {
        var actual = WebVitalsRules.ClassifyPageType(path);
        Assert.Equal(expected, actual);
        Assert.Contains(actual, WebVitalsRules.AllowedPageTypes);
    }

    [Theory]
    [InlineData("LCP", true)]
    [InlineData("INP", true)]
    [InlineData("CLS", true)]
    [InlineData("TTFB", true)]
    [InlineData("FCP", true)]
    [InlineData("lcp", false)]
    [InlineData("FID", false)]
    [InlineData("", false)]
    [InlineData(null, false)]
    public void MetricAllowlistRejectsUnknownValues(string? metric, bool expected)
        => Assert.Equal(expected, WebVitalsRules.IsValidMetric(metric));

    [Theory]
    [InlineData("mobile", true)]
    [InlineData("desktop", true)]
    [InlineData("tablet", false)]
    [InlineData("MOBILE", false)]
    [InlineData("", false)]
    [InlineData(null, false)]
    public void DeviceAllowlistRejectsUnknownValues(string? device, bool expected)
        => Assert.Equal(expected, WebVitalsRules.IsValidDevice(device));

    [Theory]
    [InlineData(0d, true)]
    [InlineData(0.05d, true)]
    [InlineData(2499.9d, true)]
    [InlineData(-0.001d, false)]
    [InlineData(double.NaN, false)]
    [InlineData(double.PositiveInfinity, false)]
    [InlineData(double.NegativeInfinity, false)]
    public void ValueValidationRejectsNegativeAndNonFiniteNumbers(double value, bool expected)
        => Assert.Equal(expected, WebVitalsRules.IsValidValue(value));

    [Theory]
    [InlineData("/", true)]
    [InlineData("/san-pham/am-van-lo", true)]
    [InlineData("san-pham/am-van-lo", false)]
    [InlineData("", false)]
    [InlineData("   ", false)]
    [InlineData("/san-pham/bad\0path", false)]
    [InlineData("/san-pham/bad\npath", false)]
    public void PathValidationRequiresLeadingSlashAndNoControlChars(string path, bool expected)
        => Assert.Equal(expected, WebVitalsRules.IsValidPath(path));
}
