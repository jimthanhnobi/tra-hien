namespace TeaPremium.Application.Media;

public sealed record PublicImageMetadata(string? Url, int? Width, int? Height);

// Catalog may only reference completed, non-evidence images. No private URL/key crosses this port.
public interface IPublicImageAssets
{
    Task<bool> ExistsAsync(Guid assetId, CancellationToken ct);
    Task<string?> UrlAsync(Guid assetId, CancellationToken ct);
    Task<Dictionary<Guid, PublicImageMetadata>> MetadataByIdAsync(IEnumerable<Guid> assetIds, CancellationToken ct);
    Task<bool> CanonicalUrlsExistAsync(IReadOnlyCollection<string> urls, CancellationToken ct);
}
