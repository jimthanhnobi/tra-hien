# P5-07: Đánh giá người mua thật — Immutable Implementation Record

## P5-07: Đánh giá người mua thật: link token, form, duyệt, hiển thị, `aggregateRating` (BR-SEO-90..92); migration `catalog.product_reviews`/`review_media` sau sales/CRM

- **Tier:** `A` (Làn G4 `ESCALATE` — chạm Migration `#15` DDL/grants `catalog.product_reviews`, `catalog.review_media`, `media.*` CHECK constraints, `ExpectedMigrationHistory.cs`, `infra/release/check-golive-repo.sh`, upload công khai chống IDOR/CSRF/rate-limit, `G20` Erase PII, và Storefront SEO JSON-LD `AggregateRating`/`Review`).
- **Approved BASE & Context:** `origin/main` SHA `ec12fda91a9d3f27312ba6d391bf2b965c676baf`, branch `feature/p5-07-product-reviews`, worktree `D:\tra-hien-p5-07`.
- **Ràng buộc cứng đã tuân thủ:** `0` gói NuGet mới, `0` gói npm mới; bảo toàn trọn vẹn các kiểm tra PR `#94` trong `infra/release/check-golive-repo.sh` (chỉ nâng mốc migration `14 → 15`) và toàn bộ bản sửa SEO PR `#95` trong `apps/store/src/lib/seo/jsonld/product.ts` & `apps/store/src/app/san-pham/[slug]/page.tsx`; giữ nguyên `docs/operations/p3-12-golive-checklist.md` (`HOLD_FOR_OWNER_EXTERNAL_SIGN_OFF` & `G24`/`Q7` `EXTERNAL_VERIFICATION`).
- **Scope / Out of scope:**
  - *Trong phạm vi:* Migration `#15` (`202612081000_P5_07_ProductReviews`) hoàn thiện mục tiêu `79` bảng non-IAM (+ `7` bảng IAM) trên `11` schema theo `docs/spec/03-database.md:3`; mở rộng `CHECK` `purpose` trên `media.assets` & `media.upload_sessions` thêm `'review'` (chỉ nhận ảnh `jpeg/png/webp/avif <= 5 MiB`, cấm SVG/video); Review Token `ITimeLimitedDataProtector` TTL `60` ngày + injected `IClock`; job `SendReviewRequestsJob` gửi email sau `delivered_at + 7 ngày` (lọc ứng viên hành động được trực tiếp trong SQL chống starvation); endpoint Admin `POST admin/order-lines/{id}/review-link` (`orders.write`) + nút lấy/sao chép link trên chi tiết đơn Admin; upload ảnh review an toàn (`POST store/reviews/upload-intents` & `.../complete`, Store CSRF + rate-limit `10/phút/IP`, tối đa `3` ảnh/review, khóa ownership `created_by = order_line_id` chống IDOR); trang gửi đánh giá `/danh-gia/[token]` (`noindex, nofollow`, miễn lowercase URL cho token phân biệt hoa/thường); duyệt/từ chối đánh giá Admin (`content.write`, tab **Đánh giá** tại `/content`) phát `StorefrontInvalidate(["product:{slug}"])`; xóa dữ liệu cá nhân `G20` qua `IReviewCustomerPrivacyPort` (tuân thủ `CrmModuleBoundaryRule`); hiển thị khối đánh giá & ảnh (`getImageProps` từ `next/image`) trên PDP `/san-pham/[slug]` bằng 100% Server Component (`+0 KB` client JS) cùng JSON-LD `AggregateRating`/`Review` chỉ xuất khi `approvedCount >= 1`.
  - *Ngoài phạm vi:* Zalo OA/ZNS tự động (Phase 6 `P6-03`), trả lời bình luận của shop trên PDP (không thuộc đặc tả `schema.sql`), thay đổi `docs/operations/p3-12-golive-checklist.md`.

## Readiness & Decision References

