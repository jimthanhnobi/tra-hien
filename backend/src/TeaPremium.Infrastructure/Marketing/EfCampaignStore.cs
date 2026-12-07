using System.Buffers.Binary;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Marketing;
using TeaPremium.Application.Results;
using TeaPremium.Domain.Crm;
using TeaPremium.Domain.Marketing;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.Infrastructure.Marketing;

public sealed class EfCampaignStore(AppDbContext db) : ICampaignStore
{
    private const int MaxGeneratedCodeAttempts = 12;

    public async Task<CampaignPage> ListAsync(
        string? status,
        string? kind,
        string? channel,
        int page,
        int pageSize,
        CancellationToken ct)
    {
        var query = db.Set<Campaign>().AsNoTracking().AsQueryable();

        if (!string.IsNullOrWhiteSpace(status))
        {
            query = query.Where(c => c.Status == status);
        }

        if (!string.IsNullOrWhiteSpace(kind))
        {
            query = query.Where(c => c.Kind == kind);
        }

        if (!string.IsNullOrWhiteSpace(channel))
        {
            query = query.Where(c => c.Channel == channel);
        }

        var total = await query.LongCountAsync(ct);
        if (total == 0)
        {
            return new CampaignPage([], page, pageSize, 0L);
        }

        var rows = await query
            .OrderByDescending(c => c.CreatedAt)
            .ThenByDescending(c => c.Id)
            .Skip((page - 1) * pageSize)
            .Take(pageSize)
            .ToArrayAsync(ct);

        var ids = rows.Select(c => c.Id).ToArray();

        var productCounts = await db.Set<CampaignProduct>().AsNoTracking()
            .Where(cp => ids.Contains(cp.CampaignId))
            .GroupBy(cp => cp.CampaignId)
            .Select(g => new { CampaignId = g.Key, Count = g.Count() })
            .ToDictionaryAsync(x => x.CampaignId, x => x.Count, ct);

        var recipientCounts = await db.Set<CampaignRecipient>().AsNoTracking()
            .Where(r => ids.Contains(r.CampaignId))
            .GroupBy(r => r.CampaignId)
            .Select(g => new
            {
                CampaignId = g.Key,
                Total = g.Count(),
                Sent = g.Count(r => r.Status == "sent")
            })
            .ToDictionaryAsync(x => x.CampaignId, x => (x.Total, x.Sent), ct);

        var items = rows.Select(c =>
        {
            var prodCount = productCounts.GetValueOrDefault(c.Id);
            var (recCount, sentCount) = recipientCounts.GetValueOrDefault(c.Id);
            return new CampaignSummaryView(
                c.Id,
                c.Code,
                c.Name,
                c.Kind,
                c.Channel,
                c.Status,
                c.LandingPath,
                ToOffset(c.StartsAt),
                ToOffset(c.EndsAt),
                c.BudgetVnd,
                prodCount,
                recCount,
                sentCount,
                ToOffset(c.CreatedAt),
                ToOffset(c.UpdatedAt),
                CatalogVersions.Encode(c.Version));
        }).ToArray();

        return new CampaignPage(items, page, pageSize, total);
    }

    public async Task<CampaignDetailView?> GetDetailAsync(Guid id, CancellationToken ct)
    {
        var entity = await db.Set<Campaign>().AsNoTracking()
            .SingleOrDefaultAsync(c => c.Id == id, ct);

        return entity is null ? null : await BuildDetailAsync(entity, ct);
    }

    public async Task<bool> AllProductsExistAsync(IReadOnlyCollection<Guid> productIds, CancellationToken ct)
    {
        if (productIds.Count == 0)
        {
            return true;
        }

        var distinct = productIds.Distinct().ToArray();
        var count = await db.Set<Product>().AsNoTracking()
            .CountAsync(p => distinct.Contains(p.Id), ct);

        return count == distinct.Length;
    }

