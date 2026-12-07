using TeaPremium.Application.Results;
using TeaPremium.Application.Time;
using TeaPremium.Application.UseCases;
using TeaPremium.Domain.Crm;
using TeaPremium.Domain.Marketing;

namespace TeaPremium.Application.Marketing;

public sealed class ListCampaignsHandler(ICampaignStore store)
    : IQueryHandler<ListCampaigns, CampaignPage>
{
    public async Task<Result<CampaignPage>> Handle(ListCampaigns query, CancellationToken cancellationToken)
    {
        if (query.Page is < 1 or > 1_000_000 || query.PageSize is < 1 or > 100)
        {
            return Result.Failure<CampaignPage>(new Error("validation_failed", "Tham số phân trang không hợp lệ.", ErrorType.Validation));
        }

        if (query.Status is not null && !CampaignRules.IsValidStatus(query.Status))
        {
            return Result.Failure<CampaignPage>(new Error("validation_failed", "Trạng thái chiến dịch không hợp lệ.", ErrorType.Validation));
        }

        if (query.Kind is not null && !CampaignRules.IsValidKind(query.Kind))
        {
            return Result.Failure<CampaignPage>(new Error("validation_failed", "Loại chiến dịch không hợp lệ.", ErrorType.Validation));
        }

        if (query.Channel is not null && !CampaignRules.IsValidChannel(query.Channel))
        {
            return Result.Failure<CampaignPage>(new Error("validation_failed", "Kênh chiến dịch không hợp lệ.", ErrorType.Validation));
        }

        return Result.Success(await store.ListAsync(
            query.Status,
            query.Kind,
            query.Channel,
            query.Page,
            query.PageSize,
            cancellationToken));
    }
}

public sealed class GetCampaignHandler(ICampaignStore store)
    : IQueryHandler<GetCampaign, CampaignDetailView>
{
    public async Task<Result<CampaignDetailView>> Handle(GetCampaign query, CancellationToken cancellationToken)
    {
        if (query.Id == Guid.Empty)
        {
            return Result.Failure<CampaignDetailView>(new Error("not_found", "Không tìm thấy chiến dịch.", ErrorType.NotFound));
        }

        var detail = await store.GetDetailAsync(query.Id, cancellationToken);
        return detail is null
            ? Result.Failure<CampaignDetailView>(new Error("not_found", "Không tìm thấy chiến dịch.", ErrorType.NotFound))
            : Result.Success(detail);
    }
}

