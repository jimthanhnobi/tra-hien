using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using TeaPremium.Api.Iam;
using TeaPremium.Application.Finance;
using TeaPremium.Application.Inventory;
using TeaPremium.Application.Orders;
using TeaPremium.Application.Time;
using TeaPremium.Domain.Inventory;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.IntegrationTests;

// BR-INV-14: correcting the unit cost of a posted receipt line or opening balance.
public sealed partial class InventoryApiTests
{
    private const string Corrections = Root + "/cost-corrections";
    private const string CorrectionPreview = Corrections + "/preview";
    private const string CorrectionReason = "Entered the wrong unit cost";

    [Fact]
    public async Task CostCorrectionPreviewWritesNothingAndShowsWhatTheCorrectionWillDo()
    {
        await using var h = await ProductHarness.Create(fixture);
        var variant = Assert.Single((await h.Create()).Variants).Id;
        var (_, movement) = await Receive(h, variant, 10, 100_000);
        await Sell(h, variant, 4, Guid.CreateVersion7());
        var before = await CostFingerprint(h);

        using var response = await h.App.MutateAsync(HttpMethod.Post, CorrectionPreview, new { movementId = movement, unitCostVnd = 130_000 });
        var preview = await ReadStockResponse<CostCorrectionPreview>(response, HttpStatusCode.OK);

        Assert.Equal(new(10, 100_000, 130_000, 100_000, 130_000, 6, 120_000), preview);
        Assert.Equal(before, await CostFingerprint(h));
    }

    [Fact]
    public async Task CostCorrectionChangesOnlyTheAverageAndAddsOneLedgerRow()
    {
        await using var h = await ProductHarness.Create(fixture);
        var product = await h.Create();
        var variant = Assert.Single(product.Variants).Id;
        var (receipt, movement) = await Receive(h, variant, 10, 100_000);
        var order = await InsertDeliveredOrder(h, product.Id, variant, "TP2612240001", 4, 100_000, DateTime.UtcNow);
        await Sell(h, variant, 4, order);
        await h.App.ExecuteAsync($"UPDATE inventory.stock_levels SET reserved=2 WHERE variant_id='{variant}'");
        var history = await PostedHistory(h);
        var outbox = await Scalar(h, "SELECT count(*) FROM platform.outbox_messages");

        var corrected = await Correct(h, movement, 100_000, 130_000, "  " + CorrectionReason + " ");

        Assert.Equal((variant, movement), (corrected.VariantId, corrected.MovementId));
        await using var db = h.App.OwnerContext();
        var level = await db.Set<StockLevel>().SingleAsync();
        Assert.Equal((6, 2, 130_000L), (level.OnHand, level.Reserved, level.AvgCostVnd));
        var row = await db.Set<CostCorrection>().SingleAsync();
        Assert.Equal((corrected.Id, variant, movement, 100_000L, 130_000L), (row.Id, row.VariantId, row.MovementId, row.OldUnitCostVnd, row.NewUnitCostVnd));
        Assert.Equal((100_000L, 130_000L, 6, 120_000L), (row.AvgCostBeforeVnd, row.AvgCostAfterVnd, row.OnHand, row.ExpensedVnd));
        Assert.Equal((CorrectionReason, h.App.OwnerId, level.UpdatedAt), (row.Reason, row.ActorId, row.OccurredAt));
        Assert.Equal(history, await PostedHistory(h));
        Assert.Equal(outbox, await Scalar(h, "SELECT count(*) FROM platform.outbox_messages"));

        // The next sale leaves at the corrected average, and the document still shows what was typed in.
        await Sell(h, variant, 1, Guid.CreateVersion7());
        Assert.Equal(130_000L, await Scalar(h, "SELECT unit_cost_vnd FROM inventory.stock_movements WHERE quantity=-1"));
        Assert.Equal(100_000, Assert.Single((await h.App.Client.GetFromJsonAsync<ReceiptView>(Receipts + "/" + receipt))!.Lines).UnitCostVnd);
    }

