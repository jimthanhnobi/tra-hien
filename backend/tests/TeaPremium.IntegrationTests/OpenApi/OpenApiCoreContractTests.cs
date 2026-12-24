using System.Diagnostics;
using System.Net;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;

namespace TeaPremium.IntegrationTests.OpenApi;

public sealed class OpenApiCoreContractTests
{
    private static readonly string[] JsonTypes = ["array", "boolean", "null", "number", "object", "string"];

    [Fact]
    public async Task LiveOpenApiOperationsMatchCommittedSnapshotAndCoreInvariants()
    {
        using var live = await OpenApiContractFixture.GetDocumentAsync();
        using var committed = OpenApiContractFixture.GetCommittedDocument();
        var paths = live.RootElement.GetProperty("paths");
        var committedPaths = committed.RootElement.GetProperty("paths");

        var liveOps = OpenApiContractFixture.CollectOperations(paths);
        var committedOps = OpenApiContractFixture.CollectOperations(committedPaths);
        Assert.NotEmpty(liveOps);
        Assert.Equal(296, liveOps.Length);
        Assert.Equal(committedOps, liveOps);

        Assert.False(paths.TryGetProperty("/health/live", out _));
        Assert.False(paths.TryGetProperty("/health/ready", out _));
        Assert.True(paths.GetProperty("/api/v1/admin/audit").TryGetProperty("get", out _));
        Assert.True(paths.GetProperty("/api/v1/admin/system/outbox").TryGetProperty("get", out _));
        Assert.True(paths.GetProperty("/api/v1/admin/system/outbox/{id}/retry").TryGetProperty("post", out _));
        Assert.True(paths.GetProperty("/api/v1/admin/system/notifications").TryGetProperty("get", out _));

        string[] replayPaths =
        [
            "/api/v1/admin/cod-settlements",
            "/api/v1/admin/expenses/fixed/copy-from-month",
            "/api/v1/admin/inventory/adjustments",
            "/api/v1/admin/inventory/cost-corrections",
            "/api/v1/admin/orders",
            "/api/v1/admin/orders/{id}/payments",
            "/api/v1/admin/orders/{id}/refunds",
            "/api/v1/admin/orders/{id}/reorder",
            "/api/v1/admin/receipts/{id}/post",
            "/api/v1/admin/returns",
            "/api/v1/store/checkout/orders"
        ];
        var documentedReplayPaths = new List<string>();
        foreach (var endpoint in paths.EnumerateObject())
        {
            foreach (var operation in endpoint.Value.EnumerateObject())
            {
                if (!operation.Value.TryGetProperty("parameters", out var operationParameters)) continue;
                var modes = operationParameters.EnumerateArray().Where(p => p.GetProperty("name").GetString() == "Idempotency-Mode").ToArray();
                if (modes.Length == 0) continue;
                var mode = Assert.Single(modes);
                Assert.Equal("post", operation.Name);
                Assert.Equal("header", mode.GetProperty("in").GetString());
                Assert.False(mode.TryGetProperty("required", out var required) && required.GetBoolean());
                Assert.Equal("replay-only", Assert.Single(mode.GetProperty("schema").GetProperty("enum").EnumerateArray()).GetString());
                Assert.Contains("idempotency_reconciliation_required", operation.Value.GetProperty("responses").GetProperty("409")
                    .GetProperty("description").GetString());
                documentedReplayPaths.Add(endpoint.Name);
            }
        }
        Assert.Equal(replayPaths, documentedReplayPaths.Order(StringComparer.Ordinal));

        var schemas = live.RootElement.GetProperty("components").GetProperty("schemas");
        var csrfSchema = schemas.GetProperty("CsrfResponse");
        var csrfActor = csrfSchema.GetProperty("properties").GetProperty("actorId");
        Assert.Equal("uuid", csrfActor.GetProperty("format").GetString());
        Assert.Contains("actorId", csrfSchema.GetProperty("required").EnumerateArray().Select(x => x.GetString()));
    }

