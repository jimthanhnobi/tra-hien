namespace TeaPremium.Application.Catalog;

// 02 §3 / CrmModuleBoundaryRule: cross-module read contract owned by Catalog so CRM can validate
// manual customer interest references (material/artisan/product_type/category) without touching catalog tables.
public interface ICatalogInterestReferenceRead
{
    Task<bool> ReferenceExistsAsync(string interestType, Guid refId, CancellationToken ct);
}
