#pragma warning disable CA1707 // Spec identifiers in test names (BR-CAT-*, BR-PRC-*).
using System.Data.Common;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using TeaPremium.Application.Catalog;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.IntegrationTests;

/// <summary>Recomputes store product lists in C# from the stored rows and compares every page, price, count and facet.</summary>
public sealed class StoreCatalogListParityTests(PlatformDatabaseFixture fixture) : IClassFixture<PlatformDatabaseFixture>
{
    private const int PageSize = 7;

    private sealed record Row(Product Product, Variant Variant, long EffectivePrice, int Stock);

    [Fact]
    public async Task BR_CAT_10_11_15_ProductListMatchesTheStoredRowsForEverySortFilterAndPage()
    {
        await using var app = await P009Harness.CreateAsync(fixture);
        await SeedAsync(app);
        await using var db = app.OwnerContext();
        var products = await db.Set<Product>().AsNoTracking().Where(p => p.Status == "active").ToArrayAsync();
        var variants = (await db.Set<Variant>().AsNoTracking()
            .Where(v => v.Status == "active" && v.PriceVnd >= 1).ToArrayAsync()).ToLookup(v => v.ProductId);
        var now = DateTime.UtcNow;
        var sales = await db.Set<SalePrice>().AsNoTracking().Where(s => s.StartsAt <= now && now < s.EndsAt)
            .ToDictionaryAsync(s => s.VariantId, s => s.SalePriceVnd);
        var stock = await db.Set<StockLevel>().AsNoTracking().ToDictionaryAsync(s => s.VariantId, s => s.OnHand - s.Reserved);
        var materials = await db.Set<Material>().AsNoTracking().Where(m => m.Status == "published").ToDictionaryAsync(m => m.Id, m => m.Slug);
        var artisans = await db.Set<Artisan>().AsNoTracking().Where(a => a.Status == "published").ToDictionaryAsync(a => a.Id, a => a.Slug);
        // "goc" is the visible parent of "la"; "an" is hidden.
        var links = await (from pc in db.Set<ProductCategory>()
                           join c in db.Set<Category>() on pc.CategoryId equals c.Id
                           where c.Status == "visible"
                           select new { pc.ProductId, c.Slug }).ToArrayAsync();
        var categories = links.SelectMany(x => x.Slug == "la" ? new[] { (x.ProductId, Slug: "la"), (x.ProductId, Slug: "goc") } : [(x.ProductId, x.Slug)])
            .Distinct().ToLookup(x => x.ProductId, x => x.Slug);
        var rows = products.SelectMany(p => variants[p.Id].Select(v => new Row(p, v,
            sales.TryGetValue(v.Id, out var sale) ? Math.Min(sale, v.PriceVnd!.Value) : v.PriceVnd!.Value,
            stock.GetValueOrDefault(v.Id)))).ToArray();
        Assert.Contains(products, p => variants[p.Id].Count() > 2);

        string? MaterialOf(Product p) => p.MaterialId is { } id ? materials.GetValueOrDefault(id) : null;
        string? ArtisanOf(Product p) => p.ArtisanId is { } id ? artisans.GetValueOrDefault(id) : null;
        var filters = new (string Query, Func<Row, bool> Match)[]
        {
            ("", _ => true),
            ("category=goc", r => categories[r.Product.Id].Contains("goc")),
            ("category=la", r => categories[r.Product.Id].Contains("la")),
            ("category=an", _ => false),
            ("material=dat-0", r => MaterialOf(r.Product) == "dat-0"),
            ("material=dat-nhap", _ => false),
            ("artisan=nghe-nhan-1", r => ArtisanOf(r.Product) == "nghe-nhan-1"),
            ("priceMin=300000", r => r.EffectivePrice >= 300_000),
            ("priceMax=250000", r => r.EffectivePrice <= 250_000),
            ("priceMin=200000&priceMax=400000", r => r.EffectivePrice is >= 200_000 and <= 400_000),
            ("inStock=true", r => r.Stock > 0),
            ("q=am%20tu%20sa", r => r.Product.SearchText.Contains("am", StringComparison.Ordinal)
                && r.Product.SearchText.Contains("tu", StringComparison.Ordinal) && r.Product.SearchText.Contains("sa", StringComparison.Ordinal)),
            ("q=khong-co-gi", _ => false),
            ("category=goc&material=dat-1&artisan=nghe-nhan-0&priceMin=150000&inStock=true&q=am",
                r => categories[r.Product.Id].Contains("goc") && MaterialOf(r.Product) == "dat-1" && ArtisanOf(r.Product) == "nghe-nhan-0"
                    && r.EffectivePrice >= 150_000 && r.Stock > 0 && r.Product.SearchText.Contains("am", StringComparison.Ordinal)),
        };

        var nonEmpty = 0;
        foreach (var (query, match) in filters)
        {
            var chosen = rows.Where(match).GroupBy(r => r.Product.Id)
                .Select(g => g.OrderByDescending(r => r.Stock > 0).ThenBy(r => r.EffectivePrice).ThenBy(r => r.Variant.Position)
                    .ThenBy(r => r.Variant.Id.ToString(), StringComparer.Ordinal).First())
                .OrderByDescending(r => r.Product.PublishedAt)
                .ThenBy(r => r.Product.Id.ToString(), StringComparer.Ordinal).ToArray();
            if (chosen.Length > PageSize) nonEmpty++;
            // OrderBy is stable, so equal prices keep the newest order.
            var orders = new (string Sort, Row[] Rows)[]
            {
                ("newest", chosen),
                ("price_asc", chosen.OrderBy(r => r.EffectivePrice).ToArray()),
                ("price_desc", chosen.OrderByDescending(r => r.EffectivePrice).ToArray()),
            };
            var expectedFacets = chosen.SelectMany(r => new[] { ("type", (string?)"tra_cu"), ("material", MaterialOf(r.Product)), ("artisan", ArtisanOf(r.Product)) }
                    .Concat(categories[r.Product.Id].Select(slug => ("category", (string?)slug))))
                .Where(x => x.Item2 is not null).GroupBy(x => x)
                .Select(g => $"{g.Key.Item1}={g.Key.Item2}:{g.Count()}").Order(StringComparer.Ordinal).ToArray();

            foreach (var (sort, expected) in orders)
            {
                for (var page = 1; page <= (expected.Length / PageSize) + 2; page++)
                {
                    var url = $"/api/v1/store/products?sort={sort}&pageSize={PageSize}&page={page}&{query}";
                    var actual = (await app.Client.GetFromJsonAsync<StoreProductPage>(url))!;
                    Assert.Equal(expected.Length, actual.TotalItems);
                    Assert.Equal(
                        expected.Skip((page - 1) * PageSize).Take(PageSize).Select(r => (r.Product.Slug, r.Variant.Id, r.EffectivePrice,
                            r.EffectivePrice < r.Variant.PriceVnd ? r.Variant.PriceVnd : null, r.Stock > 0 ? "in_stock" : "out_of_stock")),
                        actual.Items.Select(i => (i.Slug, i.RepresentativeVariantId, i.Price.EffectivePriceVnd, i.Price.OriginalPriceVnd, i.Availability)));
                    Assert.Equal(expectedFacets, actual.Facets.Select(f => $"{f.Key}={f.Value}:{f.ProductCount}").Order(StringComparer.Ordinal));
                }
            }
        }

        Assert.True(nonEmpty >= 8, "The seed must give most filters more than one page.");
    }