- **Audited Full G1 spec SHA:** `cadce575597738bf40ad7c45689482de5a5fbc3d` (`docs/analysis/spec-inventory.md:5`).
- **Spec Amendments thực hiện trong lát cắt:** Cập nhật `docs/spec/05-api.md` §2 và §4.7 theo căn cứ **`Owner-approved Option A (GAP-P5-02, GAP-P5-10, GAP-P5-11)`** (không sửa `docs/spec/schema.sql`).
- **Quyết định tham chiếu:**
  - `GAP-P5-02` (`OWNER_APPROVED`, Option A): Migration `#15` (`P5_07_ProductReviews`), cập nhật đồng bộ `ExpectedMigrationHistory.cs`, `CatalogInventoryDatabaseTests.cs`, `infra/release/check-golive-repo.sh` (`15` migrations).
  - `GAP-P5-10` (`OWNER_APPROVED`, Option A): mở rộng `media.*.purpose` thêm `'review'`, tái sử dụng `IMediaStorage` + `IMediaContentValidator`, giới hạn ảnh `jpeg/png/webp/avif <= 5 MiB`, tối đa `3` ảnh/review, cấm SVG/video, khóa ownership theo `order_line_id` chống IDOR, Store CSRF + rate-limit `10/phút/IP`.
  - `GAP-P5-11` (`OWNER_APPROVED`, Option A): Review Token `ITimeLimitedDataProtector` (`TeaPremium.Reviews.RequestToken.v1`, TTL `60` ngày), email mời sau `7` ngày (`is_backfilled = false`, `returned_quantity < quantity`, có `contact_email`, cập nhật `review_requested_at` idempotent), `G20` Erase qua `IReviewCustomerPrivacyPort` (`display_name = 'Khách hàng đã ẩn danh'`, xóa `review_media`, giữ nội dung & `aggregateRating`, phát `StorefrontInvalidate`), PDP 100% Server Component (`+0 KB` client JS), `/danh-gia/[token]` `noindex, nofollow`.
  - `G24` / `Q7` (`EXTERNAL_VERIFICATION`): giữ nguyên trạng thái chờ xác minh pháp lý ngoài repo.

## Requirements & Spec Traceability

- `docs/spec/schema.sql:144-179,1192-1212` & `docs/spec/03-database.md:3` → `CatalogInventoryEntities.cs`, `CatalogInventoryModel.cs`, `202612081000_P5_07_ProductReviews.cs`, `GrantsSql.cs`, `ExpectedMigrationHistory.cs`, `CatalogInventoryDatabaseTests.cs`, `infra/release/check-golive-repo.sh`.
- `BR-SEO-90`, `BR-SEO-91`, `BR-SEO-92` (`docs/spec/09-seo.md:194-199`) & `docs/spec/05-api.md` §2/§4.7 → `ProductReviewRules.cs`, `ProductReviewContracts.cs`, `ReviewRequestTokenService.cs`, `EfProductReviewStore.cs`, `ProductReviewEndpoints.cs`, `SendReviewRequestsJob.cs`, `NotificationContracts.cs`, `NotificationTemplates.cs`, `NotificationDeliveryHandler.cs`.
- `G20` / `BR-CRM-11` & `CrmModuleBoundaryRule` → `IReviewCustomerPrivacyPort.cs`, `EfReviewCustomerPrivacyPort.cs`, `CustomerPrivacyHandlers.cs`, `CompiledArchitectureTests`.
- `BR-SEO-71`, `BR-SEO-84..86` (`docs/spec/09-seo.md:162-167,185-191`) → `apps/store/src/lib/seo/jsonld/product.ts`, `apps/store/src/components/product-reviews-section.tsx`, `apps/store/src/app/san-pham/[slug]/page.tsx`, `apps/store/src/app/danh-gia/[token]/page.tsx`, `apps/store/src/components/review-submit-client.tsx`, `apps/store/src/app/robots.ts`, `apps/store/src/lib/seo/config.ts`.
- Admin Moderation & Manual Link → `apps/admin/src/components/content/reviews-panel.tsx`, `apps/admin/src/components/content/content-screen.tsx`, `apps/admin/src/lib/orders-api.ts`, `apps/admin/src/components/orders/order-detail.tsx`.

## Design Decisions & Shared Contracts

