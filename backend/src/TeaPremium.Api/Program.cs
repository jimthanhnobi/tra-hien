using TeaPremium.Api;
using TeaPremium.Api.Middleware;
using TeaPremium.Api.Outbox;
using TeaPremium.Api.Idempotency;
using TeaPremium.Infrastructure.Jobs;
using TeaPremium.Application.Time;
using TeaPremium.Application.UseCases;
using TeaPremium.Infrastructure;
using TeaPremium.Infrastructure.Persistence;
using TeaPremium.Infrastructure.Iam;
using TeaPremium.Api.Iam;
using TeaPremium.Api.Settings;
using TeaPremium.Api.Media;
using TeaPremium.Infrastructure.Media;
using TeaPremium.Infrastructure.Catalog;
using TeaPremium.Infrastructure.Content;
using TeaPremium.Api.Content;
using TeaPremium.Api.AdministrativeData;
using TeaPremium.Api.Catalog;
using TeaPremium.Api.Inventory;
using TeaPremium.Application.Inventory;
using TeaPremium.Infrastructure.Inventory;
using TeaPremium.Api.Crm;
using TeaPremium.Infrastructure.Crm;
using TeaPremium.Api.Orders;
using TeaPremium.Infrastructure.Orders;
using TeaPremium.Api.Payments;
using TeaPremium.Infrastructure.Payments;
using TeaPremium.Api.Finance;
using TeaPremium.Api.Marketing;
using TeaPremium.Api.Pricing;
using TeaPremium.Api.Reports;
using TeaPremium.Infrastructure.Finance;
using TeaPremium.Infrastructure.Marketing;
using TeaPremium.Infrastructure.Reports;
using TeaPremium.Infrastructure.Notifications;
using TeaPremium.Api.Store;
using TeaPremium.Api.Account;
using TeaPremium.Application.Retention;
using TeaPremium.Application.Vitals;
using TeaPremium.Infrastructure.Carts;
using TeaPremium.Infrastructure.Vitals;

