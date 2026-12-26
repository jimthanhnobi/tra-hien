using System.Xml;
using TeaPremium.Application.Results;
using TeaPremium.Application.Time;
using static TeaPremium.Application.Export.XlsxParts;

namespace TeaPremium.Application.Export;

internal enum XlsxRowKind { Title, Text, Header, Data, Total }

/// <summary>One row of values: whole numbers and decimals become real number cells, text is always plain text.</summary>
internal sealed record XlsxRow(XlsxRowKind Kind, params object?[] Cells)
{
    public static XlsxRow Title(string text) => new(XlsxRowKind.Title, text);
    public static XlsxRow Text(params object?[] cells) => new(XlsxRowKind.Text, cells);
    public static XlsxRow Header(params object?[] cells) => new(XlsxRowKind.Header, cells);
    public static XlsxRow Data(params object?[] cells) => new(XlsxRowKind.Data, cells);
    public static XlsxRow Total(params object?[] cells) => new(XlsxRowKind.Total, cells);
    public static readonly XlsxRow Blank = new(XlsxRowKind.Text);
}

internal sealed record XlsxTable(string Name, int[] Widths, IReadOnlyList<XlsxRow> Rows);

/// <summary>Writes report workbooks made of plain rows, under the same row and size limits as the revenue file.</summary>
internal static class XlsxRows
{
    public static Result<byte[]> Write(IReadOnlyList<XlsxTable> tables, DateTimeOffset generatedAtUtc, int maxDataRows, int maxBytes)
    {
        if (tables.Sum(x => (long)x.Rows.Count(r => r.Kind == XlsxRowKind.Data)) > maxDataRows)
            return TooLarge($"Dữ liệu xuất vượt quá {maxDataRows:N0} dòng. Hãy chọn kỳ ngắn hơn hoặc lọc bớt.");
        var content = Build(tables.Select(x => new XlsxSheet(x.Name, w => WriteTable(w, x))).ToArray(), generatedAtUtc, maxBytes, decimals: true);
        return content is null
            ? TooLarge($"Tệp xuất lớn hơn {maxBytes / (1024 * 1024)} MiB. Hãy chọn kỳ ngắn hơn hoặc lọc bớt.")
            : Result.Success(content);
    }

    public static string VietnamTime(DateTimeOffset at) =>
        at.ToOffset(BusinessCalendar.VietnamOffset).ToString("dd/MM/yyyy HH:mm", System.Globalization.CultureInfo.InvariantCulture);

    public static string VietnamTime(DateTime utc) => VietnamTime(new DateTimeOffset(DateTime.SpecifyKind(utc, DateTimeKind.Utc)));

    private static Result<byte[]> TooLarge(string message) => Result.Failure<byte[]>(Error.BusinessRule("export_limit_exceeded", message));

    private static void WriteTable(XmlWriter w, XlsxTable table)
    {
        w.WriteStartElement("worksheet", SheetNs);
        WriteCols(w, table.Widths);
        w.WriteStartElement("sheetData", SheetNs);
        for (var i = 0; i < table.Rows.Count; i++)
        {
            var (kind, cells) = table.Rows[i];
            var row = i + 1;
            StartRow(w, row);
            for (var c = 0; c < cells.Length; c++) WriteCell(w, c + 1, row, cells[c], kind);
            w.WriteEndElement();
        }
        w.WriteEndElement();
        w.WriteEndElement();
    }

    private static void WriteCell(XmlWriter w, int col, int row, object? value, XlsxRowKind kind)
    {
        var total = kind == XlsxRowKind.Total;
        switch (value)
        {
            case null:
                if (total) WriteStringCell(w, col, row, null, StyleTotalLabel);
                break;
            case int or long:
                WriteNumberCell(w, col, row, Convert.ToInt64(value, System.Globalization.CultureInfo.InvariantCulture), total ? StyleTotalNumber : StyleNumber);
                break;
            case decimal number:
                WriteNumberCell(w, col, row, number, total ? StyleTotalDecimal : StyleDecimal);
                break;
            default:
                WriteStringCell(w, col, row, value.ToString(), kind switch
                {
                    XlsxRowKind.Title => StyleTitleBold,
                    XlsxRowKind.Header => StyleHeader,
                    XlsxRowKind.Total => StyleTotalLabel,
                    _ => StyleText
                });
                break;
        }
    }
}
