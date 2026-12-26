using Microsoft.EntityFrameworkCore;
using Npgsql;
using TeaPremium.Application.Crm.Contracts;
using TeaPremium.Application.Results;
using TeaPremium.Application.Time;
using TeaPremium.Domain.Crm;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.Infrastructure.Crm;

// 02-architecture.md §3 / CrmModuleBoundaryRule:
// Strictly touches only crm.* persistence entities (Customer, CustomerAccount, CustomerAddress, Consent) and AuditLog via interceptor.
public sealed class EfStoreCheckoutCustomerPort(AppDbContext db, IClock clock) : IStoreCheckoutCustomerPort
{
    private const int MaxSavedAddressesPerCustomer = 20;

    public async Task<Guid?> ResolveAccountCustomerIdAsync(Guid customerAccountId, CancellationToken ct)
    {
        var row = await (
            from account in db.Set<CustomerAccount>().AsNoTracking()
            join customer in db.Set<Customer>().AsNoTracking() on account.CustomerId equals customer.Id
            where account.Id == customerAccountId
                && account.Status == "active"
                && customer.ContactStatus != "erased"
                && customer.MergedIntoCustomerId == null
            select (Guid?)customer.Id)
            .SingleOrDefaultAsync(ct);

        return row;
    }

    public async Task<CheckoutCustomerReferralEligibility?> GetCustomerReferralEligibilityAsync(
        Guid customerId,
        CancellationToken ct)
    {
        var row = await db.Set<Customer>().AsNoTracking()
            .Where(x => x.Id == customerId && x.MergedIntoCustomerId == null && x.ContactStatus != "erased")
            .Select(x => new CheckoutCustomerReferralEligibility(
                x.Id,
                x.Origin,
                x.HadLegacyPurchase,
                x.DeliveredOrdersCount,
                x.PhoneE164))
            .SingleOrDefaultAsync(ct);

        return row;
    }

    public Task<bool> HasIneligibleCustomerByPhoneAsync(string phoneE164, CancellationToken ct) =>
        db.Set<Customer>().AsNoTracking()
            .AnyAsync(x => x.PhoneE164 == phoneE164
                && x.MergedIntoCustomerId == null
                && (x.Origin == "legacy_import" || x.HadLegacyPurchase || x.DeliveredOrdersCount > 0), ct);

    public async Task<Result<ResolvedOrderCustomer>> LockAccountCustomerForCheckoutAsync(
        Guid customerAccountId,
        bool forUpdate,
        CancellationToken ct)
    {
        RequireTransaction();

        var account = await db.Set<CustomerAccount>().AsNoTracking()
            .SingleOrDefaultAsync(x => x.Id == customerAccountId, ct);

        if (account is null || !string.Equals(account.Status, "active", StringComparison.Ordinal))
        {
            return Result.Failure<ResolvedOrderCustomer>(new Error(
                "forbidden",
                "Tài khoản khách hàng không hợp lệ hoặc đã bị khóa.",
                ErrorType.Forbidden));
        }

        var customer = await LockCustomerByIdAsync(account.CustomerId, forUpdate, ct);
        if (customer is null)
        {
            return Result.Failure<ResolvedOrderCustomer>(new Error(
                "forbidden",
                "Không tìm thấy hồ sơ khách hàng gắn với tài khoản.",
                ErrorType.Forbidden));
        }

        if (string.Equals(customer.ContactStatus, "erased", StringComparison.Ordinal))
        {
            return Result.Failure<ResolvedOrderCustomer>(new Error(
                "customer_erased",
                "Hồ sơ khách hàng đã bị xóa dữ liệu, không thể đặt đơn.",
                ErrorType.Conflict));
        }

        if (customer.MergedIntoCustomerId is not null)
        {
            return Result.Failure<ResolvedOrderCustomer>(new Error(
                "customer_merged",
                "Hồ sơ khách hàng đã được gộp, không thể đặt đơn.",
                ErrorType.Conflict));
        }

        return Result.Success(ToResolved(customer, isNewlyCreated: false));
    }

