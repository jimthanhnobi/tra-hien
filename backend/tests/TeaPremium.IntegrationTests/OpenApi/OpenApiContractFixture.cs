using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;

namespace TeaPremium.IntegrationTests.OpenApi;

internal static class OpenApiContractFixture
{
    private static readonly Lazy<Task<string>> CachedCiOpenApiJson = new(FetchCiOpenApiJsonAsync, LazyThreadSafetyMode.ExecutionAndPublication);

    public static async Task<JsonDocument> GetDocumentAsync() => JsonDocument.Parse(await CachedCiOpenApiJson.Value);

    public static JsonDocument GetCommittedDocument()
    {
        var path = FindRepoFile("packages", "api-client", "openapi.json");
        return JsonDocument.Parse(File.ReadAllText(path));
    }

    public static string[] CollectOperations(JsonElement paths)
    {
        var operations = new List<string>();
        foreach (var path in paths.EnumerateObject())
        {
            foreach (var operation in path.Value.EnumerateObject())
            {
                if (operation.Name is "get" or "post" or "patch" or "put" or "delete")
                    operations.Add($"{operation.Name.ToUpperInvariant()} {path.Name}");
            }
        }
        operations.Sort(StringComparer.Ordinal);
        return [.. operations];
    }

    public static void AssertOpenApiEnum(JsonElement schema, params string[] values)
    {
        Assert.Equal("string", schema.GetProperty("type").GetString());
        Assert.Equal(values, schema.GetProperty("enum").EnumerateArray().Select(value => value.GetString()));
    }

    public static void AssertPriceBandSchema(JsonElement schema)
    {
        Assert.Equal(["null", "string"], schema.GetProperty("type").EnumerateArray()
            .Select(value => value.GetString()).Order(StringComparer.Ordinal));
        Assert.Equal(new string?[] { "under_1m", "1m_3m", "3m_10m", "over_10m", null },
            schema.GetProperty("enum").EnumerateArray().Select(value => value.GetString()));
    }

    private static async Task<string> FetchCiOpenApiJsonAsync()
    {
        await using var factory = new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
            builder.UseEnvironment("CI").UseSetting("ConnectionStrings:Default", ""));
        using var client = factory.CreateClient();
        return await client.GetStringAsync("/openapi/v1.json");
    }

    private static string FindRepoFile(params string[] segments)
    {
        for (var dir = new DirectoryInfo(AppContext.BaseDirectory); dir is not null; dir = dir.Parent)
        {
            var candidate = Path.Combine([dir.FullName, .. segments]);
            if (File.Exists(candidate)) return candidate;
        }
        throw new FileNotFoundException($"Could not locate '{Path.Combine(segments)}' walking up from '{AppContext.BaseDirectory}'.");
    }
}
