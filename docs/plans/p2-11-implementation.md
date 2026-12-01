# P2-11: Sở thích khách từ đơn (BR-CRM-08), chỉ số khách + job đối soát

- **Tier:** `A` — tính toán chỉ số tiền tệ khách hàng (`lifetime_value_vnd`, `delivered_orders_count`, `first_delivered_at`, `last_delivered_at` theo `O3b = Phương án 3` và `BR-RET-04`), đồng bộ sở thích từ đơn hàng và bảo vệ ranh giới quyền riêng tư `BR-CRM-11` (tuyệt đối không tái tạo `crm.customer_interests` cho khách đã `erased`), giữ bất biến thứ tự khóa PostgreSQL 17 (`Lock Hierarchy DAG`) tránh deadlock `40P01` với `CreateOrderRefund` / `Merge` / `Erase`, áp dụng phân quyền `customers.write` + `AdminSecurity.Ready` + CSRF + strict JSON + `Cache-Control: no-store` và kiểm toán `[Audited] CustomerInterest` không rò PII (`NFR-04`).
- **Approved BASE & Context:** `origin/main` SHA `4f6065f8576fc8f11f95d3b9fb400d456f6d1080` (hậu PR `#58` `P2-09`), nhánh `feature/p2-11-customer-interests-stats`, worktree `D:\tra-hien-p2-11`. Tích hợp ứng viên từ base `8e14cdfca25a73ec7c9d41ac1138e7ca534ce14f`. Xung đột số operation trong `OpenApiTests.cs` được giải bằng tổng 140 operation, gồm 138 operation của base mới và 2 operation của P2-11.
- **Scope / Out of scope:**
  - **Trong phạm vi (`P2-11`):**
    1. Máy tính miền dùng chung cho chỉ số đơn giao (`CustomerOrderStatsCalculator.Evaluate` trả đồng thời `Stats` + `IncludedOrderIds`/`ExcludedOrderIds` theo `BR-ORD-07.2`, `BR-ORD-09`, `BR-RET-04`) và chấm điểm sở thích `source = 'order'` (`CustomerInterestScoreCalculator` theo `BR-CRM-08`).
    2. Đồng bộ gần thời gian thực (near-realtime) qua outbox:
       - `CustomerStatsOrderDeliveredStep : IOrderOutboxStep` dưới `CompositeOrderOutboxHandler` (`G22`) cho `OrderDelivered` (bao gồm cả đơn thường và đơn lịch sử `ReasonCode = "backfilled"` từ `P2-06`).
       - `CustomerStatsRefundRecordedHook : IRefundRecordedHook` chỉ phát sự kiện outbox `CustomerStatsRecompute` trong cùng transaction cho hoàn tiền thương mại (`kind ∈ {'return', 'adjustment'}` trên đơn `delivered`) — **tuyệt đối không khóa `crm.customers` bên trong `CreateOrderRefund`**.
       - `CustomerStatsRecomputeOutboxHandler : IOutboxHandler` xử lý `CustomerStatsRecompute` idempotent, giải quyết chuỗi gộp khách hiện tại, bỏ qua khách `erased`, tái đồng bộ stats & `source = 'order'` mà không chạm `source = 'manual'`.
       - Cổng `ICustomerStatsRecomputeOutbox` với `CustomerStatsRecomputeReasonCodes.ReturnResolved` sẵn sàng tái sử dụng cho luồng `/resolve` đổi trả `0đ` ở `P2-10`.
    3. Job đêm `RecomputeCustomerStats : PeriodicJob` (`02-architecture.md` §5.5) đủ điều kiện từ 02:00 giờ Việt Nam qua `BusinessCalendar`. Khóa advisory và dấu hoàn tất bền vững giới hạn một lượt đối soát thành công cho mỗi ngày nghiệp vụ Việt Nam trên toàn hệ thống.
    4. Hai endpoint Admin quản lý sở thích thủ công (`05-api.md` §4.5): `POST /api/v1/admin/customers/{id}/interests` và `DELETE /api/v1/admin/customers/{id}/interests/{iid}` kèm `ICatalogInterestReferenceRead` (thuộc module Catalog), tuân thủ `CrmModuleBoundaryRule` và metadata OpenAPI (`CustomerOpenApi`).
  - **Ngoài phạm vi:**
    - Thay đổi dữ liệu dùng schema và grants hiện có.
    - Không triển khai giao diện Admin UI (`apps/admin` thuộc `P2-14`/`P2-15`).
    - Không triển khai nghiệp vụ đổi trả (`P2-10`) hay từ chối referral (`BR-RET-04` phần `marketing.referrals` thuộc `P5-05`).
- **Lưu ý hồ sơ bất biến:** Không ghi manifest SHA-256 của chính candidate này, commit SHA chưa publish, verdict G4 tương lai, kết quả CI hay trạng thái merge vào tài liệu này; toàn bộ Dynamic Task Status được lưu ở báo cáo bàn giao và PR body.

---

## 1. Readiness & Decision References

