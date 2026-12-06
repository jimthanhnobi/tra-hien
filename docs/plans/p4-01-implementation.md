# Immutable Implementation Record — P4-01

## P4-01: Chi phí (`finance.expenses`) CRUD + nhập chi phí cố định theo tháng

- **Tier:** `A` (theo A01: thao tác tiền/chi phí tài chính, phân quyền `finance.read`/`finance.write`, optimistic concurrency `xmin`, idempotency chống tạo trùng, audit che văn bản tự do và spec amendment `docs/spec/05-api.md`; làn G4 mục tiêu `A2` — 0 DB migration, 0 gói NuGet/npm mới, không chạm danh sách leo thang trong `scripts/verify-evidence-audit.ps1`).
- **Approved BASE & Context:** `origin/main` SHA `4a09c3b69af51651c8c61d18c04b67f816562a1f`, branch `feature/p4-01-expenses`, worktree `D:\tra-hien-p4-01`.
- **Scope / Out of scope:**
  - **Trong phạm vi (`P4-01`):**
    1. **Endpoints CRUD & Copy chi phí cố định (`GAP-P4-06`):**
       - `GET /api/v1/admin/expenses?from=&to=&category=&channel=&page=&pageSize=` (`finance.read`), `GET /api/v1/admin/expenses/{id}` (`finance.read`).
       - `POST /api/v1/admin/expenses` (`finance.write`), `PATCH /api/v1/admin/expenses/{id}` (`finance.write`), `DELETE /api/v1/admin/expenses/{id}` (`finance.write`).
       - `POST /api/v1/admin/expenses/fixed/copy-from-month` (`finance.write`, bắt buộc `Idempotency-Key` UUID): sao chép xác định toàn bộ khoản `category = 'fixed'` của `sourceMonth` (`YYYY-MM`) sang ngày mùng `01` của `targetMonth` (`YYYY-MM`), bảo vệ đồng thời bằng `pg_advisory_xact_lock` + đối chiếu multiset theo `(subcategory, amount_vnd, channel, description)` chống tạo trùng khi gọi lại hoặc gọi song song bằng `Idempotency-Key` khác.
    2. **Optimistic Concurrency `xmin`/`rowVersion` (0 DB Migration):**
       - Bật `Version` (`xmin`/`xid`, `IsRowVersion()`) trên `Expense` theo đúng tiền lệ `P2-15` `Shipment` (`fa71e2c`), đồng bộ `AppDbContextModelSnapshot.cs` (`HasPendingModelChanges() == false`).
    3. **Cửa sổ 30 ngày & `campaignId` (`GAP-P4-06`, `G03`):**
       - Giới hạn `PATCH` và `DELETE` trong vòng `<= 30 ngày` tính từ `created_at` theo `IClock` UTC; quá hạn trả `422 expense_window_expired`.
       - Từ chối `campaignId != null` trên `POST`/`PATCH` với `422 campaign_not_available` cho tới `P5-02`.
    4. **Enum 9 kênh, Kỳ nửa mở VN, RBAC & Audit (`GAP-P4-05/06/07/08`):**
       - Khóa enum `expenses.channel` đúng 9 mã: `web`, `zalo_personal`, `zalo_oa`, `facebook`, `google_ads`, `sms`, `email`, `offline`, `other` (`null` hợp lệ khi `category != 'marketing'`, bắt buộc non-null khi `category == 'marketing'`).
       - Xây dựng `FinancePeriodRange` dùng chung cho Phase 4: quy ước nửa mở `[fromDate, toDate)` theo lịch Việt Nam (`Asia/Ho_Chi_Minh` qua `BusinessCalendar.cs`), mặc định tháng VN hiện tại, tối đa 5 năm; lọc `incurred_on >= fromDate && incurred_on < toDate`.
       - Phân quyền tách biệt `finance.read` (đọc) và `finance.write` (ghi/sửa/xóa/copy kể cả `category = 'marketing'`, giữ `marketing.spend` cho Phase 5).
       - Bật `[Audited]` trên `Expense`, bổ sung `or Expense` trong `AuditSaveChangesInterceptor.cs` và đăng ký allowlist fail-closed `AuditValuePolicy("finance.expenses")` che hoàn toàn `description` và `subcategory`.
    5. **Spec Amendment & Hợp đồng API:**
       - Cập nhật `docs/spec/05-api.md` §4.8 theo `Owner-approved Option A (GAP-P4-05/06/07/08)` và tái sinh `packages/api-client/openapi.json` + `packages/api-client/src/generated/schema.ts` qua `-Mode api -WriteBack`.
  - **Ngoài phạm vi (thuộc các task sau):**
    - Báo cáo P&L (`P4-02`), báo cáo kênh/nguồn & dòng tiền (`P4-03`), sản phẩm/tồn lâu/khách (`P4-04`), xuất doanh thu Excel (`P4-05`), Admin UI (`P4-06`), liên kết `campaign_id` và quyền `marketing.spend` (`P5-02`).