    public async Task<Result<CampaignDetailView>> CreateAsync(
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
        CancellationToken ct)
    {
        RequireTransaction();

        var exists = await db.Set<Campaign>().AsNoTracking()
            .AnyAsync(c => c.Code == code, ct);
        if (exists)
        {
            return Result.Failure<CampaignDetailView>(new Error(
                "campaign_code_exists",
                "Mã chiến dịch đã tồn tại.",
                ErrorType.Conflict));
        }

        var now = nowUtc.UtcDateTime;
        var entity = new Campaign
        {
            Id = id,
            Code = code,
            Name = name,
            Kind = kind,
            Channel = channel,
            Status = "draft",
            MessageTemplate = messageTemplate,
            LandingPath = landingPath,
            StartsAt = startsAt?.UtcDateTime,
            EndsAt = endsAt?.UtcDateTime,
            BudgetVnd = budgetVnd,
            CreatedBy = actorStaffId,
            CreatedAt = now,
            UpdatedAt = now
        };

        db.Set<Campaign>().Add(entity);
        foreach (var productId in productIds)
        {
            db.Set<CampaignProduct>().Add(new CampaignProduct
            {
                CampaignId = id,
                ProductId = productId
            });
        }

        try
        {
            await db.SaveChangesAsync(ct);
        }
        catch (DbUpdateException ex) when (IsUniqueCodeViolation(ex))
        {
            db.ChangeTracker.Clear();
            return Result.Failure<CampaignDetailView>(new Error(
                "campaign_code_exists",
                "Mã chiến dịch đã tồn tại.",
                ErrorType.Conflict));
        }

        return Result.Success(await BuildDetailAsync(entity, ct));
    }

    public async Task<CampaignRecord?> LockForUpdateAsync(Guid id, CancellationToken ct)
    {
        RequireTransaction();
        var row = (await db.Set<Campaign>().FromSqlInterpolated(
            $"SELECT *, xmin FROM marketing.campaigns WHERE id = {id} FOR UPDATE")
            .ToArrayAsync(ct)).SingleOrDefault();

        return row is null ? null : ToRecord(row);
    }

    public Task<bool> HasLinkedExpensesWithDifferentChannelAsync(Guid campaignId, string nextChannel, CancellationToken ct)
        => db.Set<Expense>().AsNoTracking()
            .AnyAsync(e => e.CampaignId == campaignId && e.Channel != nextChannel, ct);

    public async Task<Result<CampaignDetailView>> SaveUpdatedAsync(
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
        CancellationToken ct)
    {
        RequireTransaction();

        var entity = db.Set<Campaign>().Local.SingleOrDefault(c => c.Id == id)
            ?? await db.Set<Campaign>().SingleAsync(c => c.Id == id, ct);

        entity.Name = name;
        entity.Kind = kind;
        entity.Channel = channel;
        entity.Status = status;
        entity.MessageTemplate = messageTemplate;
        entity.LandingPath = landingPath;
        entity.StartsAt = startsAt?.UtcDateTime;
        entity.EndsAt = endsAt?.UtcDateTime;
        entity.BudgetVnd = budgetVnd;
        entity.UpdatedAt = nowUtc.UtcDateTime;
        db.Entry(entity).Property(c => c.UpdatedAt).IsModified = true;

        try
        {
            await db.SaveChangesAsync(ct);
        }
        catch (DbUpdateConcurrencyException)
        {
            db.ChangeTracker.Clear();
            return Result.Failure<CampaignDetailView>(new Error(
                "concurrency_conflict",
                "Chiến dịch đã bị thay đổi bởi thao tác khác. Vui lòng tải lại.",
                ErrorType.Conflict));
        }

        return Result.Success(await BuildDetailAsync(entity, ct));
    }

