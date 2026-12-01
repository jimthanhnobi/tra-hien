using TeaPremium.Application.Catalog;
using TeaPremium.Application.Crm;
using TeaPremium.Application.Orders.Contracts;
using TeaPremium.Application.Results;
using TeaPremium.Application.Time;
using TeaPremium.Domain;
using TeaPremium.Domain.Crm;
using TeaPremium.Domain.Orders;

namespace TeaPremium.UnitTests;

public sealed class CustomerInterestsAndStatsTests
{
    private static readonly DateTime FixedNowUtc = new(2026, 11, 27, 8, 30, 0, DateTimeKind.Utc);
    private static readonly string ValidRowVersion = CatalogVersions.Encode(42u);

    // ---- BR-CRM-08: Price Band exact boundaries (04-business-rules.md:252) ----

    [Theory]
    [InlineData(0L, CustomerRules.PriceBandUnder1m)]
    [InlineData(500_000L, CustomerRules.PriceBandUnder1m)]
    [InlineData(999_999L, CustomerRules.PriceBandUnder1m)]
    [InlineData(1_000_000L, CustomerRules.PriceBand1m3m)]
    [InlineData(2_999_999L, CustomerRules.PriceBand1m3m)]
    [InlineData(3_000_000L, CustomerRules.PriceBand3m10m)]
    [InlineData(9_999_999L, CustomerRules.PriceBand3m10m)]
    [InlineData(10_000_000L, CustomerRules.PriceBandOver10m)]
    [InlineData(25_000_000L, CustomerRules.PriceBandOver10m)]
    public void BrCrm08ResolvePriceBandEnforcesExactSpecBoundaries(long unitPriceVnd, string expectedBand)
    {
        Assert.Equal(expectedBand, CustomerInterestScoreCalculator.ResolvePriceBand(unitPriceVnd));
    }

    [Fact]
    public void BrCrm08ResolvePriceBandRejectsNegativeUnitPrice()
    {
        var ex = Assert.Throws<DomainException>(() => CustomerInterestScoreCalculator.ResolvePriceBand(-1L));
        Assert.Equal("validation_failed", ex.Code);
    }

    // ---- BR-CRM-08: Per-line +1 scoring (NOT * quantity) & nullable catalog attributes ----

    [Fact]
    public void BrCrm08PerLineScoringAddsPlusOnePerOrderLineRegardlessOfQuantityAndSkipsNullAttributes()
    {
        var orderId = Guid.CreateVersion7();
        var typeTeapot = Guid.CreateVersion7();
        var typeCup = Guid.CreateVersion7();
        var materialZhuni = Guid.CreateVersion7();
        var artisanChuBan = Guid.CreateVersion7();
        var categoryPrimary = Guid.CreateVersion7();

        // Line 1: full attributes, unit_price = 1_500_000 (1m_3m) — represents e.g. quantity=5 on order_line.
        // Line 2: same type & material, NULL artisan & NULL primary category, unit_price = 2_999_999 (1m_3m) — e.g. quantity=10.
        // Line 3: distinct type, NULL material/artisan/category, unit_price = 10_000_000 (over_10m).
        var lines = new CustomerInterestOrderLineInput[]
        {
            new(orderId, typeTeapot, materialZhuni, artisanChuBan, categoryPrimary, 1_500_000L),
            new(orderId, typeTeapot, materialZhuni, null, null, 2_999_999L),
            new(orderId, typeCup, null, null, null, 10_000_000L)
        };

        var scores = CustomerInterestScoreCalculator.Compute(lines);

        var byKey = scores.ToDictionary(x => x.Key, x => x.Score);
        Assert.Equal(7, byKey.Count);
        Assert.Equal(2, byKey[new(CustomerRules.InterestTypeProductType, typeTeapot, null)]);
        Assert.Equal(1, byKey[new(CustomerRules.InterestTypeProductType, typeCup, null)]);
        Assert.Equal(2, byKey[new(CustomerRules.InterestTypeMaterial, materialZhuni, null)]);
        Assert.Equal(1, byKey[new(CustomerRules.InterestTypeArtisan, artisanChuBan, null)]);
        Assert.Equal(1, byKey[new(CustomerRules.InterestTypeCategory, categoryPrimary, null)]);
        Assert.Equal(2, byKey[new(CustomerRules.InterestTypePriceBand, null, CustomerRules.PriceBand1m3m)]);
        Assert.Equal(1, byKey[new(CustomerRules.InterestTypePriceBand, null, CustomerRules.PriceBandOver10m)]);

        // Every computed interest satisfies DB CHECK constraints (price_band iff ref_id is null, score > 0).
        Assert.All(scores, item =>
        {
            Assert.True(CustomerRules.IsValidInterestShape(item.InterestType, item.RefId, item.PriceBand));
            Assert.True(item.Score > 0);
        });
    }

