using System.Text.Json;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using TeaPremium.Api.Iam;
using TeaPremium.Api.Middleware;
using TeaPremium.Api.Orders;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Results;
using TeaPremium.Infrastructure.Content;

namespace TeaPremium.Api.Content;

public static class ContentEndpoints
{
    private const string Write = "content.write";
    private const string Publish = "content.publish";
    private const string StaffManage = "staff.manage";
    private const string Admin = "/api/v1/admin";
    private const string Store = "/api/v1/store";

    public static void MapContent(this IEndpointRouteBuilder endpoints)
    {
        var admin = endpoints.MapGroup(Admin).WithTags("Content").RequireAuthorization(AdminSecurity.Ready);
        admin.AddEndpointFilter(async (context, next) =>
        {
            context.HttpContext.Response.Headers.CacheControl = "no-store";
            return await next(context);
        });
        var articles = admin.MapGroup("/articles");
        Read<ContentList<ArticleSummary>>(articles.MapGet("", async (ContentReader reader, HttpContext http, CancellationToken ct,
            int page = 1, int pageSize = 20) => Reply(await reader.Articles(page, pageSize, ct), http))).RequireAuthorization(Write);
        Read<AdminArticle>(articles.MapGet("/{id:guid}", async (Guid id, ContentReader reader, HttpContext http, CancellationToken ct) =>
            Reply(await reader.Article(id, ct), http))).RequireAuthorization(Write);
        Read<AdminArticle>(articles.MapGet("/{id:guid}/preview", async (Guid id, ContentReader reader, HttpContext http, CancellationToken ct) =>
            Reply(await reader.Article(id, ct), http))).RequireAuthorization(Write);
        Mutation<AdminArticle>(articles.MapPost("", (ContentWriter writer, HttpContext http, CancellationToken ct) => WithBody<JsonElement>(http, async body =>
            Created(await writer.SaveArticle(null, body, false, ct), http, "/articles", x => x.Article.Id), ct)).WithStrictJsonRequest<ArticleRequest>(), Write, 201);
        Mutation<AdminArticle>(articles.MapPatch("/{id:guid}", (Guid id, ContentWriter writer, IAuthorizationService auth, HttpContext http, CancellationToken ct) => WithBody<JsonElement>(http, async body =>
            Reply(await writer.SaveArticle(id, body, (await auth.AuthorizeAsync(http.User, Publish)).Succeeded, ct), http), ct)).WithStrictJsonRequest<ArticlePatch>(), Write);
        MapTransition(articles, "submit-review", ContentTransition.SubmitReview, Write);
        MapTransition(articles, "publish", ContentTransition.Publish, Publish);
        MapTransition(articles, "archive", ContentTransition.Archive, Publish);

        var categories = admin.MapGroup("/article-categories");
        Read<ContentList<NamedContent>>(categories.MapGet("", async (ContentReader reader, HttpContext http, CancellationToken ct,
            int page = 1, int pageSize = 20) => Reply(await reader.Categories(page, pageSize, ct), http))).RequireAuthorization(Write);
        Read<NamedContent>(categories.MapGet("/{id:guid}", async (Guid id, ContentReader reader, HttpContext http, CancellationToken ct) =>
            Reply(await reader.Category(id, ct), http))).RequireAuthorization(Write);
        Mutation<NamedContent>(categories.MapPost("", (ContentWriter writer, HttpContext http, CancellationToken ct) => WithBody<JsonElement>(http, async body =>
            Created(await writer.SaveCategory(null, body, ct), http, "/article-categories", x => x.Id), ct)).WithStrictJsonRequest<NamedContentRequest>(), Write, 201);
        Mutation<NamedContent>(categories.MapPatch("/{id:guid}", (Guid id, ContentWriter writer, HttpContext http, CancellationToken ct) => WithBody<JsonElement>(http, async body =>
            Reply(await writer.SaveCategory(id, body, ct), http), ct)).WithStrictJsonRequest<NamedContentRequest>(), Write);

        var authors = admin.MapGroup("/authors");
        Read<ContentList<AdminAuthor>>(authors.MapGet("", async (ContentReader reader, IAuthorizationService auth, HttpContext http, CancellationToken ct,
            int page = 1, int pageSize = 20) => Reply(await reader.Authors(page, pageSize, (await auth.AuthorizeAsync(http.User, StaffManage)).Succeeded, ct), http))).RequireAuthorization(Write);
        Read<AdminAuthor>(authors.MapGet("/{id:guid}", async (Guid id, ContentReader reader, IAuthorizationService auth, HttpContext http, CancellationToken ct) =>
            Reply(await reader.Author(id, (await auth.AuthorizeAsync(http.User, StaffManage)).Succeeded, ct), http))).RequireAuthorization(Write);
        Mutation<AdminAuthor>(authors.MapPost("", (ContentWriter writer, IAuthorizationService auth, HttpContext http, CancellationToken ct) => WithBody<JsonElement>(http, async body =>
            Created(await writer.SaveAuthor(null, body, false, (await auth.AuthorizeAsync(http.User, StaffManage)).Succeeded, ct), http, "/authors", x => x.Id), ct)).WithStrictJsonRequest<AuthorRequest>(), Write, 201);
        Mutation<AdminAuthor>(authors.MapPatch("/{id:guid}", (Guid id, ContentWriter writer, IAuthorizationService auth, HttpContext http, CancellationToken ct) => WithBody<JsonElement>(http, async body =>
            Reply(await writer.SaveAuthor(id, body, (await auth.AuthorizeAsync(http.User, Publish)).Succeeded, (await auth.AuthorizeAsync(http.User, StaffManage)).Succeeded, ct), http), ct)).WithStrictJsonRequest<AuthorPatch>(), Write);
        Mutation<AdminAuthor>(authors.MapPost("/{id:guid}/publish", (Guid id, ContentWriter writer, IAuthorizationService auth, HttpContext http, CancellationToken ct) => WithBody<ContentVersionRequest>(http, async body =>
            Reply(await writer.PublishAuthor(id, body.RowVersion, (await auth.AuthorizeAsync(http.User, StaffManage)).Succeeded, ct), http), ct)).WithStrictJsonRequest<ContentVersionRequest>(), Publish);

        var landingPages = admin.MapGroup("/landing-pages");
        Read<ContentList<LandingPageSummary>>(landingPages.MapGet("", async (ContentReader reader, HttpContext http, CancellationToken ct,
            int page = 1, int pageSize = 20) => Reply(await reader.LandingPages(page, pageSize, ct), http))).RequireAuthorization(Write);
        Read<AdminLandingPage>(landingPages.MapGet("/{id:guid}", async (Guid id, ContentReader reader, HttpContext http, CancellationToken ct) =>
            Reply(await reader.LandingPage(id, ct), http))).RequireAuthorization(Write);
        Read<StoreProductPage>(landingPages.MapGet("/{id:guid}/preview-products", async (Guid id, ContentReader reader, HttpContext http, CancellationToken ct,
            int page = 1, int pageSize = 20) => Reply(await reader.PreviewLandingProducts(id, page, pageSize, ct), http))).RequireAuthorization(Write);
        Mutation<AdminLandingPage>(landingPages.MapPost("", (ContentWriter writer, HttpContext http, CancellationToken ct) => WithBody<JsonElement>(http, async body =>
            Created(await writer.SaveLandingPage(null, body, false, ct), http, "/landing-pages", x => x.LandingPage.Id), ct)).WithStrictJsonRequest<LandingPageRequest>(), Write, 201);
        Mutation<AdminLandingPage>(landingPages.MapPatch("/{id:guid}", (Guid id, ContentWriter writer, IAuthorizationService auth, HttpContext http, CancellationToken ct) => WithBody<JsonElement>(http, async body =>
            Reply(await writer.SaveLandingPage(id, body, (await auth.AuthorizeAsync(http.User, Publish)).Succeeded, ct), http), ct)).WithStrictJsonRequest<LandingPagePatch>(), Write);
        Mutation<AdminLandingPage>(landingPages.MapPost("/{id:guid}/publish", (Guid id, ContentWriter writer, HttpContext http, CancellationToken ct) => WithBody<ContentVersionRequest>(http, async body =>
            Reply(await writer.PublishLandingPage(id, body.RowVersion, ct), http), ct)).WithStrictJsonRequest<ContentVersionRequest>(), Publish);
        Mutation<AdminLandingPage>(landingPages.MapPost("/{id:guid}/archive", (Guid id, ContentWriter writer, HttpContext http, CancellationToken ct) => WithBody<LandingPageArchiveRequest>(http, async body =>
            Reply(await writer.ArchiveLandingPage(id, body, ct), http), ct)).WithStrictJsonRequest<LandingPageArchiveRequest>(), Publish);

        var pages = admin.MapGroup("/pages");
        Read<ContentList<ContentPageSummary>>(pages.MapGet("", async (ContentReader reader, HttpContext http, CancellationToken ct,
            int page = 1, int pageSize = 20) => Reply(await reader.Pages(page, pageSize, ct), http))).RequireAuthorization(Write);
        Read<AdminContentPage>(pages.MapGet("/{id:guid}", async (Guid id, ContentReader reader, HttpContext http, CancellationToken ct) =>
            Reply(await reader.Page(id, ct), http))).RequireAuthorization(Write);
        Mutation<AdminContentPage>(pages.MapPost("", (ContentWriter writer, HttpContext http, CancellationToken ct) => WithBody<JsonElement>(http, async body =>
            Created(await writer.SavePage(null, body, false, ct), http, "/pages", x => x.Page.Id), ct)).WithStrictJsonRequest<PageRequest>(), Write, 201);
        Mutation<AdminContentPage>(pages.MapPatch("/{id:guid}", (Guid id, ContentWriter writer, IAuthorizationService auth, HttpContext http, CancellationToken ct) => WithBody<JsonElement>(http, async body =>
            Reply(await writer.SavePage(id, body, (await auth.AuthorizeAsync(http.User, Publish)).Succeeded, ct), http), ct)).WithStrictJsonRequest<PagePatch>(), Write);
        Mutation<AdminContentPage>(pages.MapPost("/{id:guid}/publish", (Guid id, ContentWriter writer, HttpContext http, CancellationToken ct) => WithBody<ContentVersionRequest>(http, async body =>
            Reply(await writer.PublishPage(id, body.RowVersion, ct), http), ct)).WithStrictJsonRequest<ContentVersionRequest>(), Publish);

        var redirects = admin.MapGroup("/redirects");
        Read<ContentList<RedirectEntry>>(redirects.MapGet("", async (ContentRouting routing, HttpContext http, CancellationToken ct,
            int page = 1, int pageSize = 20) => Reply(await routing.List(page, pageSize, ct), http))).RequireAuthorization(Write);
        Mutation<RedirectLocation>(redirects.MapPost("", (ContentRouting routing, HttpContext http, CancellationToken ct) => WithBody<RedirectRequest>(http, async body =>
            Reply(await routing.Create(body, ct), http), ct)).WithStrictJsonRequest<RedirectRequest>(), Write);
        redirects.MapDelete("/{**sourcePath}", async (string sourcePath, ContentRouting routing, HttpContext http, CancellationToken ct) =>
        {
            // The wildcard transports the slash-separated path. Escaped separators and aliases are rejected at the source.
            var result = await routing.Delete("/" + sourcePath, ct);
            return result.IsSuccess ? Results.NoContent() : result.Error.ToProblem(http);
        }).RequireAuthorization(Write).WithMetadata(new RequireCsrfHeader()).Produces(204)
            .ProducesProblem(400).ProducesProblem(401).ProducesProblem(403).ProducesProblem(404).ProducesProblem(409);

        var store = endpoints.MapGroup(Store).WithTags("Store content").AllowAnonymous();
        Read<ContentList<StoreArticleSummary>>(store.MapGet("/articles", async (ContentReader reader, HttpContext http, CancellationToken ct,
            string? category = null, string? relatedTo = null, int page = 1, int pageSize = 20) =>
            Reply(await reader.PublicArticles(category, relatedTo, page, pageSize, ct), http)));
        Read<StoreArticle>(store.MapGet("/articles/{slug}", async (string slug, ContentReader reader, HttpContext http, CancellationToken ct) =>
            Reply(await reader.PublicArticle(slug, ct), http)));
        Read<StoreContentPage>(store.MapGet("/pages/{slug}", async (string slug, ContentReader reader, HttpContext http, CancellationToken ct) =>
            Reply(await reader.PublicPage(slug, ct), http)));
        Read<ContentList<StoreLandingPageSummary>>(store.MapGet("/landing-pages", async (ContentReader reader, HttpContext http, CancellationToken ct,
            string? category = null, string? material = null, int page = 1, int pageSize = 20) =>
        {
            http.Response.Headers.CacheControl = "no-store";
            return Reply(await reader.PublicLandingPages(category, material, page, pageSize, ct), http);
        }));
        Read<StoreLandingPage>(store.MapGet("/landing-pages/{slug}", async (string slug, ContentReader reader, HttpContext http, CancellationToken ct) =>
        {
            http.Response.Headers.CacheControl = "no-store";
            return Reply(await reader.PublicLandingPage(slug, ct), http);
        }));
        Read<StoreAuthorDetail>(store.MapGet("/authors/{slug}", async (string slug, ContentReader reader, HttpContext http, CancellationToken ct,
            int page = 1, int pageSize = 20) =>
        {
            http.Response.Headers.CacheControl = "no-store";
            return Reply(await reader.PublicAuthor(slug, page, pageSize, ct), http);
        }));
        Read<RedirectLocation>(store.MapGet("/redirects", async (string path, ContentRouting routing, HttpContext http, CancellationToken ct) =>
        {
            http.Response.Headers.CacheControl = "no-store";
            return Reply(await routing.Lookup(path, ct), http);
        }));
    }