    public async Task<Result<CampaignDetailView>> ReplaceProductsAsync(
        Guid campaignId,
        IReadOnlyList<Guid> productIds,
        DateTimeOffset nowUtc,
        CancellationToken ct)
    {
        RequireTransaction();

        var entity = db.Set<Campaign>().Local.SingleOrDefault(c => c.Id == campaignId)
            ?? await db.Set<Campaign>().SingleAsync(c => c.Id == campaignId, ct);

        var existing = await db.Set<CampaignProduct>()
            .Where(cp => cp.CampaignId == campaignId)
            .ToArrayAsync(ct);

        var nextSet = productIds.ToHashSet();
        var toRemove = existing.Where(cp => !nextSet.Contains(cp.ProductId)).ToArray();
        var existingSet = existing.Select(cp => cp.ProductId).ToHashSet();
        var toAdd = productIds.Where(pid => !existingSet.Contains(pid)).ToArray();

        if (toRemove.Length > 0)
        {
            db.Set<CampaignProduct>().RemoveRange(toRemove);
        }

        foreach (var productId in toAdd)
        {
            db.Set<CampaignProduct>().Add(new CampaignProduct
            {
                CampaignId = campaignId,
                ProductId = productId
            });
        }

        entity.UpdatedAt = nowUtc.UtcDateTime;
        db.Entry(entity).Property(c => c.UpdatedAt).IsModified = true;
        try
        {
            await db.SaveChangesAsync(ct);
        }
        catch (DbUpdateConcurrencyException)
        {
            db.ChangeTracker.Clear();
            return Result.Failure<CampaignDetailView>(new Error(
                "concurrency_conflict",
                "Chiến dịch đã bị thay đổi bởi thao tác khác. Vui lòng tải lại.",
                ErrorType.Conflict));
        }

        return Result.Success(await BuildDetailAsync(entity, ct));
    }

    public async Task<CampaignRecipientPreviewView?> PreviewRecipientsAsync(
        Guid campaignId,
        NormalizedCampaignRecipientFilter filter,
        DateTimeOffset nowUtc,
        CancellationToken ct)
    {
        var campaign = await db.Set<Campaign>().AsNoTracking()
            .SingleOrDefaultAsync(c => c.Id == campaignId, ct);
        if (campaign is null)
        {
            return null;
        }

        var evaluation = await EvaluateAudienceAsync(campaign, filter, nowUtc, ct);
        var sample = evaluation.Eligible
            .Take(CampaignRules.MaxPreviewSampleSize)
            .Select(c => new CampaignRecipientPreviewSampleView(
                c.Id,
                c.Code,
                c.FullName,
                c.CustomerGroup,
                c.IsVip,
                c.LifetimeValueVnd,
                ToOffset(c.LastDeliveredAt),
                !string.IsNullOrWhiteSpace(c.PhoneE164),
                !string.IsNullOrWhiteSpace(c.ZaloName),
                !string.IsNullOrWhiteSpace(c.Email)))
            .ToArray();

        return new CampaignRecipientPreviewView(
            campaignId,
            evaluation.MatchedCount,
            evaluation.Eligible.Count,
            evaluation.Excluded,
            sample);
    }

