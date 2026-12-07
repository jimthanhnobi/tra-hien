using Microsoft.Extensions.DependencyInjection;
using TeaPremium.Application.Marketing;

namespace TeaPremium.Infrastructure.Marketing;

public static class MarketingRegistration
{
    public static IServiceCollection AddMarketing(this IServiceCollection services)
    {
        services.AddScoped<IMarketingAttributionPort, EfMarketingAttributionPort>();
        services.AddScoped<ITrackingLinkStore, EfTrackingLinkStore>();
        services.AddScoped<ITrackingLinkClickService, EfTrackingLinkClickService>();
        return services;
    }
}
