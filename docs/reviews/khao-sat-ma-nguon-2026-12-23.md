# Báo cáo khảo sát mã nguồn Trà Tâm Giao — 23/12/2026

- **Bản khảo sát:** `origin/main` tại `f9026e3a579585d27b566a5937fb9a4b92ec0012` (sau PR #105).
- **Loại:** đọc mã nguồn, đối chiếu spec, xem các trang công khai của `tratamgiao.vn`. Không sửa code, spec, database hay máy chủ.
- **Người đọc:** Owner, để quyết định việc cần làm trước khi mở bán.

## Kết luận

**Chưa nên mở bán.** Nền kỹ thuật tốt, không tìm thấy lỗi mất dữ liệu hàng loạt hay chiếm quyền quản trị. Còn 12 việc mức P1: 9 việc nêu ở mục 2.1 và 3 việc bảo mật nêu ở mục 2.6. Phần lớn là lỗi khu trú, sửa được mà không cần đổi kiến trúc.

Nên làm theo thứ tự: bảo vệ dữ liệu khách và tiền, rồi trang thanh toán, rồi những phần còn thiếu để vận hành (Cài đặt, email, khôi phục dữ liệu, nội dung chính sách).

## 1. Tình trạng hiện tại

### 1.1 Mức hoàn thành

| Hạng mục | Tình trạng |
|---|---|
| Roadmap P0–P5 | Mỗi task đều có hồ sơ triển khai trong `docs/plans/`. Vẫn còn yêu cầu trong spec chưa có màn hình, xem mục 2.2. |
| Roadmap P6 (SePay, GHN/GHTK, Zalo OA, hóa đơn điện tử...) | Chưa làm, đúng kế hoạch: chỉ kích hoạt khi đủ điều kiện. |
| CI trên `main` | Đạt tại `f9026e3`. |
| Deploy production | Đạt tại `f9026e3` ngày 23/12/2026. |
| `tratamgiao.vn` | Đang chạy sau Cloudflare, có HTTPS, và chặn lập chỉ mục (`noindex`, `robots.txt` chặn toàn bộ, sitemap rỗng). Đây là trạng thái đúng trước go-live. |
| Dữ liệu trên web | Chưa có sản phẩm hay bài viết hiển thị. |
| PR đang mở | Không có. |

### 1.2 Những phần đọc thấy chắc chắn

- **Đơn hàng và tiền:** khóa và chống trùng khi đặt đơn, giữ hàng, đếm lượt voucher, ghi thanh toán, hoàn tiền, đối soát COD, tự hủy đơn quá hạn.
- **Kho:** giá vốn bình quân đúng `BR-INV-05`, có chốt cho hàng độc bản, hàng đang giữ và kiểm kê.
- **Báo cáo tài chính:** ranh giới kỳ theo giờ Việt Nam, không đếm trùng, tính hoàn tiền đúng loại.
- **Quản trị:** quyền trên từng API, TOTP, CSRF, chốt giữ owner cuối cùng; không thấy đường leo quyền.
- **Nội dung:** HTML từ Admin đều qua bộ lọc; chuyển hướng do Admin tạo chỉ trỏ nội bộ và chặn vòng lặp.
- **Import và export:** giới hạn dung lượng và số dòng, từ chối công thức và macro.
- **Hạ tầng:** deploy có cổng duyệt, backup trước migration, quay lại image cũ; container không chạy bằng root; chỉ Caddy mở cổng; action trong CI được ghim SHA.
- **Bí mật:** quét các mẫu khóa phổ biến trong lịch sử git không thấy khóa bị lộ.

### 1.3 Thư viện

| Nhóm | Tình trạng |
|---|---|
| npm chạy production | `pnpm audit --prod`: không có lỗ hổng đã biết. |
| npm công cụ phát triển | 5 cảnh báo ở `cross-spawn` và `minimatch` (1 critical, 3 high, 1 moderate), đi theo ESLint và Lighthouse CI. Không nằm trong bản chạy cho khách. |
| Next.js | Đang 16.4.6, mới nhất 16.5.3. |
| .NET | Đang 10.0.15/10.0.16. Đã có .NET 11 nhưng chưa cần chuyển. |
| Cập nhật tự động | Repo chưa có cấu hình Dependabot hay Renovate. |

## 2. Rủi ro

**Mức độ:** `P1` = sai hành vi bắt buộc hoặc lỗi bảo mật, cần sửa trước mở bán. `P2` = nên sửa sớm. `P3` = nhỏ hoặc tùy chọn. Không có `P0`.

**Độ chắc chắn:** `VERIFIED` = đã đọc lại trực tiếp đoạn mã liên quan hoặc đo thật. `REPORTED` = một lượt soát tìm ra, chưa kiểm lại lần hai. Trừ khi ghi "đo thật", chưa lỗi nào được tái hiện bằng cách chạy ứng dụng.

### 2.1 Việc P1 cần xong trước khi mở bán

| Mã | Vấn đề | Hậu quả | Vị trí | Độ chắc |
|---|---|---|---|---|
| R1 | Sửa một dòng trong đơn thì mọi dòng bị tính lại theo giá hiện tại, trái `BR-PRC-03`. | Đơn đã trả đủ tiền lúc khuyến mãi có thể thành thiếu tiền và không giao được. | `backend/src/TeaPremium.Application/Orders/AdminOrderUseCases.cs:1293` | VERIFIED |
| R2 | Mất mạng đúng lúc bấm đặt hàng khiến lần bấm lại chỉ được "phát lại", máy chủ không có gì để phát, rồi mọi lần sau đều bị từ chối. | Khách không đặt được hàng cho tới khi tải lại trang, trong khi chưa có đơn nào. | `apps/store/src/lib/browser-api.ts:464` | VERIFIED |
| R3 | Trang Cài đặt trong Admin là khung trống "Đang xây dựng"; API đã có. | Không nhập được tài khoản ngân hàng, hotline, địa chỉ, phí ship, GA4 qua giao diện. Thiếu tài khoản ngân hàng thì đơn chuyển khoản bị từ chối. | `apps/admin/src/components/admin-screen.tsx:95` | VERIFIED |
| R4 | Một lần kiểm tra phiên lỗi (chạy mỗi 60 giây) thay cả màn hình Admin bằng trang báo lỗi. | Nhân viên mất đơn hoặc phiếu nhập đang gõ khi API khởi động lại hoặc chập mạng. | `apps/admin/src/components/shell/admin-workspace-shell.tsx:161` | VERIFIED |
| R5 | Email cho khách cần thêm `Notifications__CustomerEmailEnabledFromUtc`, nhưng file mẫu và tài liệu vận hành không nhắc tới. | Điền đủ SMTP mà khách vẫn không nhận email đặt hàng, thanh toán, giao hàng; hệ thống không báo gì. Chưa biết VPS đã đặt biến này hay chưa. | `backend/src/TeaPremium.Infrastructure/Notifications/NotificationOptions.cs:33` | VERIFIED |
| R6 | Chưa có hướng dẫn khôi phục dữ liệu thật. Script khôi phục chỉ nhận database thử. | Khi hỏng ổ đĩa phải tự mò cách khôi phục, khó đạt mục tiêu 4 giờ. | `infra/release/restore.sh:9` | VERIFIED |
| R7 | 6 trang giới thiệu, liên hệ, bảo mật, đổi trả, vận chuyển, điều khoản đang trả 404. Chân trang, trang thanh toán và trang sản phẩm có dẫn tới chúng. | Khách không đọc được điều khoản mình phải đồng ý; thiếu trang bắt buộc theo `BR-CNT-03`. | `/trang/*` trên web thật | VERIFIED (đo thật) |
| R8 | Công cụ "Tùy chỉnh giao diện" đang mở cho mọi khách trong menu Tài khoản. `DEC-STORE-PREVIEW-01` bắt gỡ trước go-live. | Khách tự làm lệch giao diện; mang theo khoảng 7.000 dòng mã và font thừa. | `apps/store/src/components/hover-preview-switcher.tsx` | VERIFIED (đo thật) |
| R9 | Mọi sản phẩm gắn một trong 4 video mẫu dưới tiêu đề "Video review & thưởng trà thực tế"; trang chủ có thẻ bài viết mẫu khi thiếu bài thật. | Người mua hàng độc bản thấy ấm khác với món mình mua, dễ thành quảng cáo sai. | `apps/store/src/lib/product-videos.ts` | VERIFIED |

### 2.2 Đơn hàng, kho và tài chính

| Mã | Mức | Vấn đề | Vị trí | Độ chắc |
|---|---|---|---|---|
| R10 | P2 | Trang thanh toán chọn sẵn tỉnh và phường đầu danh sách, khách lướt qua sẽ đặt sai địa chỉ. Sổ địa chỉ cũng vậy. | `apps/store/src/components/checkout-client.tsx:126` | VERIFIED |
| R11 | P2 | Lỗi tải dữ liệu ở trang thanh toán hiện thành "giỏ hàng trống". | `apps/store/src/components/checkout-client.tsx:445` | VERIFIED |
| R12 | P2 | Sửa dòng của đơn có mã giới thiệu bị đòi ghi chú giảm giá, rồi có thể vướng trần giảm 10% của nhân viên. | `backend/src/TeaPremium.Application/Orders/AdminOrderUseCases.cs:835` | VERIFIED |
| R13 | P2 | Sửa dòng của đơn có voucher đã hết hạn bị từ chối; spec chỉ yêu cầu kiểm lại đơn tối thiểu. | cùng tệp, nhánh giữ voucher | VERIFIED |
| R14 | P2 | Mất phản hồi khi điều chỉnh kho rồi bấm lại có thể trừ hoặc cộng hai lần; API không nhận khóa chống trùng. | `backend/src/TeaPremium.Api/Inventory/InventoryDocumentEndpoints.cs:108` | VERIFIED |
| R15 | P2 | Xóa trống ô giảm giá khi sửa đơn thì báo lưu thành công nhưng giảm giá vẫn còn. Gõ `0` thì đúng. | `apps/admin/src/components/orders/order-detail.tsx:1273` | VERIFIED |
| R16 | P2 | Khách hủy đơn bằng một chạm, không hỏi lại. | `apps/store/src/components/account-dashboard-client.tsx:779` | VERIFIED |
| R17 | P2 | Hết hàng thì nhân viên thấy chuỗi JSON thô; ô chọn hàng còn cho chọn sản phẩm chưa bán và báo lỗi không rõ lý do. | `apps/admin/src/components/orders/order-editor.tsx:117` | VERIFIED |
| R18 | P2 | Nhập nhầm giá vốn rồi điều chỉnh theo `BR-INV-07` tạo khoản lỗ giả không bù lại được. Ví dụ nhập 10 cái giá 1.500.000 thay vì 150.000 làm lợi nhuận thấp đi 15.000.000. | `backend/src/TeaPremium.Application/Inventory/InventoryDocuments.cs:113` | VERIFIED |
| R19 | P2 | Hàng mất khi giao thất bại không vào lãi lỗ và báo cáo vẫn ghi là đầy đủ, nên lợi nhuận bị cao hơn thật. | `backend/src/TeaPremium.Domain/Finance/PnlCalculator.cs:169` | VERIFIED |
| R20 | P3 | Hoàn tiền nhận ngày trước ngày giao, có thể rơi nhầm kỳ báo cáo. | `backend/src/TeaPremium.Application/Payments/PaymentUseCases.cs:363` | VERIFIED |
| R21 | P3 | Trang cảnh báo kho không nêu lệch hàng đang giữ, trong khi dashboard có đếm. Đây là quyết định cũ chưa được Owner xác nhận. | `backend/src/TeaPremium.Infrastructure/Inventory/EfInventoryQueries.cs:111` | REPORTED |

### 2.3 Vận hành trong Admin

| Mã | Mức | Vấn đề | Vị trí | Độ chắc |
|---|---|---|---|---|
| R22 | P2 | Chưa có màn hình giá khuyến mãi (`FR-PRC-02`). | API `admin/variants/{id}/sale-prices` | VERIFIED |
| R23 | P2 | Chưa có màn hình gộp, xóa, xuất dữ liệu khách và ghi nhận rút đồng ý (`FR-CRM-10` đến `FR-CRM-12`). | API `admin/customers/{id}/*` | VERIFIED |
| R24 | P2 | Chưa có màn hình nhật ký thao tác; API đã có. | API `admin/audit` | VERIFIED |
| R25 | P2 | Thông báo gửi thất bại không gửi lại được: thiếu cả API và màn hình mà `05-api.md` yêu cầu. Tin Telegram lại dẫn tới trang không tồn tại. | `backend/src/TeaPremium.Application/Notifications/NotificationTemplates.cs:492` | VERIFIED |
| R26 | P2 | Tạo đơn và soạn nội dung không cảnh báo khi rời trang mà chưa lưu. | `apps/admin/src/components/orders/create-order.tsx` | VERIFIED |
| R27 | P2 | Bộ lọc giá của trang chủ đề hiểu `500.000` là 500 ₫. | `apps/admin/src/components/content/landing-page-form.tsx:1003` | VERIFIED (đo thật cách trình duyệt đọc số) |
| R28 | P2 | Danh sách gửi tay vẫn hiện nút Zalo cho khách đã rút đồng ý; hệ thống chỉ chặn sau khi nhân viên đã gửi. | `backend/src/TeaPremium.Infrastructure/Marketing/EfCampaignStore.cs:510` | VERIFIED |
| R29 | P2 | Gộp hồ sơ làm mất dấu "không liên hệ" và "từng mua trước đây" của hồ sơ bị gộp. | `backend/src/TeaPremium.Infrastructure/Crm/EfCustomerPrivacyStore.cs:491` | VERIFIED |
| R30 | P2 | Kiểm tra SEO báo lỗi thiếu ALT cho ảnh bìa danh mục, nghệ nhân, chất liệu, nhưng không có chỗ nào để sửa. | `backend/src/TeaPremium.Infrastructure/Content/SeoAuditService.cs:1103` | VERIFIED |
| R31 | P2 | Chiến dịch chỉ gắn được 100 sản phẩm đầu. | `apps/admin/src/components/marketing/campaigns-tab.tsx:267` | VERIFIED |
| R32 | P3 | Nút "Xem website" mở lại chính trang Admin. | `apps/admin/src/components/shell/nav-config.ts:50` | VERIFIED |
| R33 | P3 | Khách "không liên hệ" vẫn nhận email mời đánh giá, mỗi món một email. Cần Owner xác nhận đây có phải thư giao dịch. | `backend/src/TeaPremium.Infrastructure/Jobs/SendReviewRequestsJob.cs:92` | VERIFIED |
| R53 | P2 | Lịch chọn ngày có thể không dùng được bằng bàn phím: phím Tab và mũi tên không tới được ô ngày. Cần thử trên trình duyệt để kết luận. | `apps/admin/src/components/ui/date-picker.tsx:383` | REPORTED |
| R54 | P2 | Chưa có màn hình và API xem nhật ký email, Telegram đã gửi (`FR-PLT-03`). | `docs/spec/01-requirements.md` | VERIFIED |
| R55 | P3 | Giờ của chiến dịch, voucher và liên kết theo dõi lấy theo múi giờ của máy, lệch nếu máy không đặt giờ Việt Nam. | `apps/admin/src/components/marketing/marketing-screen.tsx:208` | VERIFIED |
| R56 | P3 | Ở trang gửi tay, xử lý xong dòng cuối của trang cuối thì bảng trống dù vẫn còn khách chờ. | `apps/admin/src/components/marketing/campaigns-tab.tsx:205` | REPORTED |
| R57 | P3 | Trang danh mục có thể hiện thuộc tính của loại sản phẩm khác, và chỉ đếm cảnh báo trong 20 chất liệu, nghệ nhân đầu. | `apps/admin/src/components/catalog/category-tree-view.tsx:349` | VERIFIED |
| R58 | P3 | Danh mục, chất liệu, nghệ nhân, bộ sưu tập chưa có ô canonical và ảnh OG (`FR-CNT-03`); schema cũng không có cột này. Spec và schema cần thống nhất. | `docs/spec/schema.sql` | REPORTED |

### 2.4 Trang web và SEO

| Mã | Mức | Vấn đề | Vị trí | Độ chắc |
|---|---|---|---|---|
| R34 | P2 | Một phần trang tài khoản tải lỗi thì hiện "Đơn hàng (0)" và bỏ trống các ô đồng ý. Khách bấm lưu là rút hết đồng ý cũ. | `apps/store/src/components/account-dashboard-client.tsx:158` | VERIFIED |
| R35 | P2 | Đăng xuất thất bại vẫn hiện như đã đăng xuất. | `apps/store/src/components/account-dashboard-client.tsx:350` | VERIFIED |
| R36 | P2 | API lỗi thì trang danh mục báo không có sản phẩm, trang 2 trở đi trả 404, sitemap trả rỗng với mã 200. Google có thể hiểu là trang đã mất. | `apps/store/src/lib/seo/sitemap-xml.ts:111` | VERIFIED |
| R37 | P2 | API lỗi thì khách mở liên kết đánh giá bị báo "đã hết hạn". | `apps/store/src/app/danh-gia/[token]/page.tsx` | VERIFIED |
| R38 | P2 | Thẻ sản phẩm trong bài viết có thể hiện giá hoặc tình trạng hàng cũ sau khi đổi. Chưa kiểm được lúc chạy. | `apps/store/src/lib/server-api.ts:315` | REPORTED |
| R39 | P3 | Chuyển hướng 301 làm mất tham số quảng cáo (`utm_*`, `gclid`). | `apps/store/src/proxy.ts:56` | VERIFIED |
| R40 | P3 | Nút đăng nhập Google luôn hiện; nếu chưa cấu hình thì khách gặp lỗi. File mẫu cài đặt không có các biến `GOOGLE_*`. | `apps/store/src/components/account-auth-clients.tsx:173` | VERIFIED |
| R41 | P3 | Cloudflare chèn script đo lường nhưng chính sách bảo mật của trang chặn nó, tạo lỗi trong console. | Web thật | VERIFIED (đo thật) |

### 2.5 Hạ tầng và theo dõi

| Mã | Mức | Vấn đề | Vị trí | Độ chắc |
|---|---|---|---|---|
| R42 | P2 | Lệnh backup, mở lập chỉ mục và quay lại trong checklist go-live gọi thẳng `docker compose`. Trên máy cài bằng `setup-host.sh`, lệnh sẽ tìm image không tồn tại. | `docs/operations/p3-12-golive-checklist.md:183` | VERIFIED |
| R43 | P2 | Chạy CI bằng tay trên `main` có thể hủy lượt CI sau merge, khiến bản mới không được build và deploy. | `.github/workflows/ci.yml:14` | VERIFIED |
| R44 | P2 | Lỗi 500 chỉ để lại mã tra cứu, job lỗi chỉ để lại tên. Che nội dung là chủ ý để bảo vệ dữ liệu, nhưng thiếu cả loại lỗi nên khó tìm nguyên nhân. | `backend/src/TeaPremium.Api/Middleware/ProblemExceptionMiddleware.cs:37` | VERIFIED |
| R45 | P2 | Không có cảnh báo khi job hỏng hoặc đầy ổ đĩa; cảnh báo backup phụ thuộc Telegram đang để trống trong file mẫu. | `backend/src/TeaPremium.Infrastructure/Jobs/PeriodicJob.cs:215` | VERIFIED (job), REPORTED (ổ đĩa) |
| R46 | P2 | Không có cơ chế nhắc cập nhật thư viện và image. Image PostgreSQL và Caddy bị giữ nguyên từ lần cài đầu. | `infra/release/setup-host.sh:78` | VERIFIED |
| R47 | P2 | Migration xóa hoặc đổi tên cột không bị phát hiện tự động (`GAP-DEPLOY-03`). | `docs/analysis/spec-gaps.md` | VERIFIED |
| R48 | P3 | CI của PR build Dockerfile dev, không build bản production; lỗi chỉ lộ sau merge. | `.github/workflows/ci.yml` | VERIFIED |
| R49 | P3 | Kiểm tra sau deploy không thử lại, một yêu cầu trượt là quay về bản cũ. | `infra/release/smoke.sh:19` | VERIFIED |
| R50 | P3 | Mất điện giữa lúc backup đêm có thể để lại khóa mà tài khoản deploy không xóa được. | `infra/release/remote-release.sh:60` | REPORTED |
| R51 | P3 | Tải lên media giới hạn 2 yêu cầu cùng lúc cho cả shop, tính cả lượt xem thư viện. | `backend/src/TeaPremium.Api/Iam/AdminSecurity.cs:96` | VERIFIED |
| R52 | P3 | Trên GitHub còn hơn 70 nhánh đã merge. Checklist go-live ghi 13 migration (thực tế 15) và `shop.<domain>` (nay là tên miền gốc). | — | VERIFIED |

### 2.6 Bảo mật và quyền riêng tư

Repo đang công khai và web đang chạy, nên phần này chỉ nêu mức chung. Vị trí, kịch bản và cách sửa nằm trong phụ lục giao riêng cho Owner, không đưa lên repo cho tới khi vá xong.

| Nhóm | P1 | P2 | P3 |
|---|---|---|---|
| Dữ liệu và quyền riêng tư của khách | 3 | 3 | 1 |
| Tài khoản, đăng nhập và giới hạn truy cập | 0 | 2 | 5 |
| Giới thiệu bạn bè và lớp bảo vệ trình duyệt | 0 | 2 | 0 |

Ngoài mã nguồn, Owner cần xác nhận repo để công khai có phải là chủ ý hay không.

### 2.7 Việc ngoài mã nguồn vẫn còn mở

Theo [checklist go-live](../operations/p3-12-golive-checklist.md), các mục sau chưa có bằng chứng hoàn thành trong repo:

- Nghiệm thu trên production: owner đầu tiên với TOTP, khóa tài khoản, CSRF, nhật ký cài đặt, backup và khôi phục thật.
- SMTP cùng SPF, DKIM, DMARC; giám sát uptime và cảnh báo Telegram.
- Chuyển khoản thử một đơn thật; nhập tồn đầu kỳ; import khách cũ.
- Tư vấn pháp lý, thuế và thông báo website với Bộ Công Thương (`G24`).
- 8 câu hỏi nghiệp vụ `Q1`–`Q8` và 4 nhóm quyết định `O5` chờ Owner xác nhận.
- Search Console, Merchant Center và kiểm tra SEO trên dữ liệu thật.

## 3. Đề xuất cải tiến

Mỗi đợt là một nhánh và một PR riêng, theo quy trình review của repo. Đợt 1 đến 3 cần xong trước khi mở bán.

| Đợt | Nội dung | Xử lý | Xong khi |
|---|---|---|---|
| 1. Dữ liệu khách và tiền | Vá 3 lỗi P1 bảo mật. Sửa đơn giữ giá đã chốt cho món cũ, chỉ dùng giá hiện tại cho món mới; giữ đúng giảm giá giới thiệu và voucher. | Mục 2.6, R1, R12, R13 | Mỗi lỗi bảo mật P1 có test riêng; có test sửa đơn sau khi giá đổi. |
| 2. Đặt hàng và nhập liệu | Thử lại an toàn khi mất mạng, bắt khách tự chọn tỉnh và phường, phân biệt lỗi tải với giỏ trống, hỏi lại khi hủy đơn. Admin không mất dữ liệu đang gõ. | R2, R4, R10, R11, R16, R26, R34, R35 | Test trình duyệt giả lập mất mạng qua được; đơn không bị tạo trùng. |
| 3. Đủ để mở bán | Màn hình Cài đặt. Bật email khách và ghi vào tài liệu. Hướng dẫn khôi phục đã diễn tập. Sửa lệnh go-live. Gỡ Preview Studio, video và bài mẫu. Đăng 6 trang nội dung. | R3, R5–R9, R42 | Đặt một đơn thử từ đầu đến cuối trên production, nhận đủ email, khôi phục được backup sang máy khác. |
| 4. Công cụ cho nhân viên | Màn hình giá khuyến mãi, quyền dữ liệu khách, nhật ký thao tác, gửi lại thông báo. Sửa các lỗi form còn lại. | R14, R15, R17, R22–R25, R27–R29, R31–R33, R53–R58 | Nhân viên làm được các việc này mà không cần gọi API. |
| 5. Theo dõi và bảo trì | Ghi loại lỗi (không ghi nội dung), cảnh báo job và ổ đĩa, sửa nhóm CI, bật Dependabot, lên Next.js 16.5.3, build bản production trong PR. Vá các mục bảo mật P2, P3 còn lại. | Mục 2.6, R43–R52 | Gây lỗi thử thì có cảnh báo; PR cập nhật thư viện tự mở. |
| 6. SEO và báo cáo | Trả 503 khi API lỗi, giữ tham số quảng cáo, sửa cảnh báo ALT, chỉnh cách tính lãi. | R18–R21, R30, R36–R41 | Tắt API thử thì trang không báo hết hàng hay 404. |

Chưa cần chuyển lên .NET 11, TypeScript 7, ESLint 10 hay TanStack Table 9: đều là bản lớn, chưa có lỗi nào trong báo cáo cần tới chúng.

### Quyết định cần Owner

1. Khi sửa đơn, giữ giá cũ cho món đã có trong đơn? **Đề xuất: có**, đúng `BR-PRC-03`.
2. Nhập nhầm giá vốn thì xử lý thế nào? **Đề xuất:** cảnh báo khi giá lệch xa giá bình quân, làm chức năng sửa giá vốn sau.
3. Hàng mất khi giao thất bại ghi vào đâu? **Đề xuất:** trước mắt ghi tay vào chi phí khác, sau đó thêm kết quả "mất hàng".
4. Email mời đánh giá có gửi cho khách "không liên hệ" không? **Đề xuất: không**, và gộp một email mỗi đơn.
5. Repo để công khai hay chuyển riêng tư? **Đề xuất: riêng tư**. Trước khi chuyển cần kiểm tra ảnh hưởng tới CI và việc máy chủ tải image.

## 4. Phạm vi và giới hạn

- **Đã đọc:** backend, storefront, Admin, API client, hạ tầng, CI, tài liệu vận hành. Việc đọc do nhiều lượt soát độc lập thực hiện, sau đó phát hiện quan trọng được đối chiếu lại với mã nguồn.
- **Không chạy (`NOT_RUN`):** bộ test ở máy local. Dựa vào CI đã đạt tại đúng commit khảo sát.
- **Không kiểm được:** cấu hình trên VPS, quyền của bucket ảnh, cài đặt GitHub, bộ nhớ đệm lúc chạy, tốc độ trang thật với dữ liệu thật.
- **Chưa đọc kỹ:** `DailyShopDigestJob`, phần sau của `CampaignEndpoints.cs`, phần cuối của màn hình import sản phẩm, công cụ nhập địa giới, phần lớn script hỗ trợ agent trong `scripts/`, trải nghiệm trên điện thoại thật và trình đọc màn hình.
