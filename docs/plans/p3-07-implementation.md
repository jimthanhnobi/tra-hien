# P3-07 · Quản trị nội dung, bài viết và chuyển hướng

## Phạm vi và nguồn quyết định

- Tier A. BASE được duyệt `8dbc23a01b9404301e83dbf5223ffb6d541949d5` sau PR #63 (P3-06), worktree `D:\tra-hien-p3-07`, nhánh `feature/p3-07-content`. P3-07 đã tích hợp từ `807a65364ee9bef670d1d3a4f3b02084cc784020` sang `174151e6d1aa5c6cbb59333091bac13770bea3ca` sau PR #62. Đối chiếu Full G1 `4f6065f8576fc8f11f95d3b9fb400d456f6d1080`. Delta PR #60/#61 thuộc Orders, Customers và Returns. PR #62 giữ nguyên cây đặc tả. PR #63 cập nhật BR-PLT-02, BR-PLT-03 và dòng chuyển `confirmed → shipping`.
- D1–D5 `OWNER_APPROVED` trong phiên G2/G3 P3-07. D1 giới hạn tác giả ở danh sách, tạo nháp và xuất bản với tên/slug. D2 chốt chuyển trạng thái và quyền. D3 duyệt thêm `content.articles.cover_alt text NULL`. D4 chốt nguồn liên kết và thẻ sản phẩm. D5 chốt đích bài lưu trữ, chuyên mục, graph, cache và hit count. G27 đã được hòa giải trong P2-10.
- P3-07 cung cấp Admin UI và API nội dung, Store read API và dữ liệu để SSR. P3-08 sở hữu trang công khai, phản hồi HTTP 301/404 và dựng thẻ theo giá/tồn tại lúc đọc. P3-09 sở hữu canonical, robots, JSON-LD và sitemap khi đã có trang. P3-14 sở hữu hồ sơ đầy đủ của tác giả và trang chủ đề. Trang chính sách dùng dữ liệu tổng hợp khi kiểm thử. Nội dung công khai thật cần nghiệm thu vận hành riêng.

## Thiết kế và truy vết

| Nguồn | Hành vi và bằng chứng |
|---|---|
| FR-CNT-01/02, BR-CNT-01/03, API §4.7 | `ContentWriter` và `ContentEndpoints` xử lý chuyên mục, tác giả tối thiểu, vòng đời bài và trang. Kiểm dữ liệu khi xuất bản. Tác giả của bài công khai phải ở trạng thái `published`. |
| BR-CNT-01/02, BR-SEO-52/53 | `ContentRichText` kiểm cây Tiptap. Catalog sanitizer dựng HTML theo whitelist. `article_links` cập nhật nguyên tử cùng bài. Store API trả các phần HTML đã sanitize và tham chiếu thẻ theo thứ tự, không có giá hoặc tồn kho trong HTML. |
| API §1, DEC-14/16, NFR-04/09 | Admin dùng cookie staff sẵn sàng và CSRF cho mutation. `content.write` gửi duyệt và sửa nháp. `content.publish` xuất bản/lưu trữ. Khi sửa bản công khai cần cả hai. Dùng `xmin` làm `rowVersion` opaque. Audit ghi action, actor và các trường cho phép. |
| FR-CNT-04, BR-CAT-08, BR-CNT-06, BR-SEO-03 | `ContentRouting` dùng chung khóa graph `(8104,100)`. Ghi Content theo thứ tự khóa Content → aggregate → graph → redirect rows. Đích redirect thủ công cần khóa và xác nhận độ hiển thị. Ghi alias, audit và outbox cùng giao dịch. Cache lookup giới hạn số mục và TTL 5 phút, xóa hiệu lực sau commit. Ghi lượt tra theo batch trong tiến trình API. |
| API §2, DEC-21, 02 §5.9 | Store list/detail bài và trang chỉ đọc nội dung đã xuất bản. API Content phát `StorefrontInvalidate` cho slug cũ/mới và các danh sách liên quan. Kiểm chứng HTTP storefront và cache theo tag ở P3-08/P3-09 theo roadmap. |

## Migration và tích hợp

- `202612030757_P3_07_Content` tạo năm bảng trong schema hiện có. `article_categories`, `authors`, `articles`, `article_links` và `pages`. Kèm mapping EF, designer và snapshot. FK, trạng thái, slug, khóa liên kết và index theo Content DDL. Giữ nguyên `content.redirects` cùng grants. Migration đóng băng SQL preflight và grants cho năm bảng. Chạy bằng `tp_owner`, runtime `tp_app`, đọc backup `tp_readonly`.
- Up chạy trước khi đưa API Content vào sử dụng. Down chỉ dành cho DB dùng một lần và bỏ bảng phụ thuộc trước. Sau khi đã ghi dữ liệu thật, phục hồi theo backup hoặc roll-forward đã được phê duyệt. Đổi schema fingerprint qua migration này nên rollback image tự động theo policy same-schema của P3-10 chưa được xác lập.
- Tích hợp PR #62 giữ role guard, connection settings, `IClock`, health, Data Protection, Store settings và toàn bộ release tooling. Giải xung đột import DI và tái sinh OpenAPI/TypeScript từ API tích hợp. Toàn bộ 152 operation và 219 schema từ BASE khớp nội dung. P3-07 thêm 28 operation, gồm 4 GET Store.

