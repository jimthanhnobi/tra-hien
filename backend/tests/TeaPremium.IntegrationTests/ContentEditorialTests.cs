using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.AspNetCore.Mvc.Testing;
using TeaPremium.Application.Outbox;
using TeaPremium.Infrastructure.Content;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.IntegrationTests;

public sealed class ContentEditorialTests(PlatformDatabaseFixture fixture) : IClassFixture<PlatformDatabaseFixture>
{
    private const string Admin = "/api/v1/admin";
    private const string Store = "/api/v1/store";
    private static readonly Guid Product = Guid.Parse(CatalogInventoryFixture.ProductId);
    private static readonly Guid Cover = Guid.Parse("00000000-0000-0000-0000-000000000005");
    private static readonly Guid Private = Guid.Parse("00000000-0000-0000-0000-000000000009");

    [Fact]
    public async Task ArticleLifecycleKeepsPreviewPrivateAndPublishesOnlyValidVersionedContent()
    {
        await using var app = await P009Harness.CreateAsync(fixture);
        await app.LoginAsync();
        await app.ExecuteAsync(CatalogInventoryFixture.Seed);
        await app.ExecuteAsync("INSERT INTO media.assets(id,storage_key,mime_type,byte_size,purpose) VALUES ('00000000-0000-0000-0000-000000000009','synthetic-private','image/jpeg',1,'evidence')");
        var author = await Send<NamedContent>(app, HttpMethod.Post, "/authors", new { name = "Tác giả kiểm thử", slug = "tac-gia-test" }, HttpStatusCode.Created);
        var category = await Send<NamedContent>(app, HttpMethod.Post, "/article-categories", new { name = "Chuyên mục", slug = "chuyen-muc-test" }, HttpStatusCode.Created);
        var draft = new ArticleRequest("bai-thu", "Bài thử", ArticleBody(300), author.Id, Excerpt: new string('a', 50),
            CategoryId: category.Id, CoverMediaId: Cover, CoverAlt: "Ấm màu nâu", SeoTitle: "Tiêu đề", SeoDescription: "Mô tả");
        await Bad(app, HttpMethod.Post, "/articles", draft with { CoverMediaId = Private }, HttpStatusCode.BadRequest);
        using var noCsrf = await app.Client.PostAsJsonAsync(Admin + "/articles", draft);
        Assert.Equal(HttpStatusCode.BadRequest, noCsrf.StatusCode);
        var saved = await Send<AdminArticle>(app, HttpMethod.Post, "/articles", draft, HttpStatusCode.Created);
        Assert.Single(saved.Links);
        Assert.Equal(Product, saved.Links[0].TargetId);
        Assert.Equal(2, saved.Parts.Count(x => x.ProductId == Product));
        using var hidden = await app.Client.GetAsync(Store + "/articles/bai-thu");
        Assert.Equal(HttpStatusCode.NotFound, hidden.StatusCode);
        using var preview = await app.Client.GetAsync(Admin + "/articles/" + saved.Article.Id + "/preview");
        Assert.Equal(HttpStatusCode.OK, preview.StatusCode);
        Assert.True(preview.Headers.CacheControl?.NoStore);
        using var anonymous = app.Factory.CreateClient(new WebApplicationFactoryClientOptions { BaseAddress = new("https://localhost"), AllowAutoRedirect = false });
        using var anonymousPreview = await anonymous.GetAsync(Admin + "/articles/" + saved.Article.Id + "/preview");
        Assert.Equal(HttpStatusCode.Unauthorized, anonymousPreview.StatusCode);

        var route = "/articles/" + saved.Article.Id;
        var review = await Send<AdminArticle>(app, HttpMethod.Post, route + "/submit-review", new { saved.Article.RowVersion });
        await Bad(app, HttpMethod.Post, route + "/publish", new { saved.Article.RowVersion }, HttpStatusCode.Conflict);
        await Bad(app, HttpMethod.Post, route + "/publish", new { review.Article.RowVersion }, HttpStatusCode.UnprocessableEntity, "authorId");
        _ = await Send<NamedContent>(app, HttpMethod.Post, $"/authors/{author.Id}/publish", new { author.RowVersion });

        var published = await Send<AdminArticle>(app, HttpMethod.Post, route + "/publish", new { review.Article.RowVersion });
        using var store = await app.Client.GetAsync(Store + "/articles/bai-thu");
        Assert.Equal(HttpStatusCode.OK, store.StatusCode);
        var raw = await store.Content.ReadAsStringAsync();
        Assert.DoesNotContain("rowVersion", raw, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("contentJson", raw, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("price", raw, StringComparison.OrdinalIgnoreCase);
        var list = await app.Client.GetFromJsonAsync<StoreArticleList>(Store + $"/articles?category={category.Slug}&relatedTo=product:{Product}");
        Assert.Single(list!.Items);
        Assert.NotNull(list.Category);
        Assert.Equal(category.Slug, list.Category!.Slug);
        Assert.Equal("Chuyên mục", list.Category.Name);

        await Bad(app, HttpMethod.Patch, route, new { published.Article.RowVersion, coverAlt = "" },
            HttpStatusCode.UnprocessableEntity, "coverAlt");
        var renamed = await Send<AdminArticle>(app, HttpMethod.Patch, route, new { published.Article.RowVersion, slug = "bai-thu-moi" });
        var previousPath = Store + "/redirects?path=%2Fkien-thuc%2Fbai-thu";
        var alias = await app.Client.GetFromJsonAsync<RedirectLocation>(previousPath);
        Assert.Equal("/kien-thuc/bai-thu-moi", alias!.TargetPath);
        _ = await Send<AdminArticle>(app, HttpMethod.Post, route + "/archive", new { renamed.Article.RowVersion });
        using var missing = await app.Client.GetAsync(Store + "/articles/bai-thu-moi");
        Assert.Equal(HttpStatusCode.NotFound, missing.StatusCode);
        var redirect = await app.Client.GetFromJsonAsync<RedirectLocation>(previousPath);
        Assert.Equal("/kien-thuc", redirect!.TargetPath);
        await using var db = app.OwnerContext();
        var invalidations = await db.Set<OutboxMessage>().Where(x => x.Type == StorefrontInvalidate.Message)
            .Select(x => x.Payload).ToArrayAsync();
        Assert.Contains(invalidations, payload => JsonSerializer.Deserialize<StorefrontInvalidate>(payload)!.Tags.Contains("article:bai-thu"));
        Assert.True(await db.Set<AuditLog>().AnyAsync(x => x.EntityType == "content.articles" && x.EntityId == saved.Article.Id));
    }

    [Theory]
    [InlineData(49, 300, false)]
    [InlineData(50, 299, false)]
    [InlineData(300, 300, true)]
    [InlineData(301, 300, false)]
    public async Task BrCnt01PublicationBoundaries(int excerpt, int words, bool publishes)
    {
        await using var app = await P009Harness.CreateAsync(fixture);
        await app.LoginAsync();
        await app.ExecuteAsync(CatalogInventoryFixture.Seed);
        var author = await Send<NamedContent>(app, HttpMethod.Post, "/authors", new { name = "Author fixture", slug = "tac-gia" }, HttpStatusCode.Created);
        _ = await Send<NamedContent>(app, HttpMethod.Post, $"/authors/{author.Id}/publish", new { author.RowVersion });
        var row = await Send<AdminArticle>(app, HttpMethod.Post, "/articles", new ArticleRequest("fixture-article", "Fixture", ArticleBody(words),
            author.Id, Excerpt: new string('a', excerpt), CoverMediaId: Cover, CoverAlt: "Alt", SeoTitle: "Title", SeoDescription: "Description"), HttpStatusCode.Created);
        var review = await Send<AdminArticle>(app, HttpMethod.Post, $"/articles/{row.Article.Id}/submit-review", new { row.Article.RowVersion });
        using var result = await app.MutateAsync(HttpMethod.Post, Admin + $"/articles/{row.Article.Id}/publish", new { review.Article.RowVersion });
        Assert.Equal(publishes ? HttpStatusCode.OK : HttpStatusCode.UnprocessableEntity, result.StatusCode);
    }

    [Fact]
    public async Task SyntheticPolicyHasUniqueKindAndPreviewFromSanitizedJson()
    {
        await using var app = await P009Harness.CreateAsync(fixture);
        await app.LoginAsync();
        var fixtureBody = JsonSerializer.Deserialize<JsonElement>("""
{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Synthetic <fixture>"}]}]}
""");
        var input = new PageRequest("doi-tra-gia", "Fixture tổng hợp", fixtureBody, "policy_return");
        var draft = await Send<AdminContentPage>(app, HttpMethod.Post, "/pages", input, HttpStatusCode.Created);
        Assert.Contains("&lt;fixture&gt;", draft.ContentHtml, StringComparison.Ordinal);
        using var hidden = await app.Client.GetAsync(Store + "/pages/doi-tra-gia");
        Assert.Equal(HttpStatusCode.NotFound, hidden.StatusCode);
        await Bad(app, HttpMethod.Post, "/pages", input with { Slug = "another-policy" }, HttpStatusCode.Conflict);
        _ = await Send<AdminContentPage>(app, HttpMethod.Post, $"/pages/{draft.Page.Id}/publish", new { draft.Page.RowVersion });
        var visible = await app.Client.GetFromJsonAsync<StoreContentPage>(Store + "/pages/doi-tra-gia");
        Assert.Equal("policy_return", visible!.Kind);
    }

    [Fact]
    public async Task ContentWriteAloneCannotPublishOrChangePublishedContent()
    {
        await using var app = await P009Harness.CreateAsync(fixture);
        await app.LoginAsync();
        var source = JsonSerializer.Deserialize<JsonElement>("""
{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Synthetic fixture"}]}]}
""");
        var published = await Send<AdminContentPage>(app, HttpMethod.Post, "/pages", new PageRequest("public-fixture", "Public", source), HttpStatusCode.Created);
        _ = await Send<AdminContentPage>(app, HttpMethod.Post, $"/pages/{published.Page.Id}/publish", new { published.Page.RowVersion });
        var draft = await Send<AdminContentPage>(app, HttpMethod.Post, "/pages", new PageRequest("draft-fixture", "Draft", source), HttpStatusCode.Created);
        await app.ExecuteAsync("DELETE FROM iam.role_claims WHERE claim_value='content.publish'");
        await app.LoginAsync();

        await Bad(app, HttpMethod.Post, $"/pages/{draft.Page.Id}/publish", new { draft.Page.RowVersion }, HttpStatusCode.Forbidden);
        await Bad(app, HttpMethod.Patch, $"/pages/{published.Page.Id}", new { published.Page.RowVersion, title = "Denied" }, HttpStatusCode.Forbidden);
        var changed = await Send<AdminContentPage>(app, HttpMethod.Patch, $"/pages/{draft.Page.Id}",
            new { draft.Page.RowVersion, title = "Changed" });
        Assert.Equal("Changed", changed.Page.Title);
        Assert.Equal("draft-fixture", changed.Page.Slug);
        Assert.Contains("Synthetic fixture", changed.ContentHtml, StringComparison.Ordinal);
    }

    [Fact]
    public async Task StoreArticlesRejectsUnknownCategoryWith404AndInvalidatesCategoryAndLinkedEntities()
    {
        await using var app = await P009Harness.CreateAsync(fixture);
        await app.LoginAsync();
        await app.ExecuteAsync(CatalogInventoryFixture.Seed);
        var matId = Guid.CreateVersion7();
        var artId = Guid.CreateVersion7();
        var catId = Guid.CreateVersion7();
        await app.ExecuteAsync($"""
            INSERT INTO catalog.materials(id,slug,name,kind,status) VALUES ('{matId}','chu-ne-link','Chu Nê Link','clay','published');
            INSERT INTO catalog.artisans(id,slug,name,status) VALUES ('{artId}','chu-ban-link','Chu Bân Link','published');
            INSERT INTO catalog.categories(id,slug,name,status) VALUES ('{catId}','am-tu-sa-link','Ấm Tử Sa Link','visible');
            """);

        // Unknown valid category slug -> 404 not_found (blocks soft-404)
        using (var missingCat = await app.Client.GetAsync(Store + "/articles?category=chuyen-muc-khong-ton-tai"))
            Assert.Equal(HttpStatusCode.NotFound, missingCat.StatusCode);

        // Malformed category slug -> 400 validation_failed (before DB lookup)
        using (var badCat = await app.Client.GetAsync(Store + "/articles?category=Bad--Slug"))
            Assert.Equal(HttpStatusCode.BadRequest, badCat.StatusCode);

        // Without category filter -> Category is null
        var allList = await app.Client.GetFromJsonAsync<StoreArticleList>(Store + "/articles");
        Assert.NotNull(allList);
        Assert.Null(allList!.Category);

        // Existing empty category -> 200 OK with empty items and populated category metadata
        var category = await Send<NamedContent>(app, HttpMethod.Post, "/article-categories",
            new { name = "Kỹ thuật pha trà", slug = "ky-thuat-pha-tra", description = "Hướng dẫn pha trà ngon" }, HttpStatusCode.Created);
        var emptyList = await app.Client.GetFromJsonAsync<StoreArticleList>(Store + "/articles?category=ky-thuat-pha-tra");
        Assert.NotNull(emptyList);
        Assert.Empty(emptyList!.Items);
        Assert.NotNull(emptyList.Category);
        Assert.Equal("ky-thuat-pha-tra", emptyList.Category!.Slug);
        Assert.Equal("Kỹ thuật pha trà", emptyList.Category.Name);
        Assert.Equal("Hướng dẫn pha trà ngon", emptyList.Category.Description);

        // Rename category -> invalidates both old & new article-category:<slug> tags
        var renamedCategory = await Send<NamedContent>(app, HttpMethod.Patch, $"/article-categories/{category.Id}",
            new { category.RowVersion, slug = "ky-thuat-tra" });
        await using (var db = app.OwnerContext())
        {
            var catOutbox = await db.Set<OutboxMessage>()
                .Where(x => x.Type == StorefrontInvalidate.Message)
                .OrderByDescending(x => x.OccurredAt)
                .Select(x => x.Payload).FirstAsync();
            var catTags = JsonSerializer.Deserialize<StorefrontInvalidate>(catOutbox)!.Tags;
            Assert.Contains("article-category:ky-thuat-pha-tra", catTags);
            Assert.Contains("article-category:ky-thuat-tra", catTags);
            Assert.Contains("articles", catTags);
            Assert.Contains("sitemap", catTags);
        }

        // Publish article with product + material + artisan + category links -> invalidates all linked entity tags
        var author = await Send<NamedContent>(app, HttpMethod.Post, "/authors", new { name = "Tác giả liên kết", slug = "tac-gia-lien-ket" }, HttpStatusCode.Created);
        _ = await Send<NamedContent>(app, HttpMethod.Post, $"/authors/{author.Id}/publish", new { author.RowVersion });
        var draft = new ArticleRequest("bai-lien-ket", "Bài liên kết", ArticleBody(300), author.Id,
            Excerpt: new string('a', 60), CategoryId: renamedCategory.Id, CoverMediaId: Cover, CoverAlt: "Ảnh bài viết",
            SeoTitle: "Bài liên kết chuẩn SEO", SeoDescription: "Mô tả bài viết liên kết chuẩn SEO.",
            Links: [new ArticleReference("material", matId), new ArticleReference("artisan", artId), new ArticleReference("category", catId)]);
        var saved = await Send<AdminArticle>(app, HttpMethod.Post, "/articles", draft, HttpStatusCode.Created);
        var review = await Send<AdminArticle>(app, HttpMethod.Post, $"/articles/{saved.Article.Id}/submit-review", new { saved.Article.RowVersion });
        var published = await Send<AdminArticle>(app, HttpMethod.Post, $"/articles/{saved.Article.Id}/publish", new { review.Article.RowVersion });

        await using (var db = app.OwnerContext())
        {
            var payloads = await db.Set<OutboxMessage>()
                .Where(x => x.Type == StorefrontInvalidate.Message)
                .Select(x => x.Payload).ToArrayAsync();
            var publishTags = payloads.Select(p => JsonSerializer.Deserialize<StorefrontInvalidate>(p)!.Tags)
                .FirstOrDefault(t => t.Contains("article:bai-lien-ket") && t.Contains("material:chu-ne-link"));
            Assert.NotNull(publishTags);
            Assert.Contains("product:fixture-pot", publishTags!);
            Assert.Contains("material:chu-ne-link", publishTags);
            Assert.Contains("artisan:chu-ban-link", publishTags);
            Assert.Contains("category:am-tu-sa-link", publishTags);
            Assert.Contains("article-category:ky-thuat-tra", publishTags);
        }

        // Remove material/artisan/category links on published article -> STILL invalidates removed entity tags!
        var unlinked = await Send<AdminArticle>(app, HttpMethod.Patch, $"/articles/{saved.Article.Id}",
            new { published.Article.RowVersion, links = Array.Empty<ArticleReference>() });
        Assert.DoesNotContain(unlinked.Links, x => x.TargetType == "material");

        await using (var db = app.OwnerContext())
        {
            var latestPayload = await db.Set<OutboxMessage>()
                .Where(x => x.Type == StorefrontInvalidate.Message)
                .OrderByDescending(x => x.OccurredAt)
                .Select(x => x.Payload).FirstAsync();
            var tags = JsonSerializer.Deserialize<StorefrontInvalidate>(latestPayload)!.Tags;
            Assert.Contains("material:chu-ne-link", tags);
            Assert.Contains("artisan:chu-ban-link", tags);
            Assert.Contains("category:am-tu-sa-link", tags);
            Assert.Contains("product:fixture-pot", tags);
        }
    }

    private static JsonElement ArticleBody(int words)
    {
        var paragraph = new { type = "paragraph", content = new[] { new { type = "text", text = string.Join(' ', Enumerable.Repeat("trà", words)) } } };
        var card = new { type = "productCard", attrs = new { productId = Product } };
        return JsonSerializer.SerializeToElement(new { type = "doc", content = new object[] { paragraph, card, card } });
    }

    private static async Task<T> Send<T>(P009Harness app, HttpMethod method, string path, object body, HttpStatusCode status = HttpStatusCode.OK)
    {
        using var result = await app.MutateAsync(method, Admin + path, body);
        Assert.True(result.StatusCode == status, $"{path} {(int)result.StatusCode}: {await result.Content.ReadAsStringAsync()}");
        return (await result.Content.ReadFromJsonAsync<T>())!;
    }

    private static async Task Bad(P009Harness app, HttpMethod method, string path, object body, HttpStatusCode status, string? field = null)
    {
        using var result = await app.MutateAsync(method, Admin + path, body);
        Assert.Equal(status, result.StatusCode);
        if (field is not null)
        {
            var problem = await result.Content.ReadFromJsonAsync<JsonElement>();
            Assert.True(problem.GetProperty("errors").TryGetProperty(field, out _));
        }
    }
}
