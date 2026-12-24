using FluentValidation;
using TeaPremium.Application.Results;
using TeaPremium.Application.Time;
using TeaPremium.Application.UseCases;

namespace TeaPremium.Application.Vitals;

public static class WebVitalsRules
{
    public const int MaxPathLength = 512;

    public static readonly string[] AllowedMetrics = ["LCP", "INP", "CLS", "TTFB", "FCP"];
    public static readonly string[] AllowedDevices = ["mobile", "desktop"];
    public static readonly string[] AllowedPageTypes = ["home", "category", "product", "article", "landing", "material", "artisan", "other"];

    private static readonly HashSet<string> MetricSet = new(AllowedMetrics, StringComparer.Ordinal);
    private static readonly HashSet<string> DeviceSet = new(AllowedDevices, StringComparer.Ordinal);

    public static bool IsValidMetric(string? metric)
        => !string.IsNullOrEmpty(metric) && MetricSet.Contains(metric);

    public static bool IsValidDevice(string? device)
        => !string.IsNullOrEmpty(device) && DeviceSet.Contains(device);

    public static bool IsValidValue(double value)
        => double.IsFinite(value) && value >= 0d;

    public static bool IsValidPath(string? path)
    {
        if (string.IsNullOrWhiteSpace(path))
        {
            return false;
        }

        var trimmed = path.Trim();
        if (trimmed.Length == 0 || trimmed.Length > MaxPathLength || trimmed[0] != '/')
        {
            return false;
        }

        foreach (var ch in trimmed)
        {
            if (char.IsControl(ch))
            {
                return false;
            }
        }

        return true;
    }

    /// <summary>
    /// Classifies a storefront path into the allowlisted page_type enum (schema.sql:1217).
    /// Strips query strings and fragments and never retains any raw URL, query parameter, or PII.
    /// </summary>
    public static string ClassifyPageType(string? rawPath)
    {
        if (string.IsNullOrWhiteSpace(rawPath))
        {
            return "other";
        }

        var span = rawPath.AsSpan().Trim();
        var cut = span.IndexOfAny('?', '#');
        if (cut >= 0)
        {
            span = span[..cut];
        }

        if (span.IsEmpty || span[0] != '/')
        {
            return "other";
        }

        var normalized = span.ToString().ToLowerInvariant().TrimEnd('/');
        if (normalized.Length == 0)
        {
            return "home";
        }

        if (normalized == "/cua-hang"
            || normalized == "/danh-muc"
            || normalized.StartsWith("/danh-muc/", StringComparison.Ordinal)
            || normalized == "/bo-suu-tap"
            || normalized.StartsWith("/bo-suu-tap/", StringComparison.Ordinal))
        {
            return "category";
        }

        if (normalized.StartsWith("/san-pham/", StringComparison.Ordinal))
        {
            return "product";
        }

        if (normalized == "/kien-thuc"
            || normalized.StartsWith("/kien-thuc/", StringComparison.Ordinal)
            || normalized.StartsWith("/tac-gia/", StringComparison.Ordinal))
        {
            return "article";
        }

        if (normalized.StartsWith("/chu-de/", StringComparison.Ordinal))
        {
            return "landing";
        }

        if (normalized == "/chat-lieu"
            || normalized.StartsWith("/chat-lieu/", StringComparison.Ordinal))
        {
            return "material";
        }

        if (normalized == "/nghe-nhan"
            || normalized.StartsWith("/nghe-nhan/", StringComparison.Ordinal))
        {
            return "artisan";
        }

        return "other";
    }
}

public sealed record RecordWebVital(
    string Metric,
    double Value,
    string Path,
    string Device) : ICommand<bool>;

public interface IWebVitalsStore
{
    Task AddSampleAsync(
        string pageType,
        string metric,
        double value,
        string device,
        DateTime recordedAtUtc,
        CancellationToken cancellationToken);
}

public sealed class RecordWebVitalValidator : AbstractValidator<RecordWebVital>
{
    public RecordWebVitalValidator()
    {
        RuleFor(x => x.Metric)
            .Must(WebVitalsRules.IsValidMetric)
            .WithMessage("Chỉ số Web Vitals không hợp lệ.");

        RuleFor(x => x.Value)
            .Must(WebVitalsRules.IsValidValue)
            .WithMessage("Giá trị Web Vitals phải là số hữu hạn không âm.");

        RuleFor(x => x.Path)
            .Must(WebVitalsRules.IsValidPath)
            .WithMessage("Đường dẫn trang không hợp lệ.");

        RuleFor(x => x.Device)
            .Must(WebVitalsRules.IsValidDevice)
            .WithMessage("Loại thiết bị phải là mobile hoặc desktop.");
    }
}

public sealed class RecordWebVitalHandler(IWebVitalsStore store, IClock clock)
    : ICommandHandler<RecordWebVital, bool>
{
    public async Task<Result<bool>> Handle(RecordWebVital command, CancellationToken cancellationToken)
    {
        var pageType = WebVitalsRules.ClassifyPageType(command.Path);
        await store.AddSampleAsync(
            pageType,
            command.Metric,
            command.Value,
            command.Device,
            clock.UtcNow.UtcDateTime,
            cancellationToken);

        return Result.Success(true);
    }
}