- **Full G1 Audited Spec SHA:** `4f6065f8576fc8f11f95d3b9fb400d456f6d1080`, spec tree `7e982c98ce17157935bd7627efe7f85403ea238d`. Technical Lead tổng hợp 3 lượt độc lập, đủ 10 Markdown, `schema.sql`, 81 task và 50 AC. Hồ sơ readiness và provenance nằm ở `artifacts/p2-11/full-g1-remediation.md`. [Spec inventory](../analysis/spec-inventory.md) ghi mốc lịch sử `cadce575597738bf40ad7c45689482de5a5fbc3d`. Delta lần audit này gồm 10 tệp, +540/−186 dòng.
- **G2 & Dependencies:** Đối chiếu lịch sử của base đã duyệt với kết quả G2 và các quyết định Phase 2. P2-01, P2-02, P2-05, P2-06, P2-07, P2-08 và P2-12 có trong lịch sử của base. Delta tích hợp P2-09 không chạm `docs/spec/`. [G2](../architecture/conformance-review.md) · [ADR Phase 2](../decisions/ADR-P2-01-phase2-contracts.md)
- **Trạng thái các quyết định được tham chiếu:**
  - **`C1 = A` (`OWNER_APPROVED`):** `IOrderCustomerPrivacyPort.ReadDeliveredOrderSnapshotsAsync` cung cấp phép đọc dùng chung cho merge, outbox và job qua `DeliveredCustomerOrderQuery` và `CustomerOrderStatsCalculator`. Giữ các cổng liên module, `[Audited] CustomerInterest` và `AuditValuePolicy("crm.customer_interests")` theo `CrmModuleBoundaryRule`.
  - **`C2 = A` (`OWNER_APPROVED`):**
    - `IOrderOutboxStep` cho `OrderDelivered` (gồm cả `ReasonCode = "backfilled"`) giải quyết hồ sơ khách hiện tại sau merge/erase, cấm tái tạo `customer_interests` cho khách `erased` (`BR-CRM-11`), chấm điểm `BR-CRM-08` mỗi dòng đơn `+1` (không nhân `quantity`) theo đúng ranh giới `unit_price`, loại đơn `BR-RET-04`, idempotent 100%, không chạm `source = 'manual'`.
    - `IRefundRecordedHook` cho hoàn tiền thương mại (`kind ∈ {'return','adjustment'}` trên đơn `delivered`) phát outbox `CustomerStatsRecompute` trong cùng transaction (tuyệt đối không khóa `crm.customers` trong `CreateOrderRefund`); handler riêng `CustomerStatsRecomputeOutboxHandler` khóa `crm.customers FOR NO KEY UPDATE` và đồng bộ lại idempotent; giữ `ICustomerStatsRecomputeOutbox` tái sử dụng cho `P2-10` `/resolve` đơn `0đ`.
    - Theo amendment Owner ngày 30/11/2026, `RecomputeCustomerStats` lấy khóa phiên, mở giao dịch, lấy khóa privacy rồi đọc `clock_timestamp()` một lần trên cùng session và kiểm điều kiện 02:00. `OccurredAt` của `CustomerStatsReconciliationCompleted` thuộc ngày nghiệp vụ đã chốt. Hai ngày nghiệp vụ có thể commit cùng ngày lịch. Chỉ xét ngày hiện hành sau chờ khóa. Dấu `processed` có payload rỗng và commit cùng stats, sở thích, audit, kể cả ngày không có sai lệch. Dispatcher chỉ chọn `pending`. Rollback cho phép thử lại.
  - **`C3 = A` (`OWNER_APPROVED`):** `POST /api/v1/admin/customers/{id}/interests` và `DELETE /api/v1/admin/customers/{id}/interests/{iid}` dùng `customers.write`, `AdminSecurity.Ready`, CSRF, JSON nghiêm ngặt và `Cache-Control: no-store`. Xác thực đối tượng qua `ICatalogInterestReferenceRead`, chặn khách đã xóa hoặc gộp, chỉ sửa nguồn `manual`. Hai nguồn có thể cùng tồn tại.
  - **Provenance:** Chỉ thị Owner ngày `2026-11-30` xác nhận lưu bền C1–C3 đã duyệt ngày `2026-11-27`, làm rõ giới hạn C2 toàn hệ thống và duyệt `P2-10 D1 = A1, D2 = A, D3 = A`. [ADR Phase 2](../decisions/ADR-P2-01-phase2-contracts.md)
  - **Các quyết định nền tảng kế thừa (`OWNER_APPROVED` trong `ADR-P2-01`):** `G22` (`CompositeOrderOutboxHandler` + `IOrderOutboxStep`), `O3b = Phương án 3` (`BR-ORD-07.2`, `BR-RET-04`, hoàn tiền thương mại vs bỏ qua `overpayment`), `G17a`/`G17b+G28` (merge/erase), `DEC-P110-03` (mẫu `PeriodicJob` tối đa 1 lần/ngày theo `BusinessCalendar`).

---

## 2. Requirements & Spec Traceability

