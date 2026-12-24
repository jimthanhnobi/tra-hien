using FluentValidation;
using TeaPremium.Application.Media;
using TeaPremium.Application.Results;
using TeaPremium.Application.UseCases;
using TeaPremium.Domain.Catalog;

namespace TeaPremium.Application.Catalog;

public sealed record ReviewTokenPayload(
    Guid OrderLineId,
    Guid OrderId,
    Guid CustomerId,
    Guid ProductId,
    DateTimeOffset IssuedAtUtc,
    DateTimeOffset ExpiresAtUtc);

public interface IReviewRequestTokenService
{
    string CreateToken(Guid orderLineId, Guid orderId, Guid customerId, Guid productId);
    bool TryValidateToken(string token, out ReviewTokenPayload payload);
}

public sealed record StoreReviewAggregate(
    int Count,
    decimal? Average);

public sealed record StoreReviewMediaView(
    Guid AssetId,
    string Url,
    int? Width,
    int? Height,
    string Alt);

public sealed record StoreProductReviewItem(
    Guid Id,
    short Rating,
    string Content,
    string DisplayName,
    bool VerifiedPurchase,
    DateTimeOffset CreatedAt,
    IReadOnlyList<StoreReviewMediaView> Media);

public sealed record StoreProductReviewsView(
    StoreReviewAggregate Aggregate,
    IReadOnlyList<StoreProductReviewItem> Items,
    int Page,
    int PageSize,
    long TotalItems);

public sealed record StoreReviewRequestView(
    Guid OrderLineId,
    string OrderCode,
    string ProductName,
    string ProductSlug,
    string? VariantName,
    string? ProductImageUrl,
    DateTimeOffset DeliveredAt,
    DateTimeOffset TokenExpiresAt,
    bool AlreadySubmitted,
    int MaxMediaCount,
    long MaxMediaBytes);

public sealed record SubmittedProductReviewView(
    Guid Id,
    Guid ProductId,
    string ProductSlug,
    short Rating,
    string DisplayName,
    string Status,
    DateTimeOffset CreatedAt,
    int MediaCount);

public sealed record AdminProductReviewItem(
    Guid Id,
    Guid ProductId,
    string ProductName,
    string ProductSlug,
    Guid OrderLineId,
    string OrderCode,
    Guid CustomerId,
    string DisplayName,
    short Rating,
    string Content,
    string Status,
    string? RejectReason,
    DateTimeOffset CreatedAt,
    Guid? ModeratedBy,
    DateTimeOffset? ModeratedAt,
    IReadOnlyList<StoreReviewMediaView> Media);

public sealed record AdminProductReviewsPage(
    IReadOnlyList<AdminProductReviewItem> Items,
    int Page,
    int PageSize,
    long TotalItems);

public sealed record OrderLineReviewLinkView(
    Guid OrderLineId,
    Guid OrderId,
    string OrderCode,
    Guid ProductId,
    string ProductName,
    string Token,
    string ReviewUrl,
    DateTimeOffset ExpiresAt,
    DateTimeOffset ReviewRequestedAt);

public enum SendReviewRequestStatus
{
    Sent,
    Skipped
}

public sealed record SendReviewRequestOutcome(SendReviewRequestStatus Status);

public sealed record GetStoreProductReviewsQuery(
    string ProductSlug,
    int Page = 1,
    int PageSize = 10) : IQuery<StoreProductReviewsView>;

public sealed record GetStoreReviewRequestQuery(
    string Token) : IQuery<StoreReviewRequestView>;

public sealed record CreateReviewUploadIntentCommand(
    string Token,
    string FileName,
    string MimeType,
    long ByteSize) : ICommand<UploadIntent>;

public sealed record CompleteReviewUploadIntentCommand(
    Guid UploadId,
    string Token) : ICommand<AssetView>;

public sealed record SubmitProductReviewCommand(
    string Token,
    short Rating,
    string Content,
    IReadOnlyList<Guid>? AssetIds) : ICommand<SubmittedProductReviewView>;

