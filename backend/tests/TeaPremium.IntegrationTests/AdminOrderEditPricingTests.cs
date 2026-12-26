using System.Net;
using System.Net.Http.Json;
using Microsoft.Extensions.DependencyInjection;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Orders;
using TeaPremium.Application.Results;
using TeaPremium.Application.UseCases;
using TeaPremium.Domain.Orders;
using static TeaPremium.IntegrationTests.AdminOrdersPricingSecurityAndBackfillTests;
using static TeaPremium.IntegrationTests.CustomersApiTests;
using static TeaPremium.IntegrationTests.OrderConcurrencyTests;
using static TeaPremium.IntegrationTests.PaymentRecordingAndIdempotencyTests;

namespace TeaPremium.IntegrationTests;

/// <summary>BR-PRC-03 / BR-ORD-08: editing an order must not silently change what the customer already agreed to pay.</summary>
public sealed class AdminOrderEditPricingTests(PlatformDatabaseFixture fixture) : IClassFixture<PlatformDatabaseFixture>
{
    private const string OrdersRoot = "/api/v1/admin/orders";

    [Fact]
    public async Task EditingLinesKeepsAgreedPriceOfExistingLinesAndUsesCurrentPriceOnlyForNewOnes()
    {
        await using var h = await P009Harness.CreateAsync(fixture);
        await SeedAdminLocationsAsync(h);
        await h.LoginAsync();
        var customerId = await CreateHttpCustomerAsync(h, "Khách Giữ Giá", "0904777001");
        var ordered = await SeedVariantOnlyAsync(h, isUniquePiece: false, onHand: 20, priceVnd: 500_000L, avgCostVnd: 200_000L, suffix: "keep1");
        var added = await SeedVariantOnlyAsync(h, isUniquePiece: false, onHand: 20, priceVnd: 300_000L, avgCostVnd: 100_000L, suffix: "keep2");
        var order = await CreateWebBankOrderAsync(h, customerId, ordered, quantity: 1);

        // The shop raises both prices after the order was placed.
        await h.ExecuteAsync($"UPDATE catalog.variants SET price_vnd = 900000 WHERE id = '{ordered}'; UPDATE catalog.variants SET price_vnd = 350000 WHERE id = '{added}';");

        var edited = await PatchAsync(h, order.Id, new { lines = new object[] { new { variantId = ordered, quantity = 2 }, new { variantId = added, quantity = 1 } } });

        var kept = edited.Lines.Single(x => x.VariantId == ordered);
        Assert.Equal((500_000L, 500_000L, OrderPriceSource.List), (kept.ListPriceVnd, kept.UnitPriceVnd, kept.PriceSource));
        Assert.Equal(350_000L, edited.Lines.Single(x => x.VariantId == added).UnitPriceVnd);
        Assert.Equal(1_350_000L, edited.SubtotalVnd);
    }

    [Fact]
    public async Task EndedSaleStillAppliesToTheLineThatWasBoughtOnSale()
    {
        await using var h = await P009Harness.CreateAsync(fixture);
        await SeedAdminLocationsAsync(h);
        await h.LoginAsync();
        var customerId = await CreateHttpCustomerAsync(h, "Khách Mua Khuyến Mãi", "0904777002");
        var variantId = await SeedVariantOnlyAsync(h, isUniquePiece: false, onHand: 20, priceVnd: 500_000L, avgCostVnd: 200_000L, suffix: "sale1");
        await h.ExecuteAsync($"""
INSERT INTO pricing.sale_prices(id,variant_id,sale_price_vnd,starts_at,ends_at,created_by)
VALUES ('{Guid.CreateVersion7()}','{variantId}',400000,now() - interval '2 days',now() + interval '2 days',gen_random_uuid());
""");
        var order = await CreateWebBankOrderAsync(h, customerId, variantId, quantity: 1);
        Assert.Equal(400_000L, order.SubtotalVnd);
        await h.ExecuteAsync($"UPDATE pricing.sale_prices SET ends_at = now() - interval '1 day' WHERE variant_id = '{variantId}';");

        var edited = await PatchAsync(h, order.Id, new { lines = new[] { new { variantId, quantity = 3 } } });

        var line = Assert.Single(edited.Lines);
        Assert.Equal((500_000L, 400_000L, OrderPriceSource.Sale), (line.ListPriceVnd, line.UnitPriceVnd, line.PriceSource));
        Assert.Equal(1_200_000L, edited.SubtotalVnd);
    }