| Nguồn đặc tả (`docs/spec/`) | Mã ID | Hiện thực mã nguồn | Kiểm thử |
|---|---|---|---|
| `07-roadmap.md:96` | `P2-11` | Toàn bộ lát cắt `P2-11` | Unit + Architecture + Integration suites bên dưới |
| `04-business-rules.md:252` (`§10 CRM`) | `BR-CRM-08` | `CustomerRules.cs`, `CustomerInterestScoreCalculator.cs`, `CustomerStatsSync.cs`, `CustomerInterestEndpoints.cs`, `CustomerInterestHandlers.cs`, `CustomerInterestValidators.cs`, `EfCustomerInterestStore.cs`, `EfCatalogInterestReferenceRead.cs` | `CustomerInterestsAndStatsTests` (`BrCrm08*`), `CustomerInterestsAndStatsIntegrationTests` (`I01`, `I02`, `I05`) |
| `04-business-rules.md:169-176` (`BR-ORD-07.2`, `BR-ORD-09`) | `BR-ORD-07.2`, `BR-ORD-09` | `CustomerOrderStatsCalculator.cs`, `CustomerStatsSync.cs` (`CustomerStatsOrderDeliveredStep`) | `CustomerInterestsAndStatsTests`, `CustomerInterestsAndStatsIntegrationTests` (`I01`) |
| `04-business-rules.md:241` (`§9 RET`) | `BR-RET-04` | `CustomerOrderStatsCalculator.Evaluate`, `CustomerStatsRecomputeContracts.cs` (`CustomerStatsRefundRecordedHook`), `CustomerStatsSync.cs` (`CustomerStatsRecomputeOutboxHandler`) | `CustomerInterestsAndStatsTests` (`BrRet04*`), `CustomerInterestsAndStatsIntegrationTests` (`I02`) |
| `04-business-rules.md:249,259` (`BR-CRM-05`, `BR-CRM-11`) | `BR-CRM-05`, `BR-CRM-11` | `CustomerStatsSync.ResolveCurrentCustomerIdUnlockedAsync`, `CustomerStatsSync.RecomputeForCustomerWithLockAsync`, `RecomputeCustomerStats.cs` | `CustomerInterestsAndStatsIntegrationTests` (`I03`, `I04`, `I06`) |
| `02-architecture.md:143` (`§5.5`) | `FR-PLT-02` (`RecomputeCustomerStats`) | `RecomputeCustomerStats.cs`, `CustomerStatsSchedule`, `Program.cs` | `CustomerInterestsAndStatsTests` (`RecomputeCustomerStatsSchedule*`), `CustomerInterestsAndStatsIntegrationTests` (`I04`) |
| `01-requirements.md:140,144`, `05-api.md:213` (§4.5), `02-architecture.md:189-236` | `FR-CRM-03`, `FR-CRM-07`, `NFR-07` | `CustomerInterestEndpoints.cs`, `CustomerEndpoints.cs`, `CustomerOpenApi.cs` | `CustomerInterestsAndStatsIntegrationTests` (`I05`), `OpenApiTests` |
| `02-architecture.md:68-77,122-129`, `schema.sql:675-689` | `DEC-01`, `DEC-20`, `FR-PLT-01`, `NFR-04`, `AC-P0-04`, `AC-P0-05` | `EfCustomerInterestStore.cs` (CRM-only), `EfCatalogInterestReferenceRead.cs` (Catalog-only), `[Audited] CustomerInterest`, `AuditValuePolicy("crm.customer_interests")`, payload/log không PII | `CompiledArchitectureTests` (`CrmModuleBoundaryRule`, `NoDirectClockRule`), `AuditValuePolicyTests`, `CustomerInterestsAndStatsIntegrationTests` (`I02`, `I04`, `I05`) |

---

## 3. Design Decisions & Shared Contracts