    public async Task<Result<GenerateCampaignRecipientsResult>> GenerateRecipientsAsync(
        Guid campaignId,
        NormalizedCampaignRecipientFilter filter,
        Guid actorStaffId,
        DateTimeOffset nowUtc,
        CancellationToken ct)
    {
        RequireTransaction();

        var lockKey = ComputeRecipientsLockKey(campaignId);
        await db.Database.ExecuteSqlInterpolatedAsync($"SELECT pg_catalog.pg_advisory_xact_lock({lockKey})", ct);

        var campaign = db.Set<Campaign>().Local.SingleOrDefault(c => c.Id == campaignId)
            ?? await db.Set<Campaign>().SingleAsync(c => c.Id == campaignId, ct);

        var evaluation = await EvaluateAudienceAsync(campaign, filter, nowUtc, ct);
        var targetPath = string.IsNullOrWhiteSpace(campaign.LandingPath) ? "/" : campaign.LandingPath;
        var now = nowUtc.UtcDateTime;
        var createdCount = 0;

        if (evaluation.Eligible.Count > 0)
        {
            var generatedCodes = await AllocateUniqueTrackingCodesAsync(evaluation.Eligible.Count, ct);
            if (generatedCodes is null)
            {
                return Result.Failure<GenerateCampaignRecipientsResult>(new Error(
                    "tracking_link_code_exhausted",
                    "Không thể sinh đủ mã liên kết theo dõi duy nhất. Vui lòng thử lại.",
                    ErrorType.Conflict));
            }

            var newLinks = new List<TrackingLink>(evaluation.Eligible.Count);
            var newRecipients = new List<CampaignRecipient>(evaluation.Eligible.Count);

            for (var i = 0; i < evaluation.Eligible.Count; i++)
            {
                var customer = evaluation.Eligible[i];
                var linkId = Guid.CreateVersion7();
                newLinks.Add(new TrackingLink
                {
                    Id = linkId,
                    Code = generatedCodes[i],
                    TargetPath = targetPath,
                    CampaignId = campaign.Id,
                    CustomerId = customer.Id,
                    Channel = campaign.Channel,
                    Label = null,
                    ClickCount = 0,
                    CreatedBy = actorStaffId,
                    CreatedAt = now,
                    ExpiresAt = null
                });

                newRecipients.Add(new CampaignRecipient
                {
                    Id = Guid.CreateVersion7(),
                    CampaignId = campaign.Id,
                    CustomerId = customer.Id,
                    TrackingLinkId = linkId,
                    Status = "selected",
                    SentAt = null,
                    SentBy = null,
                    SkipReason = null
                });
            }

            db.Set<TrackingLink>().AddRange(newLinks);
            db.Set<CampaignRecipient>().AddRange(newRecipients);
            campaign.UpdatedAt = now;

            await db.SaveChangesAsync(ct);
            createdCount = newRecipients.Count;
        }

        var totalRecipientsCount = await db.Set<CampaignRecipient>().AsNoTracking()
            .CountAsync(r => r.CampaignId == campaignId, ct);

        return Result.Success(new GenerateCampaignRecipientsResult(
            campaignId,
            evaluation.MatchedCount,
            evaluation.Eligible.Count,
            createdCount,
            totalRecipientsCount,
            evaluation.Excluded));
    }

    public async Task<CampaignRecipientPage?> ListRecipientsAsync(
        Guid campaignId,
        string? status,
        int page,
        int pageSize,
        CancellationToken ct)
    {
        var campaignExists = await db.Set<Campaign>().AsNoTracking()
            .AnyAsync(c => c.Id == campaignId, ct);
        if (!campaignExists)
        {
            return null;
        }

        var query =
            from r in db.Set<CampaignRecipient>().AsNoTracking()
            join c in db.Set<Customer>().AsNoTracking() on r.CustomerId equals c.Id
            join l in db.Set<TrackingLink>().AsNoTracking() on r.TrackingLinkId equals l.Id
            where r.CampaignId == campaignId
            select new { r, c, l };

        if (!string.IsNullOrWhiteSpace(status))
        {
            query = query.Where(x => x.r.Status == status);
        }

        var total = await query.LongCountAsync(ct);
        if (total == 0)
        {
            return new CampaignRecipientPage([], page, pageSize, 0L);
        }

        var rows = await query
            .OrderByDescending(x => x.r.Status == "selected")
            .ThenByDescending(x => x.r.SentAt)
            .ThenBy(x => x.c.FullName)
            .ThenBy(x => x.r.Id)
            .Skip((page - 1) * pageSize)
            .Take(pageSize)
            .Select(x => new
            {
                x.r.Id,
                x.r.CustomerId,
                CustomerCode = x.c.Code,
                x.c.FullName,
                x.r.Status,
                TrackingLinkCode = x.l.Code,
                x.l.TargetPath,
                x.l.ClickCount,
                x.r.SentAt,
                x.r.SkipReason
            })
            .ToArrayAsync(ct);

        var items = rows.Select(x => new CampaignRecipientItemView(
            x.Id,
            x.CustomerId,
            x.CustomerCode,
            x.FullName,
            x.Status,
            x.TrackingLinkCode,
            x.TargetPath,
            x.ClickCount,
            ToOffset(x.SentAt),
            x.SkipReason)).ToArray();

        return new CampaignRecipientPage(items, page, pageSize, total);
    }

