using TeaPremium.Application.Catalog;
using TeaPremium.Application.Results;
using TeaPremium.Application.Time;
using TeaPremium.Application.UseCases;
using TeaPremium.Domain.Crm;

namespace TeaPremium.Application.Crm;

internal static class CustomerInterestErrors
{
    public static Error ReferenceNotFound()
        => CustomerErrors.Validation("refId", "interest_reference_not_found", "Không tìm thấy đối tượng danh mục tương ứng.");

    public static Error InterestAlreadyExists()
        => new("interest_already_exists", "Sở thích thủ công này đã tồn tại trên hồ sơ khách hàng.", ErrorType.Conflict);

    public static Error OrderInterestImmutable()
        => new("order_interest_immutable", "Không thể xóa sở thích được hệ thống tạo tự động từ đơn hàng.", ErrorType.Conflict);

    public static Error InterestNotFound()
        => new("not_found", "Không tìm thấy sở thích khách hàng.", ErrorType.NotFound);
}

public sealed class CreateCustomerInterestHandler(
    ICustomerInterestStore store,
    ICatalogInterestReferenceRead catalogRef,
    IClock clock) : ICommandHandler<CreateCustomerInterest, CustomerInterestView>
{
    public async Task<Result<CustomerInterestView>> Handle(CreateCustomerInterest command, CancellationToken cancellationToken)
    {
        if (!CustomerRules.IsValidInterestShape(command.InterestType, command.RefId, command.PriceBand))
        {
            return Result.Failure<CustomerInterestView>(
                CustomerErrors.Validation("interestType", "invalid_interest_shape"));
        }

        uint? expectedVersion = null;
        if (command.RowVersion is not null)
        {
            if (!CatalogVersions.TryDecode(command.RowVersion, out var parsed))
            {
                return Result.Failure<CustomerInterestView>(
                    CustomerErrors.Validation("rowVersion", "invalid_row_version"));
            }

            expectedVersion = parsed;
        }

        var customer = await store.LockCustomerAsync(command.CustomerId, cancellationToken);
        if (customer is null)
        {
            return Result.Failure<CustomerInterestView>(CustomerErrors.NotFound());
        }

        if (string.Equals(customer.ContactStatus, "erased", StringComparison.Ordinal))
        {
            return Result.Failure<CustomerInterestView>(CustomerErrors.CustomerErased());
        }

        if (customer.MergedIntoCustomerId is { } mergedIntoId)
        {
            return Result.Failure<CustomerInterestView>(CustomerPrivacyErrors.CustomerMergedWithTarget(mergedIntoId));
        }

        if (expectedVersion is { } expected && customer.Version != expected)
        {
            return Result.Failure<CustomerInterestView>(CustomerErrors.ConcurrencyConflict());
        }

        if (!string.Equals(command.InterestType, CustomerRules.InterestTypePriceBand, StringComparison.Ordinal))
        {
            var exists = await catalogRef.ReferenceExistsAsync(command.InterestType, command.RefId!.Value, cancellationToken);
            if (!exists)
            {
                return Result.Failure<CustomerInterestView>(CustomerInterestErrors.ReferenceNotFound());
            }
        }

        var nowUtc = InteractionTimestampParser.TruncateToMicroseconds(clock.UtcNow.UtcDateTime);
        return await store.CreateManualInterestAsync(
            command.CustomerId,
            command.InterestType,
            command.RefId,
            command.PriceBand,
            expectedVersion,
            nowUtc,
            cancellationToken);
    }
}

public sealed class DeleteCustomerInterestHandler(
    ICustomerInterestStore store,
    IClock clock) : ICommandHandler<DeleteCustomerInterest, bool>
{
    public async Task<Result<bool>> Handle(DeleteCustomerInterest command, CancellationToken cancellationToken)
    {
        uint? expectedVersion = null;
        if (command.RowVersion is not null)
        {
            if (!CatalogVersions.TryDecode(command.RowVersion, out var parsed))
            {
                return Result.Failure<bool>(CustomerErrors.Validation("rowVersion", "invalid_row_version"));
            }

            expectedVersion = parsed;
        }

        var customer = await store.LockCustomerAsync(command.CustomerId, cancellationToken);
        if (customer is null)
        {
            return Result.Failure<bool>(CustomerErrors.NotFound());
        }

        if (string.Equals(customer.ContactStatus, "erased", StringComparison.Ordinal))
        {
            return Result.Failure<bool>(CustomerErrors.CustomerErased());
        }

        if (customer.MergedIntoCustomerId is { } mergedIntoId)
        {
            return Result.Failure<bool>(CustomerPrivacyErrors.CustomerMergedWithTarget(mergedIntoId));
        }

        if (expectedVersion is { } expected && customer.Version != expected)
        {
            return Result.Failure<bool>(CustomerErrors.ConcurrencyConflict());
        }

        var nowUtc = InteractionTimestampParser.TruncateToMicroseconds(clock.UtcNow.UtcDateTime);
        return await store.DeleteManualInterestAsync(
            command.CustomerId,
            command.InterestId,
            expectedVersion,
            nowUtc,
            cancellationToken);
    }
}
