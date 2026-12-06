# P3-18 — Runbook vận hành GA4 (sau consent), Google Search Console & Google Merchant Center

> **Phạm vi tài liệu:** Hướng dẫn vận hành cho hạng mục `P3-18` ([07-roadmap.md](../spec/07-roadmap.md)), gắn với `BR-SEO-77`, `BR-SEO-80/81`, `BR-SEO-87`, `BR-SEO-93`, `BR-SEO-94`, `BR-SEO-95` ([09-seo.md](../spec/09-seo.md)), `BR-MKT-09` ([04-business-rules.md](../spec/04-business-rules.md)) và checklist trước go-live ([06-infrastructure.md](../spec/06-infrastructure.md)).

## 1. Tiền điều kiện & Ranh giới cổng go-live (`G24`, `Q1–Q8`)

- **Chỉ mở lập chỉ mục tại gate go-live `P3-12`:** Giữ `SITE_INDEXABLE=false` trên môi trường dev/staging. Khi `SITE_INDEXABLE=false`, storefront trả `robots.txt` dạng `Disallow: /`, meta `noindex, nofollow` và toàn bộ `/sitemap.xml` rỗng (`AC-P3-09`). Chỉ bật `SITE_INDEXABLE=true` trên Production sau khi đã hoàn tất nội dung chính sách (`BR-CNT-03`), xóa dữ liệu demo và vượt checklist `P3-12`.
- **Trạng thái `G24` (`EXTERNAL_VERIFICATION` — `OPEN` / `NOT_RUN`):** Các yêu cầu xác minh pháp lý ngoài repo (Nghị định 13/2023/NĐ-CP, Luật Bảo vệ dữ liệu cá nhân 2025, thông báo website TMĐT với Bộ Công Thương, quy định chuyển dữ liệu ra nước ngoài khi gửi sự kiện phân tích tới Google, thuế/kế toán, và xác minh nhà cung cấp hạ tầng theo `DEC-19` / `NFR-12` / `NFR-13`) vẫn ở trạng thái **`EXTERNAL_VERIFICATION` / `OPEN`** cho tới cổng go-live `P3-12`. Tài liệu kỹ thuật và bài kiểm thử tự động trong repo **không** thay thế thẩm định pháp lý chuyên môn.
- **Trạng thái `Q1–Q8` (`OPEN` tới `P3-12`):** Tám câu hỏi vận hành/nghiệp vụ trong [00-README.md](../spec/00-README.md) §5 (`Q1` phí ship/freeship, `Q2` giới thiệu, `Q3` mức giảm giá nhân viên, `Q4` gọi xác nhận COD, `Q5` khách cũ, `Q6` kế toán, `Q7` tư vấn pháp lý consent, `Q8` nhà cung cấp hạ tầng) vẫn giữ trạng thái **`OPEN`** cho tới gate go-live `P3-12`.

---

## 2. Xác minh Google Search Console & Nộp Sitemap (`BR-SEO-93`, `BR-SEO-77`)

### 2.1 Khởi tạo thuộc tính Domain
1. Đăng nhập Google Search Console bằng **tài khoản Google chính của chủ shop** (chủ shop giữ quyền **Owner** cao nhất; nhân sự kỹ thuật hoặc nội dung chỉ được cấp quyền hạn chế khi cần).
2. Chọn **Add property -> Domain** và nhập tên miền gốc `<domain>` (bao trọn `shop.<domain>` và các subdomain liên quan). Không dùng loại URL-prefix nếu có thể xác minh DNS để đảm bảo bao phủ đầy đủ giao thức/host.
3. Sao chép bản ghi `TXT` dạng `google-site-verification=...`.
4. Trên Cloudflare DNS (khu vực quản trị domain của chủ shop):
   - Thêm bản ghi `TXT`, Name `@`, Content = chuỗi `google-site-verification=...`, TTL `Auto`.
   - Lưu ý: bản ghi `TXT` không qua proxy cam của Cloudflare nên có thể xác minh ngay khi DNS lan truyền.
5. Quay lại Search Console bấm **Verify** và lưu bằng chứng xác minh vào hồ sơ vận hành go-live `P3-12`.

