using FluentValidation;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Results;
using TeaPremium.Application.Time;
using TeaPremium.Application.UseCases;
using TeaPremium.Domain.Pricing;

namespace TeaPremium.Application.Pricing;

public sealed class ListVouchersValidator : AbstractValidator<ListVouchers>
{
    public ListVouchersValidator()
    {
        RuleFor(x => x.Page).InclusiveBetween(1, 100_000);
        RuleFor(x => x.PageSize).InclusiveBetween(1, 100);
        RuleFor(x => x.Status).Must(v => string.IsNullOrWhiteSpace(v) || VoucherRules.IsValidStatus(v.Trim()));
        RuleFor(x => x.Kind).Must(v => string.IsNullOrWhiteSpace(v) || VoucherRules.IsValidKind(v.Trim()));
        RuleFor(x => x.Q).Must(v => v is null || (CatalogInput.WithoutNul(v) && v.Length <= 40));
    }
}

public sealed class GetVoucherValidator : AbstractValidator<GetVoucher>
{
    public GetVoucherValidator()
    {
        RuleFor(x => x.Id).NotEmpty();
    }
}

public sealed class CreateVoucherValidator : AbstractValidator<CreateVoucher>
{
    public CreateVoucherValidator()
    {
        RuleFor(x => x.CreatedByStaffId).NotEmpty();
        RuleFor(x => x.Code).NotNull();
        RuleFor(x => x.DiscountType).NotNull();
    }
}

public sealed class PatchVoucherValidator : AbstractValidator<PatchVoucher>
{
    public PatchVoucherValidator()
    {
        RuleFor(x => x.Id).NotEmpty();
        RuleFor(x => x.Changes).NotNull();
    }
}

