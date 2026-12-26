# 05 — Hợp đồng API

## 1. Quy ước chung

- Base path: `/api/v1`. Ba nhóm: `store/*` (công khai), `account/*` (khách đăng nhập), `admin/*` (nhân viên).
- JSON `camelCase`; tiền là số nguyên `...Vnd`; thời gian ISO 8601 UTC (`2026-11-16T07:00:00Z`); ngày thuần `yyyy-MM-dd` (giờ VN).
- OpenAPI sinh tự động tại `/openapi/v1.json` (chỉ bật ở Development và CI); TS client sinh vào `packages/api-client`.
- Phân trang: `?page=1&pageSize=20` (tối đa 100) → `{ items, page, pageSize, totalItems }`.
- Sắp xếp: `?sort=placedAt:desc`. Lọc: query string theo tên field.
- Concurrency: response trả `rowVersion` chuỗi mờ (nguồn xmin uint hoặc ConcurrencyStamp IAM, không SecurityStamp); client chỉ gửi lại, không phân tích; malformed → 400, stale → 409; PATCH/POST thay đổi aggregate gửi lại `rowVersion`; lệch → 409.
- Idempotency dùng header `Idempotency-Key: <uuid>` ở các endpoint **[idem]**. Header tùy chọn `Idempotency-Mode: replay-only` chỉ cho phép phát lại receipt khớp, còn hạn theo 02 §5.3, gồm `Location` ban đầu nếu có. Mode sai hoặc lặp trả `400 validation_failed`. Mode không đi vào fingerprint. Receipt thiếu hoặc quá hạn trả `409 idempotency_reconciliation_required` và yêu cầu đối chiếu trước khi gửi mới.
- Hợp đồng mode áp dụng cho các POST hiện có: tạo đơn Admin, reorder, ghi thu, hoàn tiền, đối soát COD, tạo phiếu đổi trả và xác nhận phiếu nhập.
- CSRF: mọi method không phải GET/HEAD từ trình duyệt gửi header `X-CSRF-TOKEN` (lấy từ `GET .../auth/csrf`).
- Lỗi: `application/problem+json`
  ```json
  { "type": "https://teapremium/errors/out_of_stock", "title": "Sản phẩm không đủ hàng",
    "status": 409, "code": "out_of_stock", "detail": "...", "traceId": "...",
    "errors": { "items[0].quantity": ["..."] },  "data": { ... } }
  ```

| HTTP | `code` tiêu biểu |
|---|---|
| 400 | `validation_failed` |
| 401 | `unauthenticated` |
| 403 | `forbidden`, `totp_required`, `phone_verification_required` |
| 404 | `not_found` |
| 409 | `concurrency_conflict`, `idempotency_key_reused`, `idempotency_reconciliation_required`, `invalid_status_transition`, `out_of_stock`, `price_changed`, `customer_phone_exists`, `account_exists`, `unique_piece_violation`, `cart_has_unavailable_items`, `author_staff_already_linked` |
| 422 | `publish_requirements_not_met`, `voucher_*`, `referral_*`, `discount_requires_owner`, `price_below_allowed`, `too_many_pending_orders`, `return_window_expired` |
| 429 | `rate_limited` |

## 2. Store API (không cần đăng nhập)

| Method | Path | Mô tả |
|---|---|---|
| GET | `store/settings` | Thông tin website công khai, phương thức thanh toán bật, phí ship, ngưỡng freeship |
| GET | `store/navigation` | Cây danh mục visible, collections visible |
| GET | `store/products` | Danh sách. Query: `landing`, `category`, `collection`, `type`, `material`, `artisan`, `priceMin`, `priceMax`, `attr.<code>=<optionCode\|min-max>`, `inStock=true`, `q`, `sort=newest\|price_asc\|price_desc`, `page`. Trả thêm `facets` (đếm theo filter) |
| GET | `store/products/{slug}` | Chi tiết: thông tin, thuộc tính hiển thị, variants (giá hiệu lực, giá gốc, `availability`: `in_stock`/`out_of_stock`/`sold`, `lowStock` đúng khi 0 < available ≤ 3), ảnh, SEO, sản phẩm liên quan |
| GET | `store/categories/{slug}`, `store/collections/{slug}` | Thông tin + SEO (sản phẩm lấy qua `store/products`) |
| GET | `store/materials`, `store/materials/{slug}` | Chất liệu |
| GET | `store/artisans`, `store/artisans/{slug}` | Nghệ nhân |
| GET | `store/articles`, `store/articles/{slug}` | Bài viết; `?category=`, `?relatedTo=product:{id}` |
| GET | `store/pages/{slug}` | Trang tĩnh |
| GET | `store/redirects?path=` | Tra redirect (storefront gọi khi 404) |
| GET | `store/provinces`, `store/provinces/{code}/wards` | Địa giới |
| GET | `store/search?q=` | Gợi ý nhanh: ≤ 8 sản phẩm, ≤ 3 bài viết |
| GET | `store/sitemap-data?type=` | Dữ liệu cho sitemap (slug, lastmod, ảnh) theo loại (BR-SEO-77) |
| GET | `store/landing-pages` | Danh sách trang chủ đề `published` (`?category=&material=&page=&pageSize=`, phục vụ BR-SEO-42) |
| GET | `store/landing-pages/{slug}` | Trang chủ đề + cờ `indexable` (BR-SEO-41); sản phẩm lấy qua `store/products?landing={slug}` |
| GET | `store/authors/{slug}` | Tác giả `published` + bài viết phân trang (`?page=&pageSize=`) |
| GET | `store/products/{slug}/reviews?page=&pageSize=` | Đánh giá đã duyệt + `aggregate {count, average}` + ảnh review (`Cache-Control: no-store`, `BR-SEO-90/91`) |
| GET | `store/reviews/request/{token}` · POST `store/reviews/upload-intents` `{token, fileName, mimeType, byteSize}` · POST `store/reviews/upload-intents/{id}/complete` `{token}` · POST `store/reviews` `{token, rating, content, assetIds[]}` | Form đánh giá qua link có token `ITimeLimitedDataProtector` TTL 60 ngày + upload ảnh review an toàn (`jpeg/png/webp/avif <= 5 MiB`, tối đa 3 ảnh, cấm SVG/video, khóa ownership theo `order_line_id`, Store CSRF + rate-limit `10/phút/IP`, `BR-SEO-90`) |
| GET | `store/feeds/google-merchant` | Dữ liệu feed (app store render thành `/feeds/google-merchant.xml`) |
| POST | `store/not-found` | Ghi log 404 (chỉ từ server store, header secret nội bộ) |
| POST | `store/vitals` | Ghi Web Vitals (rate limit, không PII) |
| GET | `/r/{code}` | (Route của app store, gọi `store/links/{code}/click`) BR-MKT-04 |
| GET | `/q/{code}` | (Route của app store, gọi `store/qr/{code}`) BR-CAT-16, *Owner-approved 2026-12-25* |
| GET | `store/qr/{code}` → `{slug, sku?}` hoặc 404 | Trang sản phẩm của tem QR (BR-CAT-16) |
| POST | `store/links/{code}/click` | Body `{visitorId?, userAgent?, referrerHost?, hasCookieConsent?}` → `{targetPath, setAttribution, visitorId?, clickedAt?}`; chỉ gọi từ server store (`X-Store-Internal-Secret`, rate-limit 60/phút/IP) |

**Catalog P1-14 (owner-approved).** Store API không công bố số tồn chính xác ở bất kỳ mức nào, gồm `onHand`, `reserved` và số lượng `available`. Không trả giá vốn, ngưỡng kho nội bộ hoặc lịch sử biến động. Thiếu dòng tồn đọc là 0. Chỉ trả `sold` khi có bằng chứng bán nghiệp vụ, nếu tồn khả dụng bằng 0 và chưa có bằng chứng thì trả `out_of_stock`. Product list/detail động trả `Cache-Control: no-store`.

Mỗi key lọc nhận một giá trị. `category`, `collection`, `material`, `artisan` dùng slug, `type` dùng code. Category gồm liên kết trực tiếp và hậu duệ qua nhánh visible, không trả tham chiếu category ẩn. `attr.<code>` nhận option code hoặc khoảng số inclusive theo đơn vị đã lưu, dùng dấu chấm thập phân. Chỉ xét definition active, visible, filterable. Key lặp, sai định dạng hoặc mơ hồ trả `400 validation_failed`. Predicate cấp product áp trên product. Thuộc tính variant, khoảng giá hiệu lực inclusive và `inStock=true` cùng khớp trên một variant đủ điều kiện. Thẻ và sort dùng giá đại diện theo BR-CAT-11, có thứ tự phá hòa ổn định và định danh variant đại diện. Facets đếm product distinct trên tập đã lọc đầy đủ trước phân trang, lấy giá trị variant từ tập variant khớp.

Giữ `search_text` chuẩn và AND token literal đã bỏ dấu theo BR-CAT-10, AC-P1-07. SKU/tên variant inactive có thể khớp product cha công khai. Response không trả variant inactive hoặc trường nội bộ đã khớp.

**Landing & Authors P3-14 (owner-approved).** `GET store/products?landing={slug}` kiểm định dạng slug (sai → `400 validation_failed`); trang chủ đề không tồn tại hoặc chưa `published` (`draft`/`archived`) trả `404 not_found`; trang chủ đề `published` kết hợp `filter` của trang với query catalog bằng phép `AND` trên cùng một variant đủ điều kiện (giao rỗng trả `200` rỗng, `Cache-Control: no-store`). `GET store/landing-pages` và `GET store/landing-pages/{slug}` trả `Cache-Control: no-store` cùng `indexable`, `robotsNoindex`, `matchingProductCount`, `belowMinimumProducts`, `seo` và không lộ `id`, `rowVersion`, `filter`, `introJson`, `bodyJson`. `GET store/authors/{slug}` trả tác giả `published` và bài viết phân trang, tuyệt đối không lộ `staffId`.