1. **Global PostgreSQL 17 Lock Hierarchy DAG (chống Deadlock `40P01`):**
   - `CreateOrderRefund` giữ `sales.orders FOR UPDATE` (và `sales.return_requests FOR UPDATE`). `CustomerStatsRefundRecordedHook` **không bao giờ** đọc/khóa `crm.customers`; hook chỉ ghi vào `platform.outbox_messages` trong cùng transaction (khử trùng trong cùng transaction bằng khóa `customer_stats_recompute:{orderId:N}`).
   - `CustomerStatsOrderDeliveredStep` và `CustomerStatsRecomputeOutboxHandler` đọc `sales.orders.customer_id` và đi hết chuỗi `merged_into_customer_id` ở chế độ **không khóa (`AsNoTracking`)**, sau đó chỉ khóa duy nhất hồ sơ đích bằng `SELECT *, xmin FROM crm.customers WHERE id = @targetId FOR NO KEY UPDATE`. Nếu một lệnh `Merge` đồng thời vừa commit ngay giữa bước đọc không khóa và bước khóa (`target.MergedIntoCustomerId != null`), handler ném ngoại lệ có kiểm soát để `OutboxBatchProcessor` rollback về savepoint và thử lại sạch sẽ thay vì khóa khách thứ hai trái thứ tự với `Erase`/`Merge`.
   - `CustomerStatsSync.RecomputeForCustomerWithLockAsync` luôn `SaveChangesAsync` bảng `crm.customers` **trước** `crm.customer_interests` để `AuditSaveChangesInterceptor` giữ đúng chiều khóa `crm.customers -> crm.customer_interests`.
   - `RecomputeCustomerStats`: khóa advisory phiên → giao dịch → khóa advisory privacy dùng chung với `Merge`/`Erase` → khóa hàng CRM. `Merge` khóa cặp khách rồi mới khóa các hồ sơ giới thiệu và hồ sơ gộp phụ, nên thứ tự UUID của cặp có thể khác thứ tự toàn bộ tập hàng. Khóa privacy tuần tự hóa các luồng đa khách trước bất kỳ khóa hàng nào. Outbox và sở thích thủ công chỉ khóa một khách, và luồng tạo đơn chọn khách trước khi ghi đơn.
   - `PeriodicJob` dùng hai lệnh cố định trên đúng session và transaction đã ghim để lấy khóa privacy và đọc `clock_timestamp()`. `JobExecutionGuard` tiếp tục giới hạn phần xử lý ở truy vấn LINQ và ghi EF có tracking, bảo toàn ràng buộc session, giao dịch và rollback. Các job khác tiếp tục qua đường thực thi hiện có. Job quét khách hoạt động theo UUID tăng dần, bỏ qua hồ sơ `erased` và `merged`, rồi cập nhật từng khách bị lệch theo 2 pha:
     - **Pha A:** ghi `Customer` (đánh dấu `UpdatedAt` modified) để `AuditSaveChangesInterceptor` khóa `crm.customers` trước khi lấy giá trị cũ cho audit. Job và consumer gọi `SaveCustomerStatsAsync` để cho phép `FOR NO KEY UPDATE` trong đúng một lần lưu, trên đúng đối tượng `Customer` của context đó. Interceptor còn kiểm mapping `crm.customers`, trạng thái update và giới hạn cột sửa trong bốn cột stats và `updated_at`. Việc cấp quyền kết thúc trong `finally`, kể cả khi lỗi hoặc hủy. PostgreSQL vẫn chặn ghi cùng hàng và EF kiểm `xmin`. Nếu PATCH vừa commit sau khi job đọc B thì `DbUpdateConcurrencyException` rollback cả lượt, gồm audit và mọi sửa chữa trước đó.
     - **Pha B:** đọc lại đơn/hoàn tiền/đổi trả dưới khóa `Customer` đang giữ, cập nhật chênh lệch stats (nếu có), sau đó diff có chọn lọc chỉ các dòng `source = 'order'` của `crm.customer_interests`.
   - PATCH khóa một khách, kiểm `rowVersion`, rồi cập nhật hồ sơ. Khi đổi người giới thiệu, FK lấy `FOR KEY SHARE` trên khách được tham chiếu. Khóa audit của job trên khách đó tương thích với `KEY SHARE`, kể cả khi job đang chờ hàng do PATCH giữ. Các lần lưu thông thường như sở thích thủ công, địa chỉ và consent dùng `FOR UPDATE`, kể cả khi khách chỉ đổi `UpdatedAt`. Các update hỗn hợp, delete và bảng audit khác cũng dùng `FOR UPDATE`. Trường thay đổi, cách lấy giá trị trước/sau, chính sách lọc PII và biên giao dịch tiếp tục áp dụng.
   - Merge/erase giữ khóa privacy trước khi khóa hồ sơ chính và phụ, rồi mới khóa bảng con và đơn. Sở thích thủ công dùng khóa hàng của một khách trước khi đổi sở thích. Consumer lấy khóa hàng outbox `pending` rồi khóa một khách đích, bỏ qua khách đã xóa và kiểm đích sau khi khóa. Ghi stats của consumer dùng cùng chế độ khóa audit theo tập cột như job. Refund khóa đơn/phiếu trả và phát sự kiện trong cùng giao dịch. Các ghi có FK tới khách vẫn lấy `KEY SHARE` theo PostgreSQL.
2. **Ranh giới module (`CrmModuleBoundaryRule`):**
   - `TeaPremium.Infrastructure.Crm/EfCustomerInterestStore.cs` chỉ truy cập `AppDbContext`, `Customer` và `CustomerInterest` (100% thuộc schema `crm`).
   - Kiểm tra tồn tại `material` / `artisan` / `product_type` / `category` đi qua hợp đồng `ICatalogInterestReferenceRead` do `TeaPremium.Infrastructure.Catalog/EfCatalogInterestReferenceRead.cs` triển khai.
   - `DeliveredCustomerOrderQuery` thuộc Orders dùng chung phép đọc đơn đã giao, dòng đơn, hoàn thương mại và dòng trả đã `resolved/refund`. Merge dùng phương thức stats của port, phương thức này gọi cùng phép đọc lô. Consumer nhận port scoped cùng `AppDbContext` của processor. Job gắn `EfOrderCustomerPrivacyPort` vào chính `AppDbContext` do `PeriodicJob` bảo vệ. Phép đọc trả stats và dòng đủ điều kiện gồm mã đơn, mã sản phẩm và `unit_price_vnd`. Job và outbox tải thuộc tính Catalog cho các dòng này. Đọc dòng trả độc lập với ledger để bao gồm zero resolve.
