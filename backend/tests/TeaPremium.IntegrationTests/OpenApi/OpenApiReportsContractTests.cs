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

    [Fact]
    public async Task PnlReportRouteAndSchemasEnforceSignedIntegersCompletenessAndZeroPii()
    {
        using var document = await OpenApiContractFixture.GetDocumentAsync();
        var paths = document.RootElement.GetProperty("paths");
        var schemas = document.RootElement.GetProperty("components").GetProperty("schemas");

        Assert.True(paths.TryGetProperty("/api/v1/admin/reports/pnl", out var pnlPath));
        var pnlGet = Assert.Single(pnlPath.EnumerateObject());
        Assert.Equal("get", pnlGet.Name);

        var queryParams = pnlGet.Value.GetProperty("parameters").EnumerateArray()
            .Select(p => p.GetProperty("name").GetString()).ToHashSet(StringComparer.Ordinal);
        Assert.Contains("from", queryParams);
        Assert.Contains("to", queryParams);
        Assert.Contains("includeBackfilled", queryParams);

        var responses = pnlGet.Value.GetProperty("responses");
        Assert.Equal("#/components/schemas/PnlReportView", responses.GetProperty("200")
            .GetProperty("content").GetProperty("application/json").GetProperty("schema").GetProperty("$ref").GetString());
        Assert.True(responses.TryGetProperty("400", out _));
        Assert.True(responses.TryGetProperty("401", out _));
        Assert.True(responses.TryGetProperty("403", out _));

        var pnlSchema = schemas.GetProperty("PnlReportView");
        var pnlProps = pnlSchema.GetProperty("properties");
        var pnlRequired = pnlSchema.GetProperty("required").EnumerateArray().Select(x => x.GetString()).ToHashSet(StringComparer.Ordinal);
        foreach (var intField in new[]
        {
            "deliveredOrdersCount", "grossMerchandiseVnd", "shippingFeeRevenueVnd", "refundsVnd", "netRevenueVnd",
            "soldCogsVnd", "returnRestockCogsVnd", "cogsVnd", "grossProfitVnd", "operatingCostVnd",
            "contributionMargin1Vnd", "marketingExpenseVnd", "contributionMargin2Vnd", "fixedAndOtherExpenseVnd", "netProfitVnd"
        })
        {
            Assert.Contains(intField, pnlRequired);
            Assert.Equal("integer", pnlProps.GetProperty(intField).GetProperty("type").GetString());
        }

        var breakdownSchema = schemas.GetProperty("PnlOperatingCostBreakdownView");
        var breakdownProps = breakdownSchema.GetProperty("properties");
        foreach (var field in new[]
        {
            "shipmentShippingCostVnd", "shipmentReturnCostVnd", "codSettlementFeesVnd",
            "replacementOutCostVnd", "replacementReturnedCostVnd", "damageMovementCostVnd",
            "adjustmentStocktakeNetCostVnd", "lostShipmentNetCostVnd", "costCorrectionNetVnd", "operatingExpensesVnd"
        })
        {
            Assert.Equal("integer", breakdownProps.GetProperty(field).GetProperty("type").GetString());
        }

        var completenessSchema = schemas.GetProperty("FinanceCompletenessView");
        var completenessProps = completenessSchema.GetProperty("properties");
        var completenessRequired = completenessSchema.GetProperty("required").EnumerateArray().Select(x => x.GetString()).ToHashSet(StringComparer.Ordinal);
        Assert.Contains("isComplete", completenessRequired);
        Assert.Contains("warningMessage", completenessRequired);
        Assert.Contains("warnings", completenessRequired);
        var warningTypes = completenessProps.GetProperty("warningMessage").GetProperty("type").EnumerateArray()
            .Select(x => x.GetString()!).Order().ToArray();
        Assert.Equal(["null", "string"], warningTypes);
        foreach (var countField in new[]
        {
            "missingOrderLineCostCount", "missingMovementCostCount", "missingShippingCostCount",
            "unsettledCodOrdersCount", "staleShippingOrdersCount", "unreturnedFailedShipmentsCount"
        })
        {
            Assert.Contains(countField, completenessRequired);
            Assert.Equal("integer", completenessProps.GetProperty(countField).GetProperty("type").GetString());
        }

        foreach (var schemaName in new[] { "PnlReportView", "PnlOperatingCostBreakdownView", "FinanceCompletenessView" })
        {
            var props = schemas.GetProperty(schemaName).GetProperty("properties");
            Assert.All(props.EnumerateObject(), prop =>
            {
                Assert.DoesNotContain("phone", prop.Name, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain("email", prop.Name, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain("address", prop.Name, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain("password", prop.Name, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain("customerName", prop.Name, StringComparison.OrdinalIgnoreCase);
            });
        }
    }

    [Fact]
    public async Task ChannelsReportRouteAndSchemasEnforceByEnumProfitAfterMarketingAndZeroPii()
    {
        using var document = await OpenApiContractFixture.GetDocumentAsync();
        var paths = document.RootElement.GetProperty("paths");
        var schemas = document.RootElement.GetProperty("components").GetProperty("schemas");

        Assert.True(paths.TryGetProperty("/api/v1/admin/reports/channels", out var channelsPath));
        var channelsGet = Assert.Single(channelsPath.EnumerateObject());
        Assert.Equal("get", channelsGet.Name);

        var queryParams = channelsGet.Value.GetProperty("parameters").EnumerateArray().ToArray();
        var paramNames = queryParams.Select(p => p.GetProperty("name").GetString()).ToHashSet(StringComparer.Ordinal);
        Assert.Contains("from", paramNames);
        Assert.Contains("to", paramNames);
        Assert.Contains("by", paramNames);
        Assert.Contains("includeBackfilled", paramNames);

        var byParam = queryParams.Single(p => p.GetProperty("name").GetString() == "by");
        Assert.True(byParam.GetProperty("required").GetBoolean());
        var byEnum = byParam.GetProperty("schema").GetProperty("enum").EnumerateArray()
            .Select(x => x.GetString()!).ToArray();
        Assert.Equal(["sales_channel", "acquisition_source"], byEnum);

        var responses = channelsGet.Value.GetProperty("responses");
        Assert.Equal("#/components/schemas/ChannelReportView", responses.GetProperty("200")
            .GetProperty("content").GetProperty("application/json").GetProperty("schema").GetProperty("$ref").GetString());
        Assert.True(responses.TryGetProperty("400", out _));
        Assert.True(responses.TryGetProperty("401", out _));
        Assert.True(responses.TryGetProperty("403", out _));

        var viewSchema = schemas.GetProperty("ChannelReportView");
        var viewProps = viewSchema.GetProperty("properties");
        Assert.Equal("integer", viewProps.GetProperty("unmappedMarketingVnd").GetProperty("type").GetString());
        var viewByEnum = viewProps.GetProperty("by").GetProperty("enum").EnumerateArray()
            .Select(x => x.GetString()!).ToArray();
        Assert.Equal(["sales_channel", "acquisition_source"], viewByEnum);

        var rowProps = schemas.GetProperty("ChannelReportRowView").GetProperty("properties");
        foreach (var intField in new[]
        {
            "deliveredOrdersCount", "grossMerchandiseVnd", "shippingFeeRevenueVnd", "refundsVnd", "netRevenueVnd",
            "soldCogsVnd", "returnRestockCogsVnd", "cogsVnd", "grossProfitVnd", "marketingExpenseVnd", "profitAfterMarketingVnd"
        })
        {
            Assert.Equal("integer", rowProps.GetProperty(intField).GetProperty("type").GetString());
        }

        var unmappedProps = schemas.GetProperty("UnmappedMarketingItemView").GetProperty("properties");
        var unmappedChannelTypes = unmappedProps.GetProperty("channel").GetProperty("type").EnumerateArray()
            .Select(x => x.GetString()!).Order().ToArray();
        Assert.Equal(["null", "string"], unmappedChannelTypes);
        Assert.Equal("integer", unmappedProps.GetProperty("marketingExpenseVnd").GetProperty("type").GetString());

        // GAP-P4-02: never name any field CM2 / contributionMargin2, and zero PII across all channel schemas.
        foreach (var schemaName in new[] { "ChannelReportView", "ChannelReportRowView", "UnmappedMarketingItemView", "ChannelReportTotalsView" })
        {
            var props = schemas.GetProperty(schemaName).GetProperty("properties");
            Assert.All(props.EnumerateObject(), prop =>
            {
                Assert.DoesNotContain("cm2", prop.Name, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain("contributionMargin", prop.Name, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain("phone", prop.Name, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain("email", prop.Name, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain("address", prop.Name, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain("password", prop.Name, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain("customerName", prop.Name, StringComparison.OrdinalIgnoreCase);
            });
        }
    }

    [Fact]
    public async Task CashflowReportRouteAndSchemasEnforceSignedIntegersNoCostAndZeroPii()
    {
        using var document = await OpenApiContractFixture.GetDocumentAsync();
        var paths = document.RootElement.GetProperty("paths");
        var schemas = document.RootElement.GetProperty("components").GetProperty("schemas");

        Assert.True(paths.TryGetProperty("/api/v1/admin/reports/cashflow", out var cashflowPath));
        var cashflowGet = Assert.Single(cashflowPath.EnumerateObject());
        Assert.Equal("get", cashflowGet.Name);

        var queryParams = cashflowGet.Value.GetProperty("parameters").EnumerateArray()
            .Select(p => p.GetProperty("name").GetString()).ToHashSet(StringComparer.Ordinal);
        Assert.Contains("from", queryParams);
        Assert.Contains("to", queryParams);

        var responses = cashflowGet.Value.GetProperty("responses");
        Assert.Equal("#/components/schemas/CashflowReportView", responses.GetProperty("200")
            .GetProperty("content").GetProperty("application/json").GetProperty("schema").GetProperty("$ref").GetString());
        Assert.True(responses.TryGetProperty("400", out _));
        Assert.True(responses.TryGetProperty("401", out _));
        Assert.True(responses.TryGetProperty("403", out _));

        var viewSchema = schemas.GetProperty("CashflowReportView");
        var viewProps = viewSchema.GetProperty("properties");
        var viewRequired = viewSchema.GetProperty("required").EnumerateArray().Select(x => x.GetString()).ToHashSet(StringComparer.Ordinal);
        foreach (var intField in new[]
        {
            "bankTransferInflowVnd", "bankTransferPaymentsCount", "cashInflowVnd", "cashPaymentsCount",
            "codSettlementGrossVnd", "codSettlementFeeVnd", "codSettlementNetReceivedVnd", "codSettlementsCount",
            "totalCashInflowVnd", "totalCashOutflowVnd", "netCashflowVnd",
            "pendingCodAmountVnd", "pendingCodPaymentsCount", "expensesInPeriodVnd"
        })
        {
            Assert.Contains(intField, viewRequired);
            Assert.Equal("integer", viewProps.GetProperty(intField).GetProperty("type").GetString());
        }

        var refundProps = schemas.GetProperty("CashflowRefundBreakdownView").GetProperty("properties");
        foreach (var intField in new[]
        {
            "bankTransferVnd", "cashVnd", "overpaymentVnd", "returnVnd", "cancellationVnd", "adjustmentVnd", "refundsCount"
        })
        {
            Assert.Equal("integer", refundProps.GetProperty(intField).GetProperty("type").GetString());
        }

        // GAP-P4-07: cashflow requires only finance.read -> zero COGS/cost/profit fields and zero PII.
        foreach (var schemaName in new[] { "CashflowReportView", "CashflowRefundBreakdownView" })
        {
            var props = schemas.GetProperty(schemaName).GetProperty("properties");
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
    public async Task ProductsReportRouteAndSchemasEnforceGroupBySortByEnumsCompletenessAndZeroPii()
    {
        using var document = await OpenApiContractFixture.GetDocumentAsync();
        var paths = document.RootElement.GetProperty("paths");
        var schemas = document.RootElement.GetProperty("components").GetProperty("schemas");

        Assert.True(paths.TryGetProperty("/api/v1/admin/reports/products", out var productsPath));
        var productsGet = Assert.Single(productsPath.EnumerateObject());
        Assert.Equal("get", productsGet.Name);

        var queryParams = productsGet.Value.GetProperty("parameters").EnumerateArray().ToArray();
        var paramNames = queryParams.Select(p => p.GetProperty("name").GetString()).ToHashSet(StringComparer.Ordinal);
        foreach (var expected in new[] { "from", "to", "groupBy", "sortBy", "includeBackfilled", "page", "pageSize" })
            Assert.Contains(expected, paramNames);

        var groupByParam = queryParams.Single(p => p.GetProperty("name").GetString() == "groupBy");
        var groupByEnum = groupByParam.GetProperty("schema").GetProperty("enum").EnumerateArray().Select(x => x.GetString()!).ToArray();
        Assert.Equal(["product", "type", "material", "artisan"], groupByEnum);

        var sortByParam = queryParams.Single(p => p.GetProperty("name").GetString() == "sortBy");
        var sortByEnum = sortByParam.GetProperty("schema").GetProperty("enum").EnumerateArray().Select(x => x.GetString()!).ToArray();
        Assert.Equal(["revenue", "quantity", "profit"], sortByEnum);

        var responses = productsGet.Value.GetProperty("responses");
        Assert.Equal("#/components/schemas/ProductReportView", responses.GetProperty("200")
            .GetProperty("content").GetProperty("application/json").GetProperty("schema").GetProperty("$ref").GetString());
        Assert.True(responses.TryGetProperty("400", out _));
        Assert.True(responses.TryGetProperty("401", out _));
        Assert.True(responses.TryGetProperty("403", out _));

        var rowProps = schemas.GetProperty("ProductReportRowView").GetProperty("properties");
        var groupIdTypes = rowProps.GetProperty("groupId").GetProperty("type").EnumerateArray().Select(x => x.GetString()!).Order().ToArray();
        Assert.Equal(["null", "string"], groupIdTypes);
        foreach (var intField in new[]
        {
            "ordersCount", "quantitySold", "grossLineTotalVnd", "allocatedDiscountVnd",
            "lineNetRevenueVnd", "soldCogsVnd", "lineGrossProfitVnd", "missingCostLinesCount"
        })
        {
            Assert.Equal("integer", rowProps.GetProperty(intField).GetProperty("type").GetString());
        }

        var totalsProps = schemas.GetProperty("ProductReportTotalsView").GetProperty("properties");
        foreach (var intField in new[]
        {
            "deliveredOrdersCount", "quantitySold", "grossLineTotalVnd", "allocatedDiscountVnd",
            "lineNetRevenueVnd", "soldCogsVnd", "lineGrossProfitVnd", "missingCostLinesCount"
        })
        {
            Assert.Equal("integer", totalsProps.GetProperty(intField).GetProperty("type").GetString());
        }

        foreach (var schemaName in new[] { "ProductReportView", "ProductReportRowView", "ProductReportTotalsView" })
        {
            var props = schemas.GetProperty(schemaName).GetProperty("properties");
            Assert.All(props.EnumerateObject(), prop =>
            {
                Assert.DoesNotContain("phone", prop.Name, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain("email", prop.Name, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain("address", prop.Name, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain("password", prop.Name, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain("customerName", prop.Name, StringComparison.OrdinalIgnoreCase);
            });
        }
    }

    [Fact]
    public async Task SlowStockReportRouteAndSchemasEnforceDaysParamNullableCostsAndZeroPii()
    {
        using var document = await OpenApiContractFixture.GetDocumentAsync();
        var paths = document.RootElement.GetProperty("paths");
        var schemas = document.RootElement.GetProperty("components").GetProperty("schemas");

        Assert.True(paths.TryGetProperty("/api/v1/admin/reports/slow-stock", out var slowPath));
        var slowGet = Assert.Single(slowPath.EnumerateObject());
        Assert.Equal("get", slowGet.Name);

        var queryParams = slowGet.Value.GetProperty("parameters").EnumerateArray()
            .Select(p => p.GetProperty("name").GetString()).ToHashSet(StringComparer.Ordinal);
        Assert.Contains("days", queryParams);
        Assert.Contains("page", queryParams);
        Assert.Contains("pageSize", queryParams);

        var responses = slowGet.Value.GetProperty("responses");
        Assert.Equal("#/components/schemas/SlowStockReportView", responses.GetProperty("200")
            .GetProperty("content").GetProperty("application/json").GetProperty("schema").GetProperty("$ref").GetString());
        Assert.True(responses.TryGetProperty("400", out _));
        Assert.True(responses.TryGetProperty("401", out _));
        Assert.True(responses.TryGetProperty("403", out _));

        var viewProps = schemas.GetProperty("SlowStockReportView").GetProperty("properties");
        foreach (var intField in new[] { "daysThreshold", "page", "pageSize", "totalItems", "totalOnHandQuantity", "inventoryValueVnd", "missingAvgCostCount" })
            Assert.Equal("integer", viewProps.GetProperty(intField).GetProperty("type").GetString());

        var itemProps = schemas.GetProperty("SlowStockItemView").GetProperty("properties");
        foreach (var nullableInt in new[] { "avgCostVnd", "inventoryValueVnd" })
        {
            var types = itemProps.GetProperty(nullableInt).GetProperty("type").EnumerateArray().Select(x => x.GetString()!).Order().ToArray();
            Assert.Equal(["integer", "null"], types);
        }

        foreach (var schemaName in new[] { "SlowStockReportView", "SlowStockItemView" })
        {
            var props = schemas.GetProperty(schemaName).GetProperty("properties");
            Assert.All(props.EnumerateObject(), prop =>
            {
                Assert.DoesNotContain("phone", prop.Name, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain("email", prop.Name, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain("address", prop.Name, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain("password", prop.Name, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain("customerName", prop.Name, StringComparison.OrdinalIgnoreCase);
            });
        }
    }

    [Fact]
    public async Task CustomersReportRouteAndSchemasEnforceZeroCostZeroProfitAndZeroPii()
    {
        using var document = await OpenApiContractFixture.GetDocumentAsync();
        var paths = document.RootElement.GetProperty("paths");
        var schemas = document.RootElement.GetProperty("components").GetProperty("schemas");

        Assert.True(paths.TryGetProperty("/api/v1/admin/reports/customers", out var custPath));
        var custGet = Assert.Single(custPath.EnumerateObject());
        Assert.Equal("get", custGet.Name);

        var queryParams = custGet.Value.GetProperty("parameters").EnumerateArray()
            .Select(p => p.GetProperty("name").GetString()).ToHashSet(StringComparer.Ordinal);
        Assert.Contains("from", queryParams);
        Assert.Contains("to", queryParams);
        Assert.Contains("includeBackfilled", queryParams);

        var responses = custGet.Value.GetProperty("responses");
        Assert.Equal("#/components/schemas/CustomerReportView", responses.GetProperty("200")
            .GetProperty("content").GetProperty("application/json").GetProperty("schema").GetProperty("$ref").GetString());
        Assert.True(responses.TryGetProperty("400", out _));
        Assert.True(responses.TryGetProperty("401", out _));
        Assert.True(responses.TryGetProperty("403", out _));

        var viewSchema = schemas.GetProperty("CustomerReportView");
        var viewProps = viewSchema.GetProperty("properties");
        var viewRequired = viewSchema.GetProperty("required").EnumerateArray().Select(x => x.GetString()).ToHashSet(StringComparer.Ordinal);
        foreach (var intField in new[]
        {
            "deliveredOrdersCount", "grossMerchandiseVnd", "averageOrderValueVnd",
            "activeCustomersCount", "newCustomersCount", "returningCustomersCount",
            "newCustomerOrdersCount", "returningCustomerOrdersCount",
            "newCustomerGrossMerchandiseVnd", "returningCustomerGrossMerchandiseVnd",
            "customersWithPurchasesCount", "repeatCustomersCount"
        })
        {
            Assert.Contains(intField, viewRequired);
            Assert.Equal("integer", viewProps.GetProperty(intField).GetProperty("type").GetString());
        }

        Assert.Contains("repeatPurchaseRatePercent", viewRequired);
        Assert.Equal("number", viewProps.GetProperty("repeatPurchaseRatePercent").GetProperty("type").GetString());

        // GAP-P4-07 & GAP-P4-09: /customers requires finance.read only -> zero COGS/cost/profit and strictly zero PII!
        Assert.All(viewProps.EnumerateObject(), prop =>
        {
            Assert.DoesNotContain("cost", prop.Name, StringComparison.OrdinalIgnoreCase);
            Assert.DoesNotContain("profit", prop.Name, StringComparison.OrdinalIgnoreCase);
            Assert.DoesNotContain("cogs", prop.Name, StringComparison.OrdinalIgnoreCase);
            Assert.DoesNotContain("phone", prop.Name, StringComparison.OrdinalIgnoreCase);
            Assert.DoesNotContain("email", prop.Name, StringComparison.OrdinalIgnoreCase);
            Assert.DoesNotContain("address", prop.Name, StringComparison.OrdinalIgnoreCase);
            Assert.DoesNotContain("password", prop.Name, StringComparison.OrdinalIgnoreCase);
            Assert.DoesNotContain("customerName", prop.Name, StringComparison.OrdinalIgnoreCase);
            Assert.DoesNotContain("fullName", prop.Name, StringComparison.OrdinalIgnoreCase);
            Assert.DoesNotContain("zalo", prop.Name, StringComparison.OrdinalIgnoreCase);
            Assert.DoesNotContain("customerId", prop.Name, StringComparison.OrdinalIgnoreCase);
        });
    }

    [Fact]
    public async Task RevenueExportRouteEnforcesYearMonthParamsBinaryMediaTypeAndErrors()
    {
        using var document = await OpenApiContractFixture.GetDocumentAsync();
        var paths = document.RootElement.GetProperty("paths");

        Assert.True(paths.TryGetProperty("/api/v1/admin/reports/revenue-export", out var exportPath));
        var exportGet = Assert.Single(exportPath.EnumerateObject());
        Assert.Equal("get", exportGet.Name);

        var queryParams = exportGet.Value.GetProperty("parameters").EnumerateArray().ToArray();
        var yearParam = queryParams.Single(p => p.GetProperty("name").GetString() == "year");
        Assert.True(yearParam.GetProperty("required").GetBoolean());
        Assert.Equal("integer", yearParam.GetProperty("schema").GetProperty("type").GetString());
        Assert.Equal("int32", yearParam.GetProperty("schema").GetProperty("format").GetString());

        var monthParam = queryParams.Single(p => p.GetProperty("name").GetString() == "month");
        Assert.False(monthParam.TryGetProperty("required", out var monthReq) && monthReq.GetBoolean());
        Assert.Equal("integer", monthParam.GetProperty("schema").GetProperty("type").GetString());
        Assert.Equal("int32", monthParam.GetProperty("schema").GetProperty("format").GetString());

        var backfillParam = queryParams.Single(p => p.GetProperty("name").GetString() == "includeBackfilled");
        Assert.False(backfillParam.TryGetProperty("required", out var bfReq) && bfReq.GetBoolean());
        Assert.Equal("boolean", backfillParam.GetProperty("schema").GetProperty("type").GetString());

        var responses = exportGet.Value.GetProperty("responses");
        var xlsxSchema = responses.GetProperty("200")
            .GetProperty("content")
            .GetProperty("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
            .GetProperty("schema");
        Assert.Equal("string", xlsxSchema.GetProperty("type").GetString());
        Assert.Equal("binary", xlsxSchema.GetProperty("format").GetString());

        Assert.True(responses.TryGetProperty("400", out _));
        Assert.True(responses.TryGetProperty("401", out _));
        Assert.True(responses.TryGetProperty("403", out _));
        Assert.True(responses.TryGetProperty("422", out _));
    }
}
