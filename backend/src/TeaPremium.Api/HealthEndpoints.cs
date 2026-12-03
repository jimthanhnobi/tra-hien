using System.Data.Common;
using Microsoft.EntityFrameworkCore;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.Api;

internal static class HealthEndpoints
{
    internal static void MapOperationalHealth(this IEndpointRouteBuilder endpoints)
    {
        endpoints.MapGet("/health/live", (HttpContext http) =>
        {
            http.Response.Headers.CacheControl = "no-store";
            return Results.Text("Healthy");
        }).AllowAnonymous().ExcludeFromDescription();

        endpoints.MapGet("/health/ready", ReadyAsync).AllowAnonymous().ExcludeFromDescription();
    }

    private static async Task<IResult> ReadyAsync(HttpContext http, IConfiguration configuration)
    {
        http.Response.Headers.CacheControl = "no-store";
        if (string.IsNullOrWhiteSpace(configuration.GetConnectionString("Default")))
            return Unavailable();

        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(http.RequestAborted);
        timeout.CancelAfter(TimeSpan.FromSeconds(3));
        try
        {
            var db = http.RequestServices.GetRequiredService<AppDbContext>();
            await db.Database.OpenConnectionAsync(timeout.Token);
            try
            {
                if ((await db.Database.GetPendingMigrationsAsync(timeout.Token)).Any())
                    return Unavailable();
            }
            finally
            {
                await db.Database.CloseConnectionAsync();
            }

            if (!http.RequestServices.GetRequiredService<IHostEnvironment>().IsProduction() || AcceptKeyRing(http.RequestServices, refresh: true))
                return Results.Text("Healthy");
        }
        catch (Exception error) when (error is DbException or RuntimeDatabaseRoleException)
        {
            return Unavailable();
        }
        catch (OperationCanceledException) when (!http.RequestAborted.IsCancellationRequested)
        {
            return Unavailable();
        }

        return Unavailable();
    }

    internal static bool AcceptKeyRing(IServiceProvider services, bool refresh = false)
    {
        try
        {
            return services.GetRequiredService<OperationalKeyRing>().Accept(refresh);
        }
        catch (Exception error) when (error is not OperationCanceledException)
        {
            return false;
        }
    }

    internal static IResult Unavailable() => Results.Text("Unhealthy", statusCode: StatusCodes.Status503ServiceUnavailable);
}
