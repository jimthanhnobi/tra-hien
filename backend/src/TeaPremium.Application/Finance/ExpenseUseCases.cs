using TeaPremium.Application.Marketing.Contracts;
using TeaPremium.Application.Results;
using TeaPremium.Application.Time;
using TeaPremium.Application.UseCases;
using TeaPremium.Domain.Finance;

namespace TeaPremium.Application.Finance;

public sealed class ListExpensesHandler(IExpenseStore store, IClock clock)
    : IQueryHandler<ListExpensesQuery, ExpensePage>
{
    public async Task<Result<ExpensePage>> Handle(ListExpensesQuery query, CancellationToken cancellationToken)
    {
        if (query.Page is < 1 or > 1_000_000 || query.PageSize is < 1 or > 100)
            return Result.Failure<ExpensePage>(new Error("validation_failed", "Tham số phân trang không hợp lệ.", ErrorType.Validation));

        if (!FinancePeriodRange.TryParse(query.From, query.To, clock.UtcNow, out var period, out var periodError))
            return Result.Failure<ExpensePage>(periodError!);

        if (query.Category is not null && !ExpenseRules.IsValidCategory(query.Category))
            return Result.Failure<ExpensePage>(new Error("validation_failed", "Nhóm chi phí (category) không hợp lệ.", ErrorType.Validation));

        if (query.Channel is not null && !ExpenseRules.IsValidChannel(query.Channel))
            return Result.Failure<ExpensePage>(new Error("validation_failed", "Kênh chi phí (channel) không hợp lệ.", ErrorType.Validation));

        var page = await store.ListAsync(period, query.Category, query.Channel, query.Page, query.PageSize, cancellationToken);
        return Result.Success(page);
    }
}

public sealed class GetExpenseHandler(IExpenseStore store)
    : IQueryHandler<GetExpenseQuery, ExpenseView>
{
    public async Task<Result<ExpenseView>> Handle(GetExpenseQuery query, CancellationToken cancellationToken)
    {
        if (query.Id == Guid.Empty)
            return Result.Failure<ExpenseView>(new Error("not_found", "Không tìm thấy khoản chi phí.", ErrorType.NotFound));

        var view = await store.FindByIdAsync(query.Id, cancellationToken);
        return view is null
            ? Result.Failure<ExpenseView>(new Error("not_found", "Không tìm thấy khoản chi phí.", ErrorType.NotFound))
            : Result.Success(view);
    }
}

public sealed class CreateExpenseHandler(IExpenseStore store, IMarketingCampaignRead campaigns, IClock clock)
    : ICommandHandler<CreateExpenseCommand, ExpenseView>
{
    public async Task<Result<ExpenseView>> Handle(CreateExpenseCommand command, CancellationToken cancellationToken)
    {
        if (command.ActorStaffId == Guid.Empty)
            return Result.Failure<ExpenseView>(new Error("forbidden", "Không có định danh nhân viên hợp lệ.", ErrorType.Forbidden));

        // GAP-P5-06: category == 'marketing' requires marketing.spend; non-marketing requires finance.write.
        if (string.Equals(command.Category, "marketing", StringComparison.Ordinal))
        {
            if (!command.CanSpendMarketing)
                return Result.Failure<ExpenseView>(new Error("forbidden", "Ghi chi phí marketing yêu cầu quyền marketing.spend.", ErrorType.Forbidden));
        }
        else if (ExpenseRules.IsValidCategory(command.Category))
        {
            if (!command.CanWriteFinance)
                return Result.Failure<ExpenseView>(new Error("forbidden", "Ghi chi phí ngoài nhóm marketing yêu cầu quyền finance.write.", ErrorType.Forbidden));
        }

        // GAP-P5-06: validate campaignId link against marketing.campaigns and enforce channel Zero-Drift.
        var effectiveChannel = command.Channel;
        if (command.CampaignId is { } campaignId)
        {
            if (!string.Equals(command.Category, "marketing", StringComparison.Ordinal))
                return Result.Failure<ExpenseView>(Error.BusinessRule(
                    "invalid_campaign_expense",
                    "Chỉ khoản chi phí nhóm 'marketing' mới được gắn chiến dịch (campaignId)."));

            var campaign = await campaigns.FindSummaryByIdAsync(campaignId, cancellationToken);
            if (campaign is null)
                return Result.Failure<ExpenseView>(Error.BusinessRule(
                    "campaign_not_found",
                    "Chiến dịch marketing được gắn không tồn tại."));

            if (effectiveChannel is null)
            {
                effectiveChannel = campaign.Channel;
            }
            else if (!string.Equals(effectiveChannel, campaign.Channel, StringComparison.Ordinal))
            {
                return Result.Failure<ExpenseView>(Error.BusinessRule(
                    "campaign_channel_mismatch",
                    "Kênh chi phí (channel) phải khớp với kênh của chiến dịch marketing được gắn."));
            }
        }

        var validated = ExpenseValidation.ValidateState(
            command.Category,
            command.Subcategory,
            command.AmountVnd,
            command.IncurredOn,
            effectiveChannel,
            command.Description);
        if (!validated.IsSuccess)
            return Result.Failure<ExpenseView>(validated.Error);

        var state = validated.Value;
        var model = new ExpenseWriteModel(
            Id: Guid.CreateVersion7(),
            Category: state.Category,
            Subcategory: state.Subcategory,
            AmountVnd: state.AmountVnd,
            IncurredOn: state.IncurredOn,
            Channel: state.Channel,
            CampaignId: command.CampaignId,
            Description: state.Description,
            CreatedBy: command.ActorStaffId,
            CreatedAt: clock.UtcNow);

        var created = await store.InsertAsync(model, cancellationToken);
        return Result.Success(created);
    }
}