    public async Task<ResolvedOrderCustomer?> FindAndLockExistingByPhoneForCheckoutAsync(
        string phoneE164,
        bool forUpdate,
        CancellationToken ct)
    {
        RequireTransaction();

        var existingId = await db.Set<Customer>().AsNoTracking()
            .Where(x => x.PhoneE164 == phoneE164 && x.MergedIntoCustomerId == null)
            .Select(x => (Guid?)x.Id)
            .FirstOrDefaultAsync(ct);

        if (existingId is null)
        {
            return null;
        }

        var customer = await LockCustomerByIdAsync(existingId.Value, forUpdate, ct);
        if (customer is null
            || customer.MergedIntoCustomerId is not null
            || string.Equals(customer.ContactStatus, "erased", StringComparison.Ordinal))
        {
            return null;
        }

        return ToResolved(customer, isNewlyCreated: false);
    }

    public async Task<Result<ResolvedOrderCustomer>> EnsureCustomerForWebCheckoutAsync(
        Guid? customerAccountId,
        string fullName,
        string phoneE164,
        string? email,
        string acquisitionSource,
        CancellationToken ct,
        Guid? referredByCustomerId = null)
    {
        var tx = RequireTransaction();
        var nowUtc = clock.UtcNow.UtcDateTime;

        if (customerAccountId is { } accountId)
        {
            var account = await db.Set<CustomerAccount>().AsNoTracking()
                .SingleOrDefaultAsync(x => x.Id == accountId && x.Status == "active", ct);
            if (account is null)
            {
                return Result.Failure<ResolvedOrderCustomer>(new Error(
                    "forbidden",
                    "Tài khoản khách hàng không hợp lệ hoặc đã bị khóa.",
                    ErrorType.Forbidden));
            }

            var tracked = await LoadTrackedCustomerAsync(account.CustomerId, ct);
            if (tracked is null
                || tracked.MergedIntoCustomerId is not null
                || string.Equals(tracked.ContactStatus, "erased", StringComparison.Ordinal))
            {
                return Result.Failure<ResolvedOrderCustomer>(new Error(
                    "customer_erased",
                    "Hồ sơ khách hàng không khả dụng để đặt đơn.",
                    ErrorType.Conflict));
            }

            await FillMissingEmailIfProvidedAsync(tracked, email, nowUtc, ct);
            if (referredByCustomerId is { } refId && tracked.ReferredByCustomerId is null && refId != tracked.Id)
            {
                tracked.ReferredByCustomerId = refId;
                tracked.UpdatedAt = nowUtc;
                await db.SaveChangesAsync(ct);
            }
            return Result.Success(ToResolved(tracked, isNewlyCreated: false));
        }

        // Guest: check existing active customer by phone (BR-CRT-07).
        var existingId = await db.Set<Customer>().AsNoTracking()
            .Where(x => x.PhoneE164 == phoneE164 && x.MergedIntoCustomerId == null)
            .Select(x => (Guid?)x.Id)
            .FirstOrDefaultAsync(ct);

        if (existingId is { } foundId)
        {
            var existing = await LoadTrackedCustomerAsync(foundId, ct);
            if (existing is not null
                && existing.MergedIntoCustomerId is null
                && !string.Equals(existing.ContactStatus, "erased", StringComparison.Ordinal))
            {
                await FillMissingEmailIfProvidedAsync(existing, email, nowUtc, ct);
                if (referredByCustomerId is { } refId && existing.ReferredByCustomerId is null && refId != existing.Id)
                {
                    existing.ReferredByCustomerId = refId;
                    existing.UpdatedAt = nowUtc;
                    await db.SaveChangesAsync(ct);
                }
                return Result.Success(ToResolved(existing, isNewlyCreated: false));
            }
        }

        // Create new web customer (BR-CRT-07 + BR-MKT-09).
        var trimmedName = fullName.Trim();
        var normalizedSource = CustomerRules.AcquisitionSources.Contains(acquisitionSource)
            ? acquisitionSource
            : "direct";

        var sequence = await db.Database
            .SqlQueryRaw<long>("SELECT nextval('crm.customer_code_seq') AS \"Value\"")
            .SingleAsync(ct);
        var code = CustomerRules.FormatCustomerCode(sequence);
        var searchSource = CustomerRules.BuildSearchSource(trimmedName, null, code, phoneE164, email);
        var searchText = await db.Database
            .SqlQuery<string>($"SELECT public.f_unaccent({searchSource}) AS \"Value\"")
            .SingleAsync(ct);

        var entity = new Customer
        {
            Id = Guid.CreateVersion7(),
            Code = code,
            FullName = trimmedName,
            PhoneE164 = phoneE164,
            Email = email,
            ZaloName = null,
            CustomerGroup = "retail",
            IsVip = false,
            Origin = "web",
            AcquisitionSource = normalizedSource,
            ReferredByCustomerId = referredByCustomerId,
            ContactStatus = "active",
            NoteSummary = null,
            HadLegacyPurchase = false,
            FirstDeliveredAt = null,
            LastDeliveredAt = null,
            DeliveredOrdersCount = 0,
            LifetimeValueVnd = 0L,
            LastContactedAt = null,
            SearchText = searchText,
            MergedIntoCustomerId = null,
            ErasedAt = null,
            CreatedBy = null,
            CreatedAt = nowUtc,
            UpdatedAt = nowUtc
        };

        var prior = db.ChangeTracker.Entries()
            .Select(x => x.Entity)
            .ToHashSet(ReferenceEqualityComparer.Instance);

        const string savepoint = "p302_web_customer";
        await tx.CreateSavepointAsync(savepoint, ct);
        db.Set<Customer>().Add(entity);
        try
        {
            await db.SaveChangesAsync(ct);
            await tx.ReleaseSavepointAsync(savepoint, ct);
            return Result.Success(ToResolved(entity, isNewlyCreated: true));
        }
        catch (DbUpdateException ex) when (ex.InnerException is PostgresException
        {
            SqlState: PostgresErrorCodes.UniqueViolation,
            ConstraintName: "ux_customers_phone"
        })
        {
            await tx.RollbackToSavepointAsync(savepoint, ct);
            foreach (var entry in db.ChangeTracker.Entries().Where(x => !prior.Contains(x.Entity)).ToArray())
            {
                entry.State = EntityState.Detached;
            }

            await tx.ReleaseSavepointAsync(savepoint, ct);

            // Re-resolve the raced customer created concurrently (e.g. from Admin quick customer).
            var racedId = await db.Set<Customer>().AsNoTracking()
                .Where(x => x.PhoneE164 == phoneE164 && x.MergedIntoCustomerId == null)
                .Select(x => (Guid?)x.Id)
                .FirstOrDefaultAsync(ct);
            if (racedId is null)
            {
                throw;
            }

            var raced = await LoadTrackedCustomerAsync(racedId.Value, ct);
            if (raced is null)
            {
                throw;
            }

            await FillMissingEmailIfProvidedAsync(raced, email, nowUtc, ct);
            return Result.Success(ToResolved(raced, isNewlyCreated: false));
        }
    }

