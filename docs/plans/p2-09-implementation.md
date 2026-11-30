# P2-09: Đối soát COD (`BR-PAY-05`, `AC-P2-07`)

> **Hồ sơ triển khai bất biến (Immutable Implementation Record — [WORKFLOW.md](../WORKFLOW.md) §2.2):** Tài liệu này được hoàn thiện **trước** khi đóng dấu `candidate.manifest` và không nhúng `manifest_sha256` tự tham chiếu, SHA commit chưa publish, verdict G4 độc lập, kết quả CI tương lai hay trạng thái merge. Mọi trạng thái động (`Dynamic Task Status`: `manifest_sha256`, log kiểm chứng gắn manifest, verdict G4, published HEAD, PR/CI, trạng thái merge) được lưu tại báo cáo bàn giao và mô tả PR.

- **Tier:** `A` — chạm trực tiếp tiền VND (`bigint`), chứng từ đối soát COD (`sales.cod_settlements`), chuyển trạng thái hàng loạt sổ thanh toán `sales.payments` (`awaiting_settlement → confirmed`) và `sales.orders.payment_status`, khóa hàng đa bảng trên PostgreSQL 17 (`sales.orders` → `sales.payments`), idempotency tài chính (`NFR-03`), phân quyền `payments.write` + CSRF, và che PII trong `platform.audit_logs` & `platform.idempotency_keys` (`NFR-04`).
- **Approved BASE & Context:** `origin/main` SHA `8e14cdfca25a73ec7c9d41ac1138e7ca534ce14f` (sau PR `#57` `P2-12`), nhánh `feature/p2-09-cod-settlements`, worktree `D:\tra-hien-p2-09`.
- **Scope:**
  - Triển khai **duy nhất 1 endpoint** `POST /api/v1/admin/cod-settlements` **[idem]** (`docs/spec/05-api.md:194`, `payments.write` + CSRF + `AdminSecurity.Ready` + strict JSON, trả `201 Created`). Request nhận `carrierName`, `reference?`, `settledAt`, `paymentIds[]`, `feeVnd`.
  - Domain thuần `CodSettlementCalculator` (`gross_cod_vnd = Σ payment.amount_vnd` bằng số học `checked long`, `feeVnd >= 0`, chặn `feeVnd > grossCodVnd → 422 fee_exceeds_gross_cod`, khớp hãng vận chuyển không phân biệt hoa thường sau `Trim()`, kiểm biên `settledAt <= clock.UtcNow` và `>= order.delivered_at` / `shipment.delivered_at`).
  - Giao dịch nguyên tử all-or-nothing theo đúng Global PostgreSQL 17 Lock Hierarchy DAG (`L1 sales.orders ORDER BY id ASC FOR UPDATE` → `L2 sales.payments ORDER BY id ASC FOR UPDATE`), tính lại `Order.PaymentStatus` qua hợp đồng dùng chung `OrderPaymentStatusCalculator` + `IOrderPaymentLedgerReader` (`P2-07`), giữ nguyên `payments.amount_vnd` và không chạm `sales.shipments` (`BR-FIN-02`).
  - Bật `[Audited]` cho `CodSettlement`, cập nhật `AuditSaveChangesInterceptor` (ghi đủ cột `OnAdd` gồm `fee_vnd`/`created_at`) và `AuditValuePolicy("sales.cod_settlements")` fail-closed (cho phép `settled_at`, `gross_cod_vnd`, `fee_vnd`, `net_received_vnd`, `created_by`, `created_at`; che cứng `carrier_name`, `reference`, `note`).
  - Tái sinh hợp đồng OpenAPI & TypeScript client (`packages/api-client/openapi.json`, `packages/api-client/src/generated/schema.ts`, `packages/api-client/src/payments-contract.test-d.ts`) và cập nhật [ADR-P2-01](../decisions/ADR-P2-01-phase2-contracts.md) ghi nhận quyết định `OWNER_APPROVED 2026-11-27` của `P2-09`.
- **Out of scope:**
  - `GET /api/v1/admin/cod-settlements` hoặc bất kỳ route đối soát nào khác ngoài `docs/spec/05-api.md:194` (`ASSUMPTION-P209-02 = A`).
  - Migration/DDL mới (`0` migration) và mọi chỉnh sửa `docs/spec/*` (`0` file spec thay đổi).
  - Đổi trả (`P2-10`), tổng hợp chỉ số khách (`P2-11`), Admin UI đối soát COD (`P2-15`), báo cáo P&L/Cashflow (`P4-02`), tích hợp webhook GHN/GHTK (`P6-02`).

