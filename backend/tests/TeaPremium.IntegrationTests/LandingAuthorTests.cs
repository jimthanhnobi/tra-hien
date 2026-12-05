using System.Globalization;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Outbox;
using TeaPremium.Infrastructure.Content;
using TeaPremium.Infrastructure.Media;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.IntegrationTests;

public sealed class LandingAuthorTests(PlatformDatabaseFixture fixture) : IClassFixture<PlatformDatabaseFixture>
{
    private const string Admin = "/api/v1/admin";
    private const string Store = "/api/v1/store";
    private const string Media = "https://media.fixture.invalid";
    private const string PublicImageUrl = Media + "/content/author-bio.webp";
    private static readonly JsonSerializerOptions WebJson = new(JsonSerializerDefaults.Web);

    private static readonly Guid TypeId = Guid.Parse("00000000-0000-0000-0000-000000000001");
    private static readonly Guid CategoryId = Guid.Parse("00000000-0000-0000-0000-000000000002");
    private static readonly Guid MaterialId = Guid.Parse("00000000-0000-0000-0000-000000000003");
    private static readonly Guid ArtisanId = Guid.Parse("00000000-0000-0000-0000-000000000004");
    private static readonly Guid CoverId = Guid.Parse("00000000-0000-0000-0000-000000000005");
    private static readonly Guid Material2Id = Guid.Parse("00000000-0000-0000-0000-000000000310");
    private static readonly Guid Category2Id = Guid.Parse("00000000-0000-0000-0000-000000000311");
    private static readonly Guid PrivateAssetId = Guid.Parse("00000000-0000-0000-0000-000000000312");
    private static readonly Guid CapacityAttrId = Guid.Parse("00000000-0000-0000-0000-000000000313");

    [Fact]
    public async Task LandingPageEnforcesIntro150WordsDynamicNoindexBelow4AndAndFiltering()
    {
        await using var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions(
            ConfigOverrides: new Dictionary<string, string?> { ["SITE_INDEXABLE"] = "true" },
            MediaOptions: new MediaStorageOptions { PublicBaseUrl = Media }));
        await app.LoginAsync();
        await SeedCatalogForLandingAsync(app, productCount: 3);

        var filter = new LandingPageFilter(
            CategoryIds: [CategoryId],
            MaterialIds: [MaterialId],
            Attributes: [new LandingPageAttributeFilter("volume_ml", Min: 150m, Max: 260m)],
            PriceMin: 800_000,
            PriceMax: 2_500_000,
            InStockOnly: true);

        // Draft allows < 150 words; body has 200 words but does NOT count toward intro 150-word gate.
        var draft = await Send<AdminLandingPage>(app, HttpMethod.Post, "/landing-pages",
            new LandingPageRequest("am-chu-ne", "Ấm tử sa chu nê", "Ấm tử sa chu nê chọn lọc",
                Doc(149), filter, BodyJson: Doc(200), CoverMediaId: CoverId, RobotsNoindex: false),
            HttpStatusCode.Created);
        Assert.Equal("draft", draft.LandingPage.Status);
        Assert.Equal(149, draft.IntroWordCount);
        Assert.Equal(3, draft.MatchingProductCount);
        Assert.True(draft.BelowMinimumProducts);
        Assert.False(draft.Indexable);
        Assert.Single(draft.Warnings);

        // Store endpoints must return 404 while draft (including store/products?landing=).
        using (var draftDetail = await app.Client.GetAsync(Store + "/landing-pages/am-chu-ne"))
            Assert.Equal(HttpStatusCode.NotFound, draftDetail.StatusCode);
        using (var draftProducts = await app.Client.GetAsync(Store + "/products?landing=am-chu-ne"))
            Assert.Equal(HttpStatusCode.NotFound, draftProducts.StatusCode);
        using (var unknownLanding = await app.Client.GetAsync(Store + "/products?landing=khong-ton-tai"))
            Assert.Equal(HttpStatusCode.NotFound, unknownLanding.StatusCode);
        using (var badLanding = await app.Client.GetAsync(Store + "/products?landing=Bad_Slug"))
            Assert.Equal(HttpStatusCode.BadRequest, badLanding.StatusCode);

        // Publish with 149 words in intro MUST fail 422 publish_requirements_not_met even when body has 200 words.
        await Bad(app, HttpMethod.Post, $"/landing-pages/{draft.LandingPage.Id}/publish",
            new { draft.LandingPage.RowVersion }, HttpStatusCode.UnprocessableEntity, "introJson");

        // Update to 150 words -> publish succeeds with 3 products, returning warning + dynamic noindex without mutating robotsNoindex.
        var ready = await Send<AdminLandingPage>(app, HttpMethod.Patch, $"/landing-pages/{draft.LandingPage.Id}",
            new { draft.LandingPage.RowVersion, introJson = Doc(150) });
        Assert.Equal(150, ready.IntroWordCount);

        var published = await Send<AdminLandingPage>(app, HttpMethod.Post, $"/landing-pages/{draft.LandingPage.Id}/publish",
            new { ready.LandingPage.RowVersion });
        Assert.Equal("published", published.LandingPage.Status);
        Assert.NotNull(published.LandingPage.PublishedAt);
        Assert.False(published.LandingPage.RobotsNoindex);
        Assert.Equal(3, published.MatchingProductCount);
        Assert.True(published.BelowMinimumProducts);
        Assert.False(published.Indexable);
        Assert.Equal("landing_below_minimum_products", Assert.Single(published.Warnings).Code);

        // PATCH published with 149 words MUST fail 422.
        await Bad(app, HttpMethod.Patch, $"/landing-pages/{draft.LandingPage.Id}",
            new { published.LandingPage.RowVersion, introJson = Doc(149) },
            HttpStatusCode.UnprocessableEntity, "introJson");

