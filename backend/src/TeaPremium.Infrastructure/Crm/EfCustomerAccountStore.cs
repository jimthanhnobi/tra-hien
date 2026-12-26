using System.Buffers.Binary;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using TeaPremium.Application.AdministrativeData;
using TeaPremium.Application.Crm;
using TeaPremium.Application.Results;
using TeaPremium.Application.Time;
using TeaPremium.Domain.Crm;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.Infrastructure.Crm;

// 02-architecture.md §6: CustomerAccount password hashing via ASP.NET Core Identity PasswordHasher<CustomerAccount>.
public sealed class CustomerAccountPasswordHasher : ICustomerAccountPasswordHasher
{
    private readonly PasswordHasher<CustomerAccount> _hasher = new();

    private static readonly Lazy<string> DummyHash = new(() =>
        new PasswordHasher<CustomerAccount>().HashPassword(new CustomerAccount(), Guid.NewGuid().ToString("N")));

    public string HashPassword(Guid accountId, string password)
    {
        var account = new CustomerAccount { Id = accountId };
        return _hasher.HashPassword(account, password);
    }

    public CustomerPasswordVerifyResult VerifyPassword(Guid accountId, string passwordHash, string providedPassword)
    {
        var account = new CustomerAccount { Id = accountId };
        var result = _hasher.VerifyHashedPassword(account, passwordHash, providedPassword);
        return result switch
        {
            PasswordVerificationResult.Success => CustomerPasswordVerifyResult.Success,
            PasswordVerificationResult.SuccessRehashNeeded => CustomerPasswordVerifyResult.SuccessRehashNeeded,
            _ => CustomerPasswordVerifyResult.Failed
        };
    }

    public void VerifyDummyPassword(string providedPassword)
    {
        _ = _hasher.VerifyHashedPassword(new CustomerAccount(), DummyHash.Value, providedPassword);
    }
}

// GAP-P305-01: zero-migration tokens via ITimeLimitedDataProtector + IClock payload expiry for deterministic testing.
public sealed class CustomerAccountTokenService(
    IDataProtectionProvider dataProtectionProvider,
    IClock clock) : ICustomerAccountTokenService
{
    private const string PasswordResetPurpose = "password_reset";
    private const string EmailVerificationPurpose = "email_verification";

    private readonly ITimeLimitedDataProtector _passwordResetProtector = dataProtectionProvider
        .CreateProtector("TeaPremium.CustomerAccount.PasswordReset.v1")
        .ToTimeLimitedDataProtector();

    private readonly ITimeLimitedDataProtector _emailVerifyProtector = dataProtectionProvider
        .CreateProtector("TeaPremium.CustomerAccount.EmailVerification.v1")
        .ToTimeLimitedDataProtector();

    private sealed record ProtectedTokenEnvelope(
        Guid AccountId,
        string SecurityStamp,
        string EmailHash,
        string Purpose,
        long IssuedAtUnixSeconds,
        long ExpiresAtUnixSeconds);

    public string CreatePasswordResetToken(Guid accountId, string securityStamp, string normalizedEmail) =>
        CreateToken(
            _passwordResetProtector,
            accountId,
            securityStamp,
            normalizedEmail,
            PasswordResetPurpose,
            CustomerAccountRules.PasswordResetTokenTtl);

    public bool TryValidatePasswordResetToken(string token, out CustomerAccountTokenPayload payload) =>
        TryValidateToken(_passwordResetProtector, token, PasswordResetPurpose, out payload);

    public string CreateEmailVerificationToken(Guid accountId, string securityStamp, string normalizedEmail) =>
        CreateToken(
            _emailVerifyProtector,
            accountId,
            securityStamp,
            normalizedEmail,
            EmailVerificationPurpose,
            CustomerAccountRules.EmailVerificationTokenTtl);

    public bool TryValidateEmailVerificationToken(string token, out CustomerAccountTokenPayload payload) =>
        TryValidateToken(_emailVerifyProtector, token, EmailVerificationPurpose, out payload);

    private string CreateToken(
        ITimeLimitedDataProtector protector,
        Guid accountId,
        string securityStamp,
        string normalizedEmail,
        string purpose,
        TimeSpan lifetime)
    {
        var now = clock.UtcNow;
        var envelope = new ProtectedTokenEnvelope(
            accountId,
            securityStamp,
            CustomerAccountRules.ComputeEmailHash(normalizedEmail),
            purpose,
            now.ToUnixTimeSeconds(),
            now.Add(lifetime).ToUnixTimeSeconds());

        var json = JsonSerializer.Serialize(envelope);
        return protector.Protect(json, lifetime);
    }

    private bool TryValidateToken(
        ITimeLimitedDataProtector protector,
        string token,
        string expectedPurpose,
        out CustomerAccountTokenPayload payload)
    {
        payload = null!;
        if (string.IsNullOrWhiteSpace(token) || token.Length > 4096)
        {
            return false;
        }

        string unprotected;
        try
        {
            unprotected = protector.Unprotect(token);
        }
        catch (CryptographicException)
        {
            return false;
        }

        ProtectedTokenEnvelope? envelope;
        try
        {
            envelope = JsonSerializer.Deserialize<ProtectedTokenEnvelope>(unprotected);
        }
        catch (JsonException)
        {
            return false;
        }

        if (envelope is null
            || envelope.AccountId == Guid.Empty
            || string.IsNullOrWhiteSpace(envelope.SecurityStamp)
            || string.IsNullOrWhiteSpace(envelope.EmailHash)
            || !string.Equals(envelope.Purpose, expectedPurpose, StringComparison.Ordinal))
        {
            return false;
        }

        var nowUnix = clock.UtcNow.ToUnixTimeSeconds();
        if (nowUnix > envelope.ExpiresAtUnixSeconds || nowUnix < envelope.IssuedAtUnixSeconds - 5)
        {
            return false;
        }

        payload = new CustomerAccountTokenPayload(
            envelope.AccountId,
            envelope.SecurityStamp,
            envelope.EmailHash,
            envelope.Purpose);
        return true;
    }
}

public sealed class CustomerAccountAudit(AppDbContext db, IAuditContext actor, IClock clock)
{
    private const string Redacted = "[redacted]";

    public void RecordPhoneVerified(Guid customerId, Guid accountId, bool alreadyVerified, DateTime verifiedAtUtc)
    {
        var actorType = actor.ActorType;
        var actorId = actor.ActorId;
        if (actorType is not ("staff" or "customer" or "system")
            || (actorType == "system" && actorId is not null)
            || (actorType != "system" && actorId is null))
        {
            throw new InvalidOperationException("Audit actor context is invalid.");
        }

        var correlation = actor.CorrelationId;
        if (correlation is not null
            && !Guid.TryParseExact(correlation, "N", out _)
            && !Guid.TryParseExact(correlation, "D", out _))
        {
            correlation = null;
        }

        db.AuditLogs.Add(new AuditLog
        {
            Id = Guid.CreateVersion7(),
            EntityType = "crm.customer_accounts",
            EntityId = accountId,
            Action = "state_change",
            ActorType = actorType,
            ActorId = actorId,
            OccurredAt = clock.UtcNow.UtcDateTime,
            CorrelationId = correlation,
            Changes = JsonSerializer.Serialize(new
            {
                operation = "verify_account_phone",
                customer_id = customerId,
                already_verified = alreadyVerified,
                phone_verified_at = verifiedAtUtc,
                history_unlocked_at = verifiedAtUtc,
                note = Redacted
            })
        });
    }
}

