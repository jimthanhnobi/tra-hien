using TeaPremium.Application.Catalog;

namespace TeaPremium.UnitTests;

// BR-CAT-14 (owner-approved 24/12/2026).
public sealed class ProductSkuNameTests
{
    private static readonly Guid Capacity = Guid.NewGuid();

    [Theory]
    [InlineData("Ấm tử sa Phúc Vận Biển Cổ – Đoạn Nê 275ml", "Đoạn nê", "DN", null, "ATS-PHUCVAN-BC-DN-275")]
    [InlineData("Ấm tử sa Tây Thi - Lục Nê", "lục nê", "LN", 200, "ATS-TAYTHI-LN-200")]
    [InlineData("Ấm Tây Thi Lục Nê 200 ml", "lục nê", "LN", null, "ATS-TAYTHI-LN-200")]
    [InlineData("Tây Thi 200ML", "lục nê", "LN", 180, "ATS-TAYTHI-LN-180")]
    [InlineData("Ấm tử sa Âm Dương 150ml", null, null, null, "ATS-AMDUONG-150")]
    [InlineData("Ấm tử sa Cầm – Tử Nê", "tử nê", "TN", null, "ATS-CAM-TN")]
    [InlineData("Ấm tử sa Đại Hồng Bào 1972 Phỏng Cổ", null, null, null, "ATS-DAIHONG-B1972PC")]
    [InlineData("Ấm tử sa Phỏng Cổ – Sơn Thanh Thủy Tú – Đoạn Nê 230ml", "đoạn nê", "DN", 230, "ATS-PHONGCO-STTT-DN-230")]
    [InlineData("Ấm tử sa Liên Hoa – Trầm Hương Nê 250ml", "Vân Vụ Trầm Hương Nê", "TR", 250, "ATS-LIENHOA-TR-250")]
    [InlineData("Ấm tử sa Long Sơn Ô Nê 520ml", "hồng nê", "HN", 520, "ATS-LONGSON-ON-HN-520")]
    [InlineData("紫砂壶", "tử nê", "TN", 200, null)]
    public void StemKeepsTheFirstTwoWordsAndSkipsUnknownParts(string name, string? clay, string? code, int? ml, string? expected)
        => Assert.Equal(expected, Stem("Ấm tử sa", "ATS", name, clay, code, ml));

    [Theory]
    [InlineData("Chén/Ly", "Chén tử sa Mai Hoa 60ml", "CH-MAIHOA-60")]
    [InlineData("Khay trà", "Khay gỗ mun", "CH-GOMUN")]
    public void TypeWordsAreLeftOutForEveryKindOfProduct(string type, string name, string expected) => Assert.Equal(expected, Stem(type, "CH", name, null, null, null));

    [Fact]
    public void LongNamesStayInsideTheSkuLimitTogetherWithTheClashNumber()
    {
        var stem = Stem("Ấm tử sa", "ATSS", string.Join(' ', Enumerable.Repeat("Nghiêngnghiêng", 14)), "Tử nê", "TNN", 99999)!;
        Assert.True(stem.Length <= ProductSkuName.MaxStemLength); Assert.EndsWith("-TNN-99999", stem);
        Assert.True(ProductRules.ValidSku(ProductSkuName.Numbered(stem, ProductSkuName.MaxClashNumber)));
        Assert.Equal(stem, ProductSkuName.Numbered(stem, 1)); Assert.Equal(stem + "-2", ProductSkuName.Numbered(stem, 2));
    }

    [Fact]
    public void SeveralSizesShareABaseWithoutCapacity()
    {
        var product = Product("Ấm tử sa Tây Thi 200ml", 200); product.Variants.Add(new VariantData());
        Assert.Equal("ATS-TAYTHI", ProductSkuName.Stem(Reference("Ấm tử sa", "ATS", null, null), product));
    }

    private static string? Stem(string type, string prefix, string name, string? clay, string? code, int? ml)
    {
        var product = Product(name, ml); if (clay is not null) product.MaterialId = Guid.NewGuid();
        return ProductSkuName.Stem(Reference(type, prefix, clay, code), product);
    }
    private static ProductData Product(string name, int? ml) => new()
    {
        Name = name,
        Variants = [new VariantData { Attributes = ml is null ? [] : [new ProductValue(Capacity, ValueNumber: ml)] }]
    };
    private static ProductReference Reference(string type, string prefix, string? clay, string? code) => new(Guid.NewGuid(), prefix, true, code,
        [new(Capacity, Guid.NewGuid(), "capacity_ml", "Dung tích", "number", "ml", "variant", true, true, true, true, 0, true, "v")], [], type, clay);
}