public sealed class CreateCampaignHandler(ICampaignStore store, IClock clock)
    : ICommandHandler<CreateCampaign, CampaignDetailView>
{
    public async Task<Result<CampaignDetailView>> Handle(CreateCampaign command, CancellationToken cancellationToken)
    {
        if (command.ActorStaffId == Guid.Empty)
        {
            return Result.Failure<CampaignDetailView>(new Error("forbidden", "Không có định danh nhân viên hợp lệ.", ErrorType.Forbidden));
        }

        var code = command.Code?.Trim();
        if (!CampaignRules.IsValidCode(code))
        {
            return Result.Failure<CampaignDetailView>(new Error(
                "validation_failed",
                "Mã chiến dịch phải gồm 3–40 ký tự chữ thường, số hoặc dấu gạch ngang (a-z, 0-9, -).",
                ErrorType.Validation));
        }

        if (!CampaignRules.TryNormalizeName(command.Name, out var name))
        {
            return Result.Failure<CampaignDetailView>(new Error(
                "validation_failed",
                "Tên chiến dịch không được để trống và tối đa 200 ký tự.",
                ErrorType.Validation));
        }

        if (!CampaignRules.IsValidKind(command.Kind))
        {
            return Result.Failure<CampaignDetailView>(new Error(
                "validation_failed",
                "Loại chiến dịch không hợp lệ.",
                ErrorType.Validation));
        }

        if (!CampaignRules.IsValidChannel(command.Channel))
        {
            return Result.Failure<CampaignDetailView>(new Error(
                "validation_failed",
                "Kênh chiến dịch không hợp lệ.",
                ErrorType.Validation));
        }

        if (!CampaignRules.TryNormalizeMessageTemplate(command.MessageTemplate, out var template))
        {
            return Result.Failure<CampaignDetailView>(new Error(
                "validation_failed",
                "Mẫu tin nhắn không hợp lệ hoặc vượt quá 4000 ký tự.",
                ErrorType.Validation));
        }

        if (!CampaignRules.TryNormalizeLandingPath(command.LandingPath, out var landingPath))
        {
            return Result.Failure<CampaignDetailView>(new Error(
                "validation_failed",
                "Đường dẫn đích phải là đường dẫn nội bộ an toàn bắt đầu bằng '/'.",
                ErrorType.Validation));
        }

        if (!CampaignRules.AreDatesValid(command.StartsAt, command.EndsAt))
        {
            return Result.Failure<CampaignDetailView>(new Error(
                "validation_failed",
                "Thời điểm kết thúc phải lớn hơn hoặc bằng thời điểm bắt đầu.",
                ErrorType.Validation));
        }

        if (command.BudgetVnd is < 0)
        {
            return Result.Failure<CampaignDetailView>(new Error(
                "validation_failed",
                "Ngân sách chiến dịch phải lớn hơn hoặc bằng 0.",
                ErrorType.Validation));
        }

        var distinctProductIds = (command.ProductIds ?? [])
            .Distinct()
            .ToArray();
        if (distinctProductIds.Length > CampaignRules.MaxProductsPerCampaign
            || distinctProductIds.Any(id => id == Guid.Empty))
        {
            return Result.Failure<CampaignDetailView>(new Error(
                "validation_failed",
                "Danh sách sản phẩm chiến dịch không hợp lệ.",
                ErrorType.Validation));
        }

        if (distinctProductIds.Length > 0 && !await store.AllProductsExistAsync(distinctProductIds, cancellationToken))
        {
            return Result.Failure<CampaignDetailView>(new Error(
                "validation_failed",
                "Một hoặc nhiều sản phẩm được chọn không tồn tại.",
                ErrorType.Validation));
        }

        return await store.CreateAsync(
            Guid.CreateVersion7(),
            code!,
            name,
            command.Kind,
            command.Channel,
            template,
            landingPath,
            command.StartsAt,
            command.EndsAt,
            command.BudgetVnd,
            distinctProductIds,
            command.ActorStaffId,
            clock.UtcNow,
            cancellationToken);
    }
}

