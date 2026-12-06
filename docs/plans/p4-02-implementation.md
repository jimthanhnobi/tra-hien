# Immutable Implementation Record — P4-02

## P4-02: Báo cáo Lãi / Lỗ (`GET /api/v1/admin/reports/pnl`) & Shared Finance Core

- **Tier:** `A` (theo A01: tổng hợp tiền/giá vốn/lãi lỗ toàn hệ thống `BR-FIN-01..03`, tách hoàn kho `GAP-P4-01`, phân quyền kép fail-closed `finance.read` + `costs.read`, snapshot đọc `RepeatableRead`, và spec amendment `docs/spec/04-business-rules.md` + `docs/spec/05-api.md`; làn G4 mục tiêu `A2` — 0 DB migration, 0 gói NuGet/npm mới, không chạm danh sách leo thang trong `scripts/verify-evidence-audit.ps1`).
- **Approved BASE & Context:** `origin/main` SHA `a1d8f5d6e9250e28873db82b26ff00373f3a89f5`, branch `feature/p4-02-pnl-report`, worktree `D:\tra-hien-p4-02`.
- **Scope / Out of scope:**
  - **Trong phạm vi (`P4-02`):**
    1. **Endpoint `GET /api/v1/admin/reports/pnl?from=&to=&includeBackfilled=` (`GAP-P4-07/08`):**
       - Yêu cầu đồng thời cả hai quyền `finance.read` + `costs.read` (fail-closed) cùng `AdminSecurity.Ready` và `Cache-Control: no-store`.
       - Tái sử dụng trực tiếp `FinancePeriodRange.TryParse(...)` từ `P4-01` (quy ước nửa mở `[FromDate, ToDate)` / `[FromUtc, ToUtc)` theo lịch Việt Nam `Asia/Ho_Chi_Minh`, mặc định tháng VN hiện tại, tối đa 5 năm; không viết trùng helper mới).
       - Mặc định `includeBackfilled = false` (loại đơn backfill theo `BR-ORD-09` / `BR-FIN-01`).
    2. **Shared Finance Core dùng chung cho `P4-02..P4-05`:**
       - `FinanceQueryPredicates`: mở snapshot đọc `IsolationLevel.RepeatableRead` + `SET TRANSACTION READ ONLY`; cung cấp bộ lọc dùng chung `RecognizedOrders` (`BR-FIN-01`), `CommercialRefunds` (`O3b`: `kind IN ('return', 'adjustment')`, `amount_vnd` đã gồm `shipping_amount_vnd`, parity 100% với `EfDashboardQueries.cs`), `NonCancelledShipmentsInPeriod`, và `ExpensesInPeriod`.
       - `PnlCalculator`: tính đầy đủ 14 dòng `R1, S, RF, NR, C1, C2, COGS, GP, F, CM1, M, CM2, X, NP` cùng `EvaluateCompleteness` hoàn toàn bằng số học nguyên `checked long` có dấu (tuyệt đối không dùng `Money`, không clamp `< 0` cho `COGS`, `F`, `NR`, `GP`, `CM1`, `CM2`, `NP`).
       - `IFinanceCompletenessQuery` / `EfFinanceCompletenessQuery`: tái sử dụng được cả bên trong snapshot transaction đang mở lẫn gọi độc lập, trả đủ 5 bộ đếm lõi `BR-FIN-03` theo kỳ (`missingOrderLineCostCount`, `missingMovementCostCount`, `missingShippingCostCount` với `shipment != cancelled`, `unsettledCodOrdersCount`, `staleShippingOrdersCount` > 10 ngày từ `shipped_at` & `placed_at < toUtc`) kèm chỉ số bổ trợ `unreturnedFailedShipmentsCount` (`G16`); bất kỳ bộ đếm lõi `> 0` bật `isComplete = false` và cảnh báo `"Lãi chưa chính xác"`.
    3. **Tách `return_restock` qua `ReturnInventoryMarkers` (`Owner-approved Option A — GAP-P4-01`):**
       - Bổ sung hằng `ReturnInventoryMarkers.ReceiveGoodsPrefix = "return_receive_goods:"`.
       - Với `inventory.stock_movements` có `movement_type = 'return_restock'` và `ref_type = 'return'`: **chỉ** `return_receive_goods:*` vào `C2` (giảm giá vốn); `replacement_returned:*` giảm trừ ngược vào `F` (đảo `replacement_out`), tuyệt đối không lọt vào `C2`; hoàn kho giao thất bại (`ref_type = 'order'`, `G16`) không lọt vào cả `C2` lẫn `F`.
    4. **Spec Amendment & Hợp đồng API:**
       - Amend 1 dòng `BR-FIN-02` tại `docs/spec/04-business-rules.md` theo `Owner-approved Option A (GAP-P4-01)`.
       - Làm rõ dòng `admin/reports/pnl` và ghi chú §4.8 tại `docs/spec/05-api.md` theo `Owner-approved Option A (GAP-P4-01/07/08)`.
       - Tái sinh `packages/api-client/openapi.json` và `packages/api-client/src/generated/schema.ts` qua `./scripts/verify-linux.ps1 -Mode api -WriteBack`.
  - **Ngoài phạm vi (thuộc các task sau):**
    - Báo cáo kênh/nguồn và dòng tiền (`P4-03`), báo cáo sản phẩm/hàng tồn lâu/khách (`P4-04`), xuất doanh thu Excel (`P4-05`), Admin UI báo cáo & chi phí (`P4-06`).