---

## 1. Readiness & Decision References

- **Full G1 Audited Spec SHA:** `cadce575597738bf40ad7c45689482de5a5fbc3d` ([spec-inventory.md](../analysis/spec-inventory.md), [spec-gaps.md](../analysis/spec-gaps.md)), cộng 3 commit spec được Owner phê duyệt tường minh sau đó trên `origin/main` (`20031d4` `P2-07`, `b1aca74` `P2-06`, `d125556` `P2-12`). `P2-09` không sửa `docs/spec/`.
- **G2 & Dependencies (xác minh trực tiếp trên `origin/main` `8e14cdf`):**
  - Kiến trúc nền: [conformance-review.md](../architecture/conformance-review.md), [ADR-P2-01](../decisions/ADR-P2-01-phase2-contracts.md).
  - `P2-07` (PR `#52` `137dca8`, `OrderPaymentStatusCalculator`, `IOrderPaymentLedgerReader`, `GET admin/payments/awaiting`, `POST admin/payments/{id}/void` chặn `payment_settled_cod`) đã merge trên `origin/main`.
  - `P2-08` (PR `#54` `d67c66f`, `CodAwaitingSettlementDeliveredHook` sinh `payments(cod, awaiting_settlement)` khi `delivered`, chuẩn vận đơn `purpose = 'order' AND status = 'delivered'`) đã merge trên `origin/main`.
- **Trạng thái các quyết định liên quan (tách bạch theo `AGENTS.md`):**
  - `ASSUMPTION-P209-01 = A` — **`OWNER_APPROVED` (`2026-11-27`)**: `feeVnd >= 0` (`< 0` → `400 validation_failed`) và từ chối `feeVnd > grossCodVnd` với `422 fee_exceeds_gross_cod`.
  - `ASSUMPTION-P209-02 = A` — **`OWNER_APPROVED` (`2026-11-27`)**: chỉ mở duy nhất `POST /api/v1/admin/cod-settlements` **[idem]** (`05-api.md:194`); không thêm `GET /api/v1/admin/cod-settlements`.
  - `ASSUMPTION-P209-03 = A` — **`OWNER_APPROVED` (`2026-11-27`)**: tính `gross_cod_vnd` trực tiếp dưới khóa bằng `checked long` (không nhận từ client), khóa theo Global PG17 DAG (`sales.orders ASC` → `sales.payments ASC`), all-or-nothing, kiểm `settledAt <= now` và `>= order/shipment delivered_at`, `fee_vnd` không giảm `payments.amount_vnd` và không chạm `sales.shipments`, tái tính `Order.PaymentStatus` qua `OrderPaymentStatusCalculator` + `IOrderPaymentLedgerReader`, `0` PII trong `platform.idempotency_keys.response_body` và `platform.audit_logs`.
  - `O1 = A`, `O2 = A`, `O3a = C`, `O3b = Phương án 3`, `ASSUMPTION-P207-01/02/04 = A`, `GAP-P208-01/02 = A`, `ASSUMPTION-P208-01 = A` — **`OWNER_APPROVED` (`2026-11-26`)** (đã merge `P2-07`, `P2-08`).
  - `O5` (`P1-13`, `P2-02`, `P2-05`, `P2-13`) giữ nguyên **`IMPLEMENTED_BUT_NOT_CONFIRMED`**; diff `G27`, `G24`, `Q1–Q8` và kế hoạch scoped `P2-10` giữ nguyên trạng thái chưa chốt trong [ADR-P2-01](../decisions/ADR-P2-01-phase2-contracts.md).

---

## 2. Requirements & Spec Traceability

