using FluentValidation;
using TeaPremium.Application.Results;
using TeaPremium.Application.Seo;
using TeaPremium.Application.UseCases;

namespace TeaPremium.Application.Catalog;

// One request per table page: price after discount, stock and SEO score of the products on screen.
public sealed record ProductPriceInsight(long ListPriceVnd, long SalePriceVnd, int DiscountPercent, DateTime? SaleEndsAt, DateTime? NextSaleStartsAt);
// Quantities follow the inventory permission: without inventory.write only in/out of stock is told.
public sealed record ProductStockInsight(string Level, int? Available, int? OnHand, int? Reserved, int? LowStockThreshold);
public sealed record ProductSeoIssue(string Level, string Code, string Label, string? Detail);
public sealed record ProductSeoInsight(int Score, string Grade, bool Stale, IReadOnlyList<ProductSeoIssue> Issues);
public sealed record ProductInsight(Guid ProductId, ProductPriceInsight? Price, ProductStockInsight? Stock, ProductSeoInsight? Seo);
public sealed record ProductSeoTotals(DateTimeOffset RanAt, int Scored, double Average, int Good, int NeedsImprovement, int Poor);
public sealed record ProductInsightPage(IReadOnlyList<ProductInsight> Items, ProductSeoTotals Seo);
public sealed record ListProductInsights(Guid[] Ids, ProductActor Actor) : IQuery<ProductInsightPage>;

public interface IProductInsightRead
{
    Task<ProductInsightPage> ReadAsync(ListProductInsights query, SeoAuditReport audit, CancellationToken ct);
}
public sealed class ListProductInsightsValidator : AbstractValidator<ListProductInsights>
{
    public ListProductInsightsValidator()
    {
        RuleFor(x => x.Actor.Id).NotEmpty();
        RuleFor(x => x.Ids).NotNull().Must(x => x is null || x.Length <= 100 && !x.Contains(Guid.Empty));
    }
}
public sealed class ListProductInsightsHandler(IProductInsightRead read, ISeoAuditService audit) : IQueryHandler<ListProductInsights, ProductInsightPage>
{
    public async Task<Result<ProductInsightPage>> Handle(ListProductInsights query, CancellationToken cancellationToken)
    {
        // The nightly job keeps this snapshot; it is only computed here after a restart.
        var report = await audit.GetAuditAsync(null, "product", cancellationToken);
        return report.IsSuccess ? Result.Success(await read.ReadAsync(query, report.Value, cancellationToken)) : Result.Failure<ProductInsightPage>(report.Error);
    }
}

public static class ProductInsightRules
{
    public static int DiscountPercent(long listPriceVnd, long salePriceVnd) =>
        listPriceVnd <= 0 || salePriceVnd >= listPriceVnd ? 0
            : (int)Math.Clamp(Math.Round((listPriceVnd - salePriceVnd) * 100m / listPriceVnd, MidpointRounding.AwayFromZero), 1, 100);
    public static string StockLevel(int available, int? threshold) =>
        available <= 0 ? "out" : threshold is { } limit && available <= limit ? "low" : "in";
}
