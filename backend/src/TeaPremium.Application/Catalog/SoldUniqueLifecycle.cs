using System.Text.Json;
using TeaPremium.Application.Results;
using TeaPremium.Application.UseCases;

namespace TeaPremium.Application.Catalog;

public static class SoldUniqueLifecycleRules
{
    public const string KeepDaysSettingKey = "seo.sold_unique_keep_days";
    public const int DefaultKeepDays = 180;
    public const int MinKeepDays = 1;
    public const int MaxKeepDays = 36_500;

    public static int ParseKeepDays(string? rawJson)
    {
        if (string.IsNullOrWhiteSpace(rawJson))
            return DefaultKeepDays;

        try
        {
            using var doc = JsonDocument.Parse(rawJson);
            if (doc.RootElement.ValueKind == JsonValueKind.Number
                && doc.RootElement.TryGetInt32(out var days)
                && days is >= MinKeepDays and <= MaxKeepDays)
            {
                return days;
            }
        }
        catch (JsonException)
        {
            // Fall back to default when stored setting is malformed.
        }

        return DefaultKeepDays;
    }

    public static bool IsEligibleForArchive(
        string status,
        DateTime? soldOutAtUtc,
        bool seoKeepAfterSold,
        DateTime nowUtc,
        int keepDays)
    {
        if (!string.Equals(status, "active", StringComparison.Ordinal))
            return false;
        if (seoKeepAfterSold || soldOutAtUtc is not { } soldAt)
            return false;

        var normalizedDays = keepDays is >= MinKeepDays and <= MaxKeepDays ? keepDays : DefaultKeepDays;
        var cutoffUtc = nowUtc - TimeSpan.FromDays(normalizedDays);
        return soldAt <= cutoffUtc;
    }
}

public enum ArchiveSoldUniqueProductStatus
{
    Archived,
    Skipped,
    Conflict
}

public sealed record ArchiveSoldUniqueProductOutcome(
    Guid ProductId,
    ArchiveSoldUniqueProductStatus Status,
    string? RedirectTarget = null);

public sealed record ArchiveSoldUniqueProductsRunSummary(
    int KeepDays,
    int CandidateCount,
    int ArchivedCount,
    int SkippedCount,
    int FailedCount,
    DateTime CutoffUtc);

public sealed record ArchiveSoldUniqueProduct(Guid ProductId, int KeepDays)
    : ICommand<ArchiveSoldUniqueProductOutcome>;

public interface ISoldUniqueArchiveStore
{
    Task<ArchiveSoldUniqueProductOutcome> ArchiveIfEligibleAsync(
        Guid productId,
        int keepDays,
        CancellationToken ct);
}

public sealed class ArchiveSoldUniqueProductHandler(ISoldUniqueArchiveStore store)
    : ICommandHandler<ArchiveSoldUniqueProduct, ArchiveSoldUniqueProductOutcome>
{
    public async Task<Result<ArchiveSoldUniqueProductOutcome>> Handle(
        ArchiveSoldUniqueProduct command,
        CancellationToken cancellationToken)
    {
        var outcome = await store.ArchiveIfEligibleAsync(command.ProductId, command.KeepDays, cancellationToken);
        return Result.Success(outcome);
    }
}
