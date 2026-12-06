# Immutable Implementation Record — P4-03

## P4-03: Báo cáo Kênh/Nguồn (`BR-FIN-05`) & Dòng tiền (`BR-FIN-04`)

- **Tier:** `A` (theo A01: tổng hợp doanh thu/giá vốn/lợi nhuận theo kênh và nguồn `BR-FIN-05` + `AC-P4-03`, báo cáo dòng tiền chống double-count COD `BR-FIN-04`, phân quyền RBAC fail-closed khác biệt giữa hai endpoint `GAP-P4-07`, snapshot đọc `RepeatableRead`, và spec amendment `docs/spec/04-business-rules.md` + `docs/spec/05-api.md`; làn G4 mục tiêu `A2` — 0 DB migration, 0 gói NuGet/npm mới, không chạm danh sách leo thang trong `scripts/verify-evidence-audit.ps1`).
- **Approved BASE & Context:** `origin/main` SHA `b4ccf9405b427f02b5b9919e98ce4b615fb7d93c`, branch `feature/p4-03-channels-cashflow`, worktree `D:\tra-hien-p4-03`.
- **Scope / Out of scope:**
  - **Trong phạm vi (`P4-03`):**
    1. **Endpoint `GET /api/v1/admin/reports/channels?from=&to=&by=sales_channel|acquisition_source&includeBackfilled=` (`BR-FIN-05`, `AC-P4-03`, `GAP-P4-02/05/07/08`):**
       - Yêu cầu đồng thời cả hai quyền `finance.read` + `costs.read` (fail-closed) cùng `AdminSecurity.Ready` và `Cache-Control: no-store`; 0 PII.
       - Bắt buộc tham số `by` nhận đúng một trong hai giá trị `sales_channel` hoặc `acquisition_source` (thiếu/rỗng/sai phân biệt hoa thường → `400 validation_failed`).
       - Tái sử dụng trực tiếp Shared Finance Core từ `P4-01`/`P4-02`: `FinancePeriodRange.TryParse`, `FinanceQueryPredicates` (`BeginReadOnlySnapshotAsync`, `RecognizedOrders`, `CommercialRefunds`, `ReturnReceiveGoodsRestocks`, `ExpensesInPeriod`) và `IFinanceCompletenessQuery` (chạy trong cùng một snapshot đọc `IsolationLevel.RepeatableRead` + `SET TRANSACTION READ ONLY`).
       - Số học nguyên `checked long` có dấu (tuyệt đối không dùng `Money`, không clamp `< 0` cho `NR`, `COGS`, `GP`, `profitAfterMarketingVnd`).
       - Đối soát 100% với `P&L`: `Σ NR == P&L.NR`, `Σ COGS == P&L.COGS`, `Σ GP == P&L.GP` cho từng chiều độc lập (không cộng gộp hai bảng; gom khóa rỗng/NULL vào nhóm xác định `unknown`).
       - Map `M` (`finance.expenses` có `category = 'marketing'`) trùng khóa `expenses.channel` của chiều đang xem (`SalesChannel` hoặc `OrderAcquisitionSource`); gom phần lệch chiều / không khớp / `null` vào `unmappedMarketingVnd` kèm `unmappedMarketingBreakdown`, bảo toàn tuyệt đối `Σ M_mapped + unmappedMarketingVnd == P&L.M`.
       - Dùng tên trường `profitAfterMarketingVnd = GP - M` ("Lãi sau marketing", kèm `profitDefinitionNote` nêu rõ chưa trừ `F` và `X` và không cộng gộp hai bảng; tuyệt đối không đặt tên `CM2`).
       - Trả đầy đủ khối `completeness` (`BR-FIN-03` + `G16`).
    2. **Endpoint `GET /api/v1/admin/reports/cashflow?from=&to=` (`BR-FIN-04`, `GAP-P4-07/08/11`):**
       - Chỉ yêu cầu `finance.read` (fail-closed; **không** yêu cầu `costs.read`, không lộ giá vốn/lãi gộp/PII) cùng `AdminSecurity.Ready` và `Cache-Control: no-store`.
       - Dùng chung `FinancePeriodRange.TryParse` và snapshot đọc `IsolationLevel.RepeatableRead` + `SET TRANSACTION READ ONLY`.
       - Chống double-count COD (`GAP-P4-11`): tiền vào = `sales.payments` (`status = 'confirmed'` và `method IN ('bank_transfer', 'cash')` theo `received_at ∈ [fromUtc, toUtc)`) + `sales.cod_settlements.net_received_vnd` theo `settled_at ∈ [fromUtc, toUtc)` (**loại hoàn toàn `payments.method = 'cod'`**).
       - Tiền ra = toàn bộ `sales.refunds` (đủ cả 4 loại `overpayment`, `return`, `cancellation`, `adjustment` theo `O3b`, `amount_vnd` đã gồm `shipping_amount_vnd`, 0 double-count) theo `refunded_at ∈ [fromUtc, toUtc)`.
       - COD đang treo = `Σ payments.amount_vnd` (`status = 'awaiting_settlement'`, `method = 'cod'`, số dư tức thời tại snapshot).
       - Không trừ `finance.expenses` vào dòng tiền ròng `netCashflowVnd = totalCashInflowVnd - totalCashOutflowVnd` (không clamp `< 0`); tách riêng trường tham khảo `expensesInPeriodVnd` (`incurred_on ∈ [fromDate, toDate)`).
    3. **Spec Amendment & Hợp đồng API:**
       - Amend 1 dòng `BR-FIN-05` tại `docs/spec/04-business-rules.md` theo `Owner-approved Option A (GAP-P4-02, GAP-P4-05)`.
       - Cập nhật dòng `admin/reports/channels`, `admin/reports/cashflow` và bổ sung ghi chú §4.8 tại `docs/spec/05-api.md` theo `Owner-approved Option A (GAP-P4-02/05/07/08/11)`.
       - Tái sinh `packages/api-client/openapi.json` và `packages/api-client/src/generated/schema.ts` qua `./scripts/verify-linux.ps1 -Mode api -WriteBack`.
  - **Ngoài phạm vi (thuộc Wave 2):**
    - Báo cáo sản phẩm/hàng tồn lâu/khách (`P4-04`), xuất doanh thu Excel (`P4-05`), Admin UI báo cáo & chi phí (`P4-06`).
