# Immutable Implementation Record — P4-05

## P4-05: Xuất Báo cáo Doanh thu Tháng/Năm Excel `.xlsx` (`BR-FIN-08`)

- **Tier:** `A` (theo A01: xuất báo cáo doanh thu tài chính đối soát 100% `P&L.NR`, bảo vệ chống Formula Injection trên tệp OOXML `.xlsx`, phân quyền RBAC fail-closed `finance.read` không yêu cầu `costs.read` theo `GAP-P4-07`, tuyệt đối 0 PII và 0 giá vốn/lãi, giới hạn cứng chống OOM `50.000` dòng / `32 MiB`, snapshot đọc `RepeatableRead`, không ghi `audit_logs` theo `B01`, và spec amendment `docs/spec/04-business-rules.md` + `docs/spec/05-api.md`; làn G4 mục tiêu `A2` — 0 DB migration, 0 gói NuGet/npm mới, không chạm danh sách leo thang trong `scripts/verify-evidence-audit.ps1`).
- **Approved BASE & Context:** `origin/main` SHA `466826edcc8c9a15e09d38a57003859eacef4bb6`, branch `feature/p4-05-revenue-export`, worktree `D:\tra-hien-p4-05`.
- **Scope / Out of scope:**
  - **Trong phạm vi (`P4-05`):**
    1. **Endpoint `GET /api/v1/admin/reports/revenue-export?year=&month=&includeBackfilled=` (`BR-FIN-08`, `FR-FIN-07`, `Q6`, `O3b`, `GAP-P4-04/07/08/09`):**
       - Yêu cầu duy nhất `finance.read` cùng `AdminSecurity.Ready` (fail-closed, **không** yêu cầu `costs.read`); tuyệt đối **0 PII**, **0 giá vốn/lãi nội bộ**; chỉ ghi structured log qua `[LoggerMessage]` (tuyệt đối không ghi `platform.audit_logs` theo `B01`).
       - Validate tham số nghiêm ngặt: bắt buộc `year` (`2000..2100`), tùy chọn `month` (`1..12`, bỏ trống để xuất cả năm `[year-01-01, (year+1)-01-01)` theo giờ VN `Asia/Ho_Chi_Minh`), tùy chọn `includeBackfilled` (mặc định `false`), từ chối tham số rỗng/sai kiểu/trùng lặp với `400 validation_failed`.
       - Response headers bảo mật: `Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`, `X-Content-Type-Options: nosniff`, `Cache-Control: no-store`, `Content-Disposition: attachment; filename="doanh-thu-{year:D4}[-{month:D2}].xlsx"` thuần ASCII dựng từ số nguyên đã validate (chống header injection).
       - Khai báo OpenAPI 3.1 `format: binary` trực tiếp qua `AddOpenApiOperationTransformer` mà **không** sửa `packages/api-client/generate.mjs`.
    2. **Pure-BCL OOXML `.xlsx` Writer (`ZipArchive` + `XmlWriter`, 0 gói NuGet mới):**
       - Đối xứng với `TabularImportFile.cs`: phát sinh đầy đủ gói OOXML hợp lệ (`[Content_Types].xml`, `_rels/.rels`, `xl/workbook.xml`, `xl/_rels/workbook.xml.rels`, `xl/styles.xml`, `sheet1..3.xml`).
       - Định dạng số nguyên `#,##0` (`numFmtId="164"`), toàn bộ ô chuỗi dùng `t="inlineStr"`, **0 thẻ công thức `<f>`** trong toàn bộ workbook.
       - Chống **Formula Injection** (`RevenueExportFormulaSanitizer`): loại bỏ ký tự điều khiển XML 1.0 không hợp lệ và thêm tiền tố `'` cho mọi chuỗi bắt đầu bằng `=`, `+`, `-`, `@`, `\t`, `\r`, `\n` (kể cả sau khoảng trắng dẫn đầu).
       - Giới hạn cứng **`50.000` dòng dữ liệu / `32 MiB`** (kiểm tra sớm trên SQL `LongCountAsync` trước khi nạp vào RAM và áp ngân sách byte trên cả stream nén lẫn XML chưa nén), trả `422 export_limit_exceeded` chuẩn `ProblemDetails`, chống OOM.
    3. **Nghiệp vụ đối soát 100% `P&L.NR` (`BR-FIN-08`, `Q6`, `O3b`):**
       - Chạy trong cùng snapshot đọc `IsolationLevel.RepeatableRead` + `SET TRANSACTION READ ONLY` (`FinanceQueryPredicates`), dùng số học nguyên `checked long` có dấu (không clamp `< 0`), múi giờ `Asia/Ho_Chi_Minh`.
       - Sheet 1 (`Tổng hợp`): bảng tổng hợp từng tháng trong kỳ (1 dòng cho tháng chọn hoặc 12 dòng Tháng 01..12 cho cả năm) + dòng tổng cộng + khối đối soát khớp 100% `P&L.NR`.
       - Sheet 2 (`Doanh thu đơn hàng`): chi tiết từng đơn ghi nhận trong kỳ (`BR-FIN-01`), gồm `Mã đơn`, `Ngày giao` (VN), **Ngày thu tiền** (`MAX(payments.received_at)` của payment `confirmed` theo giờ VN, để trống nếu chưa thu — `Q6`), `Tiền hàng`, `Giảm giá`, `Phí ship`, `Tổng tiền`, `Hoàn tiền` (chỉ `kind ∈ {'return','adjustment'}` của đơn đó phát sinh trong kỳ, 0 double-count `shipping_amount_vnd`, loại `overpayment`/`cancellation`), `Doanh thu thuần`, `Phương thức thanh toán`, `Số hóa đơn`.
       - Sheet 3 (`Hoàn tiền đơn kỳ trước`): tiêu đề `"Hoàn tiền phát sinh trong kỳ cho đơn kỳ trước"` tách riêng các khoản hoàn thương mại phát sinh trong kỳ cho đơn giao ngoài kỳ để `Doanh thu thuần Sheet 2 − Tổng hoàn Sheet 3 == P&L.NR` (100%) mà không sửa hồi tố tệp kỳ cũ.
       - Cả 3 sheet đều ghi rõ dòng bắt buộc `"Căn cứ ghi nhận do kế toán xác nhận"` (`BR-FIN-08`).
    4. **Spec Amendment & Hợp đồng API:**
       - Amend ngắn `BR-FIN-08` tại `docs/spec/04-business-rules.md` và cập nhật bảng + ghi chú §4.8 tại `docs/spec/05-api.md` ghi rõ căn cứ `Owner-approved Option A — GAP-P4-04/07/08/09`.
       - Tái sinh `packages/api-client/openapi.json` và `packages/api-client/src/generated/schema.ts` qua `./scripts/verify-linux.ps1 -Mode api -WriteBack`.
  - **Ngoài phạm vi (thuộc task kế tiếp):**
    - Admin UI báo cáo & chi phí (`P4-06`).
