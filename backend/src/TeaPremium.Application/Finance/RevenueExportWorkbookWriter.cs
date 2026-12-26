using System.Globalization;
using System.Xml;
using TeaPremium.Application.Export;
using TeaPremium.Application.Results;
using TeaPremium.Application.Time;
using TeaPremium.Domain.Finance;
using TeaPremium.Domain.Orders;
using static TeaPremium.Application.Export.XlsxParts;

namespace TeaPremium.Application.Finance;

public sealed record RevenueExportLimits(int MaxDataRows, int MaxBytes)
{
    public static readonly RevenueExportLimits Default = new(
        RevenueExportConstants.DefaultMaxDataRows,
        RevenueExportConstants.DefaultMaxBytes);
}

/// <summary>
/// Pure-BCL OOXML (.xlsx) workbook writer using ZipArchive + XmlWriter (0 external NuGet packages),
/// symmetric with TabularImportFile.cs.
/// Guarantees:
/// - Number format "#,##0" for all VND / integer cells.
/// - All text cells emitted as t="inlineStr" (zero sharedStrings, zero &lt;f&gt; formula elements).
/// - Anti-formula-injection sanitization via RevenueExportFormulaSanitizer on every text cell.
/// - Hard caps on row count (50,000) and byte budget (32 MiB compressed and uncompressed XML) to prevent OOM.
/// </summary>
public static class RevenueExportWorkbookWriter
{
    public static Result<byte[]> Write(RevenueExportDataset dataset, RevenueExportLimits? limits = null)
    {
        var effectiveLimits = limits ?? RevenueExportLimits.Default;
        var totalDataRows = (long)dataset.Orders.Count + dataset.PriorPeriodRefunds.Count;
        if (totalDataRows > effectiveLimits.MaxDataRows)
        {
            return Result.Failure<byte[]>(Error.BusinessRule(
                "export_limit_exceeded",
                $"Dữ liệu xuất vượt quá giới hạn tối đa {effectiveLimits.MaxDataRows:N0} dòng. Vui lòng xuất theo từng tháng."));
        }

        var content = Build(
            [
                new(RevenueExportConstants.SummarySheetName, w => WriteSummarySheet(w, dataset)),
                new(RevenueExportConstants.OrdersSheetName, w => WriteOrdersSheet(w, dataset)),
                new(RevenueExportConstants.PriorPeriodRefundsSheetName, w => WritePriorRefundsSheet(w, dataset))
            ],
            dataset.GeneratedAtUtc,
            effectiveLimits.MaxBytes);
        return content is not null
            ? Result.Success(content)
            : Result.Failure<byte[]>(Error.BusinessRule(
                "export_limit_exceeded",
                $"Dung lượng tệp xuất vượt quá giới hạn tối đa {effectiveLimits.MaxBytes / (1024 * 1024)} MiB. Vui lòng xuất theo từng tháng."));
    }

