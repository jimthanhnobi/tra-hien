using System.Text.Json.Serialization;
using TeaPremium.Application.Results;

namespace TeaPremium.Application.Catalog;

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record LandingPageAttributeFilter(string Code, string[]? OptionCodes = null, decimal? Min = null, decimal? Max = null);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record LandingPageFilter(Guid[]? CategoryIds = null, Guid[]? ProductTypeIds = null, Guid[]? MaterialIds = null,
    Guid[]? ArtisanIds = null, LandingPageAttributeFilter[]? Attributes = null, long? PriceMin = null, long? PriceMax = null,
    bool InStockOnly = false);

public sealed record StoreAttributeFilter(string Code, string? Option, decimal? Min, decimal? Max);
public sealed record StoreProductQuery(string? Category, string? Collection, string? Type, string? Material,
    string? Artisan, long? PriceMin, long? PriceMax, bool InStock, string? Q, string Sort,
    int Page, int PageSize, StoreAttributeFilter[] Attributes, string? Landing = null);

public sealed record StoreReference(string Slug, string Name);
public sealed record StoreImage(string Url, string? Alt, int? Width, int? Height);
public sealed record StoreRelatedArticle(string Slug, string Title, string? Excerpt, DateTime PublishedAt, StoreImage? Cover = null);
public sealed record StoreProductTaxonomySummary(string Slug, string Name, string? Summary = null, string? Excerpt = null, StoreImage? Image = null);
public sealed record StorePrice(long EffectivePriceVnd, long? OriginalPriceVnd);
public sealed record StoreProductCard(string Slug, string Name, string? Subtitle, string? ShortDescription,
    Guid RepresentativeVariantId, StorePrice Price, string Availability, bool LowStock, StoreImage? Cover);
public sealed record StoreFacet(string Key, string Value, string Label, long ProductCount, string? Type = null);
public sealed record StoreProductPage(StoreProductCard[] Items, int Page, int PageSize, long TotalItems, StoreFacet[] Facets);
public sealed record StoreAttributeValue(string Code, string Name, string? Unit, string? Text, decimal? Number,
    string? OptionCode, string? OptionLabel, bool? Boolean, StoreDimensions? Dimensions, bool IsVariantAxis = false);
public sealed record StoreDimensions(decimal? D, decimal? H, decimal? Mouth, decimal? L, decimal? W);
public sealed record StoreVariant(Guid Id, string Sku, string? Name, StorePrice Price, string Availability,
    bool LowStock, StoreAttributeValue[] Attributes, DateTime? SaleEndsAt = null);
public sealed record StoreProductImage(StoreImage Image, Guid? VariantId, bool IsCover);
public sealed record StoreSeo(string? Title, string? Description, bool Indexable);
public sealed record StoreProductSeo(string? Title, string? Description, bool Indexable, bool ManualNoindex,
    bool ThinDescription, int DescriptionWordCount, StoreImage? OgImage, string? CanonicalUrl = null);
public sealed record StoreProductDetail(string Slug, string Name, string? Subtitle, string? ShortDescription,
    string? DescriptionHtml, string? CareHtml, string? OriginNote, StoreReference Type, StoreProductTaxonomySummary? Material,
    StoreProductTaxonomySummary? Artisan, StoreReference[] Categories, StoreVariant[] Variants, StoreAttributeValue[] Attributes,
    StoreProductImage[] Images, StoreProductSeo Seo, StoreReference[] RelatedProducts,
    StoreReference[] CategoryBreadcrumb, StoreReference[] Collections, StoreRelatedArticle[] RelatedArticles);
public sealed record StoreTaxonomySummary(string Slug, string Name, string? Summary, StoreImage? Image);
public sealed record StoreTaxonomyDetail(string Slug, string Name, string? Summary, string? DescriptionHtml,
    string? BodyHtml, string? Kind, StoreImage? Image, StoreSeo Seo, StoreReference[] Ancestors,
    StoreRelatedArticle[] RelatedArticles);
public sealed record StoreCategoryNode(string Slug, string Name, StoreCategoryNode[] Children);
public sealed record StoreNavigation(StoreCategoryNode[] Categories, StoreReference[] Collections);

public sealed record StoreEmbeddedProductCard(Guid ProductId, string Slug, string Name, string? Subtitle,
    StorePrice Price, string Availability, bool LowStock, StoreImage? Cover);

public sealed record StoreSitemapImage(string Url, string? Title);
public sealed record StoreSitemapEntry(string Path, DateTime LastModified, StoreSitemapImage[] Images);

public sealed record StoreMerchantFeedItem(
    string Id,
    Guid? ItemGroupId,
    string ProductSlug,
    string Title,
    string Description,
    string Path,
    string? ImageLink,
    string[] AdditionalImageLinks,
    string Availability,
    long PriceVnd,
    long? SalePriceVnd,
    DateTime? SalePriceStartsAt,
    DateTime? SalePriceEndsAt,
    string Condition,
    string Brand,
    bool IdentifierExists,
    string? GoogleProductCategory,
    string? ProductType,
    long ShippingFeeVnd,
    int? WeightG,
    string? Material,
    string? Size);

public sealed record StoreMerchantFeed(
    bool SiteIndexable,
    string BrandName,
    long ShippingFlatFeeVnd,
    long? ShippingFreeThresholdVnd,
    DateTime GeneratedAt,
    StoreMerchantFeedItem[] Items);

public static class StoreSitemapTypes
{
    public const string Products = "products";
    public const string Categories = "categories";
    public const string Collections = "collections";
    public const string Landing = "landing";
    public const string Materials = "materials";
    public const string Artisans = "artisans";
    public const string Articles = "articles";
    public const string Authors = "authors";
    public const string Pages = "pages";

    public static readonly string[] All =
    [
        Products, Categories, Collections, Landing, Materials, Artisans, Articles, Authors, Pages
    ];

    public static bool IsValid(string? type) => type is not null && All.Contains(type, StringComparer.Ordinal);
}

public enum StoreTaxonomy { Category, Collection, Material, Artisan }

public interface IStoreCatalogRead
{
    Task<Result<StoreProductPage>> ProductsAsync(StoreProductQuery query, CancellationToken ct);
    Task<StoreProductPage> LandingProductsAsync(LandingPageFilter filter, int page, int pageSize, CancellationToken ct);
    Task<int> CountLandingProductsAsync(LandingPageFilter filter, CancellationToken ct);
    Task<Dictionary<Guid, StoreImage>> ImagesByIdAsync(IEnumerable<Guid?> ids, CancellationToken ct);
    Task<StoreEmbeddedProductCard[]> EmbeddedProductsAsync(Guid[] productIds, CancellationToken ct);
    Task<StoreProductDetail?> ProductAsync(string slug, CancellationToken ct);
    Task<StoreTaxonomySummary[]> TaxonomyListAsync(StoreTaxonomy kind, CancellationToken ct);
    Task<StoreTaxonomyDetail?> TaxonomyAsync(StoreTaxonomy kind, string slug, CancellationToken ct);
    Task<StoreNavigation> NavigationAsync(CancellationToken ct);
}

public interface IStoreSitemapRead
{
    Task<Result<StoreSitemapEntry[]>> ReadAsync(string? type, CancellationToken ct);
}

public interface IStoreMerchantFeedRead
{
    Task<StoreMerchantFeed> ReadAsync(CancellationToken ct);
}
