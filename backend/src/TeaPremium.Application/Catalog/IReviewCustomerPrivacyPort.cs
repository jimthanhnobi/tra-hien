namespace TeaPremium.Application.Catalog;

/// <summary>
/// GAP-P5-11 / G20 cross-module contract owned by Catalog for CRM customer erase and merge.
/// Strictly respects CrmModuleBoundaryRule so Infrastructure.Crm never references catalog.* entities.
/// </summary>
public sealed record ReviewCustomerEraseResult(
    int AnonymizedReviewsCount,
    int RemovedMediaCount,
    int InvalidatedProductsCount);

public interface IReviewCustomerPrivacyPort
{
    Task<int> ReassignCustomerReviewsAsync(
        Guid sourceCustomerId,
        Guid targetCustomerId,
        CancellationToken ct);

    Task<ReviewCustomerEraseResult> AnonymizeCustomerReviewsAsync(
        IReadOnlyList<Guid> customerIds,
        CancellationToken ct);
}
