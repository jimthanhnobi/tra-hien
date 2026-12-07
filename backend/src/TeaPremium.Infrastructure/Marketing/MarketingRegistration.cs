using Microsoft.Extensions.DependencyInjection;
using TeaPremium.Application.Marketing;
using TeaPremium.Application.Marketing.Contracts;
using TeaPremium.Application.Orders;
using TeaPremium.Application.Payments;
using TeaPremium.Application.Pricing;
using TeaPremium.Application.Pricing.Contracts;
using TeaPremium.Infrastructure.Pricing;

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

        // P5-05 / GAP-P5-09: Pricing voucher issuance + admin voucher CRUD ports.
        services.AddScoped<IVoucherIssuancePort, EfVoucherIssuancePort>();
        services.AddScoped<IVoucherStore, EfVoucherStore>();

        // P5-05 / GAP-P5-09: Marketing referrals store, checkout port, and order/refund lifecycle hooks.
        services.AddScoped<EfReferralStore>();
        services.AddScoped<IReferralCheckoutPort>(sp => sp.GetRequiredService<EfReferralStore>());
        services.AddScoped<IReferralOrderRejectionPort>(sp => sp.GetRequiredService<EfReferralStore>());
        services.AddScoped<IReferralStore>(sp => sp.GetRequiredService<EfReferralStore>());
        services.AddScoped<IOrderDeliveredHook>(sp => sp.GetRequiredService<EfReferralStore>());
        services.AddScoped<IRefundRecordedHook>(sp => sp.GetRequiredService<EfReferralStore>());
        services.AddScoped<IOrderOutboxStep, ReferralOrderDeliveredStep>();
        services.AddScoped<IOrderOutboxStep, ReferralOrderCancelledStep>();
        services.AddScoped<IOrderOutboxStep, ReferralOrderDeliveryFailedStep>();

        return services;
    }
}
