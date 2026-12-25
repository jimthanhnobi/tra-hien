using TeaPremium.Application.Export;
using TeaPremium.Application.Results;
using TeaPremium.Domain.Finance;
using static TeaPremium.Application.Export.XlsxRow;

namespace TeaPremium.Application.Catalog;

/// <param name="OnHand">Only read by <see cref="ProductListWorkbook"/> when the reader may see stock numbers.</param>
public sealed record ProductListLine(Guid ProductId, Guid VariantId, string Sku, string ProductName, string? VariantName, string TypeName, string? Category,
    long? PriceVnd, string ProductStatus, string VariantStatus, int OnHand, int Reserved);

public sealed record ProductListFile(string FileName, byte[] Content);

public interface IProductListRead
{
    /// <summary>Every variant of these products, in the order asked for; unknown products are left out.</summary>
    Task<ProductListLine[]> ReadAsync(IReadOnlyList<Guid> productIds, CancellationToken ct);
}

/// <summary>The chosen products as an Excel list (BR-CAT-17). Never holds a purchase cost.</summary>
/// <param name="Missing">Chosen products that are not in the list because they were deleted meanwhile.</param>
/// <param name="Quantities">Whether the reader may see stock numbers; without it the file has no stock column at all.</param>
public sealed record ProductListWorkbook(IReadOnlyList<ProductListLine> Lines, string StoreBaseUrl, bool TestAddress, bool Quantities, DateTimeOffset GeneratedAt, int Missing = 0)
{
    public Result<ProductListFile> Write()
    {
        // The headings are the first row, so the columns can be copied, sorted and filtered as they are.
        string[] headings = ["STT", "Mã", "Tên sản phẩm", "Biến thể", "Loại", "Danh mục", "Trạng thái", "Giá niêm yết (đ)",
            .. Quantities ? ["Tồn kho", "Bán được"] : Array.Empty<string>(), TestAddress ? "Địa chỉ QR (bản thử, đừng in tem)" : "Địa chỉ QR"];
        var rows = new List<XlsxRow> { Header([.. headings]) };
        rows.AddRange(Lines.Select((x, index) => Data([index + 1, x.Sku, x.ProductName, x.VariantName, x.TypeName, x.Category, Status(x), x.PriceVnd,
            .. Quantities ? [x.OnHand, x.OnHand - x.Reserved] : Array.Empty<object?>(), ProductQrCode.Url(StoreBaseUrl, x.VariantId)])));
        int[] widths = [6, 26, 48, 18, 18, 34, 20, 18, .. Quantities ? [10, 10] : Array.Empty<int>(), 50];

        var notes = new List<XlsxRow>
        {
            Title("Danh sách sản phẩm"),
            Text($"Xuất lúc {XlsxRows.VietnamTime(GeneratedAt)}, giờ Việt Nam. {Lines.Count} dòng, mỗi biến thể một dòng."),
            Text("Giá niêm yết chưa trừ khuyến mãi."),
            Text("Địa chỉ QR là nội dung của mã QR trên tem: khách mở thì ra trang sản phẩm.")
        };
        if (Missing > 0) notes.Add(Text($"{Missing} sản phẩm đã chọn không còn trong shop nên không có trong danh sách."));
        if (Quantities) notes.Add(Text("Bán được = tồn kho trừ hàng đang giữ cho đơn."));
        if (TestAddress) notes.Add(Text("Tệp này xuất từ bản chạy thử hoặc địa chỉ cửa hàng đang là địa chỉ thử. Khách quét mã có thể không mở được sản phẩm."));

        var content = XlsxRows.Write([new("Sản phẩm", widths, rows), new("Ghi chú", [100], notes)], GeneratedAt, RevenueExportConstants.DefaultMaxDataRows, RevenueExportConstants.DefaultMaxBytes);
        return content.IsSuccess
            ? Result.Success(new ProductListFile($"danh-sach-san-pham_{GeneratedAt.ToOffset(TeaPremium.Application.Time.BusinessCalendar.VietnamOffset):yyyyMMdd-HHmm}.xlsx", content.Value))
            : Result.Failure<ProductListFile>(content.Error);
    }

    private static string Status(ProductListLine x) => (x.ProductStatus switch { "active" => "Đang bán", "draft" => "Chưa bán", _ => "Ngừng bán" })
        + (x.VariantStatus == "active" ? "" : ", biến thể ngừng bán");
}