    private async Task<AudienceEvaluation> EvaluateAudienceAsync(
        Campaign campaign,
        NormalizedCampaignRecipientFilter filter,
        DateTimeOffset nowUtc,
        CancellationToken ct)
    {
        var now = nowUtc.UtcDateTime;
        var query = db.Set<Customer>().AsNoTracking().AsQueryable();

        if (filter.CustomerGroups.Count > 0)
        {
            var groups = filter.CustomerGroups.ToArray();
            query = query.Where(c => groups.Contains(c.CustomerGroup));
        }

        if (filter.IsVip is { } isVip)
        {
            query = query.Where(c => c.IsVip == isVip);
        }

        if (filter.TagIds.Count > 0)
        {
            var tagIds = filter.TagIds.ToArray();
            query = query.Where(c => db.Set<CustomerTag>().Any(t => t.CustomerId == c.Id && tagIds.Contains(t.TagId)));
        }

        if (filter.Interests.Count > 0)
        {
            var interestCustomerIds = await ResolveCustomerIdsMatchingInterestsAsync(filter.Interests, ct);
            if (interestCustomerIds.Length == 0)
            {
                return new AudienceEvaluation(0, [], new Dictionary<string, int>(StringComparer.Ordinal));
            }

            query = query.Where(c => interestCustomerIds.Contains(c.Id));
        }

        if (filter.PurchasedWithinDays is { } withinDays)
        {
            var cutoff = now.AddDays(-withinDays);
            query = query.Where(c => c.LastDeliveredAt != null && c.LastDeliveredAt >= cutoff);
        }

        if (filter.NotPurchasedForDays is { } notForDays)
        {
            var cutoff = now.AddDays(-notForDays);
            query = query.Where(c => c.LastDeliveredAt == null || c.LastDeliveredAt < cutoff);
        }

        if (filter.LastDeliveredAfterUtc is { } afterUtc)
        {
            query = query.Where(c => c.LastDeliveredAt != null && c.LastDeliveredAt >= afterUtc);
        }

        if (filter.LastDeliveredBeforeUtc is { } beforeUtc)
        {
            query = query.Where(c => c.LastDeliveredAt != null && c.LastDeliveredAt < beforeUtc);
        }

        if (filter.MinLtvVnd is { } minLtv)
        {
            query = query.Where(c => c.LifetimeValueVnd >= minLtv);
        }

        if (filter.MaxLtvVnd is { } maxLtv)
        {
            query = query.Where(c => c.LifetimeValueVnd <= maxLtv);
        }

        var candidates = await query
            .OrderByDescending(c => c.LifetimeValueVnd)
            .ThenByDescending(c => c.CreatedAt)
            .ThenBy(c => c.Id)
            .Select(c => new CandidateCustomerRow(
                c.Id,
                c.Code,
                c.FullName,
                c.CustomerGroup,
                c.IsVip,
                c.LifetimeValueVnd,
                c.LastDeliveredAt,
                c.ContactStatus,
                c.MergedIntoCustomerId,
                c.PhoneE164,
                c.ZaloName,
                c.Email))
            .ToArrayAsync(ct);

        if (candidates.Length == 0)
        {
            return new AudienceEvaluation(0, [], new Dictionary<string, int>(StringComparer.Ordinal));
        }

        var activeIds = candidates
            .Where(c => c.MergedIntoCustomerId is null && string.Equals(c.ContactStatus, "active", StringComparison.Ordinal))
            .Select(c => c.Id)
            .ToArray();

        var alreadyInCampaign = activeIds.Length == 0
            ? new HashSet<Guid>()
            : (await db.Set<CampaignRecipient>().AsNoTracking()
                .Where(r => r.CampaignId == campaign.Id && activeIds.Contains(r.CustomerId))
                .Select(r => r.CustomerId)
                .ToArrayAsync(ct))
                .ToHashSet();

        var consentsByCustomer = new Dictionary<Guid, Dictionary<(string Channel, string Purpose), string>>();
        if (activeIds.Length > 0)
        {
            var consentRows = await db.Set<Consent>().AsNoTracking()
                .Where(c => activeIds.Contains(c.CustomerId) && c.Channel == campaign.Channel)
                .Select(c => new { c.CustomerId, c.Channel, c.Purpose, c.Status })
                .ToArrayAsync(ct);

            foreach (var row in consentRows)
            {
                if (!consentsByCustomer.TryGetValue(row.CustomerId, out var map))
                {
                    map = [];
                    consentsByCustomer[row.CustomerId] = map;
                }

                map[(row.Channel, row.Purpose)] = row.Status;
            }
        }

        var careSentWithin180 = new HashSet<Guid>();
        if (activeIds.Length > 0 && string.Equals(campaign.Kind, "care", StringComparison.Ordinal))
        {
            var careCutoff = now.AddDays(-CampaignRules.CareCooldownDays);

            var fromRecipients = await (
                from r in db.Set<CampaignRecipient>().AsNoTracking()
                join c in db.Set<Campaign>().AsNoTracking() on r.CampaignId equals c.Id
                where c.Kind == "care"
                    && r.Status == "sent"
                    && r.SentAt != null
                    && r.SentAt >= careCutoff
                    && activeIds.Contains(r.CustomerId)
                select r.CustomerId)
                .Distinct()
                .ToArrayAsync(ct);

            foreach (var id in fromRecipients)
            {
                careSentWithin180.Add(id);
            }

            var fromInteractions = await (
                from i in db.Set<Interaction>().AsNoTracking()
                join c in db.Set<Campaign>().AsNoTracking() on i.CampaignId equals c.Id
                where i.Kind == "campaign_message"
                    && c.Kind == "care"
                    && i.OccurredAt >= careCutoff
                    && activeIds.Contains(i.CustomerId)
                select i.CustomerId)
                .Distinct()
                .ToArrayAsync(ct);

            foreach (var id in fromInteractions)
            {
                careSentWithin180.Add(id);
            }
        }

        var minDays = await ReadMinDaysBetweenMessagesAsync(ct);
        var recentOtherCampaign = new HashSet<Guid>();
        if (activeIds.Length > 0 && minDays > 0)
        {
            var recentCutoff = now.AddDays(-minDays);

            var fromOtherRecipients = await db.Set<CampaignRecipient>().AsNoTracking()
                .Where(r => r.CampaignId != campaign.Id
                    && r.Status == "sent"
                    && r.SentAt != null
                    && r.SentAt >= recentCutoff
                    && activeIds.Contains(r.CustomerId))
                .Select(r => r.CustomerId)
                .Distinct()
                .ToArrayAsync(ct);

            foreach (var id in fromOtherRecipients)
            {
                recentOtherCampaign.Add(id);
            }

            var fromOtherInteractions = await db.Set<Interaction>().AsNoTracking()
                .Where(i => i.Kind == "campaign_message"
                    && i.CampaignId != null
                    && i.CampaignId != campaign.Id
                    && i.OccurredAt >= recentCutoff
                    && activeIds.Contains(i.CustomerId))
                .Select(i => i.CustomerId)
                .Distinct()
                .ToArrayAsync(ct);

            foreach (var id in fromOtherInteractions)
            {
                recentOtherCampaign.Add(id);
            }
        }

        var emptyConsents = new Dictionary<(string Channel, string Purpose), string>();
        var eligible = new List<CandidateCustomerRow>(candidates.Length);
        var excluded = new Dictionary<string, int>(StringComparer.Ordinal);

        foreach (var candidate in candidates)
        {
            var customerConsents = consentsByCustomer.TryGetValue(candidate.Id, out var map)
                ? map
                : emptyConsents;

            var reason = CampaignRules.EvaluateRecipientExclusionReason(
                campaign.Kind,
                campaign.Channel,
                candidate.ContactStatus,
                candidate.MergedIntoCustomerId is not null,
                alreadyInCampaign.Contains(candidate.Id),
                candidate.PhoneE164,
                candidate.ZaloName,
                candidate.Email,
                customerConsents,
                careSentWithin180.Contains(candidate.Id),
                recentOtherCampaign.Contains(candidate.Id));

            if (reason is null)
            {
                eligible.Add(candidate);
            }
            else
            {
                excluded[reason] = excluded.GetValueOrDefault(reason) + 1;
            }
        }

        return new AudienceEvaluation(candidates.Length, eligible, excluded);
    }