public sealed class PatchCampaignHandler(ICampaignStore store, IClock clock)
    : ICommandHandler<PatchCampaign, CampaignDetailView>
{
    public async Task<Result<CampaignDetailView>> Handle(PatchCampaign command, CancellationToken cancellationToken)
    {
        if (command.Id == Guid.Empty)
        {
            return Result.Failure<CampaignDetailView>(new Error("not_found", "Không tìm thấy chiến dịch.", ErrorType.NotFound));
        }

        var changes = command.Changes;
        if (changes is null || !changes.HasAnyField)
        {
            return Result.Failure<CampaignDetailView>(new Error("validation_failed", "Cần cung cấp ít nhất một trường để cập nhật chiến dịch.", ErrorType.Validation));
        }

        var existing = await store.LockForUpdateAsync(command.Id, cancellationToken);
        if (existing is null)
        {
            return Result.Failure<CampaignDetailView>(new Error("not_found", "Không tìm thấy chiến dịch.", ErrorType.NotFound));
        }

        if (existing.Version != changes.ExpectedVersion)
        {
            return Result.Failure<CampaignDetailView>(new Error(
                "concurrency_conflict",
                "Chiến dịch đã bị thay đổi bởi thao tác khác. Vui lòng tải lại.",
                ErrorType.Conflict));
        }

        if (changes.HasName && changes.Name is null)
        {
            return Result.Failure<CampaignDetailView>(new Error("validation_failed", "Tên chiến dịch không được để trống.", ErrorType.Validation));
        }

        if (changes.HasKind && changes.Kind is null)
        {
            return Result.Failure<CampaignDetailView>(new Error("validation_failed", "Loại chiến dịch không được để trống.", ErrorType.Validation));
        }

        if (changes.HasChannel && changes.Channel is null)
        {
            return Result.Failure<CampaignDetailView>(new Error("validation_failed", "Kênh chiến dịch không được để trống.", ErrorType.Validation));
        }

        if (changes.HasStatus && changes.Status is null)
        {
            return Result.Failure<CampaignDetailView>(new Error("validation_failed", "Trạng thái chiến dịch không được để trống.", ErrorType.Validation));
        }

        var nextNameRaw = changes.HasName ? changes.Name : existing.Name;
        var nextKind = changes.HasKind ? changes.Kind! : existing.Kind;
        var nextChannel = changes.HasChannel ? changes.Channel! : existing.Channel;
        var nextStatus = changes.HasStatus ? changes.Status! : existing.Status;
        var nextTemplateRaw = changes.HasMessageTemplate ? changes.MessageTemplate : existing.MessageTemplate;
        var nextLandingRaw = changes.HasLandingPath ? changes.LandingPath : existing.LandingPath;
        var nextStartsAt = changes.HasStartsAt ? changes.StartsAt : existing.StartsAt;
        var nextEndsAt = changes.HasEndsAt ? changes.EndsAt : existing.EndsAt;
        var nextBudgetVnd = changes.HasBudgetVnd ? changes.BudgetVnd : existing.BudgetVnd;

        if (!CampaignRules.TryNormalizeName(nextNameRaw, out var nextName))
        {
            return Result.Failure<CampaignDetailView>(new Error("validation_failed", "Tên chiến dịch không được để trống và tối đa 200 ký tự.", ErrorType.Validation));
        }

        if (!CampaignRules.IsValidKind(nextKind))
        {
            return Result.Failure<CampaignDetailView>(new Error("validation_failed", "Loại chiến dịch không hợp lệ.", ErrorType.Validation));
        }

        if (!CampaignRules.IsValidChannel(nextChannel))
        {
            return Result.Failure<CampaignDetailView>(new Error("validation_failed", "Kênh chiến dịch không hợp lệ.", ErrorType.Validation));
        }

        if (!CampaignRules.IsValidStatus(nextStatus))
        {
            return Result.Failure<CampaignDetailView>(new Error("validation_failed", "Trạng thái chiến dịch không hợp lệ.", ErrorType.Validation));
        }

        if (!CampaignRules.CanTransitionStatus(existing.Status, nextStatus))
        {
            return Result.Failure<CampaignDetailView>(new Error(
                "invalid_status_transition",
                $"Không thể chuyển trạng thái chiến dịch từ '{existing.Status}' sang '{nextStatus}'.",
                ErrorType.Conflict));
        }

        if (CampaignRules.IsTerminalStatus(existing.Status) && changes.HasStatus && !string.Equals(existing.Status, nextStatus, StringComparison.Ordinal))
        {
            return Result.Failure<CampaignDetailView>(new Error(
                "invalid_status_transition",
                "Chiến dịch đã kết thúc hoặc đã hủy không thể chuyển trạng thái.",
                ErrorType.Conflict));
        }

        if (!CampaignRules.TryNormalizeMessageTemplate(nextTemplateRaw, out var nextTemplate))
        {
            return Result.Failure<CampaignDetailView>(new Error("validation_failed", "Mẫu tin nhắn không hợp lệ hoặc vượt quá 4000 ký tự.", ErrorType.Validation));
        }

        if (!CampaignRules.TryNormalizeLandingPath(nextLandingRaw, out var nextLanding))
        {
            return Result.Failure<CampaignDetailView>(new Error("validation_failed", "Đường dẫn đích phải là đường dẫn nội bộ an toàn bắt đầu bằng '/'.", ErrorType.Validation));
        }

        if (!CampaignRules.AreDatesValid(nextStartsAt, nextEndsAt))
        {
            return Result.Failure<CampaignDetailView>(new Error("validation_failed", "Thời điểm kết thúc phải lớn hơn hoặc bằng thời điểm bắt đầu.", ErrorType.Validation));
        }

        if (nextBudgetVnd is < 0)
        {
            return Result.Failure<CampaignDetailView>(new Error("validation_failed", "Ngân sách chiến dịch phải lớn hơn hoặc bằng 0.", ErrorType.Validation));
        }

        if (!string.Equals(existing.Channel, nextChannel, StringComparison.Ordinal)
            && await store.HasLinkedExpensesWithDifferentChannelAsync(existing.Id, nextChannel, cancellationToken))
        {
            return Result.Failure<CampaignDetailView>(new Error(
                "campaign_channel_locked",
                "Không thể đổi kênh khi chiến dịch đã có khoản chi phí marketing gắn kênh hiện tại.",
                ErrorType.Conflict));
        }

        return await store.SaveUpdatedAsync(
            existing.Id,
            nextName,
            nextKind,
            nextChannel,
            nextStatus,
            nextTemplate,
            nextLanding,
            nextStartsAt,
            nextEndsAt,
            nextBudgetVnd,
            clock.UtcNow,
            cancellationToken);
    }
}

