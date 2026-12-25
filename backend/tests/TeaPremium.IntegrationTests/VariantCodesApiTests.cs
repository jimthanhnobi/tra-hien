using System.Data.Common;
using System.Diagnostics;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore.Diagnostics;
using TeaPremium.Application.Catalog;
using Xunit.Abstractions;

namespace TeaPremium.IntegrationTests;

// BR-CAT-16, BR-INV-17
public sealed class VariantCodesApiTests(PlatformDatabaseFixture fixture, ITestOutputHelper output) : IClassFixture<PlatformDatabaseFixture>
{
    private const string Lookup = "/api/v1/admin/inventory/lookup";
    private const string Labels = "/api/v1/admin/products/labels";
    private const string Qr = "/api/v1/store/qr/";

    [Fact]
    public async Task ScannedLabelLeadsToThePageCustomersMaySeeAndHidesDrafts()
    {
        await using var h = await ProductHarness.Create(fixture);
        var pot = await h.Create("Ấm Tây Thi");
        var variant = Assert.Single(pot.Variants);
        var code = ProductQrCode.Encode(variant.Id);

        var unknown = await Missing(ProductQrCode.Encode(Guid.CreateVersion7()));
        Assert.Equal(unknown, await Missing(code));
        Assert.Equal(unknown, await Missing("khong-phai-ma"));
        Assert.Equal(unknown, await Missing(code[..21] + "x"));

        // A draft that was public before is a draft again.
        await h.App.ExecuteAsync($"UPDATE catalog.products SET first_published_at=now() WHERE id='{pot.Id}'");
        Assert.Equal(unknown, await Missing(code));

        await h.App.ExecuteAsync($"UPDATE catalog.variants SET price_vnd=1000000 WHERE id='{variant.Id}'; UPDATE catalog.products SET status='active', published_at=now(), slug='am-moi' WHERE id='{pot.Id}'");
        using (var response = await h.App.Client.GetAsync(Qr + code))
        {
            Assert.True(response.Headers.CacheControl!.NoStore);
            Assert.Equal($$"""{"slug":"am-moi","sku":"{{variant.Sku}}"}""", await response.Content.ReadAsStringAsync());
        }
        await h.App.ExecuteAsync($"UPDATE catalog.variants SET status='inactive' WHERE id='{variant.Id}'");
        Assert.Equal(new StoreQrTarget("am-moi", null), await h.App.Client.GetFromJsonAsync<StoreQrTarget>(Qr + code));

        // Archived: the product page keeps its own rules. Never published: unknown.
        await h.App.ExecuteAsync($"UPDATE catalog.products SET status='archived' WHERE id='{pot.Id}'");
        Assert.Equal(new StoreQrTarget("am-moi", null), await h.App.Client.GetFromJsonAsync<StoreQrTarget>(Qr + code));
        await h.App.ExecuteAsync($"UPDATE catalog.products SET first_published_at=NULL WHERE id='{pot.Id}'");
        Assert.Equal(unknown, await Missing(code));

        async Task<string> Missing(string value)
        {
            using var response = await h.App.Client.GetAsync(Qr + value);
            Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
            var body = JsonSerializer.Deserialize<Dictionary<string, JsonElement>>(await response.Content.ReadAsStringAsync())!;
            return string.Join('|', body.Where(x => x.Key is not ("traceId" or "instance")).Select(x => x.Key + "=" + x.Value));
        }
    }