    [Fact]
    public async Task CostCorrectionLinksReturnedGoodsToTheMovementThatIssuedThem()
    {
        await using var h = await ProductHarness.Create(fixture);
        var product = await h.Create();
        var variant = Assert.Single(product.Variants).Id;
        var (_, movement) = await Receive(h, variant, 20, 100_000);
        var failed = await InsertDeliveredOrder(h, product.Id, variant, "TP2612240002", 4, 100_000, DateTime.UtcNow);
        var delivered = await InsertDeliveredOrder(h, product.Id, variant, "TP2612240003", 3, 100_000, DateTime.UtcNow);
        var request = Guid.CreateVersion7();
        var parcel = Guid.CreateVersion7();
        await h.App.ExecuteAsync($"""
INSERT INTO sales.return_requests(id,code,order_id,reason,description,status,resolution,requested_at,created_by)
VALUES ('{request}','DT-261224-001','{delivered}','defective','Fixture return','approved','replacement',now(),'{h.App.OwnerId}')
""");

        await Sell(h, variant, 4, failed);
        await Move(h, variant, new("return_restock", 4, 100_000, "order", failed, "Delivery failed", "system", null));
        await Sell(h, variant, 3, delivered);
        await Move(h, variant, new("return_restock", 1, 100_000, "return", request, ReturnInventoryMarkers.ReceiveGoods(request), "system", null));
        await Move(h, variant, new("replacement_out", -2, 100_000, "return", request, ReturnInventoryMarkers.ReplacementOut(parcel), "system", null));
        await Move(h, variant, new("return_restock", 2, 100_000, "return", request, ReturnInventoryMarkers.ReplacementReturned(parcel), "system", null));
        await Correct(h, movement, 100_000, 130_000);

        // Only the two pieces the second customer kept are gone.
        await using var db = h.App.OwnerContext();
        var row = await db.Set<CostCorrection>().SingleAsync();
        Assert.Equal((18, 130_000L, 60_000L), (row.OnHand, row.AvgCostAfterVnd, row.ExpensedVnd));
    }

    [Fact]
    public async Task CostCorrectionRetriedWithItsKeyAppliesOnceAndStoresNoCost()
    {
        await using var h = await ProductHarness.Create(fixture);
        var variant = Assert.Single((await h.Create()).Variants).Id;
        var (_, movement) = await Receive(h, variant, 10, 123_457);
        var key = Guid.CreateVersion7().ToString("D");
        object Body(long cost) => new { movementId = movement, expectedUnitCostVnd = 123_457, unitCostVnd = cost, reason = CorrectionReason };

        var answers = new List<string>();
        foreach (var response in await Task.WhenAll(PostCorrection(h.App.Client, Body(765_431), key), PostCorrection(h.App.Client, Body(765_431), key)))
        {
            using (response)
            {
                Assert.True(response.StatusCode == HttpStatusCode.OK, await response.Content.ReadAsStringAsync());
                answers.Add(await response.Content.ReadAsStringAsync());
            }
        }
        using (var later = await PostCorrection(h.App.Client, Body(765_431), key))
            answers.Add(await later.Content.ReadAsStringAsync());
        var answer = Assert.Single(answers.Distinct(StringComparer.Ordinal));
        using (var json = JsonDocument.Parse(answer))
            Assert.Equal(["id", "movementId", "variantId"], json.RootElement.EnumerateObject().Select(x => x.Name).Order(StringComparer.Ordinal).ToArray());

        using (var other = await PostCorrection(h.App.Client, Body(765_432), key))
            await Problem(other, HttpStatusCode.Conflict, "idempotency_key_reused");
        var before = await CostFingerprint(h);
        using (var missing = await PostCorrection(h.App.Client, Body(765_432), null))
            await Problem(missing, HttpStatusCode.BadRequest, "validation_failed");
        using (var malformed = await PostCorrection(h.App.Client, Body(765_432), "not-a-uuid"))
            await Problem(malformed, HttpStatusCode.BadRequest, "validation_failed");
        Assert.Equal(before, await CostFingerprint(h));

        Assert.Equal(1L, await Scalar(h, "SELECT count(*) FROM inventory.cost_corrections"));
        Assert.Equal(765_431L, await Scalar(h, "SELECT avg_cost_vnd FROM inventory.stock_levels"));
        var stored = JsonNode.Parse(await CatalogInventoryFixture.ScalarAsync<string>(h.App.OwnerConnection,
            $"SELECT response_body::text FROM platform.idempotency_keys WHERE key='{key}'"))!;
        Assert.Equal(answer, Encoding.UTF8.GetString(Convert.FromBase64String((string)stored["bodyBase64"]!)));
    }

    [Fact]
    public async Task CostCorrectionIsRefusedWhenTheCostSeenIsNoLongerTheOneInForce()
    {
        await using var h = await ProductHarness.Create(fixture);
        var variant = Assert.Single((await h.Create()).Variants).Id;
        var (_, movement) = await Receive(h, variant, 10, 100_000);
        await Correct(h, movement, 100_000, 130_000);
        var before = await CostFingerprint(h);

        using (var stale = await PostCorrection(h.App.Client, movement, 100_000, 140_000))
            await Problem(stale, HttpStatusCode.Conflict, "concurrency_conflict");
        Assert.Equal(before, await CostFingerprint(h));

        await Correct(h, movement, 130_000, 140_000);
        Assert.Equal(140_000L, await Scalar(h, "SELECT avg_cost_vnd FROM inventory.stock_levels"));
    }

