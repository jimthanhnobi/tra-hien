using Microsoft.EntityFrameworkCore;
using Npgsql;
using TeaPremium.Application.Crm;
using TeaPremium.Application.Results;
using TeaPremium.Domain.Crm;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.Infrastructure.Crm;

// 02 §3 / CrmModuleBoundaryRule: strictly accesses ONLY schema crm entities (Customer, CustomerInterest).
public sealed class EfCustomerInterestStore(AppDbContext db) : ICustomerInterestStore
{
    private readonly Dictionary<Guid, Customer> _lockedCustomers = [];

    public async Task<CustomerRecord?> LockCustomerAsync(Guid customerId, CancellationToken ct)
    {
        RequireTransaction();
        var row = (await db.Set<Customer>()
            .FromSqlInterpolated($"SELECT *, xmin FROM crm.customers WHERE id = {customerId} FOR NO KEY UPDATE")
            .ToArrayAsync(ct)).SingleOrDefault();
        if (row is null)
        {
            return null;
        }

        _lockedCustomers[customerId] = row;
        return ToRecord(row);
    }

    public async Task<Result<CustomerInterestView>> CreateManualInterestAsync(
        Guid customerId,
        string interestType,
        Guid? refId,
        string? priceBand,
        uint? expectedVersion,
        DateTime nowUtc,
        CancellationToken ct)
    {
        var tx = RequireTransaction();
        var customer = _lockedCustomers[customerId];

        // Check duplicate manual interest only — source='order' with same attribute is allowed (ux_customer_interest includes source).
        var duplicateExists = string.Equals(interestType, CustomerRules.InterestTypePriceBand, StringComparison.Ordinal)
            ? await db.Set<CustomerInterest>().AsNoTracking()
                .AnyAsync(x => x.CustomerId == customerId
                    && x.InterestType == CustomerRules.InterestTypePriceBand
                    && x.PriceBand == priceBand
                    && x.Source == CustomerRules.InterestSourceManual, ct)
            : await db.Set<CustomerInterest>().AsNoTracking()
                .AnyAsync(x => x.CustomerId == customerId
                    && x.InterestType == interestType
                    && x.RefId == refId
                    && x.Source == CustomerRules.InterestSourceManual, ct);
        if (duplicateExists)
        {
            return Result.Failure<CustomerInterestView>(InterestAlreadyExistsError());
        }

        var entity = new CustomerInterest
        {
            Id = Guid.CreateVersion7(),
            CustomerId = customerId,
            InterestType = interestType,
            RefId = refId,
            PriceBand = priceBand,
            Source = CustomerRules.InterestSourceManual,
            Score = 1,
            UpdatedAt = nowUtc
        };

        const string savepoint = "p211_create_interest";
        await tx.CreateSavepointAsync(savepoint, ct);
        try
        {
            db.Set<CustomerInterest>().Add(entity);
            TouchCustomer(customer, expectedVersion, nowUtc);
            await db.SaveChangesAsync(ct);
            await tx.ReleaseSavepointAsync(savepoint, ct);
        }
        catch (DbUpdateConcurrencyException)
        {
            await tx.RollbackToSavepointAsync(savepoint, ct);
            db.ChangeTracker.Clear();
            return Result.Failure<CustomerInterestView>(ConcurrencyError());
        }
        catch (DbUpdateException ex) when (IsUniqueConstraint(ex, "ux_customer_interest"))
        {
            await tx.RollbackToSavepointAsync(savepoint, ct);
            db.ChangeTracker.Clear();
            return Result.Failure<CustomerInterestView>(InterestAlreadyExistsError());
        }

        return Result.Success(new CustomerInterestView(
            entity.Id,
            entity.InterestType,
            entity.RefId,
            entity.PriceBand,
            entity.Source,
            entity.Score,
            entity.UpdatedAt));
    }

