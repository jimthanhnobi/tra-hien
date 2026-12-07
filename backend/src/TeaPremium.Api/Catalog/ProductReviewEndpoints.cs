using System.Security.Claims;
using System.Text.Json.Serialization;
using TeaPremium.Api.Iam;
using TeaPremium.Api.Middleware;
using TeaPremium.Api.Store;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Media;
using TeaPremium.Application.UseCases;

namespace TeaPremium.Api.Catalog;

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record CreateReviewUploadIntentRequest(
    string Token,
    string FileName,
    string MimeType,
    [property: JsonNumberHandling(JsonNumberHandling.Strict)] long ByteSize);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record CompleteReviewUploadIntentRequest(
    string Token);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record SubmitProductReviewRequest(
    string Token,
    [property: JsonNumberHandling(JsonNumberHandling.Strict)] short Rating,
    string Content,
    Guid[]? AssetIds = null);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record RejectProductReviewRequest(
    string Reason);

public static class ProductReviewEndpoints
{
    public static void MapStoreProductReviews(this IEndpointRouteBuilder endpoints)
    {
        var store = endpoints.MapGroup("/api/v1/store").WithTags("Store reviews");

        store.MapGet("/products/{slug}/reviews", async (
            string slug,
            HttpContext http,
            IQueryHandler<GetStoreProductReviewsQuery, StoreProductReviewsView> handler,
            CancellationToken ct,
            int page = 1,
            int pageSize = 10) =>
        {
            http.Response.Headers.CacheControl = "no-store";
            var result = await handler.Handle(new GetStoreProductReviewsQuery(slug, page, pageSize), ct);
            return result.IsSuccess ? Results.Ok(result.Value) : result.Error.ToProblem(http);
        })
        .AllowAnonymous()
        .Produces<StoreProductReviewsView>()
        .ProducesProblem(400)
        .ProducesProblem(404);

        store.MapGet("/reviews/request/{token}", async (
            string token,
            HttpContext http,
            IQueryHandler<GetStoreReviewRequestQuery, StoreReviewRequestView> handler,
            CancellationToken ct) =>
        {
            http.Response.Headers.CacheControl = "no-store";
            var result = await handler.Handle(new GetStoreReviewRequestQuery(token), ct);
            return result.IsSuccess ? Results.Ok(result.Value) : result.Error.ToProblem(http);
        })
        .AllowAnonymous()
        .Produces<StoreReviewRequestView>()
        .ProducesProblem(400)
        .ProducesProblem(422);

        store.MapPost("/reviews/upload-intents", async (
            CreateReviewUploadIntentRequest request,
            HttpContext http,
            ICommandHandler<CreateReviewUploadIntentCommand, UploadIntent> handler,
            CancellationToken ct) =>
        {
            http.Response.Headers.CacheControl = "no-store";
            var result = await handler.Handle(
                new CreateReviewUploadIntentCommand(request.Token, request.FileName, request.MimeType, request.ByteSize),
                ct);
            return result.IsSuccess ? Results.Ok(result.Value) : result.Error.ToProblem(http);
        })
        .AllowAnonymous()
        .RequireRateLimiting(StoreSecurity.ReviewRateLimitPolicy)
        .Produces<UploadIntent>()
        .ProducesProblem(400)
        .ProducesProblem(409)
        .ProducesProblem(422)
        .ProducesProblem(429)
        .ProducesProblem(503);

        store.MapPost("/reviews/upload-intents/{id:guid}/complete", async (
            Guid id,
            CompleteReviewUploadIntentRequest request,
            HttpContext http,
            ICommandHandler<CompleteReviewUploadIntentCommand, AssetView> handler,
            CancellationToken ct) =>
        {
            http.Response.Headers.CacheControl = "no-store";
            var result = await handler.Handle(new CompleteReviewUploadIntentCommand(id, request.Token), ct);
            return result.IsSuccess ? Results.Ok(result.Value) : result.Error.ToProblem(http);
        })
        .AllowAnonymous()
        .RequireRateLimiting(StoreSecurity.ReviewRateLimitPolicy)
        .Produces<AssetView>()
        .ProducesProblem(400)
        .ProducesProblem(403)
        .ProducesProblem(404)
        .ProducesProblem(409)
        .ProducesProblem(422)
        .ProducesProblem(429)
        .ProducesProblem(503);

        store.MapPost("/reviews", async (
            SubmitProductReviewRequest request,
            HttpContext http,
            ICommandHandler<SubmitProductReviewCommand, SubmittedProductReviewView> handler,
            CancellationToken ct) =>
        {
            http.Response.Headers.CacheControl = "no-store";
            var result = await handler.Handle(
                new SubmitProductReviewCommand(request.Token, request.Rating, request.Content, request.AssetIds),
                ct);
            return result.IsSuccess
                ? Results.Created($"/api/v1/store/products/{result.Value.ProductSlug}/reviews", result.Value)
                : result.Error.ToProblem(http);
        })
        .AllowAnonymous()
        .RequireRateLimiting(StoreSecurity.ReviewRateLimitPolicy)
        .Produces<SubmittedProductReviewView>(StatusCodes.Status201Created)
        .ProducesProblem(400)
        .ProducesProblem(409)
        .ProducesProblem(422)
        .ProducesProblem(429);
    }