public sealed record ListAdminReviewsQuery(
    string? Status,
    Guid? ProductId,
    int Page = 1,
    int PageSize = 20) : IQuery<AdminProductReviewsPage>;

public sealed record ApproveProductReviewCommand(
    Guid ReviewId,
    Guid StaffId) : ICommand<AdminProductReviewItem>;

public sealed record RejectProductReviewCommand(
    Guid ReviewId,
    string Reason,
    Guid StaffId) : ICommand<AdminProductReviewItem>;

public sealed record CreateOrderLineReviewLinkCommand(
    Guid OrderLineId,
    Guid StaffId) : ICommand<OrderLineReviewLinkView>;

/// <summary>One invitation email for every product of the order that can still be reviewed.</summary>
public sealed record SendReviewRequestEmailCommand(
    Guid OrderId) : ICommand<SendReviewRequestOutcome>;

public interface IProductReviewStore
{
    Task<Result<StoreProductReviewsView>> ListStoreProductReviewsAsync(GetStoreProductReviewsQuery query, CancellationToken ct);
    Task<Result<StoreReviewRequestView>> GetReviewRequestAsync(GetStoreReviewRequestQuery query, CancellationToken ct);
    Task<Result<UploadIntent>> CreateReviewUploadIntentAsync(CreateReviewUploadIntentCommand command, CancellationToken ct);
    Task<Result<AssetView>> CompleteReviewUploadIntentAsync(CompleteReviewUploadIntentCommand command, CancellationToken ct);
    Task<Result<SubmittedProductReviewView>> SubmitReviewAsync(SubmitProductReviewCommand command, CancellationToken ct);
    Task<Result<AdminProductReviewsPage>> ListAdminReviewsAsync(ListAdminReviewsQuery query, CancellationToken ct);
    Task<Result<AdminProductReviewItem>> ApproveReviewAsync(ApproveProductReviewCommand command, CancellationToken ct);
    Task<Result<AdminProductReviewItem>> RejectReviewAsync(RejectProductReviewCommand command, CancellationToken ct);
    Task<Result<OrderLineReviewLinkView>> CreateOrderLineReviewLinkAsync(CreateOrderLineReviewLinkCommand command, CancellationToken ct);
    Task<Result<SendReviewRequestOutcome>> SendReviewRequestEmailAsync(SendReviewRequestEmailCommand command, CancellationToken ct);
}

public sealed class GetStoreProductReviewsHandler(IProductReviewStore store)
    : IQueryHandler<GetStoreProductReviewsQuery, StoreProductReviewsView>
{
    public Task<Result<StoreProductReviewsView>> Handle(GetStoreProductReviewsQuery query, CancellationToken cancellationToken)
        => store.ListStoreProductReviewsAsync(query, cancellationToken);
}

public sealed class GetStoreReviewRequestHandler(IProductReviewStore store)
    : IQueryHandler<GetStoreReviewRequestQuery, StoreReviewRequestView>
{
    public Task<Result<StoreReviewRequestView>> Handle(GetStoreReviewRequestQuery query, CancellationToken cancellationToken)
        => store.GetReviewRequestAsync(query, cancellationToken);
}

public sealed class CreateReviewUploadIntentHandler(IProductReviewStore store)
    : ICommandHandler<CreateReviewUploadIntentCommand, UploadIntent>
{
    public Task<Result<UploadIntent>> Handle(CreateReviewUploadIntentCommand command, CancellationToken cancellationToken)
        => store.CreateReviewUploadIntentAsync(command, cancellationToken);
}

public sealed class CompleteReviewUploadIntentHandler(IProductReviewStore store)
    : ICommandHandler<CompleteReviewUploadIntentCommand, AssetView>
{
    public Task<Result<AssetView>> Handle(CompleteReviewUploadIntentCommand command, CancellationToken cancellationToken)
        => store.CompleteReviewUploadIntentAsync(command, cancellationToken);
}

public sealed class SubmitProductReviewHandler(IProductReviewStore store)
    : ICommandHandler<SubmitProductReviewCommand, SubmittedProductReviewView>
{
    public Task<Result<SubmittedProductReviewView>> Handle(SubmitProductReviewCommand command, CancellationToken cancellationToken)
        => store.SubmitReviewAsync(command, cancellationToken);
}

