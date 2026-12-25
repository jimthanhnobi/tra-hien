using System.Globalization;
using System.IO.Compression;
using System.Xml.Linq;
using TeaPremium.Application.Finance;
using TeaPremium.Domain.Finance;
using TeaPremium.Domain.Orders;

namespace TeaPremium.UnitTests.Finance;

public sealed class RevenueExportTests
{
    private static readonly XNamespace SheetNs = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";

    [Theory]
    [InlineData("=SUM(A1:A5)", "'=SUM(A1:A5)")]
    [InlineData("+1+1", "'+1+1")]
    [InlineData("-1+2", "'-1+2")]
    [InlineData("@SUM(1+1)", "'@SUM(1+1)")]
    [InlineData("\t=CMD|' /C calc'!A0", "'\t=CMD|' /C calc'!A0")]
    [InlineData("\r=HYPERLINK(\"http://evil\")", "'\r=HYPERLINK(\"http://evil\")")]
    [InlineData("\n=1+1", "'\n=1+1")]
    [InlineData("   =SUM(A1:A2)", "'   =SUM(A1:A2)")]
    [InlineData("\u00A0+CMD|calc", "'\u00A0+CMD|calc")]
    [InlineData("  -2+3", "'  -2+3")]
    [InlineData("  @import", "'  @import")]
    [InlineData("INV-2026-001", "INV-2026-001")]
    [InlineData("HD/2026/00099", "HD/2026/00099")]
    [InlineData("", "")]
    [InlineData(null, "")]
    public void BrFin08FormulaSanitizerPrefixesDangerousLeadingCharactersAndWhitespace(string? raw, string expected)
    {
        var sanitized = RevenueExportFormulaSanitizer.SanitizeText(raw);
        Assert.Equal(expected, sanitized);
    }

    [Fact]
    public void BrFin08FormulaSanitizerStripsIllegalXmlControlCharsBeforeCheckingFormula()
    {
        var sanitized = RevenueExportFormulaSanitizer.SanitizeText("\u0000\u0008=1+1\u000B");
        Assert.Equal("'=1+1", sanitized);
    }

    [Fact]
    public void BrFin08AsciiFilenameBuilderProducesSafeFilenamesAndRejectsInvalidBounds()
    {
        Assert.Equal("doanh-thu-2026-05.xlsx", RevenueExportFormulaSanitizer.BuildAsciiFileName(2026, 5));
        Assert.Equal("doanh-thu-2026-11.xlsx", RevenueExportFormulaSanitizer.BuildAsciiFileName(2026, 11));
        Assert.Equal("doanh-thu-2026.xlsx", RevenueExportFormulaSanitizer.BuildAsciiFileName(2026, null));

        Assert.Throws<ArgumentOutOfRangeException>(() => RevenueExportFormulaSanitizer.BuildAsciiFileName(1999, 1));
        Assert.Throws<ArgumentOutOfRangeException>(() => RevenueExportFormulaSanitizer.BuildAsciiFileName(2101, 1));
        Assert.Throws<ArgumentOutOfRangeException>(() => RevenueExportFormulaSanitizer.BuildAsciiFileName(2026, 0));
        Assert.Throws<ArgumentOutOfRangeException>(() => RevenueExportFormulaSanitizer.BuildAsciiFileName(2026, 13));
    }

