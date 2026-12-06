# Immutable Implementation Record — P4-06

## P4-06: Admin UI báo cáo (bảng + biểu đồ đơn giản, chọn kỳ theo tháng VN)

- **Tier:** `B` (theo A01: xây dựng giao diện Admin UI `/finance` và cập nhật điều hướng / Dashboard trên toàn bộ các API Tài chính đã được review và merge tại `P4-01..P4-05`; làn G4 mục tiêu `A2` — 0 DB migration, 0 gói NuGet/npm mới, không chạm danh sách file leo thang trong `scripts/verify-evidence-audit.ps1`).
- **Approved BASE & Context:** `origin/main` SHA `b17fac9d0d0c7c96b344d0f16bca1078fc637772`, branch `feature/p4-06-admin-finance-ui`, worktree `D:\tra-hien-p4-06`.
- **Scope / Out of scope:**
  - **Trong phạm vi (`P4-06`):**
    1. **Điều hướng & Dashboard (`P2-16`):**
       - Cập nhật quyền menu `/finance` trong `apps/admin/src/lib/navigation.ts` từ `"finance.read"` sang `["finance.read", "finance.write"]` để nhân viên chỉ có `finance.write` hoặc chỉ có `finance.read` đều vào được `/finance` theo đúng phạm vi quyền (`GAP-P4-07`).
       - Cập nhật mô tả thẻ `/finance` trên `apps/admin/src/components/dashboard/dashboard-screen.tsx` khớp đầy đủ bộ chức năng Tài chính đã hoàn thiện, và gắn `<FinanceScreen />` vào `apps/admin/src/components/admin-screen.tsx`.
       - Bổ sung mã lỗi thân thiện tiếng Việt cho Phase 4 vào `ApiError` (`apps/admin/src/lib/api.ts`): `expense_window_expired`, `campaign_not_available`, `export_limit_exceeded`, `idempotency_reconciliation_required`.
    2. **Bộ chọn kỳ Việt Nam (`Asia/Ho_Chi_Minh`) & Cảnh báo `BR-FIN-03` + `G16`:**
       - Chọn kỳ **Theo tháng / Theo năm / Tùy chọn** theo đúng lịch Việt Nam (`Asia/Ho_Chi_Minh`, không lệch ngày UTC), chuẩn hóa nửa mở `[from, to)` và giới hạn tối đa 5 năm (`GAP-P4-08`), kèm tùy chọn `Gồm đơn lịch sử (backfill)` (`BR-FIN-01`).
       - Banner cảnh báo nổi bật **`"Lãi chưa chính xác"`** khi `completeness.isComplete === false` hoặc bất kỳ chỉ số lõi `BR-FIN-03` > 0 (`missingOrderLineCostCount`, `missingMovementCostCount`, `missingShippingCostCount`, `unsettledCodOrdersCount`, `staleShippingOrdersCount`), liệt kê từng bộ đếm chi tiết và khối cảnh báo bổ trợ `unreturnedFailedShipmentsCount` (`G16`) nếu > 0.
    3. **Trọn vẹn 5 tab dưới `/finance` trong 1 PR (0 gói npm mới — biểu đồ SVG + CSS thuần, `GAP-P4-10`):**
       - **Tab 1 — Lãi / Lỗ (P&L · `GET /api/v1/admin/reports/pnl`):** Hiển thị đầy đủ thác lãi/lỗ `R1..NP`, chi tiết cấu phần `F`, biểu đồ thác SVG thuần hỗ trợ số âm có dấu (không clamp `< 0`), chỉ gọi API khi có đồng thời `finance.read` + `costs.read` (thiếu quyền hiển thị thông báo gating rõ ràng, 0 request `403`).
       - **Tab 2 — Kênh & Dòng tiền (`channels` & `cashflow`):** Chuyển chiều độc lập `sales_channel` / `acquisition_source` (không cộng gộp hai bảng theo `AC-P4-03`), hiển thị `profitAfterMarketingVnd` ("Lãi sau marketing", ghi chú chưa trừ `F`/`X` theo `GAP-P4-02`), `unmappedMarketingVnd` + chi tiết phân bổ (`GAP-P4-05`), biểu đồ thanh ngang SVG thuần; khối Dòng tiền (`cashflow`, hoạt động với chỉ `finance.read` mà không cần `costs.read`, tách riêng `expensesInPeriodVnd` theo `GAP-P4-11`).
       - **Tab 3 — Sản phẩm, Tồn chậm & Khách hàng (`products`, `slow-stock`, `customers`):** Chuyển đủ 4 chiều `groupBy` (`product|type|material|artisan`) + sắp xếp (`revenue|quantity|profit`); `slow-stock` có bộ lọc `days` (mặc định 90, `1..3650`, mốc nhanh `30/60/90/180`), hiển thị `inventoryValueVnd` + `missingAvgCostCount` + cảnh báo thiếu giá vốn; `customers` (`new`, `returning`, tỷ lệ mua lại, AOV, biểu đồ tỷ trọng SVG, 0 PII — hoạt động với chỉ `finance.read`).
       - **Tab 4 — Chi phí CRUD + Copy chi phí cố định tháng (`P4-01`):** Danh sách lọc theo kỳ/nhóm/kênh (`finance.read`), tạo/sửa/xóa chi phí (`finance.write`) có kiểm tra ngày mùng `01` cho nhóm `fixed`, bắt buộc kênh cho nhóm `marketing`, xử lý xung đột `xmin`/`rowVersion` (`409 concurrency_conflict`) kèm nút `"Tải lại bản mới nhất"`, nút `"Copy chi phí cố định tháng"` gửi `Idempotency-Key` UUID và hiển thị số khoản copy/trùng; hiển thị read-only khi chỉ có `finance.read`, và vẫn tạo/copy bình thường mà không gọi `GET /expenses` khi chỉ có `finance.write`.
       - **Tab 5 — Xuất Excel (`P4-05`, `BR-FIN-08`):** Chọn Năm (`2000..2100`) / Tháng (tùy chọn Cả năm hoặc từng tháng) / `includeBackfilled`, tải tệp `.xlsx` qua client **`parseAs: "blob"` + `URL.createObjectURL`** và dọn **`URL.revokeObjectURL`**, phân tích tên tệp ASCII an toàn từ `Content-Disposition` (chống path traversal, có fallback xác định), hiển thị nổi bật ghi chú `BR-FIN-08` `"Căn cứ ghi nhận do kế toán xác nhận"`, xử lý lỗi gồm `422 export_limit_exceeded` (hoạt động chỉ với `finance.read`).
    4. **Kiểm thử toàn diện (`GAP-P4-12`):**
       - Unit tests `node:test` (`apps/admin/tests/finance.test.tsx`).
       - Playwright E2E/UI tests (`apps/admin/tests/browser/finance.spec.ts`) bao phủ cả 5 tab, bộ chọn kỳ, banner `BR-FIN-03`, ma trận gating (`full` / `finance.read` only / `finance.write` only), CRUD + 409 conflict reload + copy fixed, tải blob `.xlsx` + `422`, Dashboard card, và 3 viewport (`1440x900`, `768x1024`, `390x844`) với `0` horizontal overflow và `0` vi phạm `axe-core` WCAG 2.1 AA.
  - **Ngoài phạm vi:**
    - Không thay đổi backend API, OpenAPI schema, DB migration hay thêm bất kỳ gói npm/NuGet nào.
    - Liên kết chiến dịch `campaignId` giữ cho Phase 5 (`P5-02`, `G03`).