public sealed class PatchExpenseHandler(IExpenseStore store, IMarketingCampaignRead campaigns, IClock clock)
    : ICommandHandler<PatchExpenseCommand, ExpenseView>
{
    public async Task<Result<ExpenseView>> Handle(PatchExpenseCommand command, CancellationToken cancellationToken)
    {
        if (command.Id == Guid.Empty)
            return Result.Failure<ExpenseView>(new Error("not_found", "Không tìm thấy khoản chi phí.", ErrorType.NotFound));

        var changes = command.Changes;
        if (changes is null || !changes.HasAnyField)
            return Result.Failure<ExpenseView>(new Error("validation_failed", "Cần cung cấp ít nhất một trường hợp lệ để cập nhật chi phí.", ErrorType.Validation));

        var existing = await store.LockForUpdateAsync(command.Id, cancellationToken);
        if (existing is null)
            return Result.Failure<ExpenseView>(new Error("not_found", "Không tìm thấy khoản chi phí.", ErrorType.NotFound));

        // GAP-P5-06: fail-closed RBAC check before probing rowVersion / mutation window.
        var touchesMarketing = string.Equals(existing.Category, "marketing", StringComparison.Ordinal)
            || (changes.HasCategory && string.Equals(changes.Category, "marketing", StringComparison.Ordinal));
        var touchesNonMarketing = !string.Equals(existing.Category, "marketing", StringComparison.Ordinal)
            || (changes.HasCategory && changes.Category is not null && !string.Equals(changes.Category, "marketing", StringComparison.Ordinal));

        if (touchesMarketing && !command.CanSpendMarketing)
            return Result.Failure<ExpenseView>(new Error("forbidden", "Sửa chi phí liên quan nhóm marketing yêu cầu quyền marketing.spend.", ErrorType.Forbidden));
        if (touchesNonMarketing && !command.CanWriteFinance)
            return Result.Failure<ExpenseView>(new Error("forbidden", "Sửa chi phí ngoài nhóm marketing yêu cầu quyền finance.write.", ErrorType.Forbidden));

        if (existing.Version != changes.ExpectedVersion)
            return Result.Failure<ExpenseView>(new Error("concurrency_conflict", "Khoản chi phí đã bị thay đổi bởi thao tác khác.", ErrorType.Conflict));

        if (!ExpenseRules.IsWithinMutationWindow(existing.CreatedAt, clock.UtcNow))
            return Result.Failure<ExpenseView>(Error.BusinessRule(
                "expense_window_expired",
                "Chỉ được sửa hoặc xóa khoản chi phí trong vòng 30 ngày kể từ lúc tạo."));

        if (changes.HasCategory && changes.Category is null)
            return Result.Failure<ExpenseView>(new Error("validation_failed", "Nhóm chi phí (category) không được để trống.", ErrorType.Validation));
        if (changes.HasAmountVnd && changes.AmountVnd is null)
            return Result.Failure<ExpenseView>(new Error("validation_failed", "Số tiền chi phí không được để trống.", ErrorType.Validation));
        if (changes.HasIncurredOn && changes.IncurredOn is null)
            return Result.Failure<ExpenseView>(new Error("validation_failed", "Ngày phát sinh (incurredOn) không được để trống.", ErrorType.Validation));
        if (changes.HasDescription && changes.Description is null)
            return Result.Failure<ExpenseView>(new Error("validation_failed", "Mô tả chi phí không được để trống.", ErrorType.Validation));

        var nextCategory = changes.HasCategory ? changes.Category! : existing.Category;
        var nextSubcategory = changes.HasSubcategory ? changes.Subcategory : existing.Subcategory;
        var nextAmountVnd = changes.HasAmountVnd ? changes.AmountVnd!.Value : existing.AmountVnd;
        var nextIncurredOn = changes.HasIncurredOn ? changes.IncurredOn!.Value : existing.IncurredOn;
        var nextChannel = changes.HasChannel ? changes.Channel : existing.Channel;
        var nextCampaignId = changes.HasCampaignId ? changes.CampaignId : existing.CampaignId;
        var nextDescription = changes.HasDescription ? changes.Description! : existing.Description;

        if (nextCampaignId is { } campaignId)
        {
            if (!string.Equals(nextCategory, "marketing", StringComparison.Ordinal))
                return Result.Failure<ExpenseView>(Error.BusinessRule(
                    "invalid_campaign_expense",
                    "Chỉ khoản chi phí nhóm 'marketing' mới được gắn chiến dịch (campaignId)."));

            var campaign = await campaigns.FindSummaryByIdAsync(campaignId, cancellationToken);
            if (campaign is null)
                return Result.Failure<ExpenseView>(Error.BusinessRule(
                    "campaign_not_found",
                    "Chiến dịch marketing được gắn không tồn tại."));

            if (nextChannel is null)
            {
                nextChannel = campaign.Channel;
            }
            else if (!string.Equals(nextChannel, campaign.Channel, StringComparison.Ordinal))
            {
                return Result.Failure<ExpenseView>(Error.BusinessRule(
                    "campaign_channel_mismatch",
                    "Kênh chi phí (channel) phải khớp với kênh của chiến dịch marketing được gắn."));
            }
        }

        var validated = ExpenseValidation.ValidateState(
            nextCategory,
            nextSubcategory,
            nextAmountVnd,
            nextIncurredOn,
            nextChannel,
            nextDescription);
        if (!validated.IsSuccess)
            return Result.Failure<ExpenseView>(validated.Error);

        var state = validated.Value;
        var updated = await store.SaveUpdatedAsync(
            existing.Id,
            state.Category,
            state.Subcategory,
            state.AmountVnd,
            state.IncurredOn,
            state.Channel,
            nextCampaignId,
            state.Description,
            cancellationToken);

        return Result.Success(updated);
    }
}