    [Fact]
    public async Task TwoPeopleSendingACostCorrectionForOneLineLeaveExactlyOne()
    {
        var gate = new ParentGate();
        await using var h = await ProductHarness.Create(fixture, new TestAppScopeOptions(DbInterceptors: [gate]));
        var variant = Assert.Single((await h.Create()).Variants).Id;
        var (_, movement) = await Receive(h, variant, 10, 100_000);
        var colleague = await ProductImportTests.CreateStaff(h, "owner", true);
        using var other = h.App.Factory.CreateClient(new WebApplicationFactoryClientOptions { BaseAddress = new("https://localhost"), AllowAutoRedirect = false });
        await CustomersApiTests.LoginClientAsync(other, colleague, P009Harness.Password + "-Changed");

        var (won, lost) = await Race(h, gate,
            () => PostCorrection(h.App.Client, movement, 100_000, 130_000),
            () => PostCorrection(other, movement, 100_000, 70_000));

        using (won) Assert.Equal(HttpStatusCode.OK, won.StatusCode);
        using (lost) await Problem(lost, HttpStatusCode.Conflict, "concurrency_conflict");
        Assert.Equal(1L, await Scalar(h, "SELECT count(*) FROM inventory.cost_corrections"));
        Assert.Equal(130_000L, await Scalar(h, "SELECT avg_cost_vnd FROM inventory.stock_levels"));
    }

    [Theory]
    [InlineData(true, true, 123_333L, 60_000L)]
    [InlineData(false, true, 123_333L, 60_000L)]
    [InlineData(true, false, 140_000L, 60_000L)]
    [InlineData(false, false, 140_000L, 100_000L)]
    public async Task CostCorrectionRacingWithAStockWriteEndsAtTheReplayedAverage(bool correctionFirst, bool receipt, long average, long expensed)
    {
        var gate = new ParentGate();
        await using var h = await ProductHarness.Create(fixture, new TestAppScopeOptions(DbInterceptors: [gate]));
        var variant = Assert.Single((await h.Create()).Variants).Id;
        var (_, movement) = await Receive(h, variant, 10, 100_000);
        await Receive(h, variant, 5, 160_000);
        await Sell(h, variant, 3, Guid.CreateVersion7());
        var draft = receipt ? await NewReceipt(h, new ReceiptLineInput(variant, 6, 90_000)) : null;
        Task<HttpResponseMessage> CorrectCost() => PostCorrection(h.App.Client, movement, 100_000, 130_000);
        Task<HttpResponseMessage> WriteStock() => draft is not null
            ? PostReceipt(h, Receipts + "/" + draft.Document.Id + "/post", draft.Document.RowVersion, Guid.CreateVersion7())
            : PostAdjustment(h, new { variantId = variant, quantityDelta = -2, type = "damage", reason = "Broken in the warehouse" }, Guid.CreateVersion7());

        var (first, second) = await Race(h, gate, correctionFirst ? CorrectCost : WriteStock, correctionFirst ? WriteStock : CorrectCost);

        foreach (var response in new[] { first, second })
        {
            using (response) Assert.True(response.StatusCode == HttpStatusCode.OK, await response.Content.ReadAsStringAsync());
        }
        // (10 x 130000 + 5 x 160000) / 15 = 140000; with six more at 90000: (12 x 140000 + 540000) / 18.
        Assert.Equal(average, await Scalar(h, "SELECT avg_cost_vnd FROM inventory.stock_levels"));
        Assert.Equal(average, await ReplayedAverage(h, variant));
        Assert.Equal(expensed, await Scalar(h, "SELECT expensed_vnd FROM inventory.cost_corrections"));
    }

    [Fact]
    public async Task InvalidCostCorrectionsAreRefusedAndWriteNothing()
    {
        await using var h = await ProductHarness.Create(fixture);
        var variant = Assert.Single((await h.Create()).Variants).Id;
        var (_, movement) = await Receive(h, variant, 10, 100_000);
        await Sell(h, variant, 4, Guid.CreateVersion7());
        var before = await CostFingerprint(h);

        string Body(string cost = "130000", string expected = "100000", string reason = "\"Wrong cost\"", string extra = "") =>
            $$"""{"movementId":"{{movement}}","expectedUnitCostVnd":{{expected}},"unitCostVnd":{{cost}},"reason":{{reason}}{{extra}}}""";
        foreach (var body in new[]
        {
            Body(cost: "100000"), Body(cost: "-1"), Body(cost: "\"130000\""), Body(cost: "1.5"), Body(cost: "null"),
            Body(cost: "9223372036854775808"), Body(cost: "9223372036854775807"), Body(expected: "-1"), Body(expected: "\"100000\""),
            Body(reason: "\"\""), Body(reason: "\"   \""), Body(reason: "\" ab \""), Body(reason: "null"), Body(reason: "\"a\\u0000bc\""),
            Body(reason: "\"" + new string('x', 2001) + "\""), Body(extra: ",\"note\":\"x\""), Body(extra: ",\"unitCostVnd\":1"),
            $$"""{"movementId":"{{movement}}","expectedUnitCostVnd":100000,"unitCostVnd":130000}""",
            $$"""{"movementId":"{{movement}}","unitCostVnd":130000,"reason":"Wrong cost"}""",
            """{"movementId":"00000000-0000-0000-0000-000000000000","expectedUnitCostVnd":1,"unitCostVnd":2,"reason":"Wrong cost"}""",
            "[]", "{"
        })
        {
            using var refused = await PostJson(h.App.Client, Corrections, body, Guid.CreateVersion7().ToString("D"));
            Assert.True(refused.StatusCode == HttpStatusCode.BadRequest, $"{body}: {refused.StatusCode}");
            await Problem(refused, HttpStatusCode.BadRequest, "validation_failed");
        }
        foreach (var cost in new[] { "100000", "-1", "\"130000\"", "9223372036854775807", "130000,\"reason\":\"Wrong cost\"" })
        {
            using var refused = await PostJson(h.App.Client, CorrectionPreview, $$"""{"movementId":"{{movement}}","unitCostVnd":{{cost}}}""", null);
            await Problem(refused, HttpStatusCode.BadRequest, "validation_failed");
        }
        Assert.Equal(before, await CostFingerprint(h));
    }