        // Store landing detail & list at 3 products -> indexable=false, no internal fields leaked.
        using var storeResp = await app.Client.GetAsync(Store + "/landing-pages/am-chu-ne");
        Assert.Equal(HttpStatusCode.OK, storeResp.StatusCode);
        Assert.True(storeResp.Headers.CacheControl?.NoStore);
        var rawStore = await storeResp.Content.ReadAsStringAsync();
        Assert.DoesNotContain("rowVersion", rawStore, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("introJson", rawStore, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("bodyJson", rawStore, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("\"filter\"", rawStore, StringComparison.OrdinalIgnoreCase);
        var storeLanding = JsonSerializer.Deserialize<StoreLandingPage>(rawStore, WebJson)!;
        Assert.False(storeLanding.Indexable);
        Assert.False(storeLanding.RobotsNoindex);
        Assert.Equal(3, storeLanding.MatchingProductCount);
        Assert.True(storeLanding.BelowMinimumProducts);
        Assert.NotEmpty(storeLanding.Seo.Title);
        Assert.NotEmpty(storeLanding.Seo.Description);

        // Preview products == Store products?landing= count.
        var preview = await app.Client.GetFromJsonAsync<StoreProductPage>(Admin + $"/landing-pages/{draft.LandingPage.Id}/preview-products");
        var viaStore = await app.Client.GetFromJsonAsync<StoreProductPage>(Store + "/products?landing=am-chu-ne");
        Assert.Equal(3, preview!.TotalItems);
        Assert.Equal(3, viaStore!.TotalItems);

        // AND combination: narrow capacity range + priceMax; conflicting material yields 200 empty (NOT 404/400).
        var narrowed = await app.Client.GetFromJsonAsync<StoreProductPage>(Store + "/products?landing=am-chu-ne&attr.volume_ml=200-260&inStock=false");
        Assert.Equal(2, narrowed!.TotalItems);
        var emptyIntersection = await app.Client.GetFromJsonAsync<StoreProductPage>(Store + "/products?landing=am-chu-ne&material=tu-ne-2");
        Assert.Equal(0, emptyIntersection!.TotalItems);
        Assert.Empty(emptyIntersection.Items);
        var emptyPriceIntersection = await app.Client.GetFromJsonAsync<StoreProductPage>(Store + "/products?landing=am-chu-ne&priceMax=500000");
        Assert.Equal(0, emptyPriceIntersection!.TotalItems);

        // Store landing list filtered by category & material (BR-SEO-42).
        var relatedLandings = await app.Client.GetFromJsonAsync<ContentList<StoreLandingPageSummary>>(
            Store + "/landing-pages?category=am-tra&material=chu-ne");
        Assert.Single(relatedLandings!.Items);
        Assert.Equal("am-chu-ne", relatedLandings.Items[0].Slug);
        Assert.False(relatedLandings.Items[0].Indexable);

        // Add 4th matching product -> AC-P3-14: landing becomes indexable=true automatically without editing landing!
        await AddProductAsync(app, 4, priceVnd: 1_500_000, capacityMl: 230m, stock: 2);
        var storeLanding4 = await app.Client.GetFromJsonAsync<StoreLandingPage>(Store + "/landing-pages/am-chu-ne");
        Assert.Equal(4, storeLanding4!.MatchingProductCount);
        Assert.False(storeLanding4.BelowMinimumProducts);
        Assert.True(storeLanding4.Indexable);
        Assert.True(storeLanding4.Seo.Indexable);

        // Manual robotsNoindex=true overrides indexable even with 4 products.
        var manualNoindex = await Send<AdminLandingPage>(app, HttpMethod.Patch, $"/landing-pages/{draft.LandingPage.Id}",
            new { published.LandingPage.RowVersion, robotsNoindex = true });
        Assert.True(manualNoindex.LandingPage.RobotsNoindex);
        Assert.False(manualNoindex.Indexable);
        Assert.Empty(manualNoindex.Warnings);

        // Slug rename creates 301 redirect /chu-de/am-chu-ne -> /chu-de/am-chu-ne-moi; archive creates fallback 301 to /danh-muc/am-tra.
        var renamed = await Send<AdminLandingPage>(app, HttpMethod.Patch, $"/landing-pages/{draft.LandingPage.Id}",
            new { manualNoindex.LandingPage.RowVersion, slug = "am-chu-ne-moi", robotsNoindex = false });
        var renameRedirect = await app.Client.GetFromJsonAsync<RedirectLocation>(Store + "/redirects?path=%2Fchu-de%2Fam-chu-ne");
        Assert.Equal("/chu-de/am-chu-ne-moi", renameRedirect!.TargetPath);

        var archived = await Send<AdminLandingPage>(app, HttpMethod.Post, $"/landing-pages/{draft.LandingPage.Id}/archive",
            new { renamed.LandingPage.RowVersion });
        Assert.Equal("archived", archived.LandingPage.Status);
        Assert.NotNull(archived.LandingPage.PublishedAt);
        Assert.Equal(published.LandingPage.PublishedAt.Value.Ticks / 10, archived.LandingPage.PublishedAt.Value.Ticks / 10);
        using (var archivedProducts = await app.Client.GetAsync(Store + "/products?landing=am-chu-ne-moi"))
            Assert.Equal(HttpStatusCode.NotFound, archivedProducts.StatusCode);
        var archiveRedirect = await app.Client.GetFromJsonAsync<RedirectLocation>(Store + "/redirects?path=%2Fchu-de%2Fam-chu-ne");
        Assert.Equal("/danh-muc/am-tra", archiveRedirect!.TargetPath);

        // Republish from archived clears redirect occupying /chu-de/am-chu-ne-moi.
        var republished = await Send<AdminLandingPage>(app, HttpMethod.Post, $"/landing-pages/{draft.LandingPage.Id}/publish",
            new { archived.LandingPage.RowVersion });
        Assert.Equal("published", republished.LandingPage.Status);
        using (var clearedRedirect = await app.Client.GetAsync(Store + "/redirects?path=%2Fchu-de%2Fam-chu-ne-moi"))
            Assert.Equal(HttpStatusCode.NotFound, clearedRedirect.StatusCode);

        // Audit log for content.landing_pages records status/robots_noindex and redacts title/h1/filter/intro_html.
        await using var db = app.OwnerContext();
        var landingAudits = await db.Set<AuditLog>().AsNoTracking()
            .Where(x => x.EntityType == "content.landing_pages" && x.EntityId == draft.LandingPage.Id)
            .Select(x => x.Changes).ToArrayAsync();
        Assert.NotEmpty(landingAudits);
        Assert.All(landingAudits, json =>
        {
            Assert.DoesNotContain("Ấm tử sa chu nê", json, StringComparison.Ordinal);
            Assert.DoesNotContain("volume_ml", json, StringComparison.Ordinal);
        });
    }

    [Fact]
    public async Task AuthorPatchChecksPermissionBeforeStaffProbeReturnsStaffConflictAndChunks200TagInvalidation()
    {
        await using var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions(
            MediaOptions: new MediaStorageOptions { PublicBaseUrl = Media }));
        await app.LoginAsync();
        await app.ExecuteAsync(CatalogInventoryFixture.Seed);
        await app.ExecuteAsync("""
INSERT INTO media.assets(id,storage_key,mime_type,byte_size,purpose) VALUES
 ('00000000-0000-0000-0000-000000000312','content/private-bio.webp','image/webp',1,'evidence'),
 ('00000000-0000-0000-0000-000000000319','content/author-bio.webp','image/webp',1,'content');
""");
        Guid ownerStaffId;
        await using (var db = app.OwnerContext())
            ownerStaffId = await db.Users.Select(u => u.Id).FirstAsync();

        // Owner creates author1 linked to ownerStaffId and valid public bio image.
        var author1 = await Send<AdminAuthor>(app, HttpMethod.Post, "/authors",
            new AuthorRequest("Nghệ nhân A", "tac-gia-a", "Chuyên gia trà",
                $"<p>Tiểu sử</p><img src=\"{PublicImageUrl}\" alt=\"Ảnh\" />", CoverId, ownerStaffId),
            HttpStatusCode.Created);
        Assert.Equal(ownerStaffId, author1.StaffId);

        // Private/evidence image in bioHtml must be rejected 400.
        await Bad(app, HttpMethod.Patch, $"/authors/{author1.Id}",
            new { author1.RowVersion, bioHtml = $"<p>Test</p><img src=\"{Media}/content/private-bio.webp\" />" },
            HttpStatusCode.BadRequest, "bioHtml");

        // Owner creates author2 and tries to link the SAME staffId -> 409 author_staff_already_linked (errors.staffId).
        var author2 = await Send<AdminAuthor>(app, HttpMethod.Post, "/authors",
            new AuthorRequest("Nghệ nhân B", "tac-gia-b"), HttpStatusCode.Created);
        using (var duplicate = await app.MutateAsync(HttpMethod.Patch, Admin + $"/authors/{author2.Id}",
            new { author2.RowVersion, staffId = ownerStaffId }))
        {
            Assert.Equal(HttpStatusCode.Conflict, duplicate.StatusCode);
            var problem = await duplicate.Content.ReadFromJsonAsync<JsonElement>();
            Assert.Equal("author_staff_already_linked", problem.GetProperty("code").GetString());
            Assert.True(problem.GetProperty("errors").TryGetProperty("staffId", out _));
        }

        // Publish author1 and seed 205 published articles to verify >200 tag batching in ContentRouting.Invalidate.
        var publishedAuthor1 = await Send<AdminAuthor>(app, HttpMethod.Post, $"/authors/{author1.Id}/publish",
            new { author1.RowVersion });
        await using (var db = app.OwnerContext())
        {
            for (var i = 1; i <= 205; i++)
            {
                db.Add(new Article
                {
                    Id = Guid.CreateVersion7(),
                    Slug = $"bai-viet-fanout-{i}",
                    Title = $"Bài {i}",
                    ContentJson = """{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Nội dung"}]}]}""",
                    ContentHtml = "<p>Nội dung</p>",
                    AuthorId = author1.Id,
                    CreatedByStaffId = ownerStaffId,
                    Status = "published",
                    PublishedAt = DateTime.UtcNow.AddMinutes(-i),
                    CreatedAt = DateTime.UtcNow.AddMinutes(-i),
                    UpdatedAt = DateTime.UtcNow.AddMinutes(-i)
                });
            }
            await db.SaveChangesAsync();
            await db.Set<OutboxMessage>().ExecuteDeleteAsync();
        }

        // Rename published author1 -> creates /tac-gia/tac-gia-a -> /tac-gia/tac-gia-a-moi AND emits chunked <=200 tag invalidation messages.
        var renamedAuthor1 = await Send<AdminAuthor>(app, HttpMethod.Patch, $"/authors/{author1.Id}",
            new { publishedAuthor1.RowVersion, slug = "tac-gia-a-moi", jobTitle = "Nghệ nhân cao cấp" });
        var authorRedirect = await app.Client.GetFromJsonAsync<RedirectLocation>(Store + "/redirects?path=%2Ftac-gia%2Ftac-gia-a");
        Assert.Equal("/tac-gia/tac-gia-a-moi", authorRedirect!.TargetPath);

        await using (var db = app.OwnerContext())
        {
            var batches = await db.Set<OutboxMessage>().AsNoTracking()
                .Where(x => x.Type == StorefrontInvalidate.Message)
                .Select(x => x.Payload).ToArrayAsync();
            var deserialized = batches.Select(p => JsonSerializer.Deserialize<StorefrontInvalidate>(p)!).ToArray();
            var fanoutBatches = deserialized.Where(b => b.Tags.Any(t => t.StartsWith("article:bai-viet-fanout-", StringComparison.Ordinal))).ToArray();
            Assert.True(fanoutBatches.Length >= 2, $"Expected >=2 batches for >200 tags, got {fanoutBatches.Length}.");
            Assert.All(deserialized, b => Assert.InRange(b.Tags.Length, 1, 200));
            var allTags = deserialized.SelectMany(b => b.Tags).ToArray();
            Assert.Equal(allTags.Length, allTags.Distinct(StringComparer.Ordinal).Count());
            Assert.Contains("author:tac-gia-a", allTags);
            Assert.Contains("author:tac-gia-a-moi", allTags);
            Assert.Contains("article:bai-viet-fanout-1", allTags);
            Assert.Contains("article:bai-viet-fanout-205", allTags);

            // Audit log for content.authors MUST redact staff_id and PII (Owner adjustment #1).
            var authorAudits = await db.Set<AuditLog>().AsNoTracking()
                .Where(x => x.EntityType == "content.authors" && x.EntityId == author1.Id)
                .Select(x => x.Changes).ToArrayAsync();
            Assert.NotEmpty(authorAudits);
            Assert.All(authorAudits, json =>
            {
                Assert.DoesNotContain(ownerStaffId.ToString(), json, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain("Nghệ nhân A", json, StringComparison.Ordinal);
                Assert.DoesNotContain("Chuyên gia trà", json, StringComparison.Ordinal);
            });
        }

        // Public store author endpoint returns profile + paginated articles, NEVER leaks staffId.
        using (var publicResp = await app.Client.GetAsync(Store + "/authors/tac-gia-a-moi?page=1&pageSize=10"))
        {
            Assert.Equal(HttpStatusCode.OK, publicResp.StatusCode);
            var raw = await publicResp.Content.ReadAsStringAsync();
            Assert.DoesNotContain("staffId", raw, StringComparison.OrdinalIgnoreCase);
            Assert.DoesNotContain(ownerStaffId.ToString(), raw, StringComparison.OrdinalIgnoreCase);
            var detail = JsonSerializer.Deserialize<StoreAuthorDetail>(raw, WebJson)!;
            Assert.Equal("tac-gia-a-moi", detail.Slug);
            Assert.Equal(10, detail.Articles.Items.Length);
            Assert.Equal(205, detail.Articles.TotalItems);
        }

        // Revoke staff.manage -> content editor CANNOT send staffId (even random/null) -> 403 BEFORE staff probe;
        // GET hides staffId; PATCH without staffId succeeds.
        await app.ExecuteAsync("DELETE FROM iam.role_claims WHERE claim_value='staff.manage'");
        await app.LoginAsync();

        var fetched = await app.Client.GetFromJsonAsync<AdminAuthor>(Admin + $"/authors/{author1.Id}");
        Assert.Null(fetched!.StaffId);

        await Bad(app, HttpMethod.Patch, $"/authors/{author2.Id}",
            new { author2.RowVersion, staffId = Guid.NewGuid() }, HttpStatusCode.Forbidden);
        await Bad(app, HttpMethod.Patch, $"/authors/{author2.Id}",
            new { author2.RowVersion, staffId = (Guid?)null }, HttpStatusCode.Forbidden);
        await Bad(app, HttpMethod.Post, "/authors",
            new { name = "Blocked", slug = "blocked-author", staffId = Guid.NewGuid() }, HttpStatusCode.Forbidden);

        var editedWithoutStaff = await Send<AdminAuthor>(app, HttpMethod.Patch, $"/authors/{author2.Id}",
            new { author2.RowVersion, name = "Nghệ nhân B mới", jobTitle = "Biên tập" });
        Assert.Equal("Nghệ nhân B mới", editedWithoutStaff.Name);
        Assert.Null(editedWithoutStaff.StaffId);
    }

    [Fact]
    public async Task LandingPageSeoFallbackFollowsBrandSettingAndWordBoundaries()
    {
        await using var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions(
            ConfigOverrides: new Dictionary<string, string?> { ["SITE_INDEXABLE"] = "true" },
            MediaOptions: new MediaStorageOptions { PublicBaseUrl = Media }));
        await app.LoginAsync();
        await SeedCatalogForLandingAsync(app, productCount: 3);

        const string introText = "Ấm tử sa chu nê thủ công chế tác tinh xảo từ đất khoáng nguyên chất Nghi Hưng giúp giữ hương trà thanh khiết bền lâu qua từng tuần nước thưởng trà mỗi sáng. ";
        var longIntro = string.Join(' ', Enumerable.Repeat(introText.Trim(), 8)); // > 150 words & > 160 text elements
        var filter = new LandingPageFilter(CategoryIds: [CategoryId]);

        var created = await Send<AdminLandingPage>(app, HttpMethod.Post, "/landing-pages",
            new LandingPageRequest("am-chu-ne-seo", "Ấm chu nê", "Ấm chu nê", DocText(longIntro), filter),
            HttpStatusCode.Created);
        var published = await Send<AdminLandingPage>(app, HttpMethod.Post, $"/landing-pages/{created.LandingPage.Id}/publish",
            new { created.LandingPage.RowVersion });

        // 1. seo.brand_name missing -> NO hardcoded "Trà Hiên" fallback.
        await app.ExecuteAsync("DELETE FROM platform.settings WHERE key = 'seo.brand_name'");
        var noBrand = await app.Client.GetFromJsonAsync<StoreLandingPage>(Store + "/landing-pages/am-chu-ne-seo");
        Assert.Equal("Ấm chu nê", noBrand!.Seo.Title);
        Assert.DoesNotContain("Trà Hiên", noBrand.Seo.Title, StringComparison.Ordinal);

        // 2. seo.brand_name empty/whitespace -> NO hardcoded fallback.
        await app.ExecuteAsync("""
INSERT INTO platform.settings(key, value) VALUES ('seo.brand_name', '"   "')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;
""");
        var blankBrand = await app.Client.GetFromJsonAsync<StoreLandingPage>(Store + "/landing-pages/am-chu-ne-seo");
        Assert.Equal("Ấm chu nê", blankBrand!.Seo.Title);

        // 3. seo.brand_name present -> appended when title + " | " + brand <= 60 text elements.
        await app.ExecuteAsync("""
INSERT INTO platform.settings(key, value) VALUES ('seo.brand_name', '"Trà Hiên Nghệ Thuật"')
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;
""");
        var withBrand = await app.Client.GetFromJsonAsync<StoreLandingPage>(Store + "/landing-pages/am-chu-ne-seo");
        Assert.Equal("Ấm chu nê | Trà Hiên Nghệ Thuật", withBrand!.Seo.Title);

        // Fallback description > 160 text elements trimmed at Vietnamese word boundary via CatalogSeo.TrimWords.
        Assert.Equal(CatalogSeo.TrimWords(longIntro, 160), withBrand.Seo.Description);
        Assert.InRange(StringInfo.ParseCombiningCharacters(withBrand.Seo.Description).Length, 1, 160);

        // 4. Title <= 60 but title + " | " + brand > 60 -> drops " | {brand}" first, keeps full title intact.
        const string mediumTitle = "Ấm tử sa Nghi Hưng thủ công nghệ nhân tuyển chọn";
        Assert.True(StringInfo.ParseCombiningCharacters(mediumTitle).Length <= 60);
        Assert.True(StringInfo.ParseCombiningCharacters(mediumTitle + " | Trà Hiên Nghệ Thuật").Length > 60);
        var mediumPatched = await Send<AdminLandingPage>(app, HttpMethod.Patch, $"/landing-pages/{created.LandingPage.Id}",
            new { published.LandingPage.RowVersion, title = mediumTitle });
        var mediumStore = await app.Client.GetFromJsonAsync<StoreLandingPage>(Store + "/landing-pages/am-chu-ne-seo");
        Assert.Equal(mediumTitle, mediumStore!.Seo.Title);
        Assert.DoesNotContain("|", mediumStore.Seo.Title, StringComparison.Ordinal);

        // 5. Title itself > 60 text elements -> drops " | {brand}" first then trims at Vietnamese word boundary <= 60.
        const string longTitle = "Bộ sưu tập ấm tử sa Nghi Hưng đất chu nê cổ truyền chế tác thủ công tinh xảo";
        Assert.True(StringInfo.ParseCombiningCharacters(longTitle).Length > 60);
        var longPatched = await Send<AdminLandingPage>(app, HttpMethod.Patch, $"/landing-pages/{created.LandingPage.Id}",
            new { mediumPatched.LandingPage.RowVersion, title = longTitle });
        var longStore = await app.Client.GetFromJsonAsync<StoreLandingPage>(Store + "/landing-pages/am-chu-ne-seo");
        Assert.Equal(CatalogSeo.TrimWords(longTitle, 60), longStore!.Seo.Title);
        Assert.InRange(StringInfo.ParseCombiningCharacters(longStore.Seo.Title).Length, 1, 60);
        Assert.DoesNotContain("|", longStore.Seo.Title, StringComparison.Ordinal);

        // 6. Explicit seoTitle and seoDescription are preserved verbatim.
        const string explicitTitle = "Tiêu đề SEO tùy chỉnh riêng biệt";
        const string explicitDesc = "Mô tả SEO tùy chỉnh riêng biệt cho trang chủ đề ấm chu nê.";
        await Send<AdminLandingPage>(app, HttpMethod.Patch, $"/landing-pages/{created.LandingPage.Id}",
            new { longPatched.LandingPage.RowVersion, seoTitle = explicitTitle, seoDescription = explicitDesc });
        var explicitStore = await app.Client.GetFromJsonAsync<StoreLandingPage>(Store + "/landing-pages/am-chu-ne-seo");
        Assert.Equal(explicitTitle, explicitStore!.Seo.Title);
        Assert.Equal(explicitDesc, explicitStore.Seo.Description);
    }

    [Fact]
    public async Task AuthorPatchWithoutStaffManagePreservesExistingAndOrphanedStaffId()
    {
        await using var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions(
            MediaOptions: new MediaStorageOptions { PublicBaseUrl = Media }));
        await app.LoginAsync();
        await app.ExecuteAsync(CatalogInventoryFixture.Seed);

        Guid ownerStaffId;
        await using (var db = app.OwnerContext())
            ownerStaffId = await db.Users.Select(u => u.Id).FirstAsync();

        var authorLinked = await Send<AdminAuthor>(app, HttpMethod.Post, "/authors",
            new AuthorRequest("Tác giả có staff", "tac-gia-co-staff", StaffId: ownerStaffId), HttpStatusCode.Created);
        var authorOrphan = await Send<AdminAuthor>(app, HttpMethod.Post, "/authors",
            new AuthorRequest("Tác giả staff mồ côi", "tac-gia-staff-mo-coi"), HttpStatusCode.Created);

        // Set an orphaned staff_id directly in DB (not present in iam.staff_users) to prove zero probe on PATCH without staffId.
        var orphanStaffId = Guid.NewGuid();
        await app.ExecuteAsync($"UPDATE content.authors SET staff_id = '{orphanStaffId}' WHERE id = '{authorOrphan.Id}'");
        var refreshedOrphan = await app.Client.GetFromJsonAsync<AdminAuthor>(Admin + $"/authors/{authorOrphan.Id}");
        Assert.Equal(orphanStaffId, refreshedOrphan!.StaffId);

        // Revoke staff.manage and re-authenticate.
        await app.ExecuteAsync("DELETE FROM iam.role_claims WHERE claim_value = 'staff.manage'");
        await app.LoginAsync();

        // PATCH without staffId on linked author succeeds, hides staffId in JSON, preserves staff_id in DB.
        var patchedLinked = await Send<AdminAuthor>(app, HttpMethod.Patch, $"/authors/{authorLinked.Id}",
            new { authorLinked.RowVersion, name = "Tác giả có staff sửa", jobTitle = "Biên tập viên" });
        Assert.Equal("Tác giả có staff sửa", patchedLinked.Name);
        Assert.Null(patchedLinked.StaffId);

        // PATCH without staffId on orphaned-staff author succeeds without probing iam.staff_users, hides staffId, preserves DB value.
        var patchedOrphan = await Send<AdminAuthor>(app, HttpMethod.Patch, $"/authors/{authorOrphan.Id}",
            new { refreshedOrphan.RowVersion, name = "Tác giả mồ côi sửa" });
        Assert.Equal("Tác giả mồ côi sửa", patchedOrphan.Name);
        Assert.Null(patchedOrphan.StaffId);

        // Sending staffId (even null or valid Guid) is still rejected 403.
        await Bad(app, HttpMethod.Patch, $"/authors/{authorLinked.Id}",
            new { patchedLinked.RowVersion, staffId = (Guid?)null }, HttpStatusCode.Forbidden);
        await Bad(app, HttpMethod.Patch, $"/authors/{authorLinked.Id}",
            new { patchedLinked.RowVersion, staffId = ownerStaffId }, HttpStatusCode.Forbidden);

        await using (var db = app.OwnerContext())
        {
            var linkedDbStaff = await db.Set<ContentAuthor>().AsNoTracking().Where(x => x.Id == authorLinked.Id).Select(x => x.StaffId).SingleAsync();
            var orphanDbStaff = await db.Set<ContentAuthor>().AsNoTracking().Where(x => x.Id == authorOrphan.Id).Select(x => x.StaffId).SingleAsync();
            Assert.Equal(ownerStaffId, linkedDbStaff);
            Assert.Equal(orphanStaffId, orphanDbStaff);
        }
    }

