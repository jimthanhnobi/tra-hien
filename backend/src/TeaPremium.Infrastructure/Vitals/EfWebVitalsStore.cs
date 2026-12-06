using TeaPremium.Application.Vitals;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.Infrastructure.Vitals;

public sealed class EfWebVitalsStore(AppDbContext db) : IWebVitalsStore
{
    public async Task AddSampleAsync(
        string pageType,
        string metric,
        double value,
        string device,
        DateTime recordedAtUtc,
        CancellationToken cancellationToken)
    {
        db.WebVitalsSamples.Add(new WebVitalsSample
        {
            PageType = pageType,
            Metric = metric,
            Value = value,
            Device = device,
            RecordedAt = recordedAtUtc
        });

        await db.SaveChangesAsync(cancellationToken);
    }
}