    [Fact]
    public async Task CostCorrectionOfAnotherMovementOrAnInconsistentLedgerIsRefused()
    {
        await using var h = await ProductHarness.Create(fixture);
        var variant = Assert.Single((await h.Create()).Variants).Id;
        var (_, movement) = await Receive(h, variant, 10, 100_000);
        await Sell(h, variant, 4, Guid.CreateVersion7());
        await using var db = h.App.OwnerContext();
        var sale = (await db.Set<StockMovement>().SingleAsync(x => x.MovementType == "sale")).Id;

        await RefusedEverywhere(sale, HttpStatusCode.Conflict, "cost_not_correctable");
        await RefusedEverywhere(Guid.CreateVersion7(), HttpStatusCode.NotFound, "not_found");
        await h.App.ExecuteAsync("UPDATE inventory.stock_levels SET on_hand=7");
        await RefusedEverywhere(movement, HttpStatusCode.Conflict, "stock_ledger_mismatch");
        await h.App.ExecuteAsync("UPDATE inventory.stock_levels SET on_hand=6, avg_cost_vnd=100001");
        await RefusedEverywhere(movement, HttpStatusCode.Conflict, "stock_ledger_mismatch");
        await h.App.ExecuteAsync("UPDATE inventory.stock_levels SET avg_cost_vnd=100000");
        await Correct(h, movement, 100_000, 130_000);

        async Task RefusedEverywhere(Guid id, HttpStatusCode status, string code)
        {
            var before = await CostFingerprint(h);
            using (var preview = await h.App.MutateAsync(HttpMethod.Post, CorrectionPreview, new { movementId = id, unitCostVnd = 130_000 }))
                await Problem(preview, status, code);
            using (var write = await PostCorrection(h.App.Client, id, 100_000, 130_000))
                await Problem(write, status, code);
            Assert.Equal(before, await CostFingerprint(h));
        }
    }