| Nguồn đặc tả (`docs/spec/`) | Định danh | Triển khai | Kiểm thử chứng minh |
|---|---|---|---|
| `01-requirements.md:118,120-121` | `FR-PAY-02`, `FR-PAY-04`, `FR-PAY-05` | `PaymentEndpoints.cs`, `PaymentUseCases.cs`, `EfPaymentStores.cs` | `CodSettlementsApiTests` (`AcP207...`, `BrPay05Boundary...`) |
| `04-business-rules.md:218` | `BR-PAY-05` | `CodSettlementCalculator.cs`, `PaymentHandlers.Handle(CreateCodSettlement)`, `EfCodSettlementRepository` | `CodSettlementCalculatorTests` (4 methods / 14 cases), `CodSettlementsApiTests` (5 integration facts) |
| `04-business-rules.md:186-215` | `BR-PAY-02` | Tái dùng `OrderPaymentStatusCalculator` + `IOrderPaymentLedgerReader` + `Order.ApplyPaymentCalculation` | `CodSettlementsApiTests` (`AcP207...`, `BrPay05Boundary...`) |
| `04-business-rules.md:219` | `BR-PAY-06` | `VoidPayment` chặn `cod_settlement_id != null` (`409 payment_settled_cod`) + khóa `L1 -> L2` chống race với settlement | `CodSettlementsApiTests` (`AcP207...`, `BrPay05Concurrent...`), `PaymentVoidAndRefundTests` |
| `04-business-rules.md:306-307,318` | `BR-FIN-02`, `BR-FIN-04` | `cod_settlements.fee_vnd` lưu độc lập, không sửa `shipments.shipping_cost_vnd`/`return_cost_vnd` hay `payments.amount_vnd` | `CodSettlementsApiTests.AcP207...` |
| `05-api.md:194`, `schema.sql:924-961` | `POST admin/cod-settlements [idem]` | `PaymentEndpoints.cs`, `PaymentOpenApi.cs`, `packages/api-client/{openapi.json,src/generated/schema.ts}` | `OpenApiTests`, `packages/api-client/src/payments-contract.test-d.ts`, `CodSettlementsApiTests` |
| `07-roadmap.md:94,112` | `P2-09`, `AC-P2-07` | Toàn lát cắt dọc đối soát COD 3 đơn phí `15.000` | `CodSettlementsApiTests.AcP207BrPay05SettleThreeDeliveredCodOrdersWithFeeUpdatesPaymentsOrdersAuditAndBlocksVoid` |
| `01-requirements.md`, `02-architecture.md` | `FR-PLT-01`, `NFR-03`, `NFR-04` | `[Audited] CodSettlement`, `AuditSaveChangesInterceptor`, `AuditValuePolicy("sales.cod_settlements")`, `SafeCodSettlementCreatedResponse` | `AuditValuePolicyTests`, `CodSettlementsApiTests.BrPay05AuthorizationCsrfIdempotencyReplayAndZeroPiiInIdempotencyAndAudit`, `CompiledArchitectureTests` |

---

## 3. Design Decisions & Shared Contracts

### 3.1 Global PostgreSQL 17 Lock Hierarchy DAG & Concurrency Safety

1. **Step 0 (unlocked read):** `ICodSettlementRepository.FindPaymentOrderIdsAsync(orderedPaymentIds)` ánh xạ `paymentId → orderId` trước khi lấy khóa; thiếu bất kỳ ID nào → trả `404 not_found`.
2. **L1 (`sales.orders`):** `IOrderRepository.LoadManyForUpdateAsync(orderedOrderIds)` khóa toàn bộ đơn hàng liên quan bằng **1 câu lệnh** `SELECT *, xmin FROM sales.orders WHERE id = ANY(@ids) ORDER BY id ASC FOR UPDATE`.
3. **L2 (`sales.payments`):** `ICodSettlementRepository.LoadPaymentsForUpdateAsync(orderedPaymentIds)` khóa toàn bộ payment được chọn bằng **1 câu lệnh** `SELECT * FROM sales.payments WHERE id = ANY(@ids) ORDER BY id ASC FOR UPDATE`.
4. **Tính tương thích toàn hệ thống:** Thứ tự `L1 sales.orders (ASC)` → `L2 sales.payments (ASC)` khớp 100% với `RecordOrderPayment`, `VoidPayment`, `CreateOrderRefund` (`P2-07`), `ShipmentHandlers` (`P2-08`) và `AdminOrderUseCases` (`P2-06`). Ngay cả khi hai phiên gửi `paymentIds` chồng nhau theo thứ tự đảo ngược hoặc đua với `POST /api/v1/admin/payments/{id}/void`, đồ thị khóa hoàn toàn không chu trình (`0` deadlock `40P01`).

### 3.2 Atomic All-or-Nothing Eligibility & Validation