3. **Quy tắc nghiệp vụ `BR-CRM-08` & `BR-RET-04`:**
   - Ranh giới `price_band` theo `order_lines.unit_price_vnd` (không dùng `line_total_vnd`): `under_1m` (`< 1_000_000`), `1m_3m` (`1_000_000..2_999_999`), `3m_10m` (`3_000_000..9_999_999`), `over_10m` (`>= 10_000_000`).
   - Mỗi dòng đơn giao đạt chuẩn cộng `score +1` (không nhân `quantity`) cho `product_type`, `material` (nếu có), `artisan` (nếu có), `category` (`primary_category_id` nếu có), và `price_band`.
   - Tính chung từ `CustomerOrderStatsCalculator.Evaluate`: gồm cả đơn `is_backfilled = true` (`BR-ORD-09`), bỏ qua hoàn tiền `overpayment` (`O3b`), loại cả stats lẫn `source = 'order'` interests khi đơn thỏa `BR-RET-04` (100% mọi dòng được trả qua phiếu `resolved` + `resolution = 'refund'` VÀ tổng hoàn tiền hàng thương mại `>= subtotal - discount`).
   - `ApplyOrderInterestDiff` chỉ cập nhật/xóa/thêm dòng `source = 'order'`, tuyệt đối không động vào `source = 'manual'`.
4. **Bảo mật, quyền hạn, audit & zero PII:**
   - `POST /api/v1/admin/customers/{id}/interests` (`201 Created` + `Location`) và `DELETE /api/v1/admin/customers/{id}/interests/{iid}` (`204 NoContent`) yêu cầu `AdminSecurity.Ready` + `customers.write` (`owner`, `sales`; `content` nhận `403`), `X-CSRF-TOKEN` (`400 csrf_invalid`), strict JSON (`AllowDuplicateProperties = false`, `UnmappedMemberHandling = Disallow`, `PropertyNameCaseInsensitive = false`, `NumberHandling = Strict`), `Cache-Control: no-store`.
   - `DELETE` đối chiếu `x.Id == interestId && x.CustomerId == customerId` (chống IDOR → `404`), chặn xóa `source == 'order'` (`409 order_interest_immutable`), kiểm trạng thái `erased` (`409 customer_erased`) / `merged` (`409 customer_merged` kèm `data.mergedIntoCustomerId`) / `rowVersion` tùy chọn (`409 concurrency_conflict`).
   - Toàn bộ payload outbox (`CustomerStatsRecomputePayload`), `LoggerMessage` và audit `crm.customer_interests` chỉ chứa UUID, mã trạng thái, số đếm và thời gian — **0 PII, 0 ghi chú tự do, 0 giá vốn**.

---

## 4. Changed Assets

- **Domain:**
  - `backend/src/TeaPremium.Domain/Crm/CustomerRules.cs` (hằng số `InterestSource*`, `InterestType*`, `PriceBand*`, `InterestSources`, `IsValidInterestShape`)
  - `backend/src/TeaPremium.Domain/Crm/CustomerInterestScoreCalculator.cs` *(mới)*
  - `backend/src/TeaPremium.Domain/Orders/CustomerOrderStatsCalculator.cs` (bổ sung `DeliveredOrderStatsEvaluation` & `Evaluate`, giữ nguyên chữ ký `Compute`)
- **Application:**
  - `backend/src/TeaPremium.Application/Catalog/ICatalogInterestReferenceRead.cs` *(mới)*
  - `backend/src/TeaPremium.Application/Crm/CustomerInterestContracts.cs` *(mới)*
  - `backend/src/TeaPremium.Application/Crm/CustomerInterestValidators.cs` *(mới)*
  - `backend/src/TeaPremium.Application/Crm/CustomerInterestHandlers.cs` *(mới)*
  - `backend/src/TeaPremium.Application/Orders/Contracts/CustomerStatsRecomputeContracts.cs` *(mới: `CustomerStatsRecomputePayload`, `CustomerStatsRecomputeMessage`, `ICustomerStatsRecomputeOutbox`, `CustomerStatsRefundRecordedHook`, `CustomerStatsSchedule`)*
  - `backend/src/TeaPremium.Application/Orders/Contracts/IOrderCustomerPrivacyPort.cs` (hợp đồng đọc stats và dòng đã giao theo lô)
- **Infrastructure:**
  - `backend/src/TeaPremium.Infrastructure/Catalog/EfCatalogInterestReferenceRead.cs` *(mới)* & `CatalogRegistration.cs`
  - `backend/src/TeaPremium.Infrastructure/Crm/EfCustomerInterestStore.cs` *(mới)* & `CrmRegistration.cs`
  - `backend/src/TeaPremium.Infrastructure/Orders/CustomerStatsSync.cs` *(mới)* & `OrdersRegistration.cs`
  - `backend/src/TeaPremium.Infrastructure/Jobs/RecomputeCustomerStats.cs` *(mới)*
  - `backend/src/TeaPremium.Infrastructure/Jobs/PeriodicJob.cs` và `Crm/EfCustomerPrivacyStore.cs` (khóa privacy và đồng hồ PostgreSQL)
  - `backend/src/TeaPremium.Infrastructure/Orders/DeliveredCustomerOrderQuery.cs` và `EfOrderCustomerPrivacyPort.cs` (truy vấn dùng chung)
  - `backend/src/TeaPremium.Infrastructure/Persistence/AppDbContext.cs` và `AuditSaveChangesInterceptor.cs` (cấp quyền cho một lần lưu thống kê và kiểm phạm vi cột khi chọn khóa audit)