    // ---- BR-RET-04 + BR-ORD-07.2 + BR-ORD-09 + BR-CRM-08 unified evaluation ----

    [Fact]
    public void BrRet04UnifiedStatsAndInterestEvaluationExcludesFullyRefundedOrdersAndIncludesBackfilledOverpaymentReplacementAndPartial()
    {
        var t1 = new DateTime(2026, 10, 1, 8, 0, 0, DateTimeKind.Utc);
        var t2 = new DateTime(2026, 10, 5, 8, 0, 0, DateTimeKind.Utc);
        var t3 = new DateTime(2026, 10, 10, 8, 0, 0, DateTimeKind.Utc);
        var t4 = new DateTime(2026, 10, 15, 8, 0, 0, DateTimeKind.Utc);
        var t5 = new DateTime(2026, 10, 20, 8, 0, 0, DateTimeKind.Utc);
        var t6 = new DateTime(2026, 10, 25, 8, 0, 0, DateTimeKind.Utc);

        var sharedMaterial = Guid.CreateVersion7();
        var excludedOnlyMaterial = Guid.CreateVersion7();
        var typeA = Guid.CreateVersion7();
        var typeExcluded = Guid.CreateVersion7();

        // O1: Delivered + overpayment refund -> INCLUDED in stats AND interests.
        var o1 = Guid.CreateVersion7();
        var o1Line = Guid.CreateVersion7();

        // O2: Delivered + partial adjustment -> INCLUDED in stats (LTV reduced) AND interests.
        var o2 = Guid.CreateVersion7();
        var o2Line = Guid.CreateVersion7();

        // O3: Delivered + 100% resolved refund return + full commercial goods refund -> EXCLUDED by BR-RET-04!
        var o3 = Guid.CreateVersion7();
        var o3Line = Guid.CreateVersion7();

        // O4: Delivered + 100% replacement return -> INCLUDED (replacement never triggers BR-RET-04).
        var o4 = Guid.CreateVersion7();
        var o4Line = Guid.CreateVersion7();

        // O5: Delivered + 100% resolved refund return BUT goods refund < net merchandise -> INCLUDED.
        var o5 = Guid.CreateVersion7();
        var o5Line = Guid.CreateVersion7();

        // O6: Backfilled delivered order (BR-ORD-09) -> INCLUDED in both stats AND interests.
        var o6 = Guid.CreateVersion7();
        var o6Line = Guid.CreateVersion7();

        var orders = new DeliveredOrderStatsOrderInput[]
        {
            new(o1, 900_000L, 0L, 900_000L, t1),
            new(o2, 2_000_000L, 0L, 2_030_000L, t2),
            new(o3, 5_000_000L, 500_000L, 4_530_000L, t3),
            new(o4, 1_500_000L, 0L, 1_500_000L, t4),
            new(o5, 800_000L, 0L, 800_000L, t5),
            new(o6, 12_000_000L, 0L, 12_000_000L, t6)
        };

        var statsLines = new DeliveredOrderStatsLineInput[]
        {
            new(o1Line, o1, 3),
            new(o2Line, o2, 2),
            new(o3Line, o3, 1),
            new(o4Line, o4, 1),
            new(o5Line, o5, 2),
            new(o6Line, o6, 1)
        };

        var refunds = new DeliveredOrderStatsRefundInput[]
        {
            new(o1, RefundKind.Overpayment, 200_000L, 0L),
            new(o2, RefundKind.Adjustment, 200_000L, 0L),
            new(o3, RefundKind.Return, 4_530_000L, 30_000L), // 4_500_000 goods == subtotal - discount
            new(o5, RefundKind.Return, 500_000L, 0L)         // < 800_000
        };

        var returnLines = new DeliveredOrderStatsReturnLineInput[]
        {
            new(o3, o3Line, 1, ReturnRequestStatus.Resolved, ReturnResolution.Refund),
            new(o4, o4Line, 1, ReturnRequestStatus.Resolved, ReturnResolution.Replacement),
            new(o5, o5Line, 2, ReturnRequestStatus.Resolved, ReturnResolution.Refund)
        };

        var interestLines = new CustomerInterestOrderLineInput[]
        {
            new(o1, typeA, sharedMaterial, null, null, 300_000L),           // under_1m
            new(o2, typeA, sharedMaterial, null, null, 1_000_000L),         // 1m_3m
            new(o3, typeExcluded, excludedOnlyMaterial, null, null, 5_000_000L), // 3m_10m -> EXCLUDED!
            new(o4, typeA, sharedMaterial, null, null, 1_500_000L),         // 1m_3m
            new(o5, typeA, null, null, null, 400_000L),                     // under_1m
            new(o6, typeA, sharedMaterial, null, null, 12_000_000L)         // over_10m (backfilled)
        };

        var evaluation = CustomerOrderStatsCalculator.Evaluate(orders, statsLines, refunds, returnLines);
        Assert.Equal([o3], evaluation.ExcludedOrderIds.ToArray());
        Assert.Equal(5, evaluation.Stats.DeliveredOrdersCount);
        Assert.Equal(900_000L + 1_830_000L + 1_500_000L + 300_000L + 12_000_000L, evaluation.Stats.LifetimeValueVnd);
        Assert.Equal(t1, evaluation.Stats.FirstDeliveredAt);
        Assert.Equal(t6, evaluation.Stats.LastDeliveredAt);

        var interests = CustomerInterestScoreCalculator.ComputeForOrders(evaluation.IncludedOrderIds, interestLines);
        var byKey = interests.ToDictionary(x => x.Key, x => x.Score);

        // Excluded order O3 contributes 0 to material, product_type, and price_band (3m_10m absent!).
        Assert.False(byKey.ContainsKey(new(CustomerRules.InterestTypeMaterial, excludedOnlyMaterial, null)));
        Assert.False(byKey.ContainsKey(new(CustomerRules.InterestTypeProductType, typeExcluded, null)));
        Assert.False(byKey.ContainsKey(new(CustomerRules.InterestTypePriceBand, null, CustomerRules.PriceBand3m10m)));

        // Remaining 5 qualifying orders scored +1 per line (including backfilled O6).
        Assert.Equal(5, byKey[new(CustomerRules.InterestTypeProductType, typeA, null)]);
        Assert.Equal(4, byKey[new(CustomerRules.InterestTypeMaterial, sharedMaterial, null)]);
        Assert.Equal(2, byKey[new(CustomerRules.InterestTypePriceBand, null, CustomerRules.PriceBandUnder1m)]);
        Assert.Equal(2, byKey[new(CustomerRules.InterestTypePriceBand, null, CustomerRules.PriceBand1m3m)]);
        Assert.Equal(1, byKey[new(CustomerRules.InterestTypePriceBand, null, CustomerRules.PriceBandOver10m)]);
    }

