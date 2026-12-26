using System.Diagnostics;
using System.Globalization;
using TeaPremium.Application.Catalog;

namespace TeaPremium.UnitTests;

// BR-CAT-16, BR-INV-17
public sealed class VariantLookupTests
{
    private const string Shop = "https://tratamgiao.vn";
    private static readonly VariantLookupRow TayThi = Row(1, "ATS-TAYTHI-LN-200", "Ấm tử sa Tây Thi – Lục Nê 200ml");
    private static readonly VariantLookupRow TayThiBig = Row(2, "ATS-TAYTHI-LN-300", "Ấm tử sa Tây Thi – Lục Nê 300ml");
    private static readonly VariantLookupRow CupSmall = Row(3, "CH-SEN-50", "Chén Sen", "50ml", product: 9);
    private static readonly VariantLookupRow CupLarge = Row(4, "CH-SEN-80", "Chén Sen", "80ml", product: 9);
    private static readonly VariantLookupRow Twin = Row(5, "ATS-DUONG", "Ấm Đường Vũ");
    private static readonly VariantLookupRow TwinOld = Row(6, "ATS-DUONG-2", "Ấm Đường Vũ", status: "archived");
    private static readonly VariantMatcher Matcher = new([TwinOld, TayThi, TayThiBig, CupSmall, CupLarge, Twin]);

    [Fact]
    public void CodeIsTheVariantIdAndReadsBackExactly()
    {
        var id = Guid.Parse("0198f3a2-7c1d-7e4b-9a55-0123456789ab");
        var code = ProductQrCode.Encode(id);
        // Same bytes as the browser reads: network order, not the mixed order .NET uses by default.
        Assert.Equal("AZjzonwdfkuaVQEjRWeJqw", code);
        Assert.True(ProductQrCode.TryDecode(code, out var read));
        Assert.Equal(id, read);
        Assert.Equal(Shop + "/q/" + code, ProductQrCode.Url(Shop + "/", id));
        for (var i = 0; i < 200; i++)
        {
            var any = Guid.CreateVersion7();
            Assert.True(ProductQrCode.TryDecode(ProductQrCode.Encode(any), out read) && read == any);
        }
        foreach (var bad in new[] { null, "", code[..21], code + "A", code[..21] + "x", code[..21] + "=", code[..20] + "+w", new string('A', 22) })
            Assert.False(ProductQrCode.TryDecode(bad, out _), bad);
    }

    [Fact]
    public void AddressIsReadFromNewAndOldLabelsOnly()
    {
        var (product, variant) = (Guid.CreateVersion7(), Guid.CreateVersion7());
        var code = ProductQrCode.Encode(variant);
        foreach (var good in new[] { $"{Shop}/q/{code}", $"http://localhost:3000/q/{code}/", $"tratamgiao.vn/q/{code}", $"{Shop}/q/{code}?zarsrc=1" })
        {
            Assert.True(ProductQrCode.TryReadAddress(good, out var id, out var parent), good);
            Assert.Equal((variant, (Guid?)null), (id, parent));
        }
        Assert.True(ProductQrCode.TryReadAddress($"https://admin.tratamgiao.vn/inventory/adjustments?productId={product}&variantId={variant}", out var oldId, out var oldParent));
        Assert.Equal((variant, (Guid?)product), (oldId, oldParent));
        foreach (var bad in new[] { code, $"{Shop}/san-pham/am", $"{Shop}/q/", $"{Shop}/x/q/{code}", $"ftp://a.vn/q/{code}", $"https://u@a.vn/q/{code}",
            $"/inventory/adjustments?productId={product}", $"/inventory/adjustments?productId={product}&variantId={variant}&variantId={variant}", $"{Shop}/q/{code}?{new string('a', 512)}" })
            Assert.False(ProductQrCode.TryReadAddress(bad, out _, out _), bad);
    }

    [Theory]
    [InlineData("https://tratamgiao.vn", false)]
    [InlineData("https://shop.tratamgiao.vn/", false)]
    [InlineData("http://tratamgiao.vn", true)]
    [InlineData("https://localhost:8543", true)]
    [InlineData("https://tratamgiao.vn:8543", true)]
    [InlineData("https://192.168.1.10", true)]
    [InlineData("https://[::1]", true)]
    [InlineData("https://shop.e2e.local", true)]
    [InlineData("https://staging.tratamgiao.vn", true)]
    [InlineData("", true)]
    public void TestAddressesAreRecognised(string address, bool test) => Assert.Equal(test, ProductQrCode.IsTestAddress(address));

