using System.Net;
using System.Net.Http.Json;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Orders;
using TeaPremium.Infrastructure.Persistence;
using static TeaPremium.IntegrationTests.CustomersApiTests;

namespace TeaPremium.IntegrationTests;

public sealed class AdminOrderAuditApiTests(PlatformDatabaseFixture fixture) : IClassFixture<PlatformDatabaseFixture>
{
    [Fact]
    public async Task OrderAuditIsIsolatedPaginatedAndProjectsOnlyValidatedValues()
    {
        await using var h = await P009Harness.CreateAsync(fixture);
        await h.LoginAsync();
        var sales = await CreateStaffAsync(h, "sales");
        var orderId = Guid.NewGuid();
        var time = DateTime.UtcNow;
        var first = Guid.NewGuid();
        var second = Guid.NewGuid();
        var ordered = new[] { first, second }.OrderDescending().ToArray();
        await using (var db = h.OwnerContext())
        {
            db.AuditLogs.AddRange(
                Row(first, orderId, "sales.orders", time,
                    """{"status":{"before":"pending","after":"confirmed"},"contact_phone":{"after":"0904999999"},"unit_cost_vnd":{"after":100},"total_vnd":{"after":200000}}"""),
                Row(second, orderId, "sales.orders", time,
                    """{"code":{"after":"PrivateSearchMarker"},"status":{"after":"0904999999","before":"shipping"},"internal_note":{"after":"[redacted]"}}"""),
                Row(Guid.NewGuid(), Guid.NewGuid(), "sales.orders", time.AddMinutes(1), "{}"),
                Row(Guid.NewGuid(), orderId, "crm.customers", time.AddMinutes(1), "{}"));
            await db.SaveChangesAsync();
        }

        var path = $"/api/v1/admin/audit?entityType=sales.orders&entityId={orderId}";
        using var response = await h.Client.GetAsync(path + "&page=1&pageSize=1");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.True(response.Headers.CacheControl?.NoStore);
        var page = (await response.Content.ReadFromJsonAsync<CatalogPage<AdminOrderAuditEntry>>())!;
        Assert.Equal(2, page.TotalItems);
        Assert.Equal(ordered[0], Assert.Single(page.Items).Id);
        var next = (await h.Client.GetFromJsonAsync<CatalogPage<AdminOrderAuditEntry>>(path + "&page=2&pageSize=1"))!;
        Assert.Equal(ordered[1], Assert.Single(next.Items).Id);

        var raw = await h.Client.GetStringAsync(path);
        Assert.DoesNotContain("0904999999", raw, StringComparison.Ordinal);
        Assert.DoesNotContain("unit_cost", raw, StringComparison.Ordinal);
        Assert.DoesNotContain("internal_note", raw, StringComparison.Ordinal);
        Assert.DoesNotContain("PrivateSearchMarker", raw, StringComparison.Ordinal);
        Assert.Contains("confirmed", raw, StringComparison.Ordinal);
        Assert.Contains("200000", raw, StringComparison.Ordinal);
        Assert.Contains("shipping", raw, StringComparison.Ordinal);

        foreach (var invalid in new[]
        {
            "/api/v1/admin/audit?entityType=sales.orders",
            "/api/v1/admin/audit?entityType=sales.orders&entityId=invalid",
            $"/api/v1/admin/audit?entityId={orderId}",
            $"/api/v1/admin/audit?entityType=crm.customers;drop&entityId={orderId}",
            $"/api/v1/admin/audit?entityType=crm.customers&entityId={Guid.Empty}",
            "/api/v1/admin/audit?from=2026-12-02&to=2026-12-02",
            "/api/v1/admin/audit?from=hom-nay",
            "/api/v1/admin/audit?from=0001-01-01",
            "/api/v1/admin/audit?to=0001-01-02",
            "/api/v1/admin/audit?action=update",
            path + "&from=2026-12-01",
            $"/api/v1/admin/audit?entityType=sales.orders&entityId={Guid.Empty}",
            path + "&page=0", path + "&pageSize=101", path + "&page=1&page=2"
        })
        {
            using var rejected = await h.Client.GetAsync(invalid);
            Assert.Equal(HttpStatusCode.BadRequest, rejected.StatusCode);
        }

        using var anonymous = h.Factory.CreateClient(new WebApplicationFactoryClientOptions { BaseAddress = new Uri("https://localhost") });
        using var unauthenticated = await anonymous.GetAsync(path);
        Assert.Equal(HttpStatusCode.Unauthorized, unauthenticated.StatusCode);
        await h.LoginAsync(sales, StaffNewPassword);
        using var denied = await h.Client.GetAsync(path);
        Assert.Equal(HttpStatusCode.Forbidden, denied.StatusCode);
    }