    [Fact]
    public void BrFin08CalculatorReconcilesMonthlyAndAnnualTotalsIncludingNegativeNetAndOverflow()
    {
        var nowUtc = new DateTimeOffset(2026, 11, 25, 3, 0, 0, TimeSpan.Zero);
        var o1 = Guid.CreateVersion7();
        var o2 = Guid.CreateVersion7();
        var priorOrder = Guid.CreateVersion7();

        // Monthly export where prior-period refund exceeds in-period orders -> signed negative NR (never clamped < 0).
        var monthly = RevenueExportCalculator.Build(
            year: 2026,
            month: 11,
            fromDate: new DateOnly(2026, 11, 1),
            toDate: new DateOnly(2026, 12, 1),
            includeBackfilled: false,
            generatedAtUtc: nowUtc,
            orders:
            [
                new RevenueExportOrderInput(o1, "TP261101AAAA", new DateOnly(2026, 11, 5), new DateOnly(2026, 11, 6), 500_000, 50_000, 30_000, 480_000, PaymentMethod.BankTransfer, "HD-001"),
                new RevenueExportOrderInput(o2, "TP261102BBBB", new DateOnly(2026, 11, 10), null, 200_000, 0, 20_000, 220_000, PaymentMethod.Cod, null)
            ],
            refunds:
            [
                new RevenueExportRefundInput(Guid.CreateVersion7(), o1, "TP261101AAAA", new DateOnly(2026, 11, 5), new DateOnly(2026, 11, 12), RefundKind.Return, RefundMethod.BankTransfer, 100_000, "HD-001", IsOrderDeliveredInPeriod: true),
                new RevenueExportRefundInput(Guid.CreateVersion7(), priorOrder, "TP261015CCCC", new DateOnly(2026, 10, 15), new DateOnly(2026, 11, 18), RefundKind.Adjustment, RefundMethod.Cash, 900_000, "=INV-OLD", IsOrderDeliveredInPeriod: false)
            ]);

        Assert.Single(monthly.MonthlySummaries);
        Assert.Equal(2, monthly.Orders.Count);
        Assert.Single(monthly.PriorPeriodRefunds);
        Assert.Equal(650_000L, monthly.Totals.GrossMerchandiseVnd);
        Assert.Equal(50_000L, monthly.Totals.ShippingFeeRevenueVnd);
        Assert.Equal(700_000L, monthly.Totals.OrderTotalVnd);
        Assert.Equal(100_000L, monthly.Totals.InPeriodOrderRefundsVnd);
        Assert.Equal(600_000L, monthly.Totals.OrdersSheetNetRevenueVnd);
        Assert.Equal(900_000L, monthly.Totals.PriorPeriodRefundsVnd);
        Assert.Equal(1_000_000L, monthly.Totals.TotalRefundsVnd);
        Assert.Equal(-300_000L, monthly.Totals.NetRevenueVnd);
        Assert.Equal(monthly.Totals.OrdersSheetNetRevenueVnd - monthly.Totals.PriorPeriodRefundsVnd, monthly.Totals.NetRevenueVnd);
        Assert.Equal(monthly.Totals.NetRevenueVnd, monthly.MonthlySummaries[0].NetRevenueVnd);

        // Annual export with cross-month refund (Oct order refunded in Nov) plus prior-year refund.
        var annual = RevenueExportCalculator.Build(
            year: 2026,
            month: null,
            fromDate: new DateOnly(2026, 1, 1),
            toDate: new DateOnly(2027, 1, 1),
            includeBackfilled: false,
            generatedAtUtc: nowUtc,
            orders:
            [
                new RevenueExportOrderInput(o1, "TP261001AAAA", new DateOnly(2026, 10, 20), new DateOnly(2026, 10, 21), 1_000_000, 100_000, 30_000, 930_000, PaymentMethod.BankTransfer, null),
                new RevenueExportOrderInput(o2, "TP261102BBBB", new DateOnly(2026, 11, 10), new DateOnly(2026, 11, 15), 400_000, 0, 0, 400_000, PaymentMethod.Cod, null)
            ],
            refunds:
            [
                // Refunded in Nov for an Oct 2026 order -> belongs to Nov in monthly table, and to Orders sheet in annual view.
                new RevenueExportRefundInput(Guid.CreateVersion7(), o1, "TP261001AAAA", new DateOnly(2026, 10, 20), new DateOnly(2026, 11, 5), RefundKind.Return, RefundMethod.BankTransfer, 150_000, null, IsOrderDeliveredInPeriod: true),
                // Refunded in Jan 2026 for a Dec 2025 order -> belongs to Jan in monthly table, and to PriorPeriodRefunds sheet.
                new RevenueExportRefundInput(Guid.CreateVersion7(), priorOrder, "TP251229DDDD", new DateOnly(2025, 12, 29), new DateOnly(2026, 1, 4), RefundKind.Return, RefundMethod.BankTransfer, 80_000, null, IsOrderDeliveredInPeriod: false)
            ]);

        Assert.Equal(12, annual.MonthlySummaries.Count);
        Assert.Equal(-80_000L, annual.MonthlySummaries[0].NetRevenueVnd); // Jan 2026
        Assert.Equal(930_000L, annual.MonthlySummaries[9].NetRevenueVnd); // Oct 2026
        Assert.Equal(250_000L, annual.MonthlySummaries[10].NetRevenueVnd); // Nov 2026 (400k - 150k)
        Assert.Equal(annual.MonthlySummaries.Sum(m => m.NetRevenueVnd), annual.Totals.NetRevenueVnd);
        Assert.Equal(1_100_000L, annual.Totals.NetRevenueVnd);
        Assert.Equal(annual.Totals.OrdersSheetNetRevenueVnd - annual.Totals.PriorPeriodRefundsVnd, annual.Totals.NetRevenueVnd);

        // Signed checked long overflow protection
        Assert.Throws<OverflowException>(() => RevenueExportCalculator.Build(
            year: 2026,
            month: 11,
            fromDate: new DateOnly(2026, 11, 1),
            toDate: new DateOnly(2026, 12, 1),
            includeBackfilled: false,
            generatedAtUtc: nowUtc,
            orders:
            [
                new RevenueExportOrderInput(Guid.CreateVersion7(), "TP261101OVF1", new DateOnly(2026, 11, 1), null, long.MaxValue, 0, 0, long.MaxValue, PaymentMethod.BankTransfer, null),
                new RevenueExportOrderInput(Guid.CreateVersion7(), "TP261101OVF2", new DateOnly(2026, 11, 2), null, 1, 0, 0, 1, PaymentMethod.BankTransfer, null)
            ],
            refunds: []));
    }