    [Theory]
    [InlineData("ATS-TAYTHI-LN-200", "sku")]
    [InlineData("  ats-taythi-ln-200 ", "sku")]
    [InlineData("ATS–TAYTHI–LN–200", "sku")]
    [InlineData("ATS-TAYTHI-LN-200\tẤm gì đó gõ tay\t12\t350.000 đ", "sku")]
    [InlineData("3\tATS-TAYTHI-LN-200", "sku")]
    [InlineData("Ấm tử sa Tây Thi – Lục Nê 200ml\t2\t¥128.5", "name")]
    [InlineData("Ấm tử sa Tây Thi – Lục Nê 200ml\t2\t128,5 tệ", "name")]
    [InlineData("'Ấm tử sa Tây Thi – Lục Nê 200ml", "name")] // the apostrophe that keeps Excel from running a cell
    [InlineData("ATS-TAYTHI-LN-200 Ấm tử sa Tây Thi – Lục Nê 200ml", "sku")]
    [InlineData("Ấm tử sa Tây Thi – Lục Nê 200ml", "name")]
    [InlineData("am tu sa tay thi - luc ne 200ML", "name")]
    [InlineData("1. Ấm tử sa Tây Thi, Lục Nê 200ml", "name")]
    [InlineData("\"Ấm tử sa Tây Thi – Lục Nê 200ml\"\t5", "name")]
    public void OneReadingIsMatched(string line, string by)
    {
        var match = Matcher.Match(line);
        Assert.Equal((by, TayThi, 0), (match.By, match.Row, match.Total));
        Assert.Empty(match.Suggestions);
    }

    [Fact]
    public void LabelsMatchTheirVariantAndNothingElse()
    {
        Assert.Equal(("qr", CupLarge), (Matcher.Match($"{Shop}/q/{ProductQrCode.Encode(CupLarge.VariantId)}").By, Matcher.Match($"{Shop}/q/{ProductQrCode.Encode(CupLarge.VariantId)}").Row));
        Assert.Equal(CupLarge, Matcher.Match($"https://admin.vn/inventory/adjustments?productId={CupLarge.ProductId}&variantId={CupLarge.VariantId}").Row);
        // A label whose product and variant do not belong together, one of another shop, and any other address.
        foreach (var line in new[] { $"https://admin.vn/inventory/adjustments?productId={TayThi.ProductId}&variantId={CupLarge.VariantId}",
            $"{Shop}/q/{ProductQrCode.Encode(Guid.CreateVersion7())}", $"{Shop}/san-pham/chen-sen" })
            Assert.Equal((null, 0), (Matcher.Match(line).Row, Matcher.Match(line).Total));
    }

    [Fact]
    public void ARowOfTheShopsOwnExcelListIsMatchedByItsAddress()
    {
        static string Row(string sku, string name, Guid id) => $"7\t{sku}\t{name}\t80ml\tChén trà\tTrà cụ / Chén\tĐang bán\t350000\t12\t10\t{Shop}/q/{ProductQrCode.Encode(id)}";
        Assert.Equal(("qr", CupLarge), (Matcher.Match(Row("CH-SEN-80", "Chén Sen", CupLarge.VariantId)).By, Matcher.Match(Row("CH-SEN-80", "Chén Sen", CupLarge.VariantId)).Row));
        // The SKU was changed after the file was made; the address still knows the goods.
        Assert.Equal(CupLarge, Matcher.Match(Row("CH-CU-1", "Tên cũ", CupLarge.VariantId)).Row);
        // The code means other goods than the address: the staff member chooses.
        Assert.Equal((null, 2), (Matcher.Match(Row("ATS-TAYTHI-LN-200", "Ấm", CupLarge.VariantId)).Row, Matcher.Match(Row("ATS-TAYTHI-LN-200", "Ấm", CupLarge.VariantId)).Total));
        // Also when the name beside it is that of the address, or fits several goods.
        foreach (var name in new[] { "Chén Sen", "Ấm Đường Vũ" })
        {
            var mixed = Matcher.Match(Row("ATS-TAYTHI-LN-200", name, CupLarge.VariantId));
            Assert.Null(mixed.Row);
            Assert.Equal(["ATS-TAYTHI-LN-200", "CH-SEN-80"], mixed.Suggestions.Select(x => x.Sku));
        }
        // The code is gone and the name is that of several other goods.
        foreach (var line in new[] { Row("", "Ấm Đường Vũ", CupLarge.VariantId), $"7\tẤm Đường Vũ\t{Shop}/q/{ProductQrCode.Encode(CupLarge.VariantId)}" })
            Assert.Equal((null, "CH-SEN-80 ATS-DUONG ATS-DUONG-2"), (Matcher.Match(line).Row, string.Join(' ', Matcher.Match(line).Suggestions.Select(x => x.Sku))));
        // The address is one of the goods with that name, or the name is only close to others: the address decides.
        foreach (var (name, row) in new[] { ("Chén Sen", CupLarge), ("Ấm Đường Vũ", TwinOld), ("ấm tây thi lục nê", CupLarge) })
            Assert.Equal(("qr", row), (Matcher.Match(Row("", name, row.VariantId)).By, Matcher.Match(Row("", name, row.VariantId)).Row));
        // An address nobody knows does not hide the code.
        Assert.Equal(CupLarge, Matcher.Match(Row("CH-SEN-80", "Chén Sen", Guid.CreateVersion7())).Row);
    }

