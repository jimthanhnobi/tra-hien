using Microsoft.EntityFrameworkCore;
using TeaPremium.Application.Media;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.Infrastructure.Media;

public sealed class EfPublicImageAssets(AppDbContext db, MediaStorageOptions options) : IPublicImageAssets
{
    // Customer review photos belong to the reviewer: shop content may not reuse them, or erasing them would be impossible.
    internal static IQueryable<MediaAsset> Query(AppDbContext db) => db.Set<MediaAsset>().AsNoTracking().Where(x => x.Purpose != "evidence" && x.Purpose != "review"
        && (x.MimeType == "image/png" || x.MimeType == "image/jpeg" || x.MimeType == "image/webp" || x.MimeType == "image/avif"));
    public Task<bool> ExistsAsync(Guid assetId, CancellationToken ct) => Query(db).AnyAsync(x => x.Id == assetId, ct);
    public async Task<string?> UrlAsync(Guid assetId, CancellationToken ct)
    {
        var key = await Query(db).Where(x => x.Id == assetId).Select(x => x.StorageKey).SingleOrDefaultAsync(ct);
        return key is null ? null : PublicUrl(options, key);
    }
    public async Task<Dictionary<Guid, PublicImageMetadata>> MetadataByIdAsync(IEnumerable<Guid> assetIds, CancellationToken ct)
    {
        var ids = assetIds.Distinct().ToArray();
        if (ids.Length == 0) return [];
        var rows = await Query(db)
            .Where(x => ids.Contains(x.Id))
            .Select(x => new { x.Id, x.StorageKey, x.Width, x.Height })
            .ToArrayAsync(ct);
        var map = new Dictionary<Guid, PublicImageMetadata>(rows.Length);
        foreach (var row in rows)
            map[row.Id] = new PublicImageMetadata(PublicUrl(options, row.StorageKey), row.Width, row.Height);
        return map;
    }
    public async Task<bool> CanonicalUrlsExistAsync(IReadOnlyCollection<string> urls, CancellationToken ct)
    {
        if (urls.Count == 0) return true;
        var prefix = PublicUrl(options, "");
        if (prefix is null) return false;

        HashSet<string> keys = new(StringComparer.Ordinal);
        foreach (var url in urls)
        {
            if (!url.StartsWith(prefix, StringComparison.Ordinal)) return false;
            var key = Uri.UnescapeDataString(url[prefix.Length..]);
            if (key.Length == 0 || key.Contains('\0') || PublicUrl(options, key) != url) return false;
            keys.Add(key);
        }

        // The canonical URL identifies the asset by its unique storage key.
        // Upload sessions have no matching asset until completion persists the row.
        var requested = keys.ToArray();
        var completed = await Query(db).CountAsync(x => requested.Contains(x.StorageKey), ct);
        return completed == requested.Length;
    }

    internal static string? PublicUrl(MediaStorageOptions options, string key)
        => !Uri.TryCreate(options.PublicBaseUrl, UriKind.Absolute, out var origin) || origin.Scheme != "https"
            ? null : options.PublicBaseUrl.TrimEnd('/') + "/" + string.Join('/', key.Split('/').Select(Uri.EscapeDataString));
}
