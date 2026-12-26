using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Iam;
using TeaPremium.Application.Outbox;
using TeaPremium.Application.UseCases;
using TeaPremium.Infrastructure.Content;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.IntegrationTests;

// BR-CAT-06 as amended by the Owner on 24/12/2026, plus the batched product table figures.
public sealed class CatalogDeletionTests(PlatformDatabaseFixture fixture) : IClassFixture<PlatformDatabaseFixture>
{
    private const string Root = "/api/v1/admin/";

    [Fact]
    public async Task EmptyCategoryGoesAndLeavesARedirectWhileParentWithChildrenStays()
    {
        await using var h = await ProductHarness.Create(fixture);
        var parent = await CreateAsync(h, "categories", new { name = "Chén", status = "visible" });
        var child = await CreateAsync(h, "categories", new { name = "Chén đá", status = "visible", parentId = parent.Id });

        using var blocked = await DeleteAsync(h, "categories", parent.Id, new { parent.RowVersion });
        Assert.Equal(HttpStatusCode.Conflict, blocked.StatusCode);
        Assert.Contains("catalog_has_children", await blocked.Content.ReadAsStringAsync(), StringComparison.Ordinal);

        using var stale = await DeleteAsync(h, "categories", child.Id, new { parent.RowVersion });
        Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
        using var removed = await DeleteAsync(h, "categories", child.Id, new { child.RowVersion });
        Assert.Equal(HttpStatusCode.OK, removed.StatusCode);
        Assert.Equal("/danh-muc/chen", (await removed.Content.ReadFromJsonAsync<CatalogDeletion>())!.RedirectTo);

        await using var db = h.App.OwnerContext();
        Assert.False(await db.Set<Category>().AnyAsync(x => x.Id == child.Id));
        Assert.Equal("/danh-muc/chen", (await db.Set<Redirect>().SingleAsync(x => x.SourcePath == "/danh-muc/chen-da")).TargetPath);
        Assert.Equal(1, await db.AuditLogs.CountAsync(x => x.EntityId == child.Id && x.Action == "delete"));
        using var missing = await h.App.Client.GetAsync(Root + "categories/" + child.Id + "/usage");
        Assert.Equal(HttpStatusCode.NotFound, missing.StatusCode);
    }

    [Fact]
    public async Task DeletedTopCategorySendsVisitorsToALivePage()
    {
        await using var h = await ProductHarness.Create(fixture);
        var row = await CreateAsync(h, "categories", new { name = "Trà cổ thụ", status = "visible" });
        using var removed = await DeleteAsync(h, "categories", row.Id, new { row.RowVersion });
        Assert.Equal("/cua-hang", (await removed.Content.ReadFromJsonAsync<CatalogDeletion>())!.RedirectTo);
        // Every list page a deletion can point to must be accepted by the public lookup, or the old address ends in a 404.
        foreach (var target in new[] { "/chat-lieu", "/nghe-nhan" })
        {
            using var made = await h.App.MutateAsync(HttpMethod.Post, Root + "redirects", new { sourcePath = target + "/da-xoa", targetPath = target });
            Assert.True(made.IsSuccessStatusCode, await made.Content.ReadAsStringAsync());
        }
        foreach (var (source, target) in new[] { ("/danh-muc/" + row.Slug, "/cua-hang"), ("/chat-lieu/da-xoa", "/chat-lieu"), ("/nghe-nhan/da-xoa", "/nghe-nhan") })
        {
            using var found = await h.App.Client.GetAsync("/api/v1/store/redirects?path=" + Uri.EscapeDataString(source));
            Assert.Equal(HttpStatusCode.OK, found.StatusCode);
            Assert.Contains($"\"{target}\"", await found.Content.ReadAsStringAsync(), StringComparison.Ordinal);
        }
    }

