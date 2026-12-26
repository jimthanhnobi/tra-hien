# P3-12 — Checklist Go-Live & Cổng Phát Hành Production (Trà Hiên V2)

> **Phạm vi & thẩm quyền:** Tài liệu vận hành chính thức cho task **P3-12** ([07-roadmap.md](../spec/07-roadmap.md)), tổng hợp đầy đủ 16 mục checklist trước go-live ([06-infrastructure.md](../spec/06-infrastructure.md) §10), 7 mục nghiệm thu `B01` ([p0-closure-acceptance.md](../plans/p0-closure-acceptance.md) §3), cổng xác minh ngoài repo `G24` ([spec-gaps.md](../analysis/spec-gaps.md)), 8 câu hỏi nghiệp vụ `Q1–Q8` ([00-README.md](../spec/00-README.md) §5), 4 nhóm quyết định `O5` ([ADR-P2-01](../decisions/ADR-P2-01-phase2-contracts.md) §5), và 16 tiêu chí nghiệm thu `AC-P3-01..16`.

## 1. Nguyên tắc phân tách cổng (Không tạo PASS giả)

Checklist này chia thành **2 nhóm độc lập, bắt buộc tách biệt tuyệt đối**:

| Nhóm | Phạm vi | Cơ chế xác minh | Trạng thái hiện tại |
|---|---|---|---|
| **Nhóm 1 — Repo-Verifiable Gate** | Mã nguồn 18/18 task Phase 3, cấu hình hạ tầng safe-by-default trên `infra/`, 18 EF Core migrations, bộ script vận hành, test rollback, diễn tập Docker local synthetic, E2E/Lighthouse & CI contract. | Tự động qua `infra/release/check-golive-repo.sh`, `infra/release/test-deploy.sh`, `infra/release/local-drill.ps1`, và kiểm chứng `verify-linux.ps1 -Mode full`. | **`VERIFIED`** (kiểm chứng trên mã nguồn & stack synthetic local) |
| **Nhóm 2 — External / Ops / Legal Gate** | VPS/domain/TLS/Cloudflare thật, SPF/DKIM/DMARC/SMTP thật, `B01` trên Production thật, `G24` (pháp lý/thuế/dữ liệu), `Q1–Q8`, `O5`, chuyển thử tiền thật `payment.bank`, tồn đầu kỳ, import khách cũ thật, Search Console / Merchant Center / GBP thật, xóa sạch dữ liệu demo trên DB thật, cấu hình Repository Variable `MEDIA_PUBLIC_BASE_URL` cùng kiểm live `/_next/image` HTTP `200` trên ảnh Cloudflare R2 thật. | Xác minh trực tiếp trên hạ tầng thật, với kế toán/tư vấn pháp lý và chữ ký phê duyệt của Owner. | **`HOLD_FOR_OWNER_EXTERNAL_SIGN_OFF`** (`NOT_RUN` / `OPEN` / `IMPLEMENTED_BUT_NOT_CONFIRMED`) |

> **Cấm tạo PASS giả:** Việc Nhóm 1 đạt `VERIFIED` và 18/18 task Phase 3 hoàn thành trên repository **không đồng nghĩa** hệ thống đã đủ điều kiện mở bán công khai hay bật lập chỉ mục Google. Cấm bật `TP_SITE_INDEXABLE=true` hoặc bỏ `X-Robots-Tag: noindex, nofollow` trước khi toàn bộ các mục bắt buộc của Nhóm 2 được Owner ký duyệt.

---

## 2. Nhóm 1 — Repo-Verifiable Gate (`VERIFIED`)

### 2.1 Lệnh xác minh tự động trên repository

Chạy từ thư mục gốc checkout trước khi đóng gói release:

```bash
bash infra/release/check-golive-repo.sh
bash infra/release/test-deploy.sh
```

Trên máy vận hành Windows có Docker Desktop Linux containers (diễn tập stack Production synthetic cục bộ):

```powershell
./infra/release/build-local.ps1
./infra/release/local-drill.ps1 -LockWaitSeconds 300
```

CI cũng chạy `check-golive-repo.sh` ở job `Classify changes and validate docs`, với mọi loại thay đổi.

Các chốt an toàn `check-golive-repo.sh` kiểm tự động (fail-closed):

1. **Vệ sinh bí mật/PII/backup trong Git:** 0 tệp `.env` (trừ `.env.example`), `.pem`, `.key`, `.pfx`, `.p12`, `.secret`, `.dump`, `.dump.age`, `.sql.gz`, `.bak`, hoặc đường dẫn `secrets/` được track trong Git.
2. **Hạ tầng Caddy safe-by-default (`infra/caddy/Caddyfile`):**
   - Block `https://{$TP_SHOP_HOST}` sử dụng `import /etc/caddy/shop-robots.caddy` (không hardcode `X-Robots-Tag` trực tiếp trong `Caddyfile`).
   - Có đủ `infra/caddy/shop-robots.noindex.caddy` (phát `header X-Robots-Tag "noindex, nofollow"`) và `infra/caddy/shop-robots.indexable.caddy` (mẫu cutover go-live, không phát `noindex`).
   - Strip header `X-Store-Internal-Secret` từ internet (`header_up -X-Store-Internal-Secret`) trên **cả** block `(api)` **lẫn** `reverse_proxy store:3000` (bảo vệ endpoint 404 nội bộ `GAP-P317-01`), được kiểm sống bằng live spoof probe qua Caddy trong `infra/release/local-drill.ps1` (trả HTTP `401`, 0 bản ghi lọt vào `content.not_found_logs`).
   - Block `https://{$TP_ADMIN_HOST}` luôn giữ cố định `X-Robots-Tag "noindex, nofollow"`.
   - Log của Caddy bỏ header, query, token trong đường dẫn và che bớt IP khách (`NFR-04`). `infra/release/test-caddy-log.sh` chứng minh bằng Caddy thật.