- **Readiness & Decision References:**
  - Audited Full G1 spec SHA: `cadce575597738bf40ad7c45689482de5a5fbc3d` (`docs/analysis/spec-inventory.md`).
  - Dependencies đã merge tại BASE `4a09c3b69af51651c8c61d18c04b67f816562a1f`: `P2-01` (bảng `finance.expenses` + constraints + index `ix_expenses_date`), `P0-03` (`IClock`, `BusinessCalendar`), `P0-05` (`AuditSaveChangesInterceptor`, `AuditValuePolicy`), `P0-07` (`IdempotencyEndpoint`), `P0-08` (IAM + CSRF + `finance.read`/`finance.write`), `P2-15` (tiền lệ `xmin` 0 migration trên `Shipment`).
  - Trạng thái quyết định tham chiếu:
    - `Phase 4 Decisions — Option A (GAP-P4-05, GAP-P4-06, GAP-P4-07, GAP-P4-08)` và Spec Amendment `docs/spec/05-api.md` §4.8: `OWNER_APPROVED` (2026-12-06 — 0 DB migration, 0 gói mới, làn G4 `A2`).
- **Requirements & Spec Traceability:**
  - `docs/spec/07-roadmap.md` (`P4-01`) & `docs/spec/01-requirements.md` (`FR-FIN-01`, `FR-PLT-01`, `NFR-03`, `NFR-04`, `NFR-07`, `NFR-09`) -> `ExpenseRules.cs`, `FinancePeriodRange.cs`, `ExpenseContracts.cs`, `ExpenseUseCases.cs`, `EfExpenseStore.cs`, `ExpenseEndpoints.cs`, `P401ExpensesApiTests.cs`.
  - `docs/spec/schema.sql` (`finance.expenses` dòng 1227–1242) -> `CrmSalesFinanceEntities.cs`, `CrmSalesFinanceModel.cs`, `AppDbContextModelSnapshot.cs`.
  - `docs/spec/05-api.md` §4.8 (`Owner-approved Option A (GAP-P4-05/06/07/08)`) -> `ExpenseEndpoints.cs`, `FinanceOpenApi.cs`, `OpenApiCoreContractTests.cs`, `OpenApiReportsContractTests.cs`, `packages/api-client/openapi.json`, `packages/api-client/src/generated/schema.ts`.
  - `docs/spec/02-architecture.md` §5.3–5.4 & §7 (idempotency, audit allowlist, RBAC) -> `AuditSaveChangesInterceptor.cs`, `AuditValuePolicy.cs`, `ExpenseEndpoints.cs`.
- **Design Decisions & Shared Contracts:**
  - **`FinancePeriodRange` dùng chung (`TeaPremium.Application/Finance/FinancePeriodRange.cs`):** chuẩn hóa 1 chỗ cho cả `P4-01..P4-05` quy ước nửa mở `[FromDate, ToDate)` + `[FromUtc, ToUtc)` theo lịch VN (`BusinessCalendar`), mặc định tháng VN hiện tại, tối đa 5 năm.
  - **An toàn `platform.idempotency_keys`:** `CopyFixedExpensesResult` chỉ trả siêu dữ liệu cấu trúc (`sourceMonth`, `targetMonth`, `targetIncurredOn`, `copiedCount`, `skippedDuplicateCount`, `totalCopiedAmountVnd`, `createdIds`), không lưu free-text `description`/`subcategory` trong `idempotency_keys.response_body` và được kiểm duyệt nghiêm ngặt bởi `SafeCopyFixedExpensesResponse`.
  - **Chống tạo trùng đa lớp cho `copy-from-month`:** Lớp 1 `IdempotencyEndpoint` (replay-only + `409 idempotency_key_reused`); Lớp 2 `pg_advisory_xact_lock("TeaPremium.Finance.CopyFixed:" + targetMonth)` + đối chiếu multiset theo `(subcategory, amount_vnd, channel, description)` giúp vừa bảo toàn nhiều khoản cố định trùng chữ ký hợp lệ ở lần copy đầu, vừa chặn tạo trùng khi gọi lại bằng khóa mới hoặc gọi đồng thời.
  - **Strict JSON & Audit:** Mọi endpoint ghi từ chối trường lạ, thuộc tính trùng lặp, kiểu số dạng chuỗi và `Content-Type` không phải `application/json`; khóa dòng `FOR UPDATE` trước khi kiểm `xmin` và sửa/xóa; audit `create`/`update`/`delete` chạy nguyên tử cùng transaction và luôn che `description`/`subcategory`.