    private static void WriteSummarySheet(XmlWriter w, RevenueExportDataset dataset)
    {
        w.WriteStartElement("worksheet", SheetNs);
        WriteCols(w, [18, 16, 20, 18, 22, 18, 20, 20, 24]);
        w.WriteStartElement("sheetData", SheetNs);

        var row = 1;
        var periodLabel = dataset.Month.HasValue
            ? FormattableString.Invariant($"Tháng {dataset.Month.Value:D2}/{dataset.Year:D4}")
            : FormattableString.Invariant($"Năm {dataset.Year:D4}");
        var generatedVn = dataset.GeneratedAtUtc.ToOffset(BusinessCalendar.VietnamOffset)
            .ToString("yyyy-MM-dd HH:mm:ss", CultureInfo.InvariantCulture) + " (+07:00)";

        WriteTextRow(w, row++, [$"BÁO CÁO DOANH THU — {periodLabel}"], StyleTitleBold);
        WriteTextRow(w, row++, [
            "Kỳ báo cáo (giờ VN):",
            FormattableString.Invariant($"{dataset.FromDate:yyyy-MM-dd} đến trước {dataset.ToDate:yyyy-MM-dd}"),
            "Gồm đơn lịch sử:",
            dataset.IncludeBackfilled ? "Có" : "Không",
            "Thời điểm xuất:",
            generatedVn
        ], StyleText);
        WriteTextRow(w, row++, [$"Ghi chú: {RevenueExportConstants.AccountingNote}"], StyleTitleBold);
        row++; // Blank spacer row

        WriteTextRow(w, row++, [
            "Tháng",
            "Số đơn giao",
            "Tiền hàng (VND)",
            "Giảm giá (VND)",
            "Doanh thu hàng R1 (VND)",
            "Phí ship S (VND)",
            "Tổng tiền đơn (VND)",
            "Hoàn tiền RF (VND)",
            "Doanh thu thuần NR (VND)"
        ], StyleHeader);

        foreach (var m in dataset.MonthlySummaries)
        {
            StartRow(w, row);
            WriteStringCell(w, 1, row, FormattableString.Invariant($"{m.Year:D4}-{m.Month:D2}"), StyleText);
            WriteNumberCell(w, 2, row, m.DeliveredOrdersCount, StyleNumber);
            WriteNumberCell(w, 3, row, m.SubtotalVnd, StyleNumber);
            WriteNumberCell(w, 4, row, m.DiscountVnd, StyleNumber);
            WriteNumberCell(w, 5, row, m.GrossMerchandiseVnd, StyleNumber);
            WriteNumberCell(w, 6, row, m.ShippingFeeRevenueVnd, StyleNumber);
            WriteNumberCell(w, 7, row, m.OrderTotalVnd, StyleNumber);
            WriteNumberCell(w, 8, row, m.RefundsVnd, StyleNumber);
            WriteNumberCell(w, 9, row, m.NetRevenueVnd, StyleNumber);
            w.WriteEndElement();
            row++;
        }

        // Totals row
        StartRow(w, row);
        WriteStringCell(w, 1, row, "Tổng cộng", StyleTotalLabel);
        WriteNumberCell(w, 2, row, dataset.Totals.DeliveredOrdersCount, StyleTotalNumber);
        WriteNumberCell(w, 3, row, dataset.Totals.SubtotalVnd, StyleTotalNumber);
        WriteNumberCell(w, 4, row, dataset.Totals.DiscountVnd, StyleTotalNumber);
        WriteNumberCell(w, 5, row, dataset.Totals.GrossMerchandiseVnd, StyleTotalNumber);
        WriteNumberCell(w, 6, row, dataset.Totals.ShippingFeeRevenueVnd, StyleTotalNumber);
        WriteNumberCell(w, 7, row, dataset.Totals.OrderTotalVnd, StyleTotalNumber);
        WriteNumberCell(w, 8, row, dataset.Totals.TotalRefundsVnd, StyleTotalNumber);
        WriteNumberCell(w, 9, row, dataset.Totals.NetRevenueVnd, StyleTotalNumber);
        w.WriteEndElement();
        row += 2;

        // Reconciliation block tying Sheet 2 (in-period orders) - Sheet 3 (prior-period refunds) == P&L.NR
        WriteTextRow(w, row++, ["ĐỐI SOÁT DOANH THU THUẦN (KHỚP 100% P&L.NR)"], StyleTitleBold);
        WriteTextRow(w, row++, ["Khoản mục", "Giá trị (VND)"], StyleHeader);
        WriteReconciliationRow(w, row++, "Tổng tiền đơn ghi nhận trong kỳ (R1 + S)", dataset.Totals.OrderTotalVnd, isTotal: false);
        WriteReconciliationRow(w, row++, "Hoàn tiền đơn ghi nhận trong kỳ (Sheet 2)", dataset.Totals.InPeriodOrderRefundsVnd, isTotal: false);
        WriteReconciliationRow(w, row++, "Doanh thu thuần trên bảng đơn ghi nhận (Sheet 2)", dataset.Totals.OrdersSheetNetRevenueVnd, isTotal: false);
        WriteReconciliationRow(w, row++, $"{RevenueExportConstants.PriorPeriodRefundsTitle} (Sheet 3)", dataset.Totals.PriorPeriodRefundsVnd, isTotal: false);
        WriteReconciliationRow(w, row++, "Tổng Doanh thu thuần đối soát (NR = R1 + S - RF)", dataset.Totals.NetRevenueVnd, isTotal: true);

        w.WriteEndElement();
        w.WriteEndElement();
    }