    [Fact]
    public async Task LandingArchiveRespectsHiddenCategoryAncestorsAndRedirectValidation()
    {
        await using var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions(
            ConfigOverrides: new Dictionary<string, string?> { ["SITE_INDEXABLE"] = "true" },
            MediaOptions: new MediaStorageOptions { PublicBaseUrl = Media }));
        await app.LoginAsync();
        await SeedCatalogForLandingAsync(app, productCount: 3);

        var hiddenParentId = Guid.Parse("00000000-0000-0000-0000-000000000601");
        var childUnderHiddenId = Guid.Parse("00000000-0000-0000-0000-000000000602");
        var hiddenGrandparentId = Guid.Parse("00000000-0000-0000-0000-000000000603");
        var visibleMidParentId = Guid.Parse("00000000-0000-0000-0000-000000000604");
        var grandchildUnderHiddenGpId = Guid.Parse("00000000-0000-0000-0000-000000000605");
        await app.ExecuteAsync($"""
INSERT INTO catalog.categories(id,parent_id,slug,name,status) VALUES
 ('{hiddenParentId}',NULL,'cha-an','Cha ẩn','hidden'),
 ('{childUnderHiddenId}','{hiddenParentId}','con-duoi-cha-an','Con dưới cha ẩn','visible'),
 ('{hiddenGrandparentId}',NULL,'ong-an','Ông ẩn','hidden'),
 ('{visibleMidParentId}','{hiddenGrandparentId}','cha-duoi-ong-an','Cha dưới ông ẩn','visible'),
 ('{grandchildUnderHiddenGpId}','{visibleMidParentId}','chau-duoi-ong-an','Cháu dưới ông ẩn','visible');
""");

