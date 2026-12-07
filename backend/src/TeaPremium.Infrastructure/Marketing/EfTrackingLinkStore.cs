using Microsoft.EntityFrameworkCore;
using Npgsql;
using TeaPremium.Application.Marketing;
using TeaPremium.Application.Results;
using TeaPremium.Domain.Marketing;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.Infrastructure.Marketing;

public sealed class EfTrackingLinkStore(AppDbContext db) : ITrackingLinkStore
{
    private const int MaxGeneratedCodeAttempts = 8;

    public async Task<TrackingLinkPage> ListAsync(
        string? channel,
        bool includeExpired,
        int page,
        int pageSize,
        DateTimeOffset nowUtc,
        CancellationToken ct)
    {
        var now = nowUtc.UtcDateTime;
        var query = db.Set<TrackingLink>().AsNoTracking()
            .Where(x => x.CampaignId == null && x.CustomerId == null);

        if (!string.IsNullOrWhiteSpace(channel))
        {
            query = query.Where(x => x.Channel == channel);
        }

        if (!includeExpired)
        {
            query = query.Where(x => x.ExpiresAt == null || x.ExpiresAt > now);
        }

        var total = await query.CountAsync(ct);
        var items = await query
            .OrderByDescending(x => x.CreatedAt)
            .ThenByDescending(x => x.Id)
            .Skip((page - 1) * pageSize)
            .Take(pageSize)
            .ToListAsync(ct);

        return new TrackingLinkPage(
            items.Select(x => ToView(x, nowUtc)).ToArray(),
            page,
            pageSize,
            total);
    }

    public async Task<TrackingLinkView?> GetByIdAsync(Guid id, DateTimeOffset nowUtc, CancellationToken ct)
    {
        var entity = await db.Set<TrackingLink>().AsNoTracking()
            .SingleOrDefaultAsync(x => x.Id == id, ct);

        return entity is null ? null : ToView(entity, nowUtc);
    }

    public async Task<Result<TrackingLinkView>> CreateAsync(
        string? requestedCode,
        string targetPath,
        string? channel,
        string? label,
        DateTimeOffset? expiresAt,
        Guid actorId,
        DateTimeOffset nowUtc,
        CancellationToken ct)
    {
        var now = nowUtc.UtcDateTime;
        DateTime? expiresAtUtc = expiresAt?.UtcDateTime;

        if (requestedCode is not null)
        {
            var exists = await db.Set<TrackingLink>().AsNoTracking()
                .AnyAsync(x => x.Code == requestedCode, ct);
            if (exists)
            {
                return Result.Failure<TrackingLinkView>(new Error(
                    "tracking_link_code_exists",
                    "Mã liên kết theo dõi đã tồn tại.",
                    ErrorType.Conflict));
            }

            var entity = new TrackingLink
            {
                Id = Guid.CreateVersion7(),
                Code = requestedCode,
                TargetPath = targetPath,
                CampaignId = null,
                CustomerId = null,
                Channel = channel,
                Label = label,
                ClickCount = 0,
                CreatedBy = actorId,
                CreatedAt = now,
                ExpiresAt = expiresAtUtc
            };

            db.Set<TrackingLink>().Add(entity);
            try
            {
                await db.SaveChangesAsync(ct);
                return Result.Success(ToView(entity, nowUtc));
            }
            catch (DbUpdateException ex) when (IsUniqueCodeViolation(ex))
            {
                db.Entry(entity).State = EntityState.Detached;
                return Result.Failure<TrackingLinkView>(new Error(
                    "tracking_link_code_exists",
                    "Mã liên kết theo dõi đã tồn tại.",
                    ErrorType.Conflict));
            }
        }

        for (var attempt = 0; attempt < MaxGeneratedCodeAttempts; attempt++)
        {
            var code = TrackingLinkRules.GenerateCode();
            var exists = await db.Set<TrackingLink>().AsNoTracking()
                .AnyAsync(x => x.Code == code, ct);
            if (exists)
            {
                continue;
            }

            var entity = new TrackingLink
            {
                Id = Guid.CreateVersion7(),
                Code = code,
                TargetPath = targetPath,
                CampaignId = null,
                CustomerId = null,
                Channel = channel,
                Label = label,
                ClickCount = 0,
                CreatedBy = actorId,
                CreatedAt = now,
                ExpiresAt = expiresAtUtc
            };

            db.Set<TrackingLink>().Add(entity);
            try
            {
                await db.SaveChangesAsync(ct);
                return Result.Success(ToView(entity, nowUtc));
            }
            catch (DbUpdateException ex) when (IsUniqueCodeViolation(ex))
            {
                db.Entry(entity).State = EntityState.Detached;
            }
        }

        return Result.Failure<TrackingLinkView>(new Error(
            "tracking_link_code_exhausted",
            "Không thể tạo mã liên kết duy nhất. Vui lòng thử lại.",
            ErrorType.Conflict));
    }

