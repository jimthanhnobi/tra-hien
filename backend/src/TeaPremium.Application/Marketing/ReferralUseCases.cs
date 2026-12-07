using FluentValidation;
using TeaPremium.Application.Results;
using TeaPremium.Application.Time;
using TeaPremium.Application.UseCases;
using TeaPremium.Domain.Marketing;

namespace TeaPremium.Application.Marketing;

public sealed class ListAdminReferralsValidator : AbstractValidator<ListAdminReferrals>
{
    public ListAdminReferralsValidator()
    {
        RuleFor(x => x.Page).InclusiveBetween(1, 100_000);
        RuleFor(x => x.PageSize).InclusiveBetween(1, 100);
        RuleFor(x => x.Status).Must(v => string.IsNullOrWhiteSpace(v) || ReferralRules.IsValidStatus(v.Trim()));
    }
}

public sealed class IssueCustomerReferralCodeValidator : AbstractValidator<IssueCustomerReferralCode>
{
    public IssueCustomerReferralCodeValidator()
    {
        RuleFor(x => x.CustomerId).NotEmpty();
    }
}

public sealed class GetAccountReferralValidator : AbstractValidator<GetAccountReferral>
{
    public GetAccountReferralValidator()
    {
        RuleFor(x => x.CustomerAccountId).NotEmpty();
    }
}

public sealed class QualifyReferralValidator : AbstractValidator<QualifyReferral>
{
    public QualifyReferralValidator()
    {
        RuleFor(x => x.ReferralId).NotEmpty();
    }
}

public sealed class ReferralUseCases(IReferralStore store, IClock clock) :
    IQueryHandler<ListAdminReferrals, AdminReferralPage>,
    ICommandHandler<IssueCustomerReferralCode, CustomerReferralCodeView>,
    IQueryHandler<GetAccountReferral, AccountReferralView>,
    ICommandHandler<QualifyReferral, QualifyReferralOutcome>
{
    public async Task<Result<AdminReferralPage>> Handle(ListAdminReferrals query, CancellationToken cancellationToken)
    {
        var status = string.IsNullOrWhiteSpace(query.Status) ? null : query.Status.Trim();
        return Result.Success(await store.ListAdminReferralsAsync(status, query.Page, query.PageSize, cancellationToken));
    }

    public Task<Result<CustomerReferralCodeView>> Handle(IssueCustomerReferralCode command, CancellationToken cancellationToken) =>
        store.IssueCustomerReferralCodeAsync(command.CustomerId, clock.UtcNow, cancellationToken);

    public Task<Result<AccountReferralView>> Handle(GetAccountReferral query, CancellationToken cancellationToken) =>
        store.GetAccountReferralAsync(query.CustomerAccountId, clock.UtcNow, cancellationToken);

    public Task<Result<QualifyReferralOutcome>> Handle(QualifyReferral command, CancellationToken cancellationToken) =>
        store.QualifyReferralAsync(command.ReferralId, clock.UtcNow, cancellationToken);
}
