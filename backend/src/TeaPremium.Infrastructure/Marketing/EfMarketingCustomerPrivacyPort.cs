using Microsoft.EntityFrameworkCore;
using TeaPremium.Application.Marketing.Contracts;
using TeaPremium.Domain.Marketing;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.Infrastructure.Marketing;

/// <summary>
/// GAP-P5-07 / G17 cross-module implementation owned by Marketing for CRM customer merge (A <- B).
/// Strictly respects CrmModuleBoundaryRule (Infrastructure.Crm never references marketing.* entities).
/// </summary>
public sealed class EfMarketingCustomerPrivacyPort(AppDbContext db) : IMarketingCustomerPrivacyPort
{
    public async Task<MarketingCustomerMergeResult> MergeCustomerMarketingAsync(
        Guid sourceCustomerId,
        Guid targetCustomerId,
        CancellationToken ct)
    {
        if (db.Database.CurrentTransaction is null)
        {
            throw new InvalidOperationException("Marketing customer merge reassignment requires an active command transaction.");
        }

        var pairIds = new[] { targetCustomerId, sourceCustomerId }
            .OrderBy(id => id.ToString("D"), StringComparer.Ordinal)
            .ToArray();

        // 1. Lock campaign_recipients for A and B in ascending id order.
        var recipients = await db.Set<CampaignRecipient>()
            .FromSqlInterpolated($"SELECT * FROM marketing.campaign_recipients WHERE customer_id = ANY({pairIds}) ORDER BY id ASC FOR UPDATE")
            .ToArrayAsync(ct);

        var targetByCampaign = recipients
            .Where(r => r.CustomerId == targetCustomerId)
            .ToDictionary(r => r.CampaignId);
        var sourceRecipients = recipients
            .Where(r => r.CustomerId == sourceCustomerId)
            .ToArray();

        var toMove = new List<CampaignRecipient>(sourceRecipients.Length);
        var dedupedCount = 0;

        // Phase 1a: delete losing duplicates BEFORE reassigning CustomerId (zero 23505 on ux_campaign_recipients_campaign_id_customer_id).
        foreach (var rowB in sourceRecipients)
        {
            if (targetByCampaign.TryGetValue(rowB.CampaignId, out var rowA))
            {
                dedupedCount++;
                if (CampaignRules.TargetRecipientWinsOnMerge(rowA.Status, rowB.Status))
                {
                    // Target A wins (higher priority or tie: sent > selected > skipped): drop duplicate B row.
                    db.Set<CampaignRecipient>().Remove(rowB);
                }
                else
                {
                    // Source B has strictly higher priority: drop A row first, then reassign B -> A.
                    db.Set<CampaignRecipient>().Remove(rowA);
                    toMove.Add(rowB);
                }
            }
            else
            {
                toMove.Add(rowB);
            }
        }

        if (dedupedCount > 0)
        {
            await db.SaveChangesAsync(ct);
        }

        // Phase 1b: reassign surviving source recipients to target A.
        foreach (var rowB in toMove)
        {
            rowB.CustomerId = targetCustomerId;
        }

        // 2. Reassign all tracking_links owned by B to A (preserves click & order attribution, including links from deduped recipients).
        var linksB = await db.Set<TrackingLink>()
            .FromSqlInterpolated($"SELECT * FROM marketing.tracking_links WHERE customer_id = {sourceCustomerId} ORDER BY id ASC FOR UPDATE")
            .ToArrayAsync(ct);

        foreach (var link in linksB)
        {
            link.CustomerId = targetCustomerId;
        }

        if (toMove.Count > 0 || linksB.Length > 0)
        {
            await db.SaveChangesAsync(ct);
        }

        // 3. Preserve referral_codes: keep A's code if present (deactivate B's code on stub);
        //    if A has no code and B has one, transfer B's code to A without colliding on ux_referral_codes_code.
        var referralCodes = await db.Set<ReferralCode>()
            .FromSqlInterpolated($"SELECT * FROM marketing.referral_codes WHERE customer_id = ANY({pairIds}) ORDER BY customer_id ASC FOR UPDATE")
            .ToArrayAsync(ct);

        var codeA = referralCodes.SingleOrDefault(x => x.CustomerId == targetCustomerId);
        var codeB = referralCodes.SingleOrDefault(x => x.CustomerId == sourceCustomerId);
        var referralCodeTransferred = false;

        if (codeA is not null && codeB is not null)
        {
            if (codeB.IsActive)
            {
                codeB.IsActive = false;
                await db.SaveChangesAsync(ct);
            }
        }
        else if (codeA is null && codeB is not null)
        {
            var transferredCode = codeB.Code;
            var transferredIsActive = codeB.IsActive;
            var transferredCreatedAt = codeB.CreatedAt;

            // customer_id is PK and code is UNIQUE -> delete B row and flush before inserting A row in the same transaction.
            db.Set<ReferralCode>().Remove(codeB);
            await db.SaveChangesAsync(ct);

            db.Set<ReferralCode>().Add(new ReferralCode
            {
                CustomerId = targetCustomerId,
                Code = transferredCode,
                IsActive = transferredIsActive,
                CreatedAt = transferredCreatedAt
            });
            await db.SaveChangesAsync(ct);
            referralCodeTransferred = true;
        }

        return new MarketingCustomerMergeResult(
            MovedRecipientsCount: toMove.Count,
            DeduplicatedRecipientsCount: dedupedCount,
            MovedTrackingLinksCount: linksB.Length,
            ReferralCodeTransferred: referralCodeTransferred);
    }
}
