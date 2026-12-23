# DEC-STORE-PREVIEW-01 — Quyết định Owner cho bản dựng Storefront Redesign & Staging Preview (`feature/ui-store-minimal-v2`)

- **Trạng thái:** `OWNER_APPROVED` (2026-12-18).
- **Phạm vi:** Giao diện storefront `apps/store/**` cho nhánh `feature/ui-store-minimal-v2`; không thay đổi `docs/spec/*`, không thay đổi DDL/API backend và không tạo roadmap ID mới.
- **Tham chiếu spec:** `docs/spec/00-README.md`, `docs/spec/01-requirements.md`, `docs/spec/04-business-rules.md` (`BR-SEO-37`, `BR-SEO-87`, `BR-SEO-97`), `docs/spec/09-seo.md`.

## Bối cảnh

Trong quá trình rà soát G4 độc lập cho đợt tái thiết kế giao diện storefront `ui-store-minimal`, xuất hiện một số điểm giao diện phục vụ duyệt mẫu staging với Owner (nhãn hiệu mặc định mới, thanh Preview Studio ẩn sau menu `Tài khoản`, bộ 5 preset font chữ cho Preview Studio, và nội dung minh họa video/bài viết khi kho dữ liệu staging chưa có đủ media thật). Để không trộn lẫn quyết định tạm thời với đặc tả bền vững `docs/spec/`, Owner xác nhận rõ phạm vi được phép giữ tạm cho bản staging/preview và danh mục dọn sạch bắt buộc trước go-live.

## Quyết định Owner (`OWNER_APPROVED`)

| Hạng mục | Quyết định có hiệu lực | Ràng buộc và ngoại lệ |
|---|---|---|
| Nhãn hiệu storefront mặc định (`DEFAULT_BRAND_NAME`) | Dùng **`Trà Tâm Giao`** làm fallback thương hiệu mặc định trên toàn bộ storefront: metadata, header, footer, hero, checkout/consent và route ảnh OG `apps/store/src/app/og/route.tsx`. Khi backend cấu hình `PublicSettings.site.name`, ưu tiên giá trị từ backend. | Giữ nguyên `docs/spec/` cho đến khi có PR amendment spec chính thức; không dùng tên khác như `Trà Phú` ở bất kỳ vị trí nào trên storefront. |
| Preview Studio (`HoverPreviewSwitcher` & toggle `Tài khoản -> Tùy chỉnh giao diện`) | Cho phép giữ tạm trên nhánh staging/preview này, mặc định **tắt** (khóa cứng mặc định ở Setup 1 `shan-forest` / `two-tier-editorial` / `artisan-book`) và chỉ lazy-load khi người dùng bật hoặc có override cục bộ. | Không được ảnh hưởng ngân sách JS đầu trang (`BR-SEO-86` ≤ 150 KB gzip), SEO SSR, hay WCAG 2.1 AA (`role="menuitemcheckbox"` trong menu tài khoản). |
| Bộ 5 preset font cho Preview Studio (`@font-face` tự host) | Ngoại lệ tạm thời đối với `BR-SEO-87` (chỉ định 2 họ font qua `next/font/local`) để Owner đối chiếu trực tiếp 5 preset font tự host trên staging. | Toàn bộ font phải tự host dưới `apps/store/public/fonts/` (`font-src 'self'`, 0 request Google Fonts); chỉ giữ 10 file `.woff2` thực sự được tham chiếu và xóa 12 file `.woff2` trùng lặp không dùng. |
| Video review minh họa & thẻ hướng dẫn bổ sung trang chủ | Ngoại lệ tạm thời đối với `BR-SEO-37` cho `apps/store/src/lib/product-videos.ts` + `apps/store/public/videos/*` và `SUPPLEMENTAL_GUIDE_CARDS` trên trang chủ để minh họa bố cục trong giai đoạn chưa nhập đủ media/bài viết thật. | Không tạo đường dẫn chết, không mở rộng CSP `frame-src` ra domain bên ngoài (`frame-src 'self'`), và không bịa đặt thông tin NAP/doanh nghiệp (`BR-SEO-97`). |

## Hạng mục không thỏa hiệp (bắt buộc tuân thủ ngay trong PR này)