    [Fact]
    public async Task CostCorrectionNeedsBothTheRightToApproveStockAndToReadCosts()
    {
        await using var h = await ProductHarness.Create(fixture);
        var variant = Assert.Single((await h.Create()).Variants).Id;
        var (receipt, movement) = await Receive(h, variant, 10, 100_000);
        await Correct(h, movement, 100_000, 120_000);
        var sales = await ProductImportTests.CreateStaff(h, "sales", true);
        var content = await ProductImportTests.CreateStaff(h, "content", true);
        var keys = await Scalar(h, "SELECT count(*) FROM platform.idempotency_keys");

        using (var anonymous = h.App.Factory.CreateClient(new WebApplicationFactoryClientOptions { BaseAddress = new("https://localhost") }))
        {
            using var list = await anonymous.GetAsync(ListUri(variant));
            await Problem(list, HttpStatusCode.Unauthorized, "unauthenticated");
            foreach (var path in new[] { CorrectionPreview, Corrections })
            {
                using var write = await anonymous.PostAsJsonAsync(path, new { movementId = movement, unitCostVnd = 1 });
                await Problem(write, HttpStatusCode.Unauthorized, "unauthenticated");
            }
        }
        foreach (var path in new[] { CorrectionPreview, Corrections })
        {
            using var request = new HttpRequestMessage(HttpMethod.Post, path) { Content = JsonContent.Create(new { movementId = movement, unitCostVnd = 1 }) };
            request.Headers.Add("Idempotency-Key", Guid.CreateVersion7().ToString("D"));
            using var noCsrf = await h.App.Client.SendAsync(request);
            await Problem(noCsrf, HttpStatusCode.BadRequest, "csrf_invalid");
        }

        // As shipped, neither role has either right; then each gets only one of the two.
        await AllForbidden(sales);
        await AllForbidden(content);
        await Grant("sales", "inventory.approve");
        await Grant("content", "costs.read");
        await AllForbidden(sales);
        await AllForbidden(content);
        Assert.Equal(1L, await Scalar(h, "SELECT count(*) FROM inventory.cost_corrections"));
        Assert.Equal(120_000L, await Scalar(h, "SELECT avg_cost_vnd FROM inventory.stock_levels"));
        Assert.Equal(keys, await Scalar(h, "SELECT count(*) FROM platform.idempotency_keys"));

        // Without costs.read the documents hide the ledger row and both costs.
        await h.App.LoginAsync(sales, P009Harness.Password + "-Changed");
        var hidden = Assert.Single((await h.App.Client.GetFromJsonAsync<JsonElement>(Receipts + "/" + receipt)).GetProperty("lines").EnumerateArray());
        Assert.Equal(["productName", "quantity", "sku", "variantId"], hidden.EnumerateObject().Select(x => x.Name).Order(StringComparer.Ordinal).ToArray());
        var hiddenMovement = Item(await h.App.Client.GetFromJsonAsync<JsonElement>($"{Root}/{variant}/movements"));
        Assert.False(hiddenMovement.TryGetProperty("unitCostVnd", out _));
        Assert.False(hiddenMovement.TryGetProperty("correctedUnitCostVnd", out _));

        await Grant("sales", "costs.read");
        await h.App.LoginAsync(sales, P009Harness.Password + "-Changed");
        Assert.Equal(1, (await h.App.Client.GetFromJsonAsync<JsonElement>(ListUri(variant))).GetArrayLength());
        await Correct(h, movement, 120_000, 130_000);

        Task Grant(string role, string permission) => h.App.ExecuteAsync($"""
            INSERT INTO iam.role_claims (id, role_id, claim_type, claim_value)
            SELECT (SELECT max(id) + 1000 FROM iam.role_claims), id, 'permission', '{permission}' FROM iam.roles WHERE name='{role}'
            """);

        async Task AllForbidden(string email)
        {
            await h.App.LoginAsync(email, P009Harness.Password + "-Changed");
            using var list = await h.App.Client.GetAsync(ListUri(variant));
            await Problem(list, HttpStatusCode.Forbidden, "forbidden");
            using var preview = await h.App.MutateAsync(HttpMethod.Post, CorrectionPreview, new { movementId = movement, unitCostVnd = 130_000 });
            await Problem(preview, HttpStatusCode.Forbidden, "forbidden");
            using var write = await PostCorrection(h.App.Client, movement, 120_000, 130_000);
            await Problem(write, HttpStatusCode.Forbidden, "forbidden");
        }
    }

    [Fact]
    public async Task CostCorrectionsAreListedNewestFirstAndShownNextToTheRecordedCost()
    {
        await using var h = await ProductHarness.Create(fixture);
        var variant = Assert.Single((await h.Create()).Variants).Id;
        var file = Csv((Assert.Single((await h.Create("Second")).Variants).Sku, 5, 0));
        Assert.True((await Apply(h.App.Client, file, await Preview(h.App.Client, file))).Committed);
        var draft = await NewReceipt(h, new ReceiptLineInput(variant, 10, 100_000));
        Assert.Null(Assert.Single(draft.Lines).MovementId);
        var (receipt, movement) = await Receive(h, variant, 10, 100_000);
        var line = Assert.Single((await h.App.Client.GetFromJsonAsync<ReceiptView>(Receipts + "/" + receipt))!.Lines);
        Assert.Equal(new(variant, 10, 100_000, movement, null, line.Sku, line.ProductName), line);
        Assert.Empty((await h.App.Client.GetFromJsonAsync<CostCorrectionView[]>(ListUri(variant)))!);

        var first = await Correct(h, movement, 100_000, 130_000, "First correction");
        var second = await Correct(h, movement, 130_000, 90_000, "Second correction");

        var rows = (await h.App.Client.GetFromJsonAsync<CostCorrectionView[]>(ListUri(variant)))!;
        Assert.Equal([second.Id, first.Id], rows.Select(x => x.Id).ToArray());
        Assert.Equal(["Second correction", "First correction"], rows.Select(x => x.Reason).ToArray());
        Assert.Equal([(130_000L, 90_000L), (100_000L, 130_000L)], rows.Select(x => (x.OldUnitCostVnd, x.NewUnitCostVnd)).ToArray());
        Assert.All(rows, x => Assert.Equal((movement, "receipt", (Guid?)receipt, h.App.OwnerId, 10), (x.MovementId, x.MovementType, x.ReceiptId, x.ActorId, x.OnHand)));
        Assert.Equal(line with { CorrectedUnitCostVnd = 90_000 }, Assert.Single((await h.App.Client.GetFromJsonAsync<ReceiptView>(Receipts + "/" + receipt))!.Lines));
        var shown = Item(await h.App.Client.GetFromJsonAsync<JsonElement>($"{Root}/{variant}/movements"));
        Assert.Equal((100_000L, 90_000L), (shown.GetProperty("unitCostVnd").GetInt64(), shown.GetProperty("correctedUnitCostVnd").GetInt64()));

        // The other variant is untouched and an unknown one is not an empty list.
        await using var db = h.App.OwnerContext();
        var untouched = await db.Set<StockMovement>().SingleAsync(x => x.MovementType == "opening");
        Assert.Empty((await h.App.Client.GetFromJsonAsync<CostCorrectionView[]>(ListUri(untouched.VariantId)))!);
        Assert.False(Item(await h.App.Client.GetFromJsonAsync<JsonElement>($"{Root}/{untouched.VariantId}/movements")).TryGetProperty("correctedUnitCostVnd", out _));
        using var unknown = await h.App.Client.GetAsync(ListUri(Guid.CreateVersion7()));
        await Problem(unknown, HttpStatusCode.NotFound, "not_found");
    }