public sealed class PutCampaignProductsHandler(ICampaignStore store, IClock clock)
    : ICommandHandler<PutCampaignProducts, CampaignDetailView>
{
    public async Task<Result<CampaignDetailView>> Handle(PutCampaignProducts command, CancellationToken cancellationToken)
    {
        if (command.CampaignId == Guid.Empty)
        {
            return Result.Failure<CampaignDetailView>(new Error("not_found", "Không tìm thấy chiến dịch.", ErrorType.NotFound));
        }

        var distinctProductIds = (command.ProductIds ?? [])
            .Distinct()
            .ToArray();
        if (distinctProductIds.Length > CampaignRules.MaxProductsPerCampaign
            || distinctProductIds.Any(id => id == Guid.Empty))
        {
            return Result.Failure<CampaignDetailView>(new Error("validation_failed", "Danh sách sản phẩm chiến dịch không hợp lệ.", ErrorType.Validation));
        }

        var existing = await store.LockForUpdateAsync(command.CampaignId, cancellationToken);
        if (existing is null)
        {
            return Result.Failure<CampaignDetailView>(new Error("not_found", "Không tìm thấy chiến dịch.", ErrorType.NotFound));
        }

        if (command.ExpectedVersion is { } expected && existing.Version != expected)
        {
            return Result.Failure<CampaignDetailView>(new Error(
                "concurrency_conflict",
                "Chiến dịch đã bị thay đổi bởi thao tác khác. Vui lòng tải lại.",
                ErrorType.Conflict));
        }

        if (!CampaignRules.CanAddRecipientsOrModifyProducts(existing.Status))
        {
            return Result.Failure<CampaignDetailView>(new Error(
                "campaign_closed",
                "Không thể thay đổi danh sách sản phẩm khi chiến dịch đã hoàn tất hoặc đã hủy.",
                ErrorType.Conflict));
        }

        if (distinctProductIds.Length > 0 && !await store.AllProductsExistAsync(distinctProductIds, cancellationToken))
        {
            return Result.Failure<CampaignDetailView>(new Error(
                "validation_failed",
                "Một hoặc nhiều sản phẩm được chọn không tồn tại.",
                ErrorType.Validation));
        }

        return await store.ReplaceProductsAsync(existing.Id, distinctProductIds, clock.UtcNow, cancellationToken);
    }
}

