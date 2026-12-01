using TeaPremium.Application.Results;
using TeaPremium.Application.UseCases;

namespace TeaPremium.Application.Crm;

// 05-api.md §4.5 (P2-11, C3 / ASSUMPTION-P211-03 = A): manual customer interest commands.
public sealed record CreateCustomerInterest(
    Guid CustomerId,
    string InterestType,
    Guid? RefId,
    string? PriceBand,
    string? RowVersion) : ICommand<CustomerInterestView>;

public sealed record DeleteCustomerInterest(
    Guid CustomerId,
    Guid InterestId,
    string? RowVersion) : ICommand<bool>;

// Store port implemented inside TeaPremium.Infrastructure.Crm touching ONLY crm.customers and crm.customer_interests.
public interface ICustomerInterestStore
{
    Task<CustomerRecord?> LockCustomerAsync(Guid customerId, CancellationToken ct);
    Task<Result<CustomerInterestView>> CreateManualInterestAsync(
        Guid customerId,
        string interestType,
        Guid? refId,
        string? priceBand,
        uint? expectedVersion,
        DateTime nowUtc,
        CancellationToken ct);
    Task<Result<bool>> DeleteManualInterestAsync(
        Guid customerId,
        Guid interestId,
        uint? expectedVersion,
        DateTime nowUtc,
        CancellationToken ct);
}
