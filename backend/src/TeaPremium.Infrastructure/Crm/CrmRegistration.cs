using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using TeaPremium.Application.Crm;
using TeaPremium.Application.Crm.Contracts;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.Infrastructure.Crm;

public static class CrmRegistration
{
    public static IServiceCollection AddCrm(this IServiceCollection services)
    {
        services.AddScoped<CustomerIdentityAudit>();
        services.AddScoped<CustomerPrivacyAudit>();
        services.AddScoped<CustomerAccountAudit>();
        services.AddScoped<ICustomerQueries, EfCustomerQueries>();
        services.AddScoped<ICustomerStore, EfCustomerStore>();
        services.AddScoped<ICustomerOrderResolver, EfCustomerOrderResolver>();
        services.AddScoped<IStoreCheckoutCustomerPort, EfStoreCheckoutCustomerPort>();
        services.AddScoped<ICustomerPrivacyStore, EfCustomerPrivacyStore>();
        services.AddScoped<ICustomerInterestStore, EfCustomerInterestStore>();
        services.AddScoped<IInteractionQueries, EfInteractionQueries>();
        services.AddScoped<IInteractionStore, EfInteractionStore>();
        services.AddScoped<ICrmCampaignInteractionPort, EfCrmCampaignInteractionPort>();
        services.AddScoped<ICustomerImportStore>(sp => new EfCustomerImportStore(
            sp.GetRequiredService<AppDbContext>(),
            sp.GetService<ICustomerImportSaveHook>()));

        // P3-05 Customer accounts, tokens, password hashing, session validation & Google OAuth.
        services.AddSingleton<ICustomerAccountPasswordHasher, CustomerAccountPasswordHasher>();
        services.AddScoped<ICustomerAccountTokenService, CustomerAccountTokenService>();
        services.AddScoped<ICustomerAccountSessionValidator, EfCustomerAccountSessionValidator>();
        services.AddScoped<ICustomerAccountQueries, EfCustomerAccountQueries>();
        services.AddScoped<ICustomerAccountStore, EfCustomerAccountStore>();
        services.AddSingleton(sp => GoogleOAuthOptions.Bind(sp.GetRequiredService<IConfiguration>()));
        services.TryAddSingleton<IGoogleOAuthProvider, HttpGoogleOAuthProvider>();
        return services;
    }
}
