using Microsoft.EntityFrameworkCore;
using Npgsql;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Pricing;
using TeaPremium.Application.Results;
using TeaPremium.Domain.Pricing;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.Infrastructure.Pricing;

/// <summary>
/// P5-05 / GAP-P5-09 / 05-api.md:260 (FR-PRC-03):
/// Admin Vouchers CRUD backed by pricing.vouchers with xmin optimistic concurrency and zero-PII audit trail.
/// </summary>
public sealed class EfVoucherStore(AppDbContext db) : IVoucherStore
{
    public async Task<VoucherPage> ListAsync(
        string? status,
        string? kind,
        string? q,
        int page,
        int pageSize,
        CancellationToken ct)
    {
        var query = db.Set<Voucher>().AsNoTracking().AsQueryable();

        if (!string.IsNullOrWhiteSpace(status))
        {
            query = query.Where(v => v.Status == status);
        }

        if (!string.IsNullOrWhiteSpace(kind))
        {
            query = query.Where(v => v.Kind == kind);
        }

        if (!string.IsNullOrWhiteSpace(q))
        {
            var upper = q.Trim().ToUpperInvariant();
            query = query.Where(v => v.Code.Contains(upper));
        }

        var total = await query.LongCountAsync(ct);
        if (total == 0)
        {
            return new VoucherPage([], page, pageSize, 0L);
        }

        var rows = await query
            .OrderByDescending(v => v.CreatedAt)
            .ThenByDescending(v => v.Id)
            .Skip((page - 1) * pageSize)
            .Take(pageSize)
            .ToArrayAsync(ct);

        var customerIds = rows
            .Where(v => v.BoundCustomerId.HasValue)
            .Select(v => v.BoundCustomerId!.Value)
            .Distinct()
            .ToArray();

        var customers = customerIds.Length == 0
            ? new Dictionary<Guid, (string Code, string FullName)>()
            : (await db.Set<Customer>().AsNoTracking()
                .Where(c => customerIds.Contains(c.Id))
                .Select(c => new { c.Id, c.Code, c.FullName })
                .ToArrayAsync(ct))
                .ToDictionary(c => c.Id, c => (c.Code, c.FullName));

        var items = rows.Select(v => ToView(v, customers)).ToArray();
        return new VoucherPage(items, page, pageSize, total);
    }

    public async Task<VoucherView?> GetByIdAsync(Guid id, CancellationToken ct)
    {
        var row = await db.Set<Voucher>().AsNoTracking()
            .SingleOrDefaultAsync(v => v.Id == id, ct);

        if (row is null)
        {
            return null;
        }

        return await MapSingleAsync(row, ct);
    }

    public async Task<Result<VoucherView>> CreateAsync(CreateVoucher command, DateTimeOffset nowUtc, CancellationToken ct)
    {
        var tx = db.Database.CurrentTransaction
            ?? throw new InvalidOperationException("Creating a voucher requires an active transaction.");

        if (command.BoundCustomerId is { } boundId)
        {
            var validCustomer = await db.Set<Customer>().AsNoTracking()
                .AnyAsync(c => c.Id == boundId && c.MergedIntoCustomerId == null && c.ContactStatus != "erased", ct);
            if (!validCustomer)
            {
                return Result.Failure<VoucherView>(Error.BusinessRule(
                    "invalid_bound_customer",
                    "Khách hàng gắn mã giảm giá không tồn tại hoặc không khả dụng."));
            }
        }

        var entity = new Voucher
        {
            Id = Guid.CreateVersion7(),
            Code = command.Code,
            Kind = VoucherRules.KindManual,
            DiscountType = command.DiscountType,
            DiscountValue = command.DiscountValue,
            MaxDiscountVnd = command.MaxDiscountVnd,
            MinOrderVnd = command.MinOrderVnd,
            StartsAt = command.StartsAt.ToUniversalTime().UtcDateTime,
            EndsAt = command.EndsAt.ToUniversalTime().UtcDateTime,
            UsageLimit = command.UsageLimit,
            PerCustomerLimit = command.PerCustomerLimit,
            BoundCustomerId = command.BoundCustomerId,
            UsedCount = 0,
            Status = command.Status ?? VoucherRules.StatusActive,
            CreatedBy = command.CreatedByStaffId,
            CreatedAt = nowUtc.ToUniversalTime().UtcDateTime
        };

        var prior = db.ChangeTracker.Entries()
            .Select(x => x.Entity)
            .ToHashSet(ReferenceEqualityComparer.Instance);

        const string savepoint = "p505_create_voucher";
        await tx.CreateSavepointAsync(savepoint, ct);
        db.Set<Voucher>().Add(entity);
        try
        {
            await db.SaveChangesAsync(ct);
            await tx.ReleaseSavepointAsync(savepoint, ct);
        }
        catch (DbUpdateException ex) when (ex.InnerException is PostgresException
        {
            SqlState: PostgresErrorCodes.UniqueViolation,
            ConstraintName: "ux_vouchers_code"
        })
        {
            await tx.RollbackToSavepointAsync(savepoint, ct);
            foreach (var entry in db.ChangeTracker.Entries().Where(x => !prior.Contains(x.Entity)).ToArray())
            {
                entry.State = EntityState.Detached;
            }

            await tx.ReleaseSavepointAsync(savepoint, ct);
            return Result.Failure<VoucherView>(new Error(
                "voucher_code_exists",
                "Mã giảm giá đã tồn tại.",
                ErrorType.Conflict));
        }

        return Result.Success(await MapSingleAsync(entity, ct));
    }