        // (c1) Visible child under hidden parent + single published material -> explicit redirectTo rejected 400, default archive falls back to /chat-lieu/chu-ne.
        var l1 = await Send<AdminLandingPage>(app, HttpMethod.Post, "/landing-pages",
            new LandingPageRequest("lp-con-an", "Landing con ẩn", "Landing con ẩn", Doc(150),
                new LandingPageFilter(CategoryIds: [childUnderHiddenId], MaterialIds: [MaterialId])), HttpStatusCode.Created);
        l1 = await Send<AdminLandingPage>(app, HttpMethod.Post, $"/landing-pages/{l1.LandingPage.Id}/publish", new { l1.LandingPage.RowVersion });
        await Bad(app, HttpMethod.Post, $"/landing-pages/{l1.LandingPage.Id}/archive",
            new { l1.LandingPage.RowVersion, redirectTo = "/danh-muc/con-duoi-cha-an" }, HttpStatusCode.BadRequest, "redirectTo");
        await Send<AdminLandingPage>(app, HttpMethod.Post, $"/landing-pages/{l1.LandingPage.Id}/archive",
            new { l1.LandingPage.RowVersion });
        var r1 = await app.Client.GetFromJsonAsync<RedirectLocation>(Store + "/redirects?path=%2Fchu-de%2Flp-con-an");
        Assert.Equal("/chat-lieu/chu-ne", r1!.TargetPath);