- **Readiness & Decision References:**
  - Audited Full G1 spec SHA: `cadce575597738bf40ad7c45689482de5a5fbc3d` (`docs/analysis/spec-inventory.md`).
  - Dependencies đã merge tại BASE `b4ccf9405b427f02b5b9919e98ce4b615fb7d93c`: `P4-01` (`FinancePeriodRange`, `ExpenseRules`, `FinanceOpenApi`), `P4-02` (`PnlCalculator`, `FinanceQueryPredicates`, `EfFinanceCompletenessQuery`, `EfPnlReportQuery`, `FinanceReportEndpoints`), `P2-07`/`P2-09`/`P2-10` (`payments`, `cod_settlements`, `refunds`, `ReturnInventoryMarkers`).
  - Trạng thái quyết định tham chiếu:
    - `Phase 4 Decisions — Option A (GAP-P4-02, GAP-P4-05, GAP-P4-07, GAP-P4-08, GAP-P4-11)` và Spec Amendment `docs/spec/04-business-rules.md` (`BR-FIN-05`) + `docs/spec/05-api.md` (§4.8): `OWNER_APPROVED` (2026-12-06 — 0 DB migration, 0 gói mới, làn G4 `A2`).
- **Requirements & Spec Traceability:**
  - `docs/spec/07-roadmap.md` (`P4-03`, `AC-P4-02`, `AC-P4-03`, `AC-P4-04`), `docs/spec/01-requirements.md` (`FR-FIN-03`, `FR-FIN-04`) & `docs/spec/04-business-rules.md` (`BR-FIN-01`, `BR-FIN-03`, `BR-FIN-04`, `BR-FIN-05`, `O3b`, `G16`) -> `ChannelAndCashflowCalculators.cs`, `FinanceReportContracts.cs`, `FinanceQueryPredicates.cs`, `EfChannelReportQuery.cs`, `EfCashflowReportQuery.cs`, `FinanceReportEndpoints.cs`, `ChannelAndCashflowCalculatorTests.cs`, `P403ChannelsAndCashflowApiTests.cs`.
  - `docs/spec/05-api.md` §4.8 (`Owner-approved Option A (GAP-P4-02/05/07/08/11)`) -> `FinanceReportEndpoints.cs`, `FinanceOpenApi.cs`, `OpenApiCoreContractTests.cs`, `OpenApiReportsContractTests.cs`, `packages/api-client/openapi.json`, `packages/api-client/src/generated/schema.ts`.
