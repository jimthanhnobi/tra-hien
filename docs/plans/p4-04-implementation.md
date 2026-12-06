# Immutable Implementation Record — P4-04

## P4-04: Báo cáo Sản phẩm, Hàng tồn lâu & Khách hàng (`BR-FIN-06/07`)

- **Tier:** `A` (theo A01: tổng hợp doanh thu/giá vốn/lãi gộp theo sản phẩm/loại/chất liệu/nghệ nhân và định giá tồn kho giam vốn `BR-FIN-07`, phân tích khách mới/quay lại/tỷ lệ mua lại/AOV `BR-FIN-06` + `BR-RET-04` nghiêm ngặt 0 PII, phân quyền RBAC fail-closed khác biệt giữa ba endpoint `GAP-P4-07`, snapshot đọc `RepeatableRead`, và spec amendment `docs/spec/04-business-rules.md` + `docs/spec/05-api.md`; làn G4 mục tiêu `A2` — 0 DB migration, 0 gói NuGet/npm mới, không chạm danh sách leo thang trong `scripts/verify-evidence-audit.ps1`).
- **Approved BASE & Context:** `origin/main` SHA `934714510ea60051ee6f4996c251ed3f3e99fc6b`, branch `feature/p4-04-products-slowstock-customers`, worktree `D:\tra-hien-p4-04`.
- **Scope / Out of scope:**
  - **Trong phạm vi (`P4-04`):**
    1. **Endpoint `GET /api/v1/admin/reports/products?from=&to=&groupBy=product|type|material|artisan&sortBy=revenue|quantity|profit&includeBackfilled=&page=&pageSize=` (`BR-FIN-07`, `FR-FIN-05`, `GAP-P4-03/07/08/09`):**
       - Yêu cầu đồng thời `finance.read` + `costs.read` (fail-closed) cùng `AdminSecurity.Ready` và `Cache-Control: no-store`; 0 PII.
       - Tái sử dụng trực tiếp Shared Finance Core (`FinancePeriodRange.TryParse`, `FinanceQueryPredicates.BeginReadOnlySnapshotAsync`, `FinanceQueryPredicates.RecognizedOrders`, `IFinanceCompletenessQuery` trong cùng snapshot đọc `IsolationLevel.RepeatableRead` + `SET TRANSACTION READ ONLY`).
       - Phân bổ `order.discount_vnd` theo phương pháp **Largest Remainder** dùng tích trung gian `Int128` với tie-break xác định theo UUID chuẩn `order_lines.id ASC` (khớp thứ tự `uuid` của PostgreSQL), bảo đảm tuyệt đối `Σ line_R1 == P&L.R1` và `Σ line_C1 == P&L.C1`.
       - Số học nguyên `checked long` có dấu (tuyệt đối không dùng `Money`, không clamp `< 0` cho `line_GP = line_R1 - line_C1`, kèm `metricDefinitionNote` ghi rõ là chỉ số cấp dòng chưa trừ `S`/`RF`/`C2`/`F`/`M`/`X`).
       - `LEFT JOIN` `catalog.materials` và `catalog.artisans` gom `NULL` vào nhóm xác định `("unclassified", "Chưa phân loại")` để cả 4 chiều `groupBy` (`product|type|material|artisan`) đối soát 100% với nhau và với `P&L.R1`/`C1`; hỗ trợ phân trang `page` (`1..1000000`) & `pageSize` (`1..100`, mặc định `50`) với `totals` luôn phản ánh toàn kỳ.
       - Trả đầy đủ khối `completeness` (`BR-FIN-03` + `G16`).
    2. **Endpoint `GET /api/v1/admin/reports/slow-stock?days=90&page=&pageSize=` (`BR-FIN-07`, `FR-FIN-05`, `GAP-P4-03/07/09`):**
       - Yêu cầu đồng thời `finance.read` + `costs.read` (fail-closed) cùng `AdminSecurity.Ready` và `Cache-Control: no-store`; 0 PII; chạy trong snapshot đọc `IsolationLevel.RepeatableRead` + `SET TRANSACTION READ ONLY`.
       - Validate tham số `days` mặc định `90` trong biên `1..3650`, `page` (`1..1000000`), `pageSize` (`1..100`, mặc định `50`).
       - Lọc `stock_levels.on_hand > 0` và `COALESCE(last_sale_at, last_inbound_at, variant.created_at) <= cutoff(days)` (`last_sale_at` = `MAX(occurred_at)` của `sale`, `last_inbound_at` = `MAX(occurred_at)` của `receipt`/`opening` nhằm tránh báo nhầm hàng mới nhập; giữ nguyên cả variant `status = 'inactive'` nếu còn tồn kho giam vốn).
       - Tính `inventoryValueVnd` trên từng biến thể và toàn danh sách tồn lâu (`checked long`), đồng thời theo dõi `missingAvgCostCount` + `hasIncompleteValuation` + `warningMessage`.
    3. **Endpoint `GET /api/v1/admin/reports/customers?from=&to=&includeBackfilled=` (`BR-FIN-06`, `FR-FIN-06`, `GAP-P4-03/07/08/09`):**
       - Chỉ yêu cầu `finance.read` (fail-closed, **không** yêu cầu `costs.read`), `AdminSecurity.Ready`, `Cache-Control: no-store`, **tuyệt đối 0 PII** và **0 trường giá vốn/lãi gộp**.
       - Chạy trong snapshot đọc `IsolationLevel.RepeatableRead` + `SET TRANSACTION READ ONLY`, tái sử dụng `FinancePeriodRange.TryParse` và `CustomerOrderStatsCalculator.Evaluate` cho đúng quy tắc `BR-RET-04`.
       - Phân hoạch loại trừ lẫn nhau trên tập khách có đơn ghi nhận trong kỳ (`BR-FIN-01`): `returning` = `had_legacy_purchase = true` hoặc có `>= 1` đơn `delivered` hợp lệ (`BR-RET-04`, bao gồm cả đơn `is_backfilled = true`) nghiêm ngặt trước `fromUtc`; `new` = phần bù còn lại → luôn bảo đảm `new + returning == activeCustomers` (và tổng đơn/doanh thu `R1` hai nhóm khớp 100% `P&L`).
       - Tính `repeatPurchaseRatePercent` (khách có `>= 2` lượt mua hợp lệ đến `< toUtc`, tính `had_legacy_purchase = true` là `1`, trên khách chưa gộp có `>= 1` lượt mua hợp lệ, làm tròn half-up 2 chữ số thập phân) và `averageOrderValueVnd = round_half_up(R1 / deliveredOrdersCount)`.
    4. **Spec Amendment & Hợp đồng API:**
       - Làm rõ `BR-FIN-06` và `BR-FIN-07` tại `docs/spec/04-business-rules.md` ghi rõ căn cứ `Owner-approved Option A — GAP-P4-03/07/08/09`.
       - Cập nhật bảng §4.8 và bổ sung ghi chú `P4-04` tại `docs/spec/05-api.md` theo `Owner-approved Option A — GAP-P4-03/07/08/09`.
       - Tái sinh `packages/api-client/openapi.json` và `packages/api-client/src/generated/schema.ts` qua `./scripts/verify-linux.ps1 -Mode api -WriteBack`.
  - **Ngoài phạm vi (thuộc các task sau của Wave 2):**
    - Xuất doanh thu tháng/năm Excel (`P4-05`), Admin UI báo cáo & chi phí (`P4-06`).
