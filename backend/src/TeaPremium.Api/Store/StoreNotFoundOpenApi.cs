using Microsoft.AspNetCore.OpenApi;
using Microsoft.OpenApi;

namespace TeaPremium.Api.Store;

internal static class StoreNotFoundOpenApi
{
    public static Task TransformAsync(OpenApiDocument document, OpenApiDocumentTransformerContext context, CancellationToken ct)
    {
        var schemas = document.Components?.Schemas;
        if (schemas is null)
        {
            return Task.CompletedTask;
        }

        if (schemas.TryGetValue(nameof(StoreNotFoundRequest), out var raw)
            && raw is OpenApiSchema schema
            && schema.Properties is not null)
        {
            schema.AdditionalPropertiesAllowed = false;
            schema.Required = new HashSet<string>(["path"], StringComparer.Ordinal);

            if (schema.Properties.TryGetValue("path", out var pathProp))
            {
                var copy = (OpenApiSchema)pathProp.CreateShallowCopy();
                copy.Type = JsonSchemaType.String;
                schema.Properties["path"] = copy;
            }
        }

        return Task.CompletedTask;
    }
}