    public async Task<Result<TrackingLinkView>> UpdateAsync(
        Guid id,
        string? targetPath,
        bool hasChannel,
        string? channel,
        bool hasLabel,
        string? label,
        bool hasExpiresAt,
        DateTimeOffset? expiresAt,
        DateTimeOffset nowUtc,
        CancellationToken ct)
    {
        var entity = await db.Set<TrackingLink>()
            .SingleOrDefaultAsync(x => x.Id == id, ct);

        if (entity is null)
        {
            return Result.Failure<TrackingLinkView>(new Error("not_found", "Không tìm thấy liên kết theo dõi.", ErrorType.NotFound));
        }

        if (targetPath is not null)
        {
            entity.TargetPath = targetPath;
        }

        if (hasChannel)
        {
            entity.Channel = channel;
        }

        if (hasLabel)
        {
            entity.Label = label;
        }

        if (hasExpiresAt)
        {
            entity.ExpiresAt = expiresAt?.UtcDateTime;
        }

        await db.SaveChangesAsync(ct);
        return Result.Success(ToView(entity, nowUtc));
    }

    public async Task<Result<bool>> DeleteAsync(Guid id, CancellationToken ct)
    {
        var entity = await db.Set<TrackingLink>()
            .SingleOrDefaultAsync(x => x.Id == id, ct);

        if (entity is null)
        {
            return Result.Failure<bool>(new Error("not_found", "Không tìm thấy liên kết theo dõi.", ErrorType.NotFound));
        }

        var usedByOrder = await db.Set<Order>().AsNoTracking()
            .AnyAsync(o => o.TrackingLinkId == id, ct);
        if (usedByOrder)
        {
            return Result.Failure<bool>(new Error(
                "tracking_link_in_use",
                "Không thể xóa liên kết đã gắn vào đơn hàng.",
                ErrorType.Conflict));
        }

        var usedByRecipient = await db.Set<CampaignRecipient>().AsNoTracking()
            .AnyAsync(r => r.TrackingLinkId == id, ct);
        if (usedByRecipient)
        {
            return Result.Failure<bool>(new Error(
                "tracking_link_in_use",
                "Không thể xóa liên kết thuộc danh sách người nhận chiến dịch.",
                ErrorType.Conflict));
        }

        db.Set<TrackingLink>().Remove(entity);
        try
        {
            await db.SaveChangesAsync(ct);
            return Result.Success(true);
        }
        catch (DbUpdateException ex) when (IsForeignKeyViolation(ex))
        {
            db.Entry(entity).State = EntityState.Detached;
            return Result.Failure<bool>(new Error(
                "tracking_link_in_use",
                "Không thể xóa liên kết đang được sử dụng.",
                ErrorType.Conflict));
        }
    }

    private static bool IsUniqueCodeViolation(DbUpdateException ex)
        => ex.InnerException is PostgresException pg
           && pg.SqlState == PostgresErrorCodes.UniqueViolation
           && string.Equals(pg.ConstraintName, "ux_tracking_links_code", StringComparison.Ordinal);

    private static bool IsForeignKeyViolation(DbUpdateException ex)
        => ex.InnerException is PostgresException pg
           && pg.SqlState == PostgresErrorCodes.ForeignKeyViolation;

    private static TrackingLinkView ToView(TrackingLink entity, DateTimeOffset nowUtc)
    {
        var createdAt = new DateTimeOffset(DateTime.SpecifyKind(entity.CreatedAt, DateTimeKind.Utc));
        DateTimeOffset? expiresAt = entity.ExpiresAt is { } exp
            ? new DateTimeOffset(DateTime.SpecifyKind(exp, DateTimeKind.Utc))
            : null;
        var isExpired = expiresAt is { } expDto && expDto <= nowUtc;

        return new TrackingLinkView(
            entity.Id,
            entity.Code,
            entity.TargetPath,
            entity.CampaignId,
            entity.Channel,
            entity.Label,
            entity.ClickCount,
            createdAt,
            expiresAt,
            isExpired);
    }
}