- **Readiness & Decision References:**
  - Audited Full G1 spec SHA: `cadce575597738bf40ad7c45689482de5a5fbc3d` (`docs/analysis/spec-inventory.md`).
  - Dependencies đã merge tại BASE `466826edcc8c9a15e09d38a57003859eacef4bb6`: `P4-01..P4-04` (Shared Finance Core: `FinancePeriodRange`, `FinanceQueryPredicates`, `EfPnlReportQuery`, `FinanceReportEndpoints`, `FinanceOpenApi`).
  - Trạng thái quyết định tham chiếu:
    - `Phase 4 Decisions — Option A (GAP-P4-04, GAP-P4-07, GAP-P4-08, GAP-P4-09)` và Spec Amendment `docs/spec/04-business-rules.md` (`BR-FIN-08`) + `docs/spec/05-api.md` (§4.8): `OWNER_APPROVED` (2026-12-06 — 0 DB migration, 0 gói NuGet/npm mới, làn G4 `A2`).
- **Requirements & Spec Traceability:**
  - `docs/spec/07-roadmap.md` (`P4-05`), `docs/spec/01-requirements.md` (`FR-FIN-07`, `NFR-04`, `NFR-09`), `docs/spec/00-README.md` (`Q6`, `B01`, `DEC-07`, `DEC-18`), `docs/spec/04-business-rules.md` (`BR-FIN-01`, `BR-FIN-02`, `BR-FIN-08`, `O3b`) -> `RevenueExportModels.cs`, `RevenueExportWorkbookWriter.cs`, `FinanceReportContracts.cs`, `EfRevenueExportQuery.cs`, `FinanceRegistration.cs`, `FinanceReportEndpoints.cs`, `RevenueExportTests.cs`, `P405RevenueExportApiTests.cs`.
  - `docs/spec/05-api.md` §4.8 (`Owner-approved Option A — GAP-P4-04/07/08/09`) -> `FinanceReportEndpoints.cs`, `OpenApiCoreContractTests.cs`, `OpenApiReportsContractTests.cs`, `packages/api-client/openapi.json`, `packages/api-client/src/generated/schema.ts`.
