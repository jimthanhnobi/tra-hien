using Microsoft.Extensions.DependencyInjection;
using TeaPremium.Application.Cart;
using TeaPremium.Application.Orders;

namespace TeaPremium.Infrastructure.Carts;

public static class CartRegistration
{
    public static IServiceCollection AddCart(this IServiceCollection services)
    {
        services.AddScoped<EfStoreCartService>();
        services.AddScoped<IStoreCartService>(provider => provider.GetRequiredService<EfStoreCartService>());
        services.AddScoped<ICartMergeService>(provider => provider.GetRequiredService<EfStoreCartService>());
        services.AddScoped<IStoreCheckoutCartPort, EfStoreCheckoutCartPort>();
        return services;
    }
}
