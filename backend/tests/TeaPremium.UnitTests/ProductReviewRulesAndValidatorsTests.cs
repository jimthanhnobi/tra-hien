using TeaPremium.Application.Catalog;
using TeaPremium.Application.Notifications;
using TeaPremium.Domain.Catalog;

namespace TeaPremium.UnitTests;

public sealed class ProductReviewRulesAndValidatorsTests
{
    [Theory]
    [InlineData("Nguyễn Văn Tuấn", false, "Nguyễn T.")]
    [InlineData("Anh Tuấn", false, "Anh T.")]
    [InlineData("  Trần   Thị   Lan  ", false, "Trần L.")]
    [InlineData("Minh", false, "Khách M.")]
    [InlineData("", false, "Khách hàng")]
    [InlineData("   ", false, "Khách hàng")]
    [InlineData("Nguyễn Văn Tuấn", true, "Khách hàng đã ẩn danh")]
    public void FormatDisplayNameAbbreviatesSafelyAndAnonymizesErased(string raw, bool isErased, string expected)
    {
        Assert.Equal(expected, ProductReviewRules.FormatDisplayName(raw, isErased));
    }

    [Theory]
    [InlineData("image/jpeg", 1L, true)]
    [InlineData("image/png", 5_242_880L, true)]
    [InlineData("image/webp", 5_242_880L, true)]
    [InlineData("image/avif", 1024L, true)]
    [InlineData("image/jpeg", 0L, false)]
    [InlineData("image/jpeg", 5_242_881L, false)]
    [InlineData("image/svg+xml", 100L, false)]
    [InlineData("video/mp4", 100L, false)]
    [InlineData("video/quicktime", 100L, false)]
    [InlineData("application/pdf", 100L, false)]
    public void IsAllowedMediaEnforcesImageOnlyAnd5MiBCap(string mime, long bytes, bool expected)
    {
        Assert.Equal(expected, ProductReviewRules.IsAllowedMedia(mime, bytes));
    }

    [Fact]
    public void ValidatorsRejectSvgVideoOversizeShortContentTooManyOrDuplicateAssets()
    {
        var uploadValidator = new CreateReviewUploadIntentValidator();
        Assert.True(uploadValidator.Validate(new CreateReviewUploadIntentCommand("tok", "photo.webp", "image/webp", 5_242_880)).IsValid);
        Assert.False(uploadValidator.Validate(new CreateReviewUploadIntentCommand("tok", "x.svg", "image/svg+xml", 500)).IsValid);
        Assert.False(uploadValidator.Validate(new CreateReviewUploadIntentCommand("tok", "x.mp4", "video/mp4", 500)).IsValid);
        Assert.False(uploadValidator.Validate(new CreateReviewUploadIntentCommand("tok", "big.jpg", "image/jpeg", 5_242_881)).IsValid);
        Assert.False(uploadValidator.Validate(new CreateReviewUploadIntentCommand("tok", "../a.jpg", "image/jpeg", 500)).IsValid);

        var submitValidator = new SubmitProductReviewValidator();
        var validText = "Ấm tử sa cầm rất chắc tay, nước chảy gọn và giữ nhiệt tốt khi pha trà ô long.";
        var a1 = Guid.CreateVersion7();
        var a2 = Guid.CreateVersion7();
        var a3 = Guid.CreateVersion7();
        var a4 = Guid.CreateVersion7();

        Assert.True(submitValidator.Validate(new SubmitProductReviewCommand("tok", 5, validText, [a1, a2, a3])).IsValid);
        Assert.False(submitValidator.Validate(new SubmitProductReviewCommand("tok", 0, validText, null)).IsValid);
        Assert.False(submitValidator.Validate(new SubmitProductReviewCommand("tok", 6, validText, null)).IsValid);
        Assert.False(submitValidator.Validate(new SubmitProductReviewCommand("tok", 5, "Quá ngắn 123", null)).IsValid);
        Assert.False(submitValidator.Validate(new SubmitProductReviewCommand("tok", 5, validText, [a1, a2, a3, a4])).IsValid);
        Assert.False(submitValidator.Validate(new SubmitProductReviewCommand("tok", 5, validText, [a1, a1])).IsValid);

        var rejectValidator = new RejectProductReviewValidator();
        Assert.True(rejectValidator.Validate(new RejectProductReviewCommand(Guid.CreateVersion7(), "Spam quảng cáo", Guid.CreateVersion7())).IsValid);
        Assert.False(rejectValidator.Validate(new RejectProductReviewCommand(Guid.CreateVersion7(), "ab", Guid.CreateVersion7())).IsValid);
    }

    [Fact]
    public void ReviewRequestNotificationTemplateRendersSafeLinkWithoutPii()
    {
        var rendered = NotificationTemplates.RenderReviewRequestCustomer(
            "TP261208ABCD",
            "Ấm Văn Lộ Chu Nê",
            "protected-ciphertext-token",
            "https://shop.trahien.vn");

        Assert.Contains("TP261208ABCD", rendered.Subject, StringComparison.Ordinal);
        Assert.Contains("https://shop.trahien.vn/danh-gia/protected-ciphertext-token", rendered.PlainText, StringComparison.Ordinal);
        Assert.Contains("https://shop.trahien.vn/danh-gia/protected-ciphertext-token", rendered.Html, StringComparison.Ordinal);
        Assert.Contains("60 ngày", rendered.PlainText, StringComparison.Ordinal);
    }
}
