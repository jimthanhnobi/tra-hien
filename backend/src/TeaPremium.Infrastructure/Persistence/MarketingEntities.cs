using TeaPremium.Domain;

namespace TeaPremium.Infrastructure.Persistence;

[Audited]
public sealed class Campaign
{
    public Guid Id { get; set; }
    public string Code { get; set; } = null!;
    public string Name { get; set; } = null!;
    public string Kind { get; set; } = null!;
    public string Channel { get; set; } = null!;
    public string Status { get; set; } = null!;
    public string? MessageTemplate { get; set; }
    public string? LandingPath { get; set; }
    public DateTime? StartsAt { get; set; }
    public DateTime? EndsAt { get; set; }
    public long? BudgetVnd { get; set; }
    public Guid CreatedBy { get; set; }
    public DateTime CreatedAt { get; set; }
    public DateTime UpdatedAt { get; set; }
    public uint Version { get; set; }
}

public sealed class CampaignProduct
{
    public Guid CampaignId { get; set; }
    public Guid ProductId { get; set; }
}

[Audited]
public sealed class TrackingLink
{
    public Guid Id { get; set; }
    public string Code { get; set; } = null!;
    public string TargetPath { get; set; } = null!;
    public Guid? CampaignId { get; set; }
    public Guid? CustomerId { get; set; }
    public string? Channel { get; set; }
    public string? Label { get; set; }
    public int ClickCount { get; set; }
    public Guid? CreatedBy { get; set; }
    public DateTime CreatedAt { get; set; }
    public DateTime? ExpiresAt { get; set; }
}

public sealed class LinkClick
{
    public Guid Id { get; set; }
    public Guid LinkId { get; set; }
    public Guid VisitorId { get; set; }
    public DateTime ClickedAt { get; set; }
    public string? ReferrerHost { get; set; }
    public bool IsBot { get; set; }
}

[Audited]
public sealed class CampaignRecipient
{
    public Guid Id { get; set; }
    public Guid CampaignId { get; set; }
    public Guid CustomerId { get; set; }
    public Guid TrackingLinkId { get; set; }
    public string Status { get; set; } = null!;
    public DateTime? SentAt { get; set; }
    public Guid? SentBy { get; set; }
    public string? SkipReason { get; set; }
}

[Audited]
public sealed class ReferralCode
{
    public Guid CustomerId { get; set; }
    public string Code { get; set; } = null!;
    public bool IsActive { get; set; }
    public DateTime CreatedAt { get; set; }
}

[Audited]
public sealed class Referral
{
    public Guid Id { get; set; }
    public Guid ReferrerCustomerId { get; set; }
    public Guid RefereeCustomerId { get; set; }
    public Guid FirstOrderId { get; set; }
    public long WelcomeDiscountVnd { get; set; }
    public string Status { get; set; } = null!;
    public string? RejectReason { get; set; }
    public Guid? RewardVoucherId { get; set; }
    public DateTime CreatedAt { get; set; }
    public DateTime? QualifiedAt { get; set; }
}
