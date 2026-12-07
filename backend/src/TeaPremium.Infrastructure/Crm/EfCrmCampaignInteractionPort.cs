using Microsoft.EntityFrameworkCore;
using TeaPremium.Application.Crm.Contracts;
using TeaPremium.Domain.Crm;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.Infrastructure.Crm;

/// <summary>
/// GAP-P5-01 / P5-03 (BR-MKT-03, BR-CRM-07, BR-CRM-09/10):
/// CRM-owned implementation for live customer/consent inspection and atomic campaign_message recording.
/// Strictly accesses only crm.* entities so CrmModuleBoundaryRule remains satisfied.
/// </summary>
public sealed class EfCrmCampaignInteractionPort(AppDbContext db) : ICrmCampaignInteractionPort
{
    private readonly Dictionary<Guid, Customer> _lockedCustomers = [];
    private Guid? _lockedTransactionId;

    public async Task<CrmCampaignCustomerLiveState?> LockCustomerLiveStateAsync(
        Guid customerId,
        string campaignChannel,
        CancellationToken ct)
    {
        RequireAndSyncTransaction();

        var customer = await LockFreshCustomerRowAsync(customerId, ct);

        if (customer is null)
        {
            return null;
        }

        _lockedCustomers[customerId] = customer;

        var consents = await db.Set<Consent>().AsNoTracking()
            .Where(c => c.CustomerId == customerId && c.Channel == campaignChannel)
            .Select(c => new { c.Channel, c.Purpose, c.Status })
            .ToArrayAsync(ct);

        var consentMap = new Dictionary<(string Channel, string Purpose), string>(consents.Length);
        foreach (var row in consents)
        {
            consentMap[(row.Channel, row.Purpose)] = row.Status;
        }

        return new CrmCampaignCustomerLiveState(
            customer.Id,
            customer.Code,
            customer.FullName,
            customer.ContactStatus,
            customer.MergedIntoCustomerId,
            customer.PhoneE164,
            customer.ZaloName,
            customer.Email,
            consentMap);
    }

    public async Task<Guid> RecordCampaignMessageAsync(
        Guid customerId,
        Guid staffId,
        string interactionChannel,
        Guid campaignId,
        string content,
        DateTime occurredAtUtc,
        CancellationToken ct)
    {
        RequireAndSyncTransaction();

        if (!CustomerRules.InteractionChannels.Contains(interactionChannel))
        {
            throw new ArgumentException("Unsupported interaction channel.", nameof(interactionChannel));
        }

        if (!InteractionRules.IsValidText(content))
        {
            throw new ArgumentException("Interaction content must be 1..4000 valid Unicode scalar values.", nameof(content));
        }

        if (!_lockedCustomers.TryGetValue(customerId, out var customer)
            || db.Entry(customer).State == EntityState.Detached)
        {
            customer = await LockFreshCustomerRowAsync(customerId, ct)
                ?? throw new InvalidOperationException("Target customer was not found while recording campaign message.");
            _lockedCustomers[customerId] = customer;
        }

        var interactionId = Guid.CreateVersion7();
        db.Set<Interaction>().Add(new Interaction
        {
            Id = interactionId,
            CustomerId = customerId,
            StaffId = staffId,
            Channel = interactionChannel,
            Kind = InteractionRules.CampaignMessageKind,
            Content = content.Trim(),
            OccurredAt = occurredAtUtc,
            OrderId = null,
            CampaignId = campaignId,
            FollowUpAt = null,
            FollowUpDoneAt = null,
            FollowUpResult = null,
            CreatedAt = occurredAtUtc
        });

        var nextLastContacted = InteractionRules.MaxLastContacted(customer.LastContactedAt, occurredAtUtc);
        if (nextLastContacted != customer.LastContactedAt)
        {
            customer.LastContactedAt = nextLastContacted;
            customer.UpdatedAt = occurredAtUtc;
        }

        return interactionId;
    }

    public Task<Guid> RecordSystemFollowUpAsync(
        Guid customerId,
        string interactionChannel,
        string content,
        DateTime occurredAtUtc,
        DateTime followUpAtUtc,
        Guid? orderId,
        CancellationToken ct)
    {
        RequireAndSyncTransaction();

        if (!CustomerRules.InteractionChannels.Contains(interactionChannel))
        {
            throw new ArgumentException("Unsupported interaction channel.", nameof(interactionChannel));
        }

        if (!InteractionRules.IsValidText(content))
        {
            throw new ArgumentException("Interaction content must be 1..4000 valid Unicode scalar values.", nameof(content));
        }

        if (followUpAtUtc <= occurredAtUtc)
        {
            throw new ArgumentException("Follow-up timestamp must be strictly after occurred_at.", nameof(followUpAtUtc));
        }

        var interactionId = Guid.CreateVersion7();
        db.Set<Interaction>().Add(new Interaction
        {
            Id = interactionId,
            CustomerId = customerId,
            StaffId = Guid.Empty,
            Channel = interactionChannel,
            Kind = "follow_up",
            Content = content.Trim(),
            OccurredAt = occurredAtUtc,
            OrderId = orderId,
            CampaignId = null,
            FollowUpAt = followUpAtUtc,
            FollowUpDoneAt = null,
            FollowUpResult = null,
            CreatedAt = occurredAtUtc
        });

        return Task.FromResult(interactionId);
    }

    private async Task<Customer?> LockFreshCustomerRowAsync(Guid customerId, CancellationToken ct)
    {
        var tracked = db.Set<Customer>().Local.FirstOrDefault(c => c.Id == customerId);
        if (tracked is not null && db.Entry(tracked).State == EntityState.Unchanged)
        {
            db.Entry(tracked).State = EntityState.Detached;
        }

        return (await db.Set<Customer>()
            .FromSqlInterpolated($"SELECT *, xmin FROM crm.customers WHERE id = {customerId} FOR UPDATE")
            .ToArrayAsync(ct)).SingleOrDefault();
    }

    private void RequireAndSyncTransaction()
    {
        var currentTransactionId = db.Database.CurrentTransaction?.TransactionId;
        if (currentTransactionId is null)
        {
            _lockedCustomers.Clear();
            _lockedTransactionId = null;
            throw new InvalidOperationException("CRM campaign interaction port requires an active command transaction.");
        }

        if (_lockedTransactionId != currentTransactionId)
        {
            _lockedCustomers.Clear();
            _lockedTransactionId = currentTransactionId;
        }
    }
}