    private static void WriteOrdersSheet(XmlWriter w, RevenueExportDataset dataset)
    {
        w.WriteStartElement("worksheet", SheetNs);
        WriteCols(w, [18, 14, 14, 18, 16, 16, 18, 18, 20, 22, 22]);
        w.WriteStartElement("sheetData", SheetNs);

        var row = 1;
        WriteTextRow(w, row++, ["DANH SÁCH ĐƠN GHI NHẬN DOANH THU TRONG KỲ"], StyleTitleBold);
        WriteTextRow(w, row++, [$"Ghi chú: {RevenueExportConstants.AccountingNote}"], StyleTitleBold);
        row++;

        WriteTextRow(w, row++, [
            "Mã đơn",
            "Ngày giao",
            "Ngày thu tiền",
            "Tiền hàng (VND)",
            "Giảm giá (VND)",
            "Phí ship (VND)",
            "Tổng tiền (VND)",
            "Hoàn tiền (VND)",
            "Doanh thu thuần (VND)",
            "Phương thức thanh toán",
            "Số hóa đơn"
        ], StyleHeader);

        foreach (var order in dataset.Orders)
        {
            StartRow(w, row);
            WriteStringCell(w, 1, row, order.OrderCode, StyleText);
            WriteStringCell(w, 2, row, order.DeliveredDateVn.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture), StyleText);
            WriteStringCell(
                w,
                3,
                row,
                order.PaymentReceivedDateVn.HasValue
                    ? order.PaymentReceivedDateVn.Value.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)
                    : string.Empty,
                StyleText);
            WriteNumberCell(w, 4, row, order.SubtotalVnd, StyleNumber);
            WriteNumberCell(w, 5, row, order.DiscountVnd, StyleNumber);
            WriteNumberCell(w, 6, row, order.ShippingFeeVnd, StyleNumber);
            WriteNumberCell(w, 7, row, order.TotalVnd, StyleNumber);
            WriteNumberCell(w, 8, row, order.RefundsInPeriodVnd, StyleNumber);
            WriteNumberCell(w, 9, row, order.NetRevenueVnd, StyleNumber);
            WriteStringCell(w, 10, row, FormatPaymentMethod(order.PaymentMethod), StyleText);
            WriteStringCell(w, 11, row, order.InvoiceNumber ?? string.Empty, StyleText);
            w.WriteEndElement();
            row++;
        }

        StartRow(w, row);
        WriteStringCell(w, 1, row, "Tổng cộng", StyleTotalLabel);
        WriteStringCell(w, 2, row, string.Empty, StyleTotalLabel);
        WriteStringCell(w, 3, row, string.Empty, StyleTotalLabel);
        WriteNumberCell(w, 4, row, dataset.Totals.SubtotalVnd, StyleTotalNumber);
        WriteNumberCell(w, 5, row, dataset.Totals.DiscountVnd, StyleTotalNumber);
        WriteNumberCell(w, 6, row, dataset.Totals.ShippingFeeRevenueVnd, StyleTotalNumber);
        WriteNumberCell(w, 7, row, dataset.Totals.OrderTotalVnd, StyleTotalNumber);
        WriteNumberCell(w, 8, row, dataset.Totals.InPeriodOrderRefundsVnd, StyleTotalNumber);
        WriteNumberCell(w, 9, row, dataset.Totals.OrdersSheetNetRevenueVnd, StyleTotalNumber);
        WriteStringCell(w, 10, row, string.Empty, StyleTotalLabel);
        WriteStringCell(w, 11, row, string.Empty, StyleTotalLabel);
        w.WriteEndElement();

        w.WriteEndElement();
        w.WriteEndElement();
    }

    private static void WritePriorRefundsSheet(XmlWriter w, RevenueExportDataset dataset)
    {
        w.WriteStartElement("worksheet", SheetNs);
        WriteCols(w, [18, 16, 18, 18, 22, 20, 22]);
        w.WriteStartElement("sheetData", SheetNs);

        var row = 1;
        WriteTextRow(w, row++, [RevenueExportConstants.PriorPeriodRefundsTitle], StyleTitleBold);
        WriteTextRow(w, row++, [$"Ghi chú: {RevenueExportConstants.AccountingNote}"], StyleTitleBold);
        row++;

        WriteTextRow(w, row++, [
            "Mã đơn",
            "Ngày giao đơn",
            "Ngày hoàn tiền",
            "Loại hoàn tiền",
            "Phương thức hoàn tiền",
            "Số tiền hoàn (VND)",
            "Số hóa đơn"
        ], StyleHeader);

        foreach (var refund in dataset.PriorPeriodRefunds)
        {
            StartRow(w, row);
            WriteStringCell(w, 1, row, refund.OrderCode, StyleText);
            WriteStringCell(w, 2, row, refund.OrderDeliveredDateVn.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture), StyleText);
            WriteStringCell(w, 3, row, refund.RefundedDateVn.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture), StyleText);
            WriteStringCell(w, 4, row, FormatRefundKind(refund.RefundKind), StyleText);
            WriteStringCell(w, 5, row, FormatPaymentMethod(refund.RefundMethod), StyleText);
            WriteNumberCell(w, 6, row, refund.AmountVnd, StyleNumber);
            WriteStringCell(w, 7, row, refund.InvoiceNumber ?? string.Empty, StyleText);
            w.WriteEndElement();
            row++;
        }

        StartRow(w, row);
        WriteStringCell(w, 1, row, "Tổng cộng", StyleTotalLabel);
        WriteStringCell(w, 2, row, string.Empty, StyleTotalLabel);
        WriteStringCell(w, 3, row, string.Empty, StyleTotalLabel);
        WriteStringCell(w, 4, row, string.Empty, StyleTotalLabel);
        WriteStringCell(w, 5, row, string.Empty, StyleTotalLabel);
        WriteNumberCell(w, 6, row, dataset.Totals.PriorPeriodRefundsVnd, StyleTotalNumber);
        WriteStringCell(w, 7, row, string.Empty, StyleTotalLabel);
        w.WriteEndElement();

        w.WriteEndElement();
        w.WriteEndElement();
    }

    private static void WriteReconciliationRow(XmlWriter w, int row, string label, long value, bool isTotal)
    {
        StartRow(w, row);
        WriteStringCell(w, 1, row, label, isTotal ? StyleTotalLabel : StyleText);
        WriteNumberCell(w, 2, row, value, isTotal ? StyleTotalNumber : StyleNumber);
        w.WriteEndElement();
    }

    private static string FormatPaymentMethod(string method) => method switch
    {
        PaymentMethod.Cod => "COD",
        PaymentMethod.BankTransfer => "Chuyển khoản",
        PaymentMethod.Cash => "Tiền mặt",
        _ => method
    };

    private static string FormatRefundKind(string kind) => kind switch
    {
        RefundKind.Return => "Trả hàng",
        RefundKind.Adjustment => "Điều chỉnh",
        _ => kind
    };
}
