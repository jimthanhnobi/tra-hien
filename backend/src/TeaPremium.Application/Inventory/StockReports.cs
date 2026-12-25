using System.Text.Json.Serialization;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Export;
using TeaPremium.Application.Results;
using TeaPremium.Application.Time;
using TeaPremium.Domain.Finance;
using TeaPremium.Domain.Inventory;
using static TeaPremium.Application.Export.XlsxRow;

namespace TeaPremium.Application.Inventory;

/// <param name="CategoryId">A main category with everything below it, like the product list.</param>
/// <param name="CategoryOnly">Only goods filed directly in that category: the goods behind one line of the category view.</param>
/// <param name="Uncategorized">Only goods without a main category; excludes <paramref name="CategoryId"/>.</param>
public sealed record StockReportFilter(string? Q, Guid? TypeId, Guid? CategoryId, bool Uncategorized, string Show = "all", bool CategoryOnly = false);

/// <summary>Stock report of one period (BR-INV-16). <c>To</c> is not included; the previous period ends where this one starts.</summary>
/// <param name="IsOpen">The period has not ended, so its figures still move and compare with a whole earlier period.</param>
[JsonNumberHandling(JsonNumberHandling.Strict)]
public sealed record StockReportView(string Period, DateOnly From, DateOnly To, DateOnly PreviousFrom, bool IsOpen, DateTime GeneratedAt,
    StockFigures Current, StockFigures Previous, IReadOnlyList<StockReportStep> Steps, string View, CatalogPage<StockReportItem> Items,
    int MismatchTotal, IReadOnlyList<StockReportMismatch> Mismatches);

/// <summary>One stocktake or hand adjustment that changed the stock. Value is the difference × the average cost booked with it.</summary>
[JsonNumberHandling(JsonNumberHandling.Strict)]
public sealed record StockDiscrepancy(Guid Id, DateTime OccurredAt, string Kind, Guid VariantId, string Sku, string ProductName, string? VariantName,
    Guid? StocktakeId, string? StocktakeCode, int SystemQuantity, int CountedQuantity, int Delta, long? UnitCostVnd, long ValueVnd,
    string? Reason, string? ActorName);

public sealed record StockReceiptLine(DateTime PostedAt, string Code, string? SupplierName, string Sku, string ProductName, string? VariantName,
    int Quantity, string Currency, decimal? UnitCostCny, decimal? ExchangeRate, long? UnitCostVnd, long? CorrectedUnitCostVnd);

public sealed record StockReportFile(string FileName, byte[] Content);

public interface IStockReportQuery
{
    /// <summary>Money or quantities so large that they cannot be added up; the shop must look for a mistyped figure.</summary>
    static readonly Error TooLarge = Error.BusinessRule("report_total_too_large", "Số tiền quá lớn nên chưa cộng được. Kiểm tra món có số lượng hoặc giá vốn gõ nhầm, hoặc lọc bớt hàng.");

    Task<Result<StockReportView>> ReadAsync(ReportPeriod period, StockReportFilter filter, string view, string sort, bool descending, int page, int pageSize, CancellationToken ct);
    Task<Result<CatalogPage<StockDiscrepancy>>> DiscrepanciesAsync(ReportPeriod period, StockReportFilter filter, int page, int pageSize, CancellationToken ct);
    Task<Result<StockReportFile>> ExportAsync(ReportPeriod period, StockReportFilter filter, CancellationToken ct);
}

