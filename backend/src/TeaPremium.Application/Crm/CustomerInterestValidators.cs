using FluentValidation;
using TeaPremium.Application.Catalog;
using TeaPremium.Domain.Crm;

namespace TeaPremium.Application.Crm;

public sealed class CreateCustomerInterestValidator : AbstractValidator<CreateCustomerInterest>
{
    public CreateCustomerInterestValidator()
    {
        RuleFor(x => x.CustomerId).NotEmpty();

        RuleFor(x => x.InterestType)
            .NotNull()
            .Must(t => t is not null && CustomerRules.InterestTypes.Contains(t))
            .WithMessage("invalid_interest_type");

        When(x => string.Equals(x.InterestType, CustomerRules.InterestTypePriceBand, StringComparison.Ordinal), () =>
        {
            RuleFor(x => x.PriceBand)
                .NotNull()
                .Must(pb => pb is not null && CustomerRules.PriceBands.Contains(pb))
                .WithMessage("invalid_price_band");

            RuleFor(x => x.RefId)
                .Must(id => id is null)
                .WithMessage("ref_id_not_allowed_for_price_band");
        });

        When(x => x.InterestType is not null
            && CustomerRules.InterestTypes.Contains(x.InterestType)
            && !string.Equals(x.InterestType, CustomerRules.InterestTypePriceBand, StringComparison.Ordinal), () =>
        {
            RuleFor(x => x.RefId)
                .Must(id => id is { } value && value != Guid.Empty)
                .WithMessage("invalid_ref_id");

            RuleFor(x => x.PriceBand)
                .Must(pb => pb is null)
                .WithMessage("price_band_not_allowed");
        });

        RuleFor(x => x.RowVersion)
            .Must(rv => rv is null || CatalogVersions.TryDecode(rv, out _))
            .WithMessage("invalid_row_version");
    }
}

public sealed class DeleteCustomerInterestValidator : AbstractValidator<DeleteCustomerInterest>
{
    public DeleteCustomerInterestValidator()
    {
        RuleFor(x => x.CustomerId).NotEmpty();
        RuleFor(x => x.InterestId).NotEmpty();
        RuleFor(x => x.RowVersion)
            .Must(rv => rv is null || CatalogVersions.TryDecode(rv, out _))
            .WithMessage("invalid_row_version");
    }
}