public sealed class DeleteExpenseHandler(IExpenseStore store, IClock clock)
    : ICommandHandler<DeleteExpenseCommand, bool>
{
    public async Task<Result<bool>> Handle(DeleteExpenseCommand command, CancellationToken cancellationToken)
    {
        if (command.Id == Guid.Empty)
            return Result.Failure<bool>(new Error("not_found", "Không tìm thấy khoản chi phí.", ErrorType.NotFound));

        var existing = await store.LockForUpdateAsync(command.Id, cancellationToken);
        if (existing is null)
            return Result.Failure<bool>(new Error("not_found", "Không tìm thấy khoản chi phí.", ErrorType.NotFound));

        // GAP-P5-06: fail-closed RBAC check before probing rowVersion / mutation window.
        if (string.Equals(existing.Category, "marketing", StringComparison.Ordinal))
        {
            if (!command.CanSpendMarketing)
                return Result.Failure<bool>(new Error("forbidden", "Xóa chi phí marketing yêu cầu quyền marketing.spend.", ErrorType.Forbidden));
        }
        else if (!command.CanWriteFinance)
        {
            return Result.Failure<bool>(new Error("forbidden", "Xóa chi phí ngoài nhóm marketing yêu cầu quyền finance.write.", ErrorType.Forbidden));
        }

        if (existing.Version != command.ExpectedVersion)
            return Result.Failure<bool>(new Error("concurrency_conflict", "Khoản chi phí đã bị thay đổi bởi thao tác khác.", ErrorType.Conflict));

        if (!ExpenseRules.IsWithinMutationWindow(existing.CreatedAt, clock.UtcNow))
            return Result.Failure<bool>(Error.BusinessRule(
                "expense_window_expired",
                "Chỉ được sửa hoặc xóa khoản chi phí trong vòng 30 ngày kể từ lúc tạo."));

        await store.DeleteTrackedAsync(existing.Id, cancellationToken);
        return Result.Success(true);
    }
}

