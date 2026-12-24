using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using TeaPremium.Application.Audit;
using TeaPremium.Application.Outbox;
using TeaPremium.Application.Time;
using TeaPremium.Application.UseCases;
using TeaPremium.Infrastructure.Audit;
using TeaPremium.Infrastructure.Outbox;
using Npgsql;
using TeaPremium.Infrastructure.Content;

namespace TeaPremium.Infrastructure.Persistence;

public static class PersistenceRegistration
{
    public static IServiceCollection AddPlatformPersistence(this IServiceCollection services, IConfiguration configuration, bool production = false)
    {
        if (production)
            services.AddSingleton<RuntimeDatabaseRoleGuard>();
        services.TryAddSingleton(TimeProvider.System);
        services.TryAddSingleton<IClock, SystemClock>();
        services.AddSingleton<RedirectLookupCache>();
        services.AddSingleton<RedirectCacheTransactionInterceptor>();
        services.AddDbContext<AppDbContext>((provider, options) =>
        {
            var connectionString = configuration.GetConnectionString("Default");
            if (string.IsNullOrWhiteSpace(connectionString))
                throw new InvalidOperationException("ConnectionStrings:Default must be configured before database access.");
            if (production)
            {
                connectionString = new NpgsqlConnectionStringBuilder(connectionString)
                {
                    Multiplexing = false,
                    NoResetOnClose = false
                }.ConnectionString;
                options.AddInterceptors(provider.GetRequiredService<RuntimeDatabaseRoleGuard>());
            }

            options.UseNpgsql(connectionString);
            options.AddInterceptors(provider.GetRequiredService<AuditSaveChangesInterceptor>(),
                provider.GetRequiredService<RedirectCacheTransactionInterceptor>());
        });
        services.AddScoped<IAuditContext, SystemAuditContext>();
        services.AddScoped<AuditSaveChangesInterceptor>();
        services.AddScoped<EfUnitOfWork>();
        services.AddScoped<IUnitOfWork>(provider => provider.GetRequiredService<EfUnitOfWork>());
        services.AddScoped<IOutboxWriter, EfOutboxWriter>();
        services.AddScoped<ISystemMessageStore, EfSystemMessageStore>();
        services.AddScoped<IAuditLogQueries, EfAuditLogQueries>();
        services.AddScoped<TeaPremium.Application.Catalog.ICatalogReference, TeaPremium.Infrastructure.Catalog.EfCatalogReference>();
        services.AddScoped<TeaPremium.Application.Catalog.ICatalogReferenceSeed, TeaPremium.Infrastructure.Catalog.EfCatalogReferenceSeed>();
        services.AddScoped<IOutboxHandler, TeaPremium.Infrastructure.Catalog.RebuildProductSearchTextHandler>();
        services.AddScoped<IOutboxHandler, TeaPremium.Infrastructure.Inventory.InventoryAlertHandler>();
        services.AddScoped<OutboxBatchProcessor>();
        services.AddScoped<TeaPremium.Application.Settings.ISettingsStore, TeaPremium.Infrastructure.Settings.EfSettingsStore>();
        services.AddScoped<TeaPremium.Infrastructure.AdministrativeData.ImportEnvironment>();
        services.AddScoped<TeaPremium.Application.AdministrativeData.IAdministrativeImport, TeaPremium.Infrastructure.AdministrativeData.EfAdministrativeImport>();
        services.AddScoped<TeaPremium.Application.AdministrativeData.IAdministrativeReferenceData, TeaPremium.Infrastructure.AdministrativeData.EfAdministrativeReferenceData>();
        return services;
    }
}