3. **Compose Production safe-by-default (`infra/compose.prod.yml`):**
   - `caddy` mount mặc định `${TP_CADDY_SHOP_ROBOTS_FILE:-./caddy/shop-robots.noindex.caddy}:/etc/caddy/shop-robots.caddy:ro`.
   - `api` và `store` dùng `SITE_INDEXABLE: ${TP_SITE_INDEXABLE:-false}` (mặc định an toàn `false`).
   - `store` nạp runtime `${TP_CONFIG_DIR}/.env.store` (`REVALIDATE_SECRET`, `STORE_INTERNAL_SECRET`, `GA4_MEASUREMENT_ID`, `MEDIA_PUBLIC_BASE_URL`, `MEDIA_UPLOAD_ORIGIN`).
   - `postgres` chạy với `jit=off`.
   - Không mở cổng `postgres` hay `api` ra host; bật `cap_drop: [ALL]` và `security_opt: [no-new-privileges:true]`.
4. **Cơ sở dữ liệu & phân quyền:** Đủ **18** EF Core migrations (tới `202612250421_P1_09_CnyPurchasePrices.cs`) cùng `infra/postgres/{init-roles.sql,init-roles.sh,preflight.sql,protect-credentials.sql}`.
5. **Bộ script vận hành & cú pháp POSIX:** Đủ `infra/release/{deploy,backup,restore,migrate,smoke,schema-status,test-deploy,check-golive-repo,remote-release,test-remote-release,test-caddy-log,setup-host,edge-firewall}.sh`, `local-drill.ps1`, `build-local.ps1`, `verify-restore.sql`, toàn bộ `*.sh` pass `sh -n`.
6. **Runbook, E2E, Lighthouse, CI & wiring release `MEDIA_PUBLIC_BASE_URL`:** Đủ `p3-10-infrastructure.md`, `p3-18-analytics-search-console-merchant.md`, `p3-12-golive-checklist.md`, `p0-closure-acceptance.md`, `tests/e2e/run-e2e.mjs`, `apps/store/tests/lighthouse/run-lighthouse.mjs`, `.github/workflows/ci.yml` giữ đủ 4 required jobs + job `e2e` có điều kiện, `infra/Dockerfile.release-web` khai báo `ARG MEDIA_PUBLIC_BASE_URL` (không đặt `ENV MEDIA_PUBLIC_BASE_URL`), và `.github/workflows/release-images.yml` nối `MEDIA_PUBLIC_BASE_URL` cho `store` cùng guard `env.TP_BUILT_IMAGE != ''`.
7. **An toàn rollback & chất lượng tài liệu:** Pass `infra/release/test-deploy.sh` và `validate_docs` (`scripts/ci-fastpath.py`).

### 2.2 Ánh xạ đủ 16 tiêu chí nghiệm thu `AC-P3-01..16` (`docs/spec/07-roadmap.md:145-160`)

| Mã AC | Yêu cầu nghiệm thu (`07-roadmap.md`) | Task / PR đã merge trên `main` | Bộ kiểm thử tự động chứng minh | Trạng thái Nhóm 1 |
|---|---|---|---|---|
| `AC-P3-01` | Đổi giá khi đang checkout -> `409 price_changed` kèm báo giá mới, không tạo đơn | `P3-02` (PR `#70`, `685d8b8`) | Integration tests `P3_02_CheckoutTests` + Store browser checkout tests | `VERIFIED` |
| `AC-P3-02` | Đơn QR quá hạn 24h tự `cancelled` (`payment_expired`), nhả tồn, gửi email khách | `P3-03` (PR `#71`, `777c543`), `P3-06` (PR `#63`, `8dbc23a`), `P3-11` (PR `#82`, `212dcb2`) | Backend expiry tests + Full-stack Playwright E2E `tests/e2e/run-e2e.mjs` (luồng QR quá hạn + SMTP capture) | `VERIFIED` |
| `AC-P3-03` | Admin ghi đủ tiền đơn QR -> tự `confirmed`, khách nhận email | `P3-03` (PR `#71`, `777c543`), `P3-06` (PR `#63`, `8dbc23a`), `P3-11` (PR `#82`, `212dcb2`) | Backend payment auto-confirm tests + Full-stack Playwright E2E `tests/e2e/run-e2e.mjs` (COD + QR -> Admin -> email) | `VERIFIED` |
| `AC-P3-04` | Khách cũ đăng ký tài khoản bằng SĐT -> không thấy đơn cũ tới khi nhân viên mở khóa (`BR-IAM-04`) | `P3-05` (PR `#73`, `850f08b`) | Backend account history isolation & unlock tests + Store account Playwright spec | `VERIFIED` |
| `AC-P3-05` | Tra đơn đúng mã sai SĐT -> `404`; 11 lần sai trong 1 giờ -> bị chặn | `P3-04` (PR `#72`, `695847d`) | Backend `PublicOrderLookupTests` (rate limit & 404 masking) | `VERIFIED` |
| `AC-P3-06` | Trang sản phẩm có JSON-LD `Offer` đúng giá hiệu lực & `availability`; hàng độc bản đã bán -> `SoldOut` | `P3-09` (PR `#75`, `a36f9af`), `P3-13` (PR `#76`, `a5b66ea`) | `apps/store/tests/seo.test.tsx` + `apps/store/tests/browser/store-seo.spec.ts` | `VERIFIED` |
| `AC-P3-07` | Sửa giá KM trong Admin -> trang sản phẩm cập nhật trong `<= 1` phút (revalidate tag) | `P3-08` (PR `#74`, `6288f91`), `P3-09` (PR `#75`, `a36f9af`) | Backend `StorefrontInvalidate` tests + Store `/api/revalidate` & Playwright tag revalidation specs | `VERIFIED` |
| `AC-P3-08` | Lighthouse CI mobile (trang chủ, danh mục, sản phẩm, bài viết): Perf `>= 85`, SEO `= 100`, A11y `>= 90`, BP `>= 90` + JS `<= 150 KB` gzip | `P3-16` (PR `#80`, `9d03880`) | `apps/store/tests/lighthouse/run-lighthouse.mjs` (3 runs, tích hợp CI `frontend`). Trang sản phẩm đang tạm dùng ngưỡng 75 theo `GAP-DEPLOY-04` | `VERIFIED` cho ba trang; trang sản phẩm: chưa đạt 85, Owner chấp nhận tạm |
| `AC-P3-09` | `SITE_INDEXABLE=false` -> `robots.txt` chặn toàn bộ (`Disallow: /`), sitemap rỗng, `noindex, nofollow` | `P3-09` (PR `#75`, `a36f9af`), `P3-15` (PR `#79`, `3305a7a`), `P3-12` | `apps/store/tests/seo.test.tsx`, `apps/store/tests/browser/store-seo.spec.ts`, `infra/release/local-drill.ps1` | `VERIFIED` |
| `AC-P3-10` | `?trang=2` canonical chính nó + index; `?chat-lieu=...` `noindex,follow`; `?utm_source=...` canonical sạch; `/San-Pham/X/` -> `308 /san-pham/x` | `P3-09` (PR `#75`, `a36f9af`) | `apps/store/tests/seo.test.tsx` + `apps/store/tests/browser/store-seo.spec.ts` | `VERIFIED` |
| `AC-P3-11` | Sản phẩm 2 biến thể render `ProductGroup` có 2 `hasVariant`, giá/`availability` khớp trang & feed Merchant | `P3-09` (PR `#75`, `a36f9af`), `P3-15` (PR `#79`, `3305a7a`) | Backend PG17 feed tests + Store `seo.test.tsx` & `store-seo.spec.ts` (parity 2 lớp XML vs JSON-LD) | `VERIFIED` |
| `AC-P3-12` | Ấm độc bản bán xong: 200 + `SoldOut` + tương tự; sau 180 ngày -> lưu trữ, `301` về nghệ nhân | `P3-13` (PR `#76`, `a5b66ea`) | Backend sold-unique lifecycle & 180-day archive job tests + Store `SoldOut` & redirect specs | `VERIFIED` |
| `AC-P3-13` | Lưu trữ sản phẩm đã publish không có đích -> API tự chọn đích `BR-SEO-22`; chưa từng publish -> `404` | `P3-13` (PR `#76`, `a5b66ea`) | Backend `ArchiveProduct` destination fallback & unpublished 404 tests | `VERIFIED` |
| `AC-P3-14` | Trang chủ đề 3 SP -> `noindex` và ngoài sitemap; thêm SP thứ 4 -> index và vào sitemap | `P3-14` (PR `#68`, `a729279`), `P3-08` (PR `#74`), `P3-09` (PR `#75`) | Backend `LandingPages` `indexable` 3->4 tests + Store SSR robots/sitemap specs | `VERIFIED` |
| `AC-P3-15` | SEO Audit phát hiện: 2 SP trùng title, 1 ảnh bìa thiếu ALT, 1 chuỗi redirect, 1 SP mồ côi | `P3-17` (PR `#81`, `ff6b754`) | Backend `SeoAuditService` PG17 tests + Admin `/seo` Playwright specs | `VERIFIED` |
| `AC-P3-16` | Trang không tồn tại trả 404 thật; sau 3 lượt truy cập xuất hiện ở Admin "Lỗi 404" với `hits = 3` | `P3-17` (PR `#81`, `ff6b754`) | Backend `NotFoundLog` tests + Store `not-found.test.tsx` + Admin 404 -> Redirect specs | `VERIFIED` |

