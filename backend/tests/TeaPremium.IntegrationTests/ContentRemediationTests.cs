using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using TeaPremium.Api.Iam;
using TeaPremium.Infrastructure.Content;
using TeaPremium.Infrastructure.Media;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.IntegrationTests;

public sealed class ContentRemediationTests(PlatformDatabaseFixture fixture) : IClassFixture<PlatformDatabaseFixture>
{
    private const string Admin = "/api/v1/admin";
    private const string Media = "https://media.fixture.invalid";
    private const string Image = Media + "/content/fixture%20image.webp";

    [Fact]
    public async Task NestedCompletedPublicImageIsSavedAndSatisfiesImageOnlyPagePublication()
    {
        await using var app = await CreateApp();
        await SeedImages(app);
        var body = ImageDocument(Image);
        var page = await Send<AdminContentPage>(app, HttpMethod.Post, "/pages",
            new PageRequest("nested-image", "Synthetic page", body), HttpStatusCode.Created);
        var published = await Send<AdminContentPage>(app, HttpMethod.Post, $"/pages/{page.Page.Id}/publish",
            new { page.Page.RowVersion }, HttpStatusCode.OK);
        Assert.Equal("published", published.Page.Status);
        Assert.Equal(Image, published.ContentJson.GetProperty("content")[0].GetProperty("content")[0]
            .GetProperty("content")[0].GetProperty("attrs").GetProperty("src").GetString());
        Assert.Contains($"src=\"{Image}\"", published.ContentHtml, StringComparison.Ordinal);
        Assert.Contains("alt=\"Synthetic &amp; image\"", published.ContentHtml, StringComparison.Ordinal);
    }

    [Fact]
    public async Task MissingPendingPrivateAndNonCanonicalInlineImagesAreRejectedBeforeWrites()
    {
        await using var app = await CreateApp();
        await SeedImages(app);
        await using var db = app.OwnerContext();
        var before = await Effects(db);
        foreach (var url in new[] { Media + "/content/missing.webp", Media + "/content/pending.webp",
            Media + "/content/private-fixture.webp", Media + "/content/%66ixture%20image.webp",
            "https://other.fixture.invalid/content/fixture%20image.webp" })
        {
            using var response = await app.MutateAsync(HttpMethod.Post, Admin + "/pages",
                new PageRequest("rejected-image", "Synthetic page", ImageDocument(url)));
            await AssertField(response, HttpStatusCode.BadRequest);
        }
        Assert.Equal(before, await Effects(db));
        Assert.False(await db.Set<ContentPage>().AnyAsync(row => row.Slug == "rejected-image"));
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task EditAndPublicationRecheckInlineAssetsWithoutChangingRowsAuditOrOutbox(bool article)
    {
        await using var app = await CreateApp();
        await SeedImages(app);
        var body = ImageDocument(Image, article);
        Guid id;
        string version;
        string resource;
        if (article)
        {
            await app.ExecuteAsync(CatalogInventoryFixture.Seed);
            var author = await Send<NamedContent>(app, HttpMethod.Post, "/authors",
                new AuthorRequest("Synthetic Author", "test-author"), HttpStatusCode.Created);
            await Send<NamedContent>(app, HttpMethod.Post, $"/authors/{author.Id}/publish", new { author.RowVersion }, HttpStatusCode.OK);
            var draft = await Send<AdminArticle>(app, HttpMethod.Post, "/articles",
                new ArticleRequest("guarded-image", "Synthetic draft", body, author.Id, Excerpt: new string('a', 50),
                    CoverMediaId: Guid.Parse("00000000-0000-0000-0000-000000000005"), CoverAlt: "Cover alt",
                    SeoTitle: "Title", SeoDescription: "Description"), HttpStatusCode.Created);
            id = draft.Article.Id;
            var review = await Send<AdminArticle>(app, HttpMethod.Post, $"/articles/{id}/submit-review",
                new { draft.Article.RowVersion }, HttpStatusCode.OK);
            version = review.Article.RowVersion;
            resource = "articles";
        }
        else
        {
            var page = await Send<AdminContentPage>(app, HttpMethod.Post, "/pages",
                new PageRequest("guarded-image", "Synthetic draft", body), HttpStatusCode.Created);
            id = page.Page.Id;
            version = page.Page.RowVersion;
            resource = "pages";
        }

        await app.ExecuteAsync("UPDATE media.assets SET purpose = 'evidence' WHERE storage_key = 'content/fixture image.webp'");
        await using var db = app.OwnerContext();
        var before = await Effects(db);
        var path = $"{Admin}/{resource}/{id}";
        using var original = await app.Client.GetAsync(path);
        original.EnsureSuccessStatusCode();
        var unchanged = await original.Content.ReadAsStringAsync();
        using var edit = await app.MutateAsync(HttpMethod.Patch, path, new { rowVersion = version, title = "Rejected title" });
        await AssertField(edit, HttpStatusCode.BadRequest);
        using var publish = await app.MutateAsync(HttpMethod.Post, path + "/publish", new { rowVersion = version });
        await AssertField(publish, HttpStatusCode.UnprocessableEntity);
        using var latest = await app.Client.GetAsync(path);
        latest.EnsureSuccessStatusCode();
        Assert.Equal(unchanged, await latest.Content.ReadAsStringAsync());
        Assert.Equal(before, await Effects(db));
    }

    [Fact]
    public async Task EveryContentJsonReaderReturnsValidationProblemForMalformedBody()
    {
        await using var app = await CreateApp();
        using var csrf = await app.Client.GetAsync(Admin + "/auth/csrf");
        var token = (await csrf.Content.ReadFromJsonAsync<CsrfResponse>())!.Token;
        const string key = "00000000-0000-7000-8000-000000000001";
        (HttpMethod Method, string Path)[] routes =
        [
            (HttpMethod.Post, "/articles"), (HttpMethod.Patch, $"/articles/{key}"),
            (HttpMethod.Post, $"/articles/{key}/submit-review"), (HttpMethod.Post, $"/articles/{key}/publish"),
            (HttpMethod.Post, $"/articles/{key}/archive"),
            (HttpMethod.Post, "/article-categories"), (HttpMethod.Patch, $"/article-categories/{key}"),
            (HttpMethod.Post, "/authors"), (HttpMethod.Patch, $"/authors/{key}"), (HttpMethod.Post, $"/authors/{key}/publish"),
            (HttpMethod.Post, "/landing-pages"), (HttpMethod.Patch, $"/landing-pages/{key}"),
            (HttpMethod.Post, $"/landing-pages/{key}/publish"), (HttpMethod.Post, $"/landing-pages/{key}/archive"),
            (HttpMethod.Post, "/pages"), (HttpMethod.Patch, $"/pages/{key}"),
            (HttpMethod.Post, $"/pages/{key}/publish"), (HttpMethod.Post, "/redirects")
        ];
        foreach (var (method, path) in routes)
        {
            using var request = new HttpRequestMessage(method, Admin + path)
            {
                Content = new StringContent("{", Encoding.UTF8, "application/json")
            };
            request.Headers.Add("X-CSRF-TOKEN", token);
            using var response = await app.Client.SendAsync(request);
            Assert.True(response.StatusCode == HttpStatusCode.BadRequest, $"{method} {path}: {response.StatusCode}");
            Assert.Equal("application/problem+json", response.Content.Headers.ContentType?.MediaType);
            using var problem = await response.Content.ReadFromJsonAsync<JsonDocument>();
            Assert.Equal("validation_failed", problem!.RootElement.GetProperty("code").GetString());
        }
    }

    private async Task<P009Harness> CreateApp()
    {
        var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions(MediaOptions: new MediaStorageOptions { PublicBaseUrl = Media }));
        await app.LoginAsync();
        return app;
    }