    private static void MapTransition(RouteGroupBuilder articles, string suffix, ContentTransition transition, string permission) =>
        Mutation<AdminArticle>(articles.MapPost("/{id:guid}/" + suffix, (Guid id, ContentWriter writer, HttpContext http, CancellationToken ct) =>
            WithBody<ContentVersionRequest>(http, async body => Reply(await writer.TransitionArticle(id, body.RowVersion, transition, ct), http), ct))
            .WithStrictJsonRequest<ContentVersionRequest>(), permission);

    private static async Task<IResult> WithBody<T>(HttpContext http, Func<T, Task<IResult>> execute, CancellationToken ct)
    {
        if (!http.Request.HasJsonContentType()) return Results.StatusCode(StatusCodes.Status415UnsupportedMediaType);
        T? body;
        try { body = await http.Request.ReadFromJsonAsync<T>(ct); }
        catch (JsonException) { return InvalidBody(http); }
        return body is null ? InvalidBody(http) : await execute(body);
    }

    private static IResult InvalidBody(HttpContext http) =>
        new Error("validation_failed", "Nội dung yêu cầu không hợp lệ.", ErrorType.Validation).ToProblem(http);

    private static IResult Reply<T>(Result<T> result, HttpContext http) =>
        result.IsSuccess ? Results.Ok(result.Value) : result.Error.ToProblem(http);

    private static IResult Created<T>(Result<T> result, HttpContext http, string resource, Func<T, Guid> id) =>
        result.IsSuccess ? Results.Created(Admin + resource + "/" + id(result.Value), result.Value) : result.Error.ToProblem(http);

    private static RouteHandlerBuilder Read<T>(RouteHandlerBuilder route) =>
        route.Produces<T>().ProducesProblem(400).ProducesProblem(401).ProducesProblem(403).ProducesProblem(404);

    private static void Mutation<T>(RouteHandlerBuilder route, string permission, int success = 200) =>
        route.RequireAuthorization(permission).WithMetadata(new RequireCsrfHeader(), new RequestSizeLimitAttribute(512 * 1024)).Produces<T>(success)
            .ProducesProblem(400).ProducesProblem(401).ProducesProblem(403).ProducesProblem(404).ProducesProblem(409).ProducesProblem(422);
}
