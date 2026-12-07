using System.Text.Json.Nodes;
using Microsoft.AspNetCore.OpenApi;
using Microsoft.OpenApi;
using TeaPremium.Application.Marketing;

namespace TeaPremium.Api.Marketing;

internal static class MarketingOpenApi
{
    private static readonly string[] Channels =
        ["zalo_personal", "zalo_oa", "facebook", "google_ads", "sms", "email", "offline", "other"];

    public static Task TransformAsync(OpenApiDocument document, OpenApiDocumentTransformerContext context, CancellationToken ct)
    {
        var schemas = document.Components?.Schemas;
        if (schemas is null)
        {
            return Task.CompletedTask;
        }

        if (schemas.TryGetValue(nameof(CreateTrackingLinkRequest), out var rawCreate)
            && rawCreate is OpenApiSchema createSchema
            && createSchema.Properties is not null)
        {
            createSchema.AdditionalPropertiesAllowed = false;
            createSchema.Required = new HashSet<string>(["targetPath"], StringComparer.Ordinal);
            ApplyChannelEnum(createSchema.Properties, "channel", nullable: true);
        }

        if (schemas.TryGetValue(nameof(UpdateTrackingLinkRequest), out var rawUpdate)
            && rawUpdate is OpenApiSchema updateSchema
            && updateSchema.Properties is not null)
        {
            updateSchema.AdditionalPropertiesAllowed = false;
            ApplyChannelEnum(updateSchema.Properties, "channel", nullable: true);
        }

        if (schemas.TryGetValue(nameof(TrackingLinkView), out var rawView)
            && rawView is OpenApiSchema viewSchema
            && viewSchema.Properties is not null)
        {
            viewSchema.AdditionalPropertiesAllowed = false;
            ApplyChannelEnum(viewSchema.Properties, "channel", nullable: true);
        }

        return Task.CompletedTask;
    }

    private static void ApplyChannelEnum(IDictionary<string, IOpenApiSchema> properties, string name, bool nullable)
    {
        if (!properties.TryGetValue(name, out var raw))
        {
            return;
        }

        var copy = (OpenApiSchema)raw.CreateShallowCopy();
        copy.Type = nullable ? JsonSchemaType.String | JsonSchemaType.Null : JsonSchemaType.String;
        copy.Enum = Channels.Select(c => (JsonNode)JsonValue.Create(c)!).ToList();
        if (nullable)
        {
            copy.Enum.Add(null!);
        }

        properties[name] = copy;
    }
}