## Ma trận kiểm chứng

- `ContentMigrationTests` đọc model EF, chạy Down và Up trên PostgreSQL 17, kiểm ownership và quyền dương/âm. `ContentEditorialTests` kiểm trạng thái, draft preview, CSRF, quyền sửa bản công khai, rowVersion, giới hạn excerpt/từ, media private, liên kết và policy giả lập.
- `ContentRichTextTests` kiểm cấu trúc, thẻ/mark/URL và render HTML. `ContentRedirectTests` kiểm 301 lookup contract, path đang tồn tại, chain/cycle, cache hit/miss, giao dịch cạnh tranh Catalog–Content và rollback. `OpenApiTests` kiểm 16 operation đọc Store và 180 operation API, giữ các assertion P2-10/P2-15/P3-10. Playwright `content.spec.ts` kiểm mobile editor, CSRF, preview và quyền xuất bản.
- Kết quả trước freeze gồm sinh và kiểm tra OpenAPI bằng mode api, đối chiếu 152 operation/219 schema, sinh SQL idempotent qua migrations.ps1 và EF xác nhận không có thay đổi model chờ migration. Test PostgreSQL 17 đã chạy Down/reapply và xác nhận ownership, grants, không có quyền PUBLIC và độ tương thích của bảng redirects. Ba ca Playwright Content trên Chromium đã qua tại lượt frontend trước freeze. Fixture script test-deploy.sh xác nhận giữ release trước khi backup, pull hoặc migrate thất bại.

## Sửa lỗi từ lượt kiểm chứng G3

- `RedirectLookupCache` lấy thời gian từ `IClock` qua DI hiện có theo đặc tả kiến trúc §5.1 và AC-P0-05. `ContentRedirectTests` điều khiển đồng hồ để xác nhận hit và miss vẫn dùng cache ngay trước mốc 5 phút và được đọc lại đúng mốc. Các ca kiểm invalidation sau commit, cạnh tranh graph và rollback vẫn được chạy.
- Các ca rollback Catalog ghim P1-01. Các ca nâng cấp và rollback lịch sử CRM và Refunds ghim mốc đã kiểm trước migration Content. `RefundsMigrationTests` đối chiếu bảng refunds từ TargetModel P2-07 với catalog PostgreSQL đúng mốc này, đồng thời giữ kiểm model/snapshot hiện hành. Các ca cũ vẫn kiểm dữ liệu, sequence, guard với object hoặc dữ liệu bên ngoài và quyền dương/âm.
- Test chạy tới migration mới nhất đối chiếu đủ chín ID của BASE và ID Content. `ContentMigrationTests` xác nhận tập bảng chính xác, giữ dòng redirect sẵn có, so ownership và ACL của đối tượng BASE qua Up, Down và tái áp dụng SQL idempotent, rồi kiểm quyền của năm bảng mới. Migration, Designer và DDL giữ nguyên trong đợt sửa.
- Lượt `FOCUSED_BACKEND` trước freeze pass 38 test kiến trúc và 348 test integration. Đối chiếu TRX theo tên test xác nhận cả 51 ca lỗi trước đều pass. Ca editorial chứa assertion payload jsonb, ca hết hạn cache và ca migration/ACL đều pass. Log `artifacts/verify-linux/20261203-231347-275-backend/verify.log` và ma trận `artifacts/p3-07/remediation/failure-matrix.md` lưu bằng chứng chi tiết.
- Lượt frontend trước freeze pass lint, typecheck, 60 test frontend, 119 ca Chromium và production build. Đối chiếu hợp đồng xác nhận 180 operation, giữ nguyên 152 operation và 219 schema từ BASE. Log frontend ở `artifacts/verify-linux/20261203-230043-661-frontend/verify.log`.

## Tích hợp PR #63