    // ---- Manual interest validators (C3 / ASSUMPTION-P211-03 = A) ----

    [Fact]
    public void BrCrm08ManualInterestValidatorsRejectMalformedShapesAndAcceptValidRequests()
    {
        var createValidator = new CreateCustomerInterestValidator();
        var deleteValidator = new DeleteCustomerInterestValidator();
        var cid = Guid.CreateVersion7();
        var refId = Guid.CreateVersion7();

        // Valid shapes for all 5 interest types.
        foreach (var catalogType in new[]
        {
            CustomerRules.InterestTypeMaterial,
            CustomerRules.InterestTypeArtisan,
            CustomerRules.InterestTypeProductType,
            CustomerRules.InterestTypeCategory
        })
        {
            Assert.True(createValidator.Validate(new CreateCustomerInterest(cid, catalogType, refId, null, null)).IsValid);
            Assert.True(createValidator.Validate(new CreateCustomerInterest(cid, catalogType, refId, null, ValidRowVersion)).IsValid);
        }

        foreach (var band in CustomerRules.PriceBands)
        {
            Assert.True(createValidator.Validate(new CreateCustomerInterest(cid, CustomerRules.InterestTypePriceBand, null, band, null)).IsValid);
            Assert.True(createValidator.Validate(new CreateCustomerInterest(cid, CustomerRules.InterestTypePriceBand, null, band, ValidRowVersion)).IsValid);
        }

        // Invalid shapes violating DB CHECK constraints.
        Assert.False(createValidator.Validate(new CreateCustomerInterest(Guid.Empty, CustomerRules.InterestTypePriceBand, null, CustomerRules.PriceBandUnder1m, null)).IsValid);
        Assert.False(createValidator.Validate(new CreateCustomerInterest(cid, "unknown", refId, null, null)).IsValid);
        Assert.False(createValidator.Validate(new CreateCustomerInterest(cid, CustomerRules.InterestTypePriceBand, refId, CustomerRules.PriceBandUnder1m, null)).IsValid);
        Assert.False(createValidator.Validate(new CreateCustomerInterest(cid, CustomerRules.InterestTypePriceBand, null, null, null)).IsValid);
        Assert.False(createValidator.Validate(new CreateCustomerInterest(cid, CustomerRules.InterestTypePriceBand, null, "invalid_band", null)).IsValid);
        Assert.False(createValidator.Validate(new CreateCustomerInterest(cid, CustomerRules.InterestTypeMaterial, null, null, null)).IsValid);
        Assert.False(createValidator.Validate(new CreateCustomerInterest(cid, CustomerRules.InterestTypeMaterial, Guid.Empty, null, null)).IsValid);
        Assert.False(createValidator.Validate(new CreateCustomerInterest(cid, CustomerRules.InterestTypeMaterial, refId, CustomerRules.PriceBand1m3m, null)).IsValid);
        Assert.False(createValidator.Validate(new CreateCustomerInterest(cid, CustomerRules.InterestTypeMaterial, refId, null, "bad-rv")).IsValid);

        // Delete validator.
        Assert.True(deleteValidator.Validate(new DeleteCustomerInterest(cid, Guid.CreateVersion7(), null)).IsValid);
        Assert.True(deleteValidator.Validate(new DeleteCustomerInterest(cid, Guid.CreateVersion7(), ValidRowVersion)).IsValid);
        Assert.False(deleteValidator.Validate(new DeleteCustomerInterest(Guid.Empty, Guid.CreateVersion7(), null)).IsValid);
        Assert.False(deleteValidator.Validate(new DeleteCustomerInterest(cid, Guid.Empty, null)).IsValid);
        Assert.False(deleteValidator.Validate(new DeleteCustomerInterest(cid, Guid.CreateVersion7(), "bad-rv")).IsValid);
    }