- **Readiness & Decision References:**
  - Audited Full G1 spec SHA: `cadce575597738bf40ad7c45689482de5a5fbc3d` (`docs/analysis/spec-inventory.md`).
  - Dependencies đã merge tại BASE `b17fac9d0d0c7c96b344d0f16bca1078fc637772`: `P4-01` (Expenses CRUD + Copy Fixed), `P4-02` (P&L + Completeness), `P4-03` (Channels + Cashflow), `P4-04` (Products + Slow-stock + Customers), `P4-05` (Revenue Export `.xlsx`), `P2-16` (Dashboard).
  - Trạng thái quyết định tham chiếu:
    - `Phase 4 Decisions — Option A (GAP-P4-01..GAP-P4-12)`: `OWNER_APPROVED` (2026-12-06 — 0 DB migration, 0 gói NuGet/npm mới, biểu đồ SVG/CSS thuần, phân quyền fail-closed, làn G4 `A2`).
- **Requirements & Spec Traceability:**
  - `docs/spec/07-roadmap.md` (`P4-06`, `AC-P4-01..04`), `docs/spec/01-requirements.md` (`FR-FIN-01..08`), `docs/spec/04-business-rules.md` (`BR-FIN-01..08`), `docs/spec/05-api.md` (§4.8) -> `apps/admin/src/lib/navigation.ts`, `apps/admin/src/lib/api.ts`, `apps/admin/src/lib/finance-utils.ts`, `apps/admin/src/lib/finance-api.ts`, `apps/admin/src/components/finance/*.tsx`, `apps/admin/src/components/admin-screen.tsx`, `apps/admin/src/components/dashboard/dashboard-screen.tsx`, `apps/admin/src/app/globals.css`, `apps/admin/tests/finance.test.tsx`, `apps/admin/tests/browser/finance.spec.ts`.
