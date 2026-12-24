using FluentValidation;
using TeaPremium.Application.AdministrativeData;
using TeaPremium.Application.Cart;
using TeaPremium.Application.Catalog;
using TeaPremium.Application.Crm.Contracts;
using TeaPremium.Application.Inventory;
using TeaPremium.Application.Marketing;
using TeaPremium.Application.Marketing.Contracts;
using TeaPremium.Application.Outbox;
using TeaPremium.Application.Payments;
using TeaPremium.Application.Pricing;
using TeaPremium.Application.Results;
using TeaPremium.Application.Time;
using TeaPremium.Application.UseCases;
using TeaPremium.Domain.Crm;
using TeaPremium.Domain.Marketing;
using TeaPremium.Domain.Orders;

namespace TeaPremium.Application.Orders;

public sealed record QuoteWebCheckout(
    StoreCartActor Actor,
    string ProvinceCode,
    string? DiscountCode,
    string? ReferralCode) : IQuery<StoreCheckoutQuoteView>;

public sealed record StoreCheckoutContactInput(
    string Name,
    string Phone,
    string? Email);

public sealed record StoreCheckoutShippingInput(
    string ReceiverName,
    string ReceiverPhone,
    string ProvinceCode,
    string WardCode,
    string AddressLine);

public sealed record PlaceWebOrderHttp(
    StoreCartActor Actor,
    StoreCheckoutContactInput Contact,
    StoreCheckoutShippingInput Shipping,
    string PaymentMethod,
    bool AcceptTerms,
    bool MarketingConsent,
    long ExpectedTotalVnd,
    bool SaveAddress,
    string? CustomerNote,
    string? DiscountCode,
    string? ReferralCode,
    string? Website,
    string? RawUtmCookie,
    string? RawAttrCookie = null,
    string? RawConsentCookie = null) : ICommand<StoreOrderCreatedView>;

public sealed class QuoteWebCheckoutValidator : AbstractValidator<QuoteWebCheckout>
{
    public QuoteWebCheckoutValidator()
    {
        RuleFor(x => x.Actor).NotNull();
        RuleFor(x => x.ProvinceCode).NotNull();
    }
}

public sealed class PlaceWebOrderHttpValidator : AbstractValidator<PlaceWebOrderHttp>
{
    public PlaceWebOrderHttpValidator()
    {
        RuleFor(x => x.Actor).NotNull();
        RuleFor(x => x.Contact).NotNull();
        RuleFor(x => x.Shipping).NotNull();
    }
}

