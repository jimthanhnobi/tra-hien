using FluentValidation;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Results;
using TeaPremium.Application.UseCases;

namespace TeaPremium.Application.Orders;

public sealed record AdminOrderAuditChange(string Field, string? Before, string? After);

public sealed record AdminOrderAuditEntry(
    Guid Id,
    DateTimeOffset OccurredAt,
    string ActorType,
    Guid? ActorId,
    string Action,
    IReadOnlyList<AdminOrderAuditChange> Changes,
    string EntityType,
    Guid? EntityId,
    string? EntityKey,
    string? ActorName);

public sealed record ListAdminOrderAudit(Guid OrderId, int Page, int PageSize)
    : IQuery<CatalogPage<AdminOrderAuditEntry>>;

public interface IAdminOrderAuditQueries
{
    Task<CatalogPage<AdminOrderAuditEntry>> ListAsync(ListAdminOrderAudit query, CancellationToken ct);
}

public sealed class ListAdminOrderAuditValidator : AbstractValidator<ListAdminOrderAudit>
{
    public ListAdminOrderAuditValidator()
    {
        RuleFor(x => x.OrderId).NotEmpty();
        RuleFor(x => x.Page).InclusiveBetween(1, int.MaxValue / 100);
        RuleFor(x => x.PageSize).InclusiveBetween(1, 100);
    }
}

public sealed class ListAdminOrderAuditHandler(IAdminOrderAuditQueries queries)
    : IQueryHandler<ListAdminOrderAudit, CatalogPage<AdminOrderAuditEntry>>
{
    public async Task<Result<CatalogPage<AdminOrderAuditEntry>>> Handle(ListAdminOrderAudit query, CancellationToken cancellationToken) =>
        Result.Success(await queries.ListAsync(query, cancellationToken));
}
