using Microsoft.EntityFrameworkCore;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.Infrastructure.Marketing;

internal static class ReferralRewardRecipient
{
    /// <summary>
    /// A reward code is spendable, so it goes only to an address its owner confirmed, on an account that may
    /// already see the shop's vouchers (BR-IAM-04). The address on the customer profile is not a confirmed one.
    /// Without such an address the reward still exists and staff get the care reminder.
    /// </summary>
    public static Task<string?> ReadEmailAsync(AppDbContext db, Guid referrerCustomerId, CancellationToken ct) => (
        from account in db.Set<CustomerAccount>().AsNoTracking()
        join customer in db.Set<Customer>().AsNoTracking() on account.CustomerId equals customer.Id
        where customer.Id == referrerCustomerId
            && customer.ContactStatus != "erased"
            && customer.MergedIntoCustomerId == null
            && account.Status == "active"
            && account.EmailVerifiedAt != null
            && account.HistoryUnlockedAt != null
        select account.Email)
        .SingleOrDefaultAsync(ct);
}