**Tracking Links & Attribution P5-01 (Owner-approved Option A — `GAP-P5-02/03/04`).** Migration `#14` (`P5_01_MarketingFoundation`) tạo toàn bộ 7 bảng `marketing.*` cùng 4 khóa ngoại hoãn `G03` (`fk_orders_tracking_link_id`, `fk_orders_campaign_id`, `fk_interactions_campaign ON DELETE SET NULL`, `fk_expenses_campaign_id`). `GET /r/{code}` là Route Handler động cô lập (`force-dynamic`, `Cache-Control: no-store`, `X-Robots-Tag: noindex, nofollow`, không phá Static/ISR của trang đích SEO) kiểm `isSafeInternalRedirectPath` 2 đầu và gọi nội bộ `POST store/links/{code}/click` (`X-Store-Internal-Secret` so sánh `SHA-256` + `FixedTimeEquals`, miễn CSRF trình duyệt, chặn qua proxy công khai, rate-limit `60/phút/IP`). Bot/crawler theo User-Agent không tăng `click_count`, không đặt cookie `tp_attr`/`tp_vid` và không ghi dòng `marketing.link_clicks`; người dùng thật dedupe `(link_id, visitor_id)` trong `5 phút`, đặt cookie `HttpOnly`/`SameSite=Lax` (`Secure` trên HTTPS) `tp_vid` và `tp_attr` (`Max-Age=2592000` = 30 ngày, 0 PII, không lưu IP). `POST store/checkout/orders` đọc `tp_attr` (còn hạn 30 ngày) gắn `orders.tracking_link_id`/`campaign_id` và áp thứ tự ưu tiên `acquisition_source` (`BR-MKT-09`). Cờ `marketing.attribution_requires_cookie_consent` (mặc định `false`, phản ánh tại `GET store/settings` → `marketing.attributionRequiresCookieConsent`) cho phép bật cổng đồng ý cookie `tp_consent` cho cả `tp_attr`/`tp_vid`/`tp_utm` không cần sửa mã; cổng pháp lý VN `G24`/`Q7` giữ nguyên trạng thái `EXTERNAL_VERIFICATION` (`PENDING_EXTERNAL_LEGAL_SIGN_OFF`).

**Đánh giá sản phẩm P5-07 (Owner-approved Option A — `GAP-P5-02`, `GAP-P5-10`, `GAP-P5-11`).** Migration `#15` (`P5_07_ProductReviews`) tạo `catalog.product_reviews` và `catalog.review_media` (cán đích 79 bảng / 11 schema theo `03-database.md:3`), đồng thời mở rộng `CHECK` `purpose` trên `media.assets` và `media.upload_sessions` thêm `'review'` (chỉ nhận ảnh `image/jpeg`, `image/png`, `image/webp`, `image/avif` `<= 5 MiB`, cấm tuyệt đối SVG và video). Token đánh giá ký bằng `ITimeLimitedDataProtector` (`TeaPremium.Reviews.RequestToken.v1`, TTL `60` ngày) gắn chặt `sales.order_lines` thuộc đơn đã `delivered`, `is_backfilled = false`, `returned_quantity < quantity`, chưa có đánh giá (`UNIQUE(order_line_id)`). `GET store/reviews/request/{token}` không lộ PII khách hàng (`Cache-Control: no-store`). Hai endpoint `POST store/reviews/upload-intents` và `POST store/reviews/upload-intents/{id}/complete` tái sử dụng 100% `IMediaStorage` + `IMediaContentValidator` (kiểm magic bytes + kích thước thực trước khi ghi vào R2 public `review/{productSlug}/...`), yêu cầu Review Token + Store CSRF (`G09`) + rate-limit `10/phút/IP`, tối đa `3` ảnh/đánh giá, và khóa chặt quyền sở hữu `media.upload_sessions.created_by = order_line_id` / `media.assets.created_by = order_line_id` chống IDOR khi hoàn tất và khi gửi `POST store/reviews` (trả `403 forbidden` hoặc `422 invalid_review_media`). `POST store/reviews` luôn tạo đánh giá ở trạng thái `pending` (`display_name` viết tắt kiểu `"Anh T."`), trả `409 review_already_submitted` nếu dòng đơn đã đánh giá. Khối hiển thị trên PDP `/san-pham/[slug]` là 100% Server Component (`+0 KB` client JS), chỉ xuất JSON-LD `aggregateRating`/`review` khi `approvedCount >= 1`; trang gửi đánh giá `/danh-gia/[token]` luôn gắn `noindex, nofollow`.

### Giỏ hàng và checkout (cookie `tp_cart`, CSRF)
| Method | Path | Mô tả |
|---|---|---|
| GET | `store/auth/csrf` | Token CSRF storefront (`AllowAnonymous`, `Cache-Control: no-store`, trả `{token: string, actorId: UUID \| null}`; nền chung Store/Account `G09`, cookie `__Host-tp_store_csrf` + header `X-CSRF-TOKEN`) |
| GET | `store/cart` | Giỏ đã tính lại (BR-CRT-03) |
| PUT | `store/cart/items/{variantId}` | Body `{quantity}`; 0 = xóa |
| DELETE | `store/cart` | Xóa giỏ |
| POST | `store/checkout/quote` | Body `{discountCode?, referralCode?, provinceCode}` → `{lines, merchandiseVnd, discountVnd, discountLabel, shippingFeeVnd, totalVnd, warnings[]}` (`G10` & P5-05 *Owner-approved Option A — `GAP-P5-09`*: gửi cả `discountCode` và `referralCode` → `400 validation_failed`; không nhận `phone` để chống oracle; `referralCode` kiểm định dạng/hiệu lực/đơn tối thiểu và kiểm tự giới thiệu + điều kiện khách mới khi có `CustomerCookie`) |
| POST | `store/checkout/orders` **[idem]** | Body: `{contact:{name, phone, email?}, shipping:{receiverName, receiverPhone, provinceCode, wardCode, addressLine}, saveAddress?, customerNote?, paymentMethod, discountCode?, referralCode?, acceptTerms, marketingConsent, expectedTotalVnd, website /*honeypot, phải rỗng*/}` → 201 `{orderCode, status, totalVnd, paymentMethod, paymentInstructions?: {bankName, accountNumber, accountName, amountVnd, transferContent, vietQrPayload, dueAt}}` |
| POST | `store/orders/lookup` | Body `{code, phone}` → đơn đã che (BR-IAM-05) |
| POST | `store/orders/lookup/cancel` | Body `{code, phone, reason?}` — chỉ khi `pending` |

## 3. Account API (cookie `CustomerCookie`)

| Method | Path | Mô tả |
|---|---|---|
| GET | `account/auth/csrf` | Token CSRF (`AllowAnonymous`, `Cache-Control: no-store`, trả `{token: string, actorId: UUID \| null}`, dùng chung nền `G09` cookie `__Host-tp_store_csrf` + header `X-CSRF-TOKEN`) |
| POST | `account/auth/register` | `{phone, fullName, password, email?}` (BR-IAM-03); gộp giỏ `tp_cart` (BR-CRT-04) và đăng nhập `CustomerCookie` |
| POST | `account/auth/login` | `{phone, password}`; khóa 15 phút sau 5 lần sai liên tiếp (`401 invalid_credentials`); gộp giỏ `tp_cart` |
| GET | `account/auth/google/start` | OIDC + PKCE (`?returnUrl=` chỉ nhận đường dẫn tương đối `/`), cấp cookie `__Host-tp_google_oidc` (TTL 10 phút) và chuyển hướng `302` sang Google |
| GET | `account/auth/google/callback` | Xác minh `state`/`nonce`/PKCE; tự link email trùng chỉ khi cả Google và tài khoản đích đã xác minh email & `active`; người mới cấp `__Host-tp_google_pending` (TTL 15 phút) và chuyển hướng hoàn tất hồ sơ |
| POST | `account/auth/complete-profile` | `{phone, fullName}` (đọc `__Host-tp_google_pending`, tạo/liên kết hồ sơ theo BR-IAM-03, gộp giỏ `tp_cart`) |
| POST | `account/auth/logout` | Thu hồi cookie `CustomerCookie` |
| POST | `account/auth/forgot-password` | `{email}` — luôn trả `202 Accepted` trung tính (`G31`); gửi link token `ITimeLimitedDataProtector` TTL 30 phút nếu email đã xác minh |
| POST | `account/auth/reset-password` | `{token, newPassword}` — dùng một lần dưới khóa `FOR UPDATE`, xoay `security_stamp` (BR-IAM-06) |
| POST | `account/auth/change-password` | `{currentPassword, newPassword}` — kiểm mật khẩu hiện tại, xoay `security_stamp` (BR-IAM-06) và cấp lại phiên hiện tại |
| POST | `account/auth/verify-email` | `{token}` — xác minh email bằng token TTL 24 giờ |
| GET/PATCH | `account/profile` | Tên, email (đổi email → xác minh lại); không đổi SĐT ở giai đoạn 2. Tài khoản chưa xác minh SĐT mà liên kết hồ sơ có từ trước: `fullName`/`customerCode` là `null`, `profileLocked = true`, `PATCH fullName` trả `403 phone_verification_required`, `PATCH email` chỉ đổi email tài khoản (BR-IAM-04, *Owner-approved 2026-12-26*) |
| POST | `account/profile/send-email-verification` | Gửi email xác minh (TTL 24 giờ) cho email hiện tại chưa xác minh |
| GET/POST/PATCH/DELETE | `account/addresses[/{id}]` | Sổ địa chỉ (BR-IAM-04: cô lập `created_at >= account.created_at` khi chưa mở khóa lịch sử; tối đa 20 địa chỉ) |
| GET | `account/orders`, `account/orders/{code}` | Lịch sử đơn hàng (BR-IAM-04: chỉ đơn `customer_account_id` khi `history_unlocked_at IS NULL`, toàn bộ đơn `customer_id` khi đã mở khóa) |
| POST | `account/orders/{code}/cancel` | Hủy đơn khi `pending` và `confirmedPaidVnd == 0` |
| GET | `account/referral` | Mã giới thiệu, thống kê năm (`rewardedThisYear`/`yearlyRewardCap`), danh sách voucher đang có gắn/dùng được và lịch sử giới thiệu **0 PII** của khách hàng (P5-05, `Cache-Control: no-store`). Tài khoản chưa mở khóa lịch sử → `403 phone_verification_required` (BR-IAM-04, *Owner-approved 2026-12-26*) |
| GET/PUT | `account/consents` | Ma trận 4 kênh (`zalo_personal`, `email`, `sms`, `zalo_oa`) × 2 mục đích (`marketing_new_products`, `marketing_promotions`) — `GET` trả `{doNotContact, items:[{channel, purpose, granted, status, source, capturedAt, grantedAt, revokedAt}]}` (không lộ `evidence`/`capturedBy`); `PUT` `{items:[{channel, purpose, granted}]}` tự đặt `source='account'`, `evidence='account_settings'` (che trong audit), giữ nguyên nguồn cũ cho cặp không đổi, và tự ghi `crm.data_requests(request_type='withdraw_consent', status='completed', channel='account')` cùng transaction khi có cặp chuyển `granted → revoked` (*Owner-approved Option A: GAP-P5-05*, P5-06). Tài khoản chưa xác minh SĐT mà liên kết hồ sơ có từ trước: cả `GET` và `PUT` trả `403 phone_verification_required` (BR-IAM-04, *Owner-approved 2026-12-26*) |