    [Fact]
    public async Task CategoryWithProductsNeedsOwnerTypedNameAndReplacementAndKeepsEveryProduct()
    {
        await using var h = await ProductHarness.Create(fixture);
        var target = await CreateAsync(h, "categories", new { name = "Ấm mới", status = "visible" });
        var primary = await h.Patch(await h.Create("Ấm một"), new { primaryCategoryId = h.Category, categoryIds = new[] { h.Category } });
        var linked = await h.Patch(await h.Create("Ấm hai"), new { primaryCategoryId = target.Id, categoryIds = new[] { target.Id, h.Category } });
        var usage = (await h.App.Client.GetFromJsonAsync<CatalogUsageView>(Root + "categories/" + h.Category + "/usage"))!;
        Assert.Equal((2, 1, true, true), (usage.Usage.ProductCount, usage.Usage.PrimaryProductCount, usage.RequiresOwner, usage.CanDelete));

        foreach (var body in new object[]
        {
            new { usage.RowVersion },
            new { usage.RowVersion, confirmName = "trà cụ", replacementId = target.Id },
            new { usage.RowVersion, confirmName = "Trà cụ" },
            new { usage.RowVersion, confirmName = "Trà cụ", replacementId = h.Category }
        })
        {
            using var refused = await DeleteAsync(h, "categories", h.Category, body);
            Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);
        }

        var email = await CreateStaffAsync(h, "content");
        await h.App.LoginAsync(email, P009Harness.Password + "-Changed");
        using (var forbidden = await DeleteAsync(h, "categories", h.Category, new { usage.RowVersion, confirmName = "Trà cụ", replacementId = target.Id }))
        {
            Assert.Equal(HttpStatusCode.Forbidden, forbidden.StatusCode);
            Assert.Contains("owner_required", await forbidden.Content.ReadAsStringAsync(), StringComparison.Ordinal);
        }

