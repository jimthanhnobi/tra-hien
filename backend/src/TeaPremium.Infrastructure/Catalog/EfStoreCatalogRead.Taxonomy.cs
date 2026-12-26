using System.Data;
using Microsoft.EntityFrameworkCore;
using TeaPremium.Application.Catalog;
using TeaPremium.Domain.Catalog;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.Infrastructure.Catalog;

public sealed partial class EfStoreCatalogRead
{
    private sealed class TaxonomyRow
    {
        public Guid Id { get; init; }
        public Guid? ParentId { get; init; }
        public required string Slug { get; init; }
        public required string Name { get; init; }
        public string? Summary { get; init; }
        public string? Html { get; init; }
        public string? Body { get; init; }
        public string? Kind { get; init; }
        public Guid? Media { get; init; }
        public string? Title { get; init; }
        public string? Description { get; init; }
        public bool Noindex { get; init; }
        public int Position { get; init; }
    }

    private IQueryable<TaxonomyRow> Taxonomy(StoreTaxonomy kind) => kind switch
    {
        StoreTaxonomy.Category => VisibleCategories.Select(c => new TaxonomyRow
        {
            Id = c.Id,
            ParentId = c.ParentId,
            Slug = c.Slug,
            Name = c.Name,
            Html = c.DescriptionHtml,
            Body = c.BodyHtml,
            Media = c.CoverMediaId,
            Title = c.SeoTitle,
            Description = c.SeoDescription,
            Noindex = c.RobotsNoindex,
            Position = c.SortOrder
        }),
        StoreTaxonomy.Collection => db.Set<CollectionRecord>().Where(c => c.Status == "visible").Select(c => new TaxonomyRow
        {
            Id = c.Id,
            Slug = c.Slug,
            Name = c.Name,
            Html = c.DescriptionHtml,
            Body = c.BodyHtml,
            Media = c.CoverMediaId,
            Title = c.SeoTitle,
            Description = c.SeoDescription,
            Noindex = c.RobotsNoindex,
            Position = c.SortOrder
        }),
        StoreTaxonomy.Material => db.Set<Material>().Where(c => c.Status == "published").Select(c => new TaxonomyRow
        {
            Id = c.Id,
            Slug = c.Slug,
            Name = c.Name,
            Summary = c.Summary,
            Html = c.DescriptionHtml,
            Kind = c.Kind,
            Media = c.CoverMediaId,
            Title = c.SeoTitle,
            Description = c.SeoDescription,
            Noindex = c.RobotsNoindex,
            Position = c.SortOrder
        }),
        StoreTaxonomy.Artisan => db.Set<Artisan>().Where(c => c.Status == "published").Select(c => new TaxonomyRow
        {
            Id = c.Id,
            Slug = c.Slug,
            Name = c.Name,
            Summary = c.Title,
            Html = c.BioHtml,
            Media = c.PortraitMediaId,
            Title = c.SeoTitle,
            Description = c.SeoDescription,
            Noindex = c.RobotsNoindex,
            Position = 0
        }),
        _ => throw new ArgumentOutOfRangeException(nameof(kind))
    };


    public async Task<StoreTaxonomySummary[]> TaxonomyListAsync(StoreTaxonomy kind, CancellationToken ct)
    {
        await using var snapshot = await db.Database.BeginTransactionAsync(IsolationLevel.RepeatableRead, ct);
        var rows = await Taxonomy(kind).OrderBy(x => x.Position).ThenBy(x => x.Slug)
            .Select(x => new { x.Slug, x.Name, x.Summary, x.Media }).ToArrayAsync(ct);
        var assets = await ImagesAsync(rows.Select(x => x.Media), ct);
        return rows.Select(x => new StoreTaxonomySummary(x.Slug, x.Name, x.Summary, Image(assets, x.Media))).ToArray();
    }

