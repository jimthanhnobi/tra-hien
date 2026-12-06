using Microsoft.Extensions.DependencyInjection;
using TeaPremium.Application.Finance;

namespace TeaPremium.Infrastructure.Finance;

public static class FinanceRegistration
{
    public static IServiceCollection AddFinance(this IServiceCollection services)
    {
        services.AddScoped<IExpenseStore, EfExpenseStore>();
        return services;
    }
}