    [Fact]
    public async Task LookupAnswersEachLineInOrderAndTellsStockOnlyToThoseWhoMaySeeIt()
    {
        await using var h = await ProductHarness.Create(fixture);
        var pot = Assert.Single((await h.Create("Ấm Tây Thi")).Variants);
        var twin = Assert.Single((await h.Create("Ấm Tây Thi")).Variants);
        var cup = await h.Create("Chén Đức Hóa");
        var cupVariant = Assert.Single(cup.Variants);
        await h.App.ExecuteAsync($"INSERT INTO inventory.stock_levels(variant_id,on_hand,reserved,avg_cost_vnd) VALUES ('{cupVariant.Id}',7,2,123456); UPDATE catalog.variants SET is_unique_piece=true WHERE id='{pot.Id}'");

        string[] lines = [pot.Sku.ToLowerInvariant(), "chen duc hoa", "Ấm Tây Thi", "không có món này đâu", "https://shop.test/q/" + ProductQrCode.Encode(cupVariant.Id), ""];
        var (result, json) = await Read(lines);
        Assert.Equal(Enumerable.Range(0, lines.Length), result.Lines.Select(x => x.Index));
        Assert.Equal([("matched", "sku"), ("matched", "name"), ("choose", null), ("not_found", null), ("matched", "qr"), ("not_found", (string?)null)], result.Lines.Select(x => (x.Status, x.MatchedBy)));
        Assert.Equal((pot.Id, true), (result.Lines[0].Match!.VariantId, result.Lines[0].Match!.IsUniquePiece));
        var found = result.Lines[1].Match!;
        Assert.Equal((cup.Id, cupVariant.Id, "Chén Đức Hóa", "draft", "active", "in_stock"), (found.ProductId, found.VariantId, found.ProductName, found.ProductStatus, found.VariantStatus, found.Availability));
        Assert.Equal((7, 2, 5), (found.OnHand, found.Reserved, found.Available));
        Assert.Equal(new[] { pot.Id, twin.Id }.Order(), result.Lines[2].Suggestions.Select(x => x.VariantId).Order());
        Assert.Equal((2, 0), (result.Lines[2].SuggestionTotal, result.Lines[2].Suggestions[0].OnHand));
        Assert.DoesNotContain("cost", json, StringComparison.OrdinalIgnoreCase);
        // One scan reads one row, with the same answer.
        Assert.Equal(found, Assert.Single((await Read([lines[4]])).Result.Lines).Match);

        foreach (var bad in new object[] { new { lines = Array.Empty<string>() }, new { }, new { lines = Enumerable.Repeat("a", 501) }, new { lines = new[] { new string('a', 1001) } }, new { lines = new string?[] { null } } })
        {
            using var refused = await h.App.MutateAsync(HttpMethod.Post, Lookup, bad);
            Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);
        }

        // Content staff: in or out of stock, no numbers.
        await h.App.LoginAsync(await ProductImportTests.CreateStaff(h, "content", true), P009Harness.Password + "-Changed");
        (result, json) = await Read(lines);
        Assert.Equal("in_stock", result.Lines[1].Match!.Availability);
        foreach (var hidden in new[] { "onHand", "reserved", "\"available\"" }) Assert.DoesNotContain(hidden, json, StringComparison.Ordinal);

        await h.App.LoginAsync(await ProductImportTests.CreateStaff(h, "sales", false), P009Harness.Password);
        using (var refused = await h.App.MutateAsync(HttpMethod.Post, Lookup, new { lines })) Assert.Equal(HttpStatusCode.Forbidden, refused.StatusCode);
        using (var refused = await h.App.MutateAsync(HttpMethod.Post, Labels, new { productIds = new[] { cup.Id } })) Assert.Equal(HttpStatusCode.Forbidden, refused.StatusCode);