    public static void MapAdminProductReviews(this IEndpointRouteBuilder endpoints)
    {
        var reviews = endpoints.MapGroup("/api/v1/admin/reviews")
            .WithTags("Admin reviews")
            .RequireAuthorization(AdminSecurity.Ready)
            .RequireAuthorization("content.write");

        reviews.MapGet("", async (
            HttpContext http,
            IQueryHandler<ListAdminReviewsQuery, AdminProductReviewsPage> handler,
            CancellationToken ct,
            string? status = null,
            Guid? productId = null,
            int page = 1,
            int pageSize = 20) =>
        {
            http.Response.Headers.CacheControl = "no-store";
            var result = await handler.Handle(new ListAdminReviewsQuery(status, productId, page, pageSize), ct);
            return result.IsSuccess ? Results.Ok(result.Value) : result.Error.ToProblem(http);
        })
        .Produces<AdminProductReviewsPage>()
        .ProducesProblem(400)
        .ProducesProblem(401)
        .ProducesProblem(403);

        reviews.MapPost("/{id:guid}/approve", async (
            Guid id,
            HttpContext http,
            ICommandHandler<ApproveProductReviewCommand, AdminProductReviewItem> handler,
            CancellationToken ct) =>
        {
            http.Response.Headers.CacheControl = "no-store";
            var result = await handler.Handle(new ApproveProductReviewCommand(id, StaffId(http)), ct);
            return result.IsSuccess ? Results.Ok(result.Value) : result.Error.ToProblem(http);
        })
        .Produces<AdminProductReviewItem>()
        .ProducesProblem(400)
        .ProducesProblem(401)
        .ProducesProblem(403)
        .ProducesProblem(404);

        reviews.MapPost("/{id:guid}/reject", async (
            Guid id,
            RejectProductReviewRequest request,
            HttpContext http,
            ICommandHandler<RejectProductReviewCommand, AdminProductReviewItem> handler,
            CancellationToken ct) =>
        {
            http.Response.Headers.CacheControl = "no-store";
            var result = await handler.Handle(new RejectProductReviewCommand(id, request.Reason, StaffId(http)), ct);
            return result.IsSuccess ? Results.Ok(result.Value) : result.Error.ToProblem(http);
        })
        .Produces<AdminProductReviewItem>()
        .ProducesProblem(400)
        .ProducesProblem(401)
        .ProducesProblem(403)
        .ProducesProblem(404);

        var orderLines = endpoints.MapGroup("/api/v1/admin/order-lines")
            .WithTags("Admin reviews")
            .RequireAuthorization(AdminSecurity.Ready)
            .RequireAuthorization("orders.write");

        orderLines.MapPost("/{id:guid}/review-link", async (
            Guid id,
            HttpContext http,
            ICommandHandler<CreateOrderLineReviewLinkCommand, OrderLineReviewLinkView> handler,
            CancellationToken ct) =>
        {
            http.Response.Headers.CacheControl = "no-store";
            var result = await handler.Handle(new CreateOrderLineReviewLinkCommand(id, StaffId(http)), ct);
            return result.IsSuccess ? Results.Ok(result.Value) : result.Error.ToProblem(http);
        })
        .Produces<OrderLineReviewLinkView>()
        .ProducesProblem(400)
        .ProducesProblem(401)
        .ProducesProblem(403)
        .ProducesProblem(404)
        .ProducesProblem(409)
        .ProducesProblem(422);
    }

    private static Guid StaffId(HttpContext http) =>
        Guid.Parse(http.User.FindFirstValue(ClaimTypes.NameIdentifier)!);
}