- **Changed Assets:**
  - Domain: `backend/src/TeaPremium.Domain/Finance/ExpenseRules.cs`.
  - Application: `backend/src/TeaPremium.Application/Finance/FinancePeriodRange.cs`, `ExpenseContracts.cs`, `ExpenseUseCases.cs`.
  - Infrastructure: `backend/src/TeaPremium.Infrastructure/Finance/EfExpenseStore.cs`, `FinanceRegistration.cs`, `CrmSalesFinanceEntities.cs`, `CrmSalesFinanceModel.cs`, `AppDbContextModelSnapshot.cs`, `AuditSaveChangesInterceptor.cs`, `AuditValuePolicy.cs`.
  - API: `backend/src/TeaPremium.Api/Finance/ExpenseEndpoints.cs`, `FinanceOpenApi.cs`, `Program.cs`.
  - Spec & Generated API Contracts: `docs/spec/05-api.md`, `packages/api-client/openapi.json`, `packages/api-client/src/generated/schema.ts`.
  - Tests: `backend/tests/TeaPremium.UnitTests/Finance/ExpenseRulesAndPeriodTests.cs`, `backend/tests/TeaPremium.IntegrationTests/P401ExpensesApiTests.cs`, `OpenApiCoreContractTests.cs`, `OpenApiReportsContractTests.cs`.
  - Record: `docs/plans/p4-01-implementation.md`.
- **Migration / Recovery:** `none` (0 DB migration; `xmin` là cột hệ thống PostgreSQL có sẵn trên `finance.expenses`, đã đồng bộ `AppDbContextModelSnapshot.cs` và xác nhận `HasPendingModelChanges() == false`).
- **Pre-Freeze Evidence:**
  - **Ma trận kiểm thử:**
    - Unit (`ExpenseRulesAndPeriodTests`): 7 category, 9 channel enum, biên cửa sổ 30 ngày (`== 30d` OK, `30d+1s` / `30d+1 tick` từ chối), biên tháng VN qua mốc `17:00Z`, tối đa 5 năm, định dạng `YYYY-MM`.
    - PG17 Integration (`P401ExpensesApiTests`):
      - `TransportRbacAndCsrfEnforceFinanceReadVsFinanceWriteSeparation`: HTTP 400, anonymous 401, CSRF 400, `sales`/`content` 403, `owner` CRUD thành công, `HasPendingModelChanges() == false`.
      - `SinglePermissionIsolationSeparatesFinanceReadAndFinanceWrite`: tách biệt cứng `finance.read` vs `finance.write` (kể cả `category = 'marketing'` dùng `finance.write`).
      - `CrudValidationWindowConcurrencyPeriodHalfOpenAndAuditRedactionWorkEndToEnd`: `campaignId != null` (`422 campaign_not_available`), validation `marketing`/9 channel/`fixed` ngày 01, lọc nửa mở `[fromDate, toDate)` mặc định tháng VN & tùy chọn, `PATCH`/`DELETE` với `xmin`/`rowVersion` cũ (`409 concurrency_conflict`), biên 30 ngày (`<= 30d` OK, `> 30d` → `422 expense_window_expired`), và kiểm `platform.audit_logs` (`create`/`update`/`delete`, che hoàn toàn `description`/`subcategory`).
      - `CopyFixedFromMonthIsIdempotentDeterministicAndRaceSafeAcrossConcurrentKeys`: bắt buộc `Idempotency-Key`, replay cùng key, `409 idempotency_key_reused` khác payload, gọi lại bằng key khác (`skippedDuplicateCount`), bảo toàn 2 khoản cố định trùng chữ ký hợp lệ ở lần đầu, và 2 request song song khác key trên PG17 (0 trùng).
    - OpenAPI (`OpenApiCoreContractTests`, `OpenApiReportsContractTests`): xác nhận 238 operations, `replayPaths` có `copy-from-month`, enum 7 category / 9 channel, `rowVersion`, và `CopyFixedExpensesResult` không chứa free-text.
  - **Kiểm chứng trước freeze:** `dotnet build -warnaserror`, `dotnet format whitespace --verify-no-changes`, `./scripts/verify-linux.ps1 -Mode api -WriteBack` (`RESULT=PASS`), `validate_docs`, và focused backend tests trên PG17. Lượt kiểm chứng toàn phần gắn manifest (`-Mode full -Manifest artifacts/p4-01/candidate.manifest`) được ghi nhận tại báo cáo bàn giao và `artifacts/verify-linux/`.
- **Known Limitations, Residual Risks & Follow-ups:**
  - `campaignId` bị chặn `422 campaign_not_available` cho tới `P5-02`; quyền `marketing.spend` giữ nguyên cho Phase 5 (`GAP-P4-06/07`).
  - Giao diện Admin quản lý chi phí sẽ triển khai ở `P4-06`.
  - GitHub Actions CI và Docker regression builds sẽ được kiểm chứng đầy đủ ở bước publish PR.