    private async Task<Guid[]> ResolveCustomerIdsMatchingInterestsAsync(
        IReadOnlyList<CampaignInterestFilterInput> interests,
        CancellationToken ct)
    {
        var matchedIds = new HashSet<Guid>();

        var priceBands = interests
            .Where(i => i.InterestType == CustomerRules.InterestTypePriceBand && i.PriceBand is not null)
            .Select(i => i.PriceBand!)
            .Distinct()
            .ToArray();
        if (priceBands.Length > 0)
        {
            var ids = await db.Set<CustomerInterest>().AsNoTracking()
                .Where(ci => ci.InterestType == CustomerRules.InterestTypePriceBand
                    && ci.PriceBand != null
                    && priceBands.Contains(ci.PriceBand))
                .Select(ci => ci.CustomerId)
                .Distinct()
                .ToArrayAsync(ct);

            foreach (var id in ids)
            {
                matchedIds.Add(id);
            }
        }

        var refGroups = interests
            .Where(i => i.InterestType != CustomerRules.InterestTypePriceBand && i.RefId is not null)
            .GroupBy(i => i.InterestType, StringComparer.Ordinal);

        foreach (var group in refGroups)
        {
            var interestType = group.Key;
            var refIds = group.Select(x => x.RefId!.Value).Distinct().ToArray();
            var ids = await db.Set<CustomerInterest>().AsNoTracking()
                .Where(ci => ci.InterestType == interestType
                    && ci.RefId != null
                    && refIds.Contains(ci.RefId.Value))
                .Select(ci => ci.CustomerId)
                .Distinct()
                .ToArrayAsync(ct);

            foreach (var id in ids)
            {
                matchedIds.Add(id);
            }
        }

        return [.. matchedIds];
    }

