using Microsoft.EntityFrameworkCore;
using TeaPremium.Application.Catalog;
using TeaPremium.Domain.Crm;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.Infrastructure.Catalog;

// 02 §3 / CrmModuleBoundaryRule: Catalog-owned lookup validating manual customer interest target IDs.
public sealed class EfCatalogInterestReferenceRead(AppDbContext db) : ICatalogInterestReferenceRead
{
    public Task<bool> ReferenceExistsAsync(string interestType, Guid refId, CancellationToken ct) =>
        interestType switch
        {
            CustomerRules.InterestTypeMaterial => db.Set<Material>().AsNoTracking().AnyAsync(x => x.Id == refId, ct),
            CustomerRules.InterestTypeArtisan => db.Set<Artisan>().AsNoTracking().AnyAsync(x => x.Id == refId, ct),
            CustomerRules.InterestTypeProductType => db.Set<ProductType>().AsNoTracking().AnyAsync(x => x.Id == refId, ct),
            CustomerRules.InterestTypeCategory => db.Set<Category>().AsNoTracking().AnyAsync(x => x.Id == refId, ct),
            _ => Task.FromResult(false)
        };
}