public sealed class QuoteWebCheckoutHandler(
    IStoreCheckoutCartPort cartPort,
    IStoreCheckoutCustomerPort customerPort,
    IAdministrativeReferenceData adminRef,
    IVoucherRedemptionPort vouchers,
    IReferralCheckoutPort referralCheckout,
    IOrderPricingRead pricingRead,
    IClock clock) : IQueryHandler<QuoteWebCheckout, StoreCheckoutQuoteView>
{
    public async Task<Result<StoreCheckoutQuoteView>> Handle(QuoteWebCheckout query, CancellationToken cancellationToken)
    {
        var ct = cancellationToken;

        if (!AdministrativeProvinceCode.TryNormalize(query.ProvinceCode, out var provinceCode))
        {
            return Result.Failure<StoreCheckoutQuoteView>(ValidationError("provinceCode", "invalid_province_code", "Mã tỉnh/thành không hợp lệ."));
        }

        var discountCheck = StoreCheckoutValidation.ValidateDiscountAndReferral(query.DiscountCode, query.ReferralCode);
        if (discountCheck.Error is not null)
        {
            return Result.Failure<StoreCheckoutQuoteView>(discountCheck.Error);
        }

        if (!await adminRef.IsReadyAsync(ct))
        {
            return Result.Failure<StoreCheckoutQuoteView>(Error.BusinessRule("administrative_data_not_ready", "Danh mục địa giới hành chính chưa sẵn sàng."));
        }

        if (!await adminRef.IsActiveSelectionAsync(provinceCode, null, ct))
        {
            return Result.Failure<StoreCheckoutQuoteView>(new Error(
                "invalid_address_location",
                "Mã tỉnh/thành không hợp lệ hoặc đã ngừng hoạt động.",
                ErrorType.Validation,
                new Dictionary<string, string[]>(StringComparer.Ordinal) { ["provinceCode"] = ["invalid_address_location"] }));
        }

        var now = clock.UtcNow;
        var cartLines = await cartPort.ReadCartLinesForQuoteAsync(query.Actor, now, ct);
        var settings = await pricingRead.GetOrderSettingsAsync(ct);

        // G10 anti-oracle: never accept or resolve customer by phone on quote; only use authenticated CustomerCookie when present.
        Guid? customerId = query.Actor.CustomerAccountId is { } accountId
            ? await customerPort.ResolveAccountCustomerIdAsync(accountId, ct)
            : null;

        VoucherDiscountInput? voucherInput = null;
        if (discountCheck.NormalizedDiscountCode is { } voucherCode)
        {
            var snapshot = await vouchers.GetByCodeAsync(voucherCode, ct);
            var customerApplied = snapshot is not null && customerId is { } cid
                ? await vouchers.CountAppliedByCustomerAsync(snapshot.Id, cid, excludeOrderId: null, ct)
                : 0;
            voucherInput = new VoucherDiscountInput(voucherCode, snapshot, customerId, customerApplied);
        }

        // BR-MKT-05 / G10: Quote never receives phone; validate format/existence/active/min_order,
        // and check eligibility/self-referral only when authenticated CustomerCookie is present.
        ReferralDiscountInput? referralInput = null;
        if (discountCheck.NormalizedReferralCode is { } referralCode)
        {
            var referralSettings = await referralCheckout.GetReferralSettingsAsync(ct);
            var lookup = ReferralRules.IsValidCodeFormat(referralCode)
                ? await referralCheckout.LookupReferralCodeAsync(referralCode, ct)
                : null;

            var codeExists = lookup is not null;
            var codeIsActive = lookup is not null && lookup.IsActive && !lookup.ReferrerUnavailable;
            var isSelfReferral = false;
            var isEligible = true;

            if (lookup is not null && customerId is { } cid)
            {
                var eligibility = await customerPort.GetCustomerReferralEligibilityAsync(cid, ct);
                var hasPriorReferral = await referralCheckout.HasExistingReferralForRefereeAsync(cid, ct);
                isSelfReferral = ReferralRules.IsSelfReferral(
                    lookup.ReferrerCustomerId,
                    lookup.ReferrerPhoneE164,
                    cid,
                    eligibility?.PhoneE164,
                    contactPhoneE164: null,
                    receiverPhoneE164: null);
                isEligible = eligibility is not null && ReferralRules.IsEligibleReferee(
                    eligibility.Origin,
                    eligibility.HadLegacyPurchase,
                    eligibility.DeliveredOrdersCount,
                    hasPriorReferral);
            }

            referralInput = new ReferralDiscountInput(
                referralCode,
                codeExists,
                codeIsActive,
                isSelfReferral,
                isEligible,
                referralSettings.WelcomeDiscountVnd,
                referralSettings.WelcomeMinOrderVnd);
        }

        var calcLines = cartLines.Select(line => new CheckoutLineInput(
            line.VariantId,
            line.ProductId,
            line.Sku,
            line.ProductName,
            line.VariantName,
            line.ProductActive,
            line.VariantActive,
            line.BasePriceVnd,
            line.Promotions,
            line.IsUniquePiece,
            line.AvailableStock,
            line.RequestedQuantity)).ToArray();

        var calc = CheckoutCalculator.Calculate(new CheckoutCalculationInput(
            CheckoutMode.WebQuote,
            now,
            calcLines,
            new CheckoutDiscountInput(voucherInput, Referral: referralInput),
            new ShippingRuleInput(settings.ShippingFlatFeeVnd, settings.ShippingFreeThresholdVnd),
            new CheckoutLimits(settings.MaxQuantityPerLineWeb, settings.MaxStaffDiscountPercent)));

        if (!calc.IsSuccess)
        {
            return Result.Failure<StoreCheckoutQuoteView>(StoreCheckoutValidation.MapCalculationError(calc));
        }

        var cartByVariant = cartLines.ToDictionary(x => x.VariantId);
        var lineViews = calc.PricedLines.Select(line =>
        {
            var meta = cartByVariant[line.VariantId];
            return new StoreCheckoutQuoteLineView(
                line.VariantId,
                meta.ProductSlug,
                line.ProductName,
                line.Sku,
                line.VariantName,
                meta.Image,
                meta.IsUniquePiece,
                line.Quantity,
                line.ListPriceVnd,
                line.UnitPriceVnd,
                line.PriceSource,
                line.LineTotalVnd,
                line.IsAvailable,
                line.UnavailableReason);
        }).ToArray();

        var hasAvailableLines = lineViews.Any(x => x.IsAvailable);
        var shippingFeeVnd = hasAvailableLines ? calc.ShippingFeeVnd : 0L;
        var totalVnd = hasAvailableLines ? calc.TotalVnd : 0L;

        return Result.Success(new StoreCheckoutQuoteView(
            lineViews,
            calc.SubtotalVnd,
            calc.DiscountVnd,
            calc.DiscountLabel,
            shippingFeeVnd,
            totalVnd,
            calc.UnavailableLines.Count > 0,
            calc.Warnings.Select(w => new StoreCheckoutWarningView(w.Code, w.VariantId, w.Message)).ToArray()));
    }

    private static Error ValidationError(string field, string code, string message) => new(
        "validation_failed",
        message,
        ErrorType.Validation,
        new Dictionary<string, string[]>(StringComparer.Ordinal) { [field] = [code] });
}

