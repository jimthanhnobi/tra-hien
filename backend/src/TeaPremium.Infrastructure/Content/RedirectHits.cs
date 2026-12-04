using System.Threading.Channels;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.Infrastructure.Content;

public sealed partial class RedirectHits(IServiceScopeFactory scopes, ILogger<RedirectHits> logger) : BackgroundService
{
    private readonly Channel<RedirectSnapshot> hits = Channel.CreateBounded<RedirectSnapshot>(new BoundedChannelOptions(1024)
    {
        SingleReader = true,
        FullMode = BoundedChannelFullMode.DropWrite
    });

    internal void Record(RedirectSnapshot snapshot) => hits.Writer.TryWrite(snapshot);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        while (await hits.Reader.WaitToReadAsync(stoppingToken))
        {
            Dictionary<RedirectSnapshot, int> batch = [];
            for (var i = 0; i < 128 && hits.Reader.TryRead(out var hit); i++)
                batch[hit] = batch.GetValueOrDefault(hit) + 1;

            try
            {
                await using var scope = scopes.CreateAsyncScope();
                var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
                foreach (var (hit, count) in batch)
                    await db.Set<Redirect>().Where(x => x.SourcePath == hit.Source && x.TargetPath == hit.Target &&
                            x.CreatedAt == hit.CreatedAt && x.HitCount <= long.MaxValue - count)
                        .ExecuteUpdateAsync(set => set.SetProperty(x => x.HitCount, x => x.HitCount + count), stoppingToken);
            }
            catch (Exception ex) when (!stoppingToken.IsCancellationRequested)
            {
                LogFailure(logger, ex.GetType().Name);
            }
        }
    }

    [LoggerMessage(Level = LogLevel.Warning, Message = "Không thể ghi lượt tra redirect. Loại lỗi {ErrorType}.")]
    private static partial void LogFailure(ILogger logger, string errorType);
}
