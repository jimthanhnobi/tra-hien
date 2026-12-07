using Microsoft.EntityFrameworkCore;
using TeaPremium.Application.Marketing;
using TeaPremium.Application.Orders;
using TeaPremium.Domain.Marketing;
using TeaPremium.Domain.Orders;
using TeaPremium.Infrastructure.Finance;
using TeaPremium.Infrastructure.Persistence;
using PersistenceOrder = TeaPremium.Infrastructure.Persistence.Order;

namespace TeaPremium.Infrastructure.Marketing;

/// <summary>
/// Read-only RepeatableRead snapshot query for P5-04 campaign effectiveness metrics (BR-MKT-10, GAP-P5-08).
/// Maintains 100% zero-drift parity with EfPnlReportQuery (P4-02) and EfChannelReportQuery (P4-03),
/// uses signed checked long arithmetic (never clamped &lt; 0), never selects PII,
/// and skips all cost/COGS queries when caller lacks costs.read.
/// </summary>
public sealed class EfCampaignMetricsQuery(AppDbContext db) : ICampaignMetricsQuery
{
    public async Task<CampaignMetricsView?> GetAsync(
        Guid campaignId,
        bool canReadCosts,
        DateTimeOffset nowUtc,
        CancellationToken ct)
    {
        await using var tx = await FinanceQueryPredicates.BeginReadOnlySnapshotAsync(db, ct);

        var campaign = await db.Set<Campaign>().AsNoTracking()
            .Where(c => c.Id == campaignId)
            .Select(c => new
            {
                c.Id,
                c.Code,
                c.Name,
                c.Kind,
                c.Channel,
                c.Status,
                c.StartsAt,
                c.EndsAt,
                c.BudgetVnd
            })
            .SingleOrDefaultAsync(ct);

        if (campaign is null)
        {
            await tx.CommitAsync(ct);
            return null;
        }

        // 1. Recipient funnel counts (total / selected / sent / skipped).
        var recipientGroups = await db.Set<CampaignRecipient>().AsNoTracking()
            .Where(r => r.CampaignId == campaignId)
            .GroupBy(r => r.Status)
            .Select(g => new
            {
                Status = g.Key,
                Count = g.LongCount()
            })
            .ToArrayAsync(ct);

        long selectedCount = 0L;
        long sentCount = 0L;
        long skippedCount = 0L;
        long recipientsCount = 0L;

        checked
        {
            foreach (var row in recipientGroups)
            {
                recipientsCount += row.Count;
                switch (row.Status)
                {
                    case "selected":
                        selectedCount += row.Count;
                        break;
                    case "sent":
                        sentCount += row.Count;
                        break;
                    case "skipped":
                        skippedCount += row.Count;
                        break;
                }
            }
        }

        // 2. Click funnel: distinct recipients with >= 1 non-bot click (BR-MKT-10) + total non-bot clicks on campaign links.
        var clickedRecipientsCount = await db.Set<CampaignRecipient>().AsNoTracking()
            .Where(r => r.CampaignId == campaignId
                && db.Set<LinkClick>().AsNoTracking().Any(c => c.LinkId == r.TrackingLinkId && !c.IsBot))
            .LongCountAsync(ct);

        var totalNonBotClicksCount = await (
            from click in db.Set<LinkClick>().AsNoTracking()
            join link in db.Set<TrackingLink>().AsNoTracking() on click.LinkId equals link.Id
            where link.CampaignId == campaignId && !click.IsBot
            select click.Id).LongCountAsync(ct);

        // 3. Attributed orders in [starts_at ?? -inf, ends_at + 14 days ?? +inf), strictly excluding is_backfilled = true.
        var (startsAtUtc, endsAtExclusiveUtc) = CampaignMetricsCalculator.ResolveUtcAttributionBounds(
            campaign.StartsAt,
            campaign.EndsAt);

        var attributedOrders = db.Set<PersistenceOrder>().AsNoTracking()
            .Where(o => o.CampaignId == campaignId && !o.IsBackfilled);

        if (startsAtUtc is { } startBound)
        {
            attributedOrders = attributedOrders.Where(o => o.PlacedAt >= startBound);
        }

        if (endsAtExclusiveUtc is { } endBound)
        {
            attributedOrders = attributedOrders.Where(o => o.PlacedAt < endBound);
        }

        var attributedOrdersCount = await attributedOrders.LongCountAsync(ct);

        var deliveredOrders = attributedOrders
            .Where(o => o.Status == OrderStatus.Delivered && o.DeliveredAt != null);

        var orderAggregate = await deliveredOrders
            .GroupBy(_ => 1)
            .Select(g => new
            {
                DeliveredOrdersCount = g.LongCount(),
                GrossMerchandiseVnd = g.Sum(o => (long?)(o.SubtotalVnd - o.DiscountVnd)) ?? 0L,
                ShippingFeeRevenueVnd = g.Sum(o => (long?)o.ShippingFeeVnd) ?? 0L
            })
            .FirstOrDefaultAsync(ct);

        var deliveredOrdersCount = orderAggregate?.DeliveredOrdersCount ?? 0L;
        var grossMerchandiseVnd = orderAggregate?.GrossMerchandiseVnd ?? 0L;
        var shippingFeeRevenueVnd = orderAggregate?.ShippingFeeRevenueVnd ?? 0L;

        // 4. Commercial refunds (RF_c): kind IN ('return', 'adjustment') for delivered campaign orders (O3b; excludes overpayment/cancellation).
        var refundsVnd = await (
            from refund in db.Set<Refund>().AsNoTracking()
            join order in deliveredOrders on refund.OrderId equals order.Id
            where refund.Kind == RefundKind.Return || refund.Kind == RefundKind.Adjustment
            select (long?)refund.AmountVnd).SumAsync(ct) ?? 0L;

        // 5. Campaign marketing expense (M_c): strictly category='marketing' & campaign_id = @id.
        var marketingExpenseVnd = await db.Set<Expense>().AsNoTracking()
            .Where(e => e.CampaignId == campaignId && e.Category == "marketing")
            .SumAsync(e => (long?)e.AmountVnd, ct) ?? 0L;

        // 6. Cost & COGS queries execute ONLY when caller has costs.read (defense-in-depth).
        long soldCogsVnd = 0L;
        long returnRestockCogsVnd = 0L;
        long missingOrderLineCostCount = 0L;

        if (canReadCosts)
        {
            soldCogsVnd = await (
                from line in db.Set<OrderLine>().AsNoTracking()
                join order in deliveredOrders on line.OrderId equals order.Id
                where line.UnitCostVnd != null
                select (long?)((long)line.Quantity * line.UnitCostVnd!.Value)).SumAsync(ct) ?? 0L;

            missingOrderLineCostCount = await (
                from line in db.Set<OrderLine>().AsNoTracking()
                join order in deliveredOrders on line.OrderId equals order.Id
                where line.UnitCostVnd == null
                select line.Id).LongCountAsync(ct);

            // GAP-P4-01: C2 strictly includes return_restock (ref_type='return', reason starting with 'return_receive_goods:');
            // excludes replacement_returned:* and ref_type='order' (G16).
            var receiveGoodsPrefix = ReturnInventoryMarkers.ReceiveGoodsPrefix;
            returnRestockCogsVnd = await (
                from movement in db.Set<StockMovement>().AsNoTracking()
                join ret in db.Set<ReturnRequest>().AsNoTracking() on movement.RefId equals (Guid?)ret.Id
                join order in deliveredOrders on ret.OrderId equals order.Id
                where movement.UnitCostVnd != null
                    && movement.MovementType == "return_restock"
                    && movement.RefType == "return"
                    && movement.Reason != null
                    && movement.Reason.StartsWith(receiveGoodsPrefix)
                select (long?)((long)movement.Quantity * movement.UnitCostVnd!.Value)).SumAsync(ct) ?? 0L;
        }

        await tx.CommitAsync(ct);

        var startsAtOffset = ToOffset(campaign.StartsAt);
        var endsAtOffset = ToOffset(campaign.EndsAt);
        var window = CampaignMetricsCalculator.ResolveAttributionWindow(startsAtOffset, endsAtOffset);

        var metrics = CampaignMetricsCalculator.Calculate(new CampaignMetricsInputs(
            RecipientsCount: recipientsCount,
            SelectedRecipientsCount: selectedCount,
            SentRecipientsCount: sentCount,
            SkippedRecipientsCount: skippedCount,
            ClickedRecipientsCount: clickedRecipientsCount,
            TotalNonBotClicksCount: totalNonBotClicksCount,
            AttributedOrdersCount: attributedOrdersCount,
            DeliveredOrdersCount: deliveredOrdersCount,
            GrossMerchandiseVnd: grossMerchandiseVnd,
            ShippingFeeRevenueVnd: shippingFeeRevenueVnd,
            RefundsVnd: refundsVnd,
            MarketingExpenseVnd: marketingExpenseVnd,
            IncludeCosts: canReadCosts,
            SoldCogsVnd: soldCogsVnd,
            ReturnRestockCogsVnd: returnRestockCogsVnd,
            MissingOrderLineCostCount: missingOrderLineCostCount));

        return new CampaignMetricsView(
            CampaignId: campaign.Id,
            CampaignCode: campaign.Code,
            CampaignName: campaign.Name,
            Kind: campaign.Kind,
            Channel: campaign.Channel,
            Status: campaign.Status,
            StartsAt: startsAtOffset,
            EndsAt: endsAtOffset,
            AttributionWindowStartsAt: window.StartsAtInclusive,
            AttributionWindowEndsAtExclusive: window.EndsAtExclusive,
            GeneratedAtUtc: nowUtc,
            BudgetVnd: campaign.BudgetVnd,
            RecipientsCount: metrics.RecipientsCount,
            SelectedRecipientsCount: metrics.SelectedRecipientsCount,
            SentRecipientsCount: metrics.SentRecipientsCount,
            SkippedRecipientsCount: metrics.SkippedRecipientsCount,
            ClickedRecipientsCount: metrics.ClickedRecipientsCount,
            TotalNonBotClicksCount: metrics.TotalNonBotClicksCount,
            ClickRatePercent: metrics.ClickRatePercent,
            AttributedOrdersCount: metrics.AttributedOrdersCount,
            DeliveredOrdersCount: metrics.DeliveredOrdersCount,
            ConversionRatePercent: metrics.ConversionRatePercent,
            GrossMerchandiseVnd: metrics.GrossMerchandiseVnd,
            ShippingFeeRevenueVnd: metrics.ShippingFeeRevenueVnd,
            RefundsVnd: metrics.RefundsVnd,
            NetRevenueVnd: metrics.NetRevenueVnd,
            MarketingExpenseVnd: metrics.MarketingExpenseVnd,
            SoldCogsVnd: metrics.SoldCogsVnd,
            ReturnRestockCogsVnd: metrics.ReturnRestockCogsVnd,
            CogsVnd: metrics.CogsVnd,
            GrossProfitVnd: metrics.GrossProfitVnd,
            ProfitAfterMarketingVnd: metrics.ProfitAfterMarketingVnd,
            RoiPercent: metrics.RoiPercent,
            MissingOrderLineCostCount: metrics.MissingOrderLineCostCount,
            ProfitDefinitionNote: metrics.ProfitDefinitionNote,
            ProfitWarningMessage: metrics.ProfitWarningMessage);
    }

    private static DateTimeOffset? ToOffset(DateTime? utc)
        => utc.HasValue ? new DateTimeOffset(DateTime.SpecifyKind(utc.Value, DateTimeKind.Utc)) : null;
}
