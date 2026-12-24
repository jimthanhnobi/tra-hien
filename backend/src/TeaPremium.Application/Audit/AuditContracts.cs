using System.Text.RegularExpressions;
using FluentValidation;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Orders;
using TeaPremium.Application.Results;
using TeaPremium.Application.UseCases;

namespace TeaPremium.Application.Audit;

/// <summary>From and To are Vietnam dates; To is exclusive, as in the reports.</summary>
public sealed record ListAuditLog(
    string? EntityType,
    Guid? EntityId,
    Guid? ActorId,
    DateOnly? From,
    DateOnly? To,
    IReadOnlyCollection<string> HiddenModules,
    bool IncludeCosts,
    int Page,
    int PageSize) : IQuery<CatalogPage<AdminOrderAuditEntry>>;

public interface IAuditLogQueries
{
    Task<CatalogPage<AdminOrderAuditEntry>> ListAsync(ListAuditLog query, CancellationToken ct);
}

public sealed partial class ListAuditLogValidator : AbstractValidator<ListAuditLog>
{
    // Older than any record, and far enough from year 1 for the change to UTC.
    private static readonly DateOnly FirstDate = new(2000, 1, 1);

    public ListAuditLogValidator()
    {
        RuleFor(x => x.EntityType).Must(x => x is null || (x.Length <= 80 && EntityTypePattern().IsMatch(x)));
        RuleFor(x => x.EntityType).NotNull().When(x => x.EntityId is not null);
        RuleFor(x => x.EntityId).Must(x => x != Guid.Empty);
        RuleFor(x => x.ActorId).Must(x => x != Guid.Empty);
        RuleFor(x => x.From).Must(x => x is null || x >= FirstDate);
        RuleFor(x => x.To).Must(x => x is null || x >= FirstDate);
        RuleFor(x => x.To).Must((query, to) => to is null || query.From is null || to > query.From);
        RuleFor(x => x.Page).InclusiveBetween(1, int.MaxValue / 100);
        RuleFor(x => x.PageSize).InclusiveBetween(1, 100);
    }

    [GeneratedRegex("^[a-z_]+\\.[a-z_]+$", RegexOptions.CultureInvariant)]
    private static partial Regex EntityTypePattern();
}

public sealed class ListAuditLogHandler(IAuditLogQueries queries) : IQueryHandler<ListAuditLog, CatalogPage<AdminOrderAuditEntry>>
{
    public async Task<Result<CatalogPage<AdminOrderAuditEntry>>> Handle(ListAuditLog query, CancellationToken cancellationToken)
        => Result.Success(await queries.ListAsync(query, cancellationToken));
}