    [Theory]
    [InlineData("not_found", "not_found")]
    [InlineData("erased", "customer_erased")]
    [InlineData("merged", "customer_merged")]
    [InlineData("stale_version", "concurrency_conflict")]
    [InlineData("missing_catalog_ref", "validation_failed")]
    public async Task BrCrm08CreateCustomerInterestHandlerRejectsInvalidStateAndMissingCatalogRefWithoutMutating(
        string scenario,
        string expectedErrorCode)
    {
        var customerId = Guid.CreateVersion7();
        var mergedTargetId = Guid.CreateVersion7();
        var materialId = Guid.CreateVersion7();

        CustomerRecord? customer = new()
        {
            Id = customerId,
            Code = "KH001000",
            FullName = "Khách Test",
            ContactStatus = "active",
            Version = 10u
        };
        string? rowVersion = null;
        var refExists = true;

        switch (scenario)
        {
            case "not_found": customer = null; break;
            case "erased": customer.ContactStatus = "erased"; break;
            case "merged": customer.MergedIntoCustomerId = mergedTargetId; break;
            case "stale_version": rowVersion = CatalogVersions.Encode(999u); break;
            case "missing_catalog_ref": refExists = false; break;
        }

        var store = new FakeInterestStore { LockedCustomer = customer };
        var catalogRef = new FakeCatalogInterestRefRead { Exists = refExists };
        var handler = new CreateCustomerInterestHandler(store, catalogRef, new FixedClock(FixedNowUtc));

        var result = await handler.Handle(
            new CreateCustomerInterest(customerId, CustomerRules.InterestTypeMaterial, materialId, null, rowVersion),
            CancellationToken.None);

        Assert.False(result.IsSuccess);
        Assert.Equal(expectedErrorCode, result.Error.Code);
        Assert.Equal(0, store.CreateCalls);

        if (scenario == "merged")
        {
            Assert.NotNull(result.Error.Data);
            Assert.Equal(mergedTargetId, result.Error.Data!["mergedIntoCustomerId"]);
        }
        else if (scenario == "missing_catalog_ref")
        {
            Assert.Equal(1, catalogRef.Calls);
            Assert.NotNull(result.Error.ValidationErrors);
            Assert.Contains("interest_reference_not_found", result.Error.ValidationErrors!["refId"]);
        }
        else
        {
            Assert.Equal(0, catalogRef.Calls);
        }
    }