    [Fact]
    public async Task CostCorrectionOfAnOpeningImportIsAllowedAndAuditedWithoutMoney()
    {
        await using var h = await ProductHarness.Create(fixture);
        var variant = Assert.Single((await h.Create()).Variants);
        var file = Csv((variant.Sku, 7, 0));
        Assert.True((await Apply(h.App.Client, file, await Preview(h.App.Client, file))).Committed);
        await Sell(h, variant.Id, 3, Guid.CreateVersion7());
        await using var db = h.App.OwnerContext();
        var opening = await db.Set<StockMovement>().SingleAsync(x => x.MovementType == "opening");
        var seen = await db.AuditLogs.Select(x => x.Id).ToArrayAsync();

        await Correct(h, opening.Id, 0, 654_321, "Opening cost was 654321");

        var row = await db.Set<CostCorrection>().SingleAsync();
        Assert.Equal((0L, 0L, 654_321L, 4, 3 * 654_321L), (row.OldUnitCostVnd, row.AvgCostBeforeVnd, row.AvgCostAfterVnd, row.OnHand, row.ExpensedVnd));
        var view = Assert.Single((await h.App.Client.GetFromJsonAsync<CostCorrectionView[]>(ListUri(variant.Id)))!);
        Assert.Equal(("opening", null), (view.MovementType, view.ReceiptId));

        var audits = await db.AuditLogs.AsNoTracking().Where(x => !seen.Contains(x.Id)).ToArrayAsync();
        Assert.All(audits, x => Assert.Equal(("staff", h.App.OwnerId), (x.ActorType, x.ActorId)));
        Assert.All(audits, x => Assert.DoesNotContain("654321", x.Changes, StringComparison.Ordinal));
        Assert.All(audits, x => Assert.DoesNotContain("1962963", x.Changes, StringComparison.Ordinal));
        using var changes = JsonDocument.Parse(Assert.Single(audits, x => x.EntityType == "inventory.stock_levels").Changes);
        Assert.Equal("[redacted]", changes.RootElement.GetProperty("avg_cost_vnd").GetProperty("before").GetString());
        Assert.Equal("[redacted]", changes.RootElement.GetProperty("avg_cost_vnd").GetProperty("after").GetString());
        Assert.False(changes.RootElement.TryGetProperty("on_hand", out _));
    }

