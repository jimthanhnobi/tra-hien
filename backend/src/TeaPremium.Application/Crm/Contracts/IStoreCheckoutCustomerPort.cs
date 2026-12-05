using TeaPremium.Application.Results;

namespace TeaPremium.Application.Crm.Contracts;

/// <summary>
/// 02-architecture.md §3 / CrmModuleBoundaryRule:
/// Cross-module port owned by CRM so Store Checkout / Sales never touches crm.* tables directly.
/// </summary>
public interface IStoreCheckoutCustomerPort
{
    Task<Guid?> ResolveAccountCustomerIdAsync(Guid customerAccountId, CancellationToken ct);

    Task<Result<ResolvedOrderCustomer>> LockAccountCustomerForCheckoutAsync(
        Guid customerAccountId,
        bool forUpdate,
        CancellationToken ct);

    Task<ResolvedOrderCustomer?> FindAndLockExistingByPhoneForCheckoutAsync(
        string phoneE164,
        bool forUpdate,
        CancellationToken ct);

    Task<Result<ResolvedOrderCustomer>> EnsureCustomerForWebCheckoutAsync(
        Guid? customerAccountId,
        string fullName,
        string phoneE164,
        string? email,
        string acquisitionSource,
        CancellationToken ct);

    Task GrantCheckoutMarketingConsentAsync(
        Guid customerId,
        string orderCode,
        Guid? capturedByAccountId,
        DateTimeOffset now,
        CancellationToken ct);

    Task SaveCheckoutAddressAsync(
        Guid customerId,
        string receiverName,
        string receiverPhoneE164,
        string provinceCode,
        string wardCode,
        string addressLine,
        DateTimeOffset now,
        CancellationToken ct);
}