    [Fact]
    public async Task BrCrm08CreateCustomerInterestHandlerSkipsCatalogLookupForPriceBandAndTruncatesTimestamp()
    {
        var customerId = Guid.CreateVersion7();
        var store = new FakeInterestStore
        {
            LockedCustomer = new CustomerRecord { Id = customerId, Code = "KH001000", FullName = "Khách", ContactStatus = "active", Version = 7u }
        };
        var catalogRef = new FakeCatalogInterestRefRead { Exists = false };
        var subMicroUtc = FixedNowUtc.AddTicks(123_456_7);
        var handler = new CreateCustomerInterestHandler(store, catalogRef, new FixedClock(subMicroUtc));

        var result = await handler.Handle(
            new CreateCustomerInterest(customerId, CustomerRules.InterestTypePriceBand, null, CustomerRules.PriceBand3m10m, CatalogVersions.Encode(7u)),
            CancellationToken.None);

        Assert.True(result.IsSuccess);
        Assert.Equal(0, catalogRef.Calls);
        Assert.Equal(1, store.CreateCalls);
        Assert.Equal(0, store.LastNowUtc!.Value.Ticks % TimeSpan.TicksPerMicrosecond);
    }

    [Theory]
    [InlineData("not_found", "not_found")]
    [InlineData("erased", "customer_erased")]
    [InlineData("merged", "customer_merged")]
    [InlineData("stale_version", "concurrency_conflict")]
    public async Task BrCrm08DeleteCustomerInterestHandlerChecksCustomerStateAndRowVersion(
        string scenario,
        string expectedErrorCode)
    {
        var customerId = Guid.CreateVersion7();
        var mergedTargetId = Guid.CreateVersion7();
        CustomerRecord? customer = new()
        {
            Id = customerId,
            Code = "KH001000",
            FullName = "Khách",
            ContactStatus = "active",
            Version = 10u
        };
        string? rowVersion = null;

        switch (scenario)
        {
            case "not_found": customer = null; break;
            case "erased": customer.ContactStatus = "erased"; break;
            case "merged": customer.MergedIntoCustomerId = mergedTargetId; break;
            case "stale_version": rowVersion = CatalogVersions.Encode(999u); break;
        }

        var store = new FakeInterestStore { LockedCustomer = customer };
        var handler = new DeleteCustomerInterestHandler(store, new FixedClock(FixedNowUtc));

        var result = await handler.Handle(
            new DeleteCustomerInterest(customerId, Guid.CreateVersion7(), rowVersion),
            CancellationToken.None);

        Assert.False(result.IsSuccess);
        Assert.Equal(expectedErrorCode, result.Error.Code);
        Assert.Equal(0, store.DeleteCalls);
    }

    // ---- Outbox payload contract & IRefundRecordedHook (Lock DAG protection, NFR-04) ----

    [Fact]
    public void CustomerStatsRecomputeMessageSerializesAndValidatesStrictlyWithoutPii()
    {
        var orderId = Guid.CreateVersion7();
        var customerId = Guid.CreateVersion7();

        Assert.Equal("return_resolved", CustomerStatsRecomputeReasonCodes.ReturnResolved);
        Assert.Contains("return_resolved", CustomerStatsRecomputeReasonCodes.All);
        foreach (var reasonCode in CustomerStatsRecomputeReasonCodes.All)
        {
            var json = CustomerStatsRecomputeMessage.Serialize(new CustomerStatsRecomputePayload(orderId, customerId, reasonCode));
            Assert.True(CustomerStatsRecomputeMessage.TryParse(json, out var parsed));
            Assert.Equal(orderId, parsed.OrderId);
            Assert.Equal(customerId, parsed.CustomerId);
            Assert.Equal(reasonCode, parsed.ReasonCode);
        }

        // Strict rejections: unknown fields (PII), duplicate keys, empty Guids, invalid reasonCode, non-object.
        Assert.False(CustomerStatsRecomputeMessage.TryParse(
            $$"""{"orderId":"{{orderId}}","customerId":"{{customerId}}","reasonCode":"refund_return","phone":"+84901234567"}""", out _));
        Assert.False(CustomerStatsRecomputeMessage.TryParse(
            $$"""{"orderId":"{{orderId}}","orderId":"{{orderId}}","customerId":"{{customerId}}","reasonCode":"refund_return"}""", out _));
        Assert.False(CustomerStatsRecomputeMessage.TryParse(
            $$"""{"orderId":"{{Guid.Empty}}","customerId":"{{customerId}}","reasonCode":"refund_return"}""", out _));
        Assert.False(CustomerStatsRecomputeMessage.TryParse(
            $$"""{"orderId":"{{orderId}}","customerId":"{{customerId}}","reasonCode":"overpayment"}""", out _));
        Assert.False(CustomerStatsRecomputeMessage.TryParse("[]", out _));
        Assert.False(CustomerStatsRecomputeMessage.TryParse("", out _));
    }