- **Readiness & Decision References:**
  - Audited Full G1 spec SHA: `cadce575597738bf40ad7c45689482de5a5fbc3d` (`docs/analysis/spec-inventory.md`).
  - Dependencies đã merge tại BASE `934714510ea60051ee6f4996c251ed3f3e99fc6b`: Wave 1 (`P4-01`, `P4-02`, `P4-03` — Shared Finance Core gồm `FinancePeriodRange`, `FinanceQueryPredicates`, `EfFinanceCompletenessQuery`, `PnlCalculator`, `FinanceReportEndpoints`, `FinanceOpenApi`) và `CustomerOrderStatsCalculator` (`BR-RET-04` / `O3b`).
  - Trạng thái quyết định tham chiếu:
    - `Phase 4 Decisions — Option A (GAP-P4-03, GAP-P4-07, GAP-P4-08, GAP-P4-09)` và Spec Amendment `docs/spec/04-business-rules.md` (`BR-FIN-06`, `BR-FIN-07`) + `docs/spec/05-api.md` (§4.8): `OWNER_APPROVED` (2026-12-06 — 0 DB migration, 0 gói mới, làn G4 `A2`).
- **Requirements & Spec Traceability:**
  - `docs/spec/07-roadmap.md` (`P4-04`), `docs/spec/01-requirements.md` (`FR-FIN-05`, `FR-FIN-06`, `NFR-04`, `NFR-09`) & `docs/spec/04-business-rules.md` (`BR-FIN-01`, `BR-FIN-03`, `BR-FIN-06`, `BR-FIN-07`, `BR-RET-04`, `O3b`, `G16`) -> `ProductSlowStockCustomerCalculators.cs`, `FinanceReportContracts.cs`, `EfProductReportQuery.cs`, `EfSlowStockReportQuery.cs`, `EfCustomerReportQuery.cs`, `FinanceReportEndpoints.cs`, `ProductSlowStockCustomerCalculatorTests.cs`, `P404ProductsSlowStockCustomersApiTests.cs`.
  - `docs/spec/05-api.md` §4.8 (`Owner-approved Option A — GAP-P4-03/07/08/09`) -> `FinanceReportEndpoints.cs`, `FinanceOpenApi.cs`, `OpenApiCoreContractTests.cs`, `OpenApiReportsContractTests.cs`, `packages/api-client/openapi.json`, `packages/api-client/src/generated/schema.ts`.
