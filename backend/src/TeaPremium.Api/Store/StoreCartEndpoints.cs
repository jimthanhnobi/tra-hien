using TeaPremium.Api.Middleware;
using TeaPremium.Application.Cart;
using TeaPremium.Application.Time;

namespace TeaPremium.Api.Store;

public sealed record PutCartItemRequest(int Quantity);

public static class StoreCartEndpoints
{
    public static void MapStoreCart(this IEndpointRouteBuilder endpoints)
    {
        var cart = endpoints.MapGroup("/api/v1/store/cart").WithTags("Store cart").AllowAnonymous();

        cart.MapGet("/", GetCartAsync)
            .Produces<StoreCartView>();

        cart.MapPut("/items/{variantId:guid}", PutCartItemAsync)
            .Produces<StoreCartView>()
            .ProducesProblem(StatusCodes.Status400BadRequest)
            .ProducesProblem(StatusCodes.Status404NotFound)
            .ProducesProblem(StatusCodes.Status409Conflict)
            .ProducesProblem(StatusCodes.Status422UnprocessableEntity);

        cart.MapDelete("/", DeleteCartAsync)
            .Produces(StatusCodes.Status204NoContent)
            .ProducesProblem(StatusCodes.Status400BadRequest);
    }

    private static async Task<IResult> GetCartAsync(
        HttpContext http,
        IStoreCartService cartService,
        CancellationToken ct)
    {
        http.Response.Headers.CacheControl = "no-store";
        var view = await cartService.GetAsync(ResolveActor(http), ct);
        return Results.Ok(view);
    }

    private static async Task<IResult> PutCartItemAsync(
        Guid variantId,
        PutCartItemRequest request,
        HttpContext http,
        IStoreCartService cartService,
        IClock clock,
        CancellationToken ct)
    {
        http.Response.Headers.CacheControl = "no-store";
        var result = await cartService.SetItemQuantityAsync(ResolveActor(http), variantId, request.Quantity, ct);
        if (!result.IsSuccess)
        {
            return result.Error.ToProblem(http);
        }

        ApplyCookieDirective(http, result.Value.Cookie, clock);
        return Results.Ok(result.Value.Cart);
    }

    private static async Task<IResult> DeleteCartAsync(
        HttpContext http,
        IStoreCartService cartService,
        IClock clock,
        CancellationToken ct)
    {
        http.Response.Headers.CacheControl = "no-store";
        var directive = await cartService.ClearAsync(ResolveActor(http), ct);
        ApplyCookieDirective(http, directive, clock);
        return Results.NoContent();
    }

    private static StoreCartActor ResolveActor(HttpContext http)
    {
        var accountId = StoreSecurity.CustomerActorId(http.User);
        http.Request.Cookies.TryGetValue(CartToken.CookieName, out var rawToken);
        return new StoreCartActor(accountId, rawToken);
    }

    private static void ApplyCookieDirective(HttpContext http, CartCookieDirective directive, IClock clock)
    {
        switch (directive.Action)
        {
            case CartCookieAction.Set when !string.IsNullOrEmpty(directive.Token):
                var maxAge = TimeSpan.FromDays(Math.Max(1, directive.RetentionDays));
                http.Response.Cookies.Append(CartToken.CookieName, directive.Token, new CookieOptions
                {
                    Path = "/",
                    HttpOnly = true,
                    Secure = true,
                    SameSite = SameSiteMode.Lax,
                    IsEssential = true,
                    MaxAge = maxAge,
                    Expires = clock.UtcNow.Add(maxAge)
                });
                break;
            case CartCookieAction.Clear:
                http.Response.Cookies.Delete(CartToken.CookieName, new CookieOptions
                {
                    Path = "/",
                    HttpOnly = true,
                    Secure = true,
                    SameSite = SameSiteMode.Lax,
                    IsEssential = true
                });
                break;
        }
    }
}