    // BR-ORD-08: extra units take the agreed price unless the same edit gives the whole line another one.
    [Fact]
    public async Task OwnerCanSetANewLinePriceInTheEditThatRaisesTheQuantity()
    {
        await using var h = await P009Harness.CreateAsync(fixture);
        await SeedAdminLocationsAsync(h);
        await h.LoginAsync();
        var customerId = await CreateHttpCustomerAsync(h, "Khách Mua Thêm", "0904777005");
        var variantId = await SeedVariantOnlyAsync(h, isUniquePiece: false, onHand: 20, priceVnd: 400_000L, avgCostVnd: 200_000L, suffix: "more1");
        var order = await CreateWebBankOrderAsync(h, customerId, variantId, quantity: 1);
        await h.ExecuteAsync($"UPDATE catalog.variants SET price_vnd = 500000 WHERE id = '{variantId}';");

        var edited = await PatchAsync(h, order.Id, new
        {
            lines = new[] { new { variantId, quantity = 10, unitPriceVnd = 490_000L, priceOverrideReason = "Mua thêm sau khuyến mãi" } }
        });

        var line = Assert.Single(edited.Lines);
        Assert.Equal((10, 490_000L, OrderPriceSource.Override), (line.Quantity, line.UnitPriceVnd, line.PriceSource));
        Assert.Equal(4_900_000L, edited.SubtotalVnd);
        Assert.Equal(10, await ScalarAsync<int>(h, $"SELECT reserved FROM inventory.stock_levels WHERE variant_id = '{variantId}'"));
    }

    [Fact]
    public async Task SalesCanEditAroundAnOwnerApprovedSpecialPriceButCannotLowerItAndRemovingItRestoresCurrentPrice()
    {
        await using var h = await P009Harness.CreateAsync(fixture);
        await SeedAdminLocationsAsync(h);
        await h.LoginAsync();
        var salesEmail = await CreateStaffAsync(h, "sales");
        var customerId = await CreateHttpCustomerAsync(h, "Khách Giá Riêng", "0904777003");
        var variantId = await SeedVariantOnlyAsync(h, isUniquePiece: false, onHand: 20, priceVnd: 500_000L, avgCostVnd: 300_000L, suffix: "ovr1");

        // The owner may sell below cost.
        using var createdResponse = await PostIdempotentJsonAsync(h.Client, OrdersRoot, new
        {
            customerId,
            salesChannel = "phone",
            paymentMethod = "cod",
            lines = new[] { new { variantId, quantity = 3, unitPriceVnd = 250_000L, priceOverrideReason = "Chủ shop duyệt thanh lý" } },
            shipping = DefaultShipping()
        }, Guid.CreateVersion7().ToString("D"));
        Assert.Equal(HttpStatusCode.Created, createdResponse.StatusCode);
        var created = (await createdResponse.Content.ReadFromJsonAsync<AdminOrderCreatedView>())!;

        await h.LoginAsync(salesEmail, StaffNewPassword);
        var edited = await PatchAsync(h, created.Id, new
        {
            lines = new[] { new { variantId, quantity = 2, unitPriceVnd = 250_000L, priceOverrideReason = "Chủ shop duyệt thanh lý" } }
        });
        var line = Assert.Single(edited.Lines);
        Assert.Equal((250_000L, OrderPriceSource.Override, "Chủ shop duyệt thanh lý"), (line.UnitPriceVnd, line.PriceSource, line.PriceOverrideReason));

        // A lower price, or more units at the approved below-cost price, is a new decision.
        foreach (var (quantity, unitPriceVnd) in new[] { (2, 240_000L), (3, 250_000L) })
        {
            using var refused = await h.MutateAsync(HttpMethod.Patch, $"{OrdersRoot}/{created.Id}", new
            {
                rowVersion = edited.RowVersion,
                lines = new[] { new { variantId, quantity, unitPriceVnd, priceOverrideReason = "Chủ shop duyệt thanh lý" } }
            });
            await AssertProblemAsync(refused, HttpStatusCode.UnprocessableEntity, "price_below_allowed");
        }

        // Without orders.override_price the approved price may be sent back, but nothing about it may change.
        Assert.True(CatalogVersions.TryDecode(edited.RowVersion, out var version));
        var noOverride = new OrderActor(Guid.CreateVersion7(), IsOwner: false, HasOverridePrice: false, HasCostsRead: false);
        async Task<Result<AdminOrderDetailView>> ResendAsync(int quantity, long unitPriceVnd, string reason)
        {
            await using var scope = h.Factory.Services.CreateAsyncScope();
            return await scope.ServiceProvider.GetRequiredService<ICommandHandler<PatchAdminOrder, AdminOrderDetailView>>().Handle(new PatchAdminOrder(
                created.Id, version, HasLines: true, Lines: [new AdminOrderLineInput(variantId, quantity, unitPriceVnd, reason)],
                HasShipping: false, Shipping: null, HasDiscountVnd: false, DiscountVnd: null, HasDiscountNote: false, DiscountNote: null,
                HasShippingFeeVnd: false, ShippingFeeVnd: null, HasInternalNote: false, InternalNote: null, noOverride), CancellationToken.None);
        }

        foreach (var (quantity, unitPriceVnd, reason) in new[]
        {
            (2, 260_000L, "Chủ shop duyệt thanh lý"), (2, 250_000L, "Lý do khác"), (3, 250_000L, "Chủ shop duyệt thanh lý")
        })
            Assert.Equal("forbidden", (await ResendAsync(quantity, unitPriceVnd, reason)).Error.Code);
        var resent = await ResendAsync(1, 250_000L, "Chủ shop duyệt thanh lý");
        Assert.True(resent.IsSuccess, resent.IsSuccess ? "" : resent.Error.Code);
        Assert.Equal(250_000L, Assert.Single(resent.Value.Lines).UnitPriceVnd);

        var cleared = await PatchAsync(h, created.Id, new { lines = new[] { new { variantId, quantity = 2 } } });
        line = Assert.Single(cleared.Lines);
        Assert.Equal((500_000L, OrderPriceSource.List), (line.UnitPriceVnd, line.PriceSource));
        Assert.Null(line.PriceOverrideReason);
    }