public sealed class VoucherUseCases(IVoucherStore store, IClock clock) :
    IQueryHandler<ListVouchers, VoucherPage>,
    IQueryHandler<GetVoucher, VoucherView>,
    ICommandHandler<CreateVoucher, VoucherView>,
    ICommandHandler<PatchVoucher, VoucherView>
{
    public async Task<Result<VoucherPage>> Handle(ListVouchers query, CancellationToken cancellationToken)
    {
        var status = string.IsNullOrWhiteSpace(query.Status) ? null : query.Status.Trim();
        var kind = string.IsNullOrWhiteSpace(query.Kind) ? null : query.Kind.Trim();
        var q = string.IsNullOrWhiteSpace(query.Q) ? null : query.Q.Trim();
        return Result.Success(await store.ListAsync(status, kind, q, query.Page, query.PageSize, cancellationToken));
    }

    public async Task<Result<VoucherView>> Handle(GetVoucher query, CancellationToken cancellationToken)
    {
        var view = await store.GetByIdAsync(query.Id, cancellationToken);
        return view is null
            ? Result.Failure<VoucherView>(new Error("not_found", "Không tìm thấy mã giảm giá.", ErrorType.NotFound))
            : Result.Success(view);
    }

    public async Task<Result<VoucherView>> Handle(CreateVoucher command, CancellationToken cancellationToken)
    {
        var errors = new Dictionary<string, string[]>(StringComparer.Ordinal);
        var code = VoucherRules.NormalizeCode(command.Code);
        if (!CatalogInput.WithoutNul(command.Code) || !VoucherRules.IsValidCode(code))
        {
            errors["code"] = ["invalid_voucher_code"];
        }

        var discountType = command.DiscountType?.Trim();
        if (!VoucherRules.IsValidDiscountType(discountType))
        {
            errors["discountType"] = ["invalid_discount_type"];
        }
        else if (!VoucherRules.IsValidDiscountValue(discountType!, command.DiscountValue))
        {
            errors["discountValue"] = ["invalid_discount_value"];
        }

        if (command.MaxDiscountVnd is not null)
        {
            if (discountType == VoucherRules.DiscountTypeFixed)
            {
                errors["maxDiscountVnd"] = ["max_discount_only_for_percent"];
            }
            else if (command.MaxDiscountVnd <= 0 || command.MaxDiscountVnd > VoucherRules.MaxFixedDiscountVnd)
            {
                errors["maxDiscountVnd"] = ["invalid_max_discount_vnd"];
            }
        }

        if (command.MinOrderVnd < 0 || command.MinOrderVnd > VoucherRules.MaxMinOrderVnd)
        {
            errors["minOrderVnd"] = ["invalid_min_order_vnd"];
        }

        if (command.EndsAt <= command.StartsAt)
        {
            errors["endsAt"] = ["ends_at_must_be_after_starts_at"];
        }

        if (command.UsageLimit is not null && (command.UsageLimit <= 0 || command.UsageLimit > VoucherRules.MaxUsageLimit))
        {
            errors["usageLimit"] = ["invalid_usage_limit"];
        }

        if (command.PerCustomerLimit <= 0 || command.PerCustomerLimit > VoucherRules.MaxPerCustomerLimit)
        {
            errors["perCustomerLimit"] = ["invalid_per_customer_limit"];
        }

        if (command.BoundCustomerId == Guid.Empty)
        {
            errors["boundCustomerId"] = ["invalid_bound_customer_id"];
        }

        var status = string.IsNullOrWhiteSpace(command.Status)
            ? VoucherRules.StatusActive
            : command.Status.Trim();
        if (!VoucherRules.IsValidStatus(status))
        {
            errors["status"] = ["invalid_status"];
        }

        if (errors.Count > 0)
        {
            return Result.Failure<VoucherView>(new Error(
                "validation_failed",
                "Thông tin mã giảm giá chưa hợp lệ.",
                ErrorType.Validation,
                errors));
        }

        var normalized = command with
        {
            Code = code!,
            DiscountType = discountType!,
            Status = status
        };

        return await store.CreateAsync(normalized, clock.UtcNow, cancellationToken);
    }

    public async Task<Result<VoucherView>> Handle(PatchVoucher command, CancellationToken cancellationToken)
    {
        if (!command.Changes.HasAnyField)
        {
            return Result.Failure<VoucherView>(new Error(
                "validation_failed",
                "Cần cung cấp ít nhất một trường để cập nhật mã giảm giá.",
                ErrorType.Validation));
        }

        var errors = new Dictionary<string, string[]>(StringComparer.Ordinal);
        var c = command.Changes;

        if (c.HasDiscountType && !VoucherRules.IsValidDiscountType(c.DiscountType?.Trim()))
        {
            errors["discountType"] = ["invalid_discount_type"];
        }

        if (c.HasDiscountValue && c.DiscountValue is null or <= 0 or > VoucherRules.MaxFixedDiscountVnd)
        {
            errors["discountValue"] = ["invalid_discount_value"];
        }

        if (c.HasMaxDiscountVnd && c.MaxDiscountVnd is not null && (c.MaxDiscountVnd <= 0 || c.MaxDiscountVnd > VoucherRules.MaxFixedDiscountVnd))
        {
            errors["maxDiscountVnd"] = ["invalid_max_discount_vnd"];
        }

        if (c.HasMinOrderVnd && (c.MinOrderVnd is null || c.MinOrderVnd < 0 || c.MinOrderVnd > VoucherRules.MaxMinOrderVnd))
        {
            errors["minOrderVnd"] = ["invalid_min_order_vnd"];
        }

        if (c.HasStartsAt && c.StartsAt is null)
        {
            errors["startsAt"] = ["invalid_starts_at"];
        }

        if (c.HasEndsAt && c.EndsAt is null)
        {
            errors["endsAt"] = ["invalid_ends_at"];
        }

        if (c.HasUsageLimit && c.UsageLimit is not null && (c.UsageLimit <= 0 || c.UsageLimit > VoucherRules.MaxUsageLimit))
        {
            errors["usageLimit"] = ["invalid_usage_limit"];
        }

        if (c.HasPerCustomerLimit && (c.PerCustomerLimit is null || c.PerCustomerLimit <= 0 || c.PerCustomerLimit > VoucherRules.MaxPerCustomerLimit))
        {
            errors["perCustomerLimit"] = ["invalid_per_customer_limit"];
        }

        if (c.HasBoundCustomerId && c.BoundCustomerId == Guid.Empty)
        {
            errors["boundCustomerId"] = ["invalid_bound_customer_id"];
        }

        if (c.HasStatus && !VoucherRules.IsValidStatus(c.Status?.Trim()))
        {
            errors["status"] = ["invalid_status"];
        }

        if (errors.Count > 0)
        {
            return Result.Failure<VoucherView>(new Error(
                "validation_failed",
                "Thông tin cập nhật mã giảm giá chưa hợp lệ.",
                ErrorType.Validation,
                errors));
        }

        return await store.PatchAsync(command.Id, c, cancellationToken);
    }
}
