using Microsoft.Extensions.DependencyInjection;
using TeaPremium.Application.Marketing;
using TeaPremium.Application.Marketing.Contracts;

namespace TeaPremium.Infrastructure.Marketing;

public static class MarketingRegistration
{
    public static IServiceCollection AddMarketing(this IServiceCollection services)
    {
        services.AddScoped<IMarketingAttributionPort, EfMarketingAttributionPort>();
        services.AddScoped<ITrackingLinkStore, EfTrackingLinkStore>();
        services.AddScoped<ITrackingLinkClickService, EfTrackingLinkClickService>();
        services.AddScoped<ICampaignStore, EfCampaignStore>();
        services.AddScoped<ICampaignMetricsQuery, EfCampaignMetricsQuery>();
        services.AddScoped<IMarketingCampaignRead, EfMarketingCampaignRead>();
        services.AddScoped<IMarketingCustomerPrivacyPort, EfMarketingCustomerPrivacyPort>();
        services.AddScoped<ICustomerCampaignQueries, EfCustomerCampaignQueries>();
        return services;
    }
}