        async Task<(VariantLookupResult Result, string Json)> Read(string[] text)
        {
            using var response = await h.App.MutateAsync(HttpMethod.Post, Lookup, new { lines = text });
            var body = await response.Content.ReadAsStringAsync();
            Assert.True(response.StatusCode == HttpStatusCode.OK, body);
            Assert.True(response.Headers.CacheControl!.NoStore);
            return (JsonSerializer.Deserialize<VariantLookupResult>(body, JsonSerializerOptions.Web)!, body);
        }
    }

    [Fact]
    public async Task LabelsCarryTheShopAddressForEveryActiveVariantInTheOrderAsked()
    {
        await using var h = await ProductHarness.Create(fixture);
        var pot = await h.Create("Ấm Tây Thi");
        var small = Assert.Single(pot.Variants);
        var cup = await h.Create("Chén Đức Hóa");
        var cupVariant = Assert.Single(cup.Variants);
        var (large, off, nobody) = (Guid.CreateVersion7(), Guid.CreateVersion7(), Guid.CreateVersion7());
        await h.App.ExecuteAsync($"""
INSERT INTO catalog.variants(id,product_id,sku,name,position,price_vnd,status) VALUES ('{large}','{pot.Id}','AM-LON','300ml',1,2500000,'active'),('{off}','{pot.Id}','AM-NGUNG','500ml',2,NULL,'inactive');
INSERT INTO inventory.stock_levels(variant_id,on_hand,reserved) VALUES ('{large}',4,1);
""");

        var sheet = await Read(new { productIds = new[] { cup.Id, pot.Id, nobody } });
        Assert.Equal([cupVariant.Id, small.Id, large], sheet.Labels.Select(x => x.VariantId));
        Assert.Equal([nobody], sheet.MissingIds);
        Assert.True(sheet.TestAddress);
        Assert.All(sheet.Labels, x => Assert.Equal(sheet.StoreBaseUrl + "/q/" + ProductQrCode.Encode(x.VariantId), x.QrUrl));
        Assert.Equal(("AM-LON", "Ấm Tây Thi", "300ml", 2_500_000L, 4, "draft"), (sheet.Labels[2].Sku, sheet.Labels[2].ProductName, sheet.Labels[2].VariantName, sheet.Labels[2].PriceVnd, sheet.Labels[2].OnHand, sheet.Labels[2].ProductStatus));

        // By variant: also one that is no longer sold; nothing twice.
        sheet = await Read(new { productIds = new[] { pot.Id }, variantIds = new[] { off, large } });
        Assert.Equal([small.Id, large, off], sheet.Labels.Select(x => x.VariantId));

        foreach (var bad in new object[] { new { }, new { productIds = Enumerable.Range(0, 501).Select(_ => Guid.CreateVersion7()) } })
        {
            using var refused = await h.App.MutateAsync(HttpMethod.Post, Labels, bad);
            Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);
        }

        await h.App.LoginAsync(await ProductImportTests.CreateStaff(h, "content", true), P009Harness.Password + "-Changed");
        using var restricted = await h.App.MutateAsync(HttpMethod.Post, Labels, new { variantIds = new[] { large } });
        Assert.Equal(HttpStatusCode.OK, restricted.StatusCode);
        Assert.DoesNotContain("onHand", await restricted.Content.ReadAsStringAsync(), StringComparison.Ordinal);

        async Task<ProductLabelSheet> Read(object body)
        {
            using var response = await h.App.MutateAsync(HttpMethod.Post, Labels, body);
            Assert.True(response.StatusCode == HttpStatusCode.OK, await response.Content.ReadAsStringAsync());
            return (await response.Content.ReadFromJsonAsync<ProductLabelSheet>())!;
        }
    }

    [Fact]
    public async Task FiveHundredLinesAgainstThreeThousandProductsAnswerInTwoReads()
    {
        var commands = new CommandCounter();
        await using var h = await ProductHarness.Create(fixture, new TestAppScopeOptions(DbInterceptors: [commands]));
        await h.App.ExecuteAsync($"""
INSERT INTO catalog.products(id,product_type_id,sku_base,slug,name,status)
SELECT gen_random_uuid(),'{h.Type}','ATS-B-'||i,'bulk-'||i,'Ấm tử sa '||(ARRAY['Tây Thi','Thạch Biều','Phúc Vận','Đức Chung','Cung Đăng'])[i%5+1]||' – Lục Nê số '||i,'draft' FROM generate_series(1,3000) i;
INSERT INTO catalog.variants(id,product_id,sku) SELECT gen_random_uuid(),id,sku_base FROM catalog.products WHERE slug LIKE 'bulk-%';
""");
        var lines = Enumerable.Range(1, 500).Select(i => (i % 3) switch { 0 => "ats-b-" + i, 1 => $"am tu sa {(i % 5) switch { 0 => "tay thi", 1 => "thach bieu", 2 => "phuc van", 3 => "duc chung", _ => "cung dang" }} luc ne so {i}", _ => $"ấm lục nê màu {i}" }).ToArray();
        await Send(["ats-b-1"]);
        var one = await Counted(["ats-b-1", "x"]);
        var watch = Stopwatch.StartNew();
        var many = await Counted(lines);
        watch.Stop();
        Assert.Equal((2, 2), (one, many));
        Assert.True(watch.Elapsed < TimeSpan.FromSeconds(5), watch.Elapsed.ToString());
        output.WriteLine($"500 lines: {watch.ElapsedMilliseconds} ms");

        async Task<int> Counted(string[] text) { commands.Reset(); await Send(text); return commands.Count; }
        async Task Send(string[] text)
        {
            using var response = await h.App.MutateAsync(HttpMethod.Post, Lookup, new { lines = text });
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            var result = (await response.Content.ReadFromJsonAsync<VariantLookupResult>())!;
            Assert.Equal(text.Length, result.Lines.Count);
            if (text.Length == 500) Assert.Equal(333, result.Lines.Count(x => x.Status == "matched"));
        }
    }

    private sealed class CommandCounter : DbCommandInterceptor
    {
        public int Count { get; private set; }
        public void Reset() => Count = 0;
        public override ValueTask<DbDataReader> ReaderExecutedAsync(DbCommand command, CommandExecutedEventData eventData, DbDataReader result, CancellationToken cancellationToken = default)
        {
            if (command.CommandText.Contains("catalog.variants", StringComparison.Ordinal)) Count++;
            return new(result);
        }
    }
}