        // (c2) Visible grandchild under hidden grandparent (no material) -> explicit redirectTo rejected 400, default archive falls back to "/".
        var l2 = await Send<AdminLandingPage>(app, HttpMethod.Post, "/landing-pages",
            new LandingPageRequest("lp-chau-an", "Landing cháu ẩn", "Landing cháu ẩn", Doc(150),
                new LandingPageFilter(CategoryIds: [grandchildUnderHiddenGpId])), HttpStatusCode.Created);
        l2 = await Send<AdminLandingPage>(app, HttpMethod.Post, $"/landing-pages/{l2.LandingPage.Id}/publish", new { l2.LandingPage.RowVersion });
        await Bad(app, HttpMethod.Post, $"/landing-pages/{l2.LandingPage.Id}/archive",
            new { l2.LandingPage.RowVersion, redirectTo = "/danh-muc/chau-duoi-ong-an" }, HttpStatusCode.BadRequest, "redirectTo");
        await Send<AdminLandingPage>(app, HttpMethod.Post, $"/landing-pages/{l2.LandingPage.Id}/archive",
            new { l2.LandingPage.RowVersion });
        var r2 = await app.Client.GetFromJsonAsync<RedirectLocation>(Store + "/redirects?path=%2Fchu-de%2Flp-chau-an");
        Assert.Equal("/", r2!.TargetPath);

