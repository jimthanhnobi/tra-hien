using System.Globalization;
using Microsoft.OpenApi;
using TeaPremium.Api.Iam;
using TeaPremium.Api.Middleware;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Results;
using TeaPremium.Application.Time;
using TeaPremium.Domain.Finance;
using TeaPremium.Domain.Marketing;
using TeaPremium.Infrastructure.Notifications;

namespace TeaPremium.Api.Catalog;

/// <param name="Lines">1 to 500 lines as pasted: SKU, product name (with or without variant name), or label address.</param>
public sealed record VariantLookupRequest(string[] Lines);
/// <param name="ProductIds">Every active variant of these products.</param>
/// <param name="VariantIds">These variants, whatever their status.</param>
public sealed record ProductLabelRequest(Guid[]? ProductIds = null, Guid[]? VariantIds = null);

/// <param name="ProductIds">1 to 500 products; every variant of them becomes a row.</param>
public sealed record ProductExportRequest(Guid[] ProductIds);

public static class VariantCodeEndpoints
{
    public const int MaxLabelIds = 500;
    public const int MaxLabels = 2000;

    public static void MapVariantCodes(this IEndpointRouteBuilder endpoints)
    {
        endpoints.MapGet("/api/v1/store/qr/{code}", async (string code, HttpContext http, IVariantCodes codes, CancellationToken ct) =>
        {
            http.Response.Headers.CacheControl = "no-store";
            return ProductQrCode.TryDecode(code, out var id) && await codes.StoreTargetAsync(id, ct) is { } target
                ? Results.Ok(target)
                : new Error("not_found", "Không tìm thấy nội dung.", ErrorType.NotFound).ToProblem(http);
        }).WithTags("Store catalog").AllowAnonymous()
            .WithDescription("Product page behind a printed label (BR-CAT-16). Unknown codes and products never published give the same 404.")
            .Produces<StoreQrTarget>().ProducesProblem(404);

        endpoints.MapPost("/api/v1/admin/inventory/lookup", async (VariantLookupRequest request, HttpContext http, IVariantCodes codes, CancellationToken ct) =>
            request.Lines is not { Length: > 0 and <= VariantMatcher.MaxLines } lines || lines.Any(x => x is null || x.Length > VariantMatcher.MaxLineLength)
                ? ProductRules.Bad("lines").ToProblem(http)
                : Results.Ok(await codes.LookupAsync(lines, Quantities(http), ct)))
            .WithTags("Inventory").RequireAuthorization(AdminSecurity.Ready, "inventory.read")
            .WithDescription("Finds the variant meant by each pasted or scanned line (BR-INV-17); reads only. Answers keep the order of the lines. Stock numbers require inventory.write.")
            .Produces<VariantLookupResult>().ProducesProblem(400).ProducesProblem(401).ProducesProblem(403);

        endpoints.MapPost("/api/v1/admin/products/labels", async (ProductLabelRequest request, HttpContext http, IVariantCodes codes,
            NotificationOptions options, IHostEnvironment environment, CancellationToken ct) =>
        {
            var (products, variants) = (Ids(request.ProductIds), Ids(request.VariantIds));
            if (products.Length + variants.Length is 0 or > MaxLabelIds) return ProductRules.Bad("productIds").ToProblem(http);
            var (store, test) = Store(options, environment);
            var (labels, missing) = await codes.LabelsAsync(products, variants, store, Quantities(http), ct);
            if (labels.Length > MaxLabels)
                return new Error("label_limit_exceeded", "Quá nhiều biến thể trong một lần in. Hãy chọn ít sản phẩm hơn.", ErrorType.BusinessRule).ToProblem(http);
            return Results.Ok(new ProductLabelSheet(store, test, labels, missing));
        }).WithTags("Products").RequireAuthorization(AdminSecurity.Ready, "catalog.read")
            .WithDescription("What to print on the QR labels of up to 500 products or variants (BR-CAT-16); reads only. The server builds the address from the configured shop address. onHand requires inventory.read and inventory.write.")
            .Produces<ProductLabelSheet>().ProducesProblem(400).ProducesProblem(401).ProducesProblem(403).ProducesProblem(422);

        endpoints.MapPost("/api/v1/admin/products/export", async (ProductExportRequest request, HttpContext http, IProductListRead products,
            NotificationOptions options, IHostEnvironment environment, IClock clock, CancellationToken ct) =>
        {
            http.Response.Headers.CacheControl = "no-store";
            var ids = Ids(request.ProductIds);
            if (ids.Length is 0 or > MaxLabelIds) return ProductRules.Bad("productIds").ToProblem(http);
            var (store, test) = Store(options, environment);
            var lines = await products.ReadAsync(ids, ct);
            var missing = ids.Length - lines.Select(x => x.ProductId).Distinct().Count();
            var file = new ProductListWorkbook(lines, store, test, Quantities(http), clock.UtcNow, missing).Write();
            if (!file.IsSuccess) return file.Error.ToProblem(http);
            http.Response.Headers.XContentTypeOptions = "nosniff";
            http.Response.Headers.ContentDisposition = $"attachment; filename=\"{file.Value.FileName}\"";
            http.Response.Headers["X-Missing-Products"] = missing.ToString(CultureInfo.InvariantCulture);
            return Results.Bytes(file.Value.Content, RevenueExportConstants.XlsxContentType);
        }).WithTags("Products").RequireAuthorization(AdminSecurity.Ready, "catalog.read")
            .WithDescription("Up to 500 products as an Excel list with the address of each QR code (BR-CAT-17); reads only. Stock columns require inventory.read and inventory.write; purchase costs are never included.")
            .Produces(StatusCodes.Status200OK, contentType: RevenueExportConstants.XlsxContentType).ProducesProblem(400).ProducesProblem(401).ProducesProblem(403).ProducesProblem(422)
            .AddOpenApiOperationTransformer((operation, _, _) =>
            {
                operation.Responses ??= new OpenApiResponses();
                operation.Responses["200"] = new OpenApiResponse
                {
                    Description = "OK",
                    Content = new Dictionary<string, OpenApiMediaType>(StringComparer.Ordinal)
                    {
                        [RevenueExportConstants.XlsxContentType] = new() { Schema = new OpenApiSchema { Type = JsonSchemaType.String, Format = "binary" } }
                    }
                };
                return Task.CompletedTask;
            });
    }

    private static (string BaseUrl, bool Test) Store(NotificationOptions options, IHostEnvironment environment)
    {
        var store = string.IsNullOrWhiteSpace(options.StoreBaseUrl) ? CampaignRules.DefaultStoreBaseUrl : options.StoreBaseUrl.Trim().TrimEnd('/');
        return (store, !environment.IsProduction() || ProductQrCode.IsTestAddress(store));
    }

    private static Guid[] Ids(Guid[]? ids) => ids?.Distinct().ToArray() ?? [];
    private static bool Quantities(HttpContext http) => http.User.HasClaim("permission", "inventory.read") && http.User.HasClaim("permission", "inventory.write");
}