- **Strict JSON & Validator (`400 validation_failed`):** Chặn body > 64 KiB, thuộc tính thừa (`note`, `grossCodVnd`, `netReceivedVnd`) theo `UnmappedMemberHandling.Disallow` sẵn có của `PaymentEndpoints`, thuộc tính JSON trùng khóa (`JsonDocumentOptions.AllowDuplicateProperties = false`), số dạng chuỗi (`JsonNumberHandling.Strict`), `settledAt` thiếu offset UTC (`Z`/`±HH:MM`), `feeVnd < 0`, `carrierName` trống/ký tự điều khiển/`> 100`, `reference > 128`, `paymentIds` rỗng/trùng lặp/chứa `Guid.Empty`/`> 100` (khớp trần `pageSize <= 100` của `GET awaiting` và giữ kích thước response an toàn dưới giới hạn `64 KiB` của `IdempotencyEndpoint`).
- **Kiểm tra lại dưới khóa `L1 + L2` trước khi ghi bất kỳ dòng nào:**
  - `payment.Method != "cod"` hoặc `order.PaymentMethod != "cod"` → `422 payment_not_cod`.
  - `payment.CodSettlementId != null` → `409 payment_already_settled` (xử lý sạch trường hợp đua đồng thời).
  - `payment.Status != "awaiting_settlement"` → `409 payment_not_awaiting_settlement` (đã void hoặc đã confirmed).
  - `order.IsBackfilled` → `422 backfilled_order_immutable`.
  - `order.Status != "delivered" || order.DeliveredAt == null` → `422 order_not_delivered`.
  - Vận đơn `purpose = 'order' AND status = 'delivered'` mới nhất (sắp `DeliveredAt DESC, CreatedAt DESC, Id DESC` giống `P2-07` & `P2-08`, bỏ qua vận đơn `failed` cũ và `replacement`) không tồn tại hoặc không khớp `carrierName` (sau `Trim()`, `StringComparison.OrdinalIgnoreCase`) → `422 carrier_mismatch`.
  - `settledAt > clock.UtcNow` → `422 settled_at_in_future`; `settledAt < order.DeliveredAt` hoặc `settledAt < shipment.DeliveredAt` → `422 settled_at_before_delivery`.
  - `grossCodVnd = Σ payment.AmountVnd` (dùng `checked long` kèm chặn tràn số); `feeVnd > grossCodVnd` → `422 fee_exceeds_gross_cod`; `netReceivedVnd = checked(grossCodVnd - feeVnd) >= 0`.
  - Với từng đơn đã khóa, đọc tổng đã xác nhận và cộng toàn bộ khoản COD được chọn của đơn đó. Kiểm miền `0..long.MaxValue` trước khi cộng bằng `checked long`; dự đoán `payment_status` từ ledger hiện tại cộng COD của đơn. PostgreSQL tính `SUM(bigint)` bằng `numeric` và chỉ ép về `bigint` sau kiểm tra miền. Tổng đã xác nhận hiện có hoặc tổng dự kiến vượt miền trả `422 confirmed_payment_total_out_of_range` trước khi ghi chứng từ, khoản thu hoặc đơn hàng.
- **Ghi nguyên tử trong cùng transaction:**
  1. Thêm `sales.cod_settlements` + flush (sinh `audit_logs` `create` cho `sales.cod_settlements`).
  2. Cập nhật đồng loạt `sales.payments` (`status = 'confirmed'`, `received_at = settledAtUtc`, `confirmed_by = staffId`, `confirmed_at = nowUtc`, `cod_settlement_id = settlementId`; **giữ nguyên `amount_vnd`**) + flush (sinh `audit_logs` `update` cho từng payment).
  3. Áp dụng kết quả `OrderPaymentStatusCalculator.Calculate` đã tính trước khi ghi, từ `IOrderPaymentLedgerReader.GetOrderLedgerTotalsAsync` và tổng COD được chọn theo đơn → `order.ApplyPaymentCalculation(calc, now)` → `orders.SaveUpdatedOrderAsync` (cập nhật `payment_status`, `updated_at = now`, `xmin` và sinh `audit_logs` `update` cho từng đơn thay đổi).
  4. Không chạm bảng `sales.shipments`. Bất kỳ lỗi nào ở bước bất kỳ rollback toàn bộ (`0` dòng ghi vào `cod_settlements`, `payments`, `orders`, `audit_logs`, `idempotency_keys`).

### 3.3 Security, Idempotency & Zero-PII (`NFR-03`, `NFR-04`, `FR-PLT-01`)