    [Theory]
    [InlineData(OrderStatus.Delivered, RefundKind.Return, true, CustomerStatsRecomputeReasonCodes.RefundReturn)]
    [InlineData(OrderStatus.Delivered, RefundKind.Adjustment, true, CustomerStatsRecomputeReasonCodes.RefundAdjustment)]
    [InlineData(OrderStatus.Delivered, RefundKind.Overpayment, false, null)]
    [InlineData(OrderStatus.Cancelled, RefundKind.Cancellation, false, null)]
    [InlineData(OrderStatus.DeliveryFailed, RefundKind.Cancellation, false, null)]
    [InlineData(OrderStatus.Confirmed, RefundKind.Overpayment, false, null)]
    public async Task CustomerStatsRefundRecordedHookEnqueuesOutboxOnlyForCommercialRefundsOnDeliveredOrders(
        string orderStatus,
        string refundKind,
        bool expectEnqueued,
        string? expectedReasonCode)
    {
        var outbox = new FakeRecomputeOutbox();
        var hook = new CustomerStatsRefundRecordedHook(outbox);
        var order = BuildOrderWithStatus(orderStatus);
        var calc = OrderPaymentStatusCalculator.Calculate(1_000_000L, 100_000L, 0L, 1_000_000L, orderStatus, false);

        await hook.OnRefundRecordedAsync(
            order,
            Guid.CreateVersion7(),
            refundKind == RefundKind.Return ? Guid.CreateVersion7() : null,
            refundKind,
            100_000L,
            0L,
            calc,
            CancellationToken.None);

        if (expectEnqueued)
        {
            var enqueued = Assert.Single(outbox.Enqueued);
            Assert.Equal(order.Id, enqueued.OrderId);
            Assert.Equal(order.CustomerId, enqueued.CustomerId);
            Assert.Equal(expectedReasonCode, enqueued.ReasonCode);
        }
        else
        {
            Assert.Empty(outbox.Enqueued);
        }
    }

    // ---- RecomputeCustomerStats 02:00 Asia/Ho_Chi_Minh daily schedule guard ----

    [Fact]
    public void RecomputeCustomerStatsScheduleUses0200AndMidnightVietnamTime()
    {
        // 2026-11-26 18:59:59Z == 2026-11-27 01:59:59 Asia/Ho_Chi_Minh (before 02:00 VN) -> NOT due.
        var before0200 = new DateTimeOffset(2026, 11, 26, 18, 59, 59, TimeSpan.Zero);
        Assert.False(CustomerStatsSchedule.IsDueForVietnamDate(before0200, out var vnDate1));
        Assert.Equal(new DateOnly(2026, 11, 27), vnDate1);

        // 2026-11-26 19:00:00Z == 2026-11-27 02:00:00 Asia/Ho_Chi_Minh -> DUE!
        var exact0200 = new DateTimeOffset(2026, 11, 26, 19, 0, 0, TimeSpan.Zero);
        Assert.True(CustomerStatsSchedule.IsDueForVietnamDate(exact0200, out var vnDate2));
        Assert.Equal(new DateOnly(2026, 11, 27), vnDate2);

        // The eligibility window lasts through the end of the Vietnam date.
        var endOfSameVnDay = new DateTimeOffset(2026, 11, 27, 16, 59, 59, TimeSpan.Zero); // 23:59:59 VN
        Assert.True(CustomerStatsSchedule.IsDueForVietnamDate(endOfSameVnDay, out var vnDateSame));
        Assert.Equal(new DateOnly(2026, 11, 27), vnDateSame);

        // Next Vietnam date before 02:00 VN (01:59:59 VN) -> NOT due yet.
        var nextDayBefore0200 = new DateTimeOffset(2026, 11, 27, 18, 59, 59, TimeSpan.Zero);
        Assert.False(CustomerStatsSchedule.IsDueForVietnamDate(nextDayBefore0200, out var vnDateNext));
        Assert.Equal(new DateOnly(2026, 11, 28), vnDateNext);

        // Next Vietnam date at 02:00:00 VN -> DUE!
        var nextDayAt0200 = new DateTimeOffset(2026, 11, 27, 19, 0, 0, TimeSpan.Zero);
        Assert.True(CustomerStatsSchedule.IsDueForVietnamDate(nextDayAt0200, out var vnDateNextDue));
        Assert.Equal(new DateOnly(2026, 11, 28), vnDateNextDue);

        // Exact Vietnam midnight (2026-11-27 17:00:00Z == 2026-11-28 00:00:00 VN) -> NOT due before 02:00 VN.
        var vnMidnight = new DateTimeOffset(2026, 11, 27, 17, 0, 0, TimeSpan.Zero);
        Assert.False(CustomerStatsSchedule.IsDueForVietnamDate(vnMidnight, out var vnMidnightDate));
        Assert.Equal(new DateOnly(2026, 11, 28), vnMidnightDate);
    }

