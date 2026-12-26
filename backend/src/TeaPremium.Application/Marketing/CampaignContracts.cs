using System.Text.Json.Serialization;
using TeaPremium.Application.Results;
using TeaPremium.Application.UseCases;

namespace TeaPremium.Application.Marketing;

[JsonNumberHandling(JsonNumberHandling.Strict)]
public sealed record CampaignProductView(
    Guid ProductId,
    string Slug,
    string Name,
    string Status);

[JsonNumberHandling(JsonNumberHandling.Strict)]
public sealed record CampaignRecipientStatsView(
    int Total,
    int Selected,
    int Sent,
    int Skipped);

[JsonNumberHandling(JsonNumberHandling.Strict)]
public sealed record CampaignSummaryView(
    Guid Id,
    string Code,
    string Name,
    string Kind,
    string Channel,
    string Status,
    string? LandingPath,
    DateTimeOffset? StartsAt,
    DateTimeOffset? EndsAt,
    long? BudgetVnd,
    int ProductCount,
    int RecipientCount,
    int SentCount,
    DateTimeOffset CreatedAt,
    DateTimeOffset UpdatedAt,
    string RowVersion);

[JsonNumberHandling(JsonNumberHandling.Strict)]
public sealed record CampaignDetailView(
    Guid Id,
    string Code,
    string Name,
    string Kind,
    string Channel,
    string Status,
    string? MessageTemplate,
    string? LandingPath,
    DateTimeOffset? StartsAt,
    DateTimeOffset? EndsAt,
    long? BudgetVnd,
    Guid CreatedBy,
    DateTimeOffset CreatedAt,
    DateTimeOffset UpdatedAt,
    string RowVersion,
    IReadOnlyList<CampaignProductView> Products,
    CampaignRecipientStatsView RecipientStats);

[JsonNumberHandling(JsonNumberHandling.Strict)]
public sealed record CampaignPage(
    IReadOnlyList<CampaignSummaryView> Items,
    int Page,
    int PageSize,
    long TotalItems);

public sealed record CampaignInterestFilterInput(
    string InterestType,
    Guid? RefId = null,
    string? PriceBand = null);

public sealed record CampaignRecipientFilterInput(
    IReadOnlyList<string>? CustomerGroups = null,
    bool? IsVip = null,
    IReadOnlyList<Guid>? TagIds = null,
    IReadOnlyList<CampaignInterestFilterInput>? Interests = null,
    int? PurchasedWithinDays = null,
    int? NotPurchasedForDays = null,
    DateTimeOffset? LastDeliveredAfter = null,
    DateTimeOffset? LastDeliveredBefore = null,
    long? MinLtvVnd = null,
    long? MaxLtvVnd = null);

public sealed record NormalizedCampaignRecipientFilter(
    IReadOnlyList<string> CustomerGroups,
    bool? IsVip,
    IReadOnlyList<Guid> TagIds,
    IReadOnlyList<CampaignInterestFilterInput> Interests,
    int? PurchasedWithinDays,
    int? NotPurchasedForDays,
    DateTime? LastDeliveredAfterUtc,
    DateTime? LastDeliveredBeforeUtc,
    long? MinLtvVnd,
    long? MaxLtvVnd);

[JsonNumberHandling(JsonNumberHandling.Strict)]
public sealed record CampaignRecipientPreviewSampleView(
    Guid CustomerId,
    string CustomerCode,
    string FullName,
    string CustomerGroup,
    bool IsVip,
    long LifetimeValueVnd,
    DateTimeOffset? LastDeliveredAt,
    bool HasPhone,
    bool HasZaloName,
    bool HasEmail);

[JsonNumberHandling(JsonNumberHandling.Strict)]
public sealed record CampaignRecipientPreviewView(
    Guid CampaignId,
    int MatchedCount,
    int EligibleCount,
    IReadOnlyDictionary<string, int> Excluded,
    IReadOnlyList<CampaignRecipientPreviewSampleView> Sample);

[JsonNumberHandling(JsonNumberHandling.Strict)]
public sealed record GenerateCampaignRecipientsResult(
    Guid CampaignId,
    int MatchedCount,
    int EligibleCount,
    int CreatedCount,
    int TotalRecipientsCount,
    IReadOnlyDictionary<string, int> Excluded);

[JsonNumberHandling(JsonNumberHandling.Strict)]
public sealed record CampaignRecipientItemView(
    Guid Id,
    Guid CustomerId,
    string CustomerCode,
    string FullName,
    string? ZaloName,
    string Status,
    string TrackingLinkCode,
    string TrackingUrl,
    string TargetPath,
    int ClickCount,
    string RenderedMessage,
    string? ZaloUrl,
    DateTimeOffset? SentAt,
    Guid? SentBy,
    string? SkipReason,
    bool Contactable);

[JsonNumberHandling(JsonNumberHandling.Strict)]
public sealed record CampaignRecipientPage(
    IReadOnlyList<CampaignRecipientItemView> Items,
    int Page,
    int PageSize,
    long TotalItems);