### 2.3 Tiến độ 18/18 task Phase 3 trên repository

- **17 task đã merge trên `origin/main` (`212dcb2`):** `P3-10` (#62), `P3-06` (#63), `P3-07` (#64), `P3-14` (#68), `P3-01` (#69), `P3-02` (#70), `P3-03` (#71), `P3-04` (#72), `P3-05` (#73), `P3-08` (#74), `P3-09` (#75), `P3-13` (#76), `P3-18` (#78), `P3-15` (#79), `P3-16` (#80), `P3-17` (#81), `P3-11` (#82).
- **Task cuối cùng (18/18):** `P3-12` (Checklist Go-Live `06 §10` + sửa `infra/` safe-by-default + Repo Gate).

---

## 3. Nhóm 2 — External / Ops / Legal Gate (`HOLD_FOR_OWNER_EXTERNAL_SIGN_OFF`)

> Toàn bộ các hạng mục dưới đây **chưa được thực thi hoặc chưa có xác nhận ngoài repo**. Mọi dòng giữ đúng trạng thái trung thực (`HOLD_FOR_OWNER_EXTERNAL_SIGN_OFF` / `NOT_RUN` / `OPEN` / `IMPLEMENTED_BUT_NOT_CONFIRMED`) cho tới khi Owner và Operator hoàn tất trên môi trường Production thật.

### 3.1 Ánh xạ đủ 16 mục Checklist trước Go-Live (`docs/spec/06-infrastructure.md` §10, dòng 261–276)

| # | Mục trong `06-infrastructure.md` §10 | Phân nhóm | Bằng chứng cần thu thập trên môi trường thật | Trạng thái |
|---|---|---|---|---|
| 01 | Domain, Cloudflare (Full strict), Caddy cấp chứng chỉ OK. | Nhóm 2 (Ops) | TLS thật cho `tratamgiao.vn` & `admin.tratamgiao.vn`, Cloudflare Full (strict), firewall chặn gọi trực tiếp `https://<IP VPS>` (`DOCKER-USER` / VPS firewall). | `HOLD_FOR_OWNER_EXTERNAL_SIGN_OFF` (`NOT_RUN`) |
| 02 | Email: SPF, DKIM, DMARC; gửi thử email đơn hàng không vào spam. | Nhóm 2 (Ops) | Bản ghi DNS SPF/DKIM/DMARC hợp lệ; bật SMTP và mốc `Notifications__CustomerEmailEnabledFromUtc` theo [production-deploy.md](production-deploy.md) mục 5; test gửi email xác nhận đơn thật qua SMTP Production (lưu ý cổng `587` STARTTLS hoặc kiểm `O5`/`P2-13` nếu provider đòi `465`) vào Inbox. | `HOLD_FOR_OWNER_EXTERNAL_SIGN_OFF` (`NOT_RUN`) |
| 03 | Có ít nhất một owner Production active đã đổi mật khẩu khởi tạo, verify TOTP và đăng nhập lại thành công qua HTTPS; tài khoản owner thứ hai được khuyến khích nhưng không bắt buộc. Lưu recovery/backup ngoài VPS an toàn, ghi nhận rủi ro mất TOTP khi chưa có tool offline; tạo sales/content tài khoản riêng, đổi mọi mật khẩu mặc định. | Nhóm 2 (`B01` / Ops) | Biên bản `B01` mục 1–4 trên HTTPS Production (che mọi secret/cookie/TOTP), danh sách nhân sự `sales`/`content` có mật khẩu riêng, xác nhận lưu vật liệu recovery ngoài VPS. | `HOLD_FOR_OWNER_EXTERNAL_SIGN_OFF` (`NOT_RUN`) |
| 04 | Backup chạy bằng `tp_readonly` có kiểm soát, không dùng làm tài khoản điều tra; quyền điều tra riêng không đọc IAM credentials/Data Protection keys mặc định. Restore drill cô lập thành công, khóa `age` cất ngoài VPS. | Nhóm 1 (drill local `VERIFIED`) + Nhóm 2 (VPS/S3 thật) | Log chạy `backup.sh` thật lên S3 VN, kiểm SHA-256 + `restore.sh` cô lập đo RPO/RTO (`NFR-05`), diễn tập `teapremium-release restore` trên VPS theo [production-deploy.md](production-deploy.md) mục 7, cất khóa `age` tại 2 nơi độc lập ngoài VPS, đối chiếu `DEC-30`. | `HOLD_FOR_OWNER_EXTERNAL_SIGN_OFF` (`NOT_RUN` trên Prod) |
| 05 | Uptime monitor + Telegram cảnh báo hoạt động. | Nhóm 2 (Ops) | Monitor gọi `https://tratamgiao.vn/health/ready` mỗi 1–5 phút; diễn tập ngắt thử xác nhận nhận cảnh báo Telegram trong `<= 5` phút. | `HOLD_FOR_OWNER_EXTERNAL_SIGN_OFF` (`NOT_RUN`) |
| 06 | Trang chính sách đổi trả, vận chuyển, thanh toán, bảo mật, điều khoản đã publish (`BR-CNT-03`). | Nhóm 2 (Content/Legal) | Đủ 5 trang `published` trên DB Production với nội dung chính thức đã được Owner duyệt (không dùng văn bản giữ chỗ), khớp `DEC-12` & `NFR-12`. | `HOLD_FOR_OWNER_EXTERNAL_SIGN_OFF` (`NOT_RUN`) |
| 07 | Kiểm tra quy định hiện hành về website TMĐT bán hàng (thông báo với Bộ Công Thương, thông tin bắt buộc trên website) và nghĩa vụ hóa đơn/thuế của hộ kinh doanh với kế toán. | Nhóm 2 (`G24` / `Q6`) | Hồ sơ tư vấn kế toán/pháp lý (`NFR-13`, `DEC-18`), mã số thuế/thông tin chủ sở hữu ở chân trang, bằng chứng nộp thông báo Bộ Công Thương (nếu thuộc diện). | `HOLD_FOR_OWNER_EXTERNAL_SIGN_OFF` (`OPEN`) |
| 08 | Rà consent và chính sách bảo mật theo Luật Bảo vệ dữ liệu cá nhân 2025 (`NFR-12`). | Nhóm 2 (`G24` / `Q7`) | Văn bản thẩm định pháp lý cho consent checkout (`G06`), chiến dịch `care` (`Q7`), chính sách lưu giữ `DataRetentionJob` (`BR-CRM-12`), và chuyển dữ liệu phân tích GA4. | `HOLD_FOR_OWNER_EXTERNAL_SIGN_OFF` (`OPEN`) |
| 09 | Thông tin chuyển khoản (`payment.bank`) đúng; chuyển thử 1 đơn thật với số tiền nhỏ. | Nhóm 2 (Ops/Finance) | Kiểm số tài khoản, chủ tài khoản, mã ngân hàng VietQR trong Admin Settings; quét QR và chuyển thử 1 giao dịch thật giá trị nhỏ, ghi nhận tiền trong Admin thành công rồi hoàn/hủy sạch dữ liệu thử. | `HOLD_FOR_OWNER_EXTERNAL_SIGN_OFF` (`NOT_RUN`) |
| 10 | Nhập tồn đầu kỳ, kiểm kê đối chiếu. | Nhóm 2 (Ops/Inventory) | Biên bản nhập tồn đầu kỳ trên DB Production và đối chiếu vật lý khớp 100% số lượng thực tế trong kho (đặc biệt hàng độc bản `is_unique_piece`). | `HOLD_FOR_OWNER_EXTERNAL_SIGN_OFF` (`NOT_RUN`) |
| 11 | Import khách cũ (dry-run -> chạy thật). | Nhóm 2 (Ops/CRM / `Q5`) | Chốt `Q5`, chạy `POST /api/v1/admin/customers/import?dryRun=true` xử lý 0 lỗi & cảnh báo trùng Zalo, sau đó chạy `dryRun=false` và đối chiếu tổng hồ sơ. | `HOLD_FOR_OWNER_EXTERNAL_SIGN_OFF` (`NOT_RUN`) |
| 12 | Google Search Console xác minh domain, gửi sitemap; `SITE_INDEXABLE=true`. | Nhóm 2 (SEO/Ops) | Thực hiện theo [p3-18-analytics-search-console-merchant.md](p3-18-analytics-search-console-merchant.md) §2 và chỉ bật `TP_SITE_INDEXABLE=true` + `shop-robots.indexable.caddy` theo Mục 4 bên dưới. | `HOLD_FOR_OWNER_EXTERNAL_SIGN_OFF` (`NOT_RUN`) |
| 13 | SEO Audit (`BR-SEO-60`) không còn mục mức "Lỗi"; kiểm Rich Results Test 1 trang mỗi loại; crawl thử toàn site không có 4xx/5xx/chuỗi redirect. | Nhóm 2 (SEO/Ops) | Màn hình Admin `/seo` báo 0 mục mức `error` trên dữ liệu thật; ảnh chụp Rich Results Test đại diện đủ 9 loại trang; báo cáo crawl toàn site sạch 4xx/5xx/redirect chain. | `HOLD_FOR_OWNER_EXTERNAL_SIGN_OFF` (`NOT_RUN`) |
| 14 | Google Merchant Center: xác minh website, cấu hình giao hàng/đổi trả, nộp feed `/feeds/google-merchant.xml`, bật hiển thị miễn phí. | Nhóm 2 (SEO/Ops) | Thực hiện theo [p3-18-analytics-search-console-merchant.md](p3-18-analytics-search-console-merchant.md) §3; feed nạp thành công không lỗi giá/tình trạng/ảnh watermark. | `HOLD_FOR_OWNER_EXTERNAL_SIGN_OFF` (`NOT_RUN`) |
| 15 | Google Business Profile (nếu có địa chỉ đón khách), NAP khớp website. | Nhóm 2 (Ops/Marketing) | Xác minh GBP (hoặc ghi nhận `NOT_APPLICABLE` có chữ ký Owner nếu không đón khách trực tiếp); kiểm Name–Address–Phone khớp tuyệt đối footer & JSON-LD `Organization`/`Store`. | `HOLD_FOR_OWNER_EXTERNAL_SIGN_OFF` (`NOT_RUN`) |
| 16 | Không còn dữ liệu demo trong DB production. | Nhóm 2 (Ops) | Xác nhận DB Production khởi tạo sạch từ migration (không nạp seed demo), kiểm số đơn/khách/sản phẩm mẫu = 0 trước khi mở bán. | `HOLD_FOR_OWNER_EXTERNAL_SIGN_OFF` (`NOT_RUN`) |

### 3.2 Ánh xạ đủ 7 mục nghiệm thu `B01` (`docs/plans/p0-closure-acceptance.md` §3)

> Mọi phép thử dưới đây bắt buộc chạy trên môi trường Production thật (không dùng dữ liệu khách thật cho negative test; không ghi password, cookie, CSRF token, TOTP secret vào log/biên bản).

| # | Hạng mục `B01` | Kỳ vọng bắt buộc trước dữ liệu thật / go-live | Trạng thái hiện tại |
|---|---|---|---|
| 1 | **HTTPS** | Caddy, chứng chỉ TLS thật, domain `admin.tratamgiao.vn`, cookie `__Host-*` cùng origin và API qua reverse proxy đúng cấu hình trusted proxy. | `NOT_RUN` (`HOLD_FOR_OWNER_EXTERNAL_SIGN_OFF`) |
| 2 | **Owner đầu** | Bootstrap khi DB Production chưa có owner ([production-deploy.md](production-deploy.md) mục 5); đổi mật khẩu khởi tạo, setup & verify TOTP, đăng nhập lại qua HTTPS; owner nhận đủ quyền. | `NOT_RUN` (`HOLD_FOR_OWNER_EXTERNAL_SIGN_OFF`) |
| 3 | **TOTP / CSRF** | Thiếu/sai TOTP không vượt cổng sẵn sàng; `POST`/`PATCH` thiếu hoặc sai `X-CSRF-TOKEN` bị từ chối và không tác động DB. | `NOT_RUN` (`HOLD_FOR_OWNER_EXTERNAL_SIGN_OFF`) |
| 4 | **Lockout / logout / password** | Sai mật khẩu 5 lần bị khóa 15 phút; phiên sau logout bị từ chối; đổi mật khẩu thu hồi toàn bộ phiên cũ. | `NOT_RUN` (`HOLD_FOR_OWNER_EXTERNAL_SIGN_OFF`) |
| 5 | **Settings / audit** | Owner sửa một setting không nhạy cảm qua API; `platform.audit_logs` ghi đúng actor, thời điểm, trước/sau và không lộ PII/secret. | `NOT_RUN` (`HOLD_FOR_OWNER_EXTERNAL_SIGN_OFF`) |
| 6 | **Backup / restore** | Backup bằng `tp_readonly` có kiểm soát, mã hóa `age` và restore thành công vào DB cô lập; không dùng `tp_readonly` cho điều tra tay. | `NOT_RUN` trên Prod (`HOLD_FOR_OWNER_EXTERNAL_SIGN_OFF`) |
| 7 | **Owner thứ hai** | **OPTIONAL** (tạo qua `POST /api/v1/admin/staff` với `staff.manage` + CSRF); không chặn go-live nhưng khuyến nghị để giảm rủi ro mất TOTP duy nhất (`B01` §4). | `NOT_RUN (optional)` |

### 3.3 Cổng xác minh pháp lý, thuế & hạ tầng `G24` (`docs/analysis/spec-gaps.md:59,153`)

| Hạng mục `G24` | Tham chiếu spec | Nội dung cần chuyên gia / Owner xác nhận bằng văn bản | Trạng thái |
|---|---|---|---|
| Bảo vệ dữ liệu cá nhân (NĐ 13/2023/NĐ-CP & Luật BVDLCN 2025) | `NFR-12`, `06 §10`, `BR-CRM-09/11/12` | Rà biểu mẫu consent (checkout `G06`, chiến dịch `care` `Q7`), hồ sơ xử lý dữ liệu cá nhân, thời hạn lưu giữ trước khi kích hoạt xóa thật của `DataRetentionJob` (`BR-CRM-12`). | `OPEN` / `NOT_RUN` (`EXTERNAL_VERIFICATION`) |
| Website TMĐT bán hàng (Bộ Công Thương) | `NFR-13`, `06 §10` | Kiểm nghĩa vụ thông báo website TMĐT bán hàng và các thông tin bắt buộc công bố trên trang chủ/footer/chính sách. | `OPEN` / `NOT_RUN` (`EXTERNAL_VERIFICATION`) |
| Nghĩa vụ thuế & hóa đơn hộ kinh doanh | `DEC-18`, `Q6`, `06 §10` | Xác nhận với kế toán ngưỡng doanh thu hóa đơn điện tử và căn cứ kê khai doanh thu (ngày giao hàng vs ngày thu tiền). | `OPEN` / `NOT_RUN` (`EXTERNAL_VERIFICATION`) |
| Vị trí lưu trữ dữ liệu VPS / Cloudflare R2 / Backup S3 VN | `DEC-19`, `Q8`, `06 §1` | Xác nhận nhà cung cấp VPS tại Việt Nam, bucket backup mã hóa đặt tại Việt Nam, phạm vi dữ liệu công khai trên R2 (chỉ ảnh sản phẩm/bài viết, không PII khách). | `OPEN` / `NOT_RUN` (`EXTERNAL_VERIFICATION`) |
| Chuyển dữ liệu phân tích ra nước ngoài (GA4) | `BR-SEO-94`, `NFR-12` | Thẩm định điều kiện pháp lý khi khách đồng ý cookie phân tích và gửi sự kiện (0 PII) tới Google Analytics 4 (`analytics_storage="granted"`). | `OPEN` / `NOT_RUN` (`EXTERNAL_VERIFICATION`) |

### 3.4 Tám câu hỏi nghiệp vụ mở `Q1–Q8` (`docs/spec/00-README.md:72-79`)

| Mã | Câu hỏi cần Owner chốt trước go-live | Mặc định tạm trong spec | Trạng thái |
|---|---|---|---|
| `Q1` | Phí ship đồng giá và ngưỡng freeship bao nhiêu? | `30.000 đ`, freeship từ `1.000.000 đ` | `OPEN` (`HOLD_FOR_OWNER_EXTERNAL_SIGN_OFF`) |
| `Q2` | Mức giảm cho người được giới thiệu và quà cho người giới thiệu? | Giảm `100.000 đ` cho đơn `>= 500.000 đ`; voucher `100.000 đ` hạn `90` ngày *(kích hoạt ở P5)* | `OPEN` (`HOLD_FOR_OWNER_EXTERNAL_SIGN_OFF`) |
| `Q3` | Nhân viên bán hàng được tự giảm tối đa bao nhiêu %? | `10%` | `OPEN` (`HOLD_FOR_OWNER_EXTERNAL_SIGN_OFF`) |
| `Q4` | Đơn COD có bắt buộc gọi xác nhận trước khi gửi? | Có (`orders.cod_requires_call = true`) | `OPEN` (`HOLD_FOR_OWNER_EXTERNAL_SIGN_OFF`) |
| `Q5` | Danh sách khách cũ: tất cả đều đã từng mua? | Có (`had_purchase = true` mặc định khi import) | `OPEN` (`HOLD_FOR_OWNER_EXTERNAL_SIGN_OFF`) |
| `Q6` | Kế toán xác nhận căn cứ ghi nhận doanh thu cho kê khai (ngày giao hay ngày thu tiền)? | Ngày giao (`DEC-07`), xuất kèm cả ngày thu tiền | `OPEN` (`HOLD_FOR_OWNER_EXTERNAL_SIGN_OFF`) |
| `Q7` | Tư vấn pháp lý xác nhận cách xin consent khách cũ qua chiến dịch `care` (`BR-CRM-09`)? | Như `BR-CRM-09` | `OPEN` (`HOLD_FOR_OWNER_EXTERNAL_SIGN_OFF`) |
| `Q8` | Nhà cung cấp VPS, object storage backup, SMTP? | Chọn khi triển khai hạ tầng Production (`P3-10`) | `OPEN` (`HOLD_FOR_OWNER_EXTERNAL_SIGN_OFF`) |

### 3.5 Các quyết định `O5` chưa xác nhận tường minh (`ADR-P2-01` §5)

> Theo chỉ đạo `O5` tại [ADR-P2-01-phase2-contracts.md](../decisions/ADR-P2-01-phase2-contracts.md) §5, bốn nhóm dưới đây đã merge trong mã nguồn nhưng **giữ nguyên trạng thái `IMPLEMENTED_BUT_NOT_CONFIRMED`** — tuyệt đối không tự nâng lên `OWNER_APPROVED` hay `CLOSED` cho tới khi Owner rà soát và ký xác nhận:

| Nhóm `O5` | Nội dung đã triển khai cần Owner rà soát trước go-live | Trạng thái |
|---|---|---|
| **`P1-13`** (`GAP-P1-13-01..03`, `ASSUMPTION-01..02`) | Hydrate nhãn biến thể tối đa `5 x 100` trang khi mở URL trực tiếp; tách lỗi `409 concurrency_conflict`; cổng `/inventory` theo `inventory.read`; ẩn filter product-type khi thiếu `catalog.read`. | `IMPLEMENTED_BUT_NOT_CONFIRMED` |
| **`P2-02`** (`GAP-P202-01..03`, `ASSUMPTION-P202-01..03`, `R-P201-04`) | `correct-identity` từ chối đổi/xóa SĐT khi khách đã có `customer_accounts`; quyền `customers.write` cho `addresses` & `tags`; `rowVersion` tùy chọn trên sub-resource; tìm `q` literal substring + đuôi SĐT; mã `KH` 6 chữ số; siết đầu số di động VN (giữ sentinel `+84000000000`). | `IMPLEMENTED_BUT_NOT_CONFIRMED` |
| **`P2-05`** (`GAP-P205-01`, `ASSUMPTION-P205-01..02`) | Voucher tính ra `0 đ` trả `422 voucher_min_order`; mở rộng đối soát `inventory.reservations` giữ nguyên DTO alerts; chỉ cho bán biến thể có `product.status = 'active'` và `variant.status = 'active'`. | `IMPLEMENTED_BUT_NOT_CONFIRMED` |
| **`P2-13`** (`GAP-01..03`, `ASSUMPTION-01..02`) | Digest `08:00` đọc 6 chỉ số từ bảng P2; cửa sổ `expiring = 24h`; watermark cảnh báo Telegram tức thời cho `reconciliation_mismatch` & outbox `dead`; `notify.telegram_chat_id` rỗng = tắt kênh; **SMTP thuần BCL dùng STARTTLS cổng `587` (từ chối cổng `465`)** — cần khớp nhà cung cấp SMTP chọn ở `Q8`. | `IMPLEMENTED_BUT_NOT_CONFIRMED` |

### 3.6 Bàn giao pre-release build từ `P3-16` & hạng mục vận hành còn mở

1. **Bàn giao pre-release build từ `P3-16` (`MEDIA_PUBLIC_BASE_URL` build-arg):**
   - `apps/store` sử dụng `output: "standalone"` nên `next.config.ts` đóng băng `images.remotePatterns` từ biến `MEDIA_PUBLIC_BASE_URL` **tại thời điểm `next build`** (`apps/store/src/lib/seo/image-config.ts`).
   - **Phần wiring build-arg trong repository (`VERIFIED`):** Đã hoàn tất qua chore `seo-release-media-arg` (`OWNER_APPROVED` Option B): `infra/Dockerfile.release-web` khai báo `ARG MEDIA_PUBLIC_BASE_URL` trong stage `build` (không lộ vào `ENV` runtime image), fail-closed trước `next build` và kiểm chứng trực tiếp `nextConfig.images.remotePatterns` trong `/out/apps/store/server.js` khi `APP=store` (`APP=admin` vẫn build không cần biến này); `infra/release/build-local.ps1` mặc định truyền `https://media.localhost` cho drill cục bộ; `.github/workflows/release-images.yml` đọc `inputs.media_public_base_url || vars.MEDIA_PUBLIC_BASE_URL` (fail-closed ở `workflow_dispatch` khi rỗng, skip build/push `store` kèm `::warning::` ở `workflow_run` khi chưa đặt Repository Variable `vars.MEDIA_PUBLIC_BASE_URL`, và từ chối mọi URL không phải `https://` hợp lệ ở cả hai trigger).
   - **Phần xác minh live ngoài repo (`HOLD_FOR_OWNER_EXTERNAL_SIGN_OFF` / `NOT_RUN`):** Trước khi phát hành tag Production, Operator bắt buộc cấu hình GitHub Actions Repository Variable `MEDIA_PUBLIC_BASE_URL` trỏ đúng domain Cloudflare R2 thật (`https://media.tratamgiao.vn`), đẩy lại image `store` cho đúng commit SHA phát hành, và kiểm trực tiếp `/_next/image?url=https%3A%2F%2Fmedia.tratamgiao.vn%2F...` trả HTTP `200` trên ảnh R2 thật. Lưu ý: `workflow_dispatch` trên `Release images` chỉ chạy kiểm build (dry-run, không push GHCR vì bước publish yêu cầu `github.event_name == 'workflow_run' && env.TP_BUILT_IMAGE != ''`); để đẩy image `store` lên GHCR sau khi đặt `vars.MEDIA_PUBLIC_BASE_URL`, Operator cần re-run lượt `workflow_run` của `Release images` cho đúng SHA `main` đó (hoặc push/merge commit mới lên `main`).
2. **Bảo vệ dữ liệu thật & `DataRetentionJob` (`BR-CRM-12`):**
   - `DataRetentionJob` mặc định ở chế độ dry-run (không tự xóa bản ghi thật). Chỉ kích hoạt chế độ xóa định kỳ sau khi hoàn tất thẩm định `G24` và phê duyệt chính sách lưu giữ dữ liệu.
3. **Kiểm thử vận hành GA4 & Consent Mode v2 (`P3-18`):**
   - Trước mở bán, thực hiện trọn bộ 6 bước kiểm trên cửa sổ ẩn danh & GA4 DebugView trong [p3-18-analytics-search-console-merchant.md](p3-18-analytics-search-console-merchant.md) §4.2 (0 request Google trước đồng ý, 9 sự kiện e-commerce 0 PII, chống lặp `purchase` khi F5, `tp_utm` độc lập consent).
4. **Pin digest base images & giới hạn tài nguyên:**
   - Pin digest cho image `caddy` và `postgres` trong `TP_COMPOSE_ENV` theo [p3-10-infrastructure.md](p3-10-infrastructure.md), kiểm thực tế giới hạn RAM/CPU trên VPS chọn ở `Q8`.

---

## 4. Quy trình Cutover an toàn (`noindex -> indexable`)

> **Điều kiện kích hoạt:** Chỉ thực hiện **SAU KHI** toàn bộ các mục bắt buộc của **Nhóm 2** ở Mục 3 đã hoàn tất và có chữ ký phê duyệt của Owner.

### 4.1 Kiểm tra tiền cutover (Pre-cutover Gate)

1. Xác nhận trạng thái hiện hành đang khóa an toàn:
   - `TP_SITE_INDEXABLE=false` và `TP_CADDY_SHOP_ROBOTS_FILE=./caddy/shop-robots.noindex.caddy` (hoặc bỏ trống để nhận mặc định).
   - `curl -sI https://tratamgiao.vn/` có `X-Robots-Tag: noindex, nofollow`.
2. Xác nhận 5 trang chính sách (`BR-CNT-03`) đã publish, DB Production sạch 0 dữ liệu demo, và Admin `/seo` có `0` mục mức `error`.
3. Tạo 1 bản backup mã hóa mới nhất trước cutover:

```bash
sudo teapremium-release backup
```

### 4.2 Thực thi Cutover

Chạy trên VPS Production bằng tài khoản `tpadmin`. Không gọi thẳng `docker compose` trên VPS: `.env.compose` có `APP_VERSION=managed-by-release` và không chứa tag thật, còn `teapremium-release` dùng đúng image đã ghi nhận.

1. Mở `sudo nano /etc/teapremium/.env.compose` (ngoài checkout, `root:deploy`, mode `0640`), cập nhật đúng 2 biến:

```dotenv
TP_SITE_INDEXABLE=true
TP_CADDY_SHOP_ROBOTS_FILE=./caddy/shop-robots.indexable.caddy
```

2. Áp dụng cho `caddy`, `api` và `store`:

```bash
sudo -u deploy teapremium-release reapply
```

Lệnh kiểm cấu hình Caddy trước, tạo lại container Caddy, tạo lại `api` và `store` vì biến môi trường đã đổi, rồi tự chạy smoke test. Cấu hình Caddy sai thì lệnh dừng, chưa thay container nào.

Sau đó vào Cloudflare, **Caching → Configuration → Purge Everything**: ảnh lưu ở Cloudflare từ trước cutover còn mang `X-Robots-Tag: noindex`.

3. Kiểm tra hậu cutover:

```bash
TP_SHOP_HOST=tratamgiao.vn
TP_ADMIN_HOST=admin.tratamgiao.vn
# 1. Shop trả lời và không còn X-Robots-Tag noindex:
headers=$(curl -fsSI "https://${TP_SHOP_HOST}/") && ! printf '%s\n' "$headers" | grep -i 'x-robots-tag' && echo 'OK: shop indexable' || echo 'LỖI: shop còn noindex hoặc không trả lời'
# 2. Admin vẫn BẮT BUỘC giữ X-Robots-Tag noindex, nofollow:
curl -sI "https://${TP_ADMIN_HOST}/" | grep -iq 'x-robots-tag: noindex, nofollow' && echo 'OK: admin noindex' || echo 'LỖI: admin thiếu noindex'
# 3. robots.txt công bố Sitemap và không còn Disallow: / toàn bộ:
curl -fsS "https://${TP_SHOP_HOST}/robots.txt"
# 4. Sitemap index trả đủ 9 sitemap con và feed Merchant có sản phẩm hợp lệ:
curl -fsS "https://${TP_SHOP_HOST}/sitemap.xml" | grep -c '<sitemap>'
curl -fsS "https://${TP_SHOP_HOST}/feeds/google-merchant.xml" | grep -c '<item>'
# 5. Chứng minh Caddy vẫn strip X-Store-Internal-Secret từ internet (phải nhận 401):
curl -s -o /dev/null -w '%{http_code}\n' -X POST \
  -H 'Content-Type: application/json' \
  -H 'X-Store-Internal-Secret: external-probe-value' \
  --data '{"path":"/cutover-probe","isBot":false}' \
  "https://${TP_SHOP_HOST}/api/v1/store/not-found"
```

4. Hoàn tất bước nộp `https://tratamgiao.vn/sitemap.xml` trên Google Search Console và bật Scheduled Fetch `/feeds/google-merchant.xml` trên Google Merchant Center theo [p3-18-analytics-search-console-merchant.md](p3-18-analytics-search-console-merchant.md).

### 4.3 Rollback tức thì về `noindex` (khi phát hiện sự cố sau cutover)

Đặt lại 2 biến trong `/etc/teapremium/.env.compose`:

```dotenv
TP_SITE_INDEXABLE=false
TP_CADDY_SHOP_ROBOTS_FILE=./caddy/shop-robots.noindex.caddy
```

Chạy lại `sudo -u deploy teapremium-release reapply` và xác nhận `curl -sI https://tratamgiao.vn/` trả lại `X-Robots-Tag: noindex, nofollow`, `/robots.txt` trả `Disallow: /`, và `/sitemap.xml` rỗng.

---

## 5. Ký duyệt Go-Live của Owner (`HOLD_FOR_OWNER_EXTERNAL_SIGN_OFF`)

- [ ] **Nhóm 1 — Repo-Verifiable Gate:** Đã đối chiếu `check-golive-repo.sh` = `PASS`, `local-drill.ps1` = `PASS`, CI Production release SHA xanh 100%.
- [ ] **Nhóm 2 — 16 mục `06-infrastructure.md` §10:** Đã hoàn tất và lưu bằng chứng ngoài repo cho tất cả hạng mục bắt buộc.
- [ ] **Nhóm 2 — `B01` Production:** Đã nghiệm thu đủ 6 mục bắt buộc (HTTPS, Owner đầu, TOTP/CSRF, Lockout/logout/password, Settings/audit, Backup/restore) trên môi trường thật.
- [ ] **Nhóm 2 — `G24` & `Q1–Q8` & `O5`:** Đã có xác nhận pháp lý/kế toán/hạ tầng, chốt `Q1–Q8`, và rà soát `O5`.
- [ ] **Pre-release `P3-16` follow-up (hạ tầng thật):** Đã cấu hình GitHub Actions Repository Variable `MEDIA_PUBLIC_BASE_URL` cho domain thật (wiring build-arg trong repo đã hoàn tất), build/push image `store` đúng SHA và kiểm live `/_next/image` trả HTTP `200` trên ảnh Cloudflare R2 thật.
- [ ] **Loại ấm trên Production (`GAP-CAT-PREFIX-01`):** Trước khi tạo hoặc import sản phẩm đầu tiên, đã đổi loại `teapot` trong Admin thành tên "Ấm tử sa", tiền tố `ATS` theo [production-deploy.md](production-deploy.md) mục 9.7. `NOT_RUN`.
- [ ] **Ảnh đánh giá của khách:** `.env.store` có `MEDIA_UPLOAD_ORIGIN` trùng `MediaStorage__Endpoint`, bucket riêng tư của R2 có CORS `PUT` cho `https://tratamgiao.vn`, và đã đính thử một ảnh theo [production-deploy.md](production-deploy.md) mục 9.8. `NOT_RUN`.
- [ ] **Ủy quyền Cutover:** Owner phê duyệt bật `TP_SITE_INDEXABLE=true` + `shop-robots.indexable.caddy` và mở bán công khai.

- **Người phê duyệt (Owner):** `____________________________` · **Ngày ký:** `____-__-__`

---

## 6. Tài liệu liên quan

- [06-infrastructure.md](../spec/06-infrastructure.md) — Hạ tầng, bảo mật máy chủ & §10 Checklist trước go-live
- [07-roadmap.md](../spec/07-roadmap.md) — Lộ trình Phase 3 & `AC-P3-01..16`
- [00-README.md](../spec/00-README.md) — `Q1–Q8`, `DEC-01..30`
- [p0-closure-acceptance.md](../plans/p0-closure-acceptance.md) — Nghiệm thu `B01` §3
- [spec-gaps.md](../analysis/spec-gaps.md) — Trạng thái `G24` & `Q1–Q8`
- [ADR-P2-01-phase2-contracts.md](../decisions/ADR-P2-01-phase2-contracts.md) — Danh mục `O5` (`IMPLEMENTED_BUT_NOT_CONFIRMED`)
- [p3-10-infrastructure.md](p3-10-infrastructure.md) — Runbook triển khai, backup, restore & xoay chứng chỉ
- [p3-18-analytics-search-console-merchant.md](p3-18-analytics-search-console-merchant.md) — Runbook GA4, Search Console & Merchant Center