- Bảo vệ endpoint: `AdminTransportMiddleware` (HTTPS + `Cache-Control: no-store`), `AdminSecurity.Ready` + `"payments.write"` (`owner` và `sales` được phép; `content` → `403`, chưa đăng nhập → `401`), `RequireCsrfHeader` (`400 csrf_invalid`), `RequireJsonContentType` (`415 unsupported_media_type`), `WithIdempotency("payments.cod-settlement.create.v1", ..., SafeCodSettlementCreatedResponse)` (`Idempotency-Key` UUID bắt buộc; replay trả nguyên bản `201 Created`; đổi payload cùng key trả `409 idempotency_key_reused`).
- `CodSettlementCreatedView` (9 trường) và `CodSettlementPaymentItemView` (10 trường) loại bỏ hoàn toàn các trường free-text có thể chứa PII (`carrierName`, `reference`, `note` — nhất quán với `AuditValuePolicy.cs` vốn coi `carrier_name` thủ công có thể chứa tên/SĐT tài xế) và `0` trường `cost`/`profit`; được lọc cứng qua `SafeCodSettlementCreatedResponse` trước khi lưu vào `platform.idempotency_keys.response_body`.
- `AuditValuePolicy("sales.cod_settlements")` chỉ allowlist có kiểm kiểu `created_by` (`Guid`), `gross_cod_vnd`/`fee_vnd`/`net_received_vnd` (`long`), `settled_at`/`created_at` (`DateTime`); mọi trường khác (`carrier_name`, `reference`, `note` và chuỗi giả mạo) trả `"[redacted]"`. `AuditSaveChangesInterceptor` bổ sung `CodSettlement` vào danh sách `OnAdd` để giữ `fee_vnd` và `created_at` trong bản ghi `create`. Cột nullable `sales.cod_settlements.note` và ánh xạ EF được giữ lại. Phiên tạo qua API ghi `NULL`, audit giữ `after: null`, và kiểm thử `AuditValuePolicyTests` xác nhận giá trị `note` có nội dung vẫn được che.

---

## 4. Changed Assets

- **Domain (`1` tạo mới):**
  - `backend/src/TeaPremium.Domain/Orders/CodSettlementCalculator.cs`
- **Application (`3` sửa):**
  - `backend/src/TeaPremium.Application/Orders/OrderContracts.cs` (`IOrderRepository.LoadManyForUpdateAsync`)
  - `backend/src/TeaPremium.Application/Payments/PaymentContracts.cs` (`ICodSettlementRepository`, `CodSettlementCreatedView`, `CodSettlementPaymentItemView`, ...)
  - `backend/src/TeaPremium.Application/Payments/PaymentUseCases.cs` (`CreateCodSettlement`, `CreateCodSettlementValidator`, `PaymentHandlers.Handle`)
- **Infrastructure (`6` sửa):**
  - `backend/src/TeaPremium.Infrastructure/Persistence/CrmSalesFinanceEntities.cs` (`[Audited]` trên `CodSettlement`)
  - `backend/src/TeaPremium.Infrastructure/Persistence/AuditSaveChangesInterceptor.cs` (`or CodSettlement` trên `OnAdd`)
  - `backend/src/TeaPremium.Infrastructure/Persistence/AuditValuePolicy.cs` (`sales.cod_settlements` fail-closed allowlist)
  - `backend/src/TeaPremium.Infrastructure/Orders/EfOrderRepository.cs` (`LoadManyForUpdateAsync` + `RehydrateOrder`)
  - `backend/src/TeaPremium.Infrastructure/Payments/EfPaymentStores.cs` (`EfCodSettlementRepository` và kiểm miền tổng đã xác nhận trước khi ép kiểu trong `EfOrderPaymentLedgerReader`)
  - `backend/src/TeaPremium.Infrastructure/Payments/PaymentsRegistration.cs` (DI `ICodSettlementRepository`)
- **API & Generated Client (`5` sửa/tái sinh):**
  - `backend/src/TeaPremium.Api/Payments/PaymentEndpoints.cs` (`POST /api/v1/admin/cod-settlements`, `SafeCodSettlementCreatedResponse`, strict `AllowDuplicateProperties = false`)
  - `backend/src/TeaPremium.Api/Payments/PaymentOpenApi.cs` (OpenAPI schema + bỏ phantom `200`, giữ duy nhất `201`)
  - `packages/api-client/openapi.json` *(tái sinh qua `./scripts/verify-linux.ps1 -Mode api -WriteBack`)*
  - `packages/api-client/src/generated/schema.ts` *(tái sinh qua `./scripts/verify-linux.ps1 -Mode api -WriteBack`)*
  - `packages/api-client/src/payments-contract.test-d.ts` (type assertions cho `POST /api/v1/admin/cod-settlements`)
