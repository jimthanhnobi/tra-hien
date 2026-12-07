using Microsoft.AspNetCore.OpenApi;
using Microsoft.OpenApi;

namespace TeaPremium.Api.Catalog;

internal static class ProductReviewOpenApi
{
    public static Task TransformAsync(OpenApiDocument document, OpenApiDocumentTransformerContext context, CancellationToken ct)
    {
        var schemas = document.Components?.Schemas;
        if (schemas is null)
        {
            return Task.CompletedTask;
        }

        foreach (var name in new[]
        {
            nameof(CreateReviewUploadIntentRequest),
            nameof(CompleteReviewUploadIntentRequest),
            nameof(SubmitProductReviewRequest),
            nameof(RejectProductReviewRequest)
        })
        {
            if (schemas.TryGetValue(name, out var raw) && raw is OpenApiSchema schema)
            {
                schema.AdditionalPropertiesAllowed = false;
            }
        }

        return Task.CompletedTask;
    }
}