    public async Task<StoreTaxonomyDetail?> TaxonomyAsync(StoreTaxonomy kind, string slug, CancellationToken ct)
    {
        if (slug.Contains('\0')) return null;
        await using var snapshot = await db.Database.BeginTransactionAsync(IsolationLevel.RepeatableRead, ct);
        var row = await Taxonomy(kind).SingleOrDefaultAsync(x => x.Slug == slug, ct);
        if (row is null) return null;

        var targetType = kind switch
        {
            StoreTaxonomy.Category => "category",
            StoreTaxonomy.Material => "material",
            StoreTaxonomy.Artisan => "artisan",
            _ => null
        };
        var articleRows = targetType is null
            ? []
            : await (
                from link in db.Set<ArticleLink>().AsNoTracking()
                join art in db.Set<Article>().AsNoTracking() on link.ArticleId equals art.Id
                join author in db.Set<ContentAuthor>().AsNoTracking() on art.AuthorId equals author.Id
                where link.TargetType == targetType && link.TargetId == row.Id
                    && art.Status == "published" && author.Status == "published" && art.PublishedAt != null
                orderby art.PublishedAt descending, art.Id ascending
                select new { art.Slug, art.Title, art.Excerpt, PublishedAt = art.PublishedAt!.Value, art.CoverMediaId, art.CoverAlt })
                .Take(6)
                .ToArrayAsync(ct);

        var assets = await ImagesAsync(articleRows.Select(x => x.CoverMediaId).Append(row.Media), ct);
        var relatedArticles = articleRows
            .Select(x => new StoreRelatedArticle(x.Slug, x.Title, x.Excerpt, x.PublishedAt, Image(assets, x.CoverMediaId, x.CoverAlt)))
            .ToArray();

        var seoKind = kind switch
        {
            StoreTaxonomy.Material => CatalogKind.Material,
            StoreTaxonomy.Artisan => CatalogKind.Artisan,
            StoreTaxonomy.Collection => CatalogKind.Collection,
            _ => CatalogKind.Category
        };
        var entry = new CatalogEntry { Name = row.Name, Summary = row.Summary, SeoTitle = row.Title, SeoDescription = row.Description };
        var seo = CatalogSeo.Resolve(entry, seoKind, content.Sanitize(null, row.Html).Text, await catalog.BrandAsync(ct));
        StoreReference[] ancestors = [];
        var hasListedProducts = true;
        if (kind == StoreTaxonomy.Category)
        {
            var listedIds = StoreCategoryListings.Direct(db);
            var visible = await VisibleCategories
                .Select(c => new { Node = new CategoryChainNode(c.Id, c.ParentId, c.Slug, c.Name), Listed = listedIds.Contains(c.Id) })
                .ToArrayAsync(ct);
            var byId = visible.ToDictionary(c => c.Node.Id, c => c.Node);
            if (row.ParentId.HasValue) ancestors = BuildCategoryChain(byId, row.Id, includeSelf: false);
            hasListedProducts = StoreCategoryListings.WithAncestors(
                visible.Where(c => c.Listed).Select(c => c.Node.Id),
                visible.ToDictionary(c => c.Node.Id, c => c.Node.ParentId)).Contains(row.Id);
        }
        return new(row.Slug, row.Name, row.Summary, row.Html, row.Body, row.Kind, Image(assets, row.Media),
            new(seo.Title, seo.Description, SiteIndexable && !row.Noindex && hasListedProducts), ancestors, relatedArticles);
    }

    private sealed record CategoryChainNode(Guid Id, Guid? ParentId, string Slug, string Name);

    public async Task<StoreNavigation> NavigationAsync(CancellationToken ct)
    {
        await using var snapshot = await db.Database.BeginTransactionAsync(IsolationLevel.RepeatableRead, ct);
        var categories = await VisibleCategories.OrderBy(x => x.SortOrder).ThenBy(x => x.Slug)
            .Select(x => new { x.Id, x.ParentId, x.Slug, x.Name }).ToArrayAsync(ct);
        var byParent = categories.ToLookup(x => x.ParentId);
        StoreCategoryNode[] Children(Guid? parent) => byParent[parent]
            .Select(x => new StoreCategoryNode(x.Slug, x.Name, Children(x.Id))).ToArray();
        var collections = await db.Set<CollectionRecord>().Where(x => x.Status == "visible")
            .OrderBy(x => x.SortOrder).ThenBy(x => x.Slug).Select(x => new StoreReference(x.Slug, x.Name)).ToArrayAsync(ct);
        return new(Children(null), collections);
    }
}