public sealed class EfCustomerAccountSessionValidator(AppDbContext db) : ICustomerAccountSessionValidator
{
    public async Task<bool> IsSessionValidAsync(Guid accountId, string securityStamp, CancellationToken ct)
    {
        if (accountId == Guid.Empty || string.IsNullOrWhiteSpace(securityStamp))
        {
            return false;
        }

        var row = await (
            from account in db.Set<CustomerAccount>().AsNoTracking()
            join customer in db.Set<Customer>().AsNoTracking() on account.CustomerId equals customer.Id
            where account.Id == accountId
                && account.Status == CustomerAccountRules.StatusActive
                && customer.ContactStatus != "erased"
                && customer.MergedIntoCustomerId == null
            select account.SecurityStamp)
            .SingleOrDefaultAsync(ct);

        if (string.IsNullOrEmpty(row))
        {
            return false;
        }

        return CryptographicOperations.FixedTimeEquals(
            Encoding.UTF8.GetBytes(row),
            Encoding.UTF8.GetBytes(securityStamp));
    }
}

public sealed class EfCustomerAccountQueries(
    AppDbContext db,
    IAdministrativeReferenceData adminRef) : ICustomerAccountQueries
{
    public async Task<AccountProfileView?> GetProfileAsync(Guid accountId, CancellationToken ct)
    {
        var row = await (
            from account in db.Set<CustomerAccount>().AsNoTracking()
            join customer in db.Set<Customer>().AsNoTracking() on account.CustomerId equals customer.Id
            where account.Id == accountId
                && account.Status == CustomerAccountRules.StatusActive
                && customer.ContactStatus != "erased"
                && customer.MergedIntoCustomerId == null
            select new
            {
                account.Id,
                account.CustomerId,
                customer.Code,
                customer.FullName,
                CustomerCreatedAt = customer.CreatedAt,
                account.LoginPhone,
                account.Email,
                account.EmailVerifiedAt,
                account.PhoneVerifiedAt,
                account.HistoryUnlockedAt,
                HasPassword = account.PasswordHash != null,
                account.CreatedAt,
                account.LastLoginAt
            })
            .SingleOrDefaultAsync(ct);

        if (row is null || string.IsNullOrEmpty(row.LoginPhone))
        {
            return null;
        }

        var providers = await db.Set<CustomerLogin>().AsNoTracking()
            .Where(x => x.AccountId == accountId)
            .OrderBy(x => x.Provider)
            .Select(x => x.Provider)
            .Distinct()
            .ToArrayAsync(ct);

        var profileLocked = !CustomerAccountRules.OwnsCustomerProfile(
            row.CustomerCreatedAt, row.CreatedAt, row.HistoryUnlockedAt);
        return new AccountProfileView(
            AccountId: row.Id,
            CustomerId: row.CustomerId,
            CustomerCode: profileLocked ? null : row.Code,
            FullName: profileLocked ? null : row.FullName,
            PhoneE164: row.LoginPhone,
            Email: row.Email,
            EmailVerifiedAt: ToOffset(row.EmailVerifiedAt),
            PhoneVerifiedAt: ToOffset(row.PhoneVerifiedAt),
            HistoryUnlockedAt: ToOffset(row.HistoryUnlockedAt),
            ProfileLocked: profileLocked,
            HasPassword: row.HasPassword,
            LinkedProviders: providers,
            CreatedAt: ToOffset(row.CreatedAt),
            LastLoginAt: ToOffset(row.LastLoginAt));
    }

    public async Task<CustomerAccountScope?> GetActiveScopeAsync(Guid accountId, CancellationToken ct)
    {
        var row = await (
            from account in db.Set<CustomerAccount>().AsNoTracking()
            join customer in db.Set<Customer>().AsNoTracking() on account.CustomerId equals customer.Id
            where account.Id == accountId
                && account.Status == CustomerAccountRules.StatusActive
                && customer.ContactStatus != "erased"
                && customer.MergedIntoCustomerId == null
            select new CustomerAccountScope(
                account.Id,
                account.CustomerId,
                account.CreatedAt,
                account.HistoryUnlockedAt))
            .SingleOrDefaultAsync(ct);

        return row;
    }

    public async Task<IReadOnlyList<AccountAddressView>> ListAddressesAsync(Guid accountId, CancellationToken ct)
    {
        var scope = await GetActiveScopeAsync(accountId, ct);
        if (scope is null)
        {
            return [];
        }

        var query = db.Set<CustomerAddress>().AsNoTracking()
            .Where(x => x.CustomerId == scope.CustomerId);

        if (scope.HistoryUnlockedAtUtc is null)
        {
            var cutoff = CustomerAccountRules.TruncateToMicrosecondsUtc(scope.AccountCreatedAtUtc);
            query = query.Where(x => x.CreatedAt >= cutoff);
        }

        var rows = await query
            .OrderByDescending(x => x.IsDefault)
            .ThenBy(x => x.CreatedAt)
            .ThenBy(x => x.Id)
            .ToArrayAsync(ct);

        if (rows.Length == 0)
        {
            return [];
        }

        var locations = await adminRef.ResolveLocationsAsync(
            rows.Select(x => (x.ProvinceCode, x.WardCode)).ToArray(), ct);

        return rows.Select(x =>
        {
            locations.TryGetValue((x.ProvinceCode, x.WardCode), out var loc);
            return new AccountAddressView(
                x.Id,
                x.Label,
                x.ReceiverName,
                x.ReceiverPhone,
                x.ProvinceCode,
                loc?.ProvinceName ?? "",
                x.WardCode,
                loc?.WardName,
                x.WardNameText,
                x.AddressLine,
                x.IsDefault,
                loc?.IsLocationActive ?? false,
                ToOffset(x.CreatedAt),
                ToOffset(x.UpdatedAt));
        }).ToArray();
    }

    public async Task<Result<AccountConsentsView>> GetConsentsAsync(Guid accountId, CancellationToken ct)
    {
        var row = await (
            from account in db.Set<CustomerAccount>().AsNoTracking()
            join customer in db.Set<Customer>().AsNoTracking() on account.CustomerId equals customer.Id
            where account.Id == accountId
                && account.Status == CustomerAccountRules.StatusActive
                && customer.ContactStatus != "erased"
                && customer.MergedIntoCustomerId == null
            select new
            {
                account.CustomerId,
                account.CreatedAt,
                account.HistoryUnlockedAt,
                CustomerCreatedAt = customer.CreatedAt,
                customer.ContactStatus
            })
            .SingleOrDefaultAsync(ct);

        if (row is null)
        {
            return Result.Failure<AccountConsentsView>(new Error("not_found", "Không tìm thấy tài khoản.", ErrorType.NotFound));
        }

        if (!CustomerAccountRules.OwnsCustomerProfile(row.CustomerCreatedAt, row.CreatedAt, row.HistoryUnlockedAt))
        {
            return Result.Failure<AccountConsentsView>(CustomerAccountErrors.PhoneVerificationRequired());
        }

        var consents = await db.Set<Consent>().AsNoTracking()
            .Where(x => x.CustomerId == row.CustomerId)
            .ToArrayAsync(ct);

        return Result.Success(BuildConsentsView(
            doNotContact: string.Equals(row.ContactStatus, "do_not_contact", StringComparison.Ordinal),
            consents));
    }

    internal static AccountConsentsView BuildConsentsView(bool doNotContact, IReadOnlyList<Consent> rows)
    {
        var byPair = new Dictionary<(string Channel, string Purpose), Consent>(rows.Count);
        foreach (var consent in rows)
        {
            byPair[(consent.Channel, consent.Purpose)] = consent;
        }

        var items = new List<AccountConsentItemView>(CustomerAccountRules.MaxAccountConsentMatrixSize);
        foreach (var channel in CustomerAccountRules.AccountConsentChannels)
        {
            foreach (var purpose in CustomerAccountRules.AccountConsentPurposes)
            {
                if (byPair.TryGetValue((channel, purpose), out var existing))
                {
                    var granted = string.Equals(existing.Status, CustomerAccountRules.ConsentStatusGranted, StringComparison.Ordinal);
                    var capturedAt = ToOffset(existing.CapturedAt);
                    items.Add(new AccountConsentItemView(
                        Channel: channel,
                        Purpose: purpose,
                        Granted: granted,
                        Status: existing.Status,
                        Source: existing.Source,
                        CapturedAt: capturedAt,
                        GrantedAt: granted ? capturedAt : null,
                        RevokedAt: granted ? null : capturedAt));
                }
                else
                {
                    items.Add(new AccountConsentItemView(
                        Channel: channel,
                        Purpose: purpose,
                        Granted: false,
                        Status: CustomerAccountRules.ConsentStatusNotSet,
                        Source: null,
                        CapturedAt: null,
                        GrantedAt: null,
                        RevokedAt: null));
                }
            }
        }

        return new AccountConsentsView(doNotContact, items);
    }

    private static DateTimeOffset ToOffset(DateTime value) =>
        new(DateTime.SpecifyKind(value, DateTimeKind.Utc));

    private static DateTimeOffset? ToOffset(DateTime? value) =>
        value is { } dt ? new DateTimeOffset(DateTime.SpecifyKind(dt, DateTimeKind.Utc)) : null;
}