> **Ghi chú §3 P3-05 (owner-approved):** Toàn bộ `/api/v1/account/*` luôn trả `Cache-Control: no-store` và chỉ xác thực bằng `CustomerCookie` (`__Host-tp_customer`, `HttpOnly`, `Secure`, `SameSite=Lax`, sliding 30 ngày, `OnValidatePrincipal` kiểm live `active` + `security_stamp` + hồ sơ khách chưa `erased`/`merged`); `AdminCookie` không xác thực được `/api/v1/account/*` và `CustomerCookie` không xác thực được `/api/v1/admin/*`. Email bảo mật (`account_password_reset`, `account_email_verification`) chỉ lưu ciphertext token trong outbox và không bị chặn bởi cổng `CustomerEmailEnabledFromUtc`. `POST admin/customers/{id}/verify-account-phone` (`customers.write`, CSRF, `{note: 3..500}`, idempotent) đặt đồng thời `phone_verified_at` và `history_unlocked_at` và che `note` trong audit log.

> **Ghi chú §3 P5-06 (`Owner-approved Option A (GAP-P5-05/03)`):** Checkout giữ gọn 1 checkbox opt-in `zalo_personal / marketing_new_products` mặc định chưa tích (`G06`, `P3-02`) kèm liên kết tới `/tai-khoan?tab=privacy` để quản lý đầy đủ ma trận 4×2. Các cặp chưa từng cấp (`not_set`) gửi `granted=false` hoặc cặp đã `revoked` gửi lại `false` hoặc bật lại `revoked → granted` không tạo `crm.data_requests(withdraw_consent)`. Cổng xác minh pháp lý Việt Nam `G24`/`Q7` (NĐ 13/2023/NĐ-CP & Luật BVDLCN 2025) giữ nguyên trạng thái `EXTERNAL_VERIFICATION` trước khi vận hành dữ liệu thật.

## 4. Admin API (cookie `AdminCookie`, CSRF, permission)

Cột **Quyền** là permission tối thiểu. Mọi response có giá vốn/lãi chỉ trả các field đó khi có `costs.read`.

### 4.1 Auth và nhân viên
| Method | Path | Quyền |
|---|---|---|
| GET | `admin/auth/csrf` → `{token: string, actorId: UUID \| null}`, `Cache-Control: no-store`. `actorId` lấy từ cùng principal AdminCookie dùng để cấp token, yêu cầu chưa đăng nhập nhận `null`. | — |
| POST | `admin/auth/login` `{email, password, totpCode?}` | — |
| POST | `admin/auth/logout` · GET `admin/auth/me` (user, roles, permissions; không có ownerMfaCoverageOk trong P0) | đăng nhập |
| POST | `admin/auth/totp/setup` · `admin/auth/totp/verify` `{code}` | đăng nhập |
| POST | `admin/auth/change-password` `{currentPassword,newPassword}` | đăng nhập |
| GET/POST/PATCH | `admin/staff[/{id}]` (tạo, khóa, đổi vai trò, reset mật khẩu); POST `{email,displayName,initialPassword,roles}` | `staff.manage` |
| GET | `admin/audit?entityType=&entityId=&actorId=&from=&to=` | `audit.read` |

Phạm vi triển khai cho P2-15: `GET admin/audit?entityType=sales.orders&entityId=<uuid>&page=&pageSize=`; `entityType` và `entityId` bắt buộc; quyền `orders.read` + `audit.read`. Trả trang bản ghi audit của đúng đơn, gồm thời điểm, actor, hành động và thay đổi trước/sau theo allowlist đã lọc; `Cache-Control: no-store`. Các bộ lọc và loại thực thể khác nằm ngoài lát cắt này.

Tạo thêm owner (không bắt buộc) dùng POST `admin/staff` với `roles=["owner"]` bởi owner đã hoàn tất onboarding, cookie `AdminCookie` + CSRF; owner mới có phiên riêng đổi mật khẩu và verify TOTP. Không giả định có Staff UI. Không có endpoint HTTP reset MFA; CLI `reset-staff-mfa` và cờ coverage **không nằm trong P0** theo B01/BR-IAM-07/08. API hiện hữu về staff, login, password, TOTP và phân quyền giữ nguyên.

### 4.2 Catalog
| Method | Path | Quyền |
|---|---|---|
| GET/POST/PATCH | `admin/product-types[/{id}]`, `.../{id}/attributes[/{attrId}]`, `.../attributes/{attrId}/options[/{optId}]` | read: `catalog.read`; ghi: `catalog.write` |
| GET/POST/PATCH | `admin/categories[/{id}]`, `admin/collections[/{id}]`, `.../{id}/products` (PUT danh sách + thứ tự) | như trên |
| GET/POST/PATCH | `admin/materials[/{id}]`, `admin/artisans[/{id}]`; POST `.../{id}/publish` | read: `catalog.read`; ghi: `catalog.write`; publish: `catalog.publish` |
| GET | `admin/categories\|materials\|artisans/{id}/usage` (số mục con, số sản phẩm, lý do chặn xóa) | `catalog.read` |
| DELETE | `admin/categories\|materials\|artisans/{id}` `{rowVersion, replacementId?, confirmName?}` → 200 kèm số sản phẩm đã chuyển và đường dẫn redirect; `409 catalog_has_children\|catalog_has_products\|catalog_used_by_landing_page` (BR-CAT-06) | `catalog.write`; danh mục còn sản phẩm: `owner` |
| GET | `admin/products?q=&status=&type=&category=&material=&artisan=&stock=low\|out\|in` | `catalog.read` |
| GET | `admin/products/insights?ids=` (tối đa 100: giá sau giảm, tồn kho theo quyền kho, điểm SEO từ lần chấm gần nhất, tổng số theo mức) | `catalog.read` |
| POST | `admin/products/labels` `{productIds?, variantIds?}` (tối đa 500 mã, chỉ đọc) → `{storeBaseUrl, testAddress, labels[], missingIds[]}` (BR-CAT-16, *Owner-approved 2026-12-25*) | `catalog.read`; `onHand` cần thêm `inventory.read` + `inventory.write` |
| GET | `admin/products/selection?q=&status=&type=&category=&material=&artisan=&stock=` → `{items[{id, name, codes[{sku, name}]}], totalItems}`: 500 sản phẩm đầu của danh sách cùng bộ lọc, cùng thứ tự (BR-CAT-17, *Owner-approved 2026-12-25*) | `catalog.read`; `stock=low` cần `inventory.write` |
| POST | `admin/products/export` `{productIds[]}` (1–500, chỉ đọc) → xlsx, `no-store` (BR-CAT-17, *Owner-approved 2026-12-25*) | `catalog.read`; cột tồn cần `inventory.read` + `inventory.write` |
| POST | `admin/products` `{productTypeId, name, ...}` → tạo draft + 1 variant mặc định | `catalog.write` |
| GET/PATCH | `admin/products/{id}` (thông tin, thuộc tính, danh mục, SEO, quan hệ) | `catalog.read`/`write` |
| POST | `admin/products/{id}/publish` → 200 kèm warnings[] (thin_description_noindex) hoặc 422 publish_requirements_not_met kèm **toàn bộ** lỗi BR-CAT-04; metadata không nới | `catalog.publish` |
| POST | `admin/products/{id}/archive` `{redirectTo?}` · `.../restore-draft` | `catalog.publish` |
| GET/POST/PATCH | `admin/products/{id}/variants[/{variantId}]` (giá chỉ sửa được khi có `pricing.write`) | `catalog.write` |
| POST/PATCH/DELETE | `admin/products/{id}/media[/{mediaId}]`, POST `.../media/{mediaId}/cover`, PUT `.../media/order` | `catalog.write` |
| POST | `admin/products/import?dryRun=true\|false` (multipart xlsx/csv) | `catalog.write` |
| GET/POST/DELETE | `admin/variants/{id}/sale-prices[/{id}]` | `pricing.write` |
| POST | `admin/media/upload-intents` `{fileName, mimeType, byteSize, purpose, slugHint?, folder?, productId?}` → `{uploadId, putUrl, headers, expiresAt}` | `catalog.write` hoặc `content.write` hoặc `returns.write` (purpose=evidence) |
| POST | `admin/media/upload-intents/{id}/complete` → asset | như trên |
| PATCH | `admin/media/{id}` `{defaultAlt}` (ALT mặc định ≤ 125 ký tự, BR-SEO-83; ảnh evidence/review trả 404) | `catalog.write` hoặc `content.write` theo purpose của ảnh |
| GET | `admin/media?q=&purpose=&covers=` (`covers=true`: chỉ ảnh đang là ảnh bìa/chân dung của danh mục, bộ sưu tập, chất liệu, nghệ nhân) | `catalog.read` |