        // (g1 & g2) Archive with invalid/non-live/self-targeting redirectTo -> 400; valid live redirectTo -> 200 with exact 301.
        var l3 = await Send<AdminLandingPage>(app, HttpMethod.Post, "/landing-pages",
            new LandingPageRequest("lp-explicit-redir", "Landing redirect", "Landing redirect", Doc(150),
                new LandingPageFilter(CategoryIds: [CategoryId])), HttpStatusCode.Created);
        l3 = await Send<AdminLandingPage>(app, HttpMethod.Post, $"/landing-pages/{l3.LandingPage.Id}/publish", new { l3.LandingPage.RowVersion });
        await Bad(app, HttpMethod.Post, $"/landing-pages/{l3.LandingPage.Id}/archive",
            new { l3.LandingPage.RowVersion, redirectTo = "/danh-muc/khong-ton-tai" }, HttpStatusCode.BadRequest, "redirectTo");
        await Bad(app, HttpMethod.Post, $"/landing-pages/{l3.LandingPage.Id}/archive",
            new { l3.LandingPage.RowVersion, redirectTo = "/admin/landing-pages" }, HttpStatusCode.BadRequest, "redirectTo");
        await Bad(app, HttpMethod.Post, $"/landing-pages/{l3.LandingPage.Id}/archive",
            new { l3.LandingPage.RowVersion, redirectTo = "/chu-de/lp-explicit-redir" }, HttpStatusCode.BadRequest, "redirectTo");
        await Send<AdminLandingPage>(app, HttpMethod.Post, $"/landing-pages/{l3.LandingPage.Id}/archive",
            new { l3.LandingPage.RowVersion, redirectTo = "/danh-muc/chen-tra" });
        var r3 = await app.Client.GetFromJsonAsync<RedirectLocation>(Store + "/redirects?path=%2Fchu-de%2Flp-explicit-redir");
        Assert.Equal("/danh-muc/chen-tra", r3!.TargetPath);

        // (g3) Multiple categories & no single material -> fallback "/".
        var l4 = await Send<AdminLandingPage>(app, HttpMethod.Post, "/landing-pages",
            new LandingPageRequest("lp-multi-cat", "Landing nhiều danh mục", "Landing nhiều danh mục", Doc(150),
                new LandingPageFilter(CategoryIds: [CategoryId, Category2Id])), HttpStatusCode.Created);
        l4 = await Send<AdminLandingPage>(app, HttpMethod.Post, $"/landing-pages/{l4.LandingPage.Id}/publish", new { l4.LandingPage.RowVersion });
        await Send<AdminLandingPage>(app, HttpMethod.Post, $"/landing-pages/{l4.LandingPage.Id}/archive",
            new { l4.LandingPage.RowVersion });
        var r4 = await app.Client.GetFromJsonAsync<RedirectLocation>(Store + "/redirects?path=%2Fchu-de%2Flp-multi-cat");
        Assert.Equal("/", r4!.TargetPath);