- **API:**
  - `backend/src/TeaPremium.Api/Crm/CustomerInterestEndpoints.cs` *(mới)*
  - `backend/src/TeaPremium.Api/Crm/CustomerEndpoints.cs` (đăng ký `MapCustomerInterests()`)
  - `backend/src/TeaPremium.Api/Crm/CustomerOpenApi.cs` (schema request/view cho interests)
  - `backend/src/TeaPremium.Api/Program.cs` (đăng ký singleton + hosted service `RecomputeCustomerStats`)
- **Tests & Docs:**
  - `backend/tests/TeaPremium.UnitTests/CustomerInterestsAndStatsTests.cs` *(mới)*
  - `backend/tests/TeaPremium.UnitTests/CustomerPrivacyRulesAndValidatorsTests.cs` (test double của port)
  - `backend/tests/TeaPremium.IntegrationTests/CustomerInterestsAndStatsIntegrationTests.cs` *(mới)*
  - `backend/tests/TeaPremium.IntegrationTests/OpenApiTests.cs` (cập nhật tổng số operation và kiểm chứng schema P2-11)
  - `docs/plans/p2-11-implementation.md` và `docs/decisions/ADR-P2-01-phase2-contracts.md`.
- **Tương thích Admin:** `apps/admin/src/lib/customers-forms.ts` và `apps/admin/tests/browser/customers.spec.ts` dùng nguồn `order` của hợp đồng sinh tự động. Tab chỉ đọc trong `customer-detail-screen.tsx` mô tả việc tổng hợp sở thích đang hoạt động. Bài kiểm thử trình duyệt xác nhận nhãn “Tự động từ đơn giao”.
- **OpenAPI / TS Client:** Tái sinh `packages/api-client/openapi.json` và `packages/api-client/src/generated/schema.ts` bằng `./scripts/verify-linux.ps1 -Mode api -WriteBack`.

---

## 5. Migration / Recovery

- **Migration:** `none` (`0` migration EF Core mới; không sửa bất kỳ migration cũ nào).
- **Lý do & Grants:** Toàn bộ bảng `crm.customers`, `crm.customer_interests` (kèm 6 `CHECK`, `ux_customer_interest`, `ix_interest_lookup`), `sales.orders`, `sales.order_lines`, `sales.refunds`, `sales.return_requests`, `platform.outbox_messages`, `platform.audit_logs` và quyền `tp_app`/`tp_readonly` (gồm `DELETE` trên `crm.customer_interests` và `pg_try_advisory_lock`) đã hoàn tất từ `P0-04`, `P2-01` và `P2-07`.
- **Recovery / Rollback:** Revert commit mã nguồn và contract OpenAPI/client của nhánh; không có thay đổi DDL cần `Down` migration hay chuyển đổi dữ liệu không đảo ngược.

---

## 6. Pre-Freeze Evidence

### 6.1 Ma trận kịch bản kiểm thử