    [Fact]
    public async Task SettingsValuesAreExplicitRecursiveJsonForBothGetAndPut()
    {
        using var document = await OpenApiContractFixture.GetDocumentAsync();
        var schemas = document.RootElement.GetProperty("components").GetProperty("schemas");
        foreach (var name in new[] { "SettingsGroup", "UpdateSettingsRequest" })
        {
            var values = schemas.GetProperty(name).GetProperty("properties").GetProperty("values");
            Assert.Equal("object", values.GetProperty("type").GetString());
            Assert.Equal("#/components/schemas/SettingsJsonValue", values.GetProperty("additionalProperties").GetProperty("$ref").GetString());
        }
        var types = schemas.GetProperty("SettingsJsonValue").GetProperty("anyOf").EnumerateArray().ToArray();
        Assert.Equal(JsonTypes, types.Select(x => x.GetProperty("type").GetString()).Order().ToArray());
        Assert.Equal("#/components/schemas/SettingsJsonValue", types.Single(x => x.GetProperty("type").GetString() == "array").GetProperty("items").GetProperty("$ref").GetString());
        Assert.Equal("#/components/schemas/SettingsJsonValue", types.Single(x => x.GetProperty("type").GetString() == "object").GetProperty("additionalProperties").GetProperty("$ref").GetString());
    }

    [Fact]
    public async Task NormalApiStartupRetainsCommandLineHostOptions()
    {
        var start = new ProcessStartInfo("dotnet")
        {
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            UseShellExecute = false
        };
        foreach (var argument in new[] { typeof(Program).Assembly.Location, "--environment", "CI", "--urls", "http://127.0.0.1:0", "--ConnectionStrings:Default=" })
            start.ArgumentList.Add(argument);
        start.Environment["DOTNET_ENVIRONMENT"] = "Production";
        start.Environment["ASPNETCORE_ENVIRONMENT"] = "Production";
        start.Environment["ConnectionStrings__Default"] = "";
        start.Environment["Logging__LogLevel__Default"] = "Information";
        using var process = Process.Start(start)!;
        var stderr = process.StandardError.ReadToEndAsync();
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(30));
        try
        {
            string? address = null;
            while (await process.StandardOutput.ReadLineAsync(timeout.Token) is { } line)
            {
                using var log = JsonDocument.Parse(line);
                if (log.RootElement.GetProperty("Message").GetString() is { } message
                    && message.StartsWith("Now listening on: ", StringComparison.Ordinal))
                { address = message["Now listening on: ".Length..]; break; }
            }
            Assert.NotNull(address);
            using var client = new HttpClient { BaseAddress = new(address) };
            using var response = await client.GetAsync("/openapi/v1.json", timeout.Token);
            Assert.Equal(HttpStatusCode.OK, response.StatusCode); // Command-line CI wins only for ordinary API startup.
        }
        finally
        {
            if (!process.HasExited) process.Kill(entireProcessTree: true);
            await process.WaitForExitAsync(CancellationToken.None);
            _ = await stderr;
        }
    }

    [Theory]
    [InlineData("Development")]
    [InlineData("CI")]
    public async Task ContractIsGeneratedWithoutDatabase(string environment)
    {
        await using var factory = new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
            builder.UseEnvironment(environment).UseSetting("ConnectionStrings:Default", ""));
        using var client = factory.CreateClient();
        using var response = await client.GetAsync("/openapi/v1.json");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        using var document = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.StartsWith("3.1.", document.RootElement.GetProperty("openapi").GetString(), StringComparison.Ordinal);
        Assert.Equal(JsonValueKind.Object, document.RootElement.GetProperty("paths").ValueKind);
    }

    [Fact]
    public async Task ProductionDoesNotPublishContract()
    {
        await using var factory = new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
            builder.UseEnvironment("Production").UseSetting("ConnectionStrings:Default", ""));
        using var client = factory.CreateClient();
        using var response = await client.GetAsync("/openapi/v1.json");
        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
    }
}