    private static Task SeedImages(P009Harness app) => app.ExecuteAsync("""
INSERT INTO media.assets (id,storage_key,mime_type,byte_size,purpose) VALUES
 ('00000000-0000-7000-8000-000000000501','content/fixture image.webp','image/webp',1,'content'),
 ('00000000-0000-7000-8000-000000000502','content/private-fixture.webp','image/webp',1,'evidence');
INSERT INTO media.upload_sessions (id,storage_key,original_name,mime_type,expected_bytes,purpose,expires_at)
VALUES ('00000000-0000-7000-8000-000000000503','content/pending.webp','pending.webp','image/webp',1,'content',now()+interval '1 day');
""");

    private static JsonElement ImageDocument(string url, bool words = false)
    {
        var image = new { type = "image", attrs = new { src = url, alt = "Synthetic & image" } };
        var nested = new { type = "blockquote", content = new[] { new { type = "figure", content = new[] { image } } } };
        object[] blocks = words
            ? [nested, new { type = "paragraph", content = new[] { new { type = "text", text = string.Join(' ', Enumerable.Repeat("word", 300)) } } }]
            : [nested];
        return JsonSerializer.SerializeToElement(new { type = "doc", content = blocks });
    }

    private static async Task<(int Audit, int Outbox)> Effects(AppDbContext db) =>
        (await db.Set<AuditLog>().CountAsync(), await db.Set<OutboxMessage>().CountAsync());

    private static async Task AssertField(HttpResponseMessage response, HttpStatusCode status)
    {
        Assert.Equal(status, response.StatusCode);
        using var problem = await response.Content.ReadFromJsonAsync<JsonDocument>();
        Assert.True(problem!.RootElement.GetProperty("errors").TryGetProperty("contentJson", out _));
    }

    private static async Task<T> Send<T>(P009Harness app, HttpMethod method, string path, object body, HttpStatusCode status)
    {
        using var response = await app.MutateAsync(method, Admin + path, body);
        Assert.True(response.StatusCode == status, $"{path}: {response.StatusCode} {await response.Content.ReadAsStringAsync()}");
        return (await response.Content.ReadFromJsonAsync<T>())!;
    }
}