| Nhóm kịch bản | Phạm vi kiểm thử | Tên test |
|---|---|---|
| **Boundary / Domain (`BR-CRM-08`)** | Ranh giới giá `0`, `999_999`, `1_000_000`, `2_999_999`, `3_000_000`, `9_999_999`, `10_000_000`, âm bị từ chối; chấm điểm `+1`/dòng độc lập `quantity`; bỏ qua thuộc tính nullable | `CustomerInterestsAndStatsTests.BrCrm08ResolvePriceBandEnforcesExactSpecBoundaries`, `BrCrm08ResolvePriceBandRejectsNegativeUnitPrice`, `BrCrm08PerLineScoringAddsPlusOnePerOrderLineRegardlessOfQuantityAndSkipsNullAttributes` |
| **Business rules (`BR-RET-04`, `BR-ORD-09`, `O3b`)** | Loại đơn hoàn toàn phần thương mại khỏi cả stats & interests; giữ đơn partial, replacement, overpayment, backfilled và đơn `0đ` (sẵn sàng `P2-10`) | `CustomerInterestsAndStatsTests.BrRet04UnifiedStatsAndInterestEvaluationExcludesFullyRefundedOrdersAndIncludesBackfilledOverpaymentReplacementAndPartial`, `BrRet04ZeroVndOrderExcludedOnceFullyReturnedViaResolvedRefundReturnForP210Readiness` |
| **Validators & Handlers (`C3 = A`)** | Hình dạng hợp lệ/sai 5 loại sở thích, `rowVersion`, trạng thái `not_found`/`erased`/`merged`/`concurrency_conflict`, kiểm `ICatalogInterestReferenceRead` và bỏ qua lookup với `price_band` | `CustomerInterestsAndStatsTests.BrCrm08ManualInterestValidatorsRejectMalformedShapesAndAcceptValidRequests`, `BrCrm08CreateCustomerInterestHandlerRejectsInvalidStateAndMissingCatalogRefWithoutMutating`, `BrCrm08CreateCustomerInterestHandlerSkipsCatalogLookupForPriceBandAndTruncatesTimestamp`, `BrCrm08DeleteCustomerInterestHandlerChecksCustomerStateAndRowVersion` |
| **Outbox contract & Schedule** | Payload nghiêm ngặt, gồm mã `return_resolved`; hook phát `return`/`adjustment` trên đơn đã giao; biên 02:00 và nửa đêm giờ Việt Nam | `CustomerInterestsAndStatsTests.CustomerStatsRecomputeMessageSerializesAndValidatesStrictlyWithoutPii`, `CustomerStatsRecomputeMessageSerializeRejectsEmptyIdsAndInvalidReasonCode`, `CustomerStatsRefundRecordedHookEnqueuesOutboxOnlyForCommercialRefundsOnDeliveredOrders`, `RecomputeCustomerStatsScheduleUses0200AndMidnightVietnamTime` |
| **Architecture & IL Rules** | Ranh giới tầng, `NoDirectClockRule`, `CrmModuleBoundaryRule` (Mono.Cecil IL) trên toàn bộ `TeaPremium.Infrastructure.Crm` | `CompiledArchitectureTests.*`, `ProjectGraphTests.*` |
| **Integration PG17 — Happy / Replay / Backfill** | `OrderDelivered` thường (qty=3 vẫn `+1`, `unit_price` quyết định `price_band`) + `backfilled` + replay idempotent + lọc `?interest=` | `CustomerInterestsAndStatsIntegrationTests.BrCrm08BrOrd09OrderDeliveredNormalAndBackfilledSyncStatsInterestsIdempotentlyAndFeedInterestFilters` |
| **Integration PG17 — Refunds & `BR-RET-04`** | `overpayment` không enqueue, `adjustment` giảm LTV, full `return` xóa sạch `source='order'` và giữ nguyên `source='manual'` | `CustomerInterestsAndStatsIntegrationTests.BrRet04CommercialRefundsEnqueueOutboxRecomputeWhileOverpaymentIgnoredAndFullRefundPreservesManualInterests` |
| **Integration PG17 — Merge & Erase** | Outbox trễ sau `Merge(A,B)` cập nhật đích `A`; outbox trễ sau `Erase` không bao giờ tái tạo `customer_interests` (`BR-CRM-11`) | `CustomerInterestsAndStatsIntegrationTests.BrCrm05BrCrm11DelayedOutboxResolvesMergedTargetAndNeverRecreatesInterestsForErasedCustomer` |
| **Integration PG17 — PeriodicJob** | Ranh giới ngày và 02:00, hai instance chạy đồng thời và tuần tự, instance mới sau khi commit, lỗi ở bước ghi dấu và retry sau rollback, audit hệ thống, ngày không có sai lệch và giữ nguồn `manual` | `CustomerInterestsAndStatsIntegrationTests.RecomputeCustomerStatsEnforces0200VietnamScheduleAdvisoryLockRepairsDriftPreservesManualAndSkipsErasedMerged` |
| **Integration PG17 — Ngày nghiệp vụ** | Chờ khóa privacy qua nửa đêm, bỏ lượt trước 02:00, giữ ngày khi chạy qua nửa đêm, hai ngày nghiệp vụ có thể commit cùng ngày lịch, hai instance và restart | `ReconciliationUsesPostLockBusinessDateAndKeepsItAcrossMidnight` |
| **Integration PG17 — Khóa privacy** | Merge chờ job và job chờ merge với `A < B < C`, A do B giới thiệu và B gộp vào C. Dùng `pg_blocking_pids` làm điểm đồng bộ. Kiểm quan hệ giới thiệu, lệnh gộp, stats, sở thích `manual`, audit và dấu hoàn tất | `ReconciliationAndMergeSerializeBeforeLockingPairAndLowerReferrer` |
| **Integration PG17 — Truy vấn C1** | Cùng fixture chạy qua merge, outbox và job. Gồm backfill, hoàn thương mại một phần và toàn phần, adjustment, overpayment, replacement, zero resolve qua `ReturnResolved`, giữ sở thích thủ công rồi kiểm erase và replay | `MergeOutboxAndNightlyJobShareDeliveredRefundAndReturnSemantics` |
| **Integration PG17 — Manual API & RBAC/CSRF/Audit** | `POST`/`DELETE` 5 loại sở thích, đồng tồn tại `order`+`manual`, `409 interest_already_exists`, `409 order_interest_immutable`, IDOR `404`, `erased`/`merged`/`concurrency_conflict`, `400`/`415`, `sales` OK / `content` `403` / thiếu CSRF `400` / chưa đăng nhập `401`, `Cache-Control: no-store`, audit không PII | `CustomerInterestsAndStatsIntegrationTests.BrCrm08ManualCustomerInterestsEndpointsEnforceValidationConflictImmutabilityRbacCsrfNoStoreAndAudit` |
| **Integration PG17 — PATCH đổi referrer** | Trigger test giữ PATCH ở B; `pg_blocking_pids` xác nhận job giữ A và chờ B. PATCH commit với FK tới A, job rollback vì `xmin` cũ rồi lần chạy sau sửa stats. Kiểm dấu hoàn tất, sở thích thủ công và giá trị audit trước/sau | `ReconciliationAndReferrerPatchShareForeignKeyLockAndPreserveXminAndAudit` |
| **Integration PG17 — Phạm vi khóa audit** | Kiểm tương thích `KEY SHARE` trên giao dịch đang mở và xác nhận qua `pg_blocking_pids` khi audit phải đợi. Bao phủ cập nhật timestamp thông thường, thêm/xóa sở thích thủ công, tạo địa chỉ, ghi consent, cập nhật stats và sửa lệch chỉ cần chạm timestamp. Kiểm đối tượng khách khác trong cùng lần lưu, cập nhật hỗn hợp, xóa, lần lưu kế tiếp và tái sử dụng context sau lỗi `xmin` và rollback | `CustomerTimestampOnlySaveWithoutStatsAuthorizationBlocksKeyShare`, `ManualInterestAddressAndConsentKeepStrongCustomerAuditLock`, `CustomerStatsAuditAuthorizationIsPerSaveAndPerEntity` |
| **Integration PG17 — Outbox đồng thời với privacy** | Refund tạo sẵn message `pending`, `attempts=0`. Giữ giao dịch consumer sau khi handler thật xử lý, xác nhận merge/erase đang chờ qua `pg_blocking_pids`, rồi thực hiện thêm một refund cạnh tranh. Kiểm handler, số message processor xử lý, `processed`, `attempts=1`, `last_error IS NULL`, `available_at` giữ nguyên, audit và trạng thái khách cuối | `RefundOutboxSucceedsOnFirstAttemptDuringMergeOrErase` |
| **OpenAPI Contract** | Tổng số operation, `201`/`204`, schema `CreateCustomerInterestRequest`, `DeleteCustomerInterestRequest`, `CustomerInterestView`. Enum `priceBand` của request và view gồm bốn chuỗi và JSON `null`. HTTP chấp nhận `null` cho bốn loại tham chiếu danh mục và từ chối `null` với loại `price_band` | `OpenApiTests.StoreCatalogPublishesExactlyElevenReadOperations`, `BrCrm08ManualCustomerInterestsEndpointsEnforceValidationConflictImmutabilityRbacCsrfNoStoreAndAudit` |