- **Khóa ownership ảnh review chống IDOR không cần cột DDL phụ:** Dùng `media.upload_sessions.created_by = order_line_id` và `media.assets.created_by = order_line_id` kết hợp `purpose = 'review'`. Cả `POST store/reviews/upload-intents/{id}/complete` (`403 forbidden`) và `POST store/reviews` (`422 invalid_review_media`) đều kiểm tra chặt quyền sở hữu theo `order_line_id` trích từ token đã xác thực chữ ký.
- **Tách lazy `IMediaStorage` trong `EfProductReviewStore`:** Chỉ resolve `IMediaStorage` khi thực sự tạo/hoàn tất upload hoặc đọc URL cho hàng `review_media`/ảnh bìa tồn tại, giúp luồng cấp link đánh giá, duyệt/từ chối và job gửi email 7 ngày không phụ thuộc cấu hình R2 khi không có media.
- **Bảo toàn ranh giới module CRM:** `IReviewCustomerPrivacyPort` đặt tại `TeaPremium.Application.Catalog`, cài đặt `EfReviewCustomerPrivacyPort` đặt tại `TeaPremium.Infrastructure.Catalog`; `EraseCustomerHandler` và `MergeCustomersHandler` ở `TeaPremium.Application.Crm` gọi qua port, giữ `TeaPremium.Infrastructure.Crm` sạch 100% trước kiểm tra IL `CrmModuleBoundaryRule`.
- **Chống starvation ở `SendReviewRequestsJob`:** Lọc đầy đủ điều kiện ngay trong truy vấn SQL (`origin='web'`, `is_backfilled=false`, `status='delivered'`, `delivered_at <= now - 7d`, `returned_quantity < quantity`, `contact_email` hợp lệ, khách chưa `erased`/`merged`, `review_requested_at IS NULL`, chưa có `product_reviews`) và khóa `FOR UPDATE` theo từng dòng đơn trong transaction độc lập.
- **Chống làm hỏng token trên Storefront proxy:** Bổ sung `/danh-gia/` vào `shouldSkipProxyNormalization` (`apps/store/src/lib/seo/config.ts`) và `robots.ts` để giữ nguyên chữ hoa/thường của token DataProtection và chặn index.
- **Audit & PII:** `AuditValuePolicy("catalog.product_reviews")` che `content`, `display_name`, `reject_reason`; email `review_request_customer` trong outbox chỉ lưu ciphertext token + hash email nhận (0 PII).

## Changed Assets

- **Database & Persistence:** `CatalogInventoryEntities.cs`, `CatalogInventoryModel.cs`, `GrantsSql.cs`, `AuditValuePolicy.cs`, `202612081000_P5_07_ProductReviews.cs`, `202612081000_P5_07_ProductReviews.Designer.cs`, `AppDbContextModelSnapshot.cs`.
- **Backend Domain / Application / Infrastructure / API:** `ProductReviewRules.cs`, `IReviewCustomerPrivacyPort.cs`, `ProductReviewContracts.cs`, `CustomerPrivacyHandlers.cs`, `NotificationContracts.cs`, `NotificationTemplates.cs`, `NotificationDeliveryHandler.cs`, `ReviewRequestTokenService.cs`, `EfReviewCustomerPrivacyPort.cs`, `EfProductReviewStore.cs`, `CatalogRegistration.cs`, `SendReviewRequestsJob.cs`, `StoreSecurity.cs`, `ProductReviewEndpoints.cs`, `ProductReviewOpenApi.cs`, `Program.cs`.
- **Spec & Generated API Client:** `docs/spec/05-api.md`, `packages/api-client/openapi.json`, `packages/api-client/src/generated/schema.ts`.
- **Storefront:** `apps/store/src/lib/server-api.ts`, `apps/store/src/lib/browser-api.ts`, `apps/store/src/lib/seo/jsonld/product.ts`, `apps/store/src/lib/seo/config.ts`, `apps/store/src/app/robots.ts`, `apps/store/src/components/product-reviews-section.tsx`, `apps/store/src/app/san-pham/[slug]/page.tsx`, `apps/store/src/app/danh-gia/[token]/page.tsx`, `apps/store/src/components/review-submit-client.tsx`.
- **Admin:** `apps/admin/src/components/content/reviews-panel.tsx`, `apps/admin/src/components/content/content-screen.tsx`, `apps/admin/src/lib/orders-api.ts`, `apps/admin/src/components/orders/order-detail.tsx`.
- **Release Gate & Tests:** `infra/release/check-golive-repo.sh`, `ExpectedMigrationHistory.cs`, `CatalogInventoryDatabaseTests.cs`, `OpenApiCoreContractTests.cs`, `OpenApiStoreContractTests.cs`, `CustomerPrivacyRulesAndValidatorsTests.cs`, `ProductReviewRulesAndValidatorsTests.cs`, `ProductReviewsIntegrationTests.cs`, `apps/store/tests/seo.test.tsx`, `apps/store/tests/browser/mock-store-api.ts`, `apps/store/tests/browser/store-reviews.spec.ts`, `apps/admin/tests/browser/content-reviews.spec.ts`.