1. **Sắp xếp danh mục (`FR-CAT-10`):** Chỉ hỗ trợ `"newest" | "price_asc" | "price_desc"` khớp `StoreCatalogQueryParser.cs`, không phát `sort=popular` gây HTTP 400.
2. **Footer & NAP (`BR-SEO-97`, `BR-SEO-54`, `FR-CNT-02`):** Không hardcode số điện thoại, địa chỉ, giờ mở cửa hay email giả; chỉ hiển thị NAP từ `PublicSettings.site` và hiển thị đầy đủ danh mục cấp 1, `/kien-thuc`, `/nghe-nhan`, `/chat-lieu`, các trang chính sách và nút `Cài đặt cookie`.
3. **Bảo mật CSP (`apps/store/src/lib/seo/csp.ts`):** Giữ chặt `frame-src 'self'`, không thêm domain YouTube/bên thứ ba.
4. **Quyền riêng tư tồn kho & tuân thủ SEO:** Không lộ số lượng tồn kho chính xác; giữ đầy đủ JSON-LD, sitemap, canonical, robots, OG, và Consent Mode v2.

## Kế hoạch dọn sạch bắt buộc trước khi Go-Live Production

Trước khi phát hành production với dữ liệu khách hàng thật, bắt buộc mở một task/chore dọn sạch riêng (Tier A) gồm:

1. Gỡ bỏ hoàn toàn Preview Studio (`HoverPreviewSwitcher`, `preview-runtime.ts`, `preview-theme-config.ts`, `preview-studio-setups.ts`, toggle `Tùy chỉnh giao diện` trong menu tài khoản và `site-header-shell.tsx` nếu chỉ phục vụ Studio), giữ lại duy nhất giao diện đã chốt.
2. Thu gọn hệ font về đúng `BR-SEO-87` (tối đa 2 họ font tự host tải qua `next/font/local`, xóa các file `.woff2` không dùng trong `apps/store/public/fonts/`).
3. Gỡ bỏ video demo cục bộ (`product-videos.ts`, `public/videos/*`) và `SUPPLEMENTAL_GUIDE_CARDS` khi catalog/CMS đã có media và bài viết thật từ backend.
4. Nếu Owner chốt đổi tên thương hiệu lâu dài sang `Trà Tâm Giao`, mở PR amendment cập nhật đồng bộ `docs/spec/` theo quy trình governance.

## Ghi nhận thực hiện dọn sạch (2026-12-24)

Phần này chỉ ghi lại việc đã làm trong mã nguồn; không thay đổi quyết định Owner ở trên và không phải xác nhận go-live.

| Mục | Trạng thái | Chi tiết |
|---|---|---|
| 1. Preview Studio | Đã gỡ | Đã xóa thanh Preview Studio, ba tệp cấu hình `preview-*`, `site-header-shell.tsx` và mục `Tùy chỉnh giao diện`. Giao diện Setup 1 nay là CSS cố định; lựa chọn cũ còn lưu trong trình duyệt của khách không còn tác dụng. `apps/store/tests/browser/store-locked-look.spec.ts` kiểm màu, font, chiều cao header và kích thước hero bằng giá trị cố định. |
| 2. Hệ font | Đã thu gọn | Còn 2 họ font tự host là Merriweather (nội dung) và Noto Serif (tiêu đề), tải qua `next/font/local` trong `apps/store/src/app/fonts.ts`. Các tệp nằm ở `apps/store/src/app/fonts/`; thư mục `apps/store/public/fonts/` không còn. |
| 3. Video và thẻ hướng dẫn minh họa | Đã gỡ | Đã xóa `product-videos.ts`, `public/videos/*` và `SUPPLEMENTAL_GUIDE_CARDS`. Trang chủ chỉ hiện bài viết thật, trang sản phẩm chỉ hiện ảnh sản phẩm. Việc gỡ không chờ media và bài viết thật như mục 3 nêu; nội dung thật vẫn phải được nhập trước go-live. |
| 4. Tên thương hiệu trong `docs/spec/` | Chưa làm | Chưa có PR amendment. Cần Owner chốt tên lâu dài trước. |

Còn mở:

- Dòng bản quyền trong tệp font Merriweather giữ riêng tên "Merriweather" (Reserved Font Name). Cần người có chuyên môn đối chiếu với giấy phép SIL OFL 1.1, vì các tệp đang dùng có vẻ là bản rút gọn vẫn mang tên này.
- Chưa đo lại Lighthouse (`BR-SEO-85`) sau khi đổi cách tải font.