### 6.2 Trạng thái kiểm chứng theo pha

- `./scripts/verify-linux.ps1 -Mode api -WriteBack` sau remediation trả `RESULT=PASS`, `coverage=API`, `exit_code=0`. Kiểm hash khi ghi hai tệp và đối chiếu trực tiếp hai miền enum với kiểu TypeScript tương ứng.
- Ca RED của `OpenApiTests.StoreCatalogPublishesExactlyElevenReadOperations` thất bại tại phần enum thiếu JSON `null`. Lượt tập trung sau sửa ghi nhận 33 unit, 38 architecture và 123 integration test qua, gồm hồi quy PG17, các lớp kiểm quyền sở hữu `PeriodicJob`, đối soát kho, digest, idempotency, merge và erase. Log trước freeze nằm tại `artifacts/verify-linux/`. Bằng chứng kiểm chứng cuối gắn manifest nằm ở báo cáo G3.
- Ca RED của `ReconciliationAndReferrerPatchShareForeignKeyLockAndPreserveXminAndAudit` tái hiện PostgreSQL `40P01` trên đường lấy khóa audit cũ. Bản sửa giữ kiểm `xmin`. Bài test xác nhận PATCH thành công, lượt job đang giữ `xmin` cũ rollback nguyên tử, và một lượt sau trong cùng ngày đối soát thành công.
- Lượt tập trung vòng 2 trả `FOCUSED_PASS`, `FOCUSED_BACKEND`, `exit_code=0` với 79 unit, 38 architecture và 248 integration test qua. Phạm vi gồm audit, PATCH, merge/erase, lịch đối soát, hai ca outbox first-attempt, truy vấn C1 và OpenAPI. Kiểm tra sinh API xác nhận OpenAPI và TypeScript khớp các tệp hiện có.
- Vòng 3, ca RED cho thấy phiên thứ hai lấy được `KEY SHARE` khi một lần lưu thông thường chỉ sửa `UpdatedAt`. Sau khi giới hạn quyền theo lần lưu và đối tượng, ca này qua cùng các kiểm tra API CRM, ghi hỗn hợp, xóa và tái sử dụng context sau lỗi. Kết quả test tập trung gồm 33 unit, 38 architecture và 105 integration test qua trên PG17.

---

## 7. Known Limitations, Residual Risks & Follow-ups

1. **P2-10:** Luồng giải quyết hoàn đơn 0đ gọi `ICustomerStatsRecomputeOutbox.EnqueueForOrder(order.Id, order.CustomerId, CustomerStatsRecomputeReasonCodes.ReturnResolved)` trong giao dịch xử lý đổi trả. Luồng hoàn tiền thương mại tiếp tục dùng `IRefundRecordedHook`. Endpoint đổi trả thuộc P2-10.
2. **P5-05:** Nhánh từ chối referral trong `BR-RET-04` thuộc P5-05.
3. **Vận hành:** Giữ dấu hoàn tất ít nhất đến hết ngày nghiệp vụ Việt Nam được ghi nhận khi bổ sung chính sách dọn outbox. Lượt rollback có thể thử lại trong cửa sổ từ 02:00 đến hết ngày. Job chốt ngày hiện tại theo đồng hồ PostgreSQL sau khi giữ cả hai khóa điều phối. Thời gian trong dấu hoàn tất là thời gian quy chiếu cho ngày nghiệp vụ.
