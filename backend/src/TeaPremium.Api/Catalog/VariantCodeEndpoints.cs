using TeaPremium.Api.Iam;
using TeaPremium.Api.Middleware;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Results;
using TeaPremium.Domain.Marketing;
using TeaPremium.Infrastructure.Notifications;

namespace TeaPremium.Api.Catalog;

/// <param name="Lines">1 to 500 lines as pasted: SKU, product name (with or without variant name), or label address.</param>
public sealed record VariantLookupRequest(string[] Lines);
/// <param name="ProductIds">Every active variant of these products.</param>
/// <param name="VariantIds">These variants, whatever their status.</param>
public sealed record ProductLabelRequest(Guid[]? ProductIds = null, Guid[]? VariantIds = null);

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
            var store = string.IsNullOrWhiteSpace(options.StoreBaseUrl) ? CampaignRules.DefaultStoreBaseUrl : options.StoreBaseUrl.Trim().TrimEnd('/');
            var (labels, missing) = await codes.LabelsAsync(products, variants, store, Quantities(http), ct);
            if (labels.Length > MaxLabels)
                return new Error("label_limit_exceeded", "Quá nhiều biến thể trong một lần in. Hãy chọn ít sản phẩm hơn.", ErrorType.BusinessRule).ToProblem(http);
            return Results.Ok(new ProductLabelSheet(store, !environment.IsProduction() || ProductQrCode.IsTestAddress(store), labels, missing));
        }).WithTags("Products").RequireAuthorization(AdminSecurity.Ready, "catalog.read")
            .WithDescription("What to print on the QR labels of up to 500 products or variants (BR-CAT-16); reads only. The server builds the address from the configured shop address. onHand requires inventory.read and inventory.write.")
            .Produces<ProductLabelSheet>().ProducesProblem(400).ProducesProblem(401).ProducesProblem(403).ProducesProblem(422);
    }

    private static Guid[] Ids(Guid[]? ids) => ids?.Distinct().ToArray() ?? [];
    private static bool Quantities(HttpContext http) => http.User.HasClaim("permission", "inventory.read") && http.User.HasClaim("permission", "inventory.write");
}
