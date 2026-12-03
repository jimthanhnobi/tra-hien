using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Crm;
using TeaPremium.Application.Orders;
using static TeaPremium.IntegrationTests.AdminOrdersPricingSecurityAndBackfillTests;
using static TeaPremium.IntegrationTests.CustomersApiTests;
using static TeaPremium.IntegrationTests.PaymentRecordingAndIdempotencyTests;

namespace TeaPremium.IntegrationTests;

public sealed class AdminSearchPrivacyTests(PlatformDatabaseFixture fixture) : IClassFixture<PlatformDatabaseFixture>
{
    [Fact]
    public async Task OrderAndCustomerSearchUseBodyWithEquivalentFiltersAndDoNotLogOrEchoSearchValues()
    {
        var log = new ConcurrentQueue<string>();
        await using var h = await P009Harness.CreateAsync(fixture,
            services => services.AddSingleton<ILoggerProvider>(new CaptureProvider(log)));
        await SeedAdminLocationsAsync(h);
        await h.LoginAsync();

        const string name = "Marker Search Private";
        const string phone = "0904543217";
        const string orders = "/api/v1/admin/orders";
        const string customers = "/api/v1/admin/customers";
        var id = await CreateHttpCustomerAsync(h, name, phone);
        var variant = await SeedVariantOnlyAsync(h, isUniquePiece: false, onHand: 10, priceVnd: 500_000L, avgCostVnd: 200_000L, suffix: "search");
        using var create = await PostIdempotentJsonAsync(h.Client, orders, new
        {
            customerId = id,
            salesChannel = "phone",
            paymentMethod = "cod",
            lines = new[] { new { variantId = variant, quantity = 1 } },
            shipping = DefaultShipping()
        }, Guid.NewGuid().ToString("D"));
        Assert.Equal(HttpStatusCode.Created, create.StatusCode);
        log.Clear();

        using var orderSearch = await h.MutateAsync(HttpMethod.Post, orders + "/search",
            new { q = phone, status = "pending", customerId = id, page = 1, pageSize = 1 });
        using var orderList = await h.Client.GetAsync($"{orders}?status=pending&customerId={id}&page=1&pageSize=1");
        await AssertSameIdsAsync<AdminOrderListItemView>(orderList, orderSearch, item => item.Id);

        using var customerSearch = await h.MutateAsync(HttpMethod.Post, customers + "/search",
            new { q = "marker search private", group = "retail", pageSize = 1 });
        using var customerList = await h.Client.GetAsync(customers + "?group=retail&pageSize=1");
        await AssertSameIdsAsync<CustomerSummaryView>(customerList, customerSearch, item => item.Id);

        foreach (var root in new[] { orders, customers })
        {
            using var oldUrl = await h.Client.GetAsync(root + "?q=" + phone);
            using var queryOnPost = await h.MutateAsync(HttpMethod.Post, root + "/search?q=" + phone, new { q = name });
            using var missing = await h.MutateAsync(HttpMethod.Post, root + "/search", new { });
            using var blank = await h.MutateAsync(HttpMethod.Post, root + "/search", new { q = " " });
            using var extra = await h.MutateAsync(HttpMethod.Post, root + "/search", new { q = name, unexpected = phone });
            using var excessive = await h.MutateAsync(HttpMethod.Post, root + "/search", new { q = name + new string('x', 220) });
            using var withoutCsrf = await h.Client.PostAsJsonAsync(root + "/search", new { q = name });
            foreach (var rejected in new[] { oldUrl, queryOnPost, missing, blank, extra, excessive, withoutCsrf })
            {
                Assert.Equal(HttpStatusCode.BadRequest, rejected.StatusCode);
                var error = await rejected.Content.ReadAsStringAsync();
                Assert.DoesNotContain(phone, error, StringComparison.Ordinal);
                Assert.DoesNotContain(name, error, StringComparison.Ordinal);
            }
            using var anonymous = h.Factory.CreateClient(new WebApplicationFactoryClientOptions { BaseAddress = new Uri("https://localhost") });
            using var unauthenticated = await anonymous.PostAsJsonAsync(root + "/search", new { q = name });
            Assert.Equal(HttpStatusCode.Unauthorized, unauthenticated.StatusCode);
        }

        var contentEmail = await CreateStaffAsync(h, "content");
        await h.LoginAsync(contentEmail, StaffNewPassword);
        foreach (var root in new[] { orders, customers })
        {
            using var denied = await h.MutateAsync(HttpMethod.Post, root + "/search", new { q = name });
            Assert.Equal(HttpStatusCode.Forbidden, denied.StatusCode);
        }
        Assert.DoesNotContain(log, message => message.Contains(phone, StringComparison.Ordinal)
            || message.Contains(name, StringComparison.Ordinal)
            || message.Contains("marker search private", StringComparison.OrdinalIgnoreCase));
    }

