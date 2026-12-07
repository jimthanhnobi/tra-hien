using FluentValidation;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Results;
using TeaPremium.Application.Time;
using TeaPremium.Application.UseCases;
using TeaPremium.Domain.Marketing;

namespace TeaPremium.Application.Marketing;

public sealed record ListTrackingLinks(
    string? Channel,
    bool IncludeExpired,
    int Page,
    int PageSize) : IQuery<TrackingLinkPage>;

public sealed record GetTrackingLink(Guid Id) : IQuery<TrackingLinkView>;

public sealed record CreateTrackingLink(
    string TargetPath,
    string? Channel,
    string? Label,
    DateTimeOffset? ExpiresAt,
    string? Code,
    Guid ActorId) : ICommand<TrackingLinkView>;

public sealed record UpdateTrackingLink(
    Guid Id,
    string? TargetPath,
    bool HasChannel,
    string? Channel,
    bool HasLabel,
    string? Label,
    bool HasExpiresAt,
    DateTimeOffset? ExpiresAt) : ICommand<TrackingLinkView>;

public sealed record DeleteTrackingLink(Guid Id) : ICommand<bool>;

public sealed class ListTrackingLinksValidator : AbstractValidator<ListTrackingLinks>
{
    public ListTrackingLinksValidator()
    {
        RuleFor(x => x.Page).InclusiveBetween(1, 1_000_000);
        RuleFor(x => x.PageSize).InclusiveBetween(1, 100);
        RuleFor(x => x.Channel)
            .Must(c => string.IsNullOrWhiteSpace(c) || TrackingLinkRules.IsValidChannel(c.Trim()))
            .WithMessage("Kênh theo dõi không hợp lệ.");
    }
}

public sealed class GetTrackingLinkValidator : AbstractValidator<GetTrackingLink>
{
    public GetTrackingLinkValidator() => RuleFor(x => x.Id).NotEmpty();
}

public sealed class CreateTrackingLinkValidator : AbstractValidator<CreateTrackingLink>
{
    public CreateTrackingLinkValidator()
    {
        RuleFor(x => x.ActorId).NotEmpty();
        RuleFor(x => x.TargetPath)
            .NotEmpty()
            .Must(p => TrackingLinkRules.IsSafeInternalRedirectPath(p?.Trim()))
            .WithMessage("Đường dẫn đích phải là đường dẫn nội bộ hợp lệ bắt đầu bằng '/'.");
        RuleFor(x => x.Channel)
            .Must(c => string.IsNullOrWhiteSpace(c) || TrackingLinkRules.IsValidChannel(c.Trim()))
            .WithMessage("Kênh theo dõi không hợp lệ.");
        RuleFor(x => x.Label)
            .Must(l => l is null || (CatalogInput.WithoutNul(l) && l.Trim().Length <= TrackingLinkRules.MaxLabelLength))
            .WithMessage("Nhãn ghi chú không hợp lệ hoặc quá 160 ký tự.");
        RuleFor(x => x.Code)
            .Must(c => string.IsNullOrWhiteSpace(c) || TrackingLinkRules.IsValidCode(c.Trim()))
            .WithMessage("Mã link phải gồm 6–12 ký tự chữ hoặc số (A-Z, a-z, 0-9).");
    }
}

public sealed class UpdateTrackingLinkValidator : AbstractValidator<UpdateTrackingLink>
{
    public UpdateTrackingLinkValidator()
    {
        RuleFor(x => x.Id).NotEmpty();
        When(x => x.TargetPath is not null, () =>
        {
            RuleFor(x => x.TargetPath)
                .Must(p => TrackingLinkRules.IsSafeInternalRedirectPath(p?.Trim()))
                .WithMessage("Đường dẫn đích phải là đường dẫn nội bộ hợp lệ bắt đầu bằng '/'.");
        });
        When(x => x.HasChannel && !string.IsNullOrWhiteSpace(x.Channel), () =>
        {
            RuleFor(x => x.Channel)
                .Must(c => TrackingLinkRules.IsValidChannel(c!.Trim()))
                .WithMessage("Kênh theo dõi không hợp lệ.");
        });
        When(x => x.HasLabel && x.Label is not null, () =>
        {
            RuleFor(x => x.Label)
                .Must(l => CatalogInput.WithoutNul(l) && l!.Trim().Length <= TrackingLinkRules.MaxLabelLength)
                .WithMessage("Nhãn ghi chú không hợp lệ hoặc quá 160 ký tự.");
        });
    }
}