    [Fact]
    public void BrRet04ZeroVndOrderExcludedOnceFullyReturnedViaResolvedRefundReturnForP210Readiness()
    {
        var orderId = Guid.CreateVersion7();
        var lineId = Guid.CreateVersion7();
        var productTypeId = Guid.CreateVersion7();
        var materialId = Guid.CreateVersion7();
        var deliveredAt = new DateTime(2026, 11, 20, 8, 0, 0, DateTimeKind.Utc);

        var orders = new DeliveredOrderStatsOrderInput[] { new(orderId, 100_000L, 100_000L, 0L, deliveredAt) };
        var statsLines = new DeliveredOrderStatsLineInput[] { new(lineId, orderId, 2) };
        var interestLines = new CustomerInterestOrderLineInput[] { new(orderId, productTypeId, materialId, null, null, 0L) };

        // Before return resolution: 0-VND delivered order is INCLUDED in stats & interests (price_band = under_1m).
        var beforeReturn = CustomerOrderStatsCalculator.Evaluate(orders, statsLines, [], []);
        Assert.Equal(1, beforeReturn.Stats.DeliveredOrdersCount);
        Assert.Contains(orderId, beforeReturn.IncludedOrderIds);
        var beforeInterests = CustomerInterestScoreCalculator.ComputeForOrders(beforeReturn.IncludedOrderIds, interestLines);
        Assert.Equal(3, beforeInterests.Count);

        // Partial resolved refund return (qty 1 of 2): still INCLUDED.
        var partialReturn = CustomerOrderStatsCalculator.Evaluate(
            orders,
            statsLines,
            [],
            [new(orderId, lineId, 1, ReturnRequestStatus.Resolved, ReturnResolution.Refund)]);
        Assert.Equal(1, partialReturn.Stats.DeliveredOrdersCount);
        Assert.Contains(orderId, partialReturn.IncludedOrderIds);

        // 100% resolved refund return across 2 requests (1 + 1 == 2, goods 0 >= netMerch 0): EXCLUDED (BR-RET-04).
        var fullReturn = CustomerOrderStatsCalculator.Evaluate(
            orders,
            statsLines,
            [],
            [
                new(orderId, lineId, 1, ReturnRequestStatus.Resolved, ReturnResolution.Refund),
                new(orderId, lineId, 1, ReturnRequestStatus.Resolved, ReturnResolution.Refund)
            ]);
        Assert.Equal(0, fullReturn.Stats.DeliveredOrdersCount);
        Assert.Equal(0L, fullReturn.Stats.LifetimeValueVnd);
        Assert.Null(fullReturn.Stats.FirstDeliveredAt);
        Assert.Null(fullReturn.Stats.LastDeliveredAt);
        Assert.Contains(orderId, fullReturn.ExcludedOrderIds);
        Assert.Empty(CustomerInterestScoreCalculator.ComputeForOrders(fullReturn.IncludedOrderIds, interestLines));
    }

    [Fact]
    public void CustomerStatsRecomputeMessageSerializeRejectsEmptyIdsAndInvalidReasonCode()
    {
        var validId = Guid.CreateVersion7();
        Assert.Throws<ArgumentException>(() =>
            CustomerStatsRecomputeMessage.Serialize(new CustomerStatsRecomputePayload(Guid.Empty, validId, CustomerStatsRecomputeReasonCodes.RefundReturn)));
        Assert.Throws<ArgumentException>(() =>
            CustomerStatsRecomputeMessage.Serialize(new CustomerStatsRecomputePayload(validId, Guid.Empty, CustomerStatsRecomputeReasonCodes.RefundReturn)));
        Assert.Throws<ArgumentException>(() =>
            CustomerStatsRecomputeMessage.Serialize(new CustomerStatsRecomputePayload(validId, validId, "overpayment")));
    }