- **Design Decisions & Shared Contracts:**
  - **Largest Remainder với `Int128` + canonical UUID `order_lines.id ASC`:** Tránh hoàn toàn tràn số trung gian (`discount * line_total`) với mệnh giá VND lớn và bảo đảm thứ tự tie-break đồng nhất 100% với `ORDER BY order_lines.id ASC` của PostgreSQL; không làm tròn sớm, tổng phân bổ khớp từng đồng `P&L.R1`.
  - **Tái sử dụng trực tiếp `CustomerOrderStatsCalculator.Evaluate` cho `BR-RET-04`:** Chỉ nạp `order_lines` và `refunds` cho các đơn `delivered` thực sự có phiếu đổi trả `resolved + refund` (thay vì quét toàn bảng), vừa bảo đảm 100% tương đương quy tắc `BR-RET-04` / `O3b`, vừa tối ưu hiệu năng truy vấn theo `NFR-01`, đồng thời không truy vấn bất kỳ cột PII nào.
  - **Tách quyền & hợp đồng OpenAPI chặt (`GAP-P4-07/09`):** `/products` và `/slow-stock` yêu cầu đồng thời `finance.read` + `costs.read`; `/customers` chỉ yêu cầu `finance.read` và kiểm thử OpenAPI khẳng định 0 trường `cost`/`profit`/`cogs` và 0 PII.
- **Changed Assets:**
  - Spec Amendments: `docs/spec/04-business-rules.md` (`BR-FIN-06`, `BR-FIN-07`), `docs/spec/05-api.md` (§4.8).
  - Domain: `backend/src/TeaPremium.Domain/Finance/ProductSlowStockCustomerCalculators.cs`.
  - Application: `backend/src/TeaPremium.Application/Finance/FinanceReportContracts.cs`.
  - Infrastructure: `backend/src/TeaPremium.Infrastructure/Finance/EfProductReportQuery.cs`, `EfSlowStockReportQuery.cs`, `EfCustomerReportQuery.cs`, `FinanceRegistration.cs`.
  - API: `backend/src/TeaPremium.Api/Finance/FinanceReportEndpoints.cs`, `FinanceOpenApi.cs`.
  - Generated API Contracts: `packages/api-client/openapi.json`, `packages/api-client/src/generated/schema.ts`.
  - Tests: `backend/tests/TeaPremium.UnitTests/Finance/ProductSlowStockCustomerCalculatorTests.cs`, `backend/tests/TeaPremium.IntegrationTests/P404ProductsSlowStockCustomersApiTests.cs`, `backend/tests/TeaPremium.IntegrationTests/OpenApi/OpenApiCoreContractTests.cs`, `backend/tests/TeaPremium.IntegrationTests/OpenApi/OpenApiReportsContractTests.cs`.
  - Record: `docs/plans/p4-04-implementation.md`.
