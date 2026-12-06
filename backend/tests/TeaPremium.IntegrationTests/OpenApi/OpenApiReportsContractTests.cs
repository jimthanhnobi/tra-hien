namespace TeaPremium.IntegrationTests.OpenApi;

public sealed class OpenApiReportsContractTests
{
    [Fact]
    public async Task DashboardRouteAndSchemasEnforceNullGatingWithoutPiiOrCost()
    {
        using var document = await OpenApiContractFixture.GetDocumentAsync();
        var paths = document.RootElement.GetProperty("paths");
        var schemas = document.RootElement.GetProperty("components").GetProperty("schemas");

        Assert.True(paths.TryGetProperty("/api/v1/admin/dashboard", out var dashboardPath));
        var dashboardGet = Assert.Single(dashboardPath.EnumerateObject());
        Assert.Equal("get", dashboardGet.Name);
        var dashboardResponses = dashboardGet.Value.GetProperty("responses");
        Assert.Equal("#/components/schemas/DashboardView", dashboardResponses.GetProperty("200")
            .GetProperty("content").GetProperty("application/json").GetProperty("schema").GetProperty("$ref").GetString());
        Assert.True(dashboardResponses.TryGetProperty("401", out _));
        Assert.True(dashboardResponses.TryGetProperty("403", out _));

        // Dashboard schemas (P2-16 FR-FIN-08): explicit nullability for permission-gated sections & money fields, zero PII/cost/profit fields.
        var dashboardViewSchema = schemas.GetProperty("DashboardView");
        var dashboardViewProps = dashboardViewSchema.GetProperty("properties");
        var dashboardViewRequired = dashboardViewSchema.GetProperty("required").EnumerateArray().Select(x => x.GetString()).ToHashSet(StringComparer.Ordinal);
        foreach (var section in new[] { "orders", "payments", "inventory", "customerCare", "monthlyRevenue", "operations" })
        {
            Assert.Contains(section, dashboardViewRequired);
            var sectionProp = dashboardViewProps.GetProperty(section);
            Assert.True(sectionProp.TryGetProperty("oneOf", out var oneOf), $"DashboardView.{section} must be nullable via oneOf");
            Assert.Contains(oneOf.EnumerateArray(), branch => branch.TryGetProperty("type", out var t) && t.GetString() == "null");
        }
        var dashboardPaymentsProps = schemas.GetProperty("DashboardPaymentsSummary").GetProperty("properties");
        foreach (var moneyField in new[] { "unsettledCodAmountVnd", "awaitingBankTransferAmountVnd" })
        {
            var types = dashboardPaymentsProps.GetProperty(moneyField).GetProperty("type").EnumerateArray().Select(x => x.GetString()!).Order().ToArray();
            Assert.Equal(["integer", "null"], types);
        }
        foreach (var name in new[]
        {
            "DashboardView", "DashboardOrdersSummary", "DashboardPaymentsSummary", "DashboardInventorySummary",
            "DashboardCustomerCareSummary", "DashboardMonthlyRevenueSummary", "DashboardOperationsSummary"
        })
        {
            var props = schemas.GetProperty(name).GetProperty("properties");
            Assert.All(props.EnumerateObject(), prop =>
            {
                Assert.DoesNotContain("cost", prop.Name, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain("profit", prop.Name, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain("cogs", prop.Name, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain("phone", prop.Name, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain("email", prop.Name, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain("address", prop.Name, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain("password", prop.Name, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain("customerName", prop.Name, StringComparison.OrdinalIgnoreCase);
            });
        }
    }

    [Fact]
    public async Task ExpensesRoutesAndSchemasExposeNineChannelEnumRowVersionAndIdempotency()
    {
        using var document = await OpenApiContractFixture.GetDocumentAsync();
        var paths = document.RootElement.GetProperty("paths");
        var schemas = document.RootElement.GetProperty("components").GetProperty("schemas");

        Assert.True(paths.TryGetProperty("/api/v1/admin/expenses", out var collection));
        Assert.True(collection.TryGetProperty("get", out _));
        Assert.True(collection.TryGetProperty("post", out var createOp));
        Assert.Equal("#/components/schemas/ExpenseView", createOp.GetProperty("responses").GetProperty("201")
            .GetProperty("content").GetProperty("application/json").GetProperty("schema").GetProperty("$ref").GetString());

        Assert.True(paths.TryGetProperty("/api/v1/admin/expenses/{id}", out var item));
        Assert.True(item.TryGetProperty("get", out _));
        Assert.True(item.TryGetProperty("patch", out _));
        Assert.True(item.TryGetProperty("delete", out _));

        Assert.True(paths.TryGetProperty("/api/v1/admin/expenses/fixed/copy-from-month", out var copy));
        Assert.True(copy.TryGetProperty("post", out var copyPost));
        var copyParams = copyPost.GetProperty("parameters").EnumerateArray()
            .Select(p => p.GetProperty("name").GetString()).ToHashSet(StringComparer.Ordinal);
        Assert.Contains("X-CSRF-TOKEN", copyParams);
        Assert.Contains("Idempotency-Key", copyParams);
        Assert.Contains("Idempotency-Mode", copyParams);

        var expenseView = schemas.GetProperty("ExpenseView");
        var props = expenseView.GetProperty("properties");
        Assert.Equal("integer", props.GetProperty("amountVnd").GetProperty("type").GetString());
        var channelEnum = props.GetProperty("channel").GetProperty("enum").EnumerateArray()
            .Select(x => x.GetString()!).ToArray();
        Assert.Equal(
            ["web", "zalo_personal", "zalo_oa", "facebook", "google_ads", "sms", "email", "offline", "other"],
            channelEnum);
        var categoryEnum = props.GetProperty("category").GetProperty("enum").EnumerateArray()
            .Select(x => x.GetString()!).ToArray();
        Assert.Equal(
            ["marketing", "fixed", "packaging", "shipping_other", "payment_fee", "damage_other", "other"],
            categoryEnum);
        Assert.Contains("rowVersion", expenseView.GetProperty("required").EnumerateArray().Select(x => x.GetString()));

        // CopyFixedExpensesResult must remain free of free-text fields (stored in idempotency_keys).
        var copyResultProps = schemas.GetProperty("CopyFixedExpensesResult").GetProperty("properties");
        Assert.False(copyResultProps.TryGetProperty("description", out _));
        Assert.False(copyResultProps.TryGetProperty("subcategory", out _));
    }
}