- **Tests (`2` tạo mới, `2` sửa):**
  - `backend/tests/TeaPremium.UnitTests/CodSettlementCalculatorTests.cs` *(tạo mới — `4` methods / `14` cases)*
  - `backend/tests/TeaPremium.IntegrationTests/CodSettlementsApiTests.cs` *(tạo mới — 5 facts và 3 ca theory trên PostgreSQL 17)*
  - `backend/tests/TeaPremium.IntegrationTests/AuditValuePolicyTests.cs` *(bổ sung `sales.cod_settlements` allowlist/redaction/spoofed-string tests)*
  - `backend/tests/TeaPremium.IntegrationTests/OpenApiTests.cs` *(cập nhật tổng operation `137 → 138`, kiểm `POST /api/v1/admin/cod-settlements` `201` duy nhất, không có `GET`, không PII/cost/profit)*
- **Governance & Records (`1` tạo mới, `1` sửa):**
  - `docs/decisions/ADR-P2-01-phase2-contracts.md` *(cập nhật đợt 7 `P2-09` `OWNER_APPROVED 2026-11-27` và ghi nhận `P2-12` đã merge PR `#57` `8e14cdf`; giữ nguyên mọi mục chưa duyệt)*
  - `docs/plans/p2-09-implementation.md` *(tạo mới — hồ sơ hiện tại)*

---

## 5. Migration / Recovery

- **Migration:** `none` (`0` migration mới; tái sử dụng nguyên trạng bảng `sales.cod_settlements`, `sales.payments`, `sales.orders`, `sales.shipments` và grants `tp_app`/`tp_readonly` từ `P2-01` / `P2-07`, không sửa migration lịch sử, `HasPendingModelChanges() == false`).
- **Recovery:** Không thay đổi DDL nên có thể rollback mã nguồn bình thường; mọi chứng từ đối soát đã commit tuân thủ bất biến kế toán (`sales.payments` không xóa cứng, không void sau khi gắn `cod_settlement_id`).

---

## 6. Pre-Freeze Evidence

### 6.1 Ma trận kịch bản kiểm thử