    private static Order BuildOrderWithStatus(string status)
    {
        var now = new DateTimeOffset(2026, 11, 20, 8, 0, 0, TimeSpan.Zero);
        var contact = new OrderContactSnapshot(
            "Khách Test", "+84900000001", null,
            "Người Nhận", "+84900000002", "79", "TP HCM", "79001", "Phường 1", "10 Đường Test");
        var line = OrderLineItem.Create(
            Guid.CreateVersion7(), Guid.CreateVersion7(), Guid.CreateVersion7(),
            "AM-TN-0001", "Ấm Tử Sa", null, 1, 1_000_000L, 1_000_000L, OrderPriceSource.List, null);
        var placed = Order.PlaceWeb(
            Guid.CreateVersion7(), "TP261120AB23", Guid.CreateVersion7(), null, OrderPaymentMethod.Cod, null,
            contact, [line], 1_000_000L, 0L, 0L, 1_000_000L, null, null,
            new OrderAttributionSnapshot(OrderAcquisitionSource.Direct, true), null, now);

        return Order.Rehydrate(
            placed.Id, placed.Code, placed.Origin, placed.SalesChannel, placed.CustomerId, placed.CustomerAccountId,
            status, placed.PaymentMethod, OrderPaymentStatus.Paid, placed.PaymentDueAt, placed.Contact,
            placed.SubtotalVnd, placed.DiscountVnd, placed.ShippingFeeVnd, placed.TotalVnd, placed.DiscountNote,
            placed.VoucherId, placed.ReferralCode, placed.Attribution, placed.CustomerNote, placed.InternalNote,
            placed.StatusReason, placed.PlacedAt, now, now,
            status == OrderStatus.Delivered ? now : null,
            status == OrderStatus.DeliveryFailed ? now : null,
            status == OrderStatus.Cancelled ? now : null,
            placed.InvoiceNumber, placed.InvoiceIssuedAt, false,
            placed.CreatedByStaffId, placed.CreatedAt, placed.UpdatedAt, placed.Version, placed.Lines);
    }

    private sealed class FixedClock(DateTime utc) : IClock
    {
        public DateTimeOffset UtcNow { get; } = new(DateTime.SpecifyKind(utc, DateTimeKind.Utc));
    }

    private sealed class FakeCatalogInterestRefRead : ICatalogInterestReferenceRead
    {
        public bool Exists { get; init; } = true;
        public int Calls { get; private set; }

        public Task<bool> ReferenceExistsAsync(string interestType, Guid refId, CancellationToken ct)
        {
            Calls++;
            return Task.FromResult(Exists);
        }
    }

    private sealed class FakeInterestStore : ICustomerInterestStore
    {
        public CustomerRecord? LockedCustomer { get; init; }
        public int CreateCalls { get; private set; }
        public int DeleteCalls { get; private set; }
        public DateTime? LastNowUtc { get; private set; }

        public Task<CustomerRecord?> LockCustomerAsync(Guid customerId, CancellationToken ct)
            => Task.FromResult(LockedCustomer);

        public Task<Result<CustomerInterestView>> CreateManualInterestAsync(
            Guid customerId, string interestType, Guid? refId, string? priceBand, uint? expectedVersion, DateTime nowUtc, CancellationToken ct)
        {
            CreateCalls++;
            LastNowUtc = nowUtc;
            return Task.FromResult(Result.Success(new CustomerInterestView(
                Guid.CreateVersion7(), interestType, refId, priceBand, CustomerRules.InterestSourceManual, 1, nowUtc)));
        }

        public Task<Result<bool>> DeleteManualInterestAsync(
            Guid customerId, Guid interestId, uint? expectedVersion, DateTime nowUtc, CancellationToken ct)
        {
            DeleteCalls++;
            LastNowUtc = nowUtc;
            return Task.FromResult(Result.Success(true));
        }
    }

    private sealed class FakeRecomputeOutbox : ICustomerStatsRecomputeOutbox
    {
        public List<(Guid OrderId, Guid CustomerId, string ReasonCode)> Enqueued { get; } = [];

        public void EnqueueForOrder(Guid orderId, Guid customerId, string reasonCode)
            => Enqueued.Add((orderId, customerId, reasonCode));
    }
}