        // (g4) No category and no material (only priceMin) -> fallback "/".
        var l5 = await Send<AdminLandingPage>(app, HttpMethod.Post, "/landing-pages",
            new LandingPageRequest("lp-price-only", "Landing theo giá", "Landing theo giá", Doc(150),
                new LandingPageFilter(PriceMin: 500_000)), HttpStatusCode.Created);
        l5 = await Send<AdminLandingPage>(app, HttpMethod.Post, $"/landing-pages/{l5.LandingPage.Id}/publish", new { l5.LandingPage.RowVersion });
        await Send<AdminLandingPage>(app, HttpMethod.Post, $"/landing-pages/{l5.LandingPage.Id}/archive",
            new { l5.LandingPage.RowVersion });
        var r5 = await app.Client.GetFromJsonAsync<RedirectLocation>(Store + "/redirects?path=%2Fchu-de%2Flp-price-only");
        Assert.Equal("/", r5!.TargetPath);
    }

    [Fact]
    public async Task LandingAndAuthorPublishRequiresContentPublishPermissionAndNonEmptyFilter()
    {
        await using var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions(
            ConfigOverrides: new Dictionary<string, string?> { ["SITE_INDEXABLE"] = "true" },
            MediaOptions: new MediaStorageOptions { PublicBaseUrl = Media }));
        await app.LoginAsync();
        await SeedCatalogForLandingAsync(app, productCount: 3);

        // (f) Draft landing with empty filter {} saves OK, but publish fails 422 publish_requirements_not_met with errors.filter.
        var emptyFilterDraft = await Send<AdminLandingPage>(app, HttpMethod.Post, "/landing-pages",
            new LandingPageRequest("lp-empty-filter", "Nháp bộ lọc rỗng", "Nháp bộ lọc rỗng", Doc(150), new LandingPageFilter()),
            HttpStatusCode.Created);
        Assert.Equal("draft", emptyFilterDraft.LandingPage.Status);
        using (var publishEmpty = await app.MutateAsync(HttpMethod.Post, Admin + $"/landing-pages/{emptyFilterDraft.LandingPage.Id}/publish",
            new { emptyFilterDraft.LandingPage.RowVersion }))
        {
            Assert.Equal(HttpStatusCode.UnprocessableEntity, publishEmpty.StatusCode);
            var problem = await publishEmpty.Content.ReadFromJsonAsync<JsonElement>();
            Assert.Equal("publish_requirements_not_met", problem.GetProperty("code").GetString());
            Assert.True(problem.GetProperty("errors").TryGetProperty("filter", out _));
        }

        // Seed published + draft landing and published + draft author before revoking content.publish.
        var validFilter = new LandingPageFilter(CategoryIds: [CategoryId]);
        var pubLanding = await Send<AdminLandingPage>(app, HttpMethod.Post, "/landing-pages",
            new LandingPageRequest("lp-perm-pub", "Landing đã xuất bản", "Landing đã xuất bản", Doc(150), validFilter),
            HttpStatusCode.Created);
        pubLanding = await Send<AdminLandingPage>(app, HttpMethod.Post, $"/landing-pages/{pubLanding.LandingPage.Id}/publish",
            new { pubLanding.LandingPage.RowVersion });
        var draftLanding = await Send<AdminLandingPage>(app, HttpMethod.Post, "/landing-pages",
            new LandingPageRequest("lp-perm-draft", "Landing nháp", "Landing nháp", Doc(150), validFilter),
            HttpStatusCode.Created);

        var pubAuthor = await Send<AdminAuthor>(app, HttpMethod.Post, "/authors",
            new AuthorRequest("Tác giả đã xuất bản", "tac-gia-perm-pub"), HttpStatusCode.Created);
        pubAuthor = await Send<AdminAuthor>(app, HttpMethod.Post, $"/authors/{pubAuthor.Id}/publish", new { pubAuthor.RowVersion });
        var draftAuthor = await Send<AdminAuthor>(app, HttpMethod.Post, "/authors",
            new AuthorRequest("Tác giả nháp", "tac-gia-perm-draft"), HttpStatusCode.Created);

        // (d) Revoke content.publish while keeping content.write.
        await app.ExecuteAsync("DELETE FROM iam.role_claims WHERE claim_value = 'content.publish'");
        await app.LoginAsync();

        // Draft edits still succeed with content.write.
        var editedDraftLanding = await Send<AdminLandingPage>(app, HttpMethod.Patch, $"/landing-pages/{draftLanding.LandingPage.Id}",
            new { draftLanding.LandingPage.RowVersion, title = "Landing nháp cập nhật" });
        Assert.Equal("Landing nháp cập nhật", editedDraftLanding.LandingPage.Title);
        var editedDraftAuthor = await Send<AdminAuthor>(app, HttpMethod.Patch, $"/authors/{draftAuthor.Id}",
            new { draftAuthor.RowVersion, name = "Tác giả nháp cập nhật" });
        Assert.Equal("Tác giả nháp cập nhật", editedDraftAuthor.Name);

        // Editing published landing/author or calling publish/archive MUST return 403 Forbidden.
        await Bad(app, HttpMethod.Patch, $"/landing-pages/{pubLanding.LandingPage.Id}",
            new { pubLanding.LandingPage.RowVersion, title = "Bị chặn" }, HttpStatusCode.Forbidden);
        await Bad(app, HttpMethod.Patch, $"/authors/{pubAuthor.Id}",
            new { pubAuthor.RowVersion, name = "Bị chặn" }, HttpStatusCode.Forbidden);
        await Bad(app, HttpMethod.Post, $"/landing-pages/{editedDraftLanding.LandingPage.Id}/publish",
            new { editedDraftLanding.LandingPage.RowVersion }, HttpStatusCode.Forbidden);
        await Bad(app, HttpMethod.Post, $"/landing-pages/{pubLanding.LandingPage.Id}/archive",
            new { pubLanding.LandingPage.RowVersion }, HttpStatusCode.Forbidden);
        await Bad(app, HttpMethod.Post, $"/authors/{editedDraftAuthor.Id}/publish",
            new { editedDraftAuthor.RowVersion }, HttpStatusCode.Forbidden);
    }

    [Fact]
    public async Task SiteIndexableFalseForcesNoindexEvenWithFourMatchingProducts()
    {
        await using var app = await P009Harness.CreateAsync(fixture, new TestAppScopeOptions(
            ConfigOverrides: new Dictionary<string, string?> { ["SITE_INDEXABLE"] = "false" },
            MediaOptions: new MediaStorageOptions { PublicBaseUrl = Media }));
        await app.LoginAsync();
        await SeedCatalogForLandingAsync(app, productCount: 3);
        await AddProductAsync(app, 4, priceVnd: 1_500_000, capacityMl: 230m, stock: 2);

        var filter = new LandingPageFilter(CategoryIds: [CategoryId], MaterialIds: [MaterialId]);
        var draft = await Send<AdminLandingPage>(app, HttpMethod.Post, "/landing-pages",
            new LandingPageRequest("lp-site-noindex", "Ấm chu nê staging", "Ấm chu nê staging", Doc(150), filter, RobotsNoindex: false),
            HttpStatusCode.Created);
        var published = await Send<AdminLandingPage>(app, HttpMethod.Post, $"/landing-pages/{draft.LandingPage.Id}/publish",
            new { draft.LandingPage.RowVersion });

        Assert.Equal(4, published.MatchingProductCount);
        Assert.False(published.BelowMinimumProducts);
        Assert.False(published.LandingPage.RobotsNoindex);
        Assert.False(published.Indexable);

        var adminDetail = await app.Client.GetFromJsonAsync<AdminLandingPage>(Admin + $"/landing-pages/{draft.LandingPage.Id}");
        Assert.Equal(4, adminDetail!.MatchingProductCount);
        Assert.False(adminDetail.Indexable);

        var storeDetail = await app.Client.GetFromJsonAsync<StoreLandingPage>(Store + "/landing-pages/lp-site-noindex");
        Assert.Equal(4, storeDetail!.MatchingProductCount);
        Assert.False(storeDetail.BelowMinimumProducts);
        Assert.False(storeDetail.RobotsNoindex);
        Assert.False(storeDetail.Indexable);
        Assert.False(storeDetail.Seo.Indexable);

        var storeList = await app.Client.GetFromJsonAsync<ContentList<StoreLandingPageSummary>>(Store + "/landing-pages");
        var listItem = Assert.Single(storeList!.Items);
        Assert.Equal(4, listItem.MatchingProductCount);
        Assert.False(listItem.BelowMinimumProducts);
        Assert.False(listItem.Indexable);
    }

    private static async Task SeedCatalogForLandingAsync(P009Harness app, int productCount)
    {
        await app.ExecuteAsync(CatalogInventoryFixture.Seed);
        await app.ExecuteAsync("""
INSERT INTO catalog.categories(id,slug,name,status) VALUES
 ('00000000-0000-0000-0000-000000000002','am-tra','Ấm trà','visible'),
 ('00000000-0000-0000-0000-000000000311','chen-tra','Chén trà','visible');
INSERT INTO catalog.materials(id,slug,name,kind,status) VALUES
 ('00000000-0000-0000-0000-000000000003','chu-ne','Chu nê','clay','published'),
 ('00000000-0000-0000-0000-000000000310','tu-ne-2','Tử nê 2','clay','published');
INSERT INTO catalog.artisans(id,slug,name,status) VALUES
 ('00000000-0000-0000-0000-000000000004','nghe-nhan-1','Nghệ nhân 1','published');
INSERT INTO catalog.attribute_definitions(id,product_type_id,code,name,scope,data_type,unit,is_filterable,is_visible,is_active)
VALUES ('00000000-0000-0000-0000-000000000313','00000000-0000-0000-0000-000000000001','volume_ml','Dung tích','variant','number','ml',true,true,true);
DELETE FROM catalog.product_categories;
DELETE FROM catalog.variants;
DELETE FROM catalog.products;
""");
        var specs = new (long Price, decimal Capacity)[]
        {
            (1_000_000, 180m),
            (1_200_000, 220m),
            (1_800_000, 240m)
        };
        for (var i = 0; i < productCount; i++)
            await AddProductAsync(app, i + 1, specs[i].Price, specs[i].Capacity, stock: 5);
    }

    private static Task AddProductAsync(P009Harness app, int index, long priceVnd, decimal capacityMl, int stock)
    {
        var pid = $"00000000-0000-0000-0000-00000000040{index}";
        var vid = $"00000000-0000-0000-0000-00000000050{index}";
        return app.ExecuteAsync($"""
INSERT INTO catalog.products(id,product_type_id,sku_base,slug,name,material_id,artisan_id,status,published_at,description_word_count)
VALUES ('{pid}','{TypeId}','LP-CN-000{index}','sp-landing-{index}','Sản phẩm {index}','{MaterialId}','{ArtisanId}','active',now(),200);
INSERT INTO catalog.product_categories(product_id,category_id) VALUES ('{pid}','{CategoryId}');
INSERT INTO catalog.variants(id,product_id,sku,price_vnd,status) VALUES ('{vid}','{pid}','LP-CN-000{index}',{priceVnd},'active');
INSERT INTO inventory.stock_levels(variant_id,on_hand,reserved,avg_cost_vnd) VALUES ('{vid}',{stock},0,500000);
INSERT INTO catalog.variant_attribute_values(variant_id,attribute_id,value_number)
VALUES ('{vid}','{CapacityAttrId}',{capacityMl.ToString(System.Globalization.CultureInfo.InvariantCulture)});
""");
    }

    private static JsonElement Doc(int words) => DocText(string.Join(' ', Enumerable.Repeat("trà", words)));

    private static JsonElement DocText(string text) => JsonSerializer.SerializeToElement(new
    {
        type = "doc",
        content = new[]
        {
            new
            {
                type = "paragraph",
                content = new[] { new { type = "text", text } }
            }
        }
    });

    private static async Task<T> Send<T>(P009Harness app, HttpMethod method, string path, object body, HttpStatusCode status = HttpStatusCode.OK)
    {
        using var result = await app.MutateAsync(method, Admin + path, body);
        Assert.True(result.StatusCode == status, $"{path} {(int)result.StatusCode}: {await result.Content.ReadAsStringAsync()}");
        return (await result.Content.ReadFromJsonAsync<T>())!;
    }

    private static async Task Bad(P009Harness app, HttpMethod method, string path, object body, HttpStatusCode status, string? field = null)
    {
        using var result = await app.MutateAsync(method, Admin + path, body);
        Assert.True(result.StatusCode == status, $"{path} expected {(int)status}, got {(int)result.StatusCode}: {await result.Content.ReadAsStringAsync()}");
        if (field is not null)
        {
            var problem = await result.Content.ReadFromJsonAsync<JsonElement>();
            Assert.True(problem.GetProperty("errors").TryGetProperty(field, out _), $"Missing field '{field}' in {problem}");
        }
    }
}
