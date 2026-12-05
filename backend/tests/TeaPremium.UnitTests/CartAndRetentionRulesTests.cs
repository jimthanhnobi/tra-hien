using TeaPremium.Application.Cart;
using TeaPremium.Application.Retention;

namespace TeaPremium.UnitTests;

[System.Diagnostics.CodeAnalysis.SuppressMessage("Naming", "CA1707", Justification = "Preserve required BR-* identifiers in test names.")]
public sealed class CartAndRetentionRulesTests
{
    [Fact]
    public void BR_CRT_01_CartTokenGenerates32ByteBase64UrlAndHashesWithSha256()
    {
        var token1 = CartToken.Generate();
        var token2 = CartToken.Generate();

        Assert.Equal(43, token1.Length);
        Assert.Equal(43, token2.Length);
        Assert.NotEqual(token1, token2);
        Assert.True(CartToken.IsValidFormat(token1));
        Assert.DoesNotContain('+', token1);
        Assert.DoesNotContain('/', token1);
        Assert.DoesNotContain('=', token1);

        var hash1 = CartToken.Hash(token1);
        var hash1Repeat = CartToken.Hash(token1);
        var hash2 = CartToken.Hash(token2);

        Assert.Equal(64, hash1.Length);
        Assert.Equal(hash1, hash1Repeat);
        Assert.NotEqual(hash1, hash2);
        Assert.All(hash1, ch => Assert.True(char.IsAsciiHexDigitLower(ch)));
        Assert.NotEqual(token1, hash1);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("short")]
    [InlineData("contains+plus+characters+that+are+not+base64url")]
    [InlineData("contains/slash/characters/that/are/not/base64url")]
    [InlineData("contains=padding=characters=that=are=not=valid")]
    [InlineData("contains whitespace inside the token string here")]
    public void BR_CRT_01_CartTokenFormatRejectsMalformedValues(string? value)
    {
        Assert.False(CartToken.IsValidFormat(value));
    }

    [Theory]
    [InlineData(1, false, 10, 10, 1, false)]
    [InlineData(5, false, 10, 10, 5, false)]
    [InlineData(12, false, 20, 10, 10, true)]
    [InlineData(8, false, 4, 10, 4, true)]
    [InlineData(150, false, 200, 200, 99, true)]
    [InlineData(1, true, 5, 10, 1, false)]
    [InlineData(3, true, 5, 10, 1, true)]
    [InlineData(2, false, 0, 10, 0, true)]
    [InlineData(1, true, 0, 10, 0, true)]
    public void BR_CRT_02_BR_INV_09_CartLineLimitsClampCorrectly(
        int requested,
        bool isUniquePiece,
        int available,
        int webMax,
        int expectedQty,
        bool expectedClamped)
    {
        var (quantity, wasClamped) = CartLineLimits.Clamp(requested, isUniquePiece, available, webMax);
        Assert.Equal(expectedQty, quantity);
        Assert.Equal(expectedClamped, wasClamped);
    }

    [Fact]
    public void BR_CRM_12_DataRetentionOptionsDefaultFailClosed()
    {
        var options = new DataRetentionOptions();
        Assert.False(options.DeletionEnabled);
    }

    [Theory]
    [InlineData(2026, 12, 5, 19, 59, 59, false, 2026, 12, 6)] // 02:59:59 VN on Dec 6
    [InlineData(2026, 12, 5, 20, 0, 0, true, 2026, 12, 6)]    // 03:00:00 VN on Dec 6
    [InlineData(2026, 12, 6, 16, 59, 59, true, 2026, 12, 6)]  // 23:59:59 VN on Dec 6
    [InlineData(2026, 12, 6, 17, 0, 0, false, 2026, 12, 7)]   // 00:00:00 VN on Dec 7
    public void BR_CRM_12_DataRetentionScheduleRespectsVietnam0300Boundary(
        int year, int month, int day, int hour, int minute, int second,
        bool expectedDue, int vnYear, int vnMonth, int vnDay)
    {
        var utc = new DateTimeOffset(year, month, day, hour, minute, second, TimeSpan.Zero);
        var isDue = DataRetentionSchedule.IsDueForVietnamDate(utc, out var vietnamDate);

        Assert.Equal(expectedDue, isDue);
        Assert.Equal(new DateOnly(vnYear, vnMonth, vnDay), vietnamDate);
    }

    [Fact]
    public void BR_CRM_12_DataRetentionSettingsParseOverridesAndFallBackSafely()
    {
        var defaults = DataRetentionSettings.FromRaw(new Dictionary<string, string>());
        Assert.Equal(30, defaults.CartsDays);
        Assert.Equal(180, defaults.NotificationLogsDays);
        Assert.Equal(24, defaults.AbandonedUploadHours);

        var overridden = DataRetentionSettings.FromRaw(new Dictionary<string, string>
        {
            ["retention.carts_days"] = "14",
            ["retention.notification_logs_days"] = "90",
            ["retention.abandoned_upload_hours"] = "12"
        });
        Assert.Equal(14, overridden.CartsDays);
        Assert.Equal(90, overridden.NotificationLogsDays);
        Assert.Equal(12, overridden.AbandonedUploadHours);

        var invalid = DataRetentionSettings.FromRaw(new Dictionary<string, string>
        {
            ["retention.carts_days"] = "0",
            ["retention.notification_logs_days"] = "-5",
            ["retention.abandoned_upload_hours"] = "\"invalid\""
        });
        Assert.Equal(30, invalid.CartsDays);
        Assert.Equal(180, invalid.NotificationLogsDays);
        Assert.Equal(24, invalid.AbandonedUploadHours);
    }
}
