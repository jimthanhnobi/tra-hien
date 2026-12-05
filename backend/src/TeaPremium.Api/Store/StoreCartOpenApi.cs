using System.Text.Json.Nodes;
using Microsoft.AspNetCore.OpenApi;
using Microsoft.OpenApi;
using TeaPremium.Application.Cart;

namespace TeaPremium.Api.Store;

internal static class StoreCartOpenApi
{
    public static Task TransformAsync(OpenApiDocument document, OpenApiDocumentTransformerContext context, CancellationToken ct)
    {
        var schemas = document.Components!.Schemas!;
        if (schemas.TryGetValue(nameof(StoreCartItemView), out var cartItemSchema) && cartItemSchema.Properties is { } props)
        {
            props["availability"] = Strings("in_stock", "out_of_stock", "sold");
            props["unavailableReason"] = NullableStrings("variant_not_sellable", "out_of_stock");
        }

        return Task.CompletedTask;
    }

    private static OpenApiSchema Strings(params string[] values) => new()
    {
        Type = JsonSchemaType.String,
        Enum = values.Select(value => (JsonNode)JsonValue.Create(value)!).ToList()
    };

    private static OpenApiSchema NullableStrings(params string[] values) => new()
    {
        Type = JsonSchemaType.String | JsonSchemaType.Null,
        Enum = values.Select(value => (JsonNode)JsonValue.Create(value)!).ToList()
    };
}