    [Theory]
    [InlineData("status = 'disabled'")]
    [InlineData("ends_at = now() - interval '1 hour'")]
    [InlineData("usage_limit = 1, per_customer_limit = 1")]
    public async Task VoucherAlreadyUsedByTheOrderSurvivesEditsAfterItStoppedBeingAvailable(string change)
    {
        await using var h = await P009Harness.CreateAsync(fixture);
        await SeedAdminLocationsAsync(h);
        await h.LoginAsync();
        var customerId = await CreateHttpCustomerAsync(h, "Khách Có Voucher", "0904777004");
        var variantId = await SeedVariantOnlyAsync(h, isUniquePiece: false, onHand: 20, priceVnd: 600_000L, avgCostVnd: 200_000L, suffix: "vkeep");
        var voucherId = Guid.CreateVersion7();
        await h.ExecuteAsync($"""
INSERT INTO pricing.vouchers(id,code,kind,discount_type,discount_value,min_order_vnd,starts_at,ends_at,usage_limit,per_customer_limit,used_count,status)
VALUES ('{voucherId}','GIUMA10','manual','percent',10,500000,now() - interval '1 day',now() + interval '10 days',10,2,0,'active');
""");
        var order = await CreateWebBankOrderAsync(h, customerId, variantId, quantity: 1, voucherCode: "GIUMA10");
        Assert.Equal(60_000L, order.DiscountVnd);
        await h.ExecuteAsync($"UPDATE pricing.vouchers SET {change} WHERE id = '{voucherId}';");

        var edited = await PatchAsync(h, order.Id, new { lines = new[] { new { variantId, quantity = 2 } } });

        Assert.Equal(voucherId, edited.VoucherId);
        Assert.Equal(120_000L, edited.DiscountVnd);
        Assert.Empty(edited.Warnings);
        Assert.Equal(1, await ScalarAsync<int>(h, $"SELECT used_count FROM pricing.vouchers WHERE id = '{voucherId}'"));
        Assert.Equal(120_000L, await ScalarAsync<long>(h, $"SELECT amount_vnd FROM pricing.voucher_redemptions WHERE order_id = '{order.Id}' AND status = 'applied'"));
    }

    internal static async Task<AdminOrderDetailView> PatchAsync(P009Harness h, Guid orderId, object body)
    {
        var current = (await h.Client.GetFromJsonAsync<AdminOrderDetailView>($"{OrdersRoot}/{orderId}"))!;
        var payload = System.Text.Json.JsonSerializer.SerializeToNode(body)!.AsObject();
        payload["rowVersion"] = current.RowVersion;
        using var response = await h.MutateAsync(HttpMethod.Patch, $"{OrdersRoot}/{orderId}", payload);
        var raw = await response.Content.ReadAsStringAsync();
        Assert.True(response.StatusCode == HttpStatusCode.OK, $"{(int)response.StatusCode}: {raw}");
        return (await response.Content.ReadFromJsonAsync<AdminOrderDetailView>())!;
    }
}