- Chín file incoming của P3-06 khớp BASE mới, gồm pipeline Notifications, test `CustomerOrderEmailTests`, hồ sơ P3-06 và amendment đã duyệt. Đối chiếu với 48 file P3-07 không có đường dẫn trùng. Sau tích hợp, 48 blob khớp snapshot trước khi cập nhật hồ sơ này. Các quyết định D1–D5, cache 5 phút qua `IClock`, quyền xuất bản CMS và mốc migration lịch sử giữ nguyên.
- `CustomerOrderEmailTests` dùng `P009Harness` trên bản sao schema mới nhất, đồng hồ kiểm thử và SMTP giả. Test dùng các đối tượng Orders, Shipments, Customers, Settings, Outbox và Notification Logs, không dựa vào số migration hay danh sách bảng Content. Build toàn solution đã biên dịch cả suite incoming.
- Chạy `verify-linux.ps1 -Mode api` trên BASE mới cho kết quả hai file sinh ra khớp từng byte với worktree. Hợp đồng giữ 180 operation tổng cộng, gồm đủ 152 operation và 219 schema từ BASE. Log ở `artifacts/verify-linux/20261203-235305-667-api/verify.log`.
- Kiểm EF ở chế độ offline xác nhận đủ 10 migration theo đúng thứ tự và không có thay đổi model chờ migration. SQL idempotent khớp SQL đã kiểm trên BASE trước sau khi chuẩn hóa xuống dòng, gồm đủ năm bảng Content mới và `content.redirects`. Ownership và grants đã được kiểm trên PostgreSQL ở lượt trước. Kiểm runtime trên BASE mới thuộc lượt FULL_ALL gắn manifest.
- Trên BASE trước, 2.231 test backend đã pass với 0 skip và đủ 51 ca từng lỗi pass lại. Snapshot đã kiểm, log và TRX lưu ở `artifacts/p3-07/pre-integration/verified-before-pr63/`. Kết quả và chẩn đoán sau freeze được lưu trong báo cáo bàn giao.

## Sửa năm finding từ Independent Blind-First G4

- **F1.** Form bài, trang, chuyên mục và tác giả giữ riêng bản đã mở, draft và dữ liệu server mới nhất. Mutation dùng `rowVersion` đã mở hoặc đã xác nhận. Refetch và `409 concurrency_conflict` giữ draft, hiện cảnh báo và yêu cầu nạp lại có chủ đích. Khi có sửa chưa lưu, người dùng xác nhận trước khi bỏ draft. Kết quả đến muộn giữ đúng phiên biên tập. Chromium có bảy ca hồi quy mới và ba ca CMS hiện có pass, gồm lưu bình thường, preview và xuất bản.
- **F2.** Bộ đọc rich text thu thập ảnh lồng trong cây. Khi lưu và xuất bản, `ContentWriter` đối chiếu từng URL chuẩn với storage key của ảnh công khai đã hoàn tất qua cổng Media hiện có. Ảnh private evidence, upload chưa hoàn tất và URL không khớp bị từ chối trước khi ghi. Chỉ ảnh hợp lệ được tính khi xuất bản trang chỉ có ảnh. Giữ nguyên kiểm ảnh bìa, sanitizer, audit, outbox và ranh giới transaction. Có test HTTP/PostgreSQL cho ảnh hợp lệ, các nhóm từ chối, kiểm lại khi xuất bản và tính nguyên tử.
- **F3.** Các đường đọc JSON của Content trả `400 application/problem+json` với `validation_failed` khi JSON sai cú pháp. Giữ auth, Ready, quyền, CSRF, giới hạn body, kiểu request nghiêm ngặt và metadata OpenAPI. Test HTTP liệt kê đủ 13 đường đọc body.
- **F4.** `MemoryCache` dùng cùng `IClock` cho hạn tương đối 5 phút của kết quả dương và âm. Giữ giới hạn dung lượng, invalidation sau commit và bộ đếm lượt theo batch. Test dùng đồng hồ giả kiểm sát mốc, đúng mốc và sau khi lùi đồng hồ. Ca lùi đồng hồ tái hiện lỗi trên snapshot G4.
- **F5.** Kiểm EF offline so toàn bộ relational model của P2-07 với model hiện hành. Chỉ chấp nhận lệnh tạo bảng hoặc index tương ứng năm bảng mới. So định nghĩa SQL do provider sinh với cấu trúc trong Up đã duyệt. Test âm thay kiểu cột và biểu thức CHECK lịch sử để kiểm chứng bộ so sánh bắt được drift. Các test PostgreSQL ghim mốc lịch sử, guard Down, quyền và bảo toàn dữ liệu giữ nguyên.

- Snapshot G4 48 file, báo cáo độc lập, FULL_ALL, TRX và probe được lưu trong `artifacts/p3-07/g4-remediation/reviewed-candidate/`. Probe cũ ghi nhận lỗi draft, ảnh không có asset và JSON lỗi thiếu Problem Details. Bằng chứng HTTP đối chiếu bản sửa được thu ở lượt PostgreSQL được Owner cấp slot.
- Mode api sinh lại đúng hai file hợp đồng từng byte. Đối chiếu đủ 180 operation, gồm 28 Content và toàn bộ 152 operation cùng 219 schema từ BASE. EF offline xác nhận đủ 10 ID, zero pending model changes và SQL idempotent khớp bản trước. Năm bảng mới cùng `content.redirects`, D1–D5, G27, `cover_alt` và phạm vi Down chỉ trên DB dùng một lần giữ nguyên.

- Kiểm chứng ứng viên cuối, số test và log có trong báo cáo bàn giao theo manifest. Triển khai và kiểm tra production thuộc mốc vận hành riêng.