public sealed class CopyFixedExpensesHandler(IExpenseStore store, IClock clock)
    : ICommandHandler<CopyFixedExpensesCommand, CopyFixedExpensesResult>
{
    public async Task<Result<CopyFixedExpensesResult>> Handle(
        CopyFixedExpensesCommand command,
        CancellationToken cancellationToken)
    {
        if (command.ActorStaffId == Guid.Empty)
            return Result.Failure<CopyFixedExpensesResult>(new Error("forbidden", "Không có định danh nhân viên hợp lệ.", ErrorType.Forbidden));

        if (!ExpenseRules.TryParseMonth(command.SourceMonth, out var sourceFirstDay, out var sourceMonth)
            || !ExpenseRules.TryParseMonth(command.TargetMonth, out var targetFirstDay, out var targetMonth))
        {
            return Result.Failure<CopyFixedExpensesResult>(new Error(
                "validation_failed",
                "Tháng nguồn và tháng đích phải có định dạng hợp lệ YYYY-MM.",
                ErrorType.Validation));
        }

        if (sourceFirstDay == targetFirstDay)
        {
            return Result.Failure<CopyFixedExpensesResult>(new Error(
                "validation_failed",
                "Tháng đích phải khác tháng nguồn.",
                ErrorType.Validation));
        }

        // Serialize concurrent copy operations targeting the same month to guarantee zero unintended duplicates.
        await store.AcquireCopyFixedLockAsync(targetMonth, cancellationToken);

        var sourceRows = await store.ListFixedByMonthAsync(sourceFirstDay, cancellationToken);
        if (sourceRows.Count == 0)
        {
            return Result.Success(new CopyFixedExpensesResult(
                sourceMonth,
                targetMonth,
                targetFirstDay,
                CopiedCount: 0,
                SkippedDuplicateCount: 0,
                TotalCopiedAmountVnd: 0L,
                CreatedIds: []));
        }

        var existingTargetRows = await store.ListFixedByMonthAsync(targetFirstDay, cancellationToken);

        // Multiset signature matching: preserves legitimately identical fixed lines from the source month on first copy
        // while preventing accidental duplication when re-invoked with a new Idempotency-Key.
        var existingCounts = new Dictionary<FixedExpenseSignature, int>();
        foreach (var existing in existingTargetRows)
        {
            var sig = FixedExpenseSignature.From(existing);
            existingCounts[sig] = existingCounts.GetValueOrDefault(sig) + 1;
        }

        var nowUtc = clock.UtcNow;
        var toInsert = new List<ExpenseWriteModel>(sourceRows.Count);
        var skipped = 0;
        var totalCopiedAmount = 0L;

        foreach (var source in sourceRows)
        {
            var sig = FixedExpenseSignature.From(source);
            if (existingCounts.TryGetValue(sig, out var remaining) && remaining > 0)
            {
                existingCounts[sig] = remaining - 1;
                skipped++;
                continue;
            }

            toInsert.Add(new ExpenseWriteModel(
                Id: Guid.CreateVersion7(),
                Category: "fixed",
                Subcategory: source.Subcategory,
                AmountVnd: source.AmountVnd,
                IncurredOn: targetFirstDay,
                Channel: source.Channel,
                CampaignId: null,
                Description: source.Description,
                CreatedBy: command.ActorStaffId,
                CreatedAt: nowUtc));
            totalCopiedAmount = checked(totalCopiedAmount + source.AmountVnd);
        }

        var createdIds = toInsert.Count == 0
            ? (IReadOnlyList<Guid>)[]
            : await store.InsertBatchAsync(toInsert, cancellationToken);

        return Result.Success(new CopyFixedExpensesResult(
            sourceMonth,
            targetMonth,
            targetFirstDay,
            CopiedCount: createdIds.Count,
            SkippedDuplicateCount: skipped,
            TotalCopiedAmountVnd: totalCopiedAmount,
            CreatedIds: createdIds));
    }

    private readonly record struct FixedExpenseSignature(
        string Subcategory,
        long AmountVnd,
        string Channel,
        string Description)
    {
        public static FixedExpenseSignature From(ExpenseRecord row) => new(
            row.Subcategory ?? string.Empty,
            row.AmountVnd,
            row.Channel ?? string.Empty,
            row.Description);
    }
}