- **Design Decisions & Shared Contracts:**
  - **Không thêm thư viện biểu đồ ngoài (`GAP-P4-10`):** Toàn bộ biểu đồ thác P&L, thanh ngang Kênh/Dòng tiền và thanh tỷ trọng Khách mới/Quay lại dựng bằng SVG + CSS thuần với `role="img"`, `<title>`, xử lý số âm có dấu (không clamp `< 0`) và vùng cuộn bàn phím `role="region" tabIndex={0}` đạt chuẩn WCAG 2.1 AA trên cả mobile `390px`.
  - **RBAC fail-closed phía client song hành server (`GAP-P4-07`):** Mọi query cần `costs.read` (`pnl`, `channels`, `products`, `slow-stock`) chỉ bật `enabled: canReadFinance && canReadCosts`, tránh bắn request `403` vô ích; `cashflow`, `customers`, `revenue-export` và danh sách `expenses` chỉ cần `finance.read`; người dùng chỉ có `finance.write` mở thẳng tab Chi phí với thao tác tạo & copy cố định mà không gọi `GET /expenses`.
  - **Cách ly bộ nhớ đệm TanStack Query:** Mọi query key nằm dưới tiền tố `["finance", ...]` (không bắt đầu bằng `"auth"`) để `AdminRuntime.clearOtherQueries()` tự động xóa sạch dữ liệu tài chính khi logout, `401`, đổi danh tính hoặc đổi quyền.
  - **An toàn tải tệp Blob `.xlsx`:** Dùng `openapi-fetch` `parseAs: "blob"` qua `AdminApi.forActor(actorId)` (`credentials: "include"`, `cache: "no-store"`), lọc tên tệp ASCII an toàn từ `Content-Disposition` (từ chối `/`, `\`, `..` và fallback xác định), và luôn gọi `URL.revokeObjectURL` trong khối `finally`.
- **Changed Assets:**
  - Navigation / Shell / Dashboard / API Errors / CSS:
    - `apps/admin/src/lib/navigation.ts`
    - `apps/admin/src/lib/api.ts`
    - `apps/admin/src/components/admin-screen.tsx`
    - `apps/admin/src/components/dashboard/dashboard-screen.tsx`
    - `apps/admin/src/app/globals.css`
  - Finance Library & Components:
    - `apps/admin/src/lib/finance-utils.ts`
    - `apps/admin/src/lib/finance-api.ts`
    - `apps/admin/src/components/finance/finance-screen.tsx`
    - `apps/admin/src/components/finance/finance-shared.tsx`
    - `apps/admin/src/components/finance/pnl-tab.tsx`
    - `apps/admin/src/components/finance/channels-cashflow-tab.tsx`
    - `apps/admin/src/components/finance/products-customers-tab.tsx`
    - `apps/admin/src/components/finance/expenses-tab.tsx`
    - `apps/admin/src/components/finance/revenue-export-tab.tsx`
  - Tests:
    - `apps/admin/tests/finance.test.tsx`
    - `apps/admin/tests/browser/finance.spec.ts`
  - Record:
    - `docs/plans/p4-06-implementation.md`
- **Migration / Recovery:** `none` (0 DB migration; 0 thay đổi backend/schema/gói phụ thuộc).
- **Pre-Freeze Evidence:**
  - **Ma trận kiểm thử:**
    - Unit (`apps/admin/tests/finance.test.tsx`, 8 nhóm test `node:test`): phân quyền menu `/finance` (`finance.read` / `finance.write`), biên múi giờ VN `Asia/Ho_Chi_Minh` (`2026-10-31T17:30:00Z` → `2026-11-01`, năm nhuận, chuyển giao năm, khoảng nửa mở `[from, to)`, chặn `> 5 năm`), ma trận gating quyền (`full` / `read` / `write`), đánh giá độ đầy đủ `BR-FIN-03` + `G16` + render banner, định dạng VND có dấu và hình học biểu đồ SVG thuần (số âm & toàn 0), phân tích tên tệp `Content-Disposition` (chống path traversal + fallback tháng/năm), validate form chi phí (`fixed` ngày mùng `01`, `marketing` bắt buộc kênh, VND nguyên dương nghiêm ngặt `/^\d+$/` — từ chối `"150.5"`, `"150,5"`, `"0"`, `"-100"`, `"1e5"`, chấp nhận `"150000"`), và `FinanceApi` (CSRF, `Idempotency-Key`, `parseAs: "blob"`, mapping `422 export_limit_exceeded`).
    - Playwright Browser & Accessibility (`apps/admin/tests/browser/finance.spec.ts`, 7 ca mới trên tổng 187 ca Admin Playwright):
      - Full owner đi trọn 5 tab, chuyển kỳ Tháng/Năm/Tùy chọn, banner `"Lãi chưa chính xác"` + `G16`, chuyển chiều kênh/nguồn + `unmappedMarketingVnd`, chuyển 4 chiều `groupBy` sản phẩm + lọc `days` tồn chậm + khách hàng 0 PII, CRUD chi phí + xử lý `409 concurrency_conflict` tải lại bản mới + copy chi phí cố định tháng (`Idempotency-Key`), tải blob `.xlsx` (kiểm `URL.createObjectURL` & `URL.revokeObjectURL`) + ghi chú `BR-FIN-08` + lỗi `422 export_limit_exceeded`.
      - Tài khoản chỉ có `finance.read`: 0 request tới các endpoint cần `costs.read`, Dòng tiền / Khách hàng / Xuất Excel / Chi phí chỉ xem hoạt động đầy đủ.
      - Tài khoản chỉ có `finance.write`: vào `/finance` từ menu và Dashboard card mới, mặc định tab Chi phí, 0 request `GET` báo cáo/danh sách chi phí, tạo chi phí & copy chi phí cố định thành công.
      - Hồi quy phân trang & hộp thoại chi phí: tự động đặt lại `pageIndex` về `0` (không gửi thừa request `page=2`) khi đổi kỳ báo cáo hoặc bật/tắt `includeBackfilled` ở tab Sản phẩm và Chi phí, đồng thời xóa sạch trạng thái lỗi `reloadFreshExpenseMutation` khi mở hộp thoại sửa/tạo chi phí khác.
      - Kiểm chứng 3 viewport (`1440x900`, `768x1024`, `390x844`) trên đủ cả 5 tab: `0` horizontal overflow và `0` vi phạm `axe-core` WCAG 2.1 AA (`wcag2a`, `wcag2aa`, `wcag21aa`).
  - **Kiểm chứng trước freeze:** Đã chạy các lượt `./scripts/verify-linux.ps1 -Mode frontend` trong quá trình phát triển (lint, typecheck, production build, `node:test`, Playwright + `axe-core` — khắc phục `scrollable-region-focusable` trên vùng cuộn SVG di động và `min-width: 0` chống tràn ngang 390px). Lượt kiểm chứng toàn phần gắn manifest (`./scripts/verify-linux.ps1 -Mode full -Manifest artifacts/p4-06/candidate.manifest`), `validate_docs` và kiểm toán `scripts/verify-evidence-audit.ps1` được ghi nhận tại báo cáo bàn giao và `artifacts/verify-linux/`.
- **Known Limitations, Residual Risks & Follow-ups:**
  - Trường `campaignId` của chi phí chưa bật chọn trên UI cho tới Phase 5 (`P5-02`, `G03`).
  - GitHub Actions CI và `Docker regression builds` là `NOT_RUN` ở bước local G3 và sẽ được xác minh đầy đủ khi publish PR sau khi có independent G4 PASS.
