using TeaPremium.Application.Seo;

namespace TeaPremium.Infrastructure.Content;

// Singleton thread-safe snapshot cache holding the most recent SEO Audit report (zero extra DB table).
public sealed class SeoAuditSnapshotCache : IDisposable
{
    private readonly Lock _gate = new();
    private readonly SemaphoreSlim _auditSlot = new(1, 1);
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

    /// <summary>Runs <paramref name="audit"/> when no other whole-site audit is running in this process.</summary>
    public async Task<SeoAuditReport> RunExclusiveAsync(
        Func<CancellationToken, Task<SeoAuditReport>> audit, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(audit);
        await _auditSlot.WaitAsync(cancellationToken);
        try
        {
            return await audit(cancellationToken);
        }
        finally
        {
            _auditSlot.Release();
        }
    }

    public void Dispose() => _auditSlot.Dispose();
}