    public async Task GrantCheckoutMarketingConsentAsync(
        Guid customerId,
        string orderCode,
        Guid? capturedByAccountId,
        DateTimeOffset now,
        CancellationToken ct)
    {
        RequireTransaction();

        const string channel = "zalo_personal";
        const string purpose = "marketing_new_products";
        var nowUtc = now.UtcDateTime;

        var existing = await db.Set<Consent>()
            .SingleOrDefaultAsync(x => x.CustomerId == customerId && x.Channel == channel && x.Purpose == purpose, ct);

        // BR-CRM-09: whoever typed this phone at checkout has not proven they own it, so they may opt in a customer
        // who never answered, but may not undo a withdrawal. Only the account that owns the profile can do that here.
        if (existing is not null
            && string.Equals(existing.Status, CustomerAccountRules.ConsentStatusRevoked, StringComparison.Ordinal)
            && !await IsProfileOwnerAsync(customerId, capturedByAccountId, ct))
        {
            return;
        }

        if (existing is not null)
        {
            existing.Status = "granted";
            existing.Source = "checkout";
            existing.Evidence = orderCode;
            existing.CapturedAt = nowUtc;
            existing.CapturedBy = capturedByAccountId;
        }
        else
        {
            db.Set<Consent>().Add(new Consent
            {
                Id = Guid.CreateVersion7(),
                CustomerId = customerId,
                Channel = channel,
                Purpose = purpose,
                Status = "granted",
                Source = "checkout",
                Evidence = orderCode,
                CapturedAt = nowUtc,
                CapturedBy = capturedByAccountId
            });
        }

        await db.SaveChangesAsync(ct);
    }

