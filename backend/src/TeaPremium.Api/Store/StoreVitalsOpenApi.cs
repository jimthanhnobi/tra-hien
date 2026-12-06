using System.Text.Json.Nodes;
using Microsoft.AspNetCore.OpenApi;
using Microsoft.OpenApi;
using TeaPremium.Application.Vitals;

namespace TeaPremium.Api.Store;

internal static class StoreVitalsOpenApi
{
    public static Task TransformAsync(OpenApiDocument document, OpenApiDocumentTransformerContext context, CancellationToken ct)
    {
        var schemas = document.Components?.Schemas;
        if (schemas is null)
        {
            return Task.CompletedTask;
        }

        if (schemas.TryGetValue(nameof(StoreWebVitalRequest), out var raw)
            && raw is OpenApiSchema schema
            && schema.Properties is not null)
        {
            schema.AdditionalPropertiesAllowed = false;
            schema.Required = new HashSet<string>(["metric", "value", "path", "device"], StringComparer.Ordinal);

            SetEnum(schema, "metric", WebVitalsRules.AllowedMetrics);
            SetEnum(schema, "device", WebVitalsRules.AllowedDevices);

            if (schema.Properties.TryGetValue("path", out var pathProp))
            {
                var copy = (OpenApiSchema)pathProp.CreateShallowCopy();
                copy.Type = JsonSchemaType.String;
                schema.Properties["path"] = copy;
            }

            if (schema.Properties.TryGetValue("value", out var valueProp))
            {
                var copy = (OpenApiSchema)valueProp.CreateShallowCopy();
                copy.Type = JsonSchemaType.Number;
                copy.Pattern = null;
                schema.Properties["value"] = copy;
            }
        }

        return Task.CompletedTask;
    }

    private static void SetEnum(OpenApiSchema schema, string field, string[] values)
    {
        if (schema.Properties is null || !schema.Properties.TryGetValue(field, out var prop))
        {
            return;
        }

        var copy = (OpenApiSchema)prop.CreateShallowCopy();
        copy.Type = JsonSchemaType.String;
        copy.Enum = values.Select(v => (JsonNode)JsonValue.Create(v)!).ToList();
        schema.Properties[field] = copy;
    }
}