    [Fact]
    public void BrFin08WorkbookWriterEmitsValidOoxmlNumberFormatInlineStrZeroFormulasFormulaPrefixAndNote()
    {
        var nowUtc = new DateTimeOffset(2026, 11, 25, 3, 0, 0, TimeSpan.Zero);
        var o1 = Guid.CreateVersion7();
        var prior = Guid.CreateVersion7();

        var dataset = RevenueExportCalculator.Build(
            year: 2026,
            month: 11,
            fromDate: new DateOnly(2026, 11, 1),
            toDate: new DateOnly(2026, 12, 1),
            includeBackfilled: false,
            generatedAtUtc: nowUtc,
            orders:
            [
                new RevenueExportOrderInput(o1, "TP261101AAAA", new DateOnly(2026, 11, 10), new DateOnly(2026, 11, 12), 1_200_000, 100_000, 30_000, 1_130_000, PaymentMethod.BankTransfer, "=HYPERLINK(\"http://evil\",\"click\")")
            ],
            refunds:
            [
                new RevenueExportRefundInput(Guid.CreateVersion7(), prior, "TP261015BBBB", new DateOnly(2026, 10, 15), new DateOnly(2026, 11, 20), RefundKind.Adjustment, RefundMethod.Cash, 250_000, "  +SUM(1,2)", IsOrderDeliveredInPeriod: false)
            ]);

        var result = RevenueExportWorkbookWriter.Write(dataset);
        Assert.True(result.IsSuccess);
        var bytes = result.Value;
        Assert.NotEmpty(bytes);

        using var ms = new MemoryStream(bytes);
        using var zip = new ZipArchive(ms, ZipArchiveMode.Read);

        var entryNames = zip.Entries.Select(e => e.FullName).ToHashSet(StringComparer.Ordinal);
        foreach (var required in new[]
        {
            "[Content_Types].xml",
            "_rels/.rels",
            "xl/workbook.xml",
            "xl/_rels/workbook.xml.rels",
            "xl/styles.xml",
            "xl/worksheets/sheet1.xml",
            "xl/worksheets/sheet2.xml",
            "xl/worksheets/sheet3.xml"
        })
        {
            Assert.Contains(required, entryNames);
        }

        // Verify styles.xml declares "#,##0"
        var stylesDoc = ReadXml(zip, "xl/styles.xml");
        var numFmts = stylesDoc.Descendants(SheetNs + "numFmt").ToArray();
        Assert.Contains(numFmts, nf => nf.Attribute("formatCode")?.Value == "#,##0");

        // Verify workbook.xml has the 3 expected sheet names (each <= 31 chars)
        var workbookDoc = ReadXml(zip, "xl/workbook.xml");
        var sheetNames = workbookDoc.Descendants(SheetNs + "sheet").Select(s => s.Attribute("name")?.Value ?? "").ToArray();
        Assert.Equal(
            [RevenueExportConstants.SummarySheetName, RevenueExportConstants.OrdersSheetName, RevenueExportConstants.PriorPeriodRefundsSheetName],
            sheetNames);
        Assert.All(sheetNames, name => Assert.True(name.Length <= 31));

        // Verify EVERY worksheet has 0 <f> elements and uses ONLY t="inlineStr" for strings and t="n" for numbers
        foreach (var sheetPath in new[] { "xl/worksheets/sheet1.xml", "xl/worksheets/sheet2.xml", "xl/worksheets/sheet3.xml" })
        {
            var doc = ReadXml(zip, sheetPath);
            Assert.Empty(doc.Descendants(SheetNs + "f"));

            var cells = doc.Descendants(SheetNs + "c").ToArray();
            Assert.NotEmpty(cells);
            Assert.All(cells, c =>
            {
                var t = c.Attribute("t")?.Value;
                Assert.True(t is "inlineStr" or "n", $"Unexpected cell type '{t}' in {sheetPath}");
            });

            // Mandatory BR-FIN-08 accounting note appears in every sheet
            var texts = doc.Descendants(SheetNs + "t").Select(t => t.Value).ToArray();
            Assert.Contains(texts, text => text.Contains(RevenueExportConstants.AccountingNote, StringComparison.Ordinal));
        }

        // Verify formula injection cells are prefixed with '\''
        var ordersDoc = ReadXml(zip, "xl/worksheets/sheet2.xml");
        var orderTexts = ordersDoc.Descendants(SheetNs + "t").Select(t => t.Value).ToArray();
        Assert.Contains("'=HYPERLINK(\"http://evil\",\"click\")", orderTexts);
        Assert.Contains("2026-11-12", orderTexts);

        var priorDoc = ReadXml(zip, "xl/worksheets/sheet3.xml");
        var priorTexts = priorDoc.Descendants(SheetNs + "t").Select(t => t.Value).ToArray();
        Assert.Contains(RevenueExportConstants.PriorPeriodRefundsTitle, priorTexts);
        Assert.Contains("'  +SUM(1,2)", priorTexts);
    }