// 02-architecture.md §3 / CrmModuleBoundaryRule: strictly accesses only schema crm entities and platform.audit_logs.
public sealed class EfCustomerAccountStore(
    AppDbContext db,
    ICustomerAccountQueries accountQueries,
    ICustomerQueries customerQueries,
    IAdministrativeReferenceData adminRef,
    CustomerAccountAudit accountAudit) : ICustomerAccountStore
{
    public async Task AcquirePhoneRegistrationLockAsync(string phoneE164, CancellationToken ct)
    {
        RequireTransaction();
        var lockKey = ComputePhoneLockKey(phoneE164);
        await db.Database.ExecuteSqlInterpolatedAsync($"SELECT pg_catalog.pg_advisory_xact_lock({lockKey})", ct);
    }

    public async Task<CustomerAccountRecord?> LockByIdAsync(Guid accountId, CancellationToken ct)
    {
        RequireTransaction();
        var account = (await db.Set<CustomerAccount>()
            .FromSqlInterpolated($"SELECT * FROM crm.customer_accounts WHERE id = {accountId} FOR UPDATE")
            .ToArrayAsync(ct)).SingleOrDefault();
        if (account is null)
        {
            return null;
        }

        var customer = await db.Set<Customer>().AsNoTracking()
            .SingleOrDefaultAsync(x => x.Id == account.CustomerId, ct);
        return customer is null ? null : ToRecord(account, customer);
    }

    public async Task<CustomerAccountRecord?> LockByPhoneAsync(string phoneE164, CancellationToken ct)
    {
        RequireTransaction();
        var account = (await db.Set<CustomerAccount>()
            .FromSqlInterpolated($"SELECT * FROM crm.customer_accounts WHERE login_phone = {phoneE164} FOR UPDATE")
            .ToArrayAsync(ct)).SingleOrDefault();
        if (account is null)
        {
            return null;
        }

        var customer = await db.Set<Customer>().AsNoTracking()
            .SingleOrDefaultAsync(x => x.Id == account.CustomerId, ct);
        return customer is null ? null : ToRecord(account, customer);
    }

    public async Task<CustomerAccountRecord?> LockByEmailAsync(string normalizedEmail, CancellationToken ct)
    {
        RequireTransaction();
        var account = (await db.Set<CustomerAccount>()
            .FromSqlInterpolated($"SELECT * FROM crm.customer_accounts WHERE lower(email) = {normalizedEmail} FOR UPDATE")
            .ToArrayAsync(ct)).SingleOrDefault();
        if (account is null)
        {
            return null;
        }

        var customer = await db.Set<Customer>().AsNoTracking()
            .SingleOrDefaultAsync(x => x.Id == account.CustomerId, ct);
        return customer is null ? null : ToRecord(account, customer);
    }

    public async Task<CustomerAccountRecord?> LockByExternalLoginAsync(string provider, string providerKey, CancellationToken ct)
    {
        RequireTransaction();
        var accountId = await db.Set<CustomerLogin>().AsNoTracking()
            .Where(x => x.Provider == provider && x.ProviderKey == providerKey)
            .Select(x => (Guid?)x.AccountId)
            .SingleOrDefaultAsync(ct);

        return accountId is { } id ? await LockByIdAsync(id, ct) : null;
    }

    public async Task<Result<AccountProfileView>> RegisterWithPasswordAsync(
        string phoneE164,
        string fullName,
        string passwordHash,
        string? normalizedEmail,
        string securityStamp,
        string acquisitionSource,
        DateTime nowUtc,
        CancellationToken ct)
    {
        var tx = RequireTransaction();

        if (await db.Set<CustomerAccount>().AsNoTracking().AnyAsync(x => x.LoginPhone == phoneE164, ct))
        {
            return Result.Failure<AccountProfileView>(AccountExistsError());
        }

        if (normalizedEmail is not null && await AccountEmailExistsAsync(normalizedEmail, null, ct))
        {
            return Result.Failure<AccountProfileView>(EmailExistsError());
        }

        var customerResult = await ResolveOrCreateCustomerForRegistrationAsync(phoneE164, fullName, normalizedEmail, acquisitionSource, nowUtc, ct);
        if (!customerResult.IsSuccess)
        {
            return Result.Failure<AccountProfileView>(customerResult.Error);
        }

        var customer = customerResult.Value;
        if (await db.Set<CustomerAccount>().AsNoTracking().AnyAsync(x => x.CustomerId == customer.Id, ct))
        {
            return Result.Failure<AccountProfileView>(AccountExistsError());
        }

        var account = new CustomerAccount
        {
            Id = Guid.CreateVersion7(),
            CustomerId = customer.Id,
            LoginPhone = phoneE164,
            PasswordHash = passwordHash,
            Email = normalizedEmail,
            EmailVerifiedAt = null,
            PhoneVerifiedAt = null,
            HistoryUnlockedAt = null,
            Status = CustomerAccountRules.StatusActive,
            FailedLoginCount = 0,
            LockoutEnd = null,
            SecurityStamp = securityStamp,
            CreatedAt = nowUtc,
            LastLoginAt = nowUtc
        };

        const string savepoint = "p305_register_account";
        await tx.CreateSavepointAsync(savepoint, ct);
        db.Set<CustomerAccount>().Add(account);
        try
        {
            await db.SaveChangesAsync(ct);
            await tx.ReleaseSavepointAsync(savepoint, ct);
        }
        catch (DbUpdateException ex) when (IsUniqueConstraint(ex, "ux_customer_accounts_login_phone")
            || IsUniqueConstraint(ex, "ux_customer_accounts_customer_id"))
        {
            await tx.RollbackToSavepointAsync(savepoint, ct);
            db.ChangeTracker.Clear();
            return Result.Failure<AccountProfileView>(AccountExistsError());
        }
        catch (DbUpdateException ex) when (IsUniqueConstraint(ex, "ux_account_email"))
        {
            await tx.RollbackToSavepointAsync(savepoint, ct);
            db.ChangeTracker.Clear();
            return Result.Failure<AccountProfileView>(EmailExistsError());
        }

        var profile = await accountQueries.GetProfileAsync(account.Id, ct);
        return profile is null
            ? throw new InvalidOperationException("Created customer account could not be reloaded.")
            : Result.Success(profile);
    }

    public async Task<Result<AccountProfileView>> CompleteGoogleRegistrationAsync(
        string providerKey,
        string? googleEmail,
        bool googleEmailVerified,
        string phoneE164,
        string fullName,
        string securityStamp,
        string acquisitionSource,
        DateTime nowUtc,
        CancellationToken ct)
    {
        var tx = RequireTransaction();

        if (await db.Set<CustomerAccount>().AsNoTracking().AnyAsync(x => x.LoginPhone == phoneE164, ct))
        {
            return Result.Failure<AccountProfileView>(AccountExistsError());
        }

        if (await db.Set<CustomerLogin>().AsNoTracking()
            .AnyAsync(x => x.Provider == CustomerAccountRules.ProviderGoogle && x.ProviderKey == providerKey, ct))
        {
            return Result.Failure<AccountProfileView>(AccountExistsError());
        }

        if (googleEmail is not null && await AccountEmailExistsAsync(googleEmail, null, ct))
        {
            return Result.Failure<AccountProfileView>(EmailExistsError());
        }

        var customerResult = await ResolveOrCreateCustomerForRegistrationAsync(phoneE164, fullName, googleEmail, acquisitionSource, nowUtc, ct);
        if (!customerResult.IsSuccess)
        {
            return Result.Failure<AccountProfileView>(customerResult.Error);
        }

        var customer = customerResult.Value;
        if (await db.Set<CustomerAccount>().AsNoTracking().AnyAsync(x => x.CustomerId == customer.Id, ct))
        {
            return Result.Failure<AccountProfileView>(AccountExistsError());
        }

        var account = new CustomerAccount
        {
            Id = Guid.CreateVersion7(),
            CustomerId = customer.Id,
            LoginPhone = phoneE164,
            PasswordHash = null,
            Email = googleEmail,
            EmailVerifiedAt = googleEmailVerified && googleEmail is not null ? nowUtc : null,
            PhoneVerifiedAt = null,
            HistoryUnlockedAt = null,
            Status = CustomerAccountRules.StatusActive,
            FailedLoginCount = 0,
            LockoutEnd = null,
            SecurityStamp = securityStamp,
            CreatedAt = nowUtc,
            LastLoginAt = nowUtc
        };

        var login = new CustomerLogin
        {
            Provider = CustomerAccountRules.ProviderGoogle,
            ProviderKey = providerKey,
            AccountId = account.Id,
            Email = googleEmail,
            CreatedAt = nowUtc
        };

        const string savepoint = "p305_complete_google";
        await tx.CreateSavepointAsync(savepoint, ct);
        db.Set<CustomerAccount>().Add(account);
        db.Set<CustomerLogin>().Add(login);
        try
        {
            await db.SaveChangesAsync(ct);
            await tx.ReleaseSavepointAsync(savepoint, ct);
        }
        catch (DbUpdateException ex) when (IsUniqueConstraint(ex, "ux_customer_accounts_login_phone")
            || IsUniqueConstraint(ex, "ux_customer_accounts_customer_id")
            || IsUniqueConstraint(ex, "pk_customer_logins"))
        {
            await tx.RollbackToSavepointAsync(savepoint, ct);
            db.ChangeTracker.Clear();
            return Result.Failure<AccountProfileView>(AccountExistsError());
        }
        catch (DbUpdateException ex) when (IsUniqueConstraint(ex, "ux_account_email"))
        {
            await tx.RollbackToSavepointAsync(savepoint, ct);
            db.ChangeTracker.Clear();
            return Result.Failure<AccountProfileView>(EmailExistsError());
        }

        var profile = await accountQueries.GetProfileAsync(account.Id, ct);
        return profile is null
            ? throw new InvalidOperationException("Created Google customer account could not be reloaded.")
            : Result.Success(profile);
    }

    public async Task<Result<bool>> LinkExternalLoginAsync(
        Guid accountId,
        string provider,
        string providerKey,
        string? email,
        DateTime nowUtc,
        CancellationToken ct)
    {
        var tx = RequireTransaction();
        const string savepoint = "p305_link_google";
        await tx.CreateSavepointAsync(savepoint, ct);
        db.Set<CustomerLogin>().Add(new CustomerLogin
        {
            Provider = provider,
            ProviderKey = providerKey,
            AccountId = accountId,
            Email = email,
            CreatedAt = nowUtc
        });
        try
        {
            await db.SaveChangesAsync(ct);
            await tx.ReleaseSavepointAsync(savepoint, ct);
            return Result.Success(true);
        }
        catch (DbUpdateException ex) when (IsUniqueConstraint(ex, "pk_customer_logins"))
        {
            await tx.RollbackToSavepointAsync(savepoint, ct);
            db.ChangeTracker.Clear();
            return Result.Failure<bool>(AccountExistsError());
        }
    }

    public async Task UpdateLoginFailureAsync(Guid accountId, int failedCount, DateTime? lockoutEndUtc, CancellationToken ct)
    {
        RequireTransaction();
        var account = await LoadTrackedAccountAsync(accountId, ct)
            ?? throw new InvalidOperationException("Locked customer account is unavailable.");
        account.FailedLoginCount = failedCount;
        account.LockoutEnd = lockoutEndUtc;
        await db.SaveChangesAsync(ct);
    }

    public async Task UpdateLoginSuccessAsync(Guid accountId, string? rehashedPassword, DateTime nowUtc, CancellationToken ct)
    {
        RequireTransaction();
        var account = await LoadTrackedAccountAsync(accountId, ct)
            ?? throw new InvalidOperationException("Locked customer account is unavailable.");
        if (rehashedPassword is not null)
        {
            account.PasswordHash = rehashedPassword;
        }

        account.FailedLoginCount = 0;
        account.LockoutEnd = null;
        account.LastLoginAt = nowUtc;
        await db.SaveChangesAsync(ct);
    }

    public async Task UpdatePasswordAndStampAsync(
        Guid accountId,
        string newPasswordHash,
        string newSecurityStamp,
        bool clearLockout,
        DateTime nowUtc,
        CancellationToken ct)
    {
        RequireTransaction();
        var account = await LoadTrackedAccountAsync(accountId, ct)
            ?? throw new InvalidOperationException("Locked customer account is unavailable.");
        account.PasswordHash = newPasswordHash;
        account.SecurityStamp = newSecurityStamp;
        if (clearLockout)
        {
            account.FailedLoginCount = 0;
            account.LockoutEnd = null;
        }

        await db.SaveChangesAsync(ct);
    }

    public async Task MarkEmailVerifiedAsync(Guid accountId, DateTime verifiedAtUtc, CancellationToken ct)
    {
        RequireTransaction();
        var account = await LoadTrackedAccountAsync(accountId, ct)
            ?? throw new InvalidOperationException("Locked customer account is unavailable.");
        account.EmailVerifiedAt = verifiedAtUtc;
        await db.SaveChangesAsync(ct);
    }

    public async Task<Result<AccountProfileView>> UpdateProfileAsync(
        Guid accountId,
        string? newFullName,
        bool hasFullName,
        string? newNormalizedEmail,
        bool hasEmail,
        DateTime nowUtc,
        CancellationToken ct)
    {
        var tx = RequireTransaction();
        var locked = await LockActiveCustomerAndAccountAsync(accountId, ct);
        if (!locked.IsSuccess)
        {
            return Result.Failure<AccountProfileView>(locked.Error);
        }

        var (customer, account) = locked.Value;
        var ownsProfile = CustomerAccountRules.OwnsCustomerProfile(customer.CreatedAt, account.CreatedAt, account.HistoryUnlockedAt);
        if (hasFullName && !ownsProfile)
        {
            return Result.Failure<AccountProfileView>(CustomerAccountErrors.PhoneVerificationRequired());
        }

        var customerChanged = false;
        if (hasFullName && !string.Equals(customer.FullName, newFullName, StringComparison.Ordinal))
        {
            customer.FullName = newFullName!;
            customerChanged = true;
        }

        if (hasEmail)
        {
            var oldNormalized = string.IsNullOrWhiteSpace(account.Email)
                ? null
                : account.Email.Trim().ToLowerInvariant();
            if (!string.Equals(oldNormalized, newNormalizedEmail, StringComparison.Ordinal))
            {
                if (newNormalizedEmail is not null && await AccountEmailExistsAsync(newNormalizedEmail, account.Id, ct))
                {
                    return Result.Failure<AccountProfileView>(EmailExistsError());
                }

                account.Email = newNormalizedEmail;
                account.EmailVerifiedAt = null;

                var customerEmailNorm = string.IsNullOrWhiteSpace(customer.Email)
                    ? null
                    : customer.Email.Trim().ToLowerInvariant();
                if (ownsProfile
                    && (customerEmailNorm is null || string.Equals(customerEmailNorm, oldNormalized, StringComparison.Ordinal)))
                {
                    customer.Email = newNormalizedEmail;
                    customerChanged = true;
                }
            }
        }

        if (customerChanged)
        {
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
        }

        const string savepoint = "p305_patch_profile";
        await tx.CreateSavepointAsync(savepoint, ct);
        try
        {
            await db.SaveChangesAsync(ct);
            await tx.ReleaseSavepointAsync(savepoint, ct);
        }
        catch (DbUpdateException ex) when (IsUniqueConstraint(ex, "ux_account_email"))
        {
            await tx.RollbackToSavepointAsync(savepoint, ct);
            db.ChangeTracker.Clear();
            return Result.Failure<AccountProfileView>(EmailExistsError());
        }

        var profile = await accountQueries.GetProfileAsync(account.Id, ct);
        return profile is null
            ? throw new InvalidOperationException("Updated customer account could not be reloaded.")
            : Result.Success(profile);
    }

    public async Task<CustomerAddressRecord?> LoadVisibleAddressForAccountAsync(Guid accountId, Guid addressId, CancellationToken ct)
    {
        var scope = await accountQueries.GetActiveScopeAsync(accountId, ct);
        if (scope is null)
        {
            return null;
        }

        var row = await db.Set<CustomerAddress>().AsNoTracking()
            .SingleOrDefaultAsync(x => x.Id == addressId && x.CustomerId == scope.CustomerId, ct);
        if (row is null)
        {
            return null;
        }

        if (!CustomerAccountRules.IsAddressVisibleToAccount(row.CreatedAt, scope.AccountCreatedAtUtc, scope.HistoryUnlockedAtUtc))
        {
            return null;
        }

        return new CustomerAddressRecord
        {
            Id = row.Id,
            CustomerId = row.CustomerId,
            Label = row.Label,
            ReceiverName = row.ReceiverName,
            ReceiverPhone = row.ReceiverPhone,
            ProvinceCode = row.ProvinceCode,
            WardCode = row.WardCode,
            WardNameText = row.WardNameText,
            AddressLine = row.AddressLine,
            IsDefault = row.IsDefault,
            CreatedAt = row.CreatedAt,
            UpdatedAt = row.UpdatedAt
        };
    }

    public async Task<int> CountVisibleAddressesForAccountAsync(Guid accountId, CancellationToken ct)
    {
        var scope = await accountQueries.GetActiveScopeAsync(accountId, ct);
        if (scope is null)
        {
            return 0;
        }

        var query = db.Set<CustomerAddress>().AsNoTracking()
            .Where(x => x.CustomerId == scope.CustomerId);
        if (scope.HistoryUnlockedAtUtc is null)
        {
            var cutoff = CustomerAccountRules.TruncateToMicrosecondsUtc(scope.AccountCreatedAtUtc);
            query = query.Where(x => x.CreatedAt >= cutoff);
        }

        return await query.CountAsync(ct);
    }

    public async Task<Result<AccountAddressView>> CreateAccountAddressAsync(
        Guid accountId,
        CustomerAddressRecord address,
        DateTime nowUtc,
        CancellationToken ct)
    {
        RequireTransaction();
        var locked = await LockActiveCustomerAndAccountAsync(accountId, ct);
        if (!locked.IsSuccess)
        {
            return Result.Failure<AccountAddressView>(locked.Error);
        }

        var (_, account) = locked.Value;

        // Re-check 20-address cap under lock.
        var visibleQuery = db.Set<CustomerAddress>().AsNoTracking()
            .Where(x => x.CustomerId == account.CustomerId);
        if (account.HistoryUnlockedAt is null)
        {
            var cutoff = CustomerAccountRules.TruncateToMicrosecondsUtc(account.CreatedAt);
            visibleQuery = visibleQuery.Where(x => x.CreatedAt >= cutoff);
        }
        if (await visibleQuery.CountAsync(ct) >= CustomerAccountRules.MaxAddressesPerAccount)
        {
            return Result.Failure<AccountAddressView>(new Error(
                "address_limit_exceeded",
                $"Mỗi tài khoản chỉ được lưu tối đa {CustomerAccountRules.MaxAddressesPerAccount} địa chỉ.",
                ErrorType.BusinessRule));
        }

        // Clear any existing default before inserting a new default row (ux_customer_default_address is non-deferrable).
        if (address.IsDefault)
        {
            await ClearDefaultAddressAsync(account.CustomerId, null, nowUtc, ct);
        }

        var entity = new CustomerAddress
        {
            Id = address.Id,
            CustomerId = account.CustomerId,
            Label = address.Label,
            ReceiverName = address.ReceiverName,
            ReceiverPhone = address.ReceiverPhone,
            ProvinceCode = address.ProvinceCode,
            WardCode = address.WardCode,
            WardNameText = address.WardNameText,
            AddressLine = address.AddressLine,
            IsDefault = address.IsDefault,
            CreatedAt = nowUtc,
            UpdatedAt = nowUtc
        };
        db.Add(entity);
        await db.SaveChangesAsync(ct);

        return Result.Success(await BuildAccountAddressViewAsync(entity, ct));
    }

    public async Task<Result<AccountAddressView>> UpdateAccountAddressAsync(
        Guid accountId,
        CustomerAddressRecord address,
        DateTime nowUtc,
        CancellationToken ct)
    {
        RequireTransaction();
        var locked = await LockActiveCustomerAndAccountAsync(accountId, ct);
        if (!locked.IsSuccess)
        {
            return Result.Failure<AccountAddressView>(locked.Error);
        }

        var (_, account) = locked.Value;

        var entity = await db.Set<CustomerAddress>()
            .SingleOrDefaultAsync(x => x.Id == address.Id && x.CustomerId == account.CustomerId, ct);
        if (entity is null
            || !CustomerAccountRules.IsAddressVisibleToAccount(entity.CreatedAt, account.CreatedAt, account.HistoryUnlockedAt))
        {
            return Result.Failure<AccountAddressView>(new Error("not_found", "Không tìm thấy địa chỉ.", ErrorType.NotFound));
        }

        if (address.IsDefault && !entity.IsDefault)
        {
            await ClearDefaultAddressAsync(account.CustomerId, entity.Id, nowUtc, ct);
        }

        entity.Label = address.Label;
        entity.ReceiverName = address.ReceiverName;
        entity.ReceiverPhone = address.ReceiverPhone;
        entity.ProvinceCode = address.ProvinceCode;
        entity.WardCode = address.WardCode;
        entity.WardNameText = address.WardNameText;
        entity.AddressLine = address.AddressLine;
        entity.IsDefault = address.IsDefault;
        entity.UpdatedAt = nowUtc;

        await db.SaveChangesAsync(ct);
        return Result.Success(await BuildAccountAddressViewAsync(entity, ct));
    }

    public async Task<Result<bool>> DeleteAccountAddressAsync(Guid accountId, Guid addressId, CancellationToken ct)
    {
        RequireTransaction();
        var locked = await LockActiveCustomerAndAccountAsync(accountId, ct);
        if (!locked.IsSuccess)
        {
            return Result.Failure<bool>(locked.Error);
        }

        var (_, account) = locked.Value;

        var entity = await db.Set<CustomerAddress>()
            .SingleOrDefaultAsync(x => x.Id == addressId && x.CustomerId == account.CustomerId, ct);
        if (entity is null
            || !CustomerAccountRules.IsAddressVisibleToAccount(entity.CreatedAt, account.CreatedAt, account.HistoryUnlockedAt))
        {
            return Result.Failure<bool>(new Error("not_found", "Không tìm thấy địa chỉ.", ErrorType.NotFound));
        }

        db.Remove(entity);
        await db.SaveChangesAsync(ct);
        return Result.Success(true);
    }

    public async Task<Result<AccountConsentsView>> UpdateConsentsAsync(
        Guid accountId,
        IReadOnlyList<AccountConsentPreferenceUpdate> items,
        DateTime nowUtc,
        CancellationToken ct)
    {
        RequireTransaction();
        var locked = await LockActiveCustomerAndAccountAsync(accountId, ct);
        if (!locked.IsSuccess)
        {
            return Result.Failure<AccountConsentsView>(locked.Error);
        }

        var (customer, account) = locked.Value;
        if (!CustomerAccountRules.OwnsCustomerProfile(customer.CreatedAt, account.CreatedAt, account.HistoryUnlockedAt))
        {
            return Result.Failure<AccountConsentsView>(CustomerAccountErrors.PhoneVerificationRequired());
        }

        var existingRows = await db.Set<Consent>()
            .Where(x => x.CustomerId == customer.Id)
            .ToListAsync(ct);

        var byPair = existingRows.ToDictionary(x => (x.Channel, x.Purpose));
        var withdrawnPairs = new List<(string Channel, string Purpose)>();
        var changed = false;

        foreach (var update in items)
        {
            var key = (update.Channel, update.Purpose);
            if (byPair.TryGetValue(key, out var existing))
            {
                var currentlyGranted = string.Equals(
                    existing.Status,
                    CustomerAccountRules.ConsentStatusGranted,
                    StringComparison.Ordinal);

                if (currentlyGranted == update.Granted)
                {
                    continue;
                }

                existing.Status = update.Granted
                    ? CustomerAccountRules.ConsentStatusGranted
                    : CustomerAccountRules.ConsentStatusRevoked;
                existing.Source = CustomerAccountRules.AccountConsentSource;
                existing.Evidence = CustomerAccountRules.AccountConsentEvidence;
                existing.CapturedAt = nowUtc;
                existing.CapturedBy = account.Id;
                changed = true;

                if (currentlyGranted && !update.Granted)
                {
                    withdrawnPairs.Add(key);
                }
            }
            else if (update.Granted)
            {
                var created = new Consent
                {
                    Id = Guid.CreateVersion7(),
                    CustomerId = customer.Id,
                    Channel = update.Channel,
                    Purpose = update.Purpose,
                    Status = CustomerAccountRules.ConsentStatusGranted,
                    Source = CustomerAccountRules.AccountConsentSource,
                    Evidence = CustomerAccountRules.AccountConsentEvidence,
                    CapturedAt = nowUtc,
                    CapturedBy = account.Id
                };
                db.Set<Consent>().Add(created);
                existingRows.Add(created);
                byPair[key] = created;
                changed = true;
            }
        }

        if (withdrawnPairs.Count > 0)
        {
            db.Set<DataRequest>().Add(new DataRequest
            {
                Id = Guid.CreateVersion7(),
                CustomerId = customer.Id,
                RequestType = CustomerAccountRules.WithdrawConsentRequestType,
                Status = CustomerAccountRules.WithdrawConsentRequestStatus,
                Channel = CustomerAccountRules.WithdrawConsentRequestChannel,
                Note = CustomerAccountRules.BuildWithdrawConsentNote(withdrawnPairs),
                RequestedAt = nowUtc,
                CompletedAt = nowUtc,
                HandledBy = null
            });
        }

        if (changed)
        {
            await db.SaveChangesAsync(ct);
        }

        return Result.Success(EfCustomerAccountQueries.BuildConsentsView(
            doNotContact: string.Equals(customer.ContactStatus, "do_not_contact", StringComparison.Ordinal),
            existingRows));
    }

    public async Task<Result<CustomerDetailView>> VerifyAccountPhoneByStaffAsync(
        Guid customerId,
        uint? expectedCustomerVersion,
        DateTime nowUtc,
        CancellationToken ct)
    {
        var tx = RequireTransaction();
        var customer = (await db.Set<Customer>()
            .FromSqlInterpolated($"SELECT *, xmin FROM crm.customers WHERE id = {customerId} FOR NO KEY UPDATE")
            .ToArrayAsync(ct)).SingleOrDefault();
        if (customer is null)
        {
            return Result.Failure<CustomerDetailView>(new Error("not_found", "Không tìm thấy khách hàng.", ErrorType.NotFound));
        }

        if (expectedCustomerVersion is { } ev && customer.Version != ev)
        {
            return Result.Failure<CustomerDetailView>(new Error("concurrency_conflict", "Dữ liệu khách hàng đã thay đổi, vui lòng tải lại.", ErrorType.Conflict));
        }

        if (string.Equals(customer.ContactStatus, "erased", StringComparison.Ordinal))
        {
            return Result.Failure<CustomerDetailView>(new Error("customer_erased", "Hồ sơ khách hàng đã bị xóa dữ liệu.", ErrorType.Conflict));
        }

        if (customer.MergedIntoCustomerId is not null)
        {
            return Result.Failure<CustomerDetailView>(new Error("customer_merged", "Hồ sơ khách hàng đã được gộp.", ErrorType.Conflict));
        }

        var account = (await db.Set<CustomerAccount>()
            .FromSqlInterpolated($"SELECT * FROM crm.customer_accounts WHERE customer_id = {customerId} FOR UPDATE")
            .ToArrayAsync(ct)).SingleOrDefault();
        if (account is null)
        {
            return Result.Failure<CustomerDetailView>(new Error(
                "customer_has_no_account",
                "Khách hàng này chưa có tài khoản đăng nhập.",
                ErrorType.BusinessRule));
        }

        if (!string.Equals(account.Status, CustomerAccountRules.StatusActive, StringComparison.Ordinal))
        {
            return Result.Failure<CustomerDetailView>(new Error(
                "account_not_active",
                "Tài khoản khách hàng không ở trạng thái hoạt động.",
                ErrorType.Conflict));
        }

        // Idempotent (GAP-P305-03): preserve existing timestamps if already verified/unlocked.
        var alreadyVerified = account.PhoneVerifiedAt is not null && account.HistoryUnlockedAt is not null;
        if (!alreadyVerified)
        {
            account.PhoneVerifiedAt ??= nowUtc;
            account.HistoryUnlockedAt ??= nowUtc;
        }

        var effectiveVerifiedAt = account.HistoryUnlockedAt ?? account.PhoneVerifiedAt ?? nowUtc;
        accountAudit.RecordPhoneVerified(customer.Id, account.Id, alreadyVerified, effectiveVerifiedAt);

        const string savepoint = "p305_verify_account_phone";
        await tx.CreateSavepointAsync(savepoint, ct);
        try
        {
            if (expectedCustomerVersion is { } expected)
            {
                customer.UpdatedAt = nowUtc;
                var entry = db.Entry(customer);
                entry.Property(x => x.Version).OriginalValue = expected;
                entry.Property(x => x.UpdatedAt).IsModified = true;
            }

            await db.SaveChangesAsync(ct);
            await tx.ReleaseSavepointAsync(savepoint, ct);
        }
        catch (DbUpdateConcurrencyException)
        {
            await tx.RollbackToSavepointAsync(savepoint, ct);
            db.ChangeTracker.Clear();
            return Result.Failure<CustomerDetailView>(new Error("concurrency_conflict", "Dữ liệu khách hàng đã thay đổi, vui lòng tải lại.", ErrorType.Conflict));
        }

        var detail = await customerQueries.GetDetailAsync(customerId, ct);
        return detail is null
            ? throw new InvalidOperationException("Verified customer could not be reloaded.")
            : Result.Success(detail);
    }

    // Always lock crm.customers (FOR NO KEY UPDATE) before crm.customer_accounts (FOR UPDATE)
    // to match VerifyAccountPhoneByStaffAsync, LockPairForMergeAsync, and LockForEraseAsync (prevent AB-BA deadlocks).
    private async Task<Result<(Customer Customer, CustomerAccount Account)>> LockActiveCustomerAndAccountAsync(
        Guid accountId,
        CancellationToken ct)
    {
        var customerId = await db.Set<CustomerAccount>().AsNoTracking()
            .Where(x => x.Id == accountId)
            .Select(x => (Guid?)x.CustomerId)
            .SingleOrDefaultAsync(ct);
        if (customerId is not { } targetCustomerId)
        {
            return Result.Failure<(Customer, CustomerAccount)>(
                new Error("forbidden", "Tài khoản không khả dụng.", ErrorType.Forbidden));
        }

        var customer = (await db.Set<Customer>()
            .FromSqlInterpolated($"SELECT *, xmin FROM crm.customers WHERE id = {targetCustomerId} FOR NO KEY UPDATE")
            .ToArrayAsync(ct)).SingleOrDefault();
        if (customer is null
            || string.Equals(customer.ContactStatus, "erased", StringComparison.Ordinal)
            || customer.MergedIntoCustomerId is not null)
        {
            return Result.Failure<(Customer, CustomerAccount)>(
                new Error("forbidden", "Hồ sơ khách hàng không khả dụng.", ErrorType.Forbidden));
        }

        var account = (await db.Set<CustomerAccount>()
            .FromSqlInterpolated($"SELECT * FROM crm.customer_accounts WHERE id = {accountId} FOR UPDATE")
            .ToArrayAsync(ct)).SingleOrDefault();
        if (account is null
            || account.CustomerId != customer.Id
            || !string.Equals(account.Status, CustomerAccountRules.StatusActive, StringComparison.Ordinal))
        {
            return Result.Failure<(Customer, CustomerAccount)>(
                new Error("forbidden", "Tài khoản không khả dụng.", ErrorType.Forbidden));
        }

        return Result.Success((customer, account));
    }

    private async Task<Result<Customer>> ResolveOrCreateCustomerForRegistrationAsync(
        string phoneE164,
        string fullName,
        string? normalizedEmail,
        string acquisitionSource,
        DateTime nowUtc,
        CancellationToken ct)
    {
        var tx = RequireTransaction();
        var existingId = await db.Set<Customer>().AsNoTracking()
            .Where(x => x.PhoneE164 == phoneE164 && x.MergedIntoCustomerId == null)
            .Select(x => (Guid?)x.Id)
            .FirstOrDefaultAsync(ct);

        if (existingId is { } foundId)
        {
            var existing = (await db.Set<Customer>()
                .FromSqlInterpolated($"SELECT *, xmin FROM crm.customers WHERE id = {foundId} FOR NO KEY UPDATE")
                .ToArrayAsync(ct)).SingleOrDefault();
            if (existing is not null
                && existing.MergedIntoCustomerId is null
                && !string.Equals(existing.ContactStatus, "erased", StringComparison.Ordinal))
            {
                // BR-IAM-04: link only. The registrant has not proven they own this phone, so nothing they typed
                // (email included) may be written to the existing profile.
                return Result.Success(existing);
            }
        }

        var sequence = await db.Database
            .SqlQueryRaw<long>("SELECT nextval('crm.customer_code_seq') AS \"Value\"")
            .SingleAsync(ct);
        var code = CustomerRules.FormatCustomerCode(sequence);
        var searchSource = CustomerRules.BuildSearchSource(fullName, null, code, phoneE164, normalizedEmail);
        var searchText = await db.Database
            .SqlQuery<string>($"SELECT public.f_unaccent({searchSource}) AS \"Value\"")
            .SingleAsync(ct);

        var entity = new Customer
        {
            Id = Guid.CreateVersion7(),
            Code = code,
            FullName = fullName,
            PhoneE164 = phoneE164,
            Email = normalizedEmail,
            ZaloName = null,
            CustomerGroup = "retail",
            IsVip = false,
            Origin = "web",
            AcquisitionSource = acquisitionSource,
            ReferredByCustomerId = null,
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

        const string savepoint = "p305_register_customer";
        await tx.CreateSavepointAsync(savepoint, ct);
        db.Set<Customer>().Add(entity);
        try
        {
            await db.SaveChangesAsync(ct);
            await tx.ReleaseSavepointAsync(savepoint, ct);
            return Result.Success(entity);
        }
        catch (DbUpdateException ex) when (IsUniqueConstraint(ex, "ux_customers_phone"))
        {
            await tx.RollbackToSavepointAsync(savepoint, ct);
            foreach (var entry in db.ChangeTracker.Entries().Where(x => !prior.Contains(x.Entity)).ToArray())
            {
                entry.State = EntityState.Detached;
            }

            await tx.ReleaseSavepointAsync(savepoint, ct);

            var racedId = await db.Set<Customer>().AsNoTracking()
                .Where(x => x.PhoneE164 == phoneE164 && x.MergedIntoCustomerId == null)
                .Select(x => (Guid?)x.Id)
                .FirstOrDefaultAsync(ct);
            if (racedId is null)
            {
                throw;
            }

            var raced = (await db.Set<Customer>()
                .FromSqlInterpolated($"SELECT *, xmin FROM crm.customers WHERE id = {racedId.Value} FOR NO KEY UPDATE")
                .ToArrayAsync(ct)).SingleOrDefault();
            if (raced is null)
            {
                throw;
            }

            return Result.Success(raced);
        }
    }

    private async Task ClearDefaultAddressAsync(Guid customerId, Guid? excludeAddressId, DateTime nowUtc, CancellationToken ct)
    {
        var currentDefaults = await db.Set<CustomerAddress>()
            .Where(x => x.CustomerId == customerId && x.IsDefault && (excludeAddressId == null || x.Id != excludeAddressId.Value))
            .ToArrayAsync(ct);
        if (currentDefaults.Length == 0)
        {
            return;
        }

        foreach (var existingDefault in currentDefaults)
        {
            existingDefault.IsDefault = false;
            existingDefault.UpdatedAt = nowUtc;
        }

        await db.SaveChangesAsync(ct);
    }

    private async Task<AccountAddressView> BuildAccountAddressViewAsync(CustomerAddress entity, CancellationToken ct)
    {
        var locations = await adminRef.ResolveLocationsAsync([(entity.ProvinceCode, entity.WardCode)], ct);
        locations.TryGetValue((entity.ProvinceCode, entity.WardCode), out var loc);
        return new AccountAddressView(
            entity.Id,
            entity.Label,
            entity.ReceiverName,
            entity.ReceiverPhone,
            entity.ProvinceCode,
            loc?.ProvinceName ?? "",
            entity.WardCode,
            loc?.WardName,
            entity.WardNameText,
            entity.AddressLine,
            entity.IsDefault,
            loc?.IsLocationActive ?? false,
            new DateTimeOffset(DateTime.SpecifyKind(entity.CreatedAt, DateTimeKind.Utc)),
            new DateTimeOffset(DateTime.SpecifyKind(entity.UpdatedAt, DateTimeKind.Utc)));
    }

    private async Task<CustomerAccount?> LoadTrackedAccountAsync(Guid accountId, CancellationToken ct)
    {
        var local = db.Set<CustomerAccount>().Local.SingleOrDefault(x => x.Id == accountId);
        if (local is not null)
        {
            return local;
        }

        return await db.Set<CustomerAccount>().SingleOrDefaultAsync(x => x.Id == accountId, ct);
    }

    private Task<bool> AccountEmailExistsAsync(string normalizedEmail, Guid? excludeAccountId, CancellationToken ct) =>
        excludeAccountId is { } excludeId
            ? db.Set<CustomerAccount>()
                .FromSqlInterpolated($"SELECT * FROM crm.customer_accounts WHERE lower(email) = {normalizedEmail} AND id <> {excludeId}")
                .AsNoTracking()
                .AnyAsync(ct)
            : db.Set<CustomerAccount>()
                .FromSqlInterpolated($"SELECT * FROM crm.customer_accounts WHERE lower(email) = {normalizedEmail}")
                .AsNoTracking()
                .AnyAsync(ct);

    private Microsoft.EntityFrameworkCore.Storage.IDbContextTransaction RequireTransaction() =>
        db.Database.CurrentTransaction
            ?? throw new InvalidOperationException("Customer account write operations require an active transaction.");

    private static long ComputePhoneLockKey(string phoneE164)
    {
        var bytes = SHA256.HashData(Encoding.UTF8.GetBytes($"TeaPremium.CustomerAccount:Phone:{phoneE164}"));
        return BinaryPrimitives.ReadInt64BigEndian(bytes);
    }

    private static bool IsUniqueConstraint(DbUpdateException ex, string constraintName) =>
        ex.InnerException is PostgresException pg
        && pg.SqlState == PostgresErrorCodes.UniqueViolation
        && string.Equals(pg.ConstraintName, constraintName, StringComparison.Ordinal);

    private static Error AccountExistsError() =>
        new("account_exists", "Số điện thoại này đã được đăng ký tài khoản.", ErrorType.Conflict);

    private static Error EmailExistsError() =>
        new("email_exists", "Địa chỉ email này đã được sử dụng cho tài khoản khác.", ErrorType.Conflict,
            new Dictionary<string, string[]>(StringComparer.Ordinal) { ["email"] = ["email_exists"] });

    private static CustomerAccountRecord ToRecord(CustomerAccount account, Customer customer) => new()
    {
        Id = account.Id,
        CustomerId = account.CustomerId,
        LoginPhone = account.LoginPhone,
        PasswordHash = account.PasswordHash,
        Email = account.Email,
        EmailVerifiedAt = account.EmailVerifiedAt,
        PhoneVerifiedAt = account.PhoneVerifiedAt,
        HistoryUnlockedAt = account.HistoryUnlockedAt,
        Status = account.Status,
        FailedLoginCount = account.FailedLoginCount,
        LockoutEnd = account.LockoutEnd,
        SecurityStamp = account.SecurityStamp,
        CreatedAt = account.CreatedAt,
        LastLoginAt = account.LastLoginAt,
        CustomerContactStatus = customer.ContactStatus,
        CustomerMergedIntoId = customer.MergedIntoCustomerId,
        CustomerFullName = customer.FullName,
        CustomerEmail = customer.Email
    };
}
