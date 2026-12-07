using System.Buffers.Binary;
using System.Data;
using System.Security.Cryptography;
using System.Text;
using Microsoft.EntityFrameworkCore;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Finance;
using TeaPremium.Infrastructure.Persistence;

namespace TeaPremium.Infrastructure.Finance;

public sealed class EfExpenseStore(AppDbContext db) : IExpenseStore
{
    public async Task<ExpensePage> ListAsync(
        FinancePeriodRange period,
        string? category,
        string? channel,
        int page,
        int pageSize,
        CancellationToken ct)
    {
        await using var tx = await db.Database.BeginTransactionAsync(IsolationLevel.RepeatableRead, ct);

        var query = db.Set<Expense>().AsNoTracking()
            .Where(e => e.IncurredOn >= period.FromDate && e.IncurredOn < period.ToDate);

        if (category is not null)
            query = query.Where(e => e.Category == category);

        if (channel is not null)
            query = query.Where(e => e.Channel == channel);

        var totalItems = await query.LongCountAsync(ct);
        var totalAmountVnd = totalItems == 0
            ? 0L
            : await query.SumAsync(e => (long?)e.AmountVnd, ct) ?? 0L;

        var rows = totalItems == 0
            ? []
            : await query
                .OrderByDescending(e => e.IncurredOn)
                .ThenByDescending(e => e.CreatedAt)
                .ThenByDescending(e => e.Id)
                .Skip((page - 1) * pageSize)
                .Take(pageSize)
                .ToArrayAsync(ct);

        await tx.CommitAsync(ct);

        return new ExpensePage(
            Items: rows.Select(ToView).ToArray(),
            FromDate: period.FromDate,
            ToDate: period.ToDate,
            TotalAmountVnd: totalAmountVnd,
            Page: page,
            PageSize: pageSize,
            TotalItems: totalItems);
    }

    public async Task<ExpenseView?> FindByIdAsync(Guid id, CancellationToken ct)
    {
        var row = await db.Set<Expense>().AsNoTracking()
            .SingleOrDefaultAsync(e => e.Id == id, ct);

        return row is null ? null : ToView(row);
    }

    public async Task<ExpenseView> InsertAsync(ExpenseWriteModel model, CancellationToken ct)
    {
        if (db.Database.CurrentTransaction is null)
            throw new InvalidOperationException("Inserting an expense requires an active transaction.");

        var row = ToEntity(model);
        db.Set<Expense>().Add(row);
        await db.SaveChangesAsync(ct);
        return ToView(row);
    }

    public async Task<ExpenseRecord?> LockForUpdateAsync(Guid id, CancellationToken ct)
    {
        if (db.Database.CurrentTransaction is null)
            throw new InvalidOperationException("Locking an expense for update requires an active transaction.");

        var row = (await db.Set<Expense>().FromSqlInterpolated(
            $"SELECT *, xmin FROM finance.expenses WHERE id = {id} FOR UPDATE")
            .ToArrayAsync(ct)).SingleOrDefault();

        return row is null ? null : ToRecord(row);
    }

    public async Task<ExpenseView> SaveUpdatedAsync(
        Guid id,
        string category,
        string? subcategory,
        long amountVnd,
        DateOnly incurredOn,
        string? channel,
        Guid? campaignId,
        string description,
        CancellationToken ct)
    {
        if (db.Database.CurrentTransaction is null)
            throw new InvalidOperationException("Updating an expense requires an active transaction.");

        var row = db.Set<Expense>().Local.SingleOrDefault(x => x.Id == id)
            ?? await db.Set<Expense>().SingleAsync(x => x.Id == id, ct);

        row.Category = category;
        row.Subcategory = subcategory;
        row.AmountVnd = amountVnd;
        row.IncurredOn = incurredOn;
        row.Channel = channel;
        row.CampaignId = campaignId;
        row.Description = description;

        await db.SaveChangesAsync(ct);
        return ToView(row);
    }

    public async Task DeleteTrackedAsync(Guid id, CancellationToken ct)
    {
        if (db.Database.CurrentTransaction is null)
            throw new InvalidOperationException("Deleting an expense requires an active transaction.");

        var row = db.Set<Expense>().Local.SingleOrDefault(x => x.Id == id)
            ?? await db.Set<Expense>().SingleAsync(x => x.Id == id, ct);

        db.Set<Expense>().Remove(row);
        await db.SaveChangesAsync(ct);
    }

    public async Task AcquireCopyFixedLockAsync(string targetMonth, CancellationToken ct)
    {
        if (db.Database.CurrentTransaction is null)
            throw new InvalidOperationException("Acquiring copy-fixed lock requires an active transaction.");

        var lockKey = BinaryPrimitives.ReadInt64BigEndian(SHA256.HashData(
            Encoding.UTF8.GetBytes("TeaPremium.Finance.CopyFixed:" + targetMonth)));
        await db.Database.ExecuteSqlInterpolatedAsync($"SELECT pg_advisory_xact_lock({lockKey})", ct);
    }

    public async Task<IReadOnlyList<ExpenseRecord>> ListFixedByMonthAsync(DateOnly firstDayOfMonth, CancellationToken ct)
    {
        var rows = await db.Set<Expense>().AsNoTracking()
            .Where(e => e.Category == "fixed" && e.IncurredOn == firstDayOfMonth)
            .OrderBy(e => e.CreatedAt)
            .ThenBy(e => e.Id)
            .ToArrayAsync(ct);

        return rows.Select(ToRecord).ToArray();
    }

    public async Task<IReadOnlyList<Guid>> InsertBatchAsync(IReadOnlyList<ExpenseWriteModel> models, CancellationToken ct)
    {
        if (db.Database.CurrentTransaction is null)
            throw new InvalidOperationException("Batch inserting expenses requires an active transaction.");

        var entities = models.Select(ToEntity).ToArray();
        db.Set<Expense>().AddRange(entities);
        await db.SaveChangesAsync(ct);
        return entities.Select(e => e.Id).ToArray();
    }

    private static Expense ToEntity(ExpenseWriteModel model) => new()
    {
        Id = model.Id,
        Category = model.Category,
        Subcategory = model.Subcategory,
        AmountVnd = model.AmountVnd,
        IncurredOn = model.IncurredOn,
        Channel = model.Channel,
        CampaignId = model.CampaignId,
        Description = model.Description,
        CreatedBy = model.CreatedBy,
        CreatedAt = model.CreatedAt.UtcDateTime
    };

    private static ExpenseRecord ToRecord(Expense row) => new(
        row.Id,
        row.Category,
        row.Subcategory,
        row.AmountVnd,
        row.IncurredOn,
        row.Channel,
        row.CampaignId,
        row.Description,
        row.CreatedBy,
        new DateTimeOffset(DateTime.SpecifyKind(row.CreatedAt, DateTimeKind.Utc)),
        row.Version);

    private static ExpenseView ToView(Expense row) => new(
        row.Id,
        row.Category,
        row.Subcategory,
        row.AmountVnd,
        row.IncurredOn,
        row.Channel,
        row.CampaignId,
        row.Description,
        row.CreatedBy,
        new DateTimeOffset(DateTime.SpecifyKind(row.CreatedAt, DateTimeKind.Utc)),
        CatalogVersions.Encode(row.Version));
}
