using Microsoft.EntityFrameworkCore;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Seo;
using TeaPremium.Application.Time;
using TeaPremium.Domain.Pricing;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.Infrastructure.Catalog;

public sealed class EfProductInsightRead(AppDbContext db, IClock clock) : IProductInsightRead
{
    public async Task<ProductInsightPage> ReadAsync(ListProductInsights query, SeoAuditReport? audit, CancellationToken ct)
    {
        var now = clock.UtcNow;
        var instant = now.UtcDateTime;
        var ids = query.Ids.Distinct().ToArray();
        var products = await db.Set<Product>().AsNoTracking().Where(x => ids.Contains(x.Id))
            .Select(x => new { x.Id, x.Status, x.UpdatedAt }).ToArrayAsync(ct);
        var variants = await db.Set<Variant>().AsNoTracking().Where(x => ids.Contains(x.ProductId) && x.Status == "active")
            .OrderBy(x => x.Position).ThenBy(x => x.Id)
            .Select(x => new { x.Id, x.ProductId, x.PriceVnd, x.LowStockThreshold }).ToArrayAsync(ct);
        var variantIds = variants.Select(x => x.Id).ToArray();
        var sales = (await db.Set<SalePrice>().AsNoTracking().Where(x => variantIds.Contains(x.VariantId) && x.EndsAt > instant)
            .Select(x => new { x.VariantId, x.SalePriceVnd, x.StartsAt, x.EndsAt }).ToArrayAsync(ct)).ToLookup(x => x.VariantId);
        var exact = query.Actor.Has("inventory.write");
        var stock = exact || query.Actor.Has("inventory.read")
            ? await db.Set<StockLevel>().AsNoTracking().Where(x => variantIds.Contains(x.VariantId)).ToDictionaryAsync(x => x.VariantId, ct)
            : null;

        var issues = (audit?.Items ?? []).Where(x => x.EntityType == "product" && x.EntityId is not null).ToLookup(x => x.EntityId!.Value);
        // The audit covers live products only; one that went live after the run has no score yet.
        var live = audit is null ? [] : await db.Set<Product>().AsNoTracking().Where(x => x.Status == "active").Select(x => x.Id).ToArrayAsync(ct);
        var scores = live.Select(x => SeoAuditScoring.ComputeScore(issues[x])).ToArray();
        var grades = scores.Select(SeoAuditScoring.ComputeGrade).ToLookup(x => x, StringComparer.Ordinal);

        var items = products.Select(product =>
        {
            var own = variants.Where(x => x.ProductId == product.Id).ToArray();
            var priced = own.Where(x => x.PriceVnd is not null).Select(x =>
            {
                var price = PricingCalculator.Calculate(true, x.PriceVnd, sales[x.Id].Select(s => new ScheduledPrice(s.SalePriceVnd, s.StartsAt, s.EndsAt)), now)!;
                var discounted = price.EffectivePriceVnd < price.BasePriceVnd;
                return new ProductPriceInsight(price.BasePriceVnd, price.EffectivePriceVnd,
                    ProductInsightRules.DiscountPercent(price.BasePriceVnd, price.EffectivePriceVnd),
                    discounted ? sales[x.Id].Where(s => s.StartsAt <= instant).Select(s => (DateTime?)s.EndsAt).FirstOrDefault() : null,
                    sales[x.Id].Where(s => s.StartsAt > instant).OrderBy(s => s.StartsAt).Select(s => (DateTime?)s.StartsAt).FirstOrDefault());
            }).MinBy(x => x.SalePriceVnd);

            ProductStockInsight? level = null;
            if (stock is not null && own.Length > 0)
            {
                var rows = own.Select(x => (Level: stock.GetValueOrDefault(x.Id), x.LowStockThreshold)).ToArray();
                var onHand = rows.Sum(x => x.Level?.OnHand ?? 0);
                var reserved = rows.Sum(x => x.Level?.Reserved ?? 0);
                var threshold = rows.Sum(x => x.LowStockThreshold);
                var low = rows.Any(x => ProductInsightRules.IsLow((x.Level?.OnHand ?? 0) - (x.Level?.Reserved ?? 0), x.LowStockThreshold));
                level = exact
                    ? new(ProductInsightRules.StockLevel(onHand - reserved, low), onHand - reserved, onHand, reserved, threshold)
                    : new(ProductInsightRules.StockLevel(onHand - reserved, false), null, null, null, null);
            }

            ProductSeoInsight? seo = null;
            if (audit is not null && product.Status == "active")
            {
                var found = issues[product.Id].ToArray();
                var score = SeoAuditScoring.ComputeScore(found);
                seo = new(score, SeoAuditScoring.ComputeGrade(score), product.UpdatedAt > audit.RanAt.UtcDateTime,
                    found.OrderBy(x => x.Level == SeoAuditLevels.Error ? 0 : 1).Select(x => new ProductSeoIssue(x.Level, x.Code, SeoAuditCodes.Label(x.Code), x.Detail ?? x.Message)).ToArray());
            }
            return new ProductInsight(product.Id, priced, level, seo);
        }).ToArray();
        return new(items, audit is null ? null : new(audit.RanAt, scores.Length, scores.Length == 0 ? 0 : Math.Round(scores.Average(), 1),
            grades["good"].Count(), grades["needs_improvement"].Count(), grades["poor"].Count()));
    }
}