    [Fact]
    public async Task GeneralAuditFiltersByEntityActorAndVietnamDateAndHidesUnsafeValues()
    {
        await using var h = await P009Harness.CreateAsync(fixture);
        await h.LoginAsync();
        var customerId = Guid.NewGuid();
        var orderId = Guid.NewGuid();
        var mergedId = Guid.NewGuid();
        // 2 December 2026 in Vietnam starts at 17:00 UTC on 1 December.
        var dayStart = new DateTime(2026, 12, 1, 17, 0, 0, DateTimeKind.Utc);
        var before = Guid.NewGuid();
        var merge = Guid.NewGuid();
        var setting = Guid.NewGuid();
        var order = Guid.NewGuid();
        await using (var db = h.OwnerContext())
        {
            await db.AuditLogs.ExecuteDeleteAsync();
            db.AuditLogs.AddRange(
                Row(before, customerId, "crm.customers", dayStart.AddSeconds(-1),
                    """{"contact_status":{"before":"active","after":"do_not_contact"},"full_name":{"before":"[redacted]","after":"Nguyen Van Marker"},"note":{"before":null,"after":"0904999999"}}"""),
                Row(merge, customerId, "crm.customers", dayStart,
                    $$"""{"operation":"merge","merged_customer_id":"{{mergedId}}","moved_orders_count":3,"reason":"CfDJ8CipherMarkerCipherMarkerCipherMarkerCipherMarker","reason_format":"data_protection_v1"}""", "staff", h.OwnerId),
                new AuditLog
                {
                    Id = setting,
                    EntityKey = "shipping.flat_fee_vnd",
                    EntityType = "platform.settings",
                    OccurredAt = dayStart.AddHours(1),
                    ActorType = "staff",
                    ActorId = h.OwnerId,
                    Action = "update",
                    Changes = """{"value":{"before":30000,"after":{"min":25000,"unit_cost_vnd":9}}}"""
                },
                Row(order, orderId, "sales.orders", dayStart.AddHours(2),
                    """{"status":{"before":"pending","after":"confirmed"},"contact_phone":{"after":"0904999999"}}"""));
            await db.SaveChangesAsync();
        }

        async Task<CatalogPage<AdminOrderAuditEntry>> List(string query) =>
            (await h.Client.GetFromJsonAsync<CatalogPage<AdminOrderAuditEntry>>("/api/v1/admin/audit" + query))!;

        var all = await List("");
        Assert.Equal([order, setting, merge, before], all.Items.Select(x => x.Id));
        Assert.Equal([merge, before], (await List($"?entityType=crm.customers&entityId={customerId}")).Items.Select(x => x.Id));
        Assert.Equal([setting, merge], (await List($"?actorId={h.OwnerId}")).Items.Select(x => x.Id));
        Assert.Equal([before], (await List("?from=2026-12-01&to=2026-12-02")).Items.Select(x => x.Id));
        Assert.Equal([order, setting, merge], (await List("?from=2026-12-02")).Items.Select(x => x.Id));

        var mergeRow = all.Items.Single(x => x.Id == merge);
        Assert.Equal(h.OwnerId, mergeRow.ActorId);
        Assert.False(string.IsNullOrEmpty(mergeRow.ActorName));
        Assert.Contains(new AdminOrderAuditChange("merged_customer_id", null, mergedId.ToString("D")), mergeRow.Changes);
        Assert.Contains(new AdminOrderAuditChange("moved_orders_count", null, "3"), mergeRow.Changes);
        Assert.Contains(new AdminOrderAuditChange("reason", null, "[redacted]"), mergeRow.Changes);
        var settingRow = all.Items.Single(x => x.Id == setting);
        Assert.Equal("shipping.flat_fee_vnd", settingRow.EntityKey);
        Assert.Contains(new AdminOrderAuditChange("value.min", null, "25000"), settingRow.Changes);
        Assert.Contains(new AdminOrderAuditChange("contact_status", "active", "do_not_contact"), all.Items.Single(x => x.Id == before).Changes);

        using var response = await h.Client.GetAsync("/api/v1/admin/audit");
        Assert.True(response.Headers.CacheControl?.NoStore);
        var raw = await response.Content.ReadAsStringAsync();
        Assert.DoesNotContain("0904999999", raw, StringComparison.Ordinal);
        Assert.DoesNotContain("Marker", raw, StringComparison.Ordinal);
        Assert.DoesNotContain("contact_phone", raw, StringComparison.Ordinal);
    }

