using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using TeaPremium.Application.Finance;

namespace TeaPremium.Infrastructure.Finance;

public static class FinanceRegistration
{
    public static IServiceCollection AddFinance(this IServiceCollection services)
    {
        services.TryAddSingleton(RevenueExportLimits.Default);
        services.AddScoped<IExpenseStore, EfExpenseStore>();
        services.AddScoped<IFinanceCompletenessQuery, EfFinanceCompletenessQuery>();
        services.AddScoped<IPnlReportQuery, EfPnlReportQuery>();
        services.AddScoped<IChannelReportQuery, EfChannelReportQuery>();
        services.AddScoped<ICashflowReportQuery, EfCashflowReportQuery>();
        services.AddScoped<IProductReportQuery, EfProductReportQuery>();
        services.AddScoped<ISlowStockReportQuery, EfSlowStockReportQuery>();
        services.AddScoped<ICustomerReportQuery, EfCustomerReportQuery>();
        services.AddScoped<IRevenueExportQuery, EfRevenueExportQuery>();
        services.AddScoped<IFinanceExportQuery, EfFinanceExportQuery>();
        return services;
    }
}