        await h.App.LoginAsync();
        using var removed = await DeleteAsync(h, "categories", h.Category, new { usage.RowVersion, confirmName = " Trà cụ ", replacementId = target.Id });
        Assert.True(removed.StatusCode == HttpStatusCode.OK, await removed.Content.ReadAsStringAsync());
        var outcome = (await removed.Content.ReadFromJsonAsync<CatalogDeletion>())!;
        Assert.Equal((2, "/danh-muc/am-moi"), (outcome.MovedProducts, outcome.RedirectTo));
        foreach (var id in new[] { primary.Id, linked.Id })
        {
            var product = await h.Get(id);
            Assert.Equal(target.Id, product.PrimaryCategoryId);
            Assert.Equal(new[] { target.Id }, product.CategoryIds);
        }
    }

    [Theory]
    [InlineData("materials")]
    [InlineData("artisans")]
    public async Task MaterialAndArtisanAreDeletedOnlyWhenUnused(string resource)
    {
        await using var h = await ProductHarness.Create(fixture);
        var row = await CreateAsync(h, resource, resource == "materials" ? new { name = "Thủy tinh", kind = "glass" } : (object)new { name = "Nghệ nhân A" });
        var product = await h.Create();
        product = await h.Patch(product, resource == "materials" ? new { materialId = (Guid?)row.Id } : (object)new { artisanId = (Guid?)row.Id });
        using (var blocked = await DeleteAsync(h, resource, row.Id, new { row.RowVersion }))
        {
            Assert.Equal(HttpStatusCode.Conflict, blocked.StatusCode);
            Assert.Contains("catalog_has_products", await blocked.Content.ReadAsStringAsync(), StringComparison.Ordinal);
        }
        await h.Patch(product, resource == "materials" ? new { materialId = (Guid?)null } : (object)new { artisanId = (Guid?)null });
        using var removed = await DeleteAsync(h, resource, row.Id, new { row.RowVersion });
        Assert.Equal(HttpStatusCode.OK, removed.StatusCode);
        Assert.Null((await removed.Content.ReadFromJsonAsync<CatalogDeletion>())!.RedirectTo);
    }

    [Theory]
    [InlineData("materials", "material")]
    [InlineData("artisans", "artisan")]
    [InlineData("categories", "category")]
    public async Task DeletingALinkedItemLeavesItsArticleEditable(string resource, string type)
    {
        await using var h = await ProductHarness.Create(fixture);
        var row = await CreateAsync(h, resource, resource == "materials" ? new { name = "Thủy tinh", kind = "glass" } : (object)new { name = "Mục được nhắc" });
        var author = await CreateAuthorAsync(h);
        var article = await CreateArticleAsync(h, author, "bai-co-link", [new(type, row.Id)]);
        Assert.Equal(1, (await h.App.Client.GetFromJsonAsync<CatalogUsageView>(Root + resource + "/" + row.Id + "/usage"))!.Usage.ArticleCount);
        using var removed = await DeleteAsync(h, resource, row.Id, new { row.RowVersion });
        Assert.True(removed.StatusCode == HttpStatusCode.OK, await removed.Content.ReadAsStringAsync());

        using var edited = await h.App.MutateAsync(HttpMethod.Patch, Root + "articles/" + article.Article.Id, new { article.Article.RowVersion, title = "Tiêu đề mới" });
        Assert.True(edited.StatusCode == HttpStatusCode.OK, await edited.Content.ReadAsStringAsync());
        Assert.Empty((await edited.Content.ReadFromJsonAsync<AdminArticle>())!.Links);
        await using var db = h.App.OwnerContext();
        Assert.False(await db.Set<ArticleLink>().AnyAsync(x => x.TargetId == row.Id));
    }

    [Fact]
    public async Task ReplacedCategoryKeepsItsArticlesOnceAndRefreshesThePublishedOnes()
    {
        await using var h = await ProductHarness.Create(fixture);
        var old = await CreateAsync(h, "categories", new { name = "Chén cũ" });
        var target = await CreateAsync(h, "categories", new { name = "Chén mới", status = "visible" });
        var author = await CreateAuthorAsync(h);
        var single = await CreateArticleAsync(h, author, "bai-mot-link", [new("category", old.Id)]);
        var both = await CreateArticleAsync(h, author, "bai-hai-link", [new("category", old.Id), new("category", target.Id)]);
        await h.App.ExecuteAsync($"UPDATE content.articles SET status='published', published_at=now() WHERE id='{single.Article.Id}'");

        using var removed = await DeleteAsync(h, "categories", old.Id, new { old.RowVersion, replacementId = target.Id });
        Assert.True(removed.StatusCode == HttpStatusCode.OK, await removed.Content.ReadAsStringAsync());

        await using var db = h.App.OwnerContext();
        var links = await db.Set<ArticleLink>().Where(x => x.TargetType == "category").ToArrayAsync();
        Assert.Equal(2, links.Length);
        Assert.All(links, x => Assert.Equal(target.Id, x.TargetId));
        Assert.Equal(new[] { single.Article.Id, both.Article.Id }.Order(), links.Select(x => x.ArticleId).Order());
        var tags = (await db.Set<OutboxMessage>().Where(x => x.Type == StorefrontInvalidate.Message).Select(x => x.Payload).ToArrayAsync())
            .Select(x => JsonSerializer.Deserialize<StorefrontInvalidate>(x)!.Tags).ToArray();
        Assert.Contains(tags, x => x.Contains("article:bai-mot-link") && x.Contains("articles") && x.Contains("category:" + target.Slug));
        Assert.DoesNotContain(tags, x => x.Contains("article:bai-hai-link"));
    }

    [Fact]
    public async Task InsightsGiveDiscountStockAndNoScoreForDrafts()
    {
        await using var h = await ProductHarness.Create(fixture);
        var product = await h.Create(initial: new { name = "Ấm giảm giá", productTypeId = h.Type, defaultVariant = new { priceVnd = 1_000_000, lowStockThreshold = 3 } });
        var variant = Assert.Single(product.Variants);
        await h.App.ExecuteAsync($"""
INSERT INTO pricing.sale_prices(id,variant_id,sale_price_vnd,starts_at,ends_at,created_by) VALUES
 (gen_random_uuid(),'{variant.Id}',850000,now()-interval '1 day',now()+interval '5 day','{h.App.OwnerId}');
INSERT INTO inventory.stock_levels(variant_id,on_hand,reserved) VALUES ('{variant.Id}',4,1)
 ON CONFLICT (variant_id) DO UPDATE SET on_hand=4,reserved=1;
""");
        var page = (await h.App.Client.GetFromJsonAsync<ProductInsightPage>(Root + "products/insights?ids=" + product.Id))!;
        var item = Assert.Single(page.Items);
        Assert.Equal((1_000_000L, 850_000L, 15), (item.Price!.ListPriceVnd, item.Price.SalePriceVnd, item.Price.DiscountPercent));
        Assert.NotNull(item.Price.SaleEndsAt);
        Assert.Equal(("low", 3, 4, 1), (item.Stock!.Level, item.Stock.Available!.Value, item.Stock.OnHand!.Value, item.Stock.Reserved!.Value));
        Assert.Null(item.Seo);
        using var none = await h.App.Client.GetAsync(Root + "products/insights");
        Assert.Equal(HttpStatusCode.OK, none.StatusCode);
    }

    private static async Task<CatalogView> CreateAsync(ProductHarness h, string resource, object body)
    {
        using var response = await h.App.MutateAsync(HttpMethod.Post, Root + resource, body);
        Assert.True(response.StatusCode == HttpStatusCode.Created, await response.Content.ReadAsStringAsync());
        return (await response.Content.ReadFromJsonAsync<CatalogView>())!;
    }
    private static async Task<Guid> CreateAuthorAsync(ProductHarness h)
    {
        using var response = await h.App.MutateAsync(HttpMethod.Post, Root + "authors", new { name = "Tác giả", slug = "tac-gia" });
        Assert.True(response.StatusCode == HttpStatusCode.Created, await response.Content.ReadAsStringAsync());
        return (await response.Content.ReadFromJsonAsync<NamedContent>())!.Id;
    }
    private static async Task<AdminArticle> CreateArticleAsync(ProductHarness h, Guid author, string slug, ArticleReference[] links)
    {
        var body = JsonSerializer.SerializeToElement(new { type = "doc", content = new[] { new { type = "paragraph", content = new[] { new { type = "text", text = "Nội dung thử" } } } } });
        using var response = await h.App.MutateAsync(HttpMethod.Post, Root + "articles", new ArticleRequest(slug, "Bài thử", body, author, Links: links));
        Assert.True(response.StatusCode == HttpStatusCode.Created, await response.Content.ReadAsStringAsync());
        var article = (await response.Content.ReadFromJsonAsync<AdminArticle>())!;
        Assert.Equal(links, article.Links);
        return article;
    }
    private static Task<HttpResponseMessage> DeleteAsync(ProductHarness h, string resource, Guid id, object body) =>
        h.App.MutateAsync(HttpMethod.Delete, Root + resource + "/" + id, body);
    private static async Task<string> CreateStaffAsync(ProductHarness h, string role)
    {
        var email = role + Guid.NewGuid().ToString("N") + "@example.test";
        await using var scope = h.App.Factory.Services.CreateAsyncScope();
        Assert.True((await scope.ServiceProvider.GetRequiredService<ICommandHandler<CreateStaff, StaffView>>()
            .Handle(new(email, "Fixture", P009Harness.Password, [role], h.App.OwnerId, h.App.OwnerStamp), default)) is { IsSuccess: true } created
            && (await scope.ServiceProvider.GetRequiredService<ICommandHandler<ChangeStaffPassword, bool>>()
                .Handle(new(created.Value.Id, P009Harness.Password, P009Harness.Password + "-Changed"), default)).IsSuccess);
        return email;
    }
}
