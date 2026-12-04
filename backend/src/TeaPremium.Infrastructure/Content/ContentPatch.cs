using System.Text.Json;
using System.Text.Json.Nodes;

namespace TeaPremium.Infrastructure.Content;

internal static class ContentPatch
{
    private static readonly JsonSerializerOptions Options = new(JsonSerializerDefaults.Web) { PropertyNameCaseInsensitive = false };

    internal static T? Read<T>(JsonElement body, T? previous) where T : class
    {
        if (body.ValueKind != JsonValueKind.Object) return null;
        HashSet<string> seen = new(StringComparer.Ordinal);
        try
        {
            var merged = previous is null ? new JsonObject() : JsonSerializer.SerializeToNode(previous, Options)!.AsObject();
            foreach (var field in body.EnumerateObject())
            {
                if (!seen.Add(field.Name)) return null;
                merged[field.Name] = JsonNode.Parse(field.Value.GetRawText());
            }
            return merged.Deserialize<T>(Options);
        }
        catch (JsonException) { return null; }
    }
}