- **Design Decisions & Shared Contracts:**
  - **Không sửa hồi tố tệp tháng cũ mà vẫn khớp 100% `P&L.NR`:** Mọi khoản hoàn thương mại phát sinh trong kỳ cho đơn giao ngoài kỳ được tách sang Sheet 3 (`Hoàn tiền phát sinh trong kỳ cho đơn kỳ trước`), đồng thời bảng tổng hợp Sheet 1 tính theo đúng tháng của `delivered_at` / `refunded_at` nên mỗi dòng tháng khớp 100% `P&L` tháng và toàn kỳ khớp 100% `P&L.NR`.
  - **Thuần BCL & chống OOM hai tầng:** Không thêm gói NuGet ngoài; dùng `ZipArchive` + `XmlWriter` với `t="inlineStr"` (không giữ bảng `sharedStrings` trong RAM), kiểm tra trước tổng số dòng trên PostgreSQL (`LongCountAsync`) trước khi materialize, và bọc ngân sách `32 MiB` cho cả stream nén lẫn XML chưa nén.
  - **Bảo mật dữ liệu và tên tệp:** Truy vấn EF chỉ chiếu các cột doanh thu không PII (tuyệt đối loại bỏ tên/SĐT/email/địa chỉ khách, lý do hoàn tiền tự do, giá vốn), tên tệp ASCII tạo hoàn toàn từ `year`/`month` nguyên, mọi ô chuỗi đi qua `RevenueExportFormulaSanitizer`.
- **Changed Assets:**
  - Spec Amendments: `docs/spec/04-business-rules.md` (`BR-FIN-08`), `docs/spec/05-api.md` (§4.8).
  - Domain: `backend/src/TeaPremium.Domain/Finance/RevenueExportModels.cs`.
  - Application: `backend/src/TeaPremium.Application/Finance/RevenueExportWorkbookWriter.cs`, `backend/src/TeaPremium.Application/Finance/FinanceReportContracts.cs`.
  - Infrastructure: `backend/src/TeaPremium.Infrastructure/Finance/EfRevenueExportQuery.cs`, `backend/src/TeaPremium.Infrastructure/Finance/FinanceRegistration.cs`.
  - API: `backend/src/TeaPremium.Api/Finance/FinanceReportEndpoints.cs`.
  - Generated API Contracts: `packages/api-client/openapi.json`, `packages/api-client/src/generated/schema.ts`.
  - Tests: `backend/tests/TeaPremium.UnitTests/Finance/RevenueExportTests.cs`, `backend/tests/TeaPremium.IntegrationTests/P405RevenueExportApiTests.cs`, `backend/tests/TeaPremium.IntegrationTests/OpenApi/OpenApiCoreContractTests.cs`, `backend/tests/TeaPremium.IntegrationTests/OpenApi/OpenApiReportsContractTests.cs`.
  - Record: `docs/plans/p4-05-implementation.md`.
