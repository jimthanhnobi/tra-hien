using Microsoft.Extensions.DependencyInjection;
using TeaPremium.Infrastructure.Catalog;

namespace TeaPremium.Infrastructure.Content;

public static class ContentRegistration
{
    public static IServiceCollection AddContent(this IServiceCollection services)
    {
        services.AddScoped<ContentReader>();
        services.AddScoped<ContentWriter>();
        services.AddScoped<CatalogContentSanitizer>();
        services.AddScoped<ContentRichText>();
        services.AddScoped<ContentRouting>();
        services.AddSingleton<RedirectHits>();
        services.AddHostedService(provider => provider.GetRequiredService<RedirectHits>());
        return services;
    }
}
