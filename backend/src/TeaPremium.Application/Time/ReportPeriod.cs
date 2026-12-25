using System.Globalization;
using TeaPremium.Application.Results;

namespace TeaPremium.Application.Time;

public readonly record struct DateSpan(DateOnly From, DateOnly To);

/// <summary>
/// One reporting period on the Vietnam calendar, half open: <see cref="From"/> counts, <see cref="To"/> does not.
/// Weeks start on Monday. Shared by the stock and finance reports.
/// </summary>
public sealed record ReportPeriod(string Kind, DateOnly From, DateOnly To)
{
    public const string Day = "day";
    public const string Week = "week";
    public const string Month = "month";
    public const string Quarter = "quarter";
    public const string Year = "year";
    public const string Custom = "custom";
    public static readonly string[] Kinds = [Day, Week, Month, Quarter, Year, Custom];

    private const int MinYear = 2000;
    private const int MaxYear = 2100;
    private const int MaxCustomYears = 5;
    private const int DayChartDays = 7;

    /// <param name="date">Any day of the period; today when left out. Not used by a custom period.</param>
    /// <param name="from">First day of a custom period.</param>
    /// <param name="to">Last day of a custom period, included.</param>
    public static bool TryParse(string? kind, string? date, string? from, string? to, DateTimeOffset now, out ReportPeriod period, out Error? error)
    {
        period = null!;
        error = null;
        kind ??= Month;
        if (!Kinds.Contains(kind, StringComparer.Ordinal)) return Refuse("period", "Loại kỳ không hợp lệ.", out error);
        if (kind == Custom)
        {
            if (date is not null || !TryDate(from, out var first) || !TryDate(to, out var last) || last < first)
                return Refuse("from", "Khoảng ngày không hợp lệ.", out error);
            if (last >= first.AddYears(MaxCustomYears)) return Refuse("to", $"Khoảng ngày tối đa {MaxCustomYears} năm.", out error);
            period = new(kind, first, last.AddDays(1));
            return true;
        }
        var day = BusinessCalendar.ToVietnamDate(now);
        if (from is not null || to is not null || date is not null && !TryDate(date, out day)) return Refuse("date", "Ngày không hợp lệ.", out error);
        period = Containing(kind, day);
        return true;
    }

    public static ReportPeriod Containing(string kind, DateOnly day)
    {
        var from = kind switch
        {
            Day => day,
            Week => day.AddDays(-(((int)day.DayOfWeek + 6) % 7)),
            Month => new(day.Year, day.Month, 1),
            Quarter => new(day.Year, (day.Month - 1) / 3 * 3 + 1, 1),
            Year => new(day.Year, 1, 1),
            _ => throw new ArgumentOutOfRangeException(nameof(kind))
        };
        return new(kind, from, kind switch
        {
            Day => from.AddDays(1),
            Week => from.AddDays(7),
            Month => from.AddMonths(1),
            Quarter => from.AddMonths(3),
            _ => from.AddYears(1)
        });
    }

    /// <summary>The period just before: the previous calendar one, or as many days right before a custom period.</summary>
    public ReportPeriod Previous() => Kind == Custom
        ? new(Kind, From.AddDays(From.DayNumber - To.DayNumber), From)
        : Containing(Kind, From.AddDays(-1));

    public DateTime FromUtc => Utc(From);
    public DateTime ToUtc => Utc(To);

    /// <summary>Chart steps: a day shows the seven days up to it, a year its months, a quarter its weeks, the rest their days.</summary>
    public IReadOnlyList<DateSpan> Steps()
    {
        var days = To.DayNumber - From.DayNumber;
        return Kind switch
        {
            Day => Split(From.AddDays(1 - DayChartDays), x => x.AddDays(1)),
            Quarter => Split(From, NextMonday),
            Year => Split(From, NextMonth),
            Custom when days > 186 => Split(From, NextMonth),
            Custom when days > 31 => Split(From, NextMonday),
            _ => Split(From, x => x.AddDays(1))
        };
    }

    public string Label => Kind switch
    {
        Day => $"Ngày {Text(From)}",
        Week => $"Tuần {Text(From)} – {Text(To.AddDays(-1))}",
        Month => $"Tháng {From.Month:00}/{From.Year}",
        Quarter => $"Quý {(From.Month + 2) / 3}/{From.Year}",
        Year => $"Năm {From.Year}",
        _ => $"{Text(From)} – {Text(To.AddDays(-1))}"
    };

    /// <summary>Safe in a file name: 2026-12-01_2026-12-31.</summary>
    public string FileStamp => string.Create(CultureInfo.InvariantCulture, $"{From:yyyy-MM-dd}_{To.AddDays(-1):yyyy-MM-dd}");

    public static DateTime Utc(DateOnly day) => BusinessCalendar.ToUtc(day, TimeOnly.MinValue).UtcDateTime;
    private static string Text(DateOnly day) => day.ToString("dd/MM/yyyy", CultureInfo.InvariantCulture);
    private static DateOnly NextMonday(DateOnly day) => Containing(Week, day).To;
    private static DateOnly NextMonth(DateOnly day) => Containing(Month, day).To;

    private List<DateSpan> Split(DateOnly start, Func<DateOnly, DateOnly> next)
    {
        var steps = new List<DateSpan>();
        for (var at = start; at < To;)
        {
            var end = next(at);
            if (end > To) end = To;
            steps.Add(new(at, end));
            at = end;
        }
        return steps;
    }

    private static bool TryDate(string? value, out DateOnly day) =>
        DateOnly.TryParseExact(value, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out day)
            && day.Year is >= MinYear and <= MaxYear;

    private static bool Refuse(string field, string message, out Error? error)
    {
        error = new("validation_failed", "Kỳ báo cáo không hợp lệ.", ErrorType.Validation, new Dictionary<string, string[]> { [field] = [message] });
        return false;
    }
}