    [Fact]
    public async Task GeneralAuditNeedsAuditPermission()
    {
        await using var h = await P009Harness.CreateAsync(fixture);
        await h.LoginAsync();
        var sales = await CreateStaffAsync(h, "sales");
        await h.LoginAsync(sales, StaffNewPassword);
        using var denied = await h.Client.GetAsync("/api/v1/admin/audit");
        Assert.Equal(HttpStatusCode.Forbidden, denied.StatusCode);
    }

    [Fact]
    public async Task GeneralAuditHidesCostsAndModulesTheStaffMemberCannotRead()
    {
        await using var h = await P009Harness.CreateAsync(fixture);
        await h.LoginAsync();
        var sales = await CreateStaffAsync(h, "sales");
        var content = await CreateStaffAsync(h, "content");
        await h.ExecuteAsync("""
            INSERT INTO iam.role_claims (id, role_id, claim_type, claim_value)
            SELECT 99990 + row_number() OVER (ORDER BY name), id, 'permission', 'audit.read'
            FROM iam.roles WHERE name IN ('sales', 'content')
            """);
        var time = DateTime.UtcNow;
        var (order, shipment, customer, expense, campaign, stocktake) =
            (Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid());
        await using (var db = h.OwnerContext())
        {
            await db.AuditLogs.ExecuteDeleteAsync();
            db.AuditLogs.AddRange(
                Row(order, Guid.NewGuid(), "sales.orders", time, """{"total_vnd":{"after":200000}}"""),
                Row(shipment, Guid.NewGuid(), "sales.shipments", time.AddSeconds(-1),
                    """{"shipping_cost_vnd":{"before":41000,"after":42000},"cod_amount_vnd":{"after":500000}}"""),
                Row(customer, Guid.NewGuid(), "crm.customers", time.AddSeconds(-2), """{"lifetime_value_vnd":{"after":900000}}"""),
                Row(expense, Guid.NewGuid(), "finance.expenses", time.AddSeconds(-3), """{"amount_vnd":{"after":700000}}"""),
                Row(campaign, Guid.NewGuid(), "marketing.campaigns", time.AddSeconds(-4), """{"budget_vnd":{"after":800000}}"""),
                Row(stocktake, Guid.NewGuid(), "inventory.stocktakes", time.AddSeconds(-5),
                    """{"before":{"CountedQty":5},"after":{"CountedQty":7}}"""));
            await db.SaveChangesAsync();
        }

        // Signing in writes account records of its own, so only the rows above are compared.
        async Task<AdminOrderAuditEntry[]> List()
        {
            var page = (await h.Client.GetFromJsonAsync<CatalogPage<AdminOrderAuditEntry>>("/api/v1/admin/audit?pageSize=100"))!;
            Assert.Equal(page.Items.Count, page.TotalItems);
            return page.Items.Where(x => !x.EntityType.StartsWith("iam.", StringComparison.Ordinal)).ToArray();
        }

        var all = await List();
        Assert.Equal([order, shipment, customer, expense, campaign, stocktake], all.Select(x => x.Id));
        Assert.Contains(new AdminOrderAuditChange("shipping_cost_vnd", "41000", "42000"), all[1].Changes);
        Assert.Equal([new AdminOrderAuditChange("CountedQty", "5", "7")], all[5].Changes);

        await h.LoginAsync(sales, StaffNewPassword);
        var forSales = await List();
        Assert.Equal([order, shipment, customer, campaign, stocktake], forSales.Select(x => x.Id));
        Assert.Contains(new AdminOrderAuditChange("shipping_cost_vnd", "[redacted]", "[redacted]"), forSales[1].Changes);
        Assert.Contains(new AdminOrderAuditChange("cod_amount_vnd", null, "500000"), forSales[1].Changes);

        await h.LoginAsync(content, StaffNewPassword);
        var forContent = await List();
        Assert.Equal(stocktake, Assert.Single(forContent).Id);
        foreach (var entityType in new[] { "sales.orders", "sales.payments", "crm.customers", "finance.expenses", "marketing.campaigns" })
        {
            using var denied = await h.Client.GetAsync($"/api/v1/admin/audit?entityType={entityType}&entityId={Guid.NewGuid()}");
            Assert.Equal(HttpStatusCode.Forbidden, denied.StatusCode);
        }
    }

    private static AuditLog Row(Guid id, Guid entityId, string entityType, DateTime time, string changes,
        string actorType = "system", Guid? actorId = null) =>
        new() { Id = id, EntityId = entityId, EntityType = entityType, OccurredAt = time, ActorType = actorType, ActorId = actorId, Action = "update", Changes = changes };
}
