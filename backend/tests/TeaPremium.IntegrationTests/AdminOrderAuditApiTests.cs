using System.Net;
using System.Net.Http.Json;
using Microsoft.AspNetCore.Mvc.Testing;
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
            $"/api/v1/admin/audit?entityType=crm.customers&entityId={orderId}",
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

    private static AuditLog Row(Guid id, Guid entityId, string entityType, DateTime time, string changes) =>
        new() { Id = id, EntityId = entityId, EntityType = entityType, OccurredAt = time, ActorType = "system", Action = "update", Changes = changes };
}