    public async Task<Result<VoucherView>> PatchAsync(Guid id, PatchVoucherChanges changes, CancellationToken ct)
    {
        if (db.Database.CurrentTransaction is null)
        {
            throw new InvalidOperationException("Updating a voucher requires an active transaction.");
        }

        var row = (await db.Set<Voucher>()
            .FromSqlInterpolated($"SELECT *, xmin FROM pricing.vouchers WHERE id = {id} FOR UPDATE")
            .ToArrayAsync(ct)).SingleOrDefault();

        if (row is null)
        {
            return Result.Failure<VoucherView>(new Error("not_found", "Không tìm thấy mã giảm giá.", ErrorType.NotFound));
        }

        if (row.Version != changes.ExpectedVersion)
        {
            return Result.Failure<VoucherView>(new Error(
                "concurrency_conflict",
                "Mã giảm giá đã bị thay đổi bởi thao tác khác. Vui lòng tải lại.",
                ErrorType.Conflict));
        }

        var nextDiscountType = changes.HasDiscountType ? changes.DiscountType!.Trim() : row.DiscountType;
        var nextDiscountValue = changes.HasDiscountValue ? changes.DiscountValue!.Value : row.DiscountValue;
        var nextMaxDiscountVnd = changes.HasMaxDiscountVnd ? changes.MaxDiscountVnd : row.MaxDiscountVnd;
        var nextMinOrderVnd = changes.HasMinOrderVnd ? changes.MinOrderVnd!.Value : row.MinOrderVnd;
        var nextStartsAt = changes.HasStartsAt ? changes.StartsAt!.Value.ToUniversalTime().UtcDateTime : row.StartsAt;
        var nextEndsAt = changes.HasEndsAt ? changes.EndsAt!.Value.ToUniversalTime().UtcDateTime : row.EndsAt;
        var nextUsageLimit = changes.HasUsageLimit ? changes.UsageLimit : row.UsageLimit;
        var nextPerCustomerLimit = changes.HasPerCustomerLimit ? changes.PerCustomerLimit!.Value : row.PerCustomerLimit;
        var nextBoundCustomerId = changes.HasBoundCustomerId ? changes.BoundCustomerId : row.BoundCustomerId;
        var nextStatus = changes.HasStatus ? changes.Status!.Trim() : row.Status;

        // Protect historical financial terms once a voucher has already been redeemed.
        if (row.UsedCount > 0)
        {
            var mutatesFinancialTerms =
                !string.Equals(nextDiscountType, row.DiscountType, StringComparison.Ordinal)
                || nextDiscountValue != row.DiscountValue
                || nextMaxDiscountVnd != row.MaxDiscountVnd
                || nextBoundCustomerId != row.BoundCustomerId;

            if (mutatesFinancialTerms)
            {
                return Result.Failure<VoucherView>(new Error(
                    "voucher_already_used",
                    "Không thể thay đổi loại giảm, giá trị giảm hoặc khách hàng gắn mã khi voucher đã có lượt sử dụng.",
                    ErrorType.Conflict));
            }
        }

        var errors = new Dictionary<string, string[]>(StringComparer.Ordinal);
        if (!VoucherRules.IsValidDiscountValue(nextDiscountType, nextDiscountValue))
        {
            errors["discountValue"] = ["invalid_discount_value"];
        }

        if (nextDiscountType == VoucherRules.DiscountTypeFixed && nextMaxDiscountVnd is not null)
        {
            errors["maxDiscountVnd"] = ["max_discount_only_for_percent"];
        }

        if (nextEndsAt <= nextStartsAt)
        {
            errors["endsAt"] = ["ends_at_must_be_after_starts_at"];
        }

        if (nextUsageLimit is { } limit && limit < row.UsedCount)
        {
            errors["usageLimit"] = ["usage_limit_below_used_count"];
        }

        if (errors.Count > 0)
        {
            return Result.Failure<VoucherView>(new Error(
                "validation_failed",
                "Thông tin cập nhật mã giảm giá chưa hợp lệ.",
                ErrorType.Validation,
                errors));
        }

        if (changes.HasBoundCustomerId && nextBoundCustomerId is { } boundId && boundId != row.BoundCustomerId)
        {
            var validCustomer = await db.Set<Customer>().AsNoTracking()
                .AnyAsync(c => c.Id == boundId && c.MergedIntoCustomerId == null && c.ContactStatus != "erased", ct);
            if (!validCustomer)
            {
                return Result.Failure<VoucherView>(Error.BusinessRule(
                    "invalid_bound_customer",
                    "Khách hàng gắn mã giảm giá không tồn tại hoặc không khả dụng."));
            }
        }

        row.DiscountType = nextDiscountType;
        row.DiscountValue = nextDiscountValue;
        row.MaxDiscountVnd = nextMaxDiscountVnd;
        row.MinOrderVnd = nextMinOrderVnd;
        row.StartsAt = nextStartsAt;
        row.EndsAt = nextEndsAt;
        row.UsageLimit = nextUsageLimit;
        row.PerCustomerLimit = nextPerCustomerLimit;
        row.BoundCustomerId = nextBoundCustomerId;
        row.Status = nextStatus;

        await db.SaveChangesAsync(ct);
        return Result.Success(await MapSingleAsync(row, ct));
    }