## Migration / Recovery

- **Migration ID:** `202612081000_P5_07_ProductReviews` (Migration `#15`, cộng thêm vào sau `202612071000_P5_01_MarketingFoundation`, không sửa bất kỳ migration cũ nào).
- **Forward (`Up`):** Chạy preflight `tp_owner` → mở rộng CHECK `media.assets` (`ck_assets_purpose`, `ck_assets_size_by_kind`) & `media.upload_sessions` (`ck_upload_size_by_kind`) thêm `'review'` với trần `5 MiB` → tạo `catalog.product_reviews` (`UNIQUE(order_line_id)`, partial index `ix_reviews_product`) và `catalog.review_media` → cấp `GrantsSql.ProductReviews()` cho `tp_app` (`SELECT, INSERT, UPDATE, DELETE`, thu hồi `TRUNCATE, MAINTAIN`) và `tp_readonly` (`SELECT`) → chạy lại preflight kiểm tra không drift ACL.
- **Rollback (`Down`):** Chỉ thực thi bằng `tp_owner` khi không có dữ liệu `review` cần giữ: xóa `catalog.review_media`, xóa `catalog.product_reviews`, khôi phục 3 CHECK constraints `media.*` về 4 giá trị trước `P5-07`. Nếu đã có dữ liệu thật trên production, ưu tiên roll-forward hoặc ẩn tính năng thay vì `DROP TABLE`.
- **Thứ tự deploy:** Áp Migration `#15` bằng `tp_owner` trước khi rolling-update API và Storefront/Admin.

## Pre-Freeze Evidence

- **Ma trận kiểm thử:**
  - *Migration / Schema / Grants / Down-recovery:* `CatalogInventoryDatabaseTests` (79 non-IAM + 7 IAM tables / 11 schemas, `review` 5 MiB CHECK), `ProductReviewsIntegrationTests.Migration15_UpDownReUp_GrantsAnd79TablesAcross11Schemas`.
  - *Unit & Architecture:* `ProductReviewRulesAndValidatorsTests` (abbreviate name, MIME/5MiB cap, validators, email template), `CompiledArchitectureTests` (gồm `CrmModuleBoundaryRule`).
  - *End-to-end Backend PG17 (Happy / Bad / Boundary / RBAC / Anti-IDOR / CSRF / Rate-limit / G20 Erase / 7d Job & 60d Token TTL):* `ProductReviewsIntegrationTests` (`BR_SEO_90_91_GAP_P5_10_11_FullReviewLifecycle_UploadIdor_Moderation_Invalidate_And_G20Erase`, `GAP_P5_10_ReviewUploadRejectsSvgVideoAndOversizeFiles`, `GAP_P5_11_SendReviewRequestsJob_7DayWindow_FiltersInSql_Idempotent_And_60DayTokenExpiry`, `AuditValuePolicyRedactsReviewContentDisplayNameAndRejectReason`).
  - *Storefront SEO / UI / Playwright / Lighthouse CI:* `apps/store/tests/seo.test.tsx`, `apps/store/tests/browser/store-reviews.spec.ts`, `apps/store/tests/lighthouse/run-lighthouse.mjs`.
  - *Admin UI / Playwright:* `apps/admin/tests/browser/content-reviews.spec.ts`.
- **Kiểm chứng chính thức gắn manifest:** Sẽ chạy sau khi đóng băng `artifacts/p5-07/candidate.manifest` (`verify-linux.ps1 -Mode full -Manifest`, `verify-linux.ps1 -Mode e2e`, `bash infra/release/check-golive-repo.sh`, `verify-evidence-audit.ps1`, `validate_docs`) và ghi nhận đầy đủ trong báo cáo bàn giao G3.

## Known Limitations, Residual Risks & Follow-ups

- `GitHub Actions CI` và `Docker regression builds` không chạy ở local G3 (`NOT_RUN` cho tới bước `publish-pr`).
- Cổng pháp lý Việt Nam `G24`/`Q7` và Nhóm 2 `docs/operations/p3-12-golive-checklist.md` tiếp tục giữ trạng thái `HOLD_FOR_OWNER_EXTERNAL_SIGN_OFF` / `EXTERNAL_VERIFICATION`.
- `P5-07` là task khóa sổ Phase 5; tích hợp Zalo OA / ZNS tự động thuộc Phase 6 (`P6-03`).
