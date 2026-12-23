using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using TeaPremium.Application.Media;
using TeaPremium.Application.Outbox;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.Infrastructure.Media;

// Storage is resolved per message: a host without media storage must still deliver every other message type.
public sealed class DeleteMediaFilesHandler(AppDbContext db, IServiceProvider services) : IOutboxHandler
{
    public string MessageType => DeleteMediaFiles.Message;

    public async Task HandleAsync(Guid messageId, string payload, CancellationToken cancellationToken)
    {
        var message = JsonSerializer.Deserialize<DeleteMediaFiles>(payload);
        if (message?.Keys is not { Length: > 0 } keys || string.IsNullOrEmpty(message.Purpose))
            throw new InvalidOperationException("Invalid media delete payload.");

        if (await db.Set<MediaAsset>().AnyAsync(x => keys.Contains(x.StorageKey), cancellationToken))
            throw new InvalidOperationException("Media is still referenced by an asset row.");

        var storage = services.GetRequiredService<IMediaStorage>();
        foreach (var key in keys) await storage.DeleteAssetAsync(key, message.Purpose, cancellationToken);
    }
}