    [Theory]
    [InlineData("orders")]
    [InlineData("customers")]
    public async Task GetRejectsAnyQBeforeStructuredBindingButAfterAuthorization(string resource)
    {
        var log = new ConcurrentQueue<string>();
        await using var h = await P009Harness.CreateAsync(fixture,
            services => services.AddSingleton<ILoggerProvider>(new CaptureProvider(log)));
        await h.LoginAsync();
        var root = "/api/v1/admin/" + resource;
        const string sensitive = "synthetic";
        log.Clear();

        foreach (var query in new[] { "?q=synthetic&page=abc", "?q=", "?q=&q=synthetic" })
        {
            using var response = await h.Client.GetAsync(root + query);
            Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
            Assert.True(response.Headers.CacheControl?.NoStore);
            Assert.Equal("application/problem+json", response.Content.Headers.ContentType?.MediaType);
            var raw = await response.Content.ReadAsStringAsync();
            Assert.DoesNotContain(sensitive, raw, StringComparison.OrdinalIgnoreCase);
            using var body = JsonDocument.Parse(raw);
            Assert.Equal("validation_failed", body.RootElement.GetProperty("code").GetString());
        }

        using var structured = await h.Client.GetAsync(root + "?page=1&pageSize=1");
        Assert.Equal(HttpStatusCode.OK, structured.StatusCode);
        using var malformed = await h.Client.GetAsync(root + "?page=abc");
        Assert.Equal(HttpStatusCode.BadRequest, malformed.StatusCode);

        using var anonymous = h.Factory.CreateClient(new WebApplicationFactoryClientOptions { BaseAddress = new Uri("https://localhost") });
        using var unauthenticated = await anonymous.GetAsync(root + "?q=synthetic&page=abc");
        Assert.Equal(HttpStatusCode.Unauthorized, unauthenticated.StatusCode);

        var contentEmail = await CreateStaffAsync(h, "content");
        await h.LoginAsync(contentEmail, StaffNewPassword);
        using var forbidden = await h.Client.GetAsync(root + "?q=synthetic&page=abc");
        Assert.Equal(HttpStatusCode.Forbidden, forbidden.StatusCode);
        Assert.DoesNotContain(log, message => message.Contains(sensitive, StringComparison.OrdinalIgnoreCase));
    }

    private static async Task AssertSameIdsAsync<T>(HttpResponseMessage list, HttpResponseMessage search, Func<T, Guid> id)
    {
        Assert.Equal(HttpStatusCode.OK, list.StatusCode);
        Assert.Equal(HttpStatusCode.OK, search.StatusCode);
        Assert.True(search.Headers.CacheControl?.NoStore);
        Assert.Empty(search.RequestMessage!.RequestUri!.Query);
        var listPage = (await list.Content.ReadFromJsonAsync<CatalogPage<T>>())!;
        var searchPage = (await search.Content.ReadFromJsonAsync<CatalogPage<T>>())!;
        Assert.Single(searchPage.Items);
        Assert.Equal(listPage.TotalItems, searchPage.TotalItems);
        Assert.Equal(listPage.Items.Select(id), searchPage.Items.Select(id));
    }

    private sealed class CaptureProvider(ConcurrentQueue<string> log) : ILoggerProvider
    {
        public ILogger CreateLogger(string categoryName) => new CaptureLogger(log);
        public void Dispose() { }
    }

    private sealed class CaptureLogger(ConcurrentQueue<string> log) : ILogger
    {
        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
        public bool IsEnabled(LogLevel logLevel) => true;
        public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception,
            Func<TState, Exception?, string> formatter) => log.Enqueue(formatter(state, exception));
    }
}