- **Design Decisions & Shared Contracts:**
  - **Dùng chung `FinanceQueryPredicates.ReturnReceiveGoodsRestocks` giữa `P4-02` và `P4-03`:** Tách điều kiện `C2` (`return_receive_goods:*`, `GAP-P4-01`) thành helper chung và dùng LEFT JOIN `stock_movements -> return_requests -> orders` trong `EfChannelReportQuery` để đảm bảo `Σ C2 == P&L.C2` và `Σ COGS == P&L.COGS` 100%, không bỏ sót bất kỳ đồng giá vốn hoàn kho nào.
  - **Phân tách khóa chiều marketing (`GAP-P4-05`):** Đối chiếu `expenses.channel` với tập khóa hợp lệ của đúng chiều đang truy vấn (`SalesChannel` vs `OrderAcquisitionSource`). Kênh hợp lệ trong chiều đang xem kể cả khi có `0` đơn trong kỳ vẫn hiện dòng với `profitAfterMarketingVnd = -M` để chủ shop thấy rõ chi phí không sinh đơn; các kênh lệch chiều hoặc `null` vào `unmappedMarketingVnd` + `unmappedMarketingBreakdown`, bảo toàn tuyệt đối `Σ M_mapped + unmappedMarketingVnd == P&L.M`.
  - **Tách quyền nghiêm ngặt (`GAP-P4-07`):** `/channels` yêu cầu `finance.read` + `costs.read`; `/cashflow` chỉ yêu cầu `finance.read` và hợp đồng OpenAPI được kiểm thử tự động cấm mọi trường mang tên `cost`/`profit`/`cogs` hoặc PII.
- **Changed Assets:**
  - Spec Amendments: `docs/spec/04-business-rules.md` (`BR-FIN-05`, `GAP-P4-02/05`), `docs/spec/05-api.md` (§4.8, `GAP-P4-02/05/07/08/11`).
  - Domain: `backend/src/TeaPremium.Domain/Finance/ChannelAndCashflowCalculators.cs`.
  - Application: `backend/src/TeaPremium.Application/Finance/FinanceReportContracts.cs`.
  - Infrastructure: `backend/src/TeaPremium.Infrastructure/Finance/FinanceQueryPredicates.cs`, `EfPnlReportQuery.cs`, `EfChannelReportQuery.cs`, `EfCashflowReportQuery.cs`, `FinanceRegistration.cs`.
  - API: `backend/src/TeaPremium.Api/Finance/FinanceReportEndpoints.cs`, `FinanceOpenApi.cs`.
  - Generated API Contracts: `packages/api-client/openapi.json`, `packages/api-client/src/generated/schema.ts`.
  - Tests: `backend/tests/TeaPremium.UnitTests/Finance/ChannelAndCashflowCalculatorTests.cs`, `backend/tests/TeaPremium.IntegrationTests/P403ChannelsAndCashflowApiTests.cs`, `backend/tests/TeaPremium.IntegrationTests/OpenApi/OpenApiCoreContractTests.cs`, `backend/tests/TeaPremium.IntegrationTests/OpenApi/OpenApiReportsContractTests.cs`.
  - Record: `docs/plans/p4-03-implementation.md`.