    [Theory]
    [InlineData("Chén Sen", "CH-SEN-50 CH-SEN-80")] // one product, two variants
    [InlineData("Ấm Đường Vũ", "ATS-DUONG ATS-DUONG-2")] // same name twice, the one for sale first
    [InlineData("ATS-DUONG ATS-TAYTHI-LN-200", "ATS-DUONG ATS-TAYTHI-LN-200")] // two codes in one line
    [InlineData("ATS-DUONG\tẤm tử sa Tây Thi – Lục Nê 200ml", "ATS-DUONG ATS-TAYTHI-LN-200")] // code and name disagree
    [InlineData("ATS-KHONG-CO\tẤm tử sa Tây Thi – Lục Nê 200ml", "ATS-TAYTHI-LN-200")] // unknown code beside a known name
    [InlineData("Ấm tử sa Tây Thi – Lục Nê 200ml\tloại 500ml", "ATS-TAYTHI-LN-200")] // text nobody can account for
    [InlineData("ấm tây thi lục nê", "ATS-TAYTHI-LN-200 ATS-TAYTHI-LN-300")]
    [InlineData("ATS-TAYTHI", "ATS-TAYTHI-LN-200 ATS-TAYTHI-LN-300")]
    [InlineData("duong v", "ATS-DUONG ATS-DUONG-2")]
    public void SeveralReadingsAreLeftToTheStaff(string line, string skus)
    {
        var match = Matcher.Match(line);
        Assert.Null(match.Row);
        Assert.Null(match.By);
        Assert.Equal(skus.Split(' '), match.Suggestions.Select(x => x.Sku));
        Assert.Equal(match.Suggestions.Length, match.Total);
    }

    [Theory]
    [InlineData("Chén Sen 80ml")]
    [InlineData("chen sen\t80ml")]
    [InlineData("Chén Sen - 80ml\t4")]
    public void VariantNameTellsTheVariantsApart(string line) => Assert.Equal(CupLarge, Matcher.Match(line).Row);

    [Theory]
    [InlineData("")]
    [InlineData("\t \t")]
    [InlineData("...")]
    [InlineData("12")]
    [InlineData("khay gỗ mun")]
    public void UnknownLinesStayUnknown(string line) => Assert.Equal((null, 0), (Matcher.Match(line).Row, Matcher.Match(line).Total));

    [Fact]
    public void AtMostFiveSuggestionsAndAFullListStaysQuick()
    {
        string[] names = ["Tây Thi", "Thạch Biều", "Phúc Vận", "Đức Chung", "Cung Đăng", "Tiếu Anh", "Bán Nguyệt"];
        var rows = Enumerable.Range(1, 3000).Select(i => Row(1000 + i, "ATS-" + i.ToString("D4", CultureInfo.InvariantCulture),
            $"Ấm tử sa {names[i % names.Length]} – Lục Nê số {i}")).ToArray();
        var watch = Stopwatch.StartNew();
        var matcher = new VariantMatcher(rows);
        var suggested = Enumerable.Range(1, 500).Select(i => matcher.Match($"ấm tử sa {names[i % names.Length]} màu {i}")).ToArray();
        watch.Stop();
        Assert.All(suggested, x => Assert.True(x.Row is null && x.Suggestions.Length == VariantMatcher.MaxSuggestions && x.Total >= x.Suggestions.Length));
        Assert.True(watch.Elapsed < TimeSpan.FromSeconds(5), watch.Elapsed.ToString());
    }

    private static VariantLookupRow Row(int id, string sku, string name, string? variant = null, string status = "active", int product = 0) =>
        new(Id(id), Id(product == 0 ? 100_000 + id : 100_000 + product), sku, name, variant, "active", status);
    private static Guid Id(int id) => new(id, 0, 0x7000, [0x80, 0, 0, 0, 0, 0, 0, 1]);
}