    [Fact]
    public async Task ProductListDoesNotCompareEveryProductWithEveryOther()
    {
        const int Products = 600;
        var probe = new ListProbe();
        await using var app = await P009Harness.CreateAsync(fixture,
            services => services.AddDbContext<AppDbContext>(options => options.AddInterceptors(probe)));
        await app.ExecuteAsync($"""
            INSERT INTO catalog.product_types(id,code,name) VALUES (md5('type')::uuid,'tra_cu','Trà cụ');
            INSERT INTO catalog.products(id,product_type_id,sku_base,slug,name,status,published_at,search_text)
            SELECT md5('p'||i)::uuid,md5('type')::uuid,'AM-XX-'||lpad(i::text,4,'0'),'san-pham-'||i,'Sản phẩm '||i,'active',now(),'am '||i
            FROM generate_series(1,{Products}) i;
            INSERT INTO catalog.variants(id,product_id,sku,status,price_vnd,position)
            SELECT gen_random_uuid(),id,sku_base,'active',100000,0 FROM catalog.products;
            ANALYZE;
            """);
        Assert.Equal(Products, (await app.Client.GetFromJsonAsync<StoreProductPage>("/api/v1/store/products"))!.TotalItems);

        var (sql, parameters) = Assert.IsType<(string, NpgsqlParameter[])>(probe.List);
        await using var connection = new NpgsqlConnection(app.RuntimeConnection);
        await connection.OpenAsync();
        await using var explain = new NpgsqlCommand("EXPLAIN (ANALYZE, FORMAT JSON) " + sql, connection);
        explain.Parameters.AddRange(parameters);
        using var plan = JsonDocument.Parse((string)(await explain.ExecuteScalarAsync())!);
        // Joining the chosen variants back to the candidates threw away 600 x 600 pairs; the rest of the plan is linear.
        Assert.InRange(DiscardedPairs(plan.RootElement[0].GetProperty("Plan")), 0, Products * Products / 4);
    }

    private static double DiscardedPairs(JsonElement node)
    {
        var own = node.TryGetProperty("Rows Removed by Join Filter", out var removed)
            ? removed.GetDouble() * node.GetProperty("Actual Loops").GetDouble()
            : 0;
        return own + (node.TryGetProperty("Plans", out var children) ? children.EnumerateArray().Sum(DiscardedPairs) : 0);
    }