### 2.2 Kiểm tra `robots.txt` và nộp `/sitemap.xml`
1. Kiểm tra trực tiếp trước khi nộp:
   - `https://shop.<domain>/robots.txt`: cho phép crawl công khai, chặn `/gio-hang`, `/thanh-toan`, `/tai-khoan`, `/tra-cuu-don`, `/r/`, `/api/` và khai báo `Sitemap: https://shop.<domain>/sitemap.xml` (`BR-SEO-12`).
   - `https://admin.<domain>/robots.txt`: trả `Disallow: /` kèm header `X-Robots-Tag: noindex, nofollow` (`BR-SEO-13`).
2. Trong Google Search Console, mở mục **Indexing -> Sitemaps**, nộp duy nhất sitemap index:
   - `https://shop.<domain>/sitemap.xml`
3. Xác nhận Google đọc thành công **đủ 9 sitemap con** theo `BR-SEO-77`:
   - `https://shop.<domain>/sitemap-products.xml` (chứa sản phẩm indexable, đã loại bản nháp/thin `< 150` từ/manual noindex, kèm thẻ `<image:image>`)
   - `https://shop.<domain>/sitemap-categories.xml`
   - `https://shop.<domain>/sitemap-collections.xml`
   - `https://shop.<domain>/sitemap-landing.xml` (chỉ gồm trang chủ đề `published` có `>= 4` sản phẩm khớp theo `BR-SEO-41`)
   - `https://shop.<domain>/sitemap-materials.xml`
   - `https://shop.<domain>/sitemap-artisans.xml`
   - `https://shop.<domain>/sitemap-articles.xml`
   - `https://shop.<domain>/sitemap-authors.xml`
   - `https://shop.<domain>/sitemap-pages.xml`
4. Dùng **URL Inspection** và **Rich Results Test** (`BR-SEO-76`) kiểm tra tối thiểu 1 URL đại diện cho mỗi loại trang (Trang chủ, Danh mục, Sản phẩm 1 biến thể, Sản phẩm nhiều biến thể `ProductGroup`, Sản phẩm độc bản đã bán `SoldOut`, Chủ đề, Chất liệu, Nghệ nhân, Bài viết `BlogPosting`, Tác giả `ProfilePage`).

---

## 3. Đăng ký Google Merchant Center & Chuẩn bị Feed (`BR-SEO-80`, nối `P3-15`)

1. **Tạo tài khoản Merchant Center:** Dùng tài khoản Google của chủ shop đăng ký Google Merchant Center Next. Khai báo tên cửa hàng, địa chỉ, SĐT, email liên hệ trùng khớp tuyệt đối với chân trang, trang Liên hệ và JSON-LD `Organization`/`Store` (`BR-SEO-97`).
2. **Xác minh & xác nhận quyền sở hữu website (`https://shop.<domain>`):**
   - Ưu tiên liên kết tự động qua cùng tài khoản Google đã xác minh Domain Property trên Search Console, hoặc xác minh bằng bản ghi DNS `TXT`.
   - **Không** dán thêm thẻ `<script>` bên thứ ba chưa qua consent vào storefront.
3. **Khai báo vận chuyển & đổi trả khớp cấu hình thực tế:**
   - **Shipping:** Khu vực Việt Nam (`VN`), khớp `shipping.flat_fee_vnd`, `shipping.free_threshold_vnd`, `seo.handling_days` và `seo.transit_days` đã chốt ở `Q1` / Admin Settings.
   - **Returns:** Khớp `returns.window_days` và chính sách đổi trả công khai tại `/trang/chinh-sach-doi-tra` (`DEC-12`: đổi trả cho các trường hợp vỡ/hỏng vận chuyển, lỗi sản phẩm, giao nhầm có bằng chứng ảnh/video).
4. **Nộp nguồn dữ liệu sản phẩm (`/feeds/google-merchant.xml` — triển khai ở `P3-15`):**
   - Sau khi `P3-15` hoàn tất và triển khai lên Production, cấu hình **Scheduled Fetch** trỏ tới `https://shop.<domain>/feeds/google-merchant.xml` (định dạng RSS 2.0 namespace `g:`, làm mới mỗi giờ theo `BR-SEO-80`).
   - Bật **Free product listings** (hiển thị miễn phí trên Google Shopping, Search, Images).