    [Fact]
    public async Task CostCorrectionIsExpensedInThePeriodItIsMadeAndLeavesEarlierPeriodsAlone()
    {
        var clock = new CorrectionClock { UtcNow = new(2026, 11, 10, 3, 0, 0, TimeSpan.Zero) };
        await using var h = await ProductHarness.Create(fixture, new TestAppScopeOptions(Clock: clock));
        var product = await h.Create();
        var variant = Assert.Single(product.Variants).Id;
        var (_, movement) = await Receive(h, variant, 10, 100_000);
        clock.UtcNow = clock.UtcNow.AddDays(2);
        await Sell(h, variant, 4, await InsertDeliveredOrder(h, product.Id, variant, "TP2611120001", 4, 100_000, clock.UtcNow.UtcDateTime));

        // Last moment of December in Vietnam.
        clock.UtcNow = new(2026, 12, 31, 16, 59, 59, TimeSpan.Zero);
        await h.App.LoginAsync();
        var november = await Pnl(h, "2026-11-01", "2026-12-01");
        Assert.Equal(400_000L, november["soldCogsVnd"]!.GetValue<long>());
        var untouched = await Pnl(h, "2026-12-01", "2027-01-01");
        Assert.Equal(0L, untouched["operatingCostVnd"]!.GetValue<long>());

        await Correct(h, movement, 100_000, 130_000);
        Assert.Equal(november.ToJsonString(), (await Pnl(h, "2026-11-01", "2026-12-01")).ToJsonString());
        var december = await Pnl(h, "2026-12-01", "2027-01-01");
        AssertExpensed(december, 120_000);

        // First moment of January: goods turn out cheaper, which lowers the cost of January only.
        clock.UtcNow = clock.UtcNow.AddSeconds(1);
        await Correct(h, movement, 130_000, 110_000);
        AssertExpensed(await Pnl(h, "2027-01-01", "2027-02-01"), -80_000);
        Assert.Equal(december.ToJsonString(), (await Pnl(h, "2026-12-01", "2027-01-01")).ToJsonString());
        Assert.Equal(november.ToJsonString(), (await Pnl(h, "2026-11-01", "2026-12-01")).ToJsonString());

        static void AssertExpensed(JsonObject report, long expensed)
        {
            var breakdown = report["operatingCostBreakdown"]!.AsObject();
            Assert.Equal(expensed, breakdown["costCorrectionNetVnd"]!.GetValue<long>());
            Assert.All(breakdown.Where(x => x.Key != "costCorrectionNetVnd"), x => Assert.Equal(0L, x.Value!.GetValue<long>()));
            Assert.Equal((expensed, -expensed, -expensed), (report["operatingCostVnd"]!.GetValue<long>(),
                report["contributionMargin1Vnd"]!.GetValue<long>(), report["netProfitVnd"]!.GetValue<long>()));
            Assert.Equal(0L, report["cogsVnd"]!.GetValue<long>());
        }
    }

    private static string ListUri(Guid variant) => $"{Root}/{variant}/cost-corrections";

    private static async Task<(Guid Receipt, Guid Movement)> Receive(ProductHarness h, Guid variant, int quantity, long cost)
    {
        var draft = await NewReceipt(h, new ReceiptLineInput(variant, quantity, cost));
        var uri = Receipts + "/" + draft.Document.Id;
        using var posted = await PostReceipt(h, uri + "/post", draft.Document.RowVersion, Guid.CreateVersion7());
        Assert.Equal(HttpStatusCode.OK, posted.StatusCode);
        var saved = (await h.App.Client.GetFromJsonAsync<ReceiptView>(uri))!;
        return (draft.Document.Id, Assert.Single(saved.Lines).MovementId!.Value);
    }

    private static async Task Sell(ProductHarness h, Guid variant, int quantity, Guid order)
    {
        await using var db = h.App.OwnerContext();
        var average = (await db.Set<StockLevel>().SingleAsync(x => x.VariantId == variant)).AvgCostVnd;
        await Move(h, variant, new("sale", -quantity, average, "order", order, null, "system", null));
    }

    private static async Task Move(ProductHarness h, Guid variant, StockChange change)
    {
        var result = await PostStock(h, variant, change);
        Assert.True(result.IsSuccess, result.IsSuccess ? "" : result.Error.Code);
    }

    private static async Task<CostCorrected> Correct(ProductHarness h, Guid movement, long expected, long cost, string reason = CorrectionReason)
    {
        using var response = await PostCorrection(h.App.Client, movement, expected, cost, reason);
        return await ReadStockResponse<CostCorrected>(response, HttpStatusCode.OK);
    }

    private static Task<HttpResponseMessage> PostCorrection(HttpClient client, Guid movement, long expected, long cost, string reason = CorrectionReason) =>
        PostCorrection(client, new { movementId = movement, expectedUnitCostVnd = expected, unitCostVnd = cost, reason }, Guid.CreateVersion7().ToString("D"));

    private static Task<HttpResponseMessage> PostCorrection(HttpClient client, object body, string? key) =>
        PostJson(client, Corrections, JsonSerializer.Serialize(body), key);

    private static async Task<HttpResponseMessage> PostJson(HttpClient client, string path, string json, string? key)
    {
        var csrf = (await client.GetFromJsonAsync<CsrfResponse>("/api/v1/admin/auth/csrf"))!.Token;
        using var request = new HttpRequestMessage(HttpMethod.Post, path) { Content = new StringContent(json, Encoding.UTF8, "application/json") };
        request.Headers.Add("X-CSRF-TOKEN", csrf);
        if (key is not null) request.Headers.Add("Idempotency-Key", key);
        return await client.SendAsync(request);
    }

    // The first request holds the product lock until the second is seen waiting for it.
    private static async Task<(HttpResponseMessage First, HttpResponseMessage Second)> Race(ProductHarness h, ParentGate gate,
        Func<Task<HttpResponseMessage>> first, Func<Task<HttpResponseMessage>> second)
    {
        gate.Enable();
        var holding = first();
        Task<HttpResponseMessage> waiting;
        try
        {
            await gate.Entered.Task.WaitAsync(TimeSpan.FromSeconds(20));
            waiting = second();
            await WaitForParentLock(h.App.RuntimeConnection);
            Assert.False(waiting.IsCompleted);
        }
        finally { gate.Release.TrySetResult(); }
        return (await holding.WaitAsync(TimeSpan.FromSeconds(20)), await waiting.WaitAsync(TimeSpan.FromSeconds(20)));
    }