| Nhóm kiểm thử | Kịch bản chính | Test |
|---|---|---|
| Happy path `AC-P2-07` | 3 đơn COD giao thành công → `awaiting_settlement` → đối soát phí `15.000`, `paymentIds` thứ tự bất kỳ, `carrierName` có khoảng trắng/chữ thường, `settledAt` offset `+07:00` → `201 Created`, `net = gross - 15.000`, `payments.amount_vnd` giữ nguyên, `status = confirmed`, `received_at = settledAt`, `confirmed_at = now`, `cod_settlement_id` gắn đúng, đơn `paid` + `updated_at = now`, `shipments.shipping_cost_vnd`/`return_cost_vnd` giữ nguyên (`BR-FIN-02`), biến mất khỏi `GET awaiting?type=cod`, không void được (`409 payment_settled_cod`), audit đủ 3 bảng | `CodSettlementsApiTests.AcP207BrPay05SettleThreeDeliveredCodOrdersWithFeeUpdatesPaymentsOrdersAuditAndBlocksVoid` |
| Biên số học & hỗn hợp | `feeVnd == 0`, `feeVnd == gross` (`net = 0`), `feeVnd > gross` (`422 fee_exceeds_gross_cod`), đơn COD có đặt cọc chuyển khoản trước (`partially_paid → paid`), nhiều payment COD trên cùng 1 đơn; kiểm tràn `long`, `CarrierNamesMatch` (ASCII + tiếng Việt + trim), biên `ValidateSettledAt` | `CodSettlementCalculatorTests` (`4` methods / `14` cases), `CodSettlementsApiTests.BrPay05BoundaryFeesPartialBankDepositAndMultipleCodPaymentsOnSameOrder` |
| Biên tổng đã xác nhận | Đúng `long.MaxValue` trên một đơn, cùng lô có đơn khác hợp lệ → `201`; hai khoản COD cùng đơn chỉ vượt miền khi cộng gộp và ledger sẵn có vượt miền → `422 confirmed_payment_total_out_of_range`. Giữ nguyên khoản thu, đơn và audit. Giao dịch lỗi không lưu khóa idempotency | `CodSettlementsApiTests.BrPay05ValidatesProjectedConfirmedTotalPerOrder` |
| Validation & Rollback nguyên tử | `feeVnd < 0`, `paymentIds` rỗng/trùng/`Guid.Empty`/`> 100`, thuộc tính thừa (`grossCodVnd`, `note`), trùng key JSON, `settledAt` thiếu offset, `feeVnd` chuỗi → `400`; thiếu ID → `404`; non-COD → `422 payment_not_cod`; đã đối soát → `409 payment_already_settled`; đã void / đã confirmed → `409 payment_not_awaiting_settlement`; đơn backfill → `422 backfilled_order_immutable`; đơn chưa giao → `422 order_not_delivered`; lệch hãng & trộn 2 hãng rollback `0` dòng (`422 carrier_mismatch`); `settledAt > now` (`422 settled_at_in_future`); `settledAt < order.delivered_at` và `< shipment.delivered_at` (`422 settled_at_before_delivery`); ưu tiên vận đơn `order/delivered` mới nhất bỏ qua `failed`/`replacement` | `CodSettlementsApiTests.BrPay05ValidationCarrierMismatchTimestampConsistencyAndAtomicRollback` |
| Quyền, Bảo mật, Idempotency & PII | Plain HTTP (`400 https_required`), anonymous (`401`), thiếu CSRF (`400 csrf_invalid`), `text/plain` (`415`), `content` (`403`), `sales` & `owner` (`201`), `GET /api/v1/admin/cod-settlements` không tồn tại (`405`), thiếu/sai `Idempotency-Key` (`400`), replay `201` khớp từng byte, reuse khác body (`409 idempotency_key_reused`), `0` PII trong HTTP response / `idempotency_keys.response_body` (đã giải mã Base64) / `audit_logs.changes` | `CodSettlementsApiTests.BrPay05AuthorizationCsrfIdempotencyReplayAndZeroPiiInIdempotencyAndAudit`, `AuditValuePolicyTests` |
| Concurrency thật trên PG17 | 2 request đồng thời giao thoa ngược thứ tự `[p1,p2,p3]` vs `[p4,p3,p2,p1]`, 6 worker đồng thời `[pA,pB]` vs `[pB,pA]`, và đua đồng thời `POST cod-settlements` vs `POST payments/{id}/void` → đúng 1 thắng, còn lại `409`, `0` deadlock `40P01`, `0` HTTP `500`, bất biến DB nguyên vẹn | `CodSettlementsApiTests.BrPay05ConcurrentOverlappingOppositeOrderSettlementsAndVoidRaceZeroDeadlocks` |
| Hợp đồng OpenAPI & Kiến trúc | Tổng operation `137 → 138`, chỉ `POST` `201` (không `GET`, không phantom `200`), `Idempotency-Key` bắt buộc, request có đúng 5 trường với `reference` tùy chọn và `additionalProperties: false`, `0` PII/cost/profit trong response; `NoDirectClockRule`, layer dependency, `CrmModuleBoundaryRule` | `OpenApiTests`, `CompiledArchitectureTests`, `packages/api-client/src/payments-contract.test-d.ts` |

### 6.2 Kiểm chứng trước freeze