public sealed class PlaceWebOrderHttpHandler(
    IStoreCheckoutCartPort cartPort,
    IStoreCheckoutCustomerPort customerPort,
    IStoreCheckoutAntiAbusePort antiAbuse,
    IAdministrativeReferenceData adminRef,
    IOrderRepository orders,
    IInventoryReservationService reservations,
    IVoucherRedemptionPort vouchers,
    IReferralCheckoutPort referralCheckout,
    IOrderPricingRead pricingRead,
    IStorePaymentSettingsRead paymentSettingsRead,
    IPaymentProviderResolver paymentProviders,
    IMarketingAttributionPort marketingAttribution,
    IOutboxWriter outbox,
    IClock clock) : ICommandHandler<PlaceWebOrderHttp, StoreOrderCreatedView>
{
    public const int MaxPendingUnpaidBankTransferOrdersPerPhone = 3;
    public const int MaxWebOrdersPerPhonePerDay = 5;

    public static bool RequiresCustomerMutationLock(
        bool marketingConsent,
        Guid? customerAccountId,
        bool saveAddress,
        string? normalizedEmail,
        string? normalizedReferralCode) =>
        marketingConsent
        || (customerAccountId is not null && saveAddress)
        || normalizedEmail is not null
        || normalizedReferralCode is not null;

    public async Task<Result<StoreOrderCreatedView>> Handle(PlaceWebOrderHttp command, CancellationToken cancellationToken)
    {
        var ct = cancellationToken;

        // 1. Honeypot (BR-CRT-09): website field must be null or empty.
        if (!string.IsNullOrEmpty(command.Website))
        {
            return Result.Failure<StoreOrderCreatedView>(new Error(
                "validation_failed",
                "Yêu cầu đặt hàng không hợp lệ.",
                ErrorType.Validation));
        }

        // 2. Validate request fields (BR-CRT-06 step 2 + G10).
        var validationErrors = new Dictionary<string, string[]>(StringComparer.Ordinal);

        if (!command.AcceptTerms)
        {
            validationErrors["acceptTerms"] = ["accept_terms_required"];
        }

        if (command.ExpectedTotalVnd < 0)
        {
            validationErrors["expectedTotalVnd"] = ["invalid_expected_total"];
        }

        var contactName = NormalizeTrimmed(command.Contact.Name);
        if (contactName is null || !CatalogInput.WithoutNul(command.Contact.Name) || contactName.Length is < 2 or > 100)
        {
            validationErrors["contact.name"] = ["invalid_contact_name"];
        }

        var normalizedEmail = NormalizeTrimmed(command.Contact.Email);
        if (normalizedEmail is not null && (!CatalogInput.WithoutNul(command.Contact.Email) || !CustomerRules.IsValidEmail(normalizedEmail)))
        {
            validationErrors["contact.email"] = ["invalid_email"];
        }

        var receiverName = NormalizeTrimmed(command.Shipping.ReceiverName);
        if (receiverName is null || !CatalogInput.WithoutNul(command.Shipping.ReceiverName) || receiverName.Length is < 2 or > 100)
        {
            validationErrors["shipping.receiverName"] = ["invalid_receiver_name"];
        }

        var addressLine = NormalizeTrimmed(command.Shipping.AddressLine);
        if (addressLine is null || !CatalogInput.WithoutNul(command.Shipping.AddressLine) || addressLine.Length is < 5 or > 255)
        {
            validationErrors["shipping.addressLine"] = ["invalid_address_line"];
        }

        var customerNote = NormalizeTrimmed(command.CustomerNote);
        if (command.CustomerNote is not null && (!CatalogInput.WithoutNul(command.CustomerNote) || (customerNote?.Length ?? 0) > 500))
        {
            validationErrors["customerNote"] = ["invalid_customer_note"];
        }

        if (!OrderPaymentMethod.IsValid(command.PaymentMethod))
        {
            validationErrors["paymentMethod"] = ["invalid_payment_method"];
        }

        if (!AdministrativeProvinceCode.TryNormalize(command.Shipping.ProvinceCode, out var provinceCode))
        {
            validationErrors["shipping.provinceCode"] = ["invalid_province_code"];
        }

        if (!AdministrativeProvinceCode.TryNormalize(command.Shipping.WardCode, out var wardCode))
        {
            validationErrors["shipping.wardCode"] = ["invalid_ward_code"];
        }

        var discountCheck = StoreCheckoutValidation.ValidateDiscountAndReferral(command.DiscountCode, command.ReferralCode);
        if (discountCheck.Error is { Type: ErrorType.Validation } discountValidationError)
        {
            if (discountValidationError.ValidationErrors is not null)
            {
                foreach (var entry in discountValidationError.ValidationErrors)
                {
                    validationErrors[entry.Key] = entry.Value;
                }
            }
            else
            {
                validationErrors["discountCode"] = ["invalid_discount_code"];
            }
        }

        if (validationErrors.Count > 0)
        {
            return Result.Failure<StoreOrderCreatedView>(new Error(
                "validation_failed",
                "Thông tin đặt hàng chưa hợp lệ.",
                ErrorType.Validation,
                validationErrors));
        }

        if (string.IsNullOrWhiteSpace(command.Contact.Phone)
            || !CustomerRules.TryNormalizePhone(command.Contact.Phone, out var contactPhoneE164)
            || contactPhoneE164 is null)
        {
            return Result.Failure<StoreOrderCreatedView>(new Error(
                "invalid_phone",
                "Số điện thoại liên hệ không hợp lệ.",
                ErrorType.Validation,
                new Dictionary<string, string[]>(StringComparer.Ordinal) { ["contact.phone"] = ["invalid_phone"] }));
        }

        if (string.IsNullOrWhiteSpace(command.Shipping.ReceiverPhone)
            || !CustomerRules.TryNormalizePhone(command.Shipping.ReceiverPhone, out var receiverPhoneE164)
            || receiverPhoneE164 is null)
        {
            return Result.Failure<StoreOrderCreatedView>(new Error(
                "invalid_phone",
                "Số điện thoại người nhận không hợp lệ.",
                ErrorType.Validation,
                new Dictionary<string, string[]>(StringComparer.Ordinal) { ["shipping.receiverPhone"] = ["invalid_phone"] }));
        }

        // G10: referralCode placeholder returns 422 referral_not_available until P5.
        if (discountCheck.Error is not null)
        {
            return Result.Failure<StoreOrderCreatedView>(discountCheck.Error);
        }

        if (!await adminRef.IsReadyAsync(ct))
        {
            return Result.Failure<StoreOrderCreatedView>(Error.BusinessRule("administrative_data_not_ready", "Danh mục địa giới hành chính chưa sẵn sàng."));
        }

        if (!await adminRef.IsActiveSelectionAsync(provinceCode, wardCode, ct))
        {
            return Result.Failure<StoreOrderCreatedView>(new Error(
                "invalid_address_location",
                "Tỉnh/thành hoặc phường/xã không hợp lệ hoặc không khớp nhau.",
                ErrorType.Validation,
                new Dictionary<string, string[]>(StringComparer.Ordinal) { ["shipping.wardCode"] = ["invalid_address_location"] }));
        }

        var resolvedLocations = await adminRef.ResolveLocationsAsync([(provinceCode, wardCode)], ct);
        if (!resolvedLocations.TryGetValue((provinceCode, wardCode), out var location)
            || string.IsNullOrWhiteSpace(location.ProvinceName)
            || string.IsNullOrWhiteSpace(location.WardName))
        {
            return Result.Failure<StoreOrderCreatedView>(new Error(
                "invalid_address_location",
                "Không thể xác định tên tỉnh/thành và phường/xã.",
                ErrorType.Validation,
                new Dictionary<string, string[]>(StringComparer.Ordinal) { ["shipping.wardCode"] = ["invalid_address_location"] }));
        }

        var paymentSettings = await paymentSettingsRead.GetPaymentSettingsAsync(ct);
        if (!paymentSettings.MethodsEnabled.Contains(command.PaymentMethod))
        {
            return Result.Failure<StoreOrderCreatedView>(Error.BusinessRule(
                "payment_method_unavailable",
                "Phương thức thanh toán hiện không được hỗ trợ."));
        }

        var now = clock.UtcNow;

        // 3. Lock cart (global lock order: Idempotency -> Cart -> Phone -> CRM customer -> L2..L4 -> L5).
        var lockedCart = await cartPort.LockCartForCheckoutAsync(command.Actor, now, ct);
        if (lockedCart is null || lockedCart.Lines.Count == 0)
        {
            return Result.Failure<StoreOrderCreatedView>(new Error(
                "validation_failed",
                "Giỏ hàng đang trống, không thể đặt đơn.",
                ErrorType.Validation,
                new Dictionary<string, string[]>(StringComparer.Ordinal) { ["cart"] = ["cart_empty"] }));
        }

        // 4. Acquire per-phone advisory lock (BR-CRT-09) BEFORE checking counts or resolving customer.
        await antiAbuse.AcquirePhoneLockAsync(contactPhoneE164, ct);

        // 5. Lock existing CRM customer row BEFORE L2..L5 to preserve global acyclic lock order.
        var needsCustomerMutation = RequiresCustomerMutationLock(
            command.MarketingConsent,
            command.Actor.CustomerAccountId,
            command.SaveAddress,
            normalizedEmail,
            discountCheck.NormalizedReferralCode);

        ResolvedOrderCustomer? existingCustomer;
        if (command.Actor.CustomerAccountId is { } accountId)
        {
            var resolvedAccount = await customerPort.LockAccountCustomerForCheckoutAsync(accountId, needsCustomerMutation, ct);
            if (!resolvedAccount.IsSuccess)
            {
                return Result.Failure<StoreOrderCreatedView>(resolvedAccount.Error);
            }

            existingCustomer = resolvedAccount.Value;
        }
        else
        {
            existingCustomer = await customerPort.FindAndLockExistingByPhoneForCheckoutAsync(contactPhoneE164, needsCustomerMutation, ct);
        }

        // 6. Lock catalog.products -> catalog.variants -> inventory.stock_levels (L2 -> L3 -> L4).
        var variantIds = lockedCart.Lines.Select(x => x.VariantId).Distinct().ToArray();
        var lockedVariants = await reservations.LockVariantsForOrderAsync(variantIds, now, ct);

        var calcLines = new List<CheckoutLineInput>(lockedCart.Lines.Count);
        foreach (var cartLine in lockedCart.Lines)
        {
            if (!lockedVariants.TryGetValue(cartLine.VariantId, out var locked))
            {
                return Result.Failure<StoreOrderCreatedView>(new Error(
                    "cart_has_unavailable_items",
                    "Giỏ hàng có sản phẩm không còn tồn tại hoặc không còn mở bán.",
                    ErrorType.Conflict));
            }

            calcLines.Add(new CheckoutLineInput(
                locked.VariantId,
                locked.ProductId,
                locked.Sku,
                locked.ProductName,
                locked.VariantName,
                locked.ProductActive,
                locked.VariantActive,
                locked.PriceVnd,
                locked.Promotions,
                locked.IsUniquePiece,
                locked.Available,
                cartLine.RequestedQuantity));
        }

        // 7. Lock pricing.vouchers (L5) and evaluate voucher or referral against resolved customer (BR-PRC-04, BR-MKT-05, GAP-P5-09).
        var settings = await pricingRead.GetOrderSettingsAsync(ct);
        VoucherDiscountInput? voucherInput = null;
        if (discountCheck.NormalizedDiscountCode is { } voucherCode)
        {
            var snapshot = await vouchers.LockByCodeAsync(voucherCode, ct);
            var appliedByCustomer = snapshot is not null && existingCustomer is not null
                ? await vouchers.CountAppliedByCustomerAsync(snapshot.Id, existingCustomer.CustomerId, excludeOrderId: null, ct)
                : 0;
            voucherInput = new VoucherDiscountInput(voucherCode, snapshot, existingCustomer?.CustomerId, appliedByCustomer);
        }

        ReferralDiscountInput? referralInput = null;
        ResolvedReferralCode? referralLookup = null;
        if (discountCheck.NormalizedReferralCode is { } referralCode)
        {
            var referralSettings = await referralCheckout.GetReferralSettingsAsync(ct);
            referralLookup = ReferralRules.IsValidCodeFormat(referralCode)
                ? await referralCheckout.LookupReferralCodeAsync(referralCode, ct)
                : null;

            var codeExists = referralLookup is not null;
            var codeIsActive = referralLookup is not null && referralLookup.IsActive && !referralLookup.ReferrerUnavailable;
            var isSelfReferral = referralLookup is not null && ReferralRules.IsSelfReferral(
                referralLookup.ReferrerCustomerId,
                referralLookup.ReferrerPhoneE164,
                existingCustomer?.CustomerId,
                existingCustomer?.PhoneE164,
                contactPhoneE164,
                receiverPhoneE164);

            bool isEligible;
            if (existingCustomer is not null)
            {
                var hasPriorReferral = await referralCheckout.HasExistingReferralForRefereeAsync(existingCustomer.CustomerId, ct);
                isEligible = ReferralRules.IsEligibleReferee(
                    existingCustomer.Origin,
                    existingCustomer.HadLegacyPurchase,
                    existingCustomer.DeliveredOrdersCount,
                    hasPriorReferral);

                if (isEligible
                    && command.Actor.CustomerAccountId is not null
                    && !string.Equals(existingCustomer.PhoneE164, contactPhoneE164, StringComparison.Ordinal)
                    && await customerPort.HasIneligibleCustomerByPhoneAsync(contactPhoneE164, ct))
                {
                    isEligible = false;
                }
            }
            else
            {
                isEligible = true;
            }

            referralInput = new ReferralDiscountInput(
                referralCode,
                codeExists,
                codeIsActive,
                isSelfReferral,
                isEligible,
                referralSettings.WelcomeDiscountVnd,
                referralSettings.WelcomeMinOrderVnd);
        }

        var calc = CheckoutCalculator.Calculate(new CheckoutCalculationInput(
            CheckoutMode.WebPlaceOrder,
            now,
            calcLines,
            new CheckoutDiscountInput(voucherInput, Referral: referralInput),
            new ShippingRuleInput(settings.ShippingFlatFeeVnd, settings.ShippingFreeThresholdVnd),
            new CheckoutLimits(settings.MaxQuantityPerLineWeb, settings.MaxStaffDiscountPercent)));

        if (!calc.IsSuccess)
        {
            if (string.Equals(calc.ErrorCode, "out_of_stock", StringComparison.Ordinal))
            {
                return Result.Failure<StoreOrderCreatedView>(BuildCappedStoreOutOfStockError(
                    calc.ErrorMessage ?? "Một số sản phẩm không đủ tồn kho.",
                    calc.OutOfStockItems,
                    lockedVariants,
                    settings.MaxQuantityPerLineWeb));
            }

            return Result.Failure<StoreOrderCreatedView>(StoreCheckoutValidation.MapCalculationError(calc));
        }

        // 8. AC-P3-01: expectedTotalVnd mismatch -> 409 price_changed with fresh quote in ProblemDetails.data (zero PII).
        if (command.ExpectedTotalVnd != calc.TotalVnd)
        {
            var images = await cartPort.LoadVariantImagesAsync(variantIds, ct);
            var quoteLines = calc.PricedLines.Select(line =>
            {
                var locked = lockedVariants[line.VariantId];
                images.TryGetValue(line.VariantId, out var image);
                return new StoreCheckoutQuoteLineView(
                    line.VariantId,
                    locked.ProductSlug,
                    line.ProductName,
                    line.Sku,
                    line.VariantName,
                    image,
                    locked.IsUniquePiece,
                    line.Quantity,
                    line.ListPriceVnd,
                    line.UnitPriceVnd,
                    line.PriceSource,
                    line.LineTotalVnd,
                    line.IsAvailable,
                    line.UnavailableReason);
            }).ToArray();

            var freshQuote = new StoreCheckoutQuoteView(
                quoteLines,
                calc.SubtotalVnd,
                calc.DiscountVnd,
                calc.DiscountLabel,
                calc.ShippingFeeVnd,
                calc.TotalVnd,
                HasUnavailableItems: false,
                calc.Warnings.Select(w => new StoreCheckoutWarningView(w.Code, w.VariantId, w.Message)).ToArray());

            return Result.Failure<StoreOrderCreatedView>(new Error(
                "price_changed",
                "Giá sản phẩm hoặc phí vận chuyển đã thay đổi. Vui lòng kiểm tra báo giá mới.",
                ErrorType.Conflict,
                Data: new Dictionary<string, object?>(StringComparer.Ordinal)
                {
                    ["expectedTotalVnd"] = command.ExpectedTotalVnd,
                    ["quote"] = freshQuote
                }));
        }

        // 9. GAP-P302-01: bank_transfer with remaining > 0 requires valid payment.bank (account_number <= 19 chars).
        if (command.PaymentMethod == OrderPaymentMethod.BankTransfer
            && calc.TotalVnd > 0
            && (paymentSettings.BankConfig is null || !paymentSettings.BankConfig.IsValid()))
        {
            return Result.Failure<StoreOrderCreatedView>(Error.BusinessRule(
                "payment_method_unavailable",
                "Thanh toán chuyển khoản hiện chưa sẵn sàng. Vui lòng chọn phương thức khác."));
        }

        // 10. BR-CRT-09 anti-abuse limits under phone advisory lock.
        var vietnamDate = BusinessCalendar.ToVietnamDate(now);
        var (dayStartUtc, dayEndUtc) = BusinessCalendar.ReportRange(vietnamDate, vietnamDate.AddDays(1));
        var phoneUsage = await antiAbuse.GetPhoneUsageAsync(contactPhoneE164, dayStartUtc, dayEndUtc, ct);

        if (phoneUsage.TodayWebOrderCount >= MaxWebOrdersPerPhonePerDay
            || (command.PaymentMethod == OrderPaymentMethod.BankTransfer
                && calc.TotalVnd > 0
                && phoneUsage.PendingUnpaidBankTransferCount >= MaxPendingUnpaidBankTransferOrdersPerPhone))
        {
            return Result.Failure<StoreOrderCreatedView>(Error.BusinessRule(
                "too_many_pending_orders",
                "Số điện thoại này đã đạt giới hạn đặt đơn trực tuyến tạm thời. Vui lòng hoàn tất đơn hiện có hoặc liên hệ cửa hàng."));
        }

        // 11. BR-MKT-09 / GAP-P5-03 / GAP-P5-04 Attribution (tp_attr + tp_utm + cookie consent gate) & BR-CRT-07 customer resolution/creation.
        var requiresCookieConsent = await marketingAttribution.IsAttributionCookieConsentRequiredAsync(ct);
        var attributionAllowed = !requiresCookieConsent || AttributionCookieData.IsCookieConsentGranted(command.RawConsentCookie);

        var utmData = attributionAllowed ? CheckoutUtmData.ParseCookie(command.RawUtmCookie) : CheckoutUtmData.Empty;
        ResolvedTrackingLinkAttribution? resolvedLink = null;
        if (attributionAllowed && AttributionCookieData.ParseAttrCookie(command.RawAttrCookie, now) is { } attrData)
        {
            resolvedLink = await marketingAttribution.ResolveTrackingLinkAsync(attrData.LinkCode, ct);
        }

        var acquisitionSource = utmData.ResolveAcquisitionSource(
            referralCode: calc.AppliedReferralCode,
            trackingLinkChannel: resolvedLink?.Channel);

        var referredByCustomerId = calc.AppliedReferralCode is not null ? referralLookup?.ReferrerCustomerId : null;
        var ensuredCustomer = await customerPort.EnsureCustomerForWebCheckoutAsync(
            command.Actor.CustomerAccountId,
            contactName!,
            contactPhoneE164,
            normalizedEmail,
            acquisitionSource,
            ct,
            referredByCustomerId);
        if (!ensuredCustomer.IsSuccess)
        {
            return Result.Failure<StoreOrderCreatedView>(ensuredCustomer.Error);
        }

        var customer = ensuredCustomer.Value;
        var isFirstPurchase = customer.DeliveredOrdersCount == 0 && !customer.HadLegacyPurchase;

        // 12. Create Order aggregate (Order.PlaceWeb) & persist unique TP code.
        var orderId = Guid.CreateVersion7();
        var placeholderCode = OrderCode.Format(vietnamDate, "2222");
        DateTimeOffset? paymentDueAt = command.PaymentMethod == OrderPaymentMethod.BankTransfer
            ? now.AddHours(settings.BankTransferHoldHours)
            : null;

        var contactSnapshot = new OrderContactSnapshot(
            contactName!,
            contactPhoneE164,
            normalizedEmail,
            receiverName!,
            receiverPhoneE164,
            provinceCode,
            location.ProvinceName,
            wardCode,
            location.WardName,
            addressLine!);

        // 03-database.md: the order copies the customer's own source; only the link, campaign and UTM come from this visit.
        var attributionSnapshot = new OrderAttributionSnapshot(
            OrderAcquisitionSource.IsValid(customer.AcquisitionSource)
                ? customer.AcquisitionSource
                : OrderAcquisitionSource.Unknown,
            isFirstPurchase,
            TrackingLinkId: resolvedLink?.TrackingLinkId,
            CampaignId: resolvedLink?.CampaignId,
            Utm: utmData.ToCanonicalJson());

        var orderLines = calc.PricedLines.Select(priced => OrderLineItem.Create(
            Guid.CreateVersion7(),
            priced.VariantId,
            priced.ProductId,
            priced.Sku,
            priced.ProductName,
            priced.VariantName,
            priced.Quantity,
            priced.ListPriceVnd,
            priced.UnitPriceVnd,
            priced.PriceSource,
            priced.PriceOverrideReason)).ToArray();

        var order = Order.PlaceWeb(
            orderId,
            placeholderCode,
            customer.CustomerId,
            command.Actor.CustomerAccountId,
            command.PaymentMethod,
            paymentDueAt,
            contactSnapshot,
            orderLines,
            calc.SubtotalVnd,
            calc.DiscountVnd,
            calc.ShippingFeeVnd,
            calc.TotalVnd,
            calc.AppliedVoucherId,
            discountNote: null,
            attributionSnapshot,
            customerNote,
            now,
            referralCode: calc.AppliedReferralCode);

        var assignedCode = await orders.InsertAsync(order, vietnamDate, ct);
        if (assignedCode is null)
        {
            return Result.Failure<StoreOrderCreatedView>(new Error(
                "order_code_exhausted",
                "Không thể cấp mã đơn hàng duy nhất.",
                ErrorType.Conflict));
        }

        // 13. Reserve stock atomically (BR-INV-03).
        var reservationLines = order.Lines
            .Select(l => new OrderReservationLine(l.Id, l.VariantId, l.ProductId, l.Sku, l.Quantity))
            .ToArray();
        var reserveResult = await reservations.ReserveForOrderAsync(reservationLines, ct);
        if (!reserveResult.IsSuccess)
        {
            if (string.Equals(reserveResult.ErrorCode, "out_of_stock", StringComparison.Ordinal))
            {
                return Result.Failure<StoreOrderCreatedView>(BuildCappedStoreOutOfStockError(
                    reserveResult.ErrorMessage ?? "Sản phẩm không đủ tồn kho khả dụng.",
                    reserveResult.OutOfStockItems,
                    lockedVariants,
                    settings.MaxQuantityPerLineWeb));
            }

            return Result.Failure<StoreOrderCreatedView>(StoreCheckoutValidation.MapReservationError(reserveResult));
        }

        // 14. Apply voucher redemption (BR-PRC-05) or record pending referral (BR-MKT-05).
        if (calc.AppliedVoucherId is { } voucherId)
        {
            var applied = await vouchers.UpsertApplyAsync(voucherId, order.Id, order.CustomerId, calc.DiscountVnd, ct);
            if (!applied.IsSuccess)
            {
                return Result.Failure<StoreOrderCreatedView>(Error.BusinessRule(applied.ErrorCode!, applied.ErrorMessage!));
            }
        }
        else if (calc.AppliedReferralCode is not null && referralLookup is not null)
        {
            var recorded = await referralCheckout.RecordPendingReferralAsync(
                referralLookup.ReferrerCustomerId,
                customer.CustomerId,
                order.Id,
                calc.DiscountVnd,
                now,
                ct);
            if (!recorded.IsSuccess)
            {
                return Result.Failure<StoreOrderCreatedView>(recorded.Error);
            }
        }

        // 15. G06 Marketing consent (only when marketingConsent == true; false NEVER revokes existing consent).
        if (command.MarketingConsent)
        {
            await customerPort.GrantCheckoutMarketingConsentAsync(
                customer.CustomerId,
                assignedCode,
                command.Actor.CustomerAccountId,
                now,
                ct);
        }

        // 16. BR-CRT-07 Save shipping address when authenticated customer opted in.
        if (command.Actor.CustomerAccountId is not null && command.SaveAddress)
        {
            await customerPort.SaveCheckoutAddressAsync(
                customer.CustomerId,
                receiverName!,
                receiverPhoneE164,
                provinceCode,
                wardCode,
                addressLine!,
                now,
                ct);
        }

        // 17. Enqueue OrderPlaced outbox event (triggers P3-06 customer email & P2-13 shop Telegram/email).
        foreach (var evt in order.DrainEvents())
        {
            var payload = new OrderOutboxPayload(evt.OrderId, evt.OrderCode, evt.Status, evt.OccurredAt, evt.ReasonCode);
            outbox.Enqueue(evt.EventType, OrderOutboxMessage.Serialize(payload));
        }

        // 18. Delete DB cart inside the same transaction (HTTP endpoint preserves tp_cart cookie for idempotent replay).
        await cartPort.DeleteLockedCartAsync(lockedCart.CartId, ct);

        // 19. Build payment instructions via IPaymentProvider (null for COD or 0-VND orders).
        var paymentCalc = OrderPaymentStatusCalculator.Calculate(
            confirmedPaidVnd: 0L,
            refundedVnd: 0L,
            overpaymentRefundedVnd: 0L,
            totalVnd: order.TotalVnd,
            orderStatus: order.Status,
            isBackfilled: false);

        var provider = paymentProviders.ResolveForOrderPaymentMethod(order.PaymentMethod);
        var instructions = provider.BuildInstructions(new OrderPaymentContext(
            order.Code,
            paymentCalc.RemainingToPayVnd,
            order.PaymentDueAt,
            paymentSettings.BankConfig));

        var instructionsView = instructions is null
            ? null
            : new StorePaymentInstructionsView(
                instructions.BankName,
                instructions.AccountNumber,
                instructions.AccountName,
                instructions.AmountVnd,
                instructions.TransferContent,
                instructions.VietQrPayload,
                instructions.DueAt);

        return Result.Success(new StoreOrderCreatedView(
            order.Code,
            order.Status,
            order.TotalVnd,
            order.PaymentMethod,
            instructionsView));
    }

    private static Error BuildCappedStoreOutOfStockError(
        string message,
        IReadOnlyList<OutOfStockDetail> rawItems,
        IReadOnlyDictionary<Guid, LockedOrderVariant> lockedVariants,
        int maxQuantityPerLineWeb)
    {
        var capped = rawItems
            .OrderBy(x => x.VariantId)
            .Select(item =>
            {
                var isUnique = lockedVariants.TryGetValue(item.VariantId, out var variant) && variant.IsUniquePiece;
                var cappedAvailable = Math.Max(0, CartLineLimits.ComputeMaxAllowed(isUnique, item.Available, maxQuantityPerLineWeb));
                return new OutOfStockDetail(item.VariantId, item.Sku, cappedAvailable);
            })
            .ToArray();

        if (capped.Length == 0)
        {
            return new Error("out_of_stock", message, ErrorType.Conflict);
        }

        var first = capped[0];
        var data = new Dictionary<string, object?>(StringComparer.Ordinal)
        {
            ["variantId"] = first.VariantId,
            ["sku"] = first.Sku,
            ["available"] = first.Available,
            ["items"] = capped.Select(x => new
            {
                variantId = x.VariantId,
                sku = x.Sku,
                available = x.Available
            }).ToArray()
        };

        return new Error("out_of_stock", message, ErrorType.Conflict, Data: data);
    }

    private static string? NormalizeTrimmed(string? value)
        => string.IsNullOrWhiteSpace(value) ? null : value.Trim();
}