PATCH `admin/products/{id}/variants/{variantId}` chuyển biến thể hiện hữu từ thường sang độc bản (`isUniquePiece: false → true`) cần `catalog.write`, `inventory.read` và `inventory.write`. Thiếu quyền trả 403 trước khi kiểm tồn (BR-INV-09, §4.3). Tạo biến thể độc bản, giữ nguyên phân loại và chuyển độc bản về thường dùng quyền Catalog hiện hành. Quyền `costs.read` không cần cho thay đổi phân loại.

P1-07 (FR-CAT-09, BR-CAT-13): bắt buộc dryRun=true hoặc false và đúng một trường file. Hỗ trợ CSV UTF-8 có BOM tùy chọn và XLSX trang SanPham. Tối đa 5 MiB, 500 dòng dữ liệu, 100 cột và 32 MiB XLSX giải nén. Chặn công thức và macro. StaffReady và CSRF áp dụng cho cả hai chế độ. Giá cần pricing.write, SKU nhập tay cần owner. Trả 200 kèm summary/groups/rows cho tệp đọc được, kể cả lỗi một phần. Lỗi có row, column, code, message. Cấu trúc lỗi 400, quá giới hạn 413, định dạng không hỗ trợ 415. Preview nêu createDraft/skipGroup, slug dự kiến, mã tay hoặc generateOnApply và nguy cơ tạo trùng. Apply trả ID và SKU đã commit, dừng các nhóm còn lại nếu kết quả commit không xác định.

P1-05 clarification owner-approved 20/11/2026: Admin product `q` dùng token-AND literal theo 03 §3.7/AC-P1-07. Archive `redirectTo` omitted/null dùng fallback BR-SEO-22; explicit target phải resolve đến một trong năm public Catalog route được BR-SEO-22 cho phép. Invalid/nonpublic leaf trả `400 validation_failed` (`errors.redirectTo`); self/cycle trả `409 redirect_conflict`; destination contention/discovery thay đổi trả `409 concurrency_conflict` để client tải lại/retry. Mọi failure rollback status/history/rowVersion/redirect/audit/outbox. Quyền và opaque rowVersion hiện hành không đổi.

P1-04 (FR-CAT-02/03/08): GET categories/collections/materials/artisans dùng `catalog.read`; ghi CRUD và PUT danh sách sản phẩm của collection dùng `catalog.write`. Material/artisan từ `draft` hoặc `archived` sang `published` chỉ qua POST `.../{id}/publish` với `catalog.publish`; POST tạo mới/PATCH bằng `catalog.write` không được đưa entity sang published để vượt quyền. Kiểm name/slug, kind của material và schema constraints; rich HTML sanitize ở server, media nếu có phải là ảnh hợp lệ dùng công khai. Điều kiện product BR-CAT-04 không áp sang material/artisan. SEO trống theo fallback BR-SEO-31/32; nội dung dưới 400 từ plain text đã sanitize trả cảnh báo chất lượng nội dung, không chặn publish và không tự set `robots_noindex` (BR-SEO-35). Category/collection dùng hidden/visible qua `catalog.write`, không thêm endpoint /publish. Mọi public transition giữ `first_published_at` theo BR-CAT-08; khi archive chỉ tự thêm redirect cho material/artisan theo BR-CAT-08 mục 5 (Owner-approved 25/12/2026).

**P1-04 — response publish material/artisan.** Hai endpoint POST `admin/materials/{id}/publish` và `admin/artisans/{id}/publish` trả HTTP **200** sau public transition thành công. Các field nghiệp vụ bắt buộc là `id`, `status`, `warnings`; quy ước `rowVersion` opaque của aggregate vẫn theo §1. Ví dụ phần nghiệp vụ khi đạt mục tiêu nội dung:

```json
{
  "id": "<entity-id>",
  "status": "published",
  "warnings": []
}
```

Nếu dưới 400 từ, vẫn HTTP 200, `status = published`; `warnings` chứa đúng một object cảnh báo số từ với cấu trúc sau (ví dụ artisan 399 từ):

```json
{
  "code": "content_below_recommended_words",
  "field": "bioHtml",
  "actualWords": 399,
  "recommendedWords": 400
}
```

Material dùng `field = descriptionHtml`, artisan dùng `field = bioHtml`; `actualWords` là số nguyên không âm từ phép đếm BR-SEO-35 trong `09-seo.md`, `recommendedWords` luôn 400. Nguồn duy nhất là `description_html`/`bio_html`: sanitize server, loại toàn bộ script/style, trích visible text có ranh giới block, decode entities, chuẩn hóa Unicode/NBSP rồi gộp whitespace và đếm token không rỗng. Không tính summary/SEO/product listings/related articles/boilerplate. NULL/rỗng/text rỗng sau sanitize → 0 từ và warning; 399 → warning; 400/401 → `warnings: []`. Không dùng `thin_description_noindex`, không tự bật/tắt `robots_noindex` hoặc thêm publish blocker vì số từ/nguồn SEO optional rỗng.

SEO fallback material/artisan thực hiện đúng BR-SEO-31/32 trong `09-seo.md` (DEC-21): explicit SEO ưu tiên, bỏ qua nguồn trống, dùng tên thực tế và brand cấu hình nếu có; artisan không suy chất liệu chính từ sản phẩm. Không ghi fallback đè các field SEO Admin đã lưu. Cảnh báo chỉ có trên response thành công, không thay auth/CSRF/validation/transaction: thiếu đăng nhập/quyền hoặc CSRF không hợp lệ vẫn bị từ chối theo §1/§4 và không publish.

Upload/complete tuân 02 §5.10/schema: ảnh ≤15 MiB, evidence mp4/quicktime ≤50 MiB, kiểm object thực, private/presigned GET có kiểm quyền. Product/variant write/publish/kích hoạt tuân BR-CAT-14/15; inactive/giá NULL không đưa storefront/cart/order/feed/JSON-LD, không tự đổi SKU khi sửa type/material/thêm variant.

### 4.3 Kho
| Method | Path | Quyền |
|---|---|---|
| GET | `admin/inventory?q=&status=low\|out\|in&type=` (DTO theo quyền bên dưới) | `inventory.read` |
| GET | `admin/inventory/alerts?limit=` (tồn thấp, lệch đối soát sổ kho, số `InventoryAlert` dead; không trả giá vốn) | `inventory.read` + `inventory.write` |
| GET | `admin/inventory/{variantId}/movements?type=&from=&to=` | `inventory.read` + `inventory.write`; giá vốn cần `costs.read` |
| POST | `admin/inventory/lookup` `{lines[]}` (1–500 dòng, mỗi dòng ≤ 1000 ký tự, chỉ đọc) → `{lines[{index, status: matched\|choose\|not_found, matchedBy, match, suggestions[≤5], suggestionTotal}]}` (BR-INV-17, *Owner-approved 2026-12-25*) | `inventory.read`; số tồn cần `inventory.write` |
| POST | `admin/inventory/opening-import?dryRun=` (file `sku, quantity, unit_cost_vnd`, tùy chọn `unit_cost_cny, exchange_rate`) | `inventory.approve` |
| GET | `admin/inventory/{variantId}/purchase-prices` (lịch sử giá nhập, BR-INV-15, *Owner-approved 2026-12-25*) | `inventory.read` + `costs.read` |
| GET | `admin/inventory/report?period=day\|week\|month\|quarter\|year\|custom&date=&from=&to=&view=product\|type\|category&q=&typeId=&categoryId=&categoryOnly=&uncategorized=&show=&sort=&descending=`; `.../report/discrepancies`; `.../report/export` (xlsx, BR-INV-16, *Owner-approved 2026-12-25*) | `inventory.read` + `costs.read`, `no-store` |
| GET/POST/PATCH | `admin/receipts[/{id}]`; POST `.../{id}/post` **[idem]**; POST `.../{id}/cancel` (chỉ draft). Phiếu nhận `currency=VND\|CNY`, `exchangeRate`; dòng nhận `unitCostVnd` (phiếu VND) hoặc `unitCostCny` (phiếu tệ), BR-INV-15 | `inventory.write` |
| GET | `admin/receipts/latest-exchange-rate` `?exceptReceiptId=` (tỷ giá gợi ý, không tính phiếu đang mở, *Owner-approved 2026-12-25*) | `inventory.write` + `costs.read` |
| POST | `admin/inventory/adjustments` `{variantId, quantityDelta, type: adjustment\|damage, reason}` | `inventory.write` (tăng: `inventory.approve`) |
| POST | `admin/inventory/cost-corrections/preview` `{movementId, unitCostVnd}` (không ghi gì); POST `admin/inventory/cost-corrections` **[idem]** `{movementId, expectedUnitCostVnd, unitCostVnd, reason}` (BR-INV-14, *Owner-approved 2026-12-24*); thay `unitCostVnd` bằng `unitCostCny` + `exchangeRate` khi gõ giá tệ (BR-INV-15) | `inventory.approve` + `costs.read` |
| GET | `admin/inventory/{variantId}/cost-corrections` (mới nhất trước) | `inventory.approve` + `costs.read` |
| GET/POST | `admin/stocktakes[/{id}]`; PUT `.../{id}/lines/{variantId}` `{countedQty}`; POST `.../{id}/submit`, `.../{id}/approve`, `.../{id}/cancel` | `inventory.write`; approve: `inventory.approve` |

Người đọc hạn chế (inventory.read không inventory.write) chỉ thấy availability in_stock/out_of_stock, không low/onHand/reserved/available/giá vốn/movements. Filter/response lồng nhau/export không được tiết lộ mức low hoặc số lượng gián tiếp. Inventory.write được số lượng/movements, giá vốn vẫn cần costs.read. Người có inventory.read + costs.read xem được báo cáo kho và lịch sử giá nhập, gồm số lượng (BR-INV-16) *(`PROPOSED`, chưa hỏi Owner)*. Kiểm JSON/403 theo permission, không chỉ ẩn UI/không hardcode role.