- **Migration / Recovery:** `none` (0 DB migration; không thay đổi schema hay `AppDbContextModelSnapshot.cs`, đã xác nhận `HasPendingModelChanges() == false`).
- **Pre-Freeze Evidence:**
  - **Ma trận kiểm thử:**
    - Unit (`ChannelAndCashflowCalculatorTests`, 4 ca): đối soát 100% `Σ NR == P&L.NR` và `Σ M_mapped + unmappedMarketingVnd == P&L.M` trên cả hai chiều `sales_channel` & `acquisition_source`, gom khóa `null`/rỗng vào `unknown`, bảo toàn giá trị âm (`NR < 0`, `COGS < 0`, `profitAfterMarketingVnd < 0`, `netCashflowVnd < 0`) không clamp, kiểm tràn `checked long` (`OverflowException`), xác nhận `expensesInPeriodVnd` không trừ vào `netCashflowVnd`, và đối chiếu tổng hoàn tiền theo phương thức/loại.
    - PG17 Integration (`P403ChannelsAndCashflowApiTests`, 3 ca):
      - `TransportFailClosedAuthAndQueryValidationEnforceGapP407AndByContract`: HTTP 400, anonymous 401 + `no-store`, `sales`/`content` 403, kiểm cô lập từng quyền (`/channels` bắt buộc đồng thời `finance.read` + `costs.read`; `/cashflow` đạt 200 chỉ với `finance.read` không cần `costs.read`), validate tham số `by` (thiếu/rỗng/hoa/sai -> 400 `validation_failed`) và `from`/`to`, `HasPendingModelChanges() == false`.
      - `BrFin05AcP403ChannelsReconcile100PercentWithPnlAcrossBothDimensionsAndUnmappedMarketing`: đối soát trực tiếp trên PG17 với `GET /api/v1/admin/reports/pnl` cho cả `sales_channel` và `acquisition_source`, biên giờ VN (`31/10 23:30 VN`, `01/11 00:00 VN`, `01/12 00:00 VN`), đơn kỳ trước bị hoàn tiền/hoàn kho trong kỳ hiện tại (dòng âm bảo toàn), khóa `acquisition_source` rỗng gom vào `unknown`, tách `return_receive_goods:*` khỏi `replacement_returned:*` và `ref_type='order'`, kiểm `unmappedMarketingVnd` + `unmappedMarketingBreakdown` theo từng chiều, `includeBackfilled=false/true`, và khối `completeness` (`BR-FIN-03` + `"Lãi chưa chính xác"`).
      - `BrFin04GapP411CashflowPreventsCodDoubleCountIncludesAllRefundKindsAndSeparatesExpenses`: kiểm chứng chống double-count COD khi tồn tại đồng thời `payments(method='cod', status='confirmed', received_at ∈ kỳ)` và `cod_settlements(settled_at ∈ kỳ)`, loại `payments(status='voided')`, biên giờ VN, đủ cả 4 loại hoàn tiền `O3b` (`overpayment`/`return`/`cancellation`/`adjustment`) trên `bank_transfer` + `cash`, `pendingCodAmountVnd`, tách riêng `expensesInPeriodVnd` không trừ khỏi `netCashflowVnd`, và kỳ dòng tiền ròng âm bảo toàn không clamp.
    - OpenAPI (`OpenApiCoreContractTests`, `OpenApiReportsContractTests`): xác nhận 241 operations khớp snapshot đã sinh, tham số `by` bắt buộc mang enum `["sales_channel","acquisition_source"]`, cấm mọi trường `cm2`/`contributionMargin` trên `channels`, cấm mọi trường `cost`/`profit`/`cogs` trên `cashflow`, toàn bộ trường tiền/đếm là `integer` thuần, và 0 PII.
  - **Kiểm chứng trước freeze:** `dotnet build -warnaserror`, `dotnet format whitespace --verify-no-changes`, `./scripts/verify-linux.ps1 -Mode api -WriteBack` (`RESULT=PASS`), `validate_docs` (0 lỗi), và focused PG17 backend tests (`4` unit + `18` integration/OpenAPI pass). Lượt kiểm chứng toàn phần gắn manifest (`-Mode full -Manifest artifacts/p4-03/candidate.manifest`) và kiểm toán `verify-evidence-audit.ps1` được ghi nhận tại báo cáo bàn giao và `artifacts/verify-linux/`.
- **Known Limitations, Residual Risks & Follow-ups:**
  - Wave 2 (`P4-04` sản phẩm/tồn lâu/khách, `P4-05` xuất doanh thu Excel, `P4-06` Admin UI báo cáo & chi phí) sẽ tiếp tục tái sử dụng trực tiếp Shared Finance Core và các hợp đồng OpenAPI đã sinh.
  - GitHub Actions CI và Docker regression builds là `NOT_RUN` ở bước local G3 và sẽ được xác minh đầy đủ khi publish PR sau khi có independent G4 PASS.