public sealed class PreviewCampaignRecipientsHandler(ICampaignStore store, IClock clock)
    : IQueryHandler<PreviewCampaignRecipients, CampaignRecipientPreviewView>
{
    public async Task<Result<CampaignRecipientPreviewView>> Handle(
        PreviewCampaignRecipients query,
        CancellationToken cancellationToken)
    {
        if (query.CampaignId == Guid.Empty)
        {
            return Result.Failure<CampaignRecipientPreviewView>(new Error("not_found", "Không tìm thấy chiến dịch.", ErrorType.NotFound));
        }

        var validatedFilter = CampaignFilterValidation.Normalize(query.Filters);
        if (!validatedFilter.IsSuccess)
        {
            return Result.Failure<CampaignRecipientPreviewView>(validatedFilter.Error);
        }

        var preview = await store.PreviewRecipientsAsync(
            query.CampaignId,
            validatedFilter.Value,
            clock.UtcNow,
            cancellationToken);

        return preview is null
            ? Result.Failure<CampaignRecipientPreviewView>(new Error("not_found", "Không tìm thấy chiến dịch.", ErrorType.NotFound))
            : Result.Success(preview);
    }
}

public sealed class GenerateCampaignRecipientsHandler(ICampaignStore store, IClock clock)
    : ICommandHandler<GenerateCampaignRecipients, GenerateCampaignRecipientsResult>
{
    public async Task<Result<GenerateCampaignRecipientsResult>> Handle(
        GenerateCampaignRecipients command,
        CancellationToken cancellationToken)
    {
        if (command.ActorStaffId == Guid.Empty)
        {
            return Result.Failure<GenerateCampaignRecipientsResult>(new Error("forbidden", "Không có định danh nhân viên hợp lệ.", ErrorType.Forbidden));
        }

        if (command.CampaignId == Guid.Empty)
        {
            return Result.Failure<GenerateCampaignRecipientsResult>(new Error("not_found", "Không tìm thấy chiến dịch.", ErrorType.NotFound));
        }

        var validatedFilter = CampaignFilterValidation.Normalize(command.Filters);
        if (!validatedFilter.IsSuccess)
        {
            return Result.Failure<GenerateCampaignRecipientsResult>(validatedFilter.Error);
        }

        var existing = await store.LockForUpdateAsync(command.CampaignId, cancellationToken);
        if (existing is null)
        {
            return Result.Failure<GenerateCampaignRecipientsResult>(new Error("not_found", "Không tìm thấy chiến dịch.", ErrorType.NotFound));
        }

        if (!CampaignRules.CanAddRecipientsOrModifyProducts(existing.Status))
        {
            return Result.Failure<GenerateCampaignRecipientsResult>(new Error(
                "campaign_closed",
                "Không thể thêm người nhận khi chiến dịch đã hoàn tất hoặc đã hủy.",
                ErrorType.Conflict));
        }

        return await store.GenerateRecipientsAsync(
            existing.Id,
            validatedFilter.Value,
            command.ActorStaffId,
            clock.UtcNow,
            cancellationToken);
    }
}

public sealed class ListCampaignRecipientsHandler(ICampaignStore store)
    : IQueryHandler<ListCampaignRecipients, CampaignRecipientPage>
{
    public async Task<Result<CampaignRecipientPage>> Handle(
        ListCampaignRecipients query,
        CancellationToken cancellationToken)
    {
        if (query.CampaignId == Guid.Empty)
        {
            return Result.Failure<CampaignRecipientPage>(new Error("not_found", "Không tìm thấy chiến dịch.", ErrorType.NotFound));
        }

        if (query.Page is < 1 or > 1_000_000 || query.PageSize is < 1 or > 100)
        {
            return Result.Failure<CampaignRecipientPage>(new Error("validation_failed", "Tham số phân trang không hợp lệ.", ErrorType.Validation));
        }

        if (query.Status is not null && !CampaignRules.IsValidRecipientStatus(query.Status))
        {
            return Result.Failure<CampaignRecipientPage>(new Error("validation_failed", "Trạng thái người nhận không hợp lệ.", ErrorType.Validation));
        }

        var page = await store.ListRecipientsAsync(query.CampaignId, query.Status, query.Page, query.PageSize, cancellationToken);
        return page is null
            ? Result.Failure<CampaignRecipientPage>(new Error("not_found", "Không tìm thấy chiến dịch.", ErrorType.NotFound))
            : Result.Success(page);
    }
}