    private async Task<int> ReadMinDaysBetweenMessagesAsync(CancellationToken ct)
    {
        var raw = await db.Settings.AsNoTracking()
            .Where(s => s.Key == CampaignRules.MinDaysBetweenMessagesSettingKey)
            .Select(s => s.Value)
            .SingleOrDefaultAsync(ct);

        if (string.IsNullOrWhiteSpace(raw))
        {
            return CampaignRules.DefaultMinDaysBetweenMessages;
        }

        try
        {
            using var doc = JsonDocument.Parse(raw);
            if (doc.RootElement.ValueKind == JsonValueKind.Number
                && doc.RootElement.TryGetInt32(out var days)
                && days >= 0)
            {
                return days;
            }
        }
        catch (JsonException)
        {
            // Fall back to spec default 14 days.
        }

        return CampaignRules.DefaultMinDaysBetweenMessages;
    }

    private async Task<string[]?> AllocateUniqueTrackingCodesAsync(int count, CancellationToken ct)
    {
        var allocated = new List<string>(count);
        var used = new HashSet<string>(StringComparer.Ordinal);

        for (var attempt = 0; attempt < MaxGeneratedCodeAttempts && allocated.Count < count; attempt++)
        {
            var needed = count - allocated.Count;
            var batch = new List<string>(needed);
            while (batch.Count < needed)
            {
                var candidate = TrackingLinkRules.GenerateCode();
                if (used.Add(candidate))
                {
                    batch.Add(candidate);
                }
            }

            var existing = await db.Set<TrackingLink>().AsNoTracking()
                .Where(l => batch.Contains(l.Code))
                .Select(l => l.Code)
                .ToArrayAsync(ct);

            var existingSet = existing.ToHashSet(StringComparer.Ordinal);
            foreach (var code in batch)
            {
                if (!existingSet.Contains(code))
                {
                    allocated.Add(code);
                }
            }
        }

        return allocated.Count == count ? [.. allocated] : null;
    }