    private sealed class ListProbe : DbCommandInterceptor
    {
        public (string Sql, NpgsqlParameter[] Parameters)? List { get; private set; }

        public override ValueTask<InterceptionResult<DbDataReader>> ReaderExecutingAsync(DbCommand command,
            CommandEventData eventData, InterceptionResult<DbDataReader> result, CancellationToken cancellationToken = default)
        {
            if (command.CommandText.Contains("facet_rows", StringComparison.Ordinal))
                List = (command.CommandText, command.Parameters.Cast<NpgsqlParameter>().Select(p => p.Clone()).ToArray());
            return ValueTask.FromResult(result);
        }
    }

    private static async Task SeedAsync(P009Harness app)
    {
        // 90 products with 1 to 4 variants, repeated prices and dates, inactive variants and unpriced ones.
        await app.ExecuteAsync("""
            INSERT INTO catalog.product_types(id,code,name) VALUES (md5('type')::uuid,'tra_cu','Trà cụ');
            INSERT INTO catalog.categories(id,parent_id,slug,name,status) VALUES
              (md5('goc')::uuid,NULL,'goc','Gốc','visible'),(md5('la')::uuid,md5('goc')::uuid,'la','Lá','visible'),
              (md5('an')::uuid,NULL,'an','Ẩn','hidden');
            INSERT INTO catalog.materials(id,slug,name,kind,status) VALUES
              (md5('dat0')::uuid,'dat-0','Đất 0','clay','published'),(md5('dat1')::uuid,'dat-1','Đất 1','clay','published'),
              (md5('dat2')::uuid,'dat-nhap','Đất nháp','clay','draft');
            INSERT INTO catalog.artisans(id,slug,name,status) VALUES
              (md5('nn0')::uuid,'nghe-nhan-0','Nghệ nhân 0','published'),(md5('nn1')::uuid,'nghe-nhan-1','Nghệ nhân 1','published');
            INSERT INTO catalog.products(id,product_type_id,sku_base,slug,name,status,published_at,description_word_count,search_text,material_id,artisan_id)
            SELECT md5('p'||i)::uuid,md5('type')::uuid,'AM-XX-'||lpad(i::text,4,'0'),'san-pham-'||i,'Sản phẩm '||i,
              CASE WHEN i%17=0 THEN 'draft' ELSE 'active' END,
              timestamptz '2026-01-01' + (i%9)*interval '1 day',150,
              CASE WHEN i%2=0 THEN 'am tu sa '||i ELSE 'chen tra '||i END,
              CASE WHEN i%5=4 THEN NULL ELSE md5('dat'||i%3)::uuid END, CASE WHEN i%4=3 THEN NULL ELSE md5('nn'||i%2)::uuid END
            FROM generate_series(1,90) i;
            INSERT INTO catalog.variants(id,product_id,sku,status,price_vnd,position)
            SELECT md5('v'||i||'-'||j)::uuid,md5('p'||i)::uuid,'SP'||i||'-'||j,
              CASE WHEN (i+j)%13=0 THEN 'inactive' ELSE 'active' END,
              CASE WHEN (i*j)%19=7 THEN NULL ELSE 100000+((i*7+j*3)%10)*50000 END,j%2
            FROM generate_series(1,90) i CROSS JOIN LATERAL generate_series(1,1+i%4) j;
            INSERT INTO inventory.stock_levels(variant_id,on_hand,reserved,avg_cost_vnd)
            SELECT id,3,CASE WHEN ('x'||substr(md5(sku),1,2))::bit(8)::int%2=0 THEN 3 ELSE 1 END,1 FROM catalog.variants WHERE position=0 OR price_vnd>200000;
            INSERT INTO catalog.product_categories(product_id,category_id)
            SELECT md5('p'||i)::uuid,md5(CASE i%4 WHEN 0 THEN 'goc' WHEN 1 THEN 'la' ELSE 'an' END)::uuid FROM generate_series(1,90) i;
            INSERT INTO catalog.product_categories(product_id,category_id)
            SELECT md5('p'||i)::uuid,md5('la')::uuid FROM generate_series(4,90,4) i;
            """);
        await app.ExecuteAsync($"""
            INSERT INTO pricing.sale_prices(id,variant_id,sale_price_vnd,starts_at,ends_at,created_by)
            SELECT gen_random_uuid(),id,price_vnd-60000,starts_at,ends_at,'{app.OwnerId}'
            FROM catalog.variants CROSS JOIN (VALUES (timestamptz '2020-01-01',timestamptz '2020-02-01'),
              (timestamptz '2020-03-01',timestamptz '2100-01-01')) window_(starts_at,ends_at)
            WHERE price_vnd>=150000 AND ('x'||substr(md5(sku),3,2))::bit(8)::int%3=0;
            """);
    }
}