    // BR-INV-05 from the first row, with each row at the last cost recorded for it. Fits ledgers without returns.
    private static async Task<long> ReplayedAverage(ProductHarness h, Guid variant)
    {
        await using var db = h.App.OwnerContext();
        var corrected = (await db.Set<CostCorrection>().OrderBy(x => x.OccurredAt).ToArrayAsync())
            .GroupBy(x => x.MovementId).ToDictionary(x => x.Key, x => x.Last().NewUnitCostVnd);
        decimal average = 0;
        var onHand = 0;
        foreach (var row in await db.Set<StockMovement>().Where(x => x.VariantId == variant).OrderBy(x => x.OccurredAt).ToArrayAsync())
        {
            if (row.MovementType == "receipt")
                average = Math.Round((onHand * average + row.Quantity * (decimal)corrected.GetValueOrDefault(row.Id, row.UnitCostVnd!.Value))
                    / (onHand + row.Quantity), MidpointRounding.AwayFromZero);
            onHand += row.Quantity;
            Assert.Equal(row.OnHandAfter, onHand);
        }
        return (long)average;
    }

    private static async Task<JsonObject> Pnl(ProductHarness h, string from, string to)
    {
        var report = (await h.App.Client.GetFromJsonAsync<JsonObject>($"/api/v1/admin/reports/pnl?from={from}&to={to}"))!;
        Assert.True(report.Remove("generatedAtUtc"));
        return report;
    }

    private static async Task<Guid> InsertDeliveredOrder(ProductHarness h, Guid product, Guid variant, string code, int quantity, long cost, DateTime at)
    {
        var order = Guid.CreateVersion7();
        var customer = Guid.CreateVersion7();
        var total = quantity * 500_000L;
        await h.App.ExecuteAsync($"""
INSERT INTO crm.customers(id,code,full_name,zalo_name,origin,contact_status)
VALUES ('{customer}','KH-{code}','Fixture Customer','fixture','admin','active');
INSERT INTO sales.orders(id,code,origin,sales_channel,customer_id,status,payment_method,payment_status,
 contact_name,contact_phone,receiver_name,receiver_phone,province_code,province_name,ward_name,address_line,
 subtotal_vnd,discount_vnd,shipping_fee_vnd,total_vnd,acquisition_source,is_first_purchase,placed_at,shipped_at,delivered_at) VALUES
 ('{order}','{code}','admin','phone','{customer}','delivered','bank_transfer','paid',
 'Fixture Customer','+84900000001','Fixture Receiver','+84900000002','01','Fixture Province','Fixture Ward','1 Fixture St',
 {total},0,0,{total},'other',false,'{at:O}','{at:O}','{at:O}');
INSERT INTO sales.order_lines(id,order_id,variant_id,product_id,sku,product_name,quantity,list_price_vnd,unit_price_vnd,price_source,line_total_vnd,unit_cost_vnd)
VALUES ('{Guid.CreateVersion7()}','{order}','{variant}','{product}','FIXTURE-SKU','Fixture pot',{quantity},500000,500000,'list',{total},{cost});
""");
        return order;
    }

    // Everything BR-INV-14 promises to leave alone.
    private static Task<string> PostedHistory(ProductHarness h) => CatalogInventoryFixture.ScalarAsync<string>(h.App.OwnerConnection, """
SELECT concat_ws('|',
  (SELECT jsonb_agg(to_jsonb(m) ORDER BY id) FROM inventory.stock_movements m),
  (SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM inventory.receipts r),
  (SELECT jsonb_agg(to_jsonb(l) ORDER BY to_jsonb(l)::text) FROM inventory.receipt_lines l),
  (SELECT jsonb_agg(to_jsonb(o) ORDER BY id) FROM sales.orders o),
  (SELECT jsonb_agg(to_jsonb(l) ORDER BY id) FROM sales.order_lines l),
  (SELECT jsonb_agg(jsonb_build_array(variant_id,on_hand,reserved)) FROM inventory.stock_levels))
""");

    private static async Task<string> CostFingerprint(ProductHarness h) => await Fingerprint(h) + "|" +
        await CatalogInventoryFixture.ScalarAsync<string>(h.App.OwnerConnection, """
SELECT concat_ws('|',
  (SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY id)::text,'') FROM inventory.cost_corrections c),
  (SELECT count(*) FROM platform.idempotency_keys))
""");

    private sealed class CorrectionClock : IClock
    {
        public DateTimeOffset UtcNow { get; set; }
    }
}