    public async Task<Result<bool>> DeleteManualInterestAsync(
        Guid customerId,
        Guid interestId,
        uint? expectedVersion,
        DateTime nowUtc,
        CancellationToken ct)
    {
        var tx = RequireTransaction();
        var customer = _lockedCustomers[customerId];

        var entity = await db.Set<CustomerInterest>()
            .SingleOrDefaultAsync(x => x.Id == interestId && x.CustomerId == customerId, ct);
        if (entity is null)
        {
            return Result.Failure<bool>(new Error("not_found", "Không tìm thấy sở thích khách hàng.", ErrorType.NotFound));
        }

        if (!string.Equals(entity.Source, CustomerRules.InterestSourceManual, StringComparison.Ordinal))
        {
            return Result.Failure<bool>(new Error(
                "order_interest_immutable",
                "Không thể xóa sở thích được hệ thống tạo tự động từ đơn hàng.",
                ErrorType.Conflict));
        }

        const string savepoint = "p211_delete_interest";
        await tx.CreateSavepointAsync(savepoint, ct);
        try
        {
            db.Remove(entity);
            TouchCustomer(customer, expectedVersion, nowUtc);
            await db.SaveChangesAsync(ct);
            await tx.ReleaseSavepointAsync(savepoint, ct);
            return Result.Success(true);
        }
        catch (DbUpdateConcurrencyException)
        {
            await tx.RollbackToSavepointAsync(savepoint, ct);
            db.ChangeTracker.Clear();
            return Result.Failure<bool>(ConcurrencyError());
        }
    }

    private Microsoft.EntityFrameworkCore.Storage.IDbContextTransaction RequireTransaction()
        => db.Database.CurrentTransaction
           ?? throw new InvalidOperationException("Customer interest mutations require an active command transaction.");

    private void TouchCustomer(Customer customer, uint? expectedVersion, DateTime nowUtc)
    {
        customer.UpdatedAt = nowUtc;
        var entry = db.Entry(customer);
        if (expectedVersion is { } ev)
        {
            entry.Property(x => x.Version).OriginalValue = ev;
        }

        entry.Property(x => x.UpdatedAt).IsModified = true;
    }

    private static bool IsUniqueConstraint(DbUpdateException ex, string constraintName)
        => ex.InnerException is PostgresException pg
           && pg.SqlState == PostgresErrorCodes.UniqueViolation
           && string.Equals(pg.ConstraintName, constraintName, StringComparison.Ordinal);

    private static Error ConcurrencyError()
        => new("concurrency_conflict", "Dữ liệu khách hàng đã thay đổi, vui lòng tải lại.", ErrorType.Conflict);

    private static Error InterestAlreadyExistsError()
        => new("interest_already_exists", "Sở thích thủ công này đã tồn tại trên hồ sơ khách hàng.", ErrorType.Conflict);

    private static CustomerRecord ToRecord(Customer row) => new()
    {
        Id = row.Id,
        Code = row.Code,
        FullName = row.FullName,
        PhoneE164 = row.PhoneE164,
        Email = row.Email,
        ZaloName = row.ZaloName,
        CustomerGroup = row.CustomerGroup,
        IsVip = row.IsVip,
        Origin = row.Origin,
        AcquisitionSource = row.AcquisitionSource,
        ReferredByCustomerId = row.ReferredByCustomerId,
        ContactStatus = row.ContactStatus,
        NoteSummary = row.NoteSummary,
        HadLegacyPurchase = row.HadLegacyPurchase,
        FirstDeliveredAt = row.FirstDeliveredAt,
        LastDeliveredAt = row.LastDeliveredAt,
        DeliveredOrdersCount = row.DeliveredOrdersCount,
        LifetimeValueVnd = row.LifetimeValueVnd,
        LastContactedAt = row.LastContactedAt,
        SearchText = row.SearchText,
        MergedIntoCustomerId = row.MergedIntoCustomerId,
        ErasedAt = row.ErasedAt,
        CreatedBy = row.CreatedBy,
        CreatedAt = row.CreatedAt,
        UpdatedAt = row.UpdatedAt,
        Version = row.Version
    };
}