    // The tax file must not move when the code that writes workbooks is shared with other reports.
    [Fact]
    public void BrFin08WorkbookBytesStayExactlyAsTheyWereBeforeTheWriterWasShared()
    {
        var dataset = RevenueExportCalculator.Build(
            year: 2026,
            month: 11,
            fromDate: new DateOnly(2026, 11, 1),
            toDate: new DateOnly(2026, 12, 1),
            includeBackfilled: false,
            generatedAtUtc: new DateTimeOffset(2026, 11, 25, 3, 0, 0, TimeSpan.Zero),
            orders:
            [
                new RevenueExportOrderInput(new Guid(1, 0, 0, new byte[8]), "TP261101AAAA", new DateOnly(2026, 11, 10), new DateOnly(2026, 11, 12), 1_200_000, 100_000, 30_000, 1_130_000, PaymentMethod.BankTransfer, "=1+1")
            ],
            refunds:
            [
                new RevenueExportRefundInput(new Guid(2, 0, 0, new byte[8]), new Guid(3, 0, 0, new byte[8]), "TP261015BBBB", new DateOnly(2026, 10, 15), new DateOnly(2026, 11, 20), RefundKind.Adjustment, RefundMethod.Cash, 250_000, null, IsOrderDeliveredInPeriod: false)
            ]);

        using var zip = new ZipArchive(new MemoryStream(RevenueExportWorkbookWriter.Write(dataset).Value), ZipArchiveMode.Read);
        using var content = new MemoryStream();
        foreach (var entry in zip.Entries)
        {
            content.Write(System.Text.Encoding.UTF8.GetBytes(entry.FullName + "|"));
            using var part = entry.Open();
            part.CopyTo(content);
        }
        Assert.StartsWith("383AA315262EE8C0F28587177F5030DCACA8B4221", Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(content.ToArray())), StringComparison.Ordinal);
    }

    [Fact]
    public void BrFin08WorkbookWriterEnforcesDefault50000RowsAnd32MiBCaps()
    {
        Assert.Equal(50_000, RevenueExportLimits.Default.MaxDataRows);
        Assert.Equal(32 * 1024 * 1024, RevenueExportLimits.Default.MaxBytes);

        var nowUtc = new DateTimeOffset(2026, 11, 25, 3, 0, 0, TimeSpan.Zero);
        var dataset = RevenueExportCalculator.Build(
            year: 2026,
            month: 11,
            fromDate: new DateOnly(2026, 11, 1),
            toDate: new DateOnly(2026, 12, 1),
            includeBackfilled: false,
            generatedAtUtc: nowUtc,
            orders:
            [
                new RevenueExportOrderInput(Guid.CreateVersion7(), "TP261101ROW1", new DateOnly(2026, 11, 1), null, 100_000, 0, 0, 100_000, PaymentMethod.BankTransfer, null),
                new RevenueExportOrderInput(Guid.CreateVersion7(), "TP261102ROW2", new DateOnly(2026, 11, 2), null, 100_000, 0, 0, 100_000, PaymentMethod.BankTransfer, null)
            ],
            refunds:
            [
                new RevenueExportRefundInput(Guid.CreateVersion7(), Guid.CreateVersion7(), "TP261001OLD1", new DateOnly(2026, 10, 1), new DateOnly(2026, 11, 3), RefundKind.Return, RefundMethod.BankTransfer, 50_000, null, IsOrderDeliveredInPeriod: false)
            ]);

        // 2 orders + 1 prior refund = 3 data rows -> allowed at cap 3, rejected at cap 2.
        Assert.True(RevenueExportWorkbookWriter.Write(dataset, new RevenueExportLimits(MaxDataRows: 3, MaxBytes: RevenueExportConstants.DefaultMaxBytes)).IsSuccess);
        var rowLimitFailure = RevenueExportWorkbookWriter.Write(dataset, new RevenueExportLimits(MaxDataRows: 2, MaxBytes: RevenueExportConstants.DefaultMaxBytes));
        Assert.False(rowLimitFailure.IsSuccess);
        Assert.Equal("export_limit_exceeded", rowLimitFailure.Error.Code);

        // Byte cap exceeded -> export_limit_exceeded without OOM.
        var byteLimitFailure = RevenueExportWorkbookWriter.Write(dataset, new RevenueExportLimits(MaxDataRows: 50_000, MaxBytes: 1024));
        Assert.False(byteLimitFailure.IsSuccess);
        Assert.Equal("export_limit_exceeded", byteLimitFailure.Error.Code);
    }

    private static XDocument ReadXml(ZipArchive zip, string entryName)
    {
        var entry = zip.GetEntry(entryName);
        Assert.NotNull(entry);
        using var stream = entry!.Open();
        return XDocument.Load(stream);
    }
}