- Sinh và xác minh SHA-256 hợp đồng OpenAPI/TypeScript: `./scripts/verify-linux.ps1 -Mode api -WriteBack` → `RESULT=PASS` (`coverage=API`, `exit_code=0`, log `artifacts/verify-linux/20261127-161519-280-api/verify.log`).
- Chạy kiểm thử có lọc trong quá trình phát triển (`-Mode backend -Filter ...`) → lần 1 gặp 2 lỗi ở test helper (`jsonb` predicate & thời gian cookie phiên trên `AdjustableClock`, log `artifacts/verify-linux/20261127-161652-657-backend/verify.log`), đã sửa và chạy lại đạt `RESULT=FOCUSED_PASS` (`coverage=FOCUSED_BACKEND`, `exit_code=0`, log `artifacts/verify-linux/20261127-161946-496-backend/verify.log`).
- Remediation finding [P2] đối chiếu hợp đồng tại `05-api.md:194`. Lượt RED đầu dừng ở `CA1861` trong assertion OpenAPI (`exit_code=1`, log `artifacts/verify-linux/20261130-151113-924-backend/verify.log`). Sau khi sửa assertion, chạy trên mã production đã review cho kết quả `RESULT=FAIL`, `coverage=NONE`, `manifest_sha256=NONE`, `exit_code=1` với đúng 2 test thất bại. Schema cũ còn `note` và HTTP nhận `note` trả `201` thay vì `400` (log `artifacts/verify-linux/20261130-151338-375-backend/verify.log`).
- Tái sinh hợp đồng sau remediation bằng `./scripts/verify-linux.ps1 -Mode api -WriteBack` đạt `RESULT=PASS`, `coverage=API`, `manifest_sha256=NONE`, `exit_code=0` (log `artifacts/verify-linux/20261130-151225-411-api/verify.log`). Đối chiếu cả hai artifact sinh tự động với bản đã review xác nhận thay đổi duy nhất là bỏ `CreateCodSettlementRequest.note`.
- Remediation finding [P1] về miền tổng đã xác nhận. RED `-Mode backend -Filter 'FullyQualifiedName~BrPay05ValidatesProjectedConfirmedTotalPerOrder'` có 1 test đạt tại biên và 2 test nhận `500` khi vượt miền (`RESULT=FAIL`, `coverage=NONE`, `manifest_sha256=NONE`, `exit_code=1`, log `artifacts/verify-linux/20261130-161732-854-backend/verify.log`).
- GREEN `-Mode backend -Filter 'FullyQualifiedName~CodSettlementsApiTests|FullyQualifiedName~CodSettlementCalculatorTests|FullyQualifiedName~PaymentRecordingAndIdempotencyTests|FullyQualifiedName~OpenApiTests.StoreCatalogPublishesExactlyElevenReadOperations'` đạt 34 test gồm 14 unit và 20 integration, cả 3 ca biên mới và kiểm tra hợp đồng 5 trường đều đạt. `RESULT=FOCUSED_PASS`, `coverage=FOCUSED_BACKEND`, `manifest_sha256=NONE`, `exit_code=0`. `check:api` xác nhận artifact hiện hành (log `artifacts/verify-linux/20261130-161852-753-backend/verify.log`).
- Lượt kiểm chứng cuối gắn `candidate.manifest` (`./scripts/verify-linux.ps1 -Mode full -Manifest artifacts/p2-09/candidate.manifest`) được thực hiện **sau khi đóng băng** và ghi nhận cùng `manifest_sha256` trong Unified Handoff Report.

---

## 7. Known Limitations, Residual Risks & Follow-ups

- **Giới hạn đã biết:**
  - Số lượng `paymentIds` mỗi phiên đối soát được chặn ở `1..100` (khớp kích thước trang tối đa `pageSize = 100` của `GET /api/v1/admin/payments/awaiting?type=cod` và bảo đảm response lưu trong `platform.idempotency_keys` luôn nhỏ hơn đáng kể ngưỡng `64 KiB`).
  - `GET /api/v1/admin/cod-settlements` chưa mở theo `ASSUMPTION-P209-02 = A`; nếu `P2-15` hoặc `P4-02` cần màn hình tra cứu lịch sử phiên đối soát COD, cần phê duyệt đặc tả/route riêng.
- **Rà soát luồng ghi dùng chung:** `RecordOrderPayment` vẫn cộng `checked long` sau khi chèn khoản thu. Khi tổng hiện có hợp lệ và phần tăng làm vượt miền, transaction rollback nhưng luồng chưa có phản hồi nghiệp vụ có kiểm soát. Đây là vấn đề phạm vi P2-07 được ghi nhận qua đọc mã. `VoidPayment` giảm hoặc giữ nguyên tổng đã xác nhận, `CreateOrderRefund` áp trần theo tiền thực thu và hook giao hàng chỉ tạo COD ở trạng thái `awaiting_settlement`.
- **Hạng mục ngoài phạm vi kiểm chứng cục bộ (`NOT_RUN` tại G3):** GitHub Actions CI (`4` jobs) và `Docker regression builds` (`Dockerfile.api`, `Dockerfile.web`) chỉ chạy trên GitHub Actions sau khi Independent G4 PASS và Owner cho phép publish.
- **Bàn giao cho các task kế tiếp:**
  - **`P2-15` (Admin UI Đơn hàng & Đối soát COD):** Đọc danh sách chờ qua `GET /api/v1/admin/payments/awaiting?type=cod&carrier=`, gửi lô tối đa `100` `paymentIds` tới `POST /api/v1/admin/cod-settlements` kèm `Idempotency-Key` (UUID v4/v7) và `X-CSRF-TOKEN`, gửi đúng hợp đồng 5 trường (`carrierName`, `reference?`, `settledAt`, `paymentIds[]`, `feeVnd`).
  - **`P4-02` (Báo cáo P&L & Cashflow):** Đọc `sales.cod_settlements.fee_vnd` theo `settled_at` cho chi phí vận hành `F` (`BR-FIN-02`) và `sales.cod_settlements.net_received_vnd` theo `settled_at` cho dòng tiền vào COD (`BR-FIN-04`), không cộng đúp vào `sales.shipments.shipping_cost_vnd`.