public sealed class ListAdminReviewsHandler(IProductReviewStore store)
    : IQueryHandler<ListAdminReviewsQuery, AdminProductReviewsPage>
{
    public Task<Result<AdminProductReviewsPage>> Handle(ListAdminReviewsQuery query, CancellationToken cancellationToken)
        => store.ListAdminReviewsAsync(query, cancellationToken);
}

public sealed class ApproveProductReviewHandler(IProductReviewStore store)
    : ICommandHandler<ApproveProductReviewCommand, AdminProductReviewItem>
{
    public Task<Result<AdminProductReviewItem>> Handle(ApproveProductReviewCommand command, CancellationToken cancellationToken)
        => store.ApproveReviewAsync(command, cancellationToken);
}

public sealed class RejectProductReviewHandler(IProductReviewStore store)
    : ICommandHandler<RejectProductReviewCommand, AdminProductReviewItem>
{
    public Task<Result<AdminProductReviewItem>> Handle(RejectProductReviewCommand command, CancellationToken cancellationToken)
        => store.RejectReviewAsync(command, cancellationToken);
}

public sealed class CreateOrderLineReviewLinkHandler(IProductReviewStore store)
    : ICommandHandler<CreateOrderLineReviewLinkCommand, OrderLineReviewLinkView>
{
    public Task<Result<OrderLineReviewLinkView>> Handle(CreateOrderLineReviewLinkCommand command, CancellationToken cancellationToken)
        => store.CreateOrderLineReviewLinkAsync(command, cancellationToken);
}

public sealed class SendReviewRequestEmailHandler(IProductReviewStore store)
    : ICommandHandler<SendReviewRequestEmailCommand, SendReviewRequestOutcome>
{
    public Task<Result<SendReviewRequestOutcome>> Handle(SendReviewRequestEmailCommand command, CancellationToken cancellationToken)
        => store.SendReviewRequestEmailAsync(command, cancellationToken);
}

public sealed class GetStoreProductReviewsValidator : AbstractValidator<GetStoreProductReviewsQuery>
{
    public GetStoreProductReviewsValidator()
    {
        RuleFor(x => x.ProductSlug)
            .NotEmpty()
            .MaximumLength(120)
            .Matches("\\A[a-z0-9]+(?:-[a-z0-9]+)*\\z");
        RuleFor(x => x.Page).InclusiveBetween(1, 1_000_000);
        RuleFor(x => x.PageSize).InclusiveBetween(1, 50);
    }
}

public sealed class GetStoreReviewRequestValidator : AbstractValidator<GetStoreReviewRequestQuery>
{
    public GetStoreReviewRequestValidator()
    {
        RuleFor(x => x.Token)
            .NotEmpty()
            .MaximumLength(4096)
            .Must(x => x is not null && !x.Any(char.IsControl) && !x.Any(char.IsWhiteSpace));
    }
}

public sealed class CreateReviewUploadIntentValidator : AbstractValidator<CreateReviewUploadIntentCommand>
{
    public CreateReviewUploadIntentValidator()
    {
        RuleFor(x => x.Token)
            .NotEmpty()
            .MaximumLength(4096)
            .Must(x => x is not null && !x.Any(char.IsControl) && !x.Any(char.IsWhiteSpace));
        RuleFor(x => x.FileName)
            .NotEmpty()
            .MaximumLength(255)
            .Must(x => x is not null && !x.Any(char.IsControl) && !x.Contains('/') && !x.Contains('\\'));
        RuleFor(x => x.MimeType)
            .NotEmpty()
            .Must(m => m is not null && ProductReviewRules.AllowedImageMimeTypes.Contains(m))
            .WithMessage("Chỉ hỗ trợ ảnh JPEG, PNG, WebP hoặc AVIF (không hỗ trợ SVG hoặc video).");
        RuleFor(x => x.ByteSize)
            .InclusiveBetween(1, ProductReviewRules.MaxMediaBytes)
            .WithMessage("Ảnh đánh giá phải nhỏ hơn hoặc bằng 5 MiB.");
    }
}

