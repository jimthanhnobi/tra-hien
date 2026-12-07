namespace TeaPremium.Application.Crm.Contracts;

/// <summary>
/// GAP-P5-01 / P5-03 (BR-MKT-03, BR-CRM-07, BR-CRM-09/10):
/// Cross-module contract owned by CRM for live customer eligibility inspection and atomic
/// campaign_message interaction recording inside the same database transaction.
/// Strictly respects CrmModuleBoundaryRule (Infrastructure.Crm never references marketing.* entities).
/// </summary>
public sealed record CrmCampaignCustomerLiveState(
    Guid CustomerId,
    string CustomerCode,
    string FullName,
    string ContactStatus,
    Guid? MergedIntoCustomerId,
    string? PhoneE164,
    string? ZaloName,
    string? Email,
    IReadOnlyDictionary<(string Channel, string Purpose), string> ConsentsForChannel);

public interface ICrmCampaignInteractionPort
{
    /// <summary>
    /// Locks crm.customers FOR UPDATE inside the active transaction and reads live contactability
    /// plus crm.consents for the specified campaign channel.
    /// </summary>
    Task<CrmCampaignCustomerLiveState?> LockCustomerLiveStateAsync(
        Guid customerId,
        string campaignChannel,
        CancellationToken ct);

    /// <summary>
    /// Inserts one crm.interactions(kind='campaign_message', campaign_id=...) row and advances
    /// crm.customers.last_contacted_at = GREATEST(last_contacted_at, occurredAtUtc) inside the active transaction.
    /// </summary>
    Task<Guid> RecordCampaignMessageAsync(
        Guid customerId,
        Guid staffId,
        string interactionChannel,
        Guid campaignId,
        string content,
        DateTime occurredAtUtc,
        CancellationToken ct);

    /// <summary>
    /// P5-05 / GAP-P5-09 (BR-MKT-07):
    /// Inserts one automated crm.interactions(kind='follow_up', staff_id=Guid.Empty) row with
    /// follow_up_at = occurredAtUtc + 1 month inside the active transaction (0 DDL migration).
    /// </summary>
    Task<Guid> RecordSystemFollowUpAsync(
        Guid customerId,
        string interactionChannel,
        string content,
        DateTime occurredAtUtc,
        DateTime followUpAtUtc,
        Guid? orderId,
        CancellationToken ct);
}