### 4.4 Đơn hàng, thanh toán, giao hàng, đổi trả
| Method | Path | Quyền |
|---|---|---|
| GET | `admin/orders?status=&paymentStatus=&channel=&origin=&from=&to=&customerId=&flag=needs_refund\|overpaid\|expiring` | `orders.read` |
| POST | `admin/orders/search` `{q, page?, pageSize?, sort?, status?, paymentStatus?, channel?, origin?, from?, to?, customerId?, flag?}` | `orders.read` |
| GET | `admin/orders/{id}` (dòng, tiền, payments, refunds, shipments, returns, history) | `orders.read` |
| POST | `admin/orders` **[idem]** `{customerId \| newCustomer{fullName, phone}, salesChannel, paymentMethod, lines[{variantId, quantity, unitPriceVnd?, priceOverrideReason?}], discountVnd?, discountNote?, shippingFeeVnd?, shipping{...}, internalNote?, confirmNow, callConfirmed?, callNote?, isBackfilled?, deliveredAt?}` | `orders.write` (+ `orders.override_price` nếu có giá tay; backfill: owner) |
| PATCH | `admin/orders/{id}` (BR-ORD-08) `{rowVersion, lines?, shipping?, discountVnd?, shippingFeeVnd?, internalNote?}` | `orders.write` |
| POST | `admin/orders/{id}/confirm` `{rowVersion, callConfirmed?, callNote?, note?}` | `orders.write` |
| POST | `admin/orders/{id}/cancel` `{rowVersion, reason}` | `orders.write` |
| POST | `admin/orders/{id}/extend-payment` `{rowVersion, hours ≤ 72, reason}` | `orders.write` |
| POST | `admin/orders/{id}/shipments` `{carrierName, trackingCode?, shippingCostVnd?, note?}` → đơn `shipping` | `orders.write` |
| PATCH | `admin/shipments/{id}` `{rowVersion, trackingCode?, shippingCostVnd?, returnCostVnd?}`. Thiếu hoặc sai phiên bản trả `400 validation_failed`, phiên bản cũ trả `409 concurrency_conflict` trước khi ghi. Trường lược bỏ giữ nguyên, `null` xóa giá trị. | `orders.write` |
| POST | `admin/shipments/{id}/events` `{status: picked_up\|in_transit\|delivered\|failed\|returned\|lost, occurredAt, note?}` (`lost`: BR-SHP-06, *Owner-approved 2026-12-24*) | `orders.write` |
| POST | `admin/orders/{id}/reorder` **[idem]** (BR-ORD-03); body tùy chọn `{salesChannel?, paymentMethod?, internalNote?}`; `201 AdminOrderCreatedView` kèm `Location: /api/v1/admin/orders/{newId}`. Cùng actor/key với đơn gốc hoặc payload khác trả `409 idempotency_key_reused`. | `orders.write` |
| GET | `admin/orders/{id}/packing-slip` (HTML) | `orders.read` |
| POST | `admin/orders/{id}/payments` **[idem]** `{method: bank_transfer\|cash, amountVnd, receivedAt, bankReference?, note?}` | `payments.write` |
| POST | `admin/payments/{id}/void` `{reason}` | owner |
| GET | `admin/payments/awaiting?type=bank_transfer\|cod&carrier=&page=&pageSize=` (`type` bắt buộc; `bank_transfer` lọc `effective_paid < total_vnd`; `carrier` chỉ áp dụng cho `cod`) | `payments.write` |
| POST | `admin/cod-settlements` **[idem]** `{carrierName, reference?, settledAt, paymentIds[], feeVnd}` | `payments.write` |
| POST | `admin/orders/{id}/refunds` **[idem]** `{kind: overpayment\|return\|cancellation\|adjustment, amountVnd, shippingAmountVnd?, method, bankReference?, reason, returnRequestId?, refundedAt}` | `refunds.write` |
| GET | `admin/returns?orderId=&status=&page=&pageSize=` và `admin/returns/{id}` | `returns.write` |
| POST | `admin/returns` **[idem]** `{orderId, reason, description, lines[{orderLineId, quantity}], evidenceAssetIds[], overrideReason?}` (chỉ owner dùng ngoại lệ khi vượt hạn hoặc thiếu bằng chứng). Bắt buộc `Idempotency-Key` UUID. Trả `201 ReturnSummary` và `Location: /api/v1/admin/returns/{id}`. Trong 48 giờ, cùng actor, operation, key và request trả lại `201`, body và `Location` ban đầu. Cùng actor, operation và key với request khác trả `409 idempotency_key_reused`. Mọi lần gọi yêu cầu Admin Ready, CSRF và quyền hiện hành, kể cả quyền owner khi có `overrideReason`. | `returns.write` |
| POST | `admin/returns/{id}/approve` `{resolution, lines[{orderLineId, restockable}], note?}` · khi chuyển `approved/replacement → approved/refund` phải có `note`, giữ `restockable` và chỉ chuyển khi chưa gửi hoặc mọi lần gửi trước đã kết thúc và nhập hoàn đủ | `returns.write` |
| POST | `admin/returns/{id}/reject` `{note}` · `.../receive-goods` (`422 no_restockable_lines` khi toàn bộ dòng không thể nhập lại) | `returns.write` |
| POST | `admin/returns/{id}/shipments` `{carrierName, trackingCode?, shippingCostVnd?, note?}` cho lần gửi đầu và gửi lại | `returns.write` |
| POST | `admin/returns/{id}/resolve` cho phiếu hoàn tiền khi trần tiền hàng và phí ship đủ điều kiện còn lại đều bằng 0 | `returns.write` và `refunds.write` |

`ShipmentDetailView` luôn trả `rowVersion` mờ từ `xmin` của vận đơn, kể cả vận đơn lồng trong chi tiết đơn và các phản hồi ghi vận đơn thường hoặc thay thế. `orderRowVersion` vẫn là phiên bản của đơn hàng.

> **Ghi chú §4.4 (Owner-approved `2026-11-26`: `O1=A`, `O2=A`, `O3a=C`, `O3b=Phương án 3`, `ASSUMPTION-P207-01/02/04=A`):** `POST admin/orders/{id}/refunds` yêu cầu `kind` tường minh (`shippingAmountVnd` tùy chọn, mặc định `0`), tuân theo quan hệ `1 returnRequestId ↔ tối đa 1 refund` (`kind = return` bắt buộc truyền `returnRequestId` và chỉ hoàn phí ship khi trả đủ 100% mọi dòng qua phiếu `resolution = refund`; `overpayment`/`cancellation` bắt buộc `shippingAmountVnd = 0`). `GET admin/payments/awaiting?type=bank_transfer` lọc các đơn chuyển khoản chưa backfill ở `pending|confirmed|shipping` còn thiếu tiền (`effective_paid < total_vnd`, tự loại đơn `0đ` và đơn đã thanh toán đủ sau hoàn thu thừa).

### 4.5 Khách hàng
| Method | Path | Quyền |
|---|---|---|
| GET | `admin/customers?group=&tag=&interest=<type>:<id>&lastDeliveredBefore=&lastDeliveredAfter=&minLtv=&contactStatus=&hasConsent=<channel>:<purpose>` | `customers.read` |
| POST | `admin/customers/search` `{q, page?, pageSize?, sort?, group?, tag?, interest?, lastDeliveredBefore?, lastDeliveredAfter?, minLtv?, contactStatus?, hasConsent?}` | `customers.read` |
| POST | `admin/customers` | `customers.write` |
| GET/PATCH | `admin/customers/{id}` (360°: thống kê, sở thích, consent, tags, địa chỉ) | `customers.read`/`write` |
| POST | `admin/customers/{id}/correct-identity` `{phone?, origin?, acquisitionSource?, hadLegacyPurchase?, reason}` | BR-CRM-04 |
| GET | `admin/customers/{id}/orders`, `.../interactions`, `.../campaigns` | `customers.read` |
| POST/PATCH | `admin/customers/{id}/interactions[/{iid}]`; POST `.../interactions/{iid}/complete-follow-up` `{result}` | `customers.write` |
| GET | `admin/follow-ups?due=today\|overdue\|week` | `customers.read` |
| GET/POST/PATCH/DELETE | `admin/customers/{id}/addresses[/{aid}]` | `customers.write` |
| PUT | `admin/customers/{id}/tags` `{tagIds[]}` · GET/POST/PATCH `admin/tags` | `customers.write` |
| POST/DELETE | `admin/customers/{id}/interests[/{iid}]` (manual) | `customers.write` |
| PUT | `admin/customers/{id}/consents` `{channel, purpose, status, evidence}` | `customers.write` |
| POST | `admin/customers/{id}/verify-account-phone` (BR-IAM-04 b) | `customers.write` |
| POST | `admin/customers/import?dryRun=` | `customers.write` |
| POST | `admin/customers/{id}/merge` `{mergeCustomerId}` | `customers.merge` |
| POST | `admin/customers/{id}/erase` `{reason, requestChannel}` | `customers.erase` |
| GET | `admin/customers/{id}/export` | `customers.export` |

Với `POST admin/orders/search` và `POST admin/customers/search`, `q` bắt buộc và không rỗng trong JSON body; POST chỉ đọc, cùng DTO phân trang và quy tắc lọc với GET, yêu cầu CSRF và `no-store`. GET danh sách tương ứng có `q` trả `400 validation_failed`.