    private async Task<VoucherView> MapSingleAsync(Voucher row, CancellationToken ct)
    {
        var customers = new Dictionary<Guid, (string Code, string FullName)>();
        if (row.BoundCustomerId is { } boundId)
        {
            var customer = await db.Set<Customer>().AsNoTracking()
                .Where(c => c.Id == boundId)
                .Select(c => new { c.Id, c.Code, c.FullName })
                .SingleOrDefaultAsync(ct);
            if (customer is not null)
            {
                customers[customer.Id] = (customer.Code, customer.FullName);
            }
        }

        return ToView(row, customers);
    }

    private static VoucherView ToView(Voucher row, Dictionary<Guid, (string Code, string FullName)> customers)
    {
        string? boundCode = null;
        string? boundName = null;
        if (row.BoundCustomerId is { } boundId && customers.TryGetValue(boundId, out var c))
        {
            boundCode = c.Code;
            boundName = c.FullName;
        }

        return new VoucherView(
            row.Id,
            row.Code,
            row.Kind,
            row.DiscountType,
            row.DiscountValue,
            row.MaxDiscountVnd,
            row.MinOrderVnd,
            new DateTimeOffset(DateTime.SpecifyKind(row.StartsAt, DateTimeKind.Utc)),
            new DateTimeOffset(DateTime.SpecifyKind(row.EndsAt, DateTimeKind.Utc)),
            row.UsageLimit,
            row.PerCustomerLimit,
            row.BoundCustomerId,
            boundCode,
            boundName,
            row.UsedCount,
            row.Status,
            row.CreatedBy,
            new DateTimeOffset(DateTime.SpecifyKind(row.CreatedAt, DateTimeKind.Utc)),
            CatalogVersions.Encode(row.Version));
    }
}