5. **Kiểm tra tuân thủ trước khi bật hiển thị:**
   - Xác nhận ảnh bìa sản phẩm không chèn chữ, logo hay watermark (`BR-SEO-80`, `BR-SEO-84`).
   - Đối chiếu giá hiệu lực, giá khuyến mãi (`g:sale_price` + thời hạn) và tình trạng hàng (`in_stock` / `out_of_stock`) trên feed khớp 1-1 với trang sản phẩm và JSON-LD (`BR-SEO-81`).

---

## 4. Cấu hình & Kiểm thử GA4, Consent Mode v2 và `tp_utm` (`BR-SEO-87`, `BR-SEO-94`, `BR-SEO-95`)

### 4.1 Cấu hình Measurement ID
- **Nguồn ưu tiên (Runtime Admin Settings):** Chủ shop cấu hình Measurement ID tại Admin Settings nhóm `seo`, khóa `seo.analytics` với JSON `{"ga4_measurement_id": "G-XXXXXXXXXX"}` (được kiểm định chặt theo biểu thức `^G-[A-Z0-9]{4,20}$` ở cả backend và storefront). Thay đổi này tự động phát `StorefrontInvalidate` cho tag `settings`.
- **Nguồn dự phòng (Runtime Env):** Có thể đặt biến môi trường runtime `GA4_MEASUREMENT_ID=G-XXXXXXXXXX` trong `.env.store` của container `store`. Biến này được đọc tại runtime server layout (không đóng băng khi `next build`). Nếu cả hai đều trống hoặc sai định dạng, storefront hoạt động bình thường và không nạp `gtag.js`.

### 4.2 Quy trình kiểm tra trước go-live (DevTools Network + GA4 DebugView)
Thực hiện trên cửa sổ trình duyệt ẩn danh (chưa có cookie cũ):

1. **Kiểm tra hard-gate trước khi đồng ý (`BR-SEO-87`, `BR-SEO-94`):**
   - Mở DevTools -> tab **Network** (bật *Preserve log*) và tab **Console**.
   - Truy cập `https://shop.<domain>/?utm_source=google&utm_medium=cpc&utm_campaign=golive_check`.
   - Xác nhận:
     - Banner cookie hiển thị với **2 nút ngang hàng** (`Từ chối` và `Đồng ý`).
     - Lọc Network theo `google` -> **0 request** tới `googletagmanager.com`, `google-analytics.com`, `analytics.google.com`.
     - Tab **Application -> Cookies** đã có cookie `tp_utm` (`SameSite=Lax`, `Secure` trên HTTPS, hạn 30 ngày) chứa đúng JSON URL-encoded trong tập 4 khóa cho phép (`utm_source`, `utm_medium`, `utm_campaign`, `referrer_host`), **độc lập** với việc đồng ý GA4 (`BR-MKT-09`, `BR-SEO-95`).
     - Tab Console có **0 lỗi Content-Security-Policy**.
2. **Kiểm tra luồng Từ chối & tính bất biến first-touch của `tp_utm`:**
   - Bấm **Từ chối** trên banner.
   - Xác nhận cookie `tp_consent` được lưu (`SameSite=Lax`, `Secure` trên HTTPS, hạn `180` ngày, payload `{"v":1,"analytics":false}`, 0 PII).
   - Truy cập tiếp `/danh-muc/<slug>?utm_source=facebook&utm_medium=social&utm_campaign=second_touch` và xem chi tiết sản phẩm.
   - Xác nhận vẫn **0 request** tới Google và `tp_utm` **không bị ghi đè** (giữ nguyên first-touch `google` / `cpc` / `golive_check`).