/// <summary>
/// BR-MKT-10 / GAP-P5-08 campaign effectiveness metrics view (full payload when caller holds costs.read).
/// Cost/profit/ROI fields are omitted completely from raw JSON via <see cref="WithoutCostFields"/> when caller lacks costs.read.
/// Never contains PII.
/// </summary>
[JsonNumberHandling(JsonNumberHandling.Strict)]
public sealed record CampaignMetricsView(
    Guid CampaignId,
    string CampaignCode,
    string CampaignName,
    string Kind,
    string Channel,
    string Status,
    DateTimeOffset? StartsAt,
    DateTimeOffset? EndsAt,
    DateTimeOffset? AttributionWindowStartsAt,
    DateTimeOffset? AttributionWindowEndsAtExclusive,
    DateTimeOffset GeneratedAtUtc,
    long? BudgetVnd,
    long RecipientsCount,
    long SelectedRecipientsCount,
    long SentRecipientsCount,
    long SkippedRecipientsCount,
    long ClickedRecipientsCount,
    long TotalNonBotClicksCount,
    decimal? ClickRatePercent,
    long AttributedOrdersCount,
    long DeliveredOrdersCount,
    decimal? ConversionRatePercent,
    long GrossMerchandiseVnd,
    long ShippingFeeRevenueVnd,
    long RefundsVnd,
    long NetRevenueVnd,
    long MarketingExpenseVnd,
    long? SoldCogsVnd = null,
    long? ReturnRestockCogsVnd = null,
    long? CogsVnd = null,
    long? GrossProfitVnd = null,
    long? ProfitAfterMarketingVnd = null,
    decimal? RoiPercent = null,
    long? MissingOrderLineCostCount = null,
    string? ProfitDefinitionNote = null,
    string? ProfitWarningMessage = null)
{
    public CampaignMetricsWithoutCostsView WithoutCostFields() => new(
        CampaignId,
        CampaignCode,
        CampaignName,
        Kind,
        Channel,
        Status,
        StartsAt,
        EndsAt,
        AttributionWindowStartsAt,
        AttributionWindowEndsAtExclusive,
        GeneratedAtUtc,
        BudgetVnd,
        RecipientsCount,
        SelectedRecipientsCount,
        SentRecipientsCount,
        SkippedRecipientsCount,
        ClickedRecipientsCount,
        TotalNonBotClicksCount,
        ClickRatePercent,
        AttributedOrdersCount,
        DeliveredOrdersCount,
        ConversionRatePercent,
        GrossMerchandiseVnd,
        ShippingFeeRevenueVnd,
        RefundsVnd,
        NetRevenueVnd,
        MarketingExpenseVnd);
}

/// <summary>
/// Strict JSON projection for callers lacking costs.read: physically contains ZERO cost/COGS/profit/ROI properties.
/// </summary>
[JsonNumberHandling(JsonNumberHandling.Strict)]
public sealed record CampaignMetricsWithoutCostsView(
    Guid CampaignId,
    string CampaignCode,
    string CampaignName,
    string Kind,
    string Channel,
    string Status,
    DateTimeOffset? StartsAt,
    DateTimeOffset? EndsAt,
    DateTimeOffset? AttributionWindowStartsAt,
    DateTimeOffset? AttributionWindowEndsAtExclusive,
    DateTimeOffset GeneratedAtUtc,
    long? BudgetVnd,
    long RecipientsCount,
    long SelectedRecipientsCount,
    long SentRecipientsCount,
    long SkippedRecipientsCount,
    long ClickedRecipientsCount,
    long TotalNonBotClicksCount,
    decimal? ClickRatePercent,
    long AttributedOrdersCount,
    long DeliveredOrdersCount,
    decimal? ConversionRatePercent,
    long GrossMerchandiseVnd,
    long ShippingFeeRevenueVnd,
    long RefundsVnd,
    long NetRevenueVnd,
    long MarketingExpenseVnd);

public sealed record PatchCampaignChanges(
    uint ExpectedVersion,
    bool HasName,
    string? Name,
    bool HasKind,
    string? Kind,
    bool HasChannel,
    string? Channel,
    bool HasStatus,
    string? Status,
    bool HasMessageTemplate,
    string? MessageTemplate,
    bool HasLandingPath,
    string? LandingPath,
    bool HasStartsAt,
    DateTimeOffset? StartsAt,
    bool HasEndsAt,
    DateTimeOffset? EndsAt,
    bool HasBudgetVnd,
    long? BudgetVnd)
{
    public bool HasAnyField =>
        HasName || HasKind || HasChannel || HasStatus || HasMessageTemplate
        || HasLandingPath || HasStartsAt || HasEndsAt || HasBudgetVnd;
}

// Queries & Commands
public sealed record ListCampaigns(
    string? Status,
    string? Kind,
    string? Channel,
    int Page,
    int PageSize) : IQuery<CampaignPage>;

public sealed record GetCampaign(Guid Id) : IQuery<CampaignDetailView>;

