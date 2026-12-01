using Microsoft.OpenApi;
using TeaPremium.Api.Iam;
using TeaPremium.Api.Middleware;
using TeaPremium.Application.Crm;
using TeaPremium.Application.Results;
using TeaPremium.Application.UseCases;

namespace TeaPremium.Api.Crm;

public sealed record CreateCustomerInterestRequest(
    string? InterestType = null,
    Guid? RefId = null,
    string? PriceBand = null,
    string? RowVersion = null);

public sealed record DeleteCustomerInterestRequest(
    string? RowVersion = null);

public static class CustomerInterestEndpoints
{
    private const string CustomersRoot = "/api/v1/admin/customers";
    private const int MaxBodyBytes = 128 * 1024;

    public static void MapCustomerInterests(this RouteGroupBuilder customers)
    {
        // POST /api/v1/admin/customers/{id}/interests (05-api.md §4.5, BR-CRM-08, C3 / ASSUMPTION-P211-03 = A)
        customers.MapPost("/{id:guid}/interests", async (
            Guid id,
            HttpContext http,
            ICommandHandler<CreateCustomerInterest, CustomerInterestView> handler,
            CancellationToken ct) =>
        {
            http.Response.Headers.CacheControl = "no-store";
            var (body, errorResult) = await ReadTypedBodyAsync<CreateCustomerInterestRequest>(http, ct);
            if (errorResult is not null) return errorResult;

            var result = await handler.Handle(new CreateCustomerInterest(
                id,
                body!.InterestType!,
                body.RefId,
                body.PriceBand,
                body.RowVersion), ct);

            return result.IsSuccess
                ? Results.Created($"{CustomersRoot}/{id}/interests/{result.Value.Id}", result.Value)
                : result.Error.ToProblem(http);
        })
        .RequireAuthorization("customers.write")
        .WithMetadata(new RequireCsrfHeader())
        .WithJsonRequest<CreateCustomerInterestRequest>(required: true)
        .Produces<CustomerInterestView>(StatusCodes.Status201Created)
        .WriteErrors();

        // DELETE /api/v1/admin/customers/{id}/interests/{iid} (05-api.md §4.5, BR-CRM-08, C3 / ASSUMPTION-P211-03 = A)
        customers.MapDelete("/{id:guid}/interests/{iid:guid}", async (
            Guid id,
            Guid iid,
            HttpContext http,
            ICommandHandler<DeleteCustomerInterest, bool> handler,
            CancellationToken ct) =>
        {
            http.Response.Headers.CacheControl = "no-store";
            var (body, errorResult) = await ReadOptionalTypedBodyAsync<DeleteCustomerInterestRequest>(http, ct);
            if (errorResult is not null) return errorResult;

            var result = await handler.Handle(new DeleteCustomerInterest(id, iid, body?.RowVersion), ct);
            return result.IsSuccess ? Results.NoContent() : result.Error.ToProblem(http);
        })
        .RequireAuthorization("customers.write")
        .WithMetadata(new RequireCsrfHeader())
        .WithJsonRequest<DeleteCustomerInterestRequest>(required: false)
        .Produces(StatusCodes.Status204NoContent)
        .WriteErrors();
    }

    private static RouteHandlerBuilder WithJsonRequest<T>(this RouteHandlerBuilder builder, bool required) =>
        builder.AddOpenApiOperationTransformer(async (operation, context, ct) =>
        {
            var document = context.Document!;
            var schemaName = typeof(T).Name;
            document.AddComponent(schemaName, await context.GetOrCreateSchemaAsync(typeof(T), cancellationToken: ct));
            operation.RequestBody = new OpenApiRequestBody
            {
                Required = required,
                Content = new Dictionary<string, OpenApiMediaType>
                {
                    ["application/json"] = new() { Schema = new OpenApiSchemaReference(schemaName, document) }
                }
            };
        });

    private static RouteHandlerBuilder WriteErrors(this RouteHandlerBuilder builder)
        => builder.ProducesProblem(400).ProducesProblem(401).ProducesProblem(403)
            .ProducesProblem(404).ProducesProblem(409).ProducesProblem(415);

    private static IResult UnsupportedMediaType(HttpContext http)
        => AdminSecurity.Problem(http, StatusCodes.Status415UnsupportedMediaType, "unsupported_media_type");

    private static IResult InvalidBody(HttpContext http)
        => new Error("validation_failed", "Dữ liệu yêu cầu không hợp lệ.", ErrorType.Validation,
            new Dictionary<string, string[]>(StringComparer.Ordinal) { ["body"] = ["invalid_body"] }).ToProblem(http);

    private static async Task<(byte[]? Bytes, IResult? Error)> ReadBufferAsync(HttpContext http, CancellationToken ct)
    {
        if (http.Request.ContentLength > MaxBodyBytes)
        {
            return (null, InvalidBody(http));
        }

        using var ms = new MemoryStream();
        var chunk = new byte[8192];
        int read;
        while ((read = await http.Request.Body.ReadAsync(chunk, ct)) > 0)
        {
            if (ms.Length + read > MaxBodyBytes)
            {
                return (null, InvalidBody(http));
            }

            ms.Write(chunk, 0, read);
        }

        return (ms.ToArray(), null);
    }

    private static async Task<(T? Value, IResult? Error)> ReadTypedBodyAsync<T>(HttpContext http, CancellationToken ct) where T : class
    {
        if (!http.Request.HasJsonContentType())
        {
            return (null, UnsupportedMediaType(http));
        }

        var (bytes, readError) = await ReadBufferAsync(http, ct);
        if (readError is not null) return (null, readError);
        if (bytes!.Length == 0) return (null, InvalidBody(http));

        return CustomerPrivacyJson.TryDeserializeObject<T>(bytes, out var value)
            ? (value, null)
            : (null, InvalidBody(http));
    }

    private static async Task<(T? Value, IResult? Error)> ReadOptionalTypedBodyAsync<T>(HttpContext http, CancellationToken ct) where T : class
    {
        var (bytes, readError) = await ReadBufferAsync(http, ct);
        if (readError is not null) return (null, readError);
        if (bytes!.Length == 0) return (null, null);

        if (!http.Request.HasJsonContentType())
        {
            return (null, UnsupportedMediaType(http));
        }

        return CustomerPrivacyJson.TryDeserializeObject<T>(bytes, out var value)
            ? (value, null)
            : (null, InvalidBody(http));
    }
}