3. **Kiểm tra mở lại qua chân trang `"Cài đặt cookie"`, Consent Mode v2 và nạp `gtag.js`:**
   - Cuộn xuống chân trang, bấm nút **Cài đặt cookie** -> hộp thoại hiển thị trạng thái *Đang từ chối cookie phân tích*.
   - Bấm **Đồng ý**.
   - Xác nhận:
     - `tp_consent` cập nhật `{"v":1,"analytics":true}` (180 ngày, `SameSite=Lax`, `Secure`).
     - Network mới bắt đầu tải `https://www.googletagmanager.com/gtag/js?id=G-...` (`afterInteractive`) và kết nối tới `*.google-analytics.com` / `*.analytics.google.com` với **0 lỗi CSP**.
     - Consent Mode v2 cập nhật `analytics_storage="granted"` đồng thời giữ cứng `ad_storage="denied"`, `ad_user_data="denied"`, `ad_personalization="denied"`.
4. **Kiểm tra đủ 9 sự kiện thương mại điện tử `BR-SEO-94` trong GA4 DebugView (0 PII):**
   - Thực hiện 1 luồng mua thử trên môi trường staging/test và đối chiếu trong GA4 DebugView:
     1. `view_item_list` (trang danh mục / bộ sưu tập / tìm kiếm / chất liệu / nghệ nhân / chủ đề / hàng mới trang chủ)
     2. `select_item` (bấm vào thẻ sản phẩm trong danh sách)
     3. `view_item` (xem trang chi tiết `/san-pham/{slug}`)
     4. `add_to_cart` (thêm vào giỏ hàng trên trang sản phẩm hoặc tăng số lượng trong giỏ)
     5. `remove_from_cart` (giảm số lượng / xóa món / xóa giỏ hàng)
     6. `begin_checkout` (mở trang `/thanh-toan` có sản phẩm hợp lệ)
     7. `add_shipping_info` (chọn Tỉnh/Thành hoặc địa chỉ giao hàng — chỉ gửi `shipping_tier`, **0 địa chỉ/SĐT/tên**)
     8. `add_payment_info` (chọn phương thức thanh toán `bank_transfer` / `cod`)
     9. `purchase` (trang xác nhận `/dat-hang-thanh-cong/{orderCode}`: `transaction_id` = mã đơn, `value`, `currency="VND"`, `items[{item_id: SKU, item_name, item_variant, price, quantity}]`)
   - **Kiểm tra chống lặp `purchase`:** Bấm tải lại trang (`F5`) trên `/dat-hang-thanh-cong/{orderCode}` -> xác nhận **không** phát lại sự kiện `purchase` lần 2 (nhờ cờ chống lặp trên snapshot `tp_order_confirm:{orderCode}` trong `sessionStorage`).
   - **Kiểm tra 0 PII:** Rà toàn bộ tham số của cả 9 sự kiện trong DebugView và `window.dataLayer` — tuyệt đối không xuất hiện họ tên, SĐT, email, địa chỉ chi tiết hay ghi chú khách hàng.
5. **Kiểm tra thu hồi consent:**
   - Mở lại **Cài đặt cookie** ở chân trang -> bấm **Từ chối**.
   - Xác nhận Consent Mode v2 gửi ngay `analytics_storage="denied"`, bật cờ ngắt `window["ga-disable-<MeasurementId>"] = true`, và mọi thao tác điều hướng/mua sắm sau đó không gửi thêm sự kiện phân tích nào.
6. **Đối chiếu nguồn CRM không phụ thuộc GA4 (`BR-SEO-95`):**
   - Đặt thử 1 đơn khi khách **từ chối GA4** nhưng truy cập từ Google (`referrer_host` thuộc `google.com` / `google.com.vn` trong `tp_utm`) -> xác minh trong Admin/CRM khách mới vẫn được gán `acquisition_source = google_organic` theo `BR-MKT-09`.

---

## 5. Tài liệu tham chiếu

- [09-seo.md](../spec/09-seo.md) — `BR-SEO-77`, `BR-SEO-80/81`, `BR-SEO-87`, `BR-SEO-93`, `BR-SEO-94`, `BR-SEO-95`
- [04-business-rules.md](../spec/04-business-rules.md) — `BR-MKT-09`
- [06-infrastructure.md](../spec/06-infrastructure.md) — Checklist go-live & bảo mật vận hành
- [07-roadmap.md](../spec/07-roadmap.md) — `P3-12`, `P3-15`, `P3-18`
- [p3-10-infrastructure.md](p3-10-infrastructure.md) — Hạ tầng Production & ranh giới `G24` / `Q1–Q8`