public sealed record CreateCampaign(
    string Code,
    string Name,
    string Kind,
    string Channel,
    string? MessageTemplate,
    string? LandingPath,
    DateTimeOffset? StartsAt,
    DateTimeOffset? EndsAt,
    long? BudgetVnd,
    IReadOnlyList<Guid>? ProductIds,
    Guid ActorStaffId) : ICommand<CampaignDetailView>;

public sealed record PatchCampaign(
    Guid Id,
    PatchCampaignChanges Changes) : ICommand<CampaignDetailView>;

public sealed record PutCampaignProducts(
    Guid CampaignId,
    IReadOnlyList<Guid> ProductIds,
    uint? ExpectedVersion) : ICommand<CampaignDetailView>;

public sealed record PreviewCampaignRecipients(
    Guid CampaignId,
    CampaignRecipientFilterInput Filters) : IQuery<CampaignRecipientPreviewView>;

public sealed record GenerateCampaignRecipients(
    Guid CampaignId,
    CampaignRecipientFilterInput Filters,
    Guid ActorStaffId) : ICommand<GenerateCampaignRecipientsResult>;

public sealed record ListCampaignRecipients(
    Guid CampaignId,
    string? Status,
    int Page,
    int PageSize) : IQuery<CampaignRecipientPage>;

public sealed record MarkCampaignRecipientSent(
    Guid CampaignId,
    Guid RecipientId,
    Guid ActorStaffId) : ICommand<CampaignRecipientItemView>;

public sealed record SkipCampaignRecipient(
    Guid CampaignId,
    Guid RecipientId,
    string? Reason,
    Guid ActorStaffId) : ICommand<CampaignRecipientItemView>;

public sealed record GetCampaignMetrics(
    Guid CampaignId,
    bool CanReadCosts) : IQuery<CampaignMetricsView>;

public interface ICampaignMetricsQuery
{
    Task<CampaignMetricsView?> GetAsync(
        Guid campaignId,
        bool canReadCosts,
        DateTimeOffset nowUtc,
        CancellationToken ct);
}

public sealed record CampaignRecord(
    Guid Id,
    string Code,
    string Name,
    string Kind,
    string Channel,
    string Status,
    string? MessageTemplate,
    string? LandingPath,
    DateTimeOffset? StartsAt,
    DateTimeOffset? EndsAt,
    long? BudgetVnd,
    Guid CreatedBy,
    DateTimeOffset CreatedAt,
    DateTimeOffset UpdatedAt,
    uint Version);

public interface ICampaignStore
{
    Task<CampaignPage> ListAsync(
        string? status,
        string? kind,
        string? channel,
        int page,
        int pageSize,
        CancellationToken ct);

    Task<CampaignDetailView?> GetDetailAsync(Guid id, CancellationToken ct);

    Task<bool> AllProductsExistAsync(IReadOnlyCollection<Guid> productIds, CancellationToken ct);

    Task<Result<CampaignDetailView>> CreateAsync(
        Guid id,
        string code,
        string name,
        string kind,
        string channel,
        string? messageTemplate,
        string? landingPath,
        DateTimeOffset? startsAt,
        DateTimeOffset? endsAt,
        long? budgetVnd,
        IReadOnlyList<Guid> productIds,
        Guid actorStaffId,
        DateTimeOffset nowUtc,
        CancellationToken ct);

    Task<CampaignRecord?> LockForUpdateAsync(Guid id, CancellationToken ct);

    Task<bool> HasLinkedExpensesWithDifferentChannelAsync(Guid campaignId, string nextChannel, CancellationToken ct);

    Task<Result<CampaignDetailView>> SaveUpdatedAsync(
        Guid id,
        string name,
        string kind,
        string channel,
        string status,
        string? messageTemplate,
        string? landingPath,
        DateTimeOffset? startsAt,
        DateTimeOffset? endsAt,
        long? budgetVnd,
        DateTimeOffset nowUtc,
        CancellationToken ct);

    Task<Result<CampaignDetailView>> ReplaceProductsAsync(
        Guid campaignId,
        IReadOnlyList<Guid> productIds,
        DateTimeOffset nowUtc,
        CancellationToken ct);

    Task<CampaignRecipientPreviewView?> PreviewRecipientsAsync(
        Guid campaignId,
        NormalizedCampaignRecipientFilter filter,
        DateTimeOffset nowUtc,
        CancellationToken ct);

    Task<Result<GenerateCampaignRecipientsResult>> GenerateRecipientsAsync(
        Guid campaignId,
        NormalizedCampaignRecipientFilter filter,
        Guid actorStaffId,
        DateTimeOffset nowUtc,
        CancellationToken ct);

    Task<CampaignRecipientPage?> ListRecipientsAsync(
        Guid campaignId,
        string? status,
        int page,
        int pageSize,
        CancellationToken ct);

    Task<Result<CampaignRecipientItemView>> MarkRecipientSentAsync(
        Guid campaignId,
        Guid recipientId,
        Guid actorStaffId,
        DateTimeOffset nowUtc,
        CancellationToken ct);

    Task<Result<CampaignRecipientItemView>> SkipRecipientAsync(
        Guid campaignId,
        Guid recipientId,
        string reason,
        DateTimeOffset nowUtc,
        CancellationToken ct);
}