- **Readiness & Decision References:**
  - Audited Full G1 spec SHA: `cadce575597738bf40ad7c45689482de5a5fbc3d` (`docs/analysis/spec-inventory.md`).
  - Dependencies đã merge tại BASE `a1d8f5d6e9250e28873db82b26ff00373f3a89f5`: `P4-01` (`FinancePeriodRange`, `ExpenseRules`, `FinanceOpenApi`, `FinanceRegistration`), `P2-16` (`EfDashboardQueries` parity baseline), `P2-10` (`ReturnInventoryMarkers`), `P2-08` (`G16` `ref_type='order'` failed shipment restock), `P2-07` (`O3b` refund classification).
  - Trạng thái quyết định tham chiếu:
    - `Phase 4 Decisions — Option A (GAP-P4-01, GAP-P4-07, GAP-P4-08)` và Spec Amendment `docs/spec/04-business-rules.md` (`BR-FIN-02`) + `docs/spec/05-api.md` (§4.8): `OWNER_APPROVED` (2026-12-06 — 0 DB migration, 0 gói mới, làn G4 `A2`).
- **Requirements & Spec Traceability:**
  - `docs/spec/07-roadmap.md` (`P4-02`, `AC-P4-01`, `AC-P4-02`, `AC-P4-04`) & `docs/spec/04-business-rules.md` (`BR-FIN-01`, `BR-FIN-02`, `BR-FIN-03`, `BR-SHP-05`, `BR-ORD-09`, `O3b`, `G16`) -> `PnlCalculator.cs`, `FinanceReportContracts.cs`, `FinanceQueryPredicates.cs`, `EfFinanceCompletenessQuery.cs`, `EfPnlReportQuery.cs`, `FinanceReportEndpoints.cs`, `PnlCalculatorTests.cs`, `P402PnlReportApiTests.cs`.
  - `docs/spec/05-api.md` §4.8 (`Owner-approved Option A (GAP-P4-01/07/08)`) -> `FinanceReportEndpoints.cs`, `FinanceOpenApi.cs`, `OpenApiCoreContractTests.cs`, `OpenApiReportsContractTests.cs`, `packages/api-client/openapi.json`, `packages/api-client/src/generated/schema.ts`.
- **Design Decisions & Shared Contracts:**
  - **Read-only RepeatableRead snapshot:** `FinanceQueryPredicates.BeginReadOnlySnapshotAsync` mở `IsolationLevel.RepeatableRead` kèm `SET TRANSACTION READ ONLY` để toàn bộ phép tổng hợp P&L và 6 bộ đếm completeness đọc trên đúng một snapshot nhất quán duy nhất, không bao giờ xảy ra torn read giữa các bảng.
  - **Kế thừa trực tiếp nền `P4-01` & chia sẻ cho `P4-03..P4-05`:** Tái sử dụng 100% `FinancePeriodRange.cs`; tách riêng `FinanceQueryPredicates`, `PnlCalculator`, `IFinanceCompletenessQuery`/`EfFinanceCompletenessQuery` và `FinanceReportEndpoints.MapFinanceReports` để các task Wave 1 (`P4-03`) và Wave 2 (`P4-04/P4-05`) dùng lại trực tiếp không lặp logic.
  - **Không clamp `< 0` và kiểm tràn `checked long`:** Toàn bộ `PnlCalculator` dùng khối `checked` trên `long` có dấu; phản hồi API tách thêm `operatingCostBreakdown` giúp kiểm toán trực tiếp từng thành phần của `F` (`shipmentShippingCostVnd`, `shipmentReturnCostVnd`, `codSettlementFeesVnd`, `replacementOutCostVnd`, `replacementReturnedCostVnd`, `damageMovementCostVnd`, `adjustmentStocktakeNetCostVnd`, `operatingExpensesVnd`) và không chứa bất kỳ trường PII nào.
