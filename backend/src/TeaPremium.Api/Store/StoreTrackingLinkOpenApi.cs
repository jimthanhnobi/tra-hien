using Microsoft.AspNetCore.OpenApi;
using Microsoft.OpenApi;

namespace TeaPremium.Api.Store;

internal static class StoreTrackingLinkOpenApi
{
    public static Task TransformAsync(OpenApiDocument document, OpenApiDocumentTransformerContext context, CancellationToken ct)
    {
        var schemas = document.Components?.Schemas;
        if (schemas is null)
        {
            return Task.CompletedTask;
        }

        if (schemas.TryGetValue(nameof(StoreLinkClickRequest), out var rawReq)
            && rawReq is OpenApiSchema reqSchema)
        {
            reqSchema.AdditionalPropertiesAllowed = false;
        }

        if (schemas.TryGetValue(nameof(StoreLinkClickResponse), out var rawRes)
            && rawRes is OpenApiSchema resSchema
            && resSchema.Properties is not null)
        {
            resSchema.AdditionalPropertiesAllowed = false;
            resSchema.Required = new HashSet<string>(["targetPath", "setAttribution"], StringComparer.Ordinal);
        }

        return Task.CompletedTask;
    }
}