// Import arguments are file paths, never deployment configuration or host options.
// Leave the ordinary API/bootstrap-owner command-line behavior unchanged.
var importCommand = args.FirstOrDefault() == "import-provinces";
var catalogSeedCommand = args.FirstOrDefault() == "seed-catalog-reference";
var builder = WebApplication.CreateBuilder(importCommand || catalogSeedCommand ? [] : args);
if (catalogSeedCommand && SeedCatalogReferenceConsole.Preflight(args, builder.Environment.EnvironmentName,
    builder.Configuration.GetConnectionString("Default")) is { } seedError)
{
    Console.Error.WriteLine(seedError); Environment.ExitCode = 2; return;
}
builder.Services.AddOpenApi(options =>
{
    options.AddDocumentTransformer(SettingsOpenApi.TransformAsync);
    options.AddDocumentTransformer(CatalogOpenApi.TransformAsync);
    options.AddDocumentTransformer(ProductOpenApi.TransformAsync);
    options.AddDocumentTransformer(InventoryDocumentEndpoints.TransformOpenApiAsync);
    options.AddDocumentTransformer(StoreCatalogOpenApi.TransformAsync);
    options.AddDocumentTransformer(CustomerOpenApi.TransformAsync);
    options.AddDocumentTransformer(InteractionOpenApi.TransformAsync);
    options.AddDocumentTransformer(PaymentOpenApi.TransformAsync);
    options.AddDocumentTransformer(ShipmentOpenApi.TransformAsync);
    options.AddDocumentTransformer(AdminOrdersOpenApi.TransformAsync);
    options.AddDocumentTransformer(DashboardOpenApi.TransformAsync);
    options.AddDocumentTransformer(FinanceOpenApi.TransformAsync);
    options.AddDocumentTransformer(StoreCartOpenApi.TransformAsync);
    options.AddDocumentTransformer(StoreCheckoutOpenApi.TransformAsync);
    options.AddDocumentTransformer(StoreOrderLookupOpenApi.TransformAsync);
    options.AddDocumentTransformer(StoreVitalsOpenApi.TransformAsync);
    options.AddDocumentTransformer(StoreNotFoundOpenApi.TransformAsync);
    options.AddDocumentTransformer(StoreTrackingLinkOpenApi.TransformAsync);
    options.AddDocumentTransformer(MarketingOpenApi.TransformAsync);
    options.AddDocumentTransformer(AccountOpenApi.TransformAsync);
    options.AddDocumentTransformer(ProductReviewOpenApi.TransformAsync);
});
builder.Logging.ClearProviders();
// Framework scopes include RequestPath. Keep them out of stdout and log only safe fields explicitly.
builder.Logging.AddJsonConsole(options => options.IncludeScopes = false);
builder.Logging.AddFilter("Microsoft.AspNetCore.Hosting.Diagnostics", LogLevel.Warning);
builder.Logging.AddFilter("Microsoft.AspNetCore.Routing.EndpointMiddleware", LogLevel.Warning);
// Provider exception text/SQL can contain PII or credentials even with parameter logging disabled.
// Application middleware logs a safe event/trace ID for failures instead.
builder.Logging.AddFilter("Microsoft.EntityFrameworkCore.Database.Command", LogLevel.None);
builder.Logging.AddFilter("Microsoft.EntityFrameworkCore.Update", LogLevel.None);
builder.Logging.AddFilter("Microsoft.EntityFrameworkCore.Query", LogLevel.None);
// HttpClient URI logs can expose secrets embedded in URL paths (such as /bot<token>/sendMessage).
builder.Logging.AddFilter("System.Net.Http.HttpClient", LogLevel.None);
builder.Services.AddUseCasesFrom(typeof(ServiceRegistration).Assembly);
builder.Services.AddPlatformPersistence(builder.Configuration, builder.Environment.IsProduction());
builder.Services.AddSingleton<OperationalKeyRing>();
builder.Services.AddNotifications(builder.Configuration, builder.Environment);
builder.Services.AddStaffIdentity(builder.Configuration, builder.Environment.IsProduction());
builder.Services.AddAdminSecurity(builder.Configuration);
builder.Services.AddStoreSecurity();
builder.Services.AddMedia(builder.Configuration, builder.Environment);
builder.Services.AddCatalog();
builder.Services.AddCart();
builder.Services.AddContent();
builder.Services.AddCrm();
builder.Services.AddScoped<TeaPremium.Application.Catalog.IStoreCatalogRead, EfStoreCatalogRead>();
builder.Services.AddScoped<IWebVitalsStore, EfWebVitalsStore>();
builder.Services.AddScoped<IInventoryStockStore, EfInventoryStockStore>();
builder.Services.AddScoped<IInventoryQueries, EfInventoryQueries>();
builder.Services.AddScoped<IStockReportQuery, EfStockReportQuery>();
builder.Services.AddScoped<InventoryMutation>();
builder.Services.AddScoped<IInventoryDocumentStore, EfInventoryDocumentStore>();
builder.Services.AddScoped<ICostCorrectionStore, EfCostCorrectionStore>();
builder.Services.AddScoped<CostCorrections>();
builder.Services.AddScoped<InventoryDocuments>();
builder.Services.AddOrders();
builder.Services.AddPayments();
builder.Services.AddFinance();
builder.Services.AddMarketing();
builder.Services.AddReports();
builder.Services.Configure<OutboxDispatcherOptions>(builder.Configuration.GetSection("OutboxDispatcher"));
builder.Services.Configure<DataRetentionOptions>(builder.Configuration.GetSection(DataRetentionOptions.SectionName));
builder.Services.AddHostedService<OutboxDispatcher>();
// Scaffold/OpenAPI generation can start without a DB. Production supplies this setting.
if (!string.IsNullOrWhiteSpace(builder.Configuration.GetConnectionString("Default")))
{
    builder.Services.AddHostedService<PurgeIdempotencyKeys>();
    builder.Services.AddSingleton<ReconcileInventory>();
    builder.Services.AddHostedService(provider => provider.GetRequiredService<ReconcileInventory>());
    builder.Services.AddSingleton<DailyShopDigestJob>();
    builder.Services.AddHostedService(provider => provider.GetRequiredService<DailyShopDigestJob>());
    builder.Services.AddSingleton<RecomputeCustomerStats>();
    builder.Services.AddHostedService(provider => provider.GetRequiredService<RecomputeCustomerStats>());
    builder.Services.AddSingleton<DataRetentionJob>();
    builder.Services.AddHostedService(provider => provider.GetRequiredService<DataRetentionJob>());
    builder.Services.AddSingleton<ExpireUnpaidOrdersJob>();
    builder.Services.AddHostedService(provider => provider.GetRequiredService<ExpireUnpaidOrdersJob>());
    builder.Services.AddSingleton<ActivateScheduledPricesJob>();
    builder.Services.AddHostedService(provider => provider.GetRequiredService<ActivateScheduledPricesJob>());
    builder.Services.AddSingleton<ArchiveSoldUniqueProductsJob>();
    builder.Services.AddHostedService(provider => provider.GetRequiredService<ArchiveSoldUniqueProductsJob>());
    builder.Services.AddSingleton<SeoAuditJob>();
    builder.Services.AddHostedService(provider => provider.GetRequiredService<SeoAuditJob>());
    builder.Services.AddSingleton<QualifyReferralsJob>();
    builder.Services.AddHostedService(provider => provider.GetRequiredService<QualifyReferralsJob>());
    builder.Services.AddSingleton<SendReviewRequestsJob>();
    builder.Services.AddHostedService(provider => provider.GetRequiredService<SendReviewRequestsJob>());
}
builder.Services.AddHttpContextAccessor();
builder.Services.AddScoped<IAuditContext, HttpAuditContext>();
var app = builder.Build();

