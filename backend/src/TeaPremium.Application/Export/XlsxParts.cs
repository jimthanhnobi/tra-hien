using System.Globalization;
using System.IO.Compression;
using System.Text;
using System.Xml;
using TeaPremium.Domain.Finance;

namespace TeaPremium.Application.Export;

/// <summary>One worksheet: its tab name (at most 31 characters) and what writes its XML.</summary>
internal sealed record XlsxSheet(string Name, Action<XmlWriter> Write);

/// <summary>
/// The .xlsx building blocks shared by every report file: package parts, styles, text cells that can never become a
/// formula, real number cells and a hard byte limit. Written with the BCL only.
/// </summary>
internal static class XlsxParts
{
    public const string SheetNs = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
    private const string OfficeRelNs = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
    private const string PackageRelNs = "http://schemas.openxmlformats.org/package/2006/relationships";
    private const string ContentTypesNs = "http://schemas.openxmlformats.org/package/2006/content-types";

    public const int StyleText = 0;
    public const int StyleTitleBold = 1;
    public const int StyleHeader = 2;
    public const int StyleNumber = 3;
    public const int StyleTotalNumber = 4;
    public const int StyleTotalLabel = 5;
    public const int StyleDecimal = 6;
    public const int StyleTotalDecimal = 7;

    private static readonly Encoding Utf8NoBom = new UTF8Encoding(encoderShouldEmitUTF8Identifier: false);
    private static readonly DateTimeOffset MinDosTimestamp = new(1980, 1, 1, 0, 0, 0, TimeSpan.Zero);
    private static readonly DateTimeOffset MaxDosTimestamp = new(2107, 12, 31, 23, 59, 58, TimeSpan.Zero);

    /// <summary>The finished file, or null when it would pass <paramref name="maxBytes"/>.</summary>
    public static byte[]? Build(IReadOnlyList<XlsxSheet> sheets, DateTimeOffset generatedAtUtc, int maxBytes, bool decimals = false)
    {
        try
        {
            var timestamp = ClampDosTimestamp(generatedAtUtc);
            var budget = new ByteBudget(maxBytes);

            using var output = new CappedMemoryStream(maxBytes);
            using (var archive = new ZipArchive(output, ZipArchiveMode.Create, leaveOpen: true))
            {
                WriteXmlPart(archive, "[Content_Types].xml", timestamp, budget, w => WriteContentTypes(w, sheets.Count));
                WriteXmlPart(archive, "_rels/.rels", timestamp, budget, WriteRootRels);
                WriteXmlPart(archive, "xl/workbook.xml", timestamp, budget, w => WriteWorkbook(w, sheets));
                WriteXmlPart(archive, "xl/_rels/workbook.xml.rels", timestamp, budget, w => WriteWorkbookRels(w, sheets.Count));
                WriteXmlPart(archive, "xl/styles.xml", timestamp, budget, w => WriteStyles(w, decimals));
                for (var i = 0; i < sheets.Count; i++)
                    WriteXmlPart(archive, $"xl/worksheets/sheet{i + 1}.xml", timestamp, budget, sheets[i].Write);
            }
            return output.ToArray();
        }
        catch (ExportByteLimitExceededException)
        {
            return null;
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

    private static void WriteContentTypes(XmlWriter w, int sheets)
    {
        w.WriteStartElement("Types", ContentTypesNs);
        WriteDefaultType(w, "rels", "application/vnd.openxmlformats-package.relationships+xml");
        WriteDefaultType(w, "xml", "application/xml");
        WriteOverrideType(w, "/xl/workbook.xml", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml");
        WriteOverrideType(w, "/xl/styles.xml", "application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml");
        for (var i = 1; i <= sheets; i++)
            WriteOverrideType(w, $"/xl/worksheets/sheet{i}.xml", "application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml");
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

    private static void WriteWorkbook(XmlWriter w, IReadOnlyList<XlsxSheet> sheets)
    {
        w.WriteStartElement("workbook", SheetNs);
        w.WriteAttributeString("xmlns", "r", null, OfficeRelNs);
        w.WriteStartElement("sheets", SheetNs);
        for (var i = 1; i <= sheets.Count; i++)
        {
            var id = i.ToString(CultureInfo.InvariantCulture);
            WriteSheetRef(w, sheets[i - 1].Name, id, "rId" + id);
        }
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

    private static void WriteWorkbookRels(XmlWriter w, int sheets)
    {
        w.WriteStartElement("Relationships", PackageRelNs);
        for (var i = 1; i <= sheets; i++)
            WriteRel(w, $"rId{i}", OfficeRelNs + "/worksheet", $"worksheets/sheet{i}.xml");
        WriteRel(w, $"rId{sheets + 1}", OfficeRelNs + "/styles", "styles.xml");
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

    private static void WriteStyles(XmlWriter w, bool decimals)
    {
        w.WriteStartElement("styleSheet", SheetNs);

        // Custom number format 164 = "#,##0"
        w.WriteStartElement("numFmts", SheetNs);
        w.WriteAttributeString("count", decimals ? "2" : "1");
        WriteNumFmt(w, "164", "#,##0");
        if (decimals) WriteNumFmt(w, "165", "#,##0.00");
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
        w.WriteAttributeString("count", decimals ? "8" : "6");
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
        if (decimals)
        {
            // 6: StyleDecimal, 7: StyleTotalDecimal (#,##0.00)
            WriteXf(w, numFmtId: 165, fontId: 0, fillId: 0, borderId: 0, applyNumberFormat: true, includeXfId: true);
            WriteXf(w, numFmtId: 165, fontId: 1, fillId: 2, borderId: 1, applyNumberFormat: true, includeXfId: true);
        }
        w.WriteEndElement();

        w.WriteEndElement();
    }

    private static void WriteNumFmt(XmlWriter w, string id, string code)
    {
        w.WriteStartElement("numFmt", SheetNs);
        w.WriteAttributeString("numFmtId", id);
        w.WriteAttributeString("formatCode", code);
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

    public static void WriteCols(XmlWriter w, int[] widths)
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

    public static void WriteTextRow(XmlWriter w, int row, string[] values, int style)
    {
        StartRow(w, row);
        for (var i = 0; i < values.Length; i++)
            WriteStringCell(w, i + 1, row, values[i], style);
        w.WriteEndElement();
    }

    public static void StartRow(XmlWriter w, int row)
    {
        w.WriteStartElement("row", SheetNs);
        w.WriteAttributeString("r", row.ToString(CultureInfo.InvariantCulture));
    }

    public static void WriteStringCell(XmlWriter w, int col, int row, string? rawValue, int style)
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

    public static void WriteNumberCell(XmlWriter w, int col, int row, long value, int style)
    {
        w.WriteStartElement("c", SheetNs);
        w.WriteAttributeString("r", CellReference(col, row));
        w.WriteAttributeString("s", style.ToString(CultureInfo.InvariantCulture));
        w.WriteAttributeString("t", "n");
        w.WriteElementString("v", SheetNs, value.ToString(CultureInfo.InvariantCulture));
        w.WriteEndElement();
    }

    public static void WriteNumberCell(XmlWriter w, int col, int row, decimal value, int style)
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
