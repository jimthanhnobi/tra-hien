using System.Globalization;
using TeaPremium.Application.Results;
using TeaPremium.Application.Time;
using TeaPremium.Domain.Finance;

namespace TeaPremium.Application.Finance;

/// <summary>
/// Shared half-open Vietnam calendar reporting period [FromDate, ToDate) and aligned UTC bounds [FromUtc, ToUtc).
/// Default: current Vietnam calendar month (Asia/Ho_Chi_Minh). Maximum span: 5 years (GAP-P4-08).
/// </summary>
public readonly record struct FinancePeriodRange(
    DateOnly FromDate,
    DateOnly ToDate,
    DateTime FromUtc,
    DateTime ToUtc)
{
    public const int MaxSpanYears = 5;

    public static bool TryParse(
        string? fromRaw,
        string? toRaw,
        DateTimeOffset nowUtc,
        out FinancePeriodRange range,
        out Error? error)
    {
        range = default;
        error = null;

        DateOnly fromDate;
        DateOnly toDate;

        if (fromRaw is null && toRaw is null)
        {
            var vnToday = BusinessCalendar.ToVietnamDate(nowUtc);
            fromDate = new DateOnly(vnToday.Year, vnToday.Month, 1);
            toDate = fromDate.AddMonths(1);
        }
        else
        {
            if (fromRaw is null || toRaw is null)
            {
                error = new Error(
                    "validation_failed",
                    "Phải truyền đồng thời cả hai tham số from và to theo định dạng YYYY-MM-DD.",
                    ErrorType.Validation);
                return false;
            }

            if (!DateOnly.TryParseExact(fromRaw, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out fromDate)
                || !DateOnly.TryParseExact(toRaw, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out toDate))
            {
                error = new Error(
                    "validation_failed",
                    "Tham số from và to phải có định dạng ngày hợp lệ YYYY-MM-DD.",
                    ErrorType.Validation);
                return false;
            }

            if (fromDate.Year < ExpenseRules.MinYear || toDate.Year > ExpenseRules.MaxYear + 1)
            {
                error = new Error(
                    "validation_failed",
                    $"Năm trong tham số from/to phải nằm trong khoảng hợp lệ ({ExpenseRules.MinYear}–{ExpenseRules.MaxYear + 1}).",
                    ErrorType.Validation);
                return false;
            }

            if (toDate <= fromDate)
            {
                error = new Error(
                    "validation_failed",
                    "Ngày kết thúc (to) phải lớn hơn ngày bắt đầu (from) theo quy ước nửa mở [from, to).",
                    ErrorType.Validation);
                return false;
            }

            if (toDate > fromDate.AddYears(MaxSpanYears))
            {
                error = new Error(
                    "validation_failed",
                    $"Khoảng thời gian truy vấn không được vượt quá {MaxSpanYears} năm.",
                    ErrorType.Validation);
                return false;
            }
        }

        var (fromUtcOffset, toUtcOffset) = BusinessCalendar.ReportRange(fromDate, toDate);
        range = new FinancePeriodRange(
            fromDate,
            toDate,
            fromUtcOffset.UtcDateTime,
            toUtcOffset.UtcDateTime);
        return true;
    }
}