- **Changed Assets:**
  - Spec Amendments: `docs/spec/04-business-rules.md` (`BR-FIN-02`, `GAP-P4-01`), `docs/spec/05-api.md` (§4.8, `GAP-P4-01/07/08`).
  - Domain: `backend/src/TeaPremium.Domain/Finance/PnlCalculator.cs`.
  - Application: `backend/src/TeaPremium.Application/Orders/ReturnContracts.cs`, `backend/src/TeaPremium.Application/Finance/FinanceReportContracts.cs`.
  - Infrastructure: `backend/src/TeaPremium.Infrastructure/Finance/FinanceQueryPredicates.cs`, `EfFinanceCompletenessQuery.cs`, `EfPnlReportQuery.cs`, `FinanceRegistration.cs`.
  - API: `backend/src/TeaPremium.Api/Finance/FinanceReportEndpoints.cs`, `FinanceOpenApi.cs`, `Program.cs`.
  - Generated API Contracts: `packages/api-client/openapi.json`, `packages/api-client/src/generated/schema.ts`.
  - Tests: `backend/tests/TeaPremium.UnitTests/Finance/PnlCalculatorTests.cs`, `backend/tests/TeaPremium.IntegrationTests/P402PnlReportApiTests.cs`, `OpenApiCoreContractTests.cs`, `OpenApiReportsContractTests.cs`.
  - Record: `docs/plans/p4-02-implementation.md`.
- **Migration / Recovery:** `none` (0 DB migration; không thay đổi schema hay `AppDbContextModelSnapshot.cs`, đã xác nhận `HasPendingModelChanges() == false`).
- **Pre-Freeze Evidence:**
  - **Ma trận kiểm thử:**
    - Unit (`PnlCalculatorTests`, 10 ca): khớp bảng tính tay 14 dòng (`R1..NP`), bảo toàn giá trị âm không clamp (`COGS < 0`, `F < 0`, `NR < 0`), tràn `checked long` ném `OverflowException`, dấu movement vào `F` và `C2`, ma trận đánh giá `EvaluateCompleteness` (từng bộ đếm lõi bật `"Lãi chưa chính xác"`, chỉ số bổ trợ `G16` không làm sai `isComplete`).
    - PG17 Integration (`P402PnlReportApiTests`, 4 ca):
      - `TransportAndFailClosedAuthRequireBothFinanceReadAndCostsRead`: HTTP 400, anonymous 401, `sales`/`content` 403, kiểm cô lập từng quyền (`finance.read` thiếu `costs.read` -> 403, `costs.read` thiếu `finance.read` -> 403, đủ cả 2 -> 200 + `no-store`), validation query params, `HasPendingModelChanges() == false`.
      - `NovemberFixtureMatchesHandComputedSpreadsheetVietnamBoundaryGapP401AndDashboardParity`: fixture tháng 11 khớp 100% bảng tính tay `AC-P4-01`, ranh giới giờ VN `31/10 23:30 VN` (`AC-P4-02`), tách `return_receive_goods:*` vào `C2` vs `replacement_returned:*` giảm trừ vào `F` (`GAP-P4-01`) + chặn wildcard `_` (`returnXreceiveXgoods:*`), loại `ref_type='order'` (`G16`), `includeBackfilled=false/true`, và parity 100% với `GET /api/v1/admin/dashboard`.
      - `NegativeCogsAndNegativeOperatingCostArePreservedWithoutClamping`: kiểm chứng trực tiếp trên PG17 kỳ đơn lẻ có `COGS = -600_000` và `F = -330_000` được bảo toàn nguyên vẹn.
      - `CompletenessFlagsEveryCoreConditionAndSupplementaryG16Warning`: kiểm đủ 5 bộ đếm lõi `BR-FIN-03` + `AC-P4-04` (`"Lãi chưa chính xác"`), biên chính xác 10 ngày cho `staleShippingOrdersCount` & `placed_at < toUtc`, loại shipment `cancelled` và movement `sale`, kèm chỉ số bổ trợ `unreturnedFailedShipmentsCount` (`G16`).
    - OpenAPI (`OpenApiCoreContractTests`, `OpenApiReportsContractTests`): xác nhận 239 operations, schema `PnlReportView` / `PnlOperatingCostBreakdownView` / `FinanceCompletenessView` dùng kiểu `integer` thuần, `warningMessage` nullable string và 0 trường PII.
  - **Kiểm chứng trước freeze:** `dotnet build -warnaserror`, `dotnet format whitespace --verify-no-changes`, `./scripts/verify-linux.ps1 -Mode api -WriteBack` (`RESULT=PASS`), `validate_docs` (0 lỗi), và focused PG17 backend tests (`10` unit + `13` integration/OpenAPI pass). Lượt kiểm chứng toàn phần gắn manifest (`-Mode full -Manifest artifacts/p4-02/candidate.manifest`) được ghi nhận tại báo cáo bàn giao và `artifacts/verify-linux/`.
- **Known Limitations, Residual Risks & Follow-ups:**
  - Báo cáo theo kênh/nguồn (`P4-03`), dòng tiền (`P4-03`), sản phẩm/tồn lâu/khách (`P4-04`), xuất Excel (`P4-05`), và giao diện Admin (`P4-06`) sẽ tái sử dụng trực tiếp Shared Finance Core này.
  - GitHub Actions CI và Docker regression builds sẽ được kiểm chứng đầy đủ ở bước publish PR.