if (catalogSeedCommand)
{
    Environment.ExitCode = await SeedCatalogReferenceConsole.RunAsync(app.Services);
    return;
}

if (args is ["bootstrap-owner"])
{
    Environment.ExitCode = await BootstrapOwnerConsole.RunAsync(app.Services);
    return;
}

if (args is ["rotate-data-protection-key"] or ["check-data-protection-keys"])
{
    try
    {
        if (!app.Environment.IsProduction() || string.IsNullOrWhiteSpace(builder.Configuration.GetConnectionString("Default")))
            throw new InvalidOperationException("A production key ring is required.");
        var ring = app.Services.GetRequiredService<OperationalKeyRing>();
        if (args[0] == "rotate-data-protection-key")
            ring.Rotate();
        else
            ring.Check();
        Console.WriteLine("Data Protection key ring verified.");
    }
    catch (Exception error) when (error is not OperationCanceledException)
    {
        Console.Error.WriteLine("Data Protection rotation preflight or activation failed.");
        Environment.ExitCode = 1;
    }
    return;
}

if (importCommand)
{
    Environment.ExitCode = await TeaPremium.Api.AdministrativeData.ImportProvincesConsole.RunAsync(app.Services, args);
    return;
}

if (app.Environment.IsDevelopment() || app.Environment.IsEnvironment("CI"))
    app.MapOpenApi();

app.UseMiddleware<CorrelationIdMiddleware>();
app.UseMiddleware<ProblemExceptionMiddleware>();
if (builder.Configuration.GetSection("Iam:TrustedProxies").Get<string[]>() is { Length: > 0 })
    app.UseForwardedHeaders();
if (!app.Environment.IsDevelopment() && !app.Environment.IsEnvironment("CI")) app.UseHsts();
app.UseMiddleware<AdminTransportMiddleware>();
app.UseMiddleware<StoreTransportMiddleware>();
if (app.Environment.IsProduction())
    app.UseWhen(context => context.Request.Path.StartsWithSegments("/api/v1"), branch =>
        branch.Use(async (context, next) =>
        {
            if (HealthEndpoints.AcceptKeyRing(context.RequestServices))
                await next(context);
            else
            {
                context.Response.Headers.CacheControl = "no-store";
                await HealthEndpoints.Unavailable().ExecuteAsync(context);
            }
        }));
app.UseAuthentication();
app.UseAuthorization();
app.UseMiddleware<AdminSearchQueryMiddleware>();
app.UseMiddleware<AdminCsrfMiddleware>();
app.UseMiddleware<StoreCsrfMiddleware>();
app.UseRateLimiter();
app.UseMiddleware<IdempotencyRequestBufferingMiddleware>();
app.MapStaffIam();
app.MapStoreSecurity();
app.MapCustomerAccount();
app.MapStoreCart();
app.MapStoreCheckout();
app.MapStoreOrderLookup();
app.MapStoreVitals();
app.MapStoreNotFound();
app.MapStoreTrackingLinks();
app.MapSettings();
app.MapOperationalHealth();
app.MapMedia();
app.MapCatalogReference();
app.MapCatalog();
app.MapProducts();
app.MapVariantCodes();
app.MapSalePrices();
app.MapInventory();
app.MapInventoryDocuments();
app.MapStockReports();
app.MapStoreCatalog();
app.MapStoreProductReviews();
app.MapAdminProductReviews();
app.MapContent();
app.MapAdminSeo();
app.MapStoreAdministrativeData();
app.MapCustomers();
app.MapCustomerInteractions();
app.MapCustomerPrivacy();
app.MapAdminOrders();
app.MapPayments();
app.MapShipments();
app.MapReturns();
app.MapExpenses();
app.MapAdminTrackingLinks();
app.MapAdminCampaigns();
app.MapAdminReferrals();
app.MapAdminVouchers();
app.MapFinanceReports();
app.MapDashboard();
app.MapSystemMessages();

app.Run();

public partial class Program;