- **Migration / Recovery:** `none` (0 DB migration; không thay đổi schema hay `AppDbContextModelSnapshot.cs`, đã xác nhận `HasPendingModelChanges() == false`).
- **Pre-Freeze Evidence:**
  - **Ma trận kiểm thử:**
    - Unit (`ProductSlowStockCustomerCalculatorTests`, 5 ca): Largest Remainder hòa 3 chiều tie-break UUID chuẩn `order_lines.id ASC`, số dư không đều, mệnh giá VND lớn qua `Int128`, bảo toàn `line_GP < 0` không clamp, đối soát 100% cả 4 chiều `product|type|material|artisan` + nhóm `NULL` thành `"Chưa phân loại"`, chuỗi fallback `slow-stock` (`last_sale_at -> last_inbound_at -> variant.created_at`) + biến thể `inactive` + `missingAvgCostCount` + biên `days`, phân hoạch loại trừ `new + returning == activeCustomers` + `BR-RET-04` + backfill + `had_legacy_purchase` + làm tròn half-up AOV & tỷ lệ mua lại, và `OverflowException` trên `checked long`.
    - PG17 Integration (`P404ProductsSlowStockCustomersApiTests`, 4 ca):
      - `TransportFailClosedAuthAndQueryValidationEnforceGapP407AndGapP409`: HTTP 400, anonymous 401 + `no-store`, `sales`/`content` 403, kiểm cô lập từng quyền (`/products` & `/slow-stock` bắt buộc đồng thời `finance.read` + `costs.read`; `/customers` đạt 200 chỉ với `finance.read` không cần `costs.read`), validate tham số `groupBy`/`sortBy`/`days`/`page`/`pageSize`/`from`/`to`, `HasPendingModelChanges() == false`.
      - `BrFin07ProductsReconcile100PercentWithPnlAcrossAllFourDimensionsLargestRemainderAndUnclassified`: đối soát trực tiếp trên PG17 với `GET /api/v1/admin/reports/pnl` cho cả 4 chiều `product|type|material|artisan` ở cả `includeBackfilled=false/true`, tie-break `order_lines.id ASC`, `NULL` material/artisan vào `"Chưa phân loại"`, phân trang bảo toàn `totals`, `BR-FIN-03` completeness khi thiếu `unit_cost_vnd`, và 0 PII trên raw JSON.
      - `BrFin07SlowStockFallbackChainInactiveVariantsValuationAndMissingAvgCost`: kiểm chứng đầy đủ 8 nhánh biến thể trên PG17 (`last_sale_at` thắng `receipt` mới, `receipt` mới tránh báo nhầm, `opening` cũ, `inactive` còn tồn giam vốn, `avg_cost_vnd = NULL` tăng `missingAvgCostCount`, biên `== cutoff` và `cutoff + 1s`, `on_hand = 0` bị loại, tùy chỉnh `?days=105`), và 0 PII.
      - `BrFin06CustomersMutuallyExclusivePartitionBrRet04BackfillHadLegacyAndZeroPii`: kiểm chứng trên PG17 với `had_legacy_purchase = true`, đơn backfill trước kỳ (`includeBackfilled=false`), đơn trước kỳ bị hoàn trả toàn phần theo `BR-RET-04` (xếp lại vào `new`), khách mới mua 2 đơn trong kỳ, biên giờ VN (`31/10 23:30 VN`, `01/11 00:00 VN`, `01/12 00:00 VN`), đối soát `R1` & `DeliveredOrdersCount` với `P&L`, xác nhận `new + returning == activeCustomers`, và kiểm tra raw JSON tuyệt đối 0 PII / 0 cost / 0 profit.
    - OpenAPI (`OpenApiCoreContractTests`, `OpenApiReportsContractTests`): xác nhận 244 operations khớp snapshot đã sinh, kiểm enum `groupBy`/`sortBy`, tham số `days`, kiểu `integer`/`number`/nullable trên toàn bộ DTO mới, cấm trường `cost`/`profit`/`cogs` trên `/customers`, và cấm trường PII trên cả 3 báo cáo.
  - **Kiểm chứng trước freeze:** `dotnet build -warnaserror`, `dotnet format whitespace --verify-no-changes`, `./scripts/verify-linux.ps1 -Mode api -WriteBack` (`RESULT=PASS`), `validate_docs` (0 lỗi), và focused PG17 backend tests (`5` unit + `18` integration/OpenAPI pass). Lượt kiểm chứng toàn phần gắn manifest (`-Mode full -Manifest artifacts/p4-04/candidate.manifest`) và kiểm toán `verify-evidence-audit.ps1` được ghi nhận tại báo cáo bàn giao và `artifacts/verify-linux/`.
- **Known Limitations, Residual Risks & Follow-ups:**
  - `P4-05` (xuất doanh thu Excel `BR-FIN-08`) và `P4-06` (Admin UI báo cáo & chi phí) sẽ tiếp tục tiêu thụ trực tiếp các endpoint và hợp đồng OpenAPI vừa ban hành trong Wave 2.
  - GitHub Actions CI và Docker regression builds là `NOT_RUN` ở bước local G3 và sẽ được xác minh đầy đủ khi publish PR sau khi có independent G4 PASS.