internal static class StoreCheckoutValidation
{
    public static (string? NormalizedDiscountCode, string? NormalizedReferralCode, Error? Error) ValidateDiscountAndReferral(
        string? rawDiscountCode,
        string? rawReferralCode)
    {
        if ((rawDiscountCode is not null && !CatalogInput.WithoutNul(rawDiscountCode))
            || (rawReferralCode is not null && !CatalogInput.WithoutNul(rawReferralCode)))
        {
            return (null, null, new Error("validation_failed", "Mã ưu đãi chứa ký tự không hợp lệ.", ErrorType.Validation));
        }

        var discountCode = string.IsNullOrWhiteSpace(rawDiscountCode) ? null : rawDiscountCode.Trim();
        var referralCode = string.IsNullOrWhiteSpace(rawReferralCode) ? null : rawReferralCode.Trim();

        if (discountCode is not null && discountCode.Length > 40)
        {
            return (null, null, new Error(
                "validation_failed",
                "Mã giảm giá không hợp lệ.",
                ErrorType.Validation,
                new Dictionary<string, string[]>(StringComparer.Ordinal) { ["discountCode"] = ["invalid_discount_code"] }));
        }

        if (referralCode is not null && referralCode.Length > 40)
        {
            return (null, null, new Error(
                "validation_failed",
                "Mã giới thiệu không hợp lệ.",
                ErrorType.Validation,
                new Dictionary<string, string[]>(StringComparer.Ordinal) { ["referralCode"] = ["invalid_referral_code"] }));
        }

        // G10 / BR-PRC-04: sending both discountCode and referralCode simultaneously -> 400 validation_failed.
        if (discountCode is not null && referralCode is not null)
        {
            return (null, null, new Error(
                "validation_failed",
                "Không thể áp dụng đồng thời mã giảm giá và mã giới thiệu.",
                ErrorType.Validation,
                new Dictionary<string, string[]>(StringComparer.Ordinal)
                {
                    ["discountCode"] = ["mutually_exclusive_with_referral_code"],
                    ["referralCode"] = ["mutually_exclusive_with_discount_code"]
                }));
        }

        return (discountCode?.ToUpperInvariant(), referralCode?.ToUpperInvariant(), null);
    }

    public static Error MapCalculationError(CheckoutCalculationResult calc)
    {
        var code = calc.ErrorCode ?? "validation_failed";
        var message = calc.ErrorMessage ?? "Không thể tính báo giá đơn hàng.";
        var type = code switch
        {
            "validation_failed" => ErrorType.Validation,
            "cart_has_unavailable_items" or "unique_piece_violation" or "out_of_stock" => ErrorType.Conflict,
            _ => ErrorType.BusinessRule
        };
        return new Error(code, message, type);
    }

    public static Error MapReservationError(ReservationResult result)
    {
        var code = result.ErrorCode ?? "out_of_stock";
        var message = result.ErrorMessage ?? "Không thể giữ tồn kho cho đơn hàng.";
        var type = code switch
        {
            "validation_failed" => ErrorType.Validation,
            "out_of_stock" or "unique_piece_violation" => ErrorType.Conflict,
            _ => ErrorType.BusinessRule
        };
        return new Error(code, message, type);
    }
}