public sealed class DeleteTrackingLinkValidator : AbstractValidator<DeleteTrackingLink>
{
    public DeleteTrackingLinkValidator() => RuleFor(x => x.Id).NotEmpty();
}

public sealed class ListTrackingLinksHandler(ITrackingLinkStore store, IClock clock)
    : IQueryHandler<ListTrackingLinks, TrackingLinkPage>
{
    public async Task<Result<TrackingLinkPage>> Handle(ListTrackingLinks query, CancellationToken cancellationToken)
    {
        var channel = string.IsNullOrWhiteSpace(query.Channel) ? null : query.Channel.Trim();
        var page = await store.ListAsync(channel, query.IncludeExpired, query.Page, query.PageSize, clock.UtcNow, cancellationToken);
        return Result.Success(page);
    }
}

public sealed class GetTrackingLinkHandler(ITrackingLinkStore store, IClock clock)
    : IQueryHandler<GetTrackingLink, TrackingLinkView>
{
    public async Task<Result<TrackingLinkView>> Handle(GetTrackingLink query, CancellationToken cancellationToken)
    {
        var view = await store.GetByIdAsync(query.Id, clock.UtcNow, cancellationToken);
        return view is null
            ? Result.Failure<TrackingLinkView>(new Error("not_found", "Không tìm thấy liên kết theo dõi.", ErrorType.NotFound))
            : Result.Success(view);
    }
}

public sealed class CreateTrackingLinkHandler(ITrackingLinkStore store, IClock clock)
    : ICommandHandler<CreateTrackingLink, TrackingLinkView>
{
    public Task<Result<TrackingLinkView>> Handle(CreateTrackingLink command, CancellationToken cancellationToken)
    {
        var now = clock.UtcNow;
        var targetPath = command.TargetPath.Trim();
        var channel = string.IsNullOrWhiteSpace(command.Channel) ? null : command.Channel.Trim();
        var label = string.IsNullOrWhiteSpace(command.Label) ? null : command.Label.Trim();
        var code = string.IsNullOrWhiteSpace(command.Code) ? null : command.Code.Trim();

        if (command.ExpiresAt is { } expiresAt && expiresAt <= now)
        {
            return Task.FromResult(Result.Failure<TrackingLinkView>(new Error(
                "validation_failed",
                "Thời hạn liên kết phải lớn hơn thời điểm hiện tại.",
                ErrorType.Validation,
                new Dictionary<string, string[]>(StringComparer.Ordinal) { ["expiresAt"] = ["must_be_in_future"] })));
        }

        return store.CreateAsync(code, targetPath, channel, label, command.ExpiresAt, command.ActorId, now, cancellationToken);
    }
}

public sealed class UpdateTrackingLinkHandler(ITrackingLinkStore store, IClock clock)
    : ICommandHandler<UpdateTrackingLink, TrackingLinkView>
{
    public Task<Result<TrackingLinkView>> Handle(UpdateTrackingLink command, CancellationToken cancellationToken)
    {
        if (command.TargetPath is null && !command.HasChannel && !command.HasLabel && !command.HasExpiresAt)
        {
            return Task.FromResult(Result.Failure<TrackingLinkView>(new Error(
                "validation_failed",
                "Cần cung cấp ít nhất một trường để cập nhật.",
                ErrorType.Validation)));
        }

        var targetPath = command.TargetPath?.Trim();
        var channel = command.HasChannel
            ? (string.IsNullOrWhiteSpace(command.Channel) ? null : command.Channel.Trim())
            : null;
        var label = command.HasLabel
            ? (string.IsNullOrWhiteSpace(command.Label) ? null : command.Label.Trim())
            : null;

        return store.UpdateAsync(
            command.Id,
            targetPath,
            command.HasChannel,
            channel,
            command.HasLabel,
            label,
            command.HasExpiresAt,
            command.ExpiresAt,
            clock.UtcNow,
            cancellationToken);
    }
}

public sealed class DeleteTrackingLinkHandler(ITrackingLinkStore store)
    : ICommandHandler<DeleteTrackingLink, bool>
{
    public Task<Result<bool>> Handle(DeleteTrackingLink command, CancellationToken cancellationToken)
        => store.DeleteAsync(command.Id, cancellationToken);
}