- **Migration / Recovery:** `none` (0 DB migration; không thay đổi schema hay `AppDbContextModelSnapshot.cs`, đã xác nhận `HasPendingModelChanges() == false`).
- **Pre-Freeze Evidence:**
  - **Ma trận kiểm thử:**
    - Unit (`RevenueExportTests`, 20 ca): `RevenueExportFormulaSanitizer` (`=`, `+`, `-`, `@`, `\t`, `\r`, `\n`, khoảng trắng dẫn đầu + NBSP, loại bỏ ký tự XML 1.0 không hợp lệ), `BuildAsciiFileName` & biên `year`/`month`, `RevenueExportCalculator` (tháng, cả năm với hoàn tiền khác tháng & năm trước, doanh thu thuần âm có dấu không clamp `< 0`, `OverflowException`), `RevenueExportWorkbookWriter` (parse ngược `ZipArchive` + `XDocument`, kiểm đủ parts OOXML, `formatCode="#,##0"`, toàn bộ chuỗi `t="inlineStr"`, 0 `<f>`, Formula Injection prefix `'`, ghi chú `BR-FIN-08`, tiêu đề Sheet 3, kiểm định mặc định `50.000` dòng / `32 MiB` và trả `export_limit_exceeded` khi vượt ngưỡng).
    - Architecture (`CompiledArchitectureTests`, 38 ca): xác nhận không vi phạm phân tầng Domain/Application/Infrastructure/Api và không gọi trực tiếp `DateTime.Now`/`UtcNow`.
    - PG17 Integration (`P405RevenueExportApiTests`, 3 ca):
      - `BrFin08TransportFailClosedAuthFinanceReadOnlyQueryValidationAndZeroAuditLog`: HTTPS-only `400 https_required`, anonymous `401` + `no-store`, `sales`/`content` `403`, kiểm cô lập đơn quyền (`NONE`/`costs.read`/`finance.write,orders.read` → `403`, chỉ `finance.read` không cần `costs.read` → `200`), strict query validation `400 validation_failed`, xác nhận **0 dòng mới trong `platform.audit_logs`** (`B01`), `HasPendingModelChanges() == false`.
      - `BrFin08Reconciles100PercentWithPnlMonthlyAndAnnualWithQ6PaymentDatePriorRefundsFormulaSafetyAndZeroPii`: biên giờ VN (`31/10 23:30 VN`, `01/11 00:00 VN`, `30/11 23:59 VN`, `01/12 00:00 VN`), `Q6` `MAX(payments.received_at)` confirmed (nhiều lần chuyển khoản, COD đã đối soát, bỏ qua payment `voided`, để trống khi COD `awaiting_settlement`), 4 loại hoàn `O3b` (tính `return`/`adjustment` không double-count ship, loại `overpayment`/`cancellation`), tách đơn kỳ trước sang Sheet 3, đối soát 100% với `GET /api/v1/admin/reports/pnl` cho tháng (`includeBackfilled=false/true`) và cả năm (khớp cả từng tháng lẫn cả năm), chống Formula Injection từ DB (`invoice_number`), kiểm headers (`Content-Type`, `nosniff`, `no-store`, ASCII `Content-Disposition`), và kiểm tuyệt đối 0 PII / 0 cost leak trên toàn bộ XML giải nén.
      - `BrFin08EnforcesRowAndByteCapsReturning422ProblemDetailsWithoutOom`: kiểm chứng qua DI override `RevenueExportLimits` trả `422 export_limit_exceeded` (`ProblemDetails`) khi vượt ngưỡng dòng hoặc vượt ngưỡng byte.
    - OpenAPI (`OpenApiCoreContractTests`, `OpenApiReportsContractTests`): xác nhận `245` operations khớp snapshot đã sinh, kiểm route `/api/v1/admin/reports/revenue-export`, `year` required `integer/int32`, `month` optional `integer/int32`, `includeBackfilled` optional `boolean`, response `200` `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet` `string/binary`, và các lỗi `400`/`401`/`403`/`422`.
  - **Kiểm chứng trước freeze:** `dotnet build -warnaserror`, `dotnet format whitespace --verify-no-changes`, `./scripts/verify-linux.ps1 -Mode api -WriteBack` (`RESULT=PASS`), và focused PG17 backend tests (`20` unit + `38` architecture + `18` integration/OpenAPI pass). Lượt kiểm chứng toàn phần gắn manifest (`-Mode full -Manifest artifacts/p4-05/candidate.manifest`), `validate_docs` và kiểm toán `verify-evidence-audit.ps1` được ghi nhận tại báo cáo bàn giao và `artifacts/verify-linux/`.
- **Known Limitations, Residual Risks & Follow-ups:**
  - `P4-06` (Admin UI báo cáo & chi phí) sẽ tiêu thụ trực tiếp endpoint tải `.xlsx` này cùng các endpoint `P4-01..P4-04`.
  - GitHub Actions CI và Docker regression builds là `NOT_RUN` ở bước local G3 và sẽ được xác minh đầy đủ khi publish PR sau khi có independent G4 PASS.