    public async Task SaveCheckoutAddressAsync(
        Guid customerId,
        string receiverName,
        string receiverPhoneE164,
        string provinceCode,
        string wardCode,
        string addressLine,
        DateTimeOffset now,
        CancellationToken ct)
    {
        RequireTransaction();

        var existingAddresses = await db.Set<CustomerAddress>().AsNoTracking()
            .Where(x => x.CustomerId == customerId)
            .ToArrayAsync(ct);

        if (existingAddresses.Length >= MaxSavedAddressesPerCustomer)
        {
            return;
        }

        var duplicate = existingAddresses.Any(x =>
            string.Equals(x.ReceiverName, receiverName, StringComparison.Ordinal)
            && string.Equals(x.ReceiverPhone, receiverPhoneE164, StringComparison.Ordinal)
            && string.Equals(x.ProvinceCode, provinceCode, StringComparison.Ordinal)
            && string.Equals(x.WardCode, wardCode, StringComparison.Ordinal)
            && string.Equals(x.AddressLine, addressLine, StringComparison.Ordinal));
        if (duplicate)
        {
            return;
        }

        var hasDefault = existingAddresses.Any(x => x.IsDefault);
        var nowUtc = now.UtcDateTime;

        db.Set<CustomerAddress>().Add(new CustomerAddress
        {
            Id = Guid.CreateVersion7(),
            CustomerId = customerId,
            Label = null,
            ReceiverName = receiverName,
            ReceiverPhone = receiverPhoneE164,
            ProvinceCode = provinceCode,
            WardCode = wardCode,
            WardNameText = null,
            AddressLine = addressLine,
            IsDefault = !hasDefault,
            CreatedAt = nowUtc,
            UpdatedAt = nowUtc
        });

        await db.SaveChangesAsync(ct);
    }

    private async Task<bool> IsProfileOwnerAsync(Guid customerId, Guid? accountId, CancellationToken ct)
    {
        if (accountId is null)
        {
            return false;
        }

        var row = await (
            from account in db.Set<CustomerAccount>().AsNoTracking()
            join customer in db.Set<Customer>().AsNoTracking() on account.CustomerId equals customer.Id
            where account.Id == accountId && customer.Id == customerId
            select new { CustomerCreatedAt = customer.CreatedAt, account.CreatedAt, account.HistoryUnlockedAt })
            .SingleOrDefaultAsync(ct);

        return row is not null
            && CustomerAccountRules.OwnsCustomerProfile(row.CustomerCreatedAt, row.CreatedAt, row.HistoryUnlockedAt);
    }

    private async Task FillMissingEmailIfProvidedAsync(Customer customer, string? email, DateTime nowUtc, CancellationToken ct)
    {
        if (!string.IsNullOrWhiteSpace(customer.Email) || string.IsNullOrWhiteSpace(email))
        {
            return;
        }

        customer.Email = email;
        customer.UpdatedAt = nowUtc;
        var searchSource = CustomerRules.BuildSearchSource(
            customer.FullName,
            customer.ZaloName,
            customer.Code,
            customer.PhoneE164,
            customer.Email);
        customer.SearchText = await db.Database
            .SqlQuery<string>($"SELECT public.f_unaccent({searchSource}) AS \"Value\"")
            .SingleAsync(ct);
        await db.SaveChangesAsync(ct);
    }

    private async Task<Customer?> LockCustomerByIdAsync(Guid customerId, bool forUpdate, CancellationToken ct)
    {
        var query = forUpdate
            ? db.Set<Customer>().FromSqlInterpolated($"SELECT *, xmin FROM crm.customers WHERE id = {customerId} FOR NO KEY UPDATE")
            : db.Set<Customer>().FromSqlInterpolated($"SELECT *, xmin FROM crm.customers WHERE id = {customerId} FOR SHARE");

        return (await query.AsNoTracking().ToArrayAsync(ct)).SingleOrDefault();
    }

    private async Task<Customer?> LoadTrackedCustomerAsync(Guid customerId, CancellationToken ct)
    {
        var local = db.Set<Customer>().Local.SingleOrDefault(x => x.Id == customerId);
        if (local is not null)
        {
            return local;
        }

        return await db.Set<Customer>().SingleOrDefaultAsync(x => x.Id == customerId, ct);
    }

    private Microsoft.EntityFrameworkCore.Storage.IDbContextTransaction RequireTransaction() =>
        db.Database.CurrentTransaction
            ?? throw new InvalidOperationException("Store checkout CRM operations require an active transaction.");

    private static ResolvedOrderCustomer ToResolved(Customer row, bool isNewlyCreated) => new(
        row.Id,
        row.Code,
        row.FullName,
        row.PhoneE164,
        row.Email,
        row.AcquisitionSource,
        row.HadLegacyPurchase,
        row.DeliveredOrdersCount,
        isNewlyCreated,
        row.Origin);
}