public sealed class MarkCampaignRecipientSentHandler(
    ICampaignStore store,
    IClock clock)
    : ICommandHandler<MarkCampaignRecipientSent, CampaignRecipientItemView>
{
    public async Task<Result<CampaignRecipientItemView>> Handle(
        MarkCampaignRecipientSent command,
        CancellationToken cancellationToken)
    {
        if (command.ActorStaffId == Guid.Empty)
        {
            return Result.Failure<CampaignRecipientItemView>(new Error("forbidden", "Không có định danh nhân viên hợp lệ.", ErrorType.Forbidden));
        }

        if (command.CampaignId == Guid.Empty || command.RecipientId == Guid.Empty)
        {
            return Result.Failure<CampaignRecipientItemView>(new Error("not_found", "Không tìm thấy người nhận chiến dịch.", ErrorType.NotFound));
        }

        return await store.MarkRecipientSentAsync(
            command.CampaignId,
            command.RecipientId,
            command.ActorStaffId,
            clock.UtcNow,
            cancellationToken);
    }
}

public sealed class SkipCampaignRecipientHandler(
    ICampaignStore store,
    IClock clock)
    : ICommandHandler<SkipCampaignRecipient, CampaignRecipientItemView>
{
    public async Task<Result<CampaignRecipientItemView>> Handle(
        SkipCampaignRecipient command,
        CancellationToken cancellationToken)
    {
        if (command.ActorStaffId == Guid.Empty)
        {
            return Result.Failure<CampaignRecipientItemView>(new Error("forbidden", "Không có định danh nhân viên hợp lệ.", ErrorType.Forbidden));
        }

        if (command.CampaignId == Guid.Empty || command.RecipientId == Guid.Empty)
        {
            return Result.Failure<CampaignRecipientItemView>(new Error("not_found", "Không tìm thấy người nhận chiến dịch.", ErrorType.NotFound));
        }

        if (!CampaignRules.TryNormalizeSkipReason(command.Reason, out var normalizedReason))
        {
            return Result.Failure<CampaignRecipientItemView>(new Error(
                "validation_failed",
                "Lý do bỏ qua không được để trống và tối đa 500 ký tự.",
                ErrorType.Validation));
        }

        return await store.SkipRecipientAsync(
            command.CampaignId,
            command.RecipientId,
            normalizedReason,
            clock.UtcNow,
            cancellationToken);
    }
}

public sealed class GetCampaignMetricsHandler(
    ICampaignMetricsQuery queryService,
    IClock clock)
    : IQueryHandler<GetCampaignMetrics, CampaignMetricsView>
{
    public async Task<Result<CampaignMetricsView>> Handle(
        GetCampaignMetrics query,
        CancellationToken cancellationToken)
    {
        if (query.CampaignId == Guid.Empty)
        {
            return Result.Failure<CampaignMetricsView>(new Error("not_found", "Không tìm thấy chiến dịch.", ErrorType.NotFound));
        }

        var metrics = await queryService.GetAsync(
            query.CampaignId,
            query.CanReadCosts,
            clock.UtcNow,
            cancellationToken);

        return metrics is null
            ? Result.Failure<CampaignMetricsView>(new Error("not_found", "Không tìm thấy chiến dịch.", ErrorType.NotFound))
            : Result.Success(metrics);
    }
}

