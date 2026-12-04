using Microsoft.Extensions.DependencyInjection;
using TeaPremium.Application.Reports;

namespace TeaPremium.Infrastructure.Reports;

public static class ReportsRegistration
{
    public static IServiceCollection AddReports(this IServiceCollection services)
    {
        services.AddScoped<IDashboardQueries, EfDashboardQueries>();
        return services;
    }
}