    private async Task<CampaignDetailView> BuildDetailAsync(Campaign entity, CancellationToken ct)
    {
        var products = await (
            from cp in db.Set<CampaignProduct>().AsNoTracking()
            join p in db.Set<Product>().AsNoTracking() on cp.ProductId equals p.Id
            where cp.CampaignId == entity.Id
            orderby p.Name, p.Id
            select new CampaignProductView(p.Id, p.Slug, p.Name, p.Status))
            .ToArrayAsync(ct);

        var counts = await db.Set<CampaignRecipient>().AsNoTracking()
            .Where(r => r.CampaignId == entity.Id)
            .GroupBy(r => r.Status)
            .Select(g => new { Status = g.Key, Count = g.Count() })
            .ToDictionaryAsync(x => x.Status, x => x.Count, ct);

        var selected = counts.GetValueOrDefault("selected");
        var sent = counts.GetValueOrDefault("sent");
        var skipped = counts.GetValueOrDefault("skipped");
        var stats = new CampaignRecipientStatsView(selected + sent + skipped, selected, sent, skipped);

        return new CampaignDetailView(
            entity.Id,
            entity.Code,
            entity.Name,
            entity.Kind,
            entity.Channel,
            entity.Status,
            entity.MessageTemplate,
            entity.LandingPath,
            ToOffset(entity.StartsAt),
            ToOffset(entity.EndsAt),
            entity.BudgetVnd,
            entity.CreatedBy,
            ToOffset(entity.CreatedAt),
            ToOffset(entity.UpdatedAt),
            CatalogVersions.Encode(entity.Version),
            products,
            stats);
    }

    private void RequireTransaction()
    {
        if (db.Database.CurrentTransaction is null)
        {
            throw new InvalidOperationException("Campaign write operation requires an active command transaction.");
        }
    }

    private static long ComputeRecipientsLockKey(Guid campaignId)
        => BinaryPrimitives.ReadInt64BigEndian(SHA256.HashData(
            Encoding.UTF8.GetBytes($"TeaPremium.Marketing.CampaignRecipients:{campaignId:D}")));

    private static bool IsUniqueCodeViolation(DbUpdateException ex)
        => ex.InnerException is PostgresException pg
           && pg.SqlState == PostgresErrorCodes.UniqueViolation
           && string.Equals(pg.ConstraintName, "ux_campaigns_code", StringComparison.Ordinal);

    private static CampaignRecord ToRecord(Campaign entity) => new(
        entity.Id,
        entity.Code,
        entity.Name,
        entity.Kind,
        entity.Channel,
        entity.Status,
        entity.MessageTemplate,
        entity.LandingPath,
        ToOffset(entity.StartsAt),
        ToOffset(entity.EndsAt),
        entity.BudgetVnd,
        entity.CreatedBy,
        ToOffset(entity.CreatedAt),
        ToOffset(entity.UpdatedAt),
        entity.Version);

    private static DateTimeOffset ToOffset(DateTime utc)
        => new(DateTime.SpecifyKind(utc, DateTimeKind.Utc));

    private static DateTimeOffset? ToOffset(DateTime? utc)
        => utc is { } dt ? new DateTimeOffset(DateTime.SpecifyKind(dt, DateTimeKind.Utc)) : null;

    private sealed record CandidateCustomerRow(
        Guid Id,
        string Code,
        string FullName,
        string CustomerGroup,
        bool IsVip,
        long LifetimeValueVnd,
        DateTime? LastDeliveredAt,
        string ContactStatus,
        Guid? MergedIntoCustomerId,
        string? PhoneE164,
        string? ZaloName,
        string? Email);

    private sealed record AudienceEvaluation(
        int MatchedCount,
        IReadOnlyList<CandidateCustomerRow> Eligible,
        IReadOnlyDictionary<string, int> Excluded);
}
