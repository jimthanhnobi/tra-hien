using TeaPremium.Application.Seo;

namespace TeaPremium.Infrastructure.Content;

// Singleton thread-safe snapshot cache holding the most recent SEO Audit report (zero extra DB table).
public sealed class SeoAuditSnapshotCache
{
    private readonly Lock _gate = new();
    private SeoAuditReport? _current;

    public SeoAuditReport? Current
    {
        get
        {
            lock (_gate)
            {
                return _current;
            }
        }
    }

    public void Update(SeoAuditReport report)
    {
        ArgumentNullException.ThrowIfNull(report);
        lock (_gate)
        {
            _current = report;
        }
    }
}