public sealed class CompleteReviewUploadIntentValidator : AbstractValidator<CompleteReviewUploadIntentCommand>
{
    public CompleteReviewUploadIntentValidator()
    {
        RuleFor(x => x.UploadId).NotEmpty();
        RuleFor(x => x.Token)
            .NotEmpty()
            .MaximumLength(4096)
            .Must(x => x is not null && !x.Any(char.IsControl) && !x.Any(char.IsWhiteSpace));
    }
}

public sealed class SubmitProductReviewValidator : AbstractValidator<SubmitProductReviewCommand>
{
    public SubmitProductReviewValidator()
    {
        RuleFor(x => x.Token)
            .NotEmpty()
            .MaximumLength(4096)
            .Must(x => x is not null && !x.Any(char.IsControl) && !x.Any(char.IsWhiteSpace));
        RuleFor(x => x.Rating)
            .InclusiveBetween(ProductReviewRules.MinRating, ProductReviewRules.MaxRating);
        RuleFor(x => x.Content)
            .NotEmpty()
            .MaximumLength(ProductReviewRules.MaxContentLength)
            .Must(c => c is not null && c.Trim().Length >= ProductReviewRules.MinContentLength)
            .WithMessage("Nội dung đánh giá cần tối thiểu 20 ký tự.")
            .Must(c => c is not null && !c.Any(ch => char.IsControl(ch) && ch is not ('\n' or '\r' or '\t')));
        RuleFor(x => x.AssetIds)
            .Must(ids => ids is null || ids.Count <= ProductReviewRules.MaxMediaCount)
            .WithMessage("Tối đa 3 ảnh cho mỗi đánh giá.")
            .Must(ids => ids is null || ids.All(id => id != Guid.Empty))
            .Must(ids => ids is null || ids.Distinct().Count() == ids.Count)
            .WithMessage("Danh sách ảnh không được trùng lặp.");
    }
}

public sealed class ListAdminReviewsValidator : AbstractValidator<ListAdminReviewsQuery>
{
    public ListAdminReviewsValidator()
    {
        RuleFor(x => x.Status)
            .Must(s => s is null || ProductReviewRules.IsValidStatus(s));
        RuleFor(x => x.Page).InclusiveBetween(1, 1_000_000);
        RuleFor(x => x.PageSize).InclusiveBetween(1, 100);
    }
}

public sealed class ApproveProductReviewValidator : AbstractValidator<ApproveProductReviewCommand>
{
    public ApproveProductReviewValidator()
    {
        RuleFor(x => x.ReviewId).NotEmpty();
        RuleFor(x => x.StaffId).NotEmpty();
    }
}

public sealed class RejectProductReviewValidator : AbstractValidator<RejectProductReviewCommand>
{
    public RejectProductReviewValidator()
    {
        RuleFor(x => x.ReviewId).NotEmpty();
        RuleFor(x => x.StaffId).NotEmpty();
        RuleFor(x => x.Reason)
            .NotEmpty()
            .Must(r => r is not null && r.Trim().Length is >= ProductReviewRules.MinRejectReasonLength and <= ProductReviewRules.MaxRejectReasonLength)
            .WithMessage("Lý do từ chối cần từ 3 đến 500 ký tự.")
            .Must(r => r is not null && !r.Any(char.IsControl));
    }
}

public sealed class CreateOrderLineReviewLinkValidator : AbstractValidator<CreateOrderLineReviewLinkCommand>
{
    public CreateOrderLineReviewLinkValidator()
    {
        RuleFor(x => x.OrderLineId).NotEmpty();
        RuleFor(x => x.StaffId).NotEmpty();
    }
}

public sealed class SendReviewRequestEmailValidator : AbstractValidator<SendReviewRequestEmailCommand>
{
    public SendReviewRequestEmailValidator()
    {
        RuleFor(x => x.OrderId).NotEmpty();
    }
}