### 4.6 Marketing
| Method | Path | Quyền |
|---|---|---|
| GET/POST/PATCH | `admin/campaigns[/{id}]`, PUT `.../{id}/products` (`xmin`/`rowVersion` bắt buộc trên PATCH; `endsAt >= startsAt`; state machine `draft → active\|cancelled`, `active → completed\|cancelled`) | `marketing.write` |
| POST | `admin/campaigns/{id}/recipients/preview` `{filters}` → `{matchedCount, eligibleCount, excluded:{reason: count}, sample[]}` (Consent Gate `BR-MKT-01`/`BR-CRM-09`) | `marketing.write` |
| POST | `admin/campaigns/{id}/recipients` `{filters}` → tạo recipients + personalized tracking links (chặn `409 campaign_closed` ở `completed`/`cancelled`) | `marketing.write` |
| GET | `admin/campaigns/{id}/recipients?status=&page=&pageSize=` (trả `renderedMessage` 1-pass `{ten}/{link}/{san_pham}`, `trackingUrl`, `zaloUrl` chỉ khi SĐT VN `0xxxxxxxxx` hợp lệ, `zaloName`, `sentBy`) | `marketing.write` |
| POST | `admin/campaigns/{id}/recipients/{rid}/mark-sent` · `.../skip` `{reason}` (khóa `FOR UPDATE`, chỉ chạy khi chiến dịch `active`, kiểm live `contact_status` & Consent Gate `BR-MKT-01`/`BR-CRM-09`, nguyên tử tạo `crm.interactions(campaign_message)` + `last_contacted_at`) | `marketing.write` |
| GET | `admin/campaigns/{id}/metrics` (`BR-MKT-10`: snapshot `RepeatableRead`, `checked long`, cửa sổ `[starts_at ?? -∞, ends_at + 14 ngày ?? +∞)`, loại `is_backfilled`, dùng `profitAfterMarketingVnd = GP - M`; lược bỏ hoàn toàn các trường giá vốn/lãi/ROI khỏi JSON khi thiếu `costs.read`) | `marketing.write` (+ `costs.read` cho giá vốn/lãi/ROI) |
| GET/POST/PATCH/DELETE | `admin/tracking-links[/{id}]` (link chung cho bài đăng/QR in; 0 PII; chặn xóa `409 tracking_link_in_use` khi đã gắn đơn/chiến dịch) | `marketing.write` |
| GET | `admin/referrals?status=&page=&pageSize=` · POST `admin/customers/{id}/referral-code` (cấp mã idempotent `201`/`200`) | `marketing.write` |
| GET/POST/PATCH | `admin/vouchers[/{id}]` (`GET ?status=&kind=&q=&page=&pageSize=`; `POST` tạo voucher thủ công `kind='manual'`; `PATCH` bắt buộc `rowVersion`/`xmin`, chặn đổi loại/giá trị khi `used_count > 0` `409 voucher_already_used`, bảo vệ 100% bởi `pricing.write`) | owner (`pricing.write`) |

> **Ghi chú §4.6 P5-02 (Owner-approved Option A — `GAP-P5-07/12`):** `marketing.campaigns` bật optimistic concurrency `xmin` (`rowVersion` bắt buộc trên `PATCH`, trả `409 concurrency_conflict`), khóa state machine `draft → active|cancelled`, `active → completed|cancelled` (`completed`/`cancelled` là trạng thái cuối: chặn chuyển trạng thái `409 invalid_status_transition`, chặn `PUT products` & `POST recipients` `409 campaign_closed`), và ràng buộc `endsAt >= startsAt`. Khi gộp hồ sơ khách A←B (`G17`, qua `IMarketingCustomerPrivacyPort` tại `Infrastructure.Marketing` tuân thủ `CrmModuleBoundaryRule`), `marketing.campaign_recipients` trùng `(campaign_id, customer_id)` giữ bản ghi theo ưu tiên `sent > selected > skipped` (cùng cấp giữ A), chuyển toàn bộ `tracking_links.customer_id` từ B sang A, và giữ `referral_codes` của A (chuyển của B sang A nếu A chưa có). `GET admin/customers/{id}/campaigns` (`customers.read`) trả lịch sử chiến dịch khách hàng.
>
> **Ghi chú §4.6 P5-03 (Owner-approved Option A — `GAP-P5-01`, `DEC-17`):** Quy trình gửi tin chiến dịch Zalo là 100% gửi tay (human-in-the-loop, 0 gọi mạng ngoài, 0 `IZaloMessageSender`). `GET admin/campaigns/{id}/recipients` render mẫu tin nhắn 1-pass không đệ quy cho `{ten}`, `{link}`, `{san_pham}` và sinh `zaloUrl = https://zalo.me/0xxxxxxxxx` chỉ khi `phone_e164` chuẩn hóa thành SĐT di động VN 10 chữ số hợp lệ (khác → `null`). `POST .../mark-sent` và `POST .../skip` (`{reason}` bắt buộc `1..500` ký tự) khóa `marketing.campaigns FOR SHARE` và `marketing.campaign_recipients FOR UPDATE`, chặn `409 campaign_not_active` khi chiến dịch ở `draft`, `409 campaign_closed` khi `completed`/`cancelled`, và `409 invalid_status_transition` khi người nhận không còn `selected`. Trước khi ghi `sent`, `mark-sent` khóa `crm.customers FOR UPDATE` qua `ICrmCampaignInteractionPort` kiểm tra live `contact_status = 'active'`, chưa `merged`, đủ kênh liên hệ và thỏa Consent Gate `BR-MKT-01`/`BR-CRM-09` (vi phạm → `409 customer_not_contactable`), đồng thời kiểm tra live cooldown `care_cooldown_180d` (`BR-CRM-09`, tối đa 1 lần/180 ngày cho chiến dịch `care` → `409 care_cooldown_180d`) và `marketing.min_days_between_messages` (`BR-MKT-01` → `409 recent_campaign_message`), rồi trong cùng transaction cập nhật `campaign_recipients` + tạo `crm.interactions(kind='campaign_message', campaign_id=...)` + cập nhật `crm.customers.last_contacted_at` (`BR-MKT-03`, `BR-CRM-07`). Audit che `crm.interactions.content` và `marketing.campaign_recipients.skip_reason`; structured logs chỉ ghi `campaignId`, `recipientId`, `status` (0 PII).
>
> **Ghi chú §4.6 P5-04 (Owner-approved Option A — `GAP-P5-08`):** `GET admin/campaigns/{id}/metrics` (`marketing.write`, `Cache-Control: no-store`, 0 PII) chạy trong snapshot đọc `RepeatableRead` (`SET TRANSACTION READ ONLY`) với số học `checked long` có dấu (tuyệt đối không clamp `< 0`), khớp Zero-Drift với `P4-02` (`P&L`) và `P4-03` (`Channels`). Tập đơn gắn chiến dịch lọc `campaign_id = @id`, `is_backfilled = false`, `placed_at ∈ [starts_at ?? -∞, ends_at + 14 ngày ?? +∞)` (xử lý an toàn cả khi `starts_at` và/hoặc `ends_at` là `NULL`); tập đơn đã giao là tập con có `status = 'delivered'` (`delivered_at IS NOT NULL`). Doanh thu thuần `NR = R1 + S − RF` với `RF` chỉ lấy `sales.refunds` có `kind IN ('return','adjustment')` của các đơn đã giao thuộc chiến dịch (`O3b`, loại trừ `overpayment`/`cancellation`); chi phí chiến dịch `M = Σ finance.expenses.amount_vnd` với `campaign_id = @id` và `category = 'marketing'`. Giá vốn `C1 = Σ (quantity × unit_cost_vnd)` kèm `missingOrderLineCostCount` (cảnh báo `"Lãi chưa chính xác"` khi `> 0`), `C2` chỉ lấy movement `return_restock` có `ref_type = 'return'` và `reason` bắt đầu bằng `return_receive_goods:` (`GAP-P4-01`, loại trừ `replacement_returned:*` và `ref_type = 'order'`), `COGS = C1 − C2`, `GP = NR − COGS`, lợi nhuận sau chi phí chiến dịch đặt tên **`profitAfterMarketingVnd = GP − M`** (`GAP-P4-02`, chưa trừ `F` và `X`), và `roiPercent = round_half_up((GP − M) × 100 / M, 2)` (`null` khi `M = 0`). Khi tài khoản gọi thiếu quyền `costs.read` (ví dụ `sales`), toàn bộ nhóm trường giá vốn/lãi/ROI (`soldCogsVnd`, `returnRestockCogsVnd`, `cogsVnd`, `grossProfitVnd`, `profitAfterMarketingVnd`, `roiPercent`, `missingOrderLineCostCount`, `profitDefinitionNote`, `profitWarningMessage`) bị **lược bỏ hoàn toàn khỏi JSON trả về** (không có key trong raw JSON, tuyệt đối không trả số `0` giả).
>
> **Ghi chú §4.6 P5-05 (Owner-approved Option A — `GAP-P5-09`):** Hoàn thiện toàn bộ luồng giới thiệu bạn bè (`BR-MKT-05..08`) và CRUD mã giảm giá `admin/vouchers[/{id}]` (`05-api.md:260`) với `0` DDL migration mới. Checkout Quote giữ chặt `G10` (cấm trường `phone`, chỉ kiểm định dạng/hiệu lực/đơn tối thiểu và tự giới thiệu/điều kiện khách mới khi đăng nhập); Checkout PlaceOrder thực thi chặn tự giới thiệu 3 điểm (`customer_id`, `contact_phone`, `receiver_phone` đã chuẩn hóa) → `422 referral_self_not_allowed`, chặn khách cũ/legacy/đã từng được giới thiệu → `422 referral_not_eligible`, đơn dưới ngưỡng → `422 referral_min_order`. Hoàn tiền thương mại `kind IN ('return','adjustment')` (1 phần hay toàn phần), hủy đơn, hoặc giao thất bại chuyển ngay referral sang `rejected` (hoàn tiền `overpayment` không ảnh hưởng). Background job `QualifyReferrals` dùng `pg_advisory_xact_lock` theo `referrer_customer_id` để đảm bảo cứng trần `referral.max_rewards_per_year` (`20/năm` dương lịch VN), phát hành voucher thưởng qua port `IVoucherIssuancePort` (tuân thủ `CrmModuleBoundaryRule` & ranh giới module), xếp hàng email `referral_reward_customer` qua Outbox/SMTP, và tạo lịch hẹn `crm.interactions` với `staff_id = 00000000-0000-0000-0000-000000000000` (hiển thị `"Hệ thống"`, `follow_up_at = now + 1 tháng`). `GET/POST/PATCH admin/vouchers[/{id}]` yêu cầu tuyệt đối `pricing.write` (fail-closed `403` cho nhân viên không có quyền; ẩn tab Voucher trên Admin UI khi thiếu `pricing.write`), dùng `xmin` `rowVersion` chống ghi đè, kiểm giới hạn `percent ∈ [1, 50]`, `endsAt > startsAt`, và chặn đổi loại/giá trị khi voucher đã được sử dụng (`409 voucher_already_used`).

