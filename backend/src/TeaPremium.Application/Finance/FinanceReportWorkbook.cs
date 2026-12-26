using System.Globalization;
using TeaPremium.Application.Export;
using TeaPremium.Application.Results;
using TeaPremium.Application.Time;
using TeaPremium.Domain.Finance;
using static TeaPremium.Application.Export.XlsxRow;

namespace TeaPremium.Application.Finance;

public sealed record FinanceExportFile(string FileName, byte[] Content);

public interface IFinanceExportQuery
{
    Task<Result<FinanceExportFile>> ExportAsync(ReportPeriod period, bool includeBackfilled, DateTimeOffset now, CancellationToken ct);
}

/// <summary>BR-FIN-09: lays the figures of the finance screens out as one workbook. It adds up nothing the reports did not.</summary>
/// <param name="Goods">One report per <see cref="ProductReportGroupBy"/> value.</param>
public sealed record FinanceReportWorkbook(ReportPeriod Period, DateTimeOffset GeneratedAt, bool IncludeBackfilled,
    PnlReportView Pnl, PnlReportView PnlBefore, ChannelReportView Channels, ChannelReportView Sources,
    CashflowReportView Cashflow, CashflowReportView CashflowBefore, IReadOnlyList<ProductReportView> Goods, SlowStockReportView SlowStock,
    CustomerReportView Customers, CustomerReportView CustomersBefore, ExpensePage Expenses)
{
    public Result<FinanceExportFile> Write(RevenueExportLimits limits)
    {
        var content = XlsxRows.Write(
        [
            Overview(), ProfitAndLoss(), ByChannel("Kênh bán", "Kênh chốt đơn", Channels), ByChannel("Nguồn khách", "Nguồn khách", Sources), Cash(),
            Products("Sản phẩm", ProductReportGroupBy.Product), Products("Loại sản phẩm", ProductReportGroupBy.Type),
            Products("Chất liệu", ProductReportGroupBy.Material), Products("Nghệ nhân", ProductReportGroupBy.Artisan),
            Slow(), People(), Costs()
        ], GeneratedAt, limits.MaxDataRows, limits.MaxBytes);
        return content.IsSuccess
            ? Result.Success(new FinanceExportFile($"bao-cao-tai-chinh_{Period.FileStamp}.xlsx", content.Value))
            : Result.Failure<FinanceExportFile>(content.Error);
    }

    private string BeforeLabel => Period.Previous().Label;

    private List<XlsxRow> Heading(string title) =>
    [
        Title($"{title} — {Period.Label}"),
        Text($"{(IncludeBackfilled ? "Gồm" : "Không gồm")} đơn lịch sử. Giờ Việt Nam. Xuất lúc {XlsxRows.VietnamTime(GeneratedAt)}.")
    ];

    private static XlsxRow Compared(string label, long now, long before, string note, bool total = false) =>
        new(total ? XlsxRowKind.Total : XlsxRowKind.Data, label, now, before, checked(now - before), note);

    private XlsxTable Overview()
    {
        var rows = Heading("BÁO CÁO TÀI CHÍNH");
        rows.AddRange([
            Blank,
            Header("Chỉ tiêu", Period.Label, BeforeLabel, "Chênh lệch", "Giải thích"),
            Compared("Số đơn đã giao", Pnl.DeliveredOrdersCount, PnlBefore.DeliveredOrdersCount, "Đơn có ngày giao thành công trong kỳ."),
            Compared("Doanh thu thuần (VND)", Pnl.NetRevenueVnd, PnlBefore.NetRevenueVnd, "Tiền hàng sau giảm giá, cộng phí giao thu của khách, trừ tiền hoàn."),
            Compared("Lãi gộp (VND)", Pnl.GrossProfitVnd, PnlBefore.GrossProfitVnd, "Doanh thu thuần trừ giá vốn hàng bán."),
            Compared("Lãi ròng (VND)", Pnl.NetProfitVnd, PnlBefore.NetProfitVnd, "Còn lại sau khi trừ mọi chi phí. Số âm là lỗ.", true),
            Compared("Tiền vào (VND)", Cashflow.TotalCashInflowVnd, CashflowBefore.TotalCashInflowVnd, "Tiền thật nhận được trong kỳ: chuyển khoản, tiền mặt, tiền thu hộ đã đối soát."),
            Compared("Tiền hoàn khách (VND)", Cashflow.TotalCashOutflowVnd, CashflowBefore.TotalCashOutflowVnd, "Tiền thật đã trả lại khách trong kỳ."),
            Compared("Tiền thu hộ đang chờ (VND)", Cashflow.PendingCodAmountVnd, CashflowBefore.PendingCodAmountVnd, "Tiền đơn vị vận chuyển chưa trả, tính tới lúc xuất file nên hai cột bằng nhau."),
            Compared("Khách mua trong kỳ", Customers.ActiveCustomersCount, CustomersBefore.ActiveCustomersCount, "Số khách có đơn đã giao trong kỳ."),
            Compared("Chi phí đã nhập (VND)", Cashflow.ExpensesInPeriodVnd, CashflowBefore.ExpensesInPeriodVnd, "Tổng các khoản ở sheet Chi phí chi tiết."),
            Blank,
            Title("Dữ liệu đã đủ chưa?"),
            .. Completeness(Pnl.Completeness),
            .. Unless(SlowStock.WarningMessage)
        ]);
        if (Period.ToUtc > GeneratedAt.UtcDateTime) rows.Add(Text("Kỳ này chưa hết nên số còn thay đổi; cột so sánh là cả kỳ trước."));
        return new("Tổng quan", [40, 24, 24, 20, 90], rows);
    }

    private static IEnumerable<XlsxRow> Unless(string? warning) => warning is null ? [] : [Text(warning)];

    private static IEnumerable<XlsxRow> Completeness(FinanceCompletenessView state)
    {
        if (state.IsComplete) yield return Text("Đủ dữ liệu để tính lãi.");
        else
        {
            yield return Text("CẢNH BÁO: lãi chưa chính xác vì còn thiếu dữ liệu dưới đây.");
            foreach (var (count, text) in new[]
            {
                (state.MissingOrderLineCostCount, "dòng hàng đã bán chưa có giá vốn"),
                (state.MissingMovementCostCount, "biến động kho chưa có giá vốn"),
                (state.MissingShippingCostCount, "vận đơn chưa nhập phí vận chuyển"),
                (state.UnsettledCodOrdersCount, "đơn thu hộ chưa đối soát"),
                (state.StaleShippingOrdersCount, "đơn đang giao quá 10 ngày")
            })
                if (count > 0) yield return Text($"{count} {text}.");
        }
        if (state.UnreturnedFailedShipmentsCount > 0)
            yield return Text($"{state.UnreturnedFailedShipmentsCount} vận đơn giao thất bại chưa xác nhận hàng về kho; nếu mất hàng thì lãi thật thấp hơn.");
    }

    private XlsxTable ProfitAndLoss()
    {
        var rows = Heading("LÃI LỖ");
        rows.Add(Header("Khoản mục", Period.Label, BeforeLabel, "Chênh lệch", "Giải thích"));
        rows.AddRange([
            Line("Doanh thu hàng", x => x.GrossMerchandiseVnd, "Tiền hàng sau giảm giá của các đơn đã giao."),
            Line("(+) Phí vận chuyển thu khách", x => x.ShippingFeeRevenueVnd, "Phí giao hàng khách trả."),
            Line("(−) Hoàn tiền", x => x.RefundsVnd, "Hoàn tiền do trả hàng hoặc điều chỉnh."),
            Line("(=) Doanh thu thuần", x => x.NetRevenueVnd, "Doanh thu hàng + phí thu khách − hoàn tiền.", true),
            Line("(−) Giá vốn hàng bán", x => x.SoldCogsVnd, "Số lượng × giá vốn của từng dòng hàng đã giao."),
            Line("(+) Giá vốn hàng trả về kho", x => x.ReturnRestockCogsVnd, "Hàng khách trả đã nhập lại kho."),
            Line("Giá vốn thuần", x => x.CogsVnd, "Giá vốn hàng bán − giá vốn hàng trả về."),
            Line("(=) Lãi gộp", x => x.GrossProfitVnd, "Doanh thu thuần − giá vốn thuần.", true),
            Line("(−) Chi phí bán hàng", x => x.OperatingCostVnd, "Tổng 10 dòng chi tiết ngay dưới."),
            Line("   Phí vận chuyển chiều đi", x => x.OperatingCostBreakdown.ShipmentShippingCostVnd, "Phí shop trả đơn vị vận chuyển."),
            Line("   Phí vận chuyển hoàn hàng", x => x.OperatingCostBreakdown.ShipmentReturnCostVnd, "Phí chở hàng hoàn về."),
            Line("   Phí thu hộ (COD)", x => x.OperatingCostBreakdown.CodSettlementFeesVnd, "Phí bị trừ khi đối soát tiền thu hộ."),
            Line("   Hàng gửi đổi cho khách", x => x.OperatingCostBreakdown.ReplacementOutCostVnd, "Giá vốn cái mới gửi thay."),
            Line("   Trừ hàng gửi đổi quay về kho", x => -x.OperatingCostBreakdown.ReplacementReturnedCostVnd, "Cái gửi thay bị trả về nên giảm chi phí."),
            Line("   Hư hỏng trong kho", x => x.OperatingCostBreakdown.DamageMovementCostVnd, "Giá vốn hàng ghi vỡ, hỏng."),
            Line("   Lệch kho khi kiểm kê, điều chỉnh", x => x.OperatingCostBreakdown.AdjustmentStocktakeNetCostVnd, "Thiếu làm tăng chi phí, thừa làm giảm."),
            Line("   Hàng mất khi giao", x => x.OperatingCostBreakdown.LostShipmentNetCostVnd, "Đã trừ hàng tìm lại được."),
            Line("   Sửa giá vốn", x => x.OperatingCostBreakdown.CostCorrectionNetVnd, "Phần chênh của hàng đã xuất kho trước khi sửa giá vốn."),
            Line("   Đóng gói và chi phí bán hàng khác", x => x.OperatingCostBreakdown.OperatingExpensesVnd, "Đóng gói, vận chuyển khác, phí thanh toán, hao hụt khác đã nhập ở Chi phí."),
            Line("(=) Lãi sau chi phí bán hàng", x => x.ContributionMargin1Vnd, "Lãi gộp − chi phí bán hàng.", true),
            Line("(−) Chi phí marketing", x => x.MarketingExpenseVnd, "Các khoản nhóm marketing trong kỳ."),
            Line("(=) Lãi sau marketing", x => x.ContributionMargin2Vnd, "Lãi sau chi phí bán hàng − marketing.", true),
            Line("(−) Chi phí cố định và khác", x => x.FixedAndOtherExpenseVnd, "Mặt bằng, lương, phần mềm và khoản khác."),
            Line("(=) Lãi ròng", x => x.NetProfitVnd, "Số cuối cùng. Số âm là lỗ.", true),
            Blank,
            .. Completeness(Pnl.Completeness)
        ]);
        return new("Lãi lỗ", [40, 24, 24, 20, 80], rows);

        XlsxRow Line(string label, Func<PnlReportView, long> read, string note, bool total = false) => Compared(label, read(Pnl), read(PnlBefore), note, total);
    }

    private XlsxTable ByChannel(string sheet, string column, ChannelReportView report)
    {
        var rows = Heading(sheet.ToUpperInvariant());
        rows.Add(Text("Lãi sau marketing ở đây = lãi gộp − marketing, chưa trừ chi phí bán hàng và chi phí cố định. Tổng khớp sheet Lãi lỗ."));
        rows.Add(Header(column, "Số đơn", "Doanh thu hàng (VND)", "Phí giao thu khách (VND)", "Hoàn tiền (VND)", "Doanh thu thuần (VND)", "Giá vốn thuần (VND)",
            "Lãi gộp (VND)", "Marketing (VND)", "Lãi sau marketing (VND)"));
        rows.AddRange(report.Items.Select(x => Data(Dimension(x.Key), x.DeliveredOrdersCount, x.GrossMerchandiseVnd, x.ShippingFeeRevenueVnd, x.RefundsVnd,
            x.NetRevenueVnd, x.CogsVnd, x.GrossProfitVnd, x.MarketingExpenseVnd, x.ProfitAfterMarketingVnd)));
        if (report.UnmappedMarketingVnd != 0)
            rows.Add(Data("Marketing chưa gắn vào dòng nào", null, null, null, null, null, null, null, report.UnmappedMarketingVnd, -report.UnmappedMarketingVnd));
        var t = report.Totals;
        rows.Add(Total("Tổng cộng", t.DeliveredOrdersCount, t.GrossMerchandiseVnd, t.ShippingFeeRevenueVnd, t.RefundsVnd, t.NetRevenueVnd, t.CogsVnd,
            t.GrossProfitVnd, t.TotalMarketingExpenseVnd, t.ProfitAfterMarketingVnd));
        return new(sheet, [32, 10, 20, 22, 18, 20, 20, 20, 18, 22], rows);
    }

    private XlsxTable Cash()
    {
        var rows = Heading("DÒNG TIỀN");
        rows.AddRange([
            Header("Khoản mục", Period.Label, BeforeLabel, "Chênh lệch", "Giải thích"),
            Line("Chuyển khoản", x => x.BankTransferInflowVnd, "Tiền khách chuyển khoản đã xác nhận."),
            Line("Tiền mặt", x => x.CashInflowVnd, "Tiền mặt đã nhận."),
            Line("Thu hộ thực nhận", x => x.CodSettlementNetReceivedVnd, "Tiền đơn vị vận chuyển trả, đã trừ phí."),
            Line("   Thu hộ trước khi trừ phí", x => x.CodSettlementGrossVnd, "Tổng tiền đơn vị vận chuyển đã thu của khách."),
            Line("   Phí thu hộ bị trừ", x => x.CodSettlementFeeVnd, "Đơn vị vận chuyển giữ lại."),
            Line("(=) Tổng tiền vào", x => x.TotalCashInflowVnd, "Chuyển khoản + tiền mặt + thu hộ thực nhận.", true),
            Line("Hoàn tiền trả hàng", x => x.RefundBreakdown.ReturnVnd, "Khách trả hàng."),
            Line("Hoàn tiền hủy đơn", x => x.RefundBreakdown.CancellationVnd, "Đơn đã trả tiền rồi hủy."),
            Line("Hoàn tiền trả thừa", x => x.RefundBreakdown.OverpaymentVnd, "Khách chuyển dư."),
            Line("Hoàn tiền điều chỉnh", x => x.RefundBreakdown.AdjustmentVnd, "Bớt tiền sau khi mua."),
            Line("(=) Tổng tiền hoàn", x => x.TotalCashOutflowVnd, "Cộng bốn dòng hoàn tiền.", true),
            Line("Tiền vào trừ tiền hoàn", x => x.NetCashflowVnd, "Chưa trừ các khoản chi phí shop tự trả.", true),
            Line("Thu hộ đang chờ", x => x.PendingCodAmountVnd, "Tính tới lúc xuất file, không theo kỳ."),
            Line("Chi phí đã nhập trong kỳ", x => x.ExpensesInPeriodVnd, "Để tham khảo, không trừ vào dòng tiền ở trên.")
        ]);
        return new("Dòng tiền", [36, 24, 24, 20, 70], rows);

        XlsxRow Line(string label, Func<CashflowReportView, long> read, string note, bool total = false) => Compared(label, read(Cashflow), read(CashflowBefore), note, total);
    }

    private XlsxTable Products(string sheet, string groupBy)
    {
        var report = Goods.Single(x => x.GroupBy == groupBy);
        var single = groupBy == ProductReportGroupBy.Product;
        var rows = Heading(("Bán theo " + sheet).ToUpper(CultureInfo.InvariantCulture));
        rows.Add(Text("Giảm giá của đơn được chia vào từng dòng hàng theo giá trị. Chưa trừ hoàn tiền và chi phí. Tổng khớp doanh thu hàng và giá vốn ở sheet Lãi lỗ."));
        rows.Add(Header([.. single ? new object?[] { "Mã" } : [], sheet, "Số đơn", "Số lượng bán", "Tiền hàng (VND)", "Giảm giá (VND)", "Doanh thu hàng (VND)", "Giá vốn (VND)", "Lãi gộp (VND)", "Dòng thiếu giá vốn"]));
        rows.AddRange(report.Items.Select(x => Data([.. single ? new object?[] { x.Code } : [], x.Name, x.OrdersCount, x.QuantitySold, x.GrossLineTotalVnd,
            x.AllocatedDiscountVnd, x.LineNetRevenueVnd, x.SoldCogsVnd, x.LineGrossProfitVnd, x.MissingCostLinesCount])));
        var t = report.Totals;
        rows.Add(Total([.. single ? new object?[] { null } : [], "Tổng cộng", t.DeliveredOrdersCount, t.QuantitySold, t.GrossLineTotalVnd, t.AllocatedDiscountVnd,
            t.LineNetRevenueVnd, t.SoldCogsVnd, t.LineGrossProfitVnd, t.MissingCostLinesCount]));
        rows.Add(Text("Một đơn có nhiều món được đếm ở từng món, nên cộng cột Số đơn có thể lớn hơn dòng tổng."));
        return new(sheet, single ? [24, 44, 10, 14, 18, 18, 20, 18, 18, 18] : [44, 10, 14, 18, 18, 20, 18, 18, 18], rows);
    }

    private XlsxTable Slow()
    {
        var rows = Heading("HÀNG TỒN LÂU");
        rows.Add(Text($"Hàng còn trong kho mà {SlowStock.DaysThreshold} ngày chưa bán được cái nào. Tính tới lúc xuất file, không theo kỳ."));
        rows.Add(Header("Mã sản phẩm", "Tên sản phẩm", "Phân loại", "Loại sản phẩm", "Chất liệu", "Nghệ nhân", "Tồn", "Đang giữ", "Giá vốn bình quân (VND)", "Tiền đang nằm (VND)", "Bán lần cuối", "Số ngày chưa bán"));
        rows.AddRange(SlowStock.Items.Select(x => Data(x.Sku, x.ProductName, x.VariantName, x.ProductTypeName, x.MaterialName, x.ArtisanName, x.OnHand, x.Reserved,
            x.AvgCostVnd, x.InventoryValueVnd, x.LastSaleAtUtc is { } at ? XlsxRows.VietnamTime(at) : "Chưa bán lần nào", x.DaysWithoutSale)));
        rows.Add(Total("Tổng cộng", null, null, null, null, null, SlowStock.TotalOnHandQuantity, null, null, SlowStock.InventoryValueVnd, null, null));
        rows.AddRange(Unless(SlowStock.WarningMessage));
        return new("Hàng tồn lâu", [24, 44, 18, 20, 24, 24, 8, 10, 20, 20, 20, 18], rows);
    }

    private XlsxTable People()
    {
        var rows = Heading("KHÁCH HÀNG");
        rows.AddRange([
            Text("Chỉ có số tổng, không có tên, số điện thoại hay địa chỉ khách."),
            Header("Chỉ tiêu", Period.Label, BeforeLabel, "Chênh lệch", "Giải thích"),
            Line("Khách mua trong kỳ", x => x.ActiveCustomersCount, "Khách có đơn đã giao trong kỳ.", true),
            Line("   Khách mới", x => x.NewCustomersCount, "Trước kỳ chưa mua lần nào."),
            Line("   Khách quay lại", x => x.ReturningCustomersCount, "Trước kỳ đã từng mua."),
            Line("Đơn của khách mới", x => x.NewCustomerOrdersCount, "Số đơn đã giao."),
            Line("Đơn của khách quay lại", x => x.ReturningCustomerOrdersCount, "Số đơn đã giao."),
            Line("Tiền hàng từ khách mới (VND)", x => x.NewCustomerGrossMerchandiseVnd, "Sau giảm giá, chưa trừ hoàn tiền."),
            Line("Tiền hàng từ khách quay lại (VND)", x => x.ReturningCustomerGrossMerchandiseVnd, "Sau giảm giá, chưa trừ hoàn tiền."),
            Line("Giá trị trung bình một đơn (VND)", x => x.AverageOrderValueVnd, "Tiền hàng chia số đơn."),
            Line("Khách từng mua", x => x.CustomersWithPurchasesCount, "Trong số khách mua trong kỳ, tính cả các lần mua trước."),
            Line("Khách mua từ hai lần", x => x.RepeatCustomersCount, "Tính cả các lần mua trước."),
            Data("Tỷ lệ mua lại (%)", Customers.RepeatPurchaseRatePercent, CustomersBefore.RepeatPurchaseRatePercent,
                Customers.RepeatPurchaseRatePercent - CustomersBefore.RepeatPurchaseRatePercent, "Khách mua từ hai lần chia khách từng mua.")
        ]);
        return new("Khách hàng", [38, 24, 24, 20, 70], rows);

        XlsxRow Line(string label, Func<CustomerReportView, long> read, string note, bool total = false) => Compared(label, read(Customers), read(CustomersBefore), note, total);
    }

    private XlsxTable Costs()
    {
        var rows = Heading("CHI PHÍ CHI TIẾT");
        rows.Add(Text("Các khoản tự nhập ở mục Chi phí. Phí vận đơn, phí thu hộ và hàng hỏng do máy tính nằm ở sheet Lãi lỗ."));
        rows.Add(Header("Ngày", "Nhóm", "Nhóm nhỏ", "Kênh", "Nội dung", "Số tiền (VND)"));
        rows.AddRange(Expenses.Items.Select(x => Data(x.IncurredOn.ToString("dd/MM/yyyy", CultureInfo.InvariantCulture), Category(x.Category), x.Subcategory,
            x.Channel is null ? null : Dimension(x.Channel), x.Description, x.AmountVnd)));
        rows.Add(Total("Tổng cộng", null, null, null, null, Expenses.TotalAmountVnd));
        return new("Chi phí chi tiết", [14, 24, 24, 22, 60, 20], rows);
    }

    // Same words as the finance screens.
    private static string Category(string value) => value switch
    {
        "marketing" => "Marketing",
        "fixed" => "Chi phí cố định",
        "packaging" => "Đóng gói",
        "shipping_other" => "Vận chuyển khác",
        "payment_fee" => "Phí thanh toán",
        "damage_other" => "Hao hụt / vỡ khác",
        _ => "Chi phí khác"
    };

    private static string Dimension(string value) => value switch
    {
        "web" => "Website",
        "zalo_personal" => "Zalo cá nhân",
        "zalo_oa" => "Zalo OA",
        "facebook" => "Facebook",
        "google_ads" => "Google Ads",
        "google_organic" => "Google tự nhiên (SEO)",
        "sms" => "SMS",
        "email" => "Email",
        "offline" => "Trực tiếp / Cửa hàng",
        "phone" => "Điện thoại",
        "referral" => "Giới thiệu",
        "direct" => "Truy cập trực tiếp",
        "legacy" => "Khách cũ",
        "other" => "Khác",
        "unknown" => "Chưa rõ",
        _ => value
    };
}
