using System.Globalization;
using System.IO.Compression;
using System.Text;
using System.Xml;
using TeaPremium.Application.Results;
using TeaPremium.Application.Time;
using TeaPremium.Domain.Finance;
using TeaPremium.Domain.Orders;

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
    private const string SheetNs = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
    private const string OfficeRelNs = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
    private const string PackageRelNs = "http://schemas.openxmlformats.org/package/2006/relationships";
    private const string ContentTypesNs = "http://schemas.openxmlformats.org/package/2006/content-types";

    private const int StyleText = 0;
    private const int StyleTitleBold = 1;
    private const int StyleHeader = 2;
    private const int StyleNumber = 3;
    private const int StyleTotalNumber = 4;
    private const int StyleTotalLabel = 5;

    private static readonly Encoding Utf8NoBom = new UTF8Encoding(encoderShouldEmitUTF8Identifier: false);
    private static readonly DateTimeOffset MinDosTimestamp = new(1980, 1, 1, 0, 0, 0, TimeSpan.Zero);
    private static readonly DateTimeOffset MaxDosTimestamp = new(2107, 12, 31, 23, 59, 58, TimeSpan.Zero);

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

        try
        {
            var entryTimestamp = ClampDosTimestamp(dataset.GeneratedAtUtc);
            var uncompressedBudget = new ByteBudget(effectiveLimits.MaxBytes);

            using var output = new CappedMemoryStream(effectiveLimits.MaxBytes);
            using (var archive = new ZipArchive(output, ZipArchiveMode.Create, leaveOpen: true))
            {
                WriteXmlPart(archive, "[Content_Types].xml", entryTimestamp, uncompressedBudget, WriteContentTypes);
                WriteXmlPart(archive, "_rels/.rels", entryTimestamp, uncompressedBudget, WriteRootRels);
                WriteXmlPart(archive, "xl/workbook.xml", entryTimestamp, uncompressedBudget, WriteWorkbook);
                WriteXmlPart(archive, "xl/_rels/workbook.xml.rels", entryTimestamp, uncompressedBudget, WriteWorkbookRels);
                WriteXmlPart(archive, "xl/styles.xml", entryTimestamp, uncompressedBudget, WriteStyles);
                WriteXmlPart(archive, "xl/worksheets/sheet1.xml", entryTimestamp, uncompressedBudget, w => WriteSummarySheet(w, dataset));
                WriteXmlPart(archive, "xl/worksheets/sheet2.xml", entryTimestamp, uncompressedBudget, w => WriteOrdersSheet(w, dataset));
                WriteXmlPart(archive, "xl/worksheets/sheet3.xml", entryTimestamp, uncompressedBudget, w => WritePriorRefundsSheet(w, dataset));
            }

            return Result.Success(output.ToArray());
        }
        catch (ExportByteLimitExceededException)
        {
            return Result.Failure<byte[]>(Error.BusinessRule(
                "export_limit_exceeded",
                $"Dung lượng tệp xuất vượt quá giới hạn tối đa {effectiveLimits.MaxBytes / (1024 * 1024)} MiB. Vui lòng xuất theo từng tháng."));
        }
    }

    private static DateTimeOffset ClampDosTimestamp(DateTimeOffset value)
    {
        if (value < MinDosTimestamp)
            return MinDosTimestamp;
        if (value > MaxDosTimestamp)
            return MaxDosTimestamp;
        return value;
    }

    private static void WriteXmlPart(
        ZipArchive archive,
        string path,
        DateTimeOffset timestamp,
        ByteBudget uncompressedBudget,
        Action<XmlWriter> writeBody)
    {
        var entry = archive.CreateEntry(path, CompressionLevel.Fastest);
        entry.LastWriteTime = timestamp;
        using var entryStream = entry.Open();
        using var budgeted = new BudgetedWriteStream(entryStream, uncompressedBudget);
        var settings = new XmlWriterSettings
        {
            Encoding = Utf8NoBom,
            Indent = false,
            CloseOutput = false,
            OmitXmlDeclaration = false,
            CheckCharacters = true
        };
        using var writer = XmlWriter.Create(budgeted, settings);
        writer.WriteStartDocument(standalone: true);
        writeBody(writer);
        writer.WriteEndDocument();
        writer.Flush();
    }

    private static void WriteContentTypes(XmlWriter w)
    {
        w.WriteStartElement("Types", ContentTypesNs);
        WriteDefaultType(w, "rels", "application/vnd.openxmlformats-package.relationships+xml");
        WriteDefaultType(w, "xml", "application/xml");
        WriteOverrideType(w, "/xl/workbook.xml", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml");
        WriteOverrideType(w, "/xl/styles.xml", "application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml");
        WriteOverrideType(w, "/xl/worksheets/sheet1.xml", "application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml");
        WriteOverrideType(w, "/xl/worksheets/sheet2.xml", "application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml");
        WriteOverrideType(w, "/xl/worksheets/sheet3.xml", "application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml");
        w.WriteEndElement();
    }

    private static void WriteDefaultType(XmlWriter w, string extension, string contentType)
    {
        w.WriteStartElement("Default", ContentTypesNs);
        w.WriteAttributeString("Extension", extension);
        w.WriteAttributeString("ContentType", contentType);
        w.WriteEndElement();
    }

    private static void WriteOverrideType(XmlWriter w, string partName, string contentType)
    {
        w.WriteStartElement("Override", ContentTypesNs);
        w.WriteAttributeString("PartName", partName);
        w.WriteAttributeString("ContentType", contentType);
        w.WriteEndElement();
    }

    private static void WriteRootRels(XmlWriter w)
    {
        w.WriteStartElement("Relationships", PackageRelNs);
        WriteRel(w, "rId1", OfficeRelNs + "/officeDocument", "xl/workbook.xml");
        w.WriteEndElement();
    }

    private static void WriteWorkbook(XmlWriter w)
    {
        w.WriteStartElement("workbook", SheetNs);
        w.WriteAttributeString("xmlns", "r", null, OfficeRelNs);
        w.WriteStartElement("sheets", SheetNs);
        WriteSheetRef(w, RevenueExportConstants.SummarySheetName, "1", "rId1");
        WriteSheetRef(w, RevenueExportConstants.OrdersSheetName, "2", "rId2");
        WriteSheetRef(w, RevenueExportConstants.PriorPeriodRefundsSheetName, "3", "rId3");
        w.WriteEndElement();
        w.WriteEndElement();
    }

    private static void WriteSheetRef(XmlWriter w, string name, string sheetId, string relId)
    {
        w.WriteStartElement("sheet", SheetNs);
        w.WriteAttributeString("name", name);
        w.WriteAttributeString("sheetId", sheetId);
        w.WriteAttributeString("id", OfficeRelNs, relId);
        w.WriteEndElement();
    }

    private static void WriteWorkbookRels(XmlWriter w)
    {
        w.WriteStartElement("Relationships", PackageRelNs);
        WriteRel(w, "rId1", OfficeRelNs + "/worksheet", "worksheets/sheet1.xml");
        WriteRel(w, "rId2", OfficeRelNs + "/worksheet", "worksheets/sheet2.xml");
        WriteRel(w, "rId3", OfficeRelNs + "/worksheet", "worksheets/sheet3.xml");
        WriteRel(w, "rId4", OfficeRelNs + "/styles", "styles.xml");
        w.WriteEndElement();
    }

    private static void WriteRel(XmlWriter w, string id, string type, string target)
    {
        w.WriteStartElement("Relationship", PackageRelNs);
        w.WriteAttributeString("Id", id);
        w.WriteAttributeString("Type", type);
        w.WriteAttributeString("Target", target);
        w.WriteEndElement();
    }

    private static void WriteStyles(XmlWriter w)
    {
        w.WriteStartElement("styleSheet", SheetNs);

        // Custom number format 164 = "#,##0"
        w.WriteStartElement("numFmts", SheetNs);
        w.WriteAttributeString("count", "1");
        w.WriteStartElement("numFmt", SheetNs);
        w.WriteAttributeString("numFmtId", "164");
        w.WriteAttributeString("formatCode", "#,##0");
        w.WriteEndElement();
        w.WriteEndElement();

        // Fonts: 0 = regular, 1 = bold
        w.WriteStartElement("fonts", SheetNs);
        w.WriteAttributeString("count", "2");
        WriteFont(w, bold: false);
        WriteFont(w, bold: true);
        w.WriteEndElement();

        // Fills: 0 = none, 1 = gray125 (OOXML required), 2 = header/total light fill
        w.WriteStartElement("fills", SheetNs);
        w.WriteAttributeString("count", "3");
        w.WriteStartElement("fill", SheetNs);
        w.WriteStartElement("patternFill", SheetNs);
        w.WriteAttributeString("patternType", "none");
        w.WriteEndElement();
        w.WriteEndElement();

        w.WriteStartElement("fill", SheetNs);
        w.WriteStartElement("patternFill", SheetNs);
        w.WriteAttributeString("patternType", "gray125");
        w.WriteEndElement();
        w.WriteEndElement();

        w.WriteStartElement("fill", SheetNs);
        w.WriteStartElement("patternFill", SheetNs);
        w.WriteAttributeString("patternType", "solid");
        w.WriteStartElement("fgColor", SheetNs);
        w.WriteAttributeString("rgb", "FFF2F2F2");
        w.WriteEndElement();
        w.WriteStartElement("bgColor", SheetNs);
        w.WriteAttributeString("indexed", "64");
        w.WriteEndElement();
        w.WriteEndElement();
        w.WriteEndElement();
        w.WriteEndElement();

        // Borders: 0 = none, 1 = thin
        w.WriteStartElement("borders", SheetNs);
        w.WriteAttributeString("count", "2");
        w.WriteStartElement("border", SheetNs);
        w.WriteElementString("left", SheetNs, string.Empty);
        w.WriteElementString("right", SheetNs, string.Empty);
        w.WriteElementString("top", SheetNs, string.Empty);
        w.WriteElementString("bottom", SheetNs, string.Empty);
        w.WriteElementString("diagonal", SheetNs, string.Empty);
        w.WriteEndElement();

        w.WriteStartElement("border", SheetNs);
        WriteThinBorderSide(w, "left");
        WriteThinBorderSide(w, "right");
        WriteThinBorderSide(w, "top");
        WriteThinBorderSide(w, "bottom");
        w.WriteElementString("diagonal", SheetNs, string.Empty);
        w.WriteEndElement();
        w.WriteEndElement();

        w.WriteStartElement("cellStyleXfs", SheetNs);
        w.WriteAttributeString("count", "1");
        WriteXf(w, numFmtId: 0, fontId: 0, fillId: 0, borderId: 0, applyNumberFormat: false, includeXfId: false);
        w.WriteEndElement();

        w.WriteStartElement("cellXfs", SheetNs);
        w.WriteAttributeString("count", "6");
        // 0: StyleText
        WriteXf(w, numFmtId: 0, fontId: 0, fillId: 0, borderId: 0, applyNumberFormat: false, includeXfId: true);
        // 1: StyleTitleBold
        WriteXf(w, numFmtId: 0, fontId: 1, fillId: 0, borderId: 0, applyNumberFormat: false, includeXfId: true);
        // 2: StyleHeader
        WriteXf(w, numFmtId: 0, fontId: 1, fillId: 2, borderId: 1, applyNumberFormat: false, includeXfId: true);
        // 3: StyleNumber (#,##0)
        WriteXf(w, numFmtId: 164, fontId: 0, fillId: 0, borderId: 0, applyNumberFormat: true, includeXfId: true);
        // 4: StyleTotalNumber (#,##0 bold)
        WriteXf(w, numFmtId: 164, fontId: 1, fillId: 2, borderId: 1, applyNumberFormat: true, includeXfId: true);
        // 5: StyleTotalLabel (bold fill border)
        WriteXf(w, numFmtId: 0, fontId: 1, fillId: 2, borderId: 1, applyNumberFormat: false, includeXfId: true);
        w.WriteEndElement();

        w.WriteEndElement();
    }

    private static void WriteFont(XmlWriter w, bool bold)
    {
        w.WriteStartElement("font", SheetNs);
        if (bold)
            w.WriteElementString("b", SheetNs, string.Empty);
        w.WriteStartElement("sz", SheetNs);
        w.WriteAttributeString("val", "11");
        w.WriteEndElement();
        w.WriteStartElement("name", SheetNs);
        w.WriteAttributeString("val", "Calibri");
        w.WriteEndElement();
        w.WriteEndElement();
    }

    private static void WriteThinBorderSide(XmlWriter w, string side)
    {
        w.WriteStartElement(side, SheetNs);
        w.WriteAttributeString("style", "thin");
        w.WriteEndElement();
    }

    private static void WriteXf(
        XmlWriter w,
        int numFmtId,
        int fontId,
        int fillId,
        int borderId,
        bool applyNumberFormat,
        bool includeXfId)
    {
        w.WriteStartElement("xf", SheetNs);
        w.WriteAttributeString("numFmtId", numFmtId.ToString(CultureInfo.InvariantCulture));
        w.WriteAttributeString("fontId", fontId.ToString(CultureInfo.InvariantCulture));
        w.WriteAttributeString("fillId", fillId.ToString(CultureInfo.InvariantCulture));
        w.WriteAttributeString("borderId", borderId.ToString(CultureInfo.InvariantCulture));
        if (includeXfId)
            w.WriteAttributeString("xfId", "0");
        if (applyNumberFormat)
            w.WriteAttributeString("applyNumberFormat", "1");
        if (fontId != 0)
            w.WriteAttributeString("applyFont", "1");
        if (fillId != 0)
            w.WriteAttributeString("applyFill", "1");
        if (borderId != 0)
            w.WriteAttributeString("applyBorder", "1");
        w.WriteEndElement();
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

    private static void WriteCols(XmlWriter w, int[] widths)
    {
        w.WriteStartElement("cols", SheetNs);
        for (var i = 0; i < widths.Length; i++)
        {
            var colIndex = (i + 1).ToString(CultureInfo.InvariantCulture);
            w.WriteStartElement("col", SheetNs);
            w.WriteAttributeString("min", colIndex);
            w.WriteAttributeString("max", colIndex);
            w.WriteAttributeString("width", widths[i].ToString(CultureInfo.InvariantCulture));
            w.WriteAttributeString("customWidth", "1");
            w.WriteEndElement();
        }
        w.WriteEndElement();
    }

    private static void WriteTextRow(XmlWriter w, int row, string[] values, int style)
    {
        StartRow(w, row);
        for (var i = 0; i < values.Length; i++)
            WriteStringCell(w, i + 1, row, values[i], style);
        w.WriteEndElement();
    }

    private static void WriteReconciliationRow(XmlWriter w, int row, string label, long value, bool isTotal)
    {
        StartRow(w, row);
        WriteStringCell(w, 1, row, label, isTotal ? StyleTotalLabel : StyleText);
        WriteNumberCell(w, 2, row, value, isTotal ? StyleTotalNumber : StyleNumber);
        w.WriteEndElement();
    }

    private static void StartRow(XmlWriter w, int row)
    {
        w.WriteStartElement("row", SheetNs);
        w.WriteAttributeString("r", row.ToString(CultureInfo.InvariantCulture));
    }

    private static void WriteStringCell(XmlWriter w, int col, int row, string? rawValue, int style)
    {
        var safe = RevenueExportFormulaSanitizer.SanitizeText(rawValue);
        w.WriteStartElement("c", SheetNs);
        w.WriteAttributeString("r", CellReference(col, row));
        w.WriteAttributeString("s", style.ToString(CultureInfo.InvariantCulture));
        w.WriteAttributeString("t", "inlineStr");
        w.WriteStartElement("is", SheetNs);
        w.WriteStartElement("t", SheetNs);
        w.WriteAttributeString("xml", "space", null, "preserve");
        w.WriteString(safe);
        w.WriteEndElement();
        w.WriteEndElement();
        w.WriteEndElement();
    }

    private static void WriteNumberCell(XmlWriter w, int col, int row, long value, int style)
    {
        w.WriteStartElement("c", SheetNs);
        w.WriteAttributeString("r", CellReference(col, row));
        w.WriteAttributeString("s", style.ToString(CultureInfo.InvariantCulture));
        w.WriteAttributeString("t", "n");
        w.WriteElementString("v", SheetNs, value.ToString(CultureInfo.InvariantCulture));
        w.WriteEndElement();
    }

    private static string CellReference(int col, int row) =>
        ColumnName(col) + row.ToString(CultureInfo.InvariantCulture);

    private static string ColumnName(int col)
    {
        Span<char> chars = stackalloc char[4];
        var len = 0;
        var n = col;
        while (n > 0)
        {
            n--;
            chars[len++] = (char)('A' + (n % 26));
            n /= 26;
        }
        chars[..len].Reverse();
        return new string(chars[..len]);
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

    private sealed class ByteBudget(int maxBytes)
    {
        private long _written;

        public void Consume(int count)
        {
            _written += count;
            if (_written > maxBytes)
                throw new ExportByteLimitExceededException();
        }
    }

    private sealed class BudgetedWriteStream(Stream inner, ByteBudget budget) : Stream
    {
        public override bool CanRead => false;
        public override bool CanSeek => false;
        public override bool CanWrite => true;
        public override long Length => throw new NotSupportedException();
        public override long Position { get => throw new NotSupportedException(); set => throw new NotSupportedException(); }
        public override void Flush() => inner.Flush();
        public override int Read(byte[] buffer, int offset, int count) => throw new NotSupportedException();
        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
        public override void SetLength(long value) => throw new NotSupportedException();
        public override void Write(byte[] buffer, int offset, int count)
        {
            budget.Consume(count);
            inner.Write(buffer, offset, count);
        }
        public override void Write(ReadOnlySpan<byte> buffer)
        {
            budget.Consume(buffer.Length);
            inner.Write(buffer);
        }
    }

    private sealed class CappedMemoryStream(int maxBytes) : MemoryStream
    {
        public override void Write(byte[] buffer, int offset, int count)
        {
            EnsureCapacity(count);
            base.Write(buffer, offset, count);
        }

        public override void Write(ReadOnlySpan<byte> buffer)
        {
            EnsureCapacity(buffer.Length);
            base.Write(buffer);
        }

        public override void WriteByte(byte value)
        {
            EnsureCapacity(1);
            base.WriteByte(value);
        }

        public override void SetLength(long value)
        {
            if (value > maxBytes)
                throw new ExportByteLimitExceededException();
            base.SetLength(value);
        }

        private void EnsureCapacity(int count)
        {
            if (Position + count > maxBytes)
                throw new ExportByteLimitExceededException();
        }
    }

    private sealed class ExportByteLimitExceededException : Exception;
}