internal static class CampaignFilterValidation
{
    internal static Result<NormalizedCampaignRecipientFilter> Normalize(CampaignRecipientFilterInput? input)
    {
        input ??= new CampaignRecipientFilterInput();

        var groups = new List<string>();
        if (input.CustomerGroups is not null)
        {
            if (input.CustomerGroups.Count > CampaignRules.MaxFilterItems)
            {
                return Result.Failure<NormalizedCampaignRecipientFilter>(Validation("Danh sách nhóm khách hàng vượt quá giới hạn."));
            }

            foreach (var rawGroup in input.CustomerGroups)
            {
                if (rawGroup is null || !CustomerRules.CustomerGroups.Contains(rawGroup))
                {
                    return Result.Failure<NormalizedCampaignRecipientFilter>(Validation("Nhóm khách hàng trong bộ lọc không hợp lệ."));
                }

                if (!groups.Contains(rawGroup, StringComparer.Ordinal))
                {
                    groups.Add(rawGroup);
                }
            }
        }

        var tagIds = new List<Guid>();
        if (input.TagIds is not null)
        {
            if (input.TagIds.Count > CampaignRules.MaxFilterItems)
            {
                return Result.Failure<NormalizedCampaignRecipientFilter>(Validation("Danh sách nhãn trong bộ lọc vượt quá giới hạn."));
            }

            foreach (var tagId in input.TagIds)
            {
                if (tagId == Guid.Empty)
                {
                    return Result.Failure<NormalizedCampaignRecipientFilter>(Validation("Mã nhãn trong bộ lọc không hợp lệ."));
                }

                if (!tagIds.Contains(tagId))
                {
                    tagIds.Add(tagId);
                }
            }
        }

        var interests = new List<CampaignInterestFilterInput>();
        if (input.Interests is not null)
        {
            if (input.Interests.Count > CampaignRules.MaxFilterItems)
            {
                return Result.Failure<NormalizedCampaignRecipientFilter>(Validation("Danh sách sở thích trong bộ lọc vượt quá giới hạn."));
            }

            foreach (var item in input.Interests)
            {
                if (item is null || !CustomerRules.IsValidInterestShape(item.InterestType, item.RefId, item.PriceBand))
                {
                    return Result.Failure<NormalizedCampaignRecipientFilter>(Validation("Tiêu chí sở thích trong bộ lọc không hợp lệ."));
                }

                interests.Add(item);
            }
        }

        if (input.PurchasedWithinDays is <= 0 or > 36500)
        {
            return Result.Failure<NormalizedCampaignRecipientFilter>(Validation("Số ngày đã mua phải nằm trong khoảng 1..36500."));
        }

        if (input.NotPurchasedForDays is <= 0 or > 36500)
        {
            return Result.Failure<NormalizedCampaignRecipientFilter>(Validation("Số ngày chưa mua phải nằm trong khoảng 1..36500."));
        }

        if (input.LastDeliveredAfter is not null && input.LastDeliveredBefore is not null
            && input.LastDeliveredBefore.Value < input.LastDeliveredAfter.Value)
        {
            return Result.Failure<NormalizedCampaignRecipientFilter>(Validation("Khoảng thời gian mua gần nhất không hợp lệ."));
        }

        if (input.MinLtvVnd is < 0 || input.MaxLtvVnd is < 0)
        {
            return Result.Failure<NormalizedCampaignRecipientFilter>(Validation("Khoảng chi tiêu (LTV) phải lớn hơn hoặc bằng 0."));
        }

        if (input.MinLtvVnd is { } minLtv && input.MaxLtvVnd is { } maxLtv && maxLtv < minLtv)
        {
            return Result.Failure<NormalizedCampaignRecipientFilter>(Validation("Chi tiêu tối đa phải lớn hơn hoặc bằng chi tiêu tối thiểu."));
        }

        return Result.Success(new NormalizedCampaignRecipientFilter(
            groups,
            input.IsVip,
            tagIds,
            interests,
            input.PurchasedWithinDays,
            input.NotPurchasedForDays,
            input.LastDeliveredAfter?.UtcDateTime,
            input.LastDeliveredBefore?.UtcDateTime,
            input.MinLtvVnd,
            input.MaxLtvVnd));
    }

    private static Error Validation(string message)
        => new("validation_failed", message, ErrorType.Validation);
}
