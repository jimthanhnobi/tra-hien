using Microsoft.EntityFrameworkCore;
using TeaPremium.Application.Iam;
using TeaPremium.Domain.Marketing;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.Infrastructure.Iam;

public sealed class EfStaffDirectory(AppDbContext db) : IStaffDirectory
{
    public async Task<IReadOnlyDictionary<Guid, string>> ResolveDisplayNamesAsync(IReadOnlyCollection<Guid> staffIds, CancellationToken ct)
    {
        if (staffIds.Count == 0)
        {
            return new Dictionary<Guid, string>();
        }

        var distinct = staffIds.Distinct().ToArray();
        var hasSystemSentinel = distinct.Contains(Guid.Empty);
        var staffQueryIds = hasSystemSentinel
            ? distinct.Where(id => id != Guid.Empty).ToArray()
            : distinct;

        var result = new Dictionary<Guid, string>(distinct.Length);
        if (hasSystemSentinel)
        {
            // GAP-P5-09: Guid.Empty sentinel represents automated system actions ("Hệ thống") with 0 DDL migration.
            result[Guid.Empty] = ReferralRules.SystemActorDisplayName;
        }

        if (staffQueryIds.Length > 0)
        {
            var rows = await db.Set<StaffUser>().AsNoTracking()
                .Where(x => staffQueryIds.Contains(x.Id))
                .Select(x => new { x.Id, x.DisplayName })
                .ToArrayAsync(ct);

            foreach (var row in rows)
            {
                result[row.Id] = row.DisplayName;
            }
        }

        return result;
    }
}