public sealed record StockReportWorkbook(ReportPeriod Period, DateTimeOffset GeneratedAt, string FilterText, StockReport Report,
    IReadOnlyList<StockDiscrepancy> Discrepancies, IReadOnlyList<StockReceiptLine> Receipts)
{
    public Result<StockReportFile> Write(int maxDataRows = RevenueExportConstants.DefaultMaxDataRows, int maxBytes = RevenueExportConstants.DefaultMaxBytes)
    {
        var content = XlsxRows.Write([Overview(), Goods(), Group("Theo loại", "Loại sản phẩm", StockReportOptions.ByType),
            Group("Theo danh mục", "Danh mục chính", StockReportOptions.ByCategory), Differences(), Purchases()], GeneratedAt, maxDataRows, maxBytes);
        return content.IsSuccess
            ? Result.Success(new StockReportFile($"bao-cao-kho_{Period.FileStamp}.xlsx", content.Value))
            : Result.Failure<StockReportFile>(content.Error);
    }

    private const string PriceNote = "Giá bán là giá niêm yết hiện tại, chưa trừ khuyến mãi; web không lưu giá bán cũ. Giá vốn bình quân là giá vốn cuối kỳ.";

    private List<XlsxRow> Heading(string title) =>
        [Title($"{title} — {Period.Label}"), Text($"Bộ lọc: {FilterText}. Giờ Việt Nam. Xuất lúc {XlsxRows.VietnamTime(GeneratedAt)}.")];

    private XlsxTable Overview()
    {
        var (now, then) = (Report.Current, Report.Previous);
        var rows = Heading("BÁO CÁO KHO");
        rows.AddRange([
            Blank,
            Header("Chỉ tiêu", Period.Label, Period.Previous().Label, "Chênh lệch", "Giải thích"),
            Figure("Tồn đầu kỳ (cái)", x => x.OpeningQuantity, "Số hàng trong kho lúc bắt đầu kỳ."),
            Figure("(+) Nhập (cái)", x => x.ReceivedQuantity, "Phiếu nhập đã chốt và tồn đầu kỳ nhập từ tệp."),
            Figure("   trong đó tồn đầu kỳ nhập từ tệp (cái)", x => x.OpeningImportQuantity, "Hàng có sẵn được khai báo lần đầu, không phải mua mới."),
            Figure("(−) Xuất bán (cái)", x => x.SoldQuantity, "Hàng đã giao cho đơn vị vận chuyển, gồm hàng gửi đổi cho khách."),
            Figure("   trong đó hàng gửi đổi (cái)", x => x.ReplacementQuantity, "Gửi cái mới thay cho cái khách trả."),
            Figure("(+) Hàng hoàn (cái)", x => x.ReturnedQuantity, "Khách trả hoặc giao không thành công, đã nhập lại kho."),
            Figure("(−) Vỡ, hỏng (cái)", x => x.DamagedQuantity, "Ghi ở mục Điều chỉnh với loại vỡ / hỏng."),
            Figure("(+) Lệch thừa (cái)", x => x.SurplusQuantity, "Kiểm kê hoặc điều chỉnh làm tăng tồn."),
            Figure("(−) Lệch thiếu (cái)", x => x.ShortageQuantity, "Kiểm kê hoặc điều chỉnh làm giảm tồn, gồm hàng mất."),
            Figure("(=) Tồn cuối kỳ (cái)", x => x.ClosingQuantity, "Tồn đầu cộng trừ mọi dòng trên.", true),
            Blank,
            Header("Tiền theo giá vốn (VND)", Period.Label, Period.Previous().Label, "Chênh lệch", "Giải thích"),
            Figure("Giá trị tồn đầu kỳ", x => x.OpeningValueVnd, "Số lượng tồn nhân giá vốn bình quân lúc đầu kỳ."),
            Figure("(+) Tiền nhập hàng", x => x.ReceivedVnd, "Số lượng nhân giá nhập. Phiếu tệ đã nhân tỷ giá của phiếu, chưa có phí vận chuyển và thuế."),
            Figure("(−) Giá vốn hàng xuất bán", x => x.SoldCostVnd, "Tính theo giá vốn bình quân lúc xuất kho."),
            Figure("(+) Giá vốn hàng hoàn", x => x.ReturnedVnd, "Hàng hoàn nhập lại theo giá vốn lúc bán."),
            Figure("(−) Giá vốn hàng vỡ, hỏng", x => x.DamagedVnd, "Tiền vốn mất vì vỡ, hỏng."),
            Figure("(+) Giá trị lệch thừa", x => x.SurplusVnd, "Tính theo giá vốn bình quân lúc ghi."),
            Figure("(−) Giá trị lệch thiếu", x => x.ShortageVnd, "Tính theo giá vốn bình quân lúc ghi."),
            Figure("(+) Sửa giá, bổ sung giá vốn, làm tròn", x => x.RevaluationVnd, "Hàng không đổi nhưng giá trị đổi: có lần sửa giá vốn, hàng trước đó chưa có giá vốn nay đã có, và phần lẻ khi chia bình quân."),
            Figure("(=) Giá trị tồn cuối kỳ", x => x.ClosingValueVnd, "Tiền vốn đang nằm trong kho.", true),
            Blank,
            Data("Tiền nhập bằng tệ (CNY)", now.ReceivedCny, then.ReceivedCny, now.ReceivedCny - then.ReceivedCny, "Tổng giá tệ của các dòng nhập bằng tệ."),
            Figure("Số món còn hàng nhưng thiếu giá vốn", x => x.MissingCostCount, "Các món này đang tính 0 đồng trong giá trị tồn."),
            Blank,
            Text(PriceNote),
            Text("Sửa giá vốn sau khi kỳ đã qua không làm đổi số của kỳ đó; phần chênh nằm ở kỳ sửa.")
        ]);
        if (Report.Mismatches.Count > 0)
        {
            rows.AddRange([Blank, Title("CẢNH BÁO: sổ kho và tồn hệ thống không khớp"), Header("Mã sản phẩm", "Tên", "Tồn hệ thống", "Cộng sổ kho", "Lệch ở")]);
            rows.AddRange(Report.Mismatches.Select(x => Data(x.Sku, FullName(x.ProductName, x.VariantName), x.OnHand, x.LedgerQuantity, x.Kind switch { "cost" => "Giá vốn", "order" => "Thứ tự ghi sổ", _ => "Số lượng" })));
        }
        return new("Tổng quan", [44, 24, 24, 20, 80], rows);

        XlsxRow Figure(string label, Func<StockFigures, long> read, string note, bool total = false) =>
            new(total ? XlsxRowKind.Total : XlsxRowKind.Data, label, read(now), read(then), read(now) - read(then), note);
    }

    private XlsxTable Goods()
    {
        var rows = Heading("KHO THEO SẢN PHẨM");
        rows.Add(Text(PriceNote));
        rows.Add(Header("Mã sản phẩm", "Tên sản phẩm", "Phân loại", "Loại sản phẩm", "Danh mục chính", "Tồn đầu", "Nhập", "Xuất bán", "Hoàn", "Vỡ, hỏng",
            "Lệch thừa", "Lệch thiếu", "Tồn cuối", "Giá vốn bình quân (VND)", "Giá trị tồn (VND)", "Giá nhập gần nhất (tệ)", "Tỷ giá gần nhất",
            "Giá nhập gần nhất (VND)", "Giá bán hiện tại (VND)", "Lãi gộp dự kiến mỗi cái (VND)", "Lãi gộp dự kiến (%)"));
        rows.AddRange(Report.Items(StockReportOptions.ByProduct, "name", false).Select(x => Data([x.Sku, x.Name, x.VariantName, x.TypeName, x.CategoryName,
            .. Quantities(x.Figures), x.AvgCostVnd, x.Figures.ClosingValueVnd, x.LastPurchaseCny, x.LastPurchaseRate, x.LastPurchaseVnd,
            x.PriceVnd, x.MarginVnd, x.MarginPercent])));
        rows.Add(Total(["Tổng cộng", null, null, null, null, .. Quantities(Report.Current), null, Report.Current.ClosingValueVnd, null, null, null, null, null, null]));
        return new("Theo sản phẩm", [24, 44, 18, 20, 30, 10, 10, 10, 10, 10, 10, 10, 10, 18, 18, 16, 14, 18, 18, 20, 14], rows);
    }

    private XlsxTable Group(string sheet, string column, string view)
    {
        var rows = Heading("KHO " + sheet.ToUpperInvariant());
        rows.Add(Text((view == StockReportOptions.ByCategory ? "Mỗi sản phẩm chỉ tính một lần, vào danh mục chính của nó. " : "")
            + "Giá vốn, giá bán và lãi mỗi cái là số bình quân theo hàng còn trong kho. " + PriceNote));
        rows.Add(Header(column, "Số món", "Tồn đầu", "Nhập", "Xuất bán", "Hoàn", "Vỡ, hỏng", "Lệch thừa", "Lệch thiếu", "Tồn cuối",
            "Giá vốn bình quân (VND)", "Giá trị tồn (VND)", "Giá bán bình quân (VND)", "Lãi gộp dự kiến mỗi cái (VND)", "Lãi gộp dự kiến (%)", "Lãi gộp dự kiến cả tồn (VND)"));
        var items = Report.Items(view, "name", false);
        rows.AddRange(items.Select(x => Data([x.Name, x.VariantCount, .. Quantities(x.Figures), x.AvgCostVnd, x.Figures.ClosingValueVnd,
            x.PriceVnd, x.MarginVnd, x.MarginPercent, x.ExpectedProfitVnd])));
        rows.Add(Total(["Tổng cộng", items.Sum(x => x.VariantCount), .. Quantities(Report.Current), null, Report.Current.ClosingValueVnd, null, null, null, items.Sum(x => x.ExpectedProfitVnd)]));
        return new(sheet, [36, 10, 10, 10, 10, 10, 10, 10, 10, 10, 18, 18, 18, 20, 14, 22], rows);
    }

    private static object?[] Quantities(StockFigures x) => [x.OpeningQuantity, x.ReceivedQuantity, x.SoldQuantity, x.ReturnedQuantity, x.DamagedQuantity,
        x.SurplusQuantity, x.ShortageQuantity, x.ClosingQuantity];

    private XlsxTable Differences()
    {
        var rows = Heading("TỒN LỆCH");
        rows.Add(Text("Mỗi lần kiểm kê hoặc điều chỉnh làm đổi số tồn. Hàng vỡ, hỏng nằm ở cột riêng của các bảng khác."));
        rows.Add(Header("Thời gian", "Cách ghi", "Mã sản phẩm", "Tên sản phẩm", "Máy ghi", "Đếm được", "Chênh lệch", "Giá vốn (VND)", "Giá trị lệch (VND)", "Phiếu kiểm kê", "Lý do", "Người làm"));
        rows.AddRange(Discrepancies.Select(x => Data(XlsxRows.VietnamTime(x.OccurredAt), x.Kind == "stocktake" ? "Kiểm kê" : "Điều chỉnh", x.Sku,
            FullName(x.ProductName, x.VariantName), x.SystemQuantity, x.CountedQuantity, x.Delta, x.UnitCostVnd, x.ValueVnd, x.StocktakeCode, x.Reason, x.ActorName)));
        rows.Add(Total("Tổng cộng", null, null, null, null, null, Discrepancies.Sum(x => (long)x.Delta), null, Discrepancies.Sum(x => x.ValueVnd), null, null, null));
        return new("Tồn lệch", [18, 14, 24, 44, 10, 10, 12, 16, 18, 18, 44, 22], rows);
    }

    private XlsxTable Purchases()
    {
        var rows = Heading("PHIẾU NHẬP TRONG KỲ");
        rows.Add(Text("Thành tiền = số lượng × giá nhập lúc chốt phiếu. Phiếu tệ: giá VND = giá tệ × tỷ giá của phiếu, làm tròn đến đồng, chưa cộng phí."));
        rows.Add(Header("Ngày chốt", "Mã phiếu", "Nhà cung cấp", "Mã sản phẩm", "Tên sản phẩm", "Số lượng", "Loại tiền", "Giá tệ", "Tỷ giá", "Giá nhập (VND)",
            "Thành tiền (tệ)", "Thành tiền (VND)", "Giá vốn sau khi sửa (VND)"));
        rows.AddRange(Receipts.Select(x => Data(XlsxRows.VietnamTime(x.PostedAt), x.Code, x.SupplierName, x.Sku, FullName(x.ProductName, x.VariantName), x.Quantity,
            x.Currency == CnyCosts.Cny ? "Tệ" : "VND", x.UnitCostCny, x.ExchangeRate, x.UnitCostVnd, x.Quantity * x.UnitCostCny, x.Quantity * x.UnitCostVnd, x.CorrectedUnitCostVnd)));
        rows.Add(Total("Tổng cộng", null, null, null, null, Receipts.Sum(x => (long)x.Quantity), null, null, null, null,
            Receipts.Sum(x => x.Quantity * (x.UnitCostCny ?? 0)), Receipts.Sum(x => x.Quantity * (x.UnitCostVnd ?? 0)), null));
        return new("Phiếu nhập trong kỳ", [18, 18, 26, 24, 44, 10, 10, 14, 12, 16, 16, 18, 20], rows);
    }

    private static string FullName(string product, string? variant) => string.IsNullOrWhiteSpace(variant) ? product : $"{product} — {variant}";
}