internal static class ExpenseValidation
{
    internal readonly record struct ValidatedExpense(
        string Category,
        string? Subcategory,
        long AmountVnd,
        DateOnly IncurredOn,
        string? Channel,
        string Description);

    internal static Result<ValidatedExpense> ValidateState(
        string? category,
        string? subcategory,
        long amountVnd,
        DateOnly incurredOn,
        string? channel,
        string? description)
    {
        if (!ExpenseRules.IsValidCategory(category))
            return Result.Failure<ValidatedExpense>(new Error("validation_failed", "Nhóm chi phí (category) không hợp lệ.", ErrorType.Validation));

        if (amountVnd <= 0)
            return Result.Failure<ValidatedExpense>(new Error("validation_failed", "Số tiền chi phí phải lớn hơn 0.", ErrorType.Validation));

        if (incurredOn.Year is < ExpenseRules.MinYear or > ExpenseRules.MaxYear)
            return Result.Failure<ValidatedExpense>(new Error("validation_failed", "Ngày phát sinh chi phí không hợp lệ.", ErrorType.Validation));

        if (category == "fixed" && !ExpenseRules.IsValidFixedDate(incurredOn))
            return Result.Failure<ValidatedExpense>(new Error("validation_failed", "Chi phí cố định (fixed) phải có ngày phát sinh là ngày mùng 01 của tháng.", ErrorType.Validation));

        if (category == "marketing")
        {
            if (!ExpenseRules.IsValidChannel(channel))
                return Result.Failure<ValidatedExpense>(new Error("validation_failed", "Chi phí marketing bắt buộc có kênh (channel) thuộc danh sách hợp lệ.", ErrorType.Validation));
        }
        else if (channel is not null && !ExpenseRules.IsValidChannel(channel))
        {
            return Result.Failure<ValidatedExpense>(new Error("validation_failed", "Kênh chi phí (channel) không thuộc danh sách hợp lệ.", ErrorType.Validation));
        }

        if (!ExpenseRules.TryNormalizeSubcategory(subcategory, out var normalizedSubcategory))
            return Result.Failure<ValidatedExpense>(new Error("validation_failed", "Phân loại phụ (subcategory) không hợp lệ.", ErrorType.Validation));

        if (!ExpenseRules.TryNormalizeDescription(description, out var normalizedDescription))
            return Result.Failure<ValidatedExpense>(new Error("validation_failed", "Mô tả chi phí không được để trống và tối đa 2000 ký tự.", ErrorType.Validation));

        return Result.Success(new ValidatedExpense(
            category!,
            normalizedSubcategory,
            amountVnd,
            incurredOn,
            channel,
            normalizedDescription));
    }
}