### 4.7 Nội dung và cấu hình
| Method | Path | Quyền |
|---|---|---|
| GET/POST/PATCH | `admin/articles[/{id}]`; POST `.../{id}/submit-review`, `.../publish`, `.../archive`; GET `.../preview` | `content.write` / `content.publish` |
| GET/POST/PATCH | `admin/article-categories[/{id}]`, `admin/pages[/{id}]` (+ publish) | `content.write` / `content.publish` |
| GET/POST/DELETE | `admin/redirects[/{sourcePath}]` | `content.write` |
| GET/POST/PATCH | `admin/landing-pages[/{id}]` + POST `.../publish`, POST `.../archive`, GET `.../{id}/preview-products` | `content.write` / `content.publish` |
| GET/POST/PATCH | `admin/authors[/{id}]` + publish | `content.write` / `content.publish` (+ `staff.manage` cho `staffId`) |
| GET | `admin/reviews?status=` · POST `admin/reviews/{id}/approve` · `.../reject {reason}` | `content.write` |
| POST | `admin/order-lines/{id}/review-link` → link đánh giá để gửi tay qua Zalo | `orders.write` |
| GET | `admin/seo/audit?level=error\|warning&type=` · POST `admin/seo/audit/run` | `catalog.read` hoặc `content.write` |
| GET | `admin/seo/page-check?type=&id=` (Điểm SEO một trang, BR-SEO-61) | như trên |
| GET | `admin/seo/not-found?resolved=false` · POST `admin/seo/not-found/resolve` `{path, targetPath?}` | `content.write` |
| GET/PUT | `admin/settings/{group}` (`site`, `shipping`, `payment`, `orders`, `referral`, `notify`, `retention`, `marketing`, `seo`, `admin`) | `settings.write` (GET `site`: `content.write`; GET `admin`: `catalog.read`) |

> **Ghi chú §4.7 P3-14 (owner-approved):** `POST admin/landing-pages/{id}/publish` trả `422 publish_requirements_not_met` nếu `intro_html < 150` từ hoặc `filter` rỗng; khi `< 4` sản phẩm khớp vẫn trả `200` kèm `warnings[]` (`landing_below_minimum_products`) và không tự sửa `robots_noindex`. `PATCH` bản `published` của landing/author cần `content.publish`. `POST`/`PATCH admin/authors` kiểm quyền `staff.manage` trước khi truy vấn `staff_id` và trả `409 author_staff_already_linked` khi đụng `ux_authors_staff_id`. Sự kiện `StorefrontInvalidate` trong module Content chia lô tối đa `200` tags mỗi message.
>
> **Ghi chú §4.7 P5-07 (Owner-approved Option A — `GAP-P5-10`, `GAP-P5-11`):** `GET admin/reviews?status=&productId=&page=&pageSize=`, `POST admin/reviews/{id}/approve` và `POST admin/reviews/{id}/reject {reason}` (lý do `3..500` ký tự) yêu cầu `content.write` (`Cache-Control: no-store`); mọi thay đổi trạng thái hiển thị (`pending/rejected → approved` hoặc `approved → rejected`) đều phát outbox `StorefrontInvalidate(["product:{slug}"])` trong cùng transaction, và `AuditValuePolicy("catalog.product_reviews")` che `content`, `display_name`, `reject_reason`. `POST admin/order-lines/{id}/review-link` (`orders.write`) cấp link đánh giá TTL `60` ngày để nhân viên gửi tay qua Zalo và đặt `order_lines.review_requested_at` idempotent (chặn `422 review_not_eligible` với đơn chưa `delivered`/backfilled/hoàn hết hàng, `409 review_already_submitted` nếu đã có đánh giá). Job nền `SendReviewRequestsJob` lọc ứng viên hành động được trực tiếp trong SQL (`origin = 'web'`, `is_backfilled = false`, `status = 'delivered'`, `delivered_at <= now - 7 ngày`, `returned_quantity < quantity`, có `contact_email`, khách chưa `erased`/`merged`, `review_requested_at IS NULL`, chưa có review) để chống starvation, cập nhật `review_requested_at` idempotent và xếp hàng email `review_request_customer` qua Outbox/SMTP (chỉ mang ciphertext token, 0 PII). Khi xóa dữ liệu cá nhân `G20` (`POST admin/customers/{id}/erase`), `EraseCustomerHandler` gọi qua port liên module `IReviewCustomerPrivacyPort` (tuân thủ tuyệt đối `CrmModuleBoundaryRule`) đặt `display_name = 'Khách hàng đã ẩn danh'`, xóa toàn bộ `catalog.review_media`, giữ nội dung chữ và điểm số đánh giá đã duyệt để bảo toàn `aggregateRating`, đồng thời phát `StorefrontInvalidate(["product:{slug}"])` cùng transaction.

### 4.8 Tài chính, báo cáo, hệ thống
| Method | Path | Quyền |
|---|---|---|
| GET | `admin/expenses[/{id}]?from=&to=&category=&channel=&page=&pageSize=` (lọc nửa mở `[from, to)` giờ VN, mặc định tháng VN hiện tại, tối đa 5 năm) | `finance.read` |
| POST/PATCH/DELETE | `admin/expenses[/{id}]` (sửa/xóa chỉ trong `<= 30 ngày` từ `created_at` → `422 expense_window_expired`; bắt buộc `rowVersion`/`xmin`; `campaignId != null` yêu cầu `category='marketing'`, chiến dịch tồn tại và khớp `campaign.channel`; có audit che `description`/`subcategory`) | `marketing.spend` (`category='marketing'`) / `finance.write` (nhóm khác) |
| POST | `admin/expenses/fixed/copy-from-month` **[idem]** `{sourceMonth, targetMonth}` (copy các khoản `category='fixed'` sang ngày mùng `01` tháng đích, chống tạo trùng) | `finance.write` |
| GET | `admin/reports/pnl?from=&to=&includeBackfilled=` (kỳ nửa mở `[from, to)` giờ VN, mặc định tháng VN hiện tại, tối đa 5 năm; kèm `completeness` theo `BR-FIN-03` & `G16`) | `finance.read` + `costs.read` |
| GET | `admin/reports/channels?from=&to=&by=sales_channel\|acquisition_source&includeBackfilled=` (kỳ nửa mở `[from, to)` giờ VN; `by` bắt buộc; dùng `profitAfterMarketingVnd = GP − M`, `unmappedMarketingVnd`, kèm `completeness` `BR-FIN-03`) | `finance.read` + `costs.read` |
| GET | `admin/reports/cashflow?from=&to=` (kỳ nửa mở `[from, to)` giờ VN; chống double-count COD; tách riêng `expensesInPeriodVnd`) | `finance.read` |
| GET | `admin/reports/products?from=&to=&groupBy=product\|type\|material\|artisan&sortBy=revenue\|quantity\|profit&includeBackfilled=&page=&pageSize=` (kỳ nửa mở `[from, to)` giờ VN; Largest Remainder tie-break `order_lines.id ASC`; `NULL` material/artisan → `"Chưa phân loại"`; kèm `completeness` `BR-FIN-03`) | `finance.read` + `costs.read` |
| GET | `admin/reports/slow-stock?days=90&page=&pageSize=` (`days` ∈ `1..3650`; lọc `on_hand > 0` và `COALESCE(last_sale_at, last_inbound_at, variant.created_at) <= cutoff(days)`; giữ cả variant `inactive`; trả `inventoryValueVnd` + `missingAvgCostCount`) | `finance.read` + `costs.read` |
| GET | `admin/reports/customers?from=&to=&includeBackfilled=` (kỳ nửa mở `[from, to)` giờ VN; phân hoạch loại trừ `new + returning == activeCustomers` theo `BR-RET-04` + `had_legacy_purchase`; tỷ lệ mua lại & AOV; 0 PII, 0 giá vốn) | `finance.read` |
| GET | `admin/reports/finance-export?period=day\|week\|month\|quarter\|year\|custom&date=&from=&to=&includeBackfilled=` (xlsx toàn bộ báo cáo tài chính của kỳ, BR-FIN-09, *Owner-approved 2026-12-25*; khoảng tự chọn gồm cả ngày `to`) | `finance.read` + `costs.read`, `no-store` |
| GET | `admin/reports/revenue-export?year=&month=&includeBackfilled=` (xlsx; `year` bắt buộc `2000..2100`, `month` tùy chọn `1..12` — bỏ trống để xuất cả năm; kèm cột `Ngày thu tiền` `Q6`, sheet `"Hoàn tiền phát sinh trong kỳ cho đơn kỳ trước"` đối soát 100% `P&L.NR`, ghi chú `BR-FIN-08`, chống Formula Injection, giới hạn `50.000` dòng / `32 MiB`, 0 PII, 0 `audit_logs`) | `finance.read` |
| GET | `admin/dashboard` (FR-FIN-08; field tiền chỉ trả khi `finance.read`) | đăng nhập |
| GET | `admin/system/outbox?status=dead` · POST `.../{id}/retry` | owner |
| GET | `admin/system/notifications?channel=email\|telegram&status=queued\|sent\|failed&page=&pageSize=` (nhật ký thông báo đã gửi: mẫu, chứng từ liên quan, trạng thái, lỗi, thời điểm; không trả người nhận, không trả nội dung; *Owner-approved 2026-12-26*) | owner |

> **Ghi chú §4.8 P4-01 (Owner-approved Option A — `GAP-P4-05/06/07/08`):** Enum ứng dụng `expenses.channel` khóa đúng 9 mã `web`, `zalo_personal`, `zalo_oa`, `facebook`, `google_ads`, `sms`, `email`, `offline`, `other` (cho phép `null` khi `category != 'marketing'`, bắt buộc khi `category == 'marketing'`). Ghi/sửa/xóa/copy chi phí (kể cả `category = 'marketing'`) dùng quyền `finance.write` (giữ `marketing.spend` cho Phase 5). Lọc `?from=&to=` dùng quy ước nửa mở `[fromDate, toDate)` (`incurred_on >= fromDate && incurred_on < toDate`) đồng bộ 1:1 với `[fromUtc, toUtc)` theo lịch Việt Nam (`Asia/Ho_Chi_Minh`).
>
> **Ghi chú §4.8 P4-02 (Owner-approved Option A — `GAP-P4-01/07/08`):** `GET admin/reports/pnl` yêu cầu đồng thời `finance.read` + `costs.read` (fail-closed); chạy trong snapshot đọc `RepeatableRead` với số học `checked long` có dấu (không clamp `< 0` cho `COGS`/`F`/`GP`/`CM1`/`CM2`/`NP`); tách `return_restock` (`ref_type = 'return'`) qua `ReturnInventoryMarkers` (`return_receive_goods:*` → `C2`, `replacement_returned:*` giảm trừ ngược vào `F`); trả bộ đếm `BR-FIN-03` theo kỳ (`missingOrderLineCostCount`, `missingMovementCostCount`, `missingShippingCostCount` với `shipment != cancelled`, `unsettledCodOrdersCount`, `staleShippingOrdersCount` > 10 ngày từ `shipped_at` & `placed_at < toUtc`) kèm chỉ số bổ trợ `unreturnedFailedShipmentsCount` (`G16`), bật `isComplete = false` + `"Lãi chưa chính xác"` khi bất kỳ bộ đếm lõi `> 0`.
>
> **Ghi chú §4.8 P4-03 (Owner-approved Option A — `GAP-P4-02/05/07/08/11`):** `GET admin/reports/channels` yêu cầu đồng thời `finance.read` + `costs.read` (fail-closed) và bắt buộc `?by=sales_channel|acquisition_source`; chạy trong snapshot đọc `RepeatableRead` với số học `checked long` có dấu (không clamp `< 0`), bảo đảm `Σ NR == P&L.NR` cho từng chiều độc lập (gom khóa rỗng/NULL vào `unknown`, không cộng gộp hai bảng), map `M` (`category = 'marketing'`) trùng khóa chiều và đưa phần lệch chiều / không khớp / `null` vào `unmappedMarketingVnd` (`Σ M_mapped + unmappedMarketingVnd == P&L.M`), dùng `profitAfterMarketingVnd = GP − M` ("Lãi sau marketing", chưa trừ `F` và `X`, tuyệt đối không đặt tên `CM2`), kèm đầy đủ khối `completeness` (`BR-FIN-03` + `G16`). `GET admin/reports/cashflow` chỉ yêu cầu `finance.read` (không yêu cầu `costs.read`, không lộ giá vốn/lãi gộp), chạy trong snapshot đọc `RepeatableRead`: tiền vào = `sales.payments` (`status = 'confirmed'` và `method IN ('bank_transfer', 'cash')` theo `received_at ∈ [fromUtc, toUtc)`) + `sales.cod_settlements.net_received_vnd` theo `settled_at ∈ [fromUtc, toUtc)` (loại hoàn toàn `payments.method = 'cod'` để chống double-count COD); tiền ra = toàn bộ `sales.refunds` (gồm cả 4 loại `overpayment`/`return`/`cancellation`/`adjustment`) theo `refunded_at ∈ [fromUtc, toUtc)`; COD treo = `Σ payments.amount_vnd` (`status = 'awaiting_settlement'`, `method = 'cod'`); không trừ `finance.expenses` vào dòng tiền ròng `BR-FIN-04` (tách riêng trường tham khảo `expensesInPeriodVnd`).
>
> **Ghi chú §4.8 P4-04 (Owner-approved Option A — `GAP-P4-03/07/08/09`):** `GET admin/reports/products` yêu cầu đồng thời `finance.read` + `costs.read` (fail-closed), `Cache-Control: no-store`, 0 PII, chạy trong snapshot đọc `RepeatableRead` với `groupBy` mặc định `product` (`product|type|material|artisan`), `sortBy` mặc định `revenue` (`revenue|quantity|profit`), phân trang `page` (`1..1000000`) & `pageSize` (`1..100`, mặc định `50`); phân bổ `order.discount_vnd` theo **Largest Remainder** (tie-break `order_lines.id ASC`) và `LEFT JOIN` `materials`/`artisans` gom `NULL` thành `"Chưa phân loại"` để tổng cả 4 chiều khớp 100% (`Σ line_R1 == P&L.R1`, `Σ line_C1 == P&L.C1`, `line_GP = line_R1 − line_C1` cấp dòng chưa trừ `S`/`RF`/`C2`, số học `checked long` có dấu không clamp `< 0`), kèm khối `completeness` (`BR-FIN-03` + `G16`). `GET admin/reports/slow-stock` yêu cầu đồng thời `finance.read` + `costs.read` (fail-closed), `Cache-Control: no-store`, 0 PII, chạy trong snapshot đọc `RepeatableRead` với `days` mặc định `90` (`1..3650`), `page` (`1..1000000`) & `pageSize` (`1..100`, mặc định `50`), lọc `on_hand > 0` và `COALESCE(last_sale_at, last_inbound_at, variant.created_at) <= cutoff(days)` (giữ cả variant `status = 'inactive'`), trả `inventoryValueVnd` và `missingAvgCostCount`. `GET admin/reports/customers` chỉ yêu cầu `finance.read` (không yêu cầu `costs.read`, tuyệt đối 0 PII và 0 giá vốn/lãi gộp), chạy trong snapshot đọc `RepeatableRead`: phân hoạch loại trừ lẫn nhau trên tập khách có đơn ghi nhận trong kỳ (`BR-FIN-01`), `returning` = `had_legacy_purchase = true` hoặc có `>= 1` đơn `delivered` hợp lệ (`BR-RET-04`, gồm cả đơn backfill) với `delivered_at < fromUtc`, `new` = phần bù còn lại (`new + returning == activeCustomers`), kèm `repeatPurchaseRatePercent` (tính đến `< toUtc`, `had_legacy_purchase` tính là `1`) và `averageOrderValueVnd = round_half_up(R1 / deliveredOrdersCount)`.
>
> **Ghi chú §4.8 P4-05 (Owner-approved Option A — `GAP-P4-04/07/08/09`):** `GET admin/reports/revenue-export?year=&month=&includeBackfilled=` chỉ yêu cầu `finance.read` (fail-closed, không yêu cầu `costs.read`, tuyệt đối 0 PII, 0 giá vốn/lãi, chỉ ghi structured log không ghi `audit_logs` theo `B01`); bắt buộc `year` (`2000..2100`), tùy chọn `month` (`1..12`, bỏ trống để xuất cả năm `[year-01-01, (year+1)-01-01)` giờ VN `Asia/Ho_Chi_Minh`) và `includeBackfilled` (mặc định `false`). Chạy trong snapshot đọc `RepeatableRead` với số học `checked long` có dấu, trả tệp OOXML `.xlsx` thuần BCL (`application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`, OpenAPI `format: binary`) kèm `X-Content-Type-Options: nosniff`, `Cache-Control: no-store` và `Content-Disposition: attachment; filename="doanh-thu-{year:D4}[-{month:D2}].xlsx"` thuần ASCII. Định dạng số `#,##0`, toàn bộ chuỗi ghi `t="inlineStr"` (0 thẻ `<f>`), chống Formula Injection bằng tiền tố `'` cho chuỗi bắt đầu bằng `=`, `+`, `-`, `@`, `\t`, `\r` (kể cả sau khoảng trắng dẫn đầu); kèm cột **Ngày thu tiền** (`MAX(payments.received_at)` của payment `confirmed` theo giờ VN, để trống nếu chưa thu — `Q6`), tách riêng sheet `"Hoàn tiền phát sinh trong kỳ cho đơn kỳ trước"` bên cạnh bảng đơn ghi nhận và bảng tổng hợp theo tháng để đối soát 100% `P&L.NR`, kèm ghi chú bắt buộc `"Căn cứ ghi nhận do kế toán xác nhận"` (`BR-FIN-08`); vượt giới hạn `50.000` dòng dữ liệu hoặc `32 MiB` trả `422 export_limit_exceeded`.
>
> **Ghi chú §4.8 P5-02 (Owner-approved Option A — `GAP-P5-06`):** Gỡ chặn `422 campaign_not_available` trên `finance.expenses`: khi `campaignId != null`, bắt buộc `category == 'marketing'` (`422 invalid_campaign_expense`), `campaignId` tồn tại trong `marketing.campaigns` (`422 campaign_not_found`), và `channel` khớp `campaign.channel` (tự điền từ `campaign.channel` khi client bỏ trống; lệch → `422 campaign_channel_mismatch`). Bật composite policy `FinanceWriteOrMarketingSpend` trên `POST`/`PATCH`/`DELETE admin/expenses[/{id}]` và enforce fail-closed trong handler: thao tác chạm `category == 'marketing'` yêu cầu `marketing.spend`, nhóm khác yêu cầu `finance.write` (chuyển qua lại yêu cầu cả hai); `POST admin/expenses/fixed/copy-from-month` giữ nguyên `finance.write`.

## 5. Nội bộ

| Method | Path | Mô tả |
|---|---|---|
| GET | `/health/live`, `/health/ready` | Health |
| POST | `store:3000/api/revalidate` | Gọi từ API (header `X-Revalidate-Secret`), body `{tags[]}` |
| POST | `api/v1/webhooks/{provider}` | Giai đoạn 5 (SePay, GHN, GHTK, Zalo) — lưu `inbound_webhooks` trước, xử lý sau |
