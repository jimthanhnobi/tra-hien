# 04 — Luật nghiệp vụ (Business Rules)

> Mỗi luật `BR-*` phải có ít nhất 1 test mang mã luật trong tên. Khi code và luật mâu thuẫn, sửa code.
> Thời gian "now" lấy từ `IClock`. Tiền là VND nguyên. Làm tròn: **half-up đến đồng**, chỉ làm tròn ở bước cuối mỗi công thức.

---

## 1. IAM — Định danh

- **BR-IAM-01** Nhân viên: mật khẩu ≥ 12 ký tự gồm hoa, thường, số, ký tự đặc biệt; sai 5 lần → khóa 15 phút; phiên sliding 8 giờ, tối đa 7 ngày.
- **BR-IAM-02** Ở Production, tài khoản có vai trò `owner` phải bật TOTP. Đăng nhập lần đầu bị chuyển tới màn cài TOTP; chưa cài thì không gọi được API nào khác ngoài `auth/*`.
- **BR-IAM-03** Đăng ký tài khoản khách (SĐT + mật khẩu ≥ 8 ký tự, hoặc Google):
  1. Chuẩn hóa SĐT (BR-CRM-01). SĐT đã có tài khoản → lỗi `account_exists`.
  2. Có `crm.customers` cùng SĐT (chưa gộp, chưa xóa) → tài khoản **liên kết** hồ sơ đó. Không có → tạo khách `origin = web`.
  3. Đăng nhập Google lần đầu: sau khi Google xác thực, bắt buộc nhập SĐT + họ tên → làm như bước 1–2; email Google ghi `email_verified_at`.
- **BR-IAM-04** **Mở khóa lịch sử:** tài khoản mới chưa xác minh SĐT chỉ thấy đơn đặt **bằng chính tài khoản đó** và địa chỉ tạo **sau** thời điểm tạo tài khoản. Đơn cũ của hồ sơ (đơn khách vãng lai, đơn Admin nhập, đơn trước khi có tài khoản) chỉ hiện khi `history_unlocked_at` có giá trị. Giá trị này được đặt khi:
  (a) xác minh SĐT bằng OTP (giai đoạn 5), hoặc (b) nhân viên bấm "Xác minh" sau khi gọi/nhắn đúng số đó (ghi audit).
  Lý do: chưa có OTP thì ai cũng có thể đăng ký bằng SĐT của người khác.
  Khi `history_unlocked_at` còn trống (*Owner-approved 2026-12-26: để người khác không dùng số của khách xem trộm*):
  - Mã giới thiệu, lịch sử giới thiệu và voucher (`account/referral`): **mọi** tài khoản đều nhận `403 phone_verification_required`, kể cả tài khoản tự tạo hồ sơ mới.
  - Tài khoản liên kết vào hồ sơ khách **đã có từ trước**: không thấy tên và mã khách (`profileLocked = true`), không đổi được tên, không xem và không đổi được đồng ý nhận tin (`403 phone_verification_required`). Đổi email chỉ đổi email đăng nhập, không ghi vào hồ sơ khách.
  - Tài khoản tự tạo hồ sơ mới khi đăng ký vẫn dùng được tên và đồng ý nhận tin.
- **BR-IAM-05** Tra cứu đơn khách vãng lai: cần `code` + SĐT trùng `contact_phone` hoặc `receiver_phone`. Kết quả che bớt: tên người nhận viết tắt, địa chỉ chỉ hiện phường/tỉnh, SĐT hiện 3 số cuối. Rate limit 20/phút/IP, sai 10 lần/giờ/IP → chặn 1 giờ.
- **BR-IAM-06** Đổi mật khẩu/quên mật khẩu làm mới `security_stamp` → mọi phiên cũ hết hiệu lực.

- **BR-IAM-07** Khôi phục quyền truy cập Admin ở giai đoạn đầu:
  - P0 **không** triển khai CLI `reset-staff-mfa`, API HTTP reset TOTP hay workflow MFA recovery riêng. Đây là tính năng **DEFERRED**, không coi là đã triển khai/đã kiểm thử.
  - Nếu owner mất TOTP, tạm dừng thao tác quản trị và dùng quy trình offline: xác minh người yêu cầu, operator được ủy quyền SSH vào môi trường đúng, có backup, sử dụng công cụ/đường xử lý **Identity-aware** được kiểm chứng tại thời điểm sự cố để thu hồi phiên bằng security stamp và cấp lại TOTP; sau đó buộc đổi mật khẩu nếu credential nghi bị lộ. Không chỉnh riêng `TwoFactorEnabled`, authenticator key hay stamp bằng SQL tay để bypass xác thực.
  - Không cấp DB superuser/SSH cho API hoặc nhân viên bán hàng. Không ghi mật khẩu, TOTP, recovery token hay cookie vào ticket/log. Nếu chưa có đường khôi phục offline đáng tin cậy thì ghi rõ rủi ro mất quyền truy cập và lên kế hoạch triển khai trước khi mở rộng vận hành; **không** biến CLI thành gate cho P1-01.

- **BR-IAM-08** Trước khi nhập **dữ liệu thật** hoặc go-live, phải có ít nhất **một** owner active đã đổi mật khẩu khởi tạo, cài và verify TOTP, đăng nhập lại thành công qua HTTPS, có backup phù hợp và kiểm quyền Admin. Không bắt buộc hai owner/thiết bị; có owner dự phòng qua Admin API `staff.manage` + cookie/CSRF là khuyến nghị, không phải gate. Không dùng chung tài khoản giữa 3–4 nhân viên nếu cần truy vết sửa giá, tồn kho hay đơn.
  - Không triển khai `ownerMfaCoverageOk` hoặc banner đếm owner ở P0; không bổ sung flag vào OpenAPI/client. Một owner không đồng nghĩa có kênh recovery tự động, phải chấp nhận rủi ro và giữ quyền SSH/backup an toàn.
  - Các test login/TOTP/CSRF/lockout và thu hồi session khi đổi mật khẩu vẫn bắt buộc theo BR-IAM-01/02/06. Nghiệm thu owner thật được dời sang trước dữ liệu thật/go-live, không chặn P1-01 migration với dữ liệu giả.


## 2. CAT — Catalog

- **BR-CAT-01** Slug tự sinh từ tên: bỏ dấu (`đ→d`), thường, thay ký tự không phải `[a-z0-9]` bằng `-`, gộp `-`, cắt ≤ 80 ký tự; trùng thì thêm `-2`, `-3`. Sửa tay được.
- **BR-CAT-02** SKU viết hoa, duy nhất, hệ thống sinh theo BR-CAT-14. Owner được sửa tay trước khi variant có biến động kho/dòng đơn; sau đó **không sửa được**. Sửa type/material hoặc thêm variant không tự đổi SKU đã cấp.
- **BR-CAT-03** Đổi `product_type` chỉ được khi product `draft`; khi đổi, xóa giá trị thuộc tính không thuộc type mới (cảnh báo trước).
- **BR-CAT-04** Điều kiện chuyển product sang `active` (publish), trả về **toàn bộ** lỗi một lần:
  1. `name`, `short_description`, `description_html` không rỗng.
  2. `primary_category_id` trỏ tới danh mục `visible`, và có trong `product_categories`.
  3. Có ≥ 1 variant `active`; mọi variant active có giá 1…10 000 000 000 VND. Inactive được NULL, không bán; kích hoạt phải validate giá (BR-CAT-15).
  4. Có ảnh bìa với ALT hợp lệ.
  5. Mọi thuộc tính `is_required_for_publish` đều có giá trị (thuộc tính `scope=variant` phải có ở **mọi** variant active).
  6. Product có > 1 variant active thì mỗi variant phải có giá trị cho mọi thuộc tính trục (`is_variant_axis`) và tổ hợp không trùng nhau.
  7. `seo_title` ≤ 70 ký tự và `seo_description` 50–160 ký tự (Admin có nút tự điền từ tên/mô tả ngắn).
  8. Không chặn do mô tả < 150 từ; áp thin-description noindex theo BR-SEO-34. Giữ các yêu cầu nội dung khác, điểm 1 không rỗng và validation metadata điểm 7; không thêm fallback hoặc chuyển lỗi metadata thành warning.
  Publish lần đầu đặt `published_at = now`.
- **BR-CAT-05** Hiển thị storefront:
  - `active` → hiện theo BR-CAT-15. Hết hàng: variant thường hiện "Hết hàng", nút "Báo khi có hàng" mở Zalo/liên hệ; hàng độc bản đã bán hiện "Đã bán" kèm sản phẩm tương tự (cùng material/artisan/type). Trang chỉ index khi đạt ma trận SEO, không có manual/thin/site noindex (BR-SEO-34).
  - `draft` → 404. `archived` → theo BR-SEO-22 (đã từng publish thì bắt buộc 301). Hàng độc bản đã bán theo BR-SEO-21.
  - Variant `inactive` hoặc giá không hợp lệ không hiện, không bán. Product `active` không có variant đủ điều kiện vẫn trả detail 200 với `variants: []`, không có offer hoặc giá 0 thay thế, và bị loại khỏi danh sách mua sắm. GET không đổi vòng đời.
- **BR-CAT-06** Không xóa product/variant đã từng publish hoặc có giao dịch. Chỉ đổi trạng thái. Danh mục, chất liệu và nghệ nhân được xóa theo quy tắc sau (chủ shop chỉ đạo 24/12/2026):
  1. Còn danh mục con, hoặc đang được trang chủ đề dùng → chặn.
  2. Không còn sản phẩm nào → người có `catalog.write` được xóa.
  3. Danh mục còn sản phẩm → chỉ `owner`, phải gõ đúng tên danh mục và chọn danh mục thay thế khi có sản phẩm nhận nó làm danh mục chính (phải đang hiện nếu có sản phẩm đang bán). Sản phẩm không bị xóa, chỉ được chuyển sang danh mục thay thế.
  4. Chất liệu, nghệ nhân còn sản phẩm → chặn.
  5. Mục từng công khai → tạo redirect tới danh mục thay thế, hoặc danh mục cha đang công khai, hoặc trang danh sách tương ứng. Ghi audit.
  6. Đang được bài viết nhắc tới → vẫn cho xóa (*Owner-approved 2026-12-25*): liên kết trong bài được gỡ, hoặc chuyển sang danh mục thay thế nếu có; màn xóa báo số bài bị ảnh hưởng.
- **BR-CAT-07** Mỗi product tối đa 1 ảnh bìa; đổi bìa trong 1 transaction. Ảnh gắn variant thì hiện khi khách chọn variant đó.
- **BR-CAT-08** Đổi slug của nội dung **đã từng công khai** (product, category, collection, material, artisan, article, page, landing_page, author):
  1. Tạo redirect `/<prefix>/<slug-cũ>` → `/<prefix>/<slug-mới>`.
  2. Sửa mọi redirect đang trỏ tới đường cũ thành trỏ tới đường mới (không tạo chuỗi).
  3. Nếu đường mới đang là `source_path` của một redirect → xóa redirect đó (đường được dùng lại).
  4. Tất cả trong cùng transaction với việc đổi slug.
  5. Lưu trữ chất liệu, nghệ nhân đã từng công khai (*Owner-approved 2026-12-25: `GAP-SEO-ARCHIVE-01`*): trong cùng transaction tạo redirect từ đường của trang tới `/chat-lieu` hoặc `/nghe-nhan`; redirect đang trỏ tới trang đó cũng trỏ thẳng về đích này. Đổi slug khi đang lưu trữ thì đường cũ cũng về trang danh sách. Lưu trữ không ghi đè redirect do người tạo tay tại đường của trang; công khai lại thì xóa mọi redirect tại đường đó, kể cả tạo tay (như mục 3). Chưa từng công khai → không tạo.
  Prefix: `/san-pham`, `/danh-muc`, `/bo-suu-tap`, `/chat-lieu`, `/nghe-nhan`, `/kien-thuc`, `/trang`, `/chu-de`, `/tac-gia`.
  P3-14 (owner-approved): `content.landing_pages` dùng `published_at IS NOT NULL` bất biến làm mốc đã từng công khai; khi `archive` tạo 301 tới `redirectTo` hợp lệ hoặc fallback danh mục duy nhất → chất liệu duy nhất → `/`, khi xuất bản lại (`archived → published`) xóa redirect chiếm `/chu-de/{slug}`. `content.authors` dùng `status = 'published'`.
  P1-04: categories/collections/materials/artisans lưu `first_published_at` nullable để nhớ vĩnh viễn đã từng public. Set đúng một lần, từ thời gian server, trong transaction đầu tiên chuyển thành `visible` (category/collection) hoặc `published` (material/artisan), gồm tạo mới trực tiếp visible nếu API cho phép. Không reset/ghi đè khi hide/archive/republish/đổi tên/đổi slug. Đổi slug sau hide/archive vẫn áp luật trên. Với dữ liệu trước migration, không coi NULL là bằng chứng chưa từng public nếu lịch sử chưa xác minh; không suy ra quá khứ hoặc tự đặt timestamp từ current status. Xem `03-database.md` §3.10 về assessment/backfill.
- **BR-CAT-09** Danh mục: tối đa 3 cấp, không vòng; danh mục `hidden` → trang 404 và không hiện menu (sản phẩm vẫn truy cập được qua URL riêng).
- **BR-CAT-10** `products.search_text = f_unaccent(name ‖ subtitle ‖ mọi SKU ‖ tên variant ‖ tên artisan ‖ tên material ‖ tên product_type)`. Cập nhật khi lưu product/variant; khi đổi tên artisan/material/type → outbox `RebuildProductSearchText(ids)`.
- **BR-CAT-11** Chỉ xét variant bán được (BR-CAT-15), không dùng NULL thành 0. Giá hiển thị trên thẻ sản phẩm: thấp nhất trong các giá hiệu lực (BR-PRC-01) của variant active còn hàng; nếu tất cả hết hàng thì lấy thấp nhất của mọi variant active. Khi không lọc variant, xét toàn bộ tập đủ điều kiện. Khi có lọc variant, thuộc tính variant, khoảng giá hiệu lực inclusive và `inStock=true` phải cùng khớp trên một variant đủ điều kiện. Tập khớp rỗng loại product. Trong tập được xét, ưu tiên giá thấp nhất còn hàng, fallback về giá thấp nhất hết hàng nếu không yêu cầu `inStock`. Giá gốc thuộc variant đại diện và chỉ hiển thị giảm giá khi giá hiệu lực thấp hơn. Sort theo giá hiển thị. Dùng một thời điểm đánh giá cho cả response.
- **BR-CAT-12** JSON-LD sản phẩm theo BR-SEO-71 (`Product` hoặc `ProductGroup` + `hasVariant`), `availability` = `InStock` / `OutOfStock` / `SoldOut` (hàng độc bản đã bán).
- **BR-CAT-13** Import sản phẩm (FR-CAT-09): mỗi dòng là một variant, nhóm theo product_slug; slug trống tạo nhóm riêng cho dòng và sinh slug từ tên theo BR-CAT-01. Bắt buộc name và product_type_code trên từng dòng. Tùy chọn giá bán, danh mục, chất liệu, nghệ nhân, thuộc tính, mô tả, kích thước, cân nặng, SKU. Giá trị có mặt nhưng sai định dạng hoặc không tồn tại trả lỗi dòng. Dry-run đọc và xem trước nhóm tạo nháp/bỏ qua, không gọi nextval hoặc ghi DB/R2. Chạy thật kiểm lại dữ liệu và quyền, tạo draft, không publish hoặc tạo tồn kho.
  - **Quyết định P1-07 đã duyệt:** UUID là định danh variant lưu trữ và SKU là mã duy nhất toàn catalog. Slug nhóm dòng trong tệp và số dòng dùng để báo lỗi, xác định vị trí variant khi tạo. Import chỉ tạo mới. Nếu slug chỉ định hoặc SKU đã có trong catalog, nhóm bị từ chối. SKU nhập tay trùng trong tệp được phát hiện trước khi ghi. Khi cả slug và SKU trống, chạy lại có thể tạo draft mới và preview phải cảnh báo.
  - Giá trống lưu NULL. SKU trống sinh khi chạy thật theo BR-CAT-14. Ô tùy chọn cấp Product nhận giá trị đã điền nhất quán ở dòng khác cùng nhóm, nếu có. Khi giá trị cấp Product mâu thuẫn, báo tất cả dòng và cột có mâu thuẫn. Giá và thuộc tính variant có thể khác. Một transaction cho Product và toàn bộ variant của nhóm. Nhóm lỗi rollback hoặc bị bỏ qua, các nhóm hợp lệ khác có thể commit.

- **BR-CAT-14** Sinh SKU:
  (Owner-approved 24/12/2026, thay mẫu `AM-TN-0001`.) `sku_base` đọc từ tên sản phẩm để dễ nhớ: `{sku_prefix}-{hai chữ đầu của tên, viết liền}-{chữ cái đầu các chữ còn lại}-{materials.sku_code}-{dung tích ml}`, ví dụ `Ấm tử sa Phúc Vận Biển Cổ – Đoạn Nê 275ml` → `ATS-PHUCVAN-BC-DN-275`, `Ấm tử sa Tây Thi – Lục Nê 200ml` → `ATS-TAYTHI-LN-200`. Bỏ dấu, viết hoa; không lấy chữ chỉ loại hàng ("Ấm tử sa"), chữ chỉ đất và dung tích trong tên. Dung tích lấy từ thuộc tính `capacity_ml`, thiếu thì đọc số `ml` trong tên. Phần nào chưa biết (đất, dung tích) thì **bỏ hẳn**, không điền ký hiệu thay; sản phẩm có nhiều variant thì mã gốc không có dung tích. Hai sản phẩm ra cùng một mã thì cái sau thêm `-2`, `-3`…, tránh cả SKU nhập tay đã có; chọn số trong transaction có khóa. Phần trước số thứ tự dài tối đa 32 ký tự, tên quá dài thì rút phần chữ cái đầu trước. Thiếu prefix → `sku_prefix_missing`; material đã chọn thiếu mã → `material_sku_code_missing`. Tên không có chữ Latin nào (ví dụ chỉ có chữ Hán) thì dùng số từ `nextval('catalog.sku_number_seq')` thay phần tên, đệm tối thiểu 4 chữ số. Sinh một lần và lưu; sửa tên/dung tích/type/material/mã tham chiếu không đổi `sku_base` hay SKU đã cấp. Chuyển type vẫn chỉ khi draft (BR-CAT-03).
  Variant đầu được cấp SKU trống ưu tiên `sku_base`; các variant sau dùng hậu tố trục chuẩn hóa `[A-Z0-9-]` hoặc `V2`, `V3`…; thêm variant thứ hai **không đổi mã variant đầu**. Sửa tên/trục, xóa nháp hợp lệ hoặc inactive variant không tái sinh/đánh lại mã các variant còn lại; inactive vẫn giữ SKU trong UNIQUE. Cấp hậu tố trong transaction có khóa theo product (serialize cả create/import cùng product); UNIQUE `variants.sku` bảo vệ toàn catalog, kể cả va chạm SKU nhập tay. Khi đụng UNIQUE của mã tự sinh (kể cả ứng viên sku_base cho variant đầu), rollback về savepoint hoặc retry transaction với ứng viên hậu tố kế tiếp, có giới hạn và lỗi rõ khi hết lượt; không retry mọi lỗi DB. Rút ngắn phần nhãn hậu tố để toàn SKU ≤ 40 ký tự, luôn giữ nguyên `sku_base` và phần chống trùng; kiểm regex cuối trước insert. SKU nhập tay trùng trả lỗi, không tự sửa mã người dùng. Owner được sửa tay trước movement/order theo BR-CAT-02; sau đó cấm. `sku_base` không phải trường sửa tay.
  P1-05/P1-07 phải test nhiều request cùng type/material và cùng product, va chạm mã tay, rollback có khoảng trống, hai sản phẩm trùng tên/đất/dung tích, tên không có chữ Latin, thêm variant thứ hai, sửa type/material/trục/prefix, SKU dài tối đa và cấm sửa sau giao dịch. P1-01 chỉ tạo sequence/UNIQUE/CHECK; chưa chứng minh generator đúng.
- **BR-CAT-15** Variant `price_vnd IS NULL` không hiện ở storefront, không thêm giỏ, không đưa vào feed, không chọn được trong đơn Admin (trả `variant_not_sellable`).
  Khi publish, có ≥ 1 variant active và **mọi variant active** có giá 1…10 000 000 000 VND; thiếu giá trả `variant_price_missing` trong toàn bộ lỗi publish. Variant inactive được NULL kể cả khi product đã active, không chặn publish chỉ vì giá của inactive. Draft vẫn được lưu thiếu giá. **Chuyển inactive → active phải validate giá trước khi đổi trạng thái**; active của product đã publish không được sửa giá về NULL. Inactive hoặc giá NULL luôn không bán/không hiện storefront, không cart/order/feed/JSON-LD Offer; không đổi NULL thành 0 hoặc tạo KM dựa trên NULL. Kiểm cả thêm/sửa variant, kích hoạt, publish và import; khóa parent cùng transaction để publish/kích hoạt không race với việc ghi NULL. DB CHECK một cột không bảo vệ luật liên bảng. BR-CAT-11 và BR-PRC-01/02 dùng cùng tiêu chí bán được; test ở P1-05/06/07/14 và P2-05/06. Archive không làm variant thiếu giá thành bán được; không thêm điều kiện buộc inactive phải có giá khi archive.
- **BR-CAT-16** **Tem QR sản phẩm** (*Owner-approved 2026-12-25*):
  - Mỗi biến thể có một mã QR cố định, chứa địa chỉ công khai `https://<shop>/q/<mã>`; `<mã>` là 22 ký tự base64url của UUID biến thể. Đổi tên, SKU, slug không phải in lại tem. Địa chỉ do máy chủ dựng từ địa chỉ cửa hàng đã cấu hình.
  - Khách quét: 302 tới trang sản phẩm hiện tại, chọn sẵn biến thể nếu còn bán; `no-store`, `noindex`. Sản phẩm từng công khai mà đã lưu trữ thì theo redirect của chính trang đó (BR-CAT-08). Mã sai, hàng nháp hoặc chưa từng công khai đều trả cùng một trang 404. API hỏng trả 503.
  - Nhân viên quét trong Admin: đọc ra biến thể, không mở địa chỉ trong tem. Tem cũ (`/inventory/adjustments?productId=&variantId=`) vẫn đọc được.
  - In tem: cỡ 50 × 30, 70 × 40, 100 × 60 mm *(`PROPOSED`, chưa hỏi Owner)*; cuộn tem (mỗi trang một tem) hoặc A4 có đường cắt *(`PROPOSED`, chưa hỏi Owner)*; số tem chung hoặc theo tồn kho (cần `inventory.write`); có hoặc không in giá niêm yết. Mỗi lần tối đa 500 sản phẩm, 2.000 tem *(`PROPOSED`, chưa hỏi Owner)*. Địa chỉ cửa hàng là địa chỉ thử thì cảnh báo.
- **BR-CAT-17** **Chọn nhiều và xuất danh sách sản phẩm** (*Owner-approved 2026-12-25*; cần `catalog.read`, chỉ đọc):
  - Lựa chọn giữ nguyên khi sang trang, lọc, tìm; mất khi rời màn hình. Chọn được từng dòng, cả trang, hoặc tất cả sản phẩm đang lọc. Mỗi lần tối đa 500 sản phẩm *(`PROPOSED`, chưa hỏi Owner)*; danh sách dài hơn thì lấy 500 sản phẩm đầu và nói rõ.
  - Sao chép: mỗi biến thể đang bán một dòng, chỉ mã, hoặc mã và tên cách nhau bằng tab để dán vào Excel và ô dán danh sách của Kho (BR-INV-17). Sản phẩm không có biến thể đang bán thì lấy mọi biến thể.
  - Excel: mỗi biến thể một dòng (cả biến thể ngừng bán, có ghi rõ) gồm mã, tên, loại, danh mục chính, trạng thái, giá niêm yết, địa chỉ QR. Cột tồn kho chỉ có khi người xuất có `inventory.read` và `inventory.write`; không bao giờ có giá vốn. Chống công thức như BR-FIN-08.
  - Danh sách mã QR để in: giấy A4, 16 mã mỗi tờ *(`PROPOSED`, chưa hỏi Owner)*, mỗi mã có hình QR, mã, tên, giá niêm yết (tắt được); lưu PDF bằng hộp in. Địa chỉ cửa hàng là địa chỉ thử thì cảnh báo như BR-CAT-16.

## 3. INV — Kho

- **BR-INV-01** Mọi thay đổi `stock_levels.on_hand` ghi đúng 1 dòng `stock_movements` trong cùng transaction, với `on_hand_after` = giá trị mới. Không có đường nào khác thay đổi `on_hand`.
- **BR-INV-02** `available = on_hand − reserved` không bao giờ âm; DB cũng chặn (`ck_stock_reserved`).
- **BR-INV-03** **Giữ hàng** khi tạo đơn (web và admin, trừ đơn backfill): với từng dòng, theo thứ tự `variant_id` tăng dần, chạy UPDATE có điều kiện (02 §5.2) rồi tạo `reservations(active)`. Bất kỳ dòng nào thiếu → rollback cả đơn, trả `out_of_stock` kèm danh sách `{variant_id, sku, available}`.
- **BR-INV-04** Vòng đời reservation:
  - `active → consumed` khi đơn chuyển `shipping`: `on_hand -= q`, `reserved -= q`, ghi movement `sale` (−q, `unit_cost = avg_cost_vnd` hiện tại), chốt `order_lines.unit_cost_vnd`.
  - `active → released` khi: đơn hủy/hết hạn, dòng bị xóa, số lượng giảm (giảm một phần: release reservation cũ, tạo reservation mới với số lượng mới), `reserved -= q`.
  - Tăng số lượng dòng: giữ thêm phần chênh lệch theo BR-INV-03.
- **BR-INV-05** **Giá vốn bình quân** khi nhập kho `q` với giá `c`:
  - Nếu `on_hand = 0` hoặc `avg_cost_vnd IS NULL` → `avg = c`.
  - Ngược lại `avg = round_half_up((on_hand × avg + q × c) / (on_hand + q))`.
  Áp dụng cho `receipt`, `opening`, `return_restock` (với `c = order_lines.unit_cost_vnd` của dòng gốc; null thì không đổi avg).
- **BR-INV-06** Tồn đầu kỳ (FR-INV-03): chỉ cho variant **chưa có** movement nào; tạo movement `opening` (+q, cost). File: `sku, quantity, unit_cost_vnd`, thêm được `unit_cost_cny, exchange_rate` (BR-INV-15). Dry-run bắt buộc trước khi chạy thật.
- **BR-INV-07** Phiếu nhập: `draft` sửa tự do; `posted` (cần `inventory.write`) → tạo movement `receipt` từng dòng, cập nhật avg; `posted` không sửa/hủy được. Nhập sai số lượng thì làm điều chỉnh; nhập sai đơn giá vốn thì sửa theo BR-INV-14.
- **BR-INV-08** Điều chỉnh tay: lý do ≥ 3 ký tự; giảm không được làm `on_hand < reserved`; **tăng tồn cần `inventory.approve`**. Loại `damage` (vỡ/hỏng trong kho) dùng movement `damage` với cost = avg.
- **BR-INV-09** Hàng độc bản: `on_hand ≤ 1` luôn đúng. Phiếu nhập/điều chỉnh/kiểm kê làm `on_hand > 1` → lỗi `unique_piece_violation`. Giỏ và đơn web: số lượng tối đa 1.
- **BR-INV-10** Kiểm kê: khi nhập số đếm của một variant, lưu `system_qty_at_count = on_hand` lúc đó. Duyệt (`inventory.approve`) → với dòng có `delta = counted − system_qty_at_count ≠ 0`, áp delta vào **on_hand hiện tại** (movement `stocktake`, cost = avg). Nếu sau khi áp `on_hand < reserved` hoặc âm → chặn duyệt và liệt kê dòng lỗi.
- **BR-INV-11** Cảnh báo tồn thấp: `low_stock_threshold > 0` và `available ≤ threshold`. P1-10 xử lý InventoryAlert nội bộ idempotent, hiển thị cảnh báo kho P1-13; retry/backoff tối đa 10 lần theo outbox, quá giới hạn dead và có quan sát, không treo vì thiếu Telegram handler. P2-13 thêm digest 08:00 theo cảnh báo hiện tại, không phát lại cảnh báo P1 cũ.
- **BR-INV-12** Khi `available` của variant đổi giữa 0 và > 0 → outbox `StorefrontInvalidate([product:{slug}, stock, feed])` (*Owner-approved 2026-12-25: `GAP-CACHE-01`*), không xóa cache menu, bài viết và sản phẩm khác.
- **BR-INV-13** Job đêm đối soát `Σ stock_movements.quantity = on_hand`; từ P2-05 có reservations, kiểm thêm `Σ reservations(active).quantity = reserved`. Không truy vấn bảng chưa có ở P1, không tự sửa số dư. Lệch được xử lý cảnh báo nội bộ ở P1 theo BR-INV-11; Telegram khi có P2-13, không replay cảnh báo lỗi thời.
- **BR-INV-14** **Sửa đơn giá vốn đã chốt sai** của movement `receipt` hoặc `opening` (*Owner-approved 2026-12-24*; cần `inventory.approve` + `costs.read`, lý do ≥ 3 ký tự, `Idempotency-Key`, đơn giá đang có hiệu lực phải khớp đơn giá người sửa nhìn thấy):
  - Ghi 1 dòng append-only `inventory.cost_corrections`. Số lượng tồn, `stock_movements`, phiếu nhập đã chốt và `unit_cost_vnd` của đơn cũ **không đổi**.
  - Tính lại từ đầu sổ kho của biến thể theo BR-INV-05 như thể đã nhập đúng giá; hàng còn trong kho nhận giá bình quân mới.
  - Phần chênh của hàng đã rời kho = Σ (giá vốn tính lại − giá vốn đang mang) × số lượng của từng lần xuất trước lúc sửa, trừ hàng đã quay lại kho. Số này **ghi vào chi phí của kỳ sửa**, báo cáo các kỳ trước giữ nguyên.
  - Hàng trả về sau lúc sửa vẫn nhập theo giá vốn lúc bán, vì phần chênh của nó đã ghi rồi. Lần sửa sau làm đổi giá vốn của lần bán đó thì hàng đã về cũng lấy giá vốn mới, và phần chênh từng ghi được trừ lại.
  - Sổ kho và tồn của biến thể đang lệch nhau → từ chối `stock_ledger_mismatch`, đối soát xong mới sửa được.
- **BR-INV-15** **Giá nhập bằng tệ** (*Owner-approved 2026-12-25*):
  - Phiếu nhập có loại tiền `VND` hoặc `CNY`. Phiếu tệ có **một** tỷ giá (đồng cho 1 tệ) do người dùng gõ, 1.000 đến 10.000, tối đa 2 số lẻ; mỗi dòng có giá tệ ≥ 0, tối đa 2 số lẻ. Phiếu VND không có tỷ giá và giá tệ. Không gọi dịch vụ tỷ giá bên ngoài.
  - `giá vốn VND = round_half_up(giá tệ × tỷ giá)`, làm tròn đến 1 đồng cho **mỗi cái** *(`PROPOSED`, chưa hỏi Owner)*, máy chủ tính bằng số thập phân. Thành tiền = số lượng × giá vốn đã làm tròn. Phiếu tệ gửi kèm giá VND bị từ chối. Giá vốn một cái tối đa 99.999.999.900 đồng ở phiếu nhập, tồn đầu kỳ và sửa giá vốn *(`PROPOSED`, chưa hỏi Owner)*.
  - **Không cộng phí vận chuyển, thuế hay phí khác vào giá vốn, không có ô nhập phí** (Owner 25/12/2026: "Chưa cần cộng phí. Giữ đúng công thức giá tệ nhân tỷ giá, không thêm ô phí").
  - Đổi tỷ giá hoặc loại tiền của phiếu nháp thì tính lại mọi dòng. Phiếu đã chốt không đổi. Lúc chốt, movement `receipt` lưu giá tệ, tỷ giá và giá VND; DB kiểm ba số khớp nhau. BR-INV-05 vẫn tính theo VND.
  - Gợi ý tỷ giá của phiếu tệ gần nhất chưa hủy, không tính phiếu đang mở; lệch từ 5% trở lên thì cảnh báo, không chặn.
  - Tồn đầu kỳ (BR-INV-06): dòng có `unit_cost_cny` phải có `exchange_rate`, để trống `unit_cost_vnd` hoặc ghi đúng số đã nhân. Sửa giá vốn (BR-INV-14): gõ VND, hoặc giá tệ kèm tỷ giá; lưu cả hai.
  - Tỷ giá, giá tệ và lịch sử giá nhập là giá vốn: cần `costs.read`, không ghi vào audit.
- **BR-INV-16** **Báo cáo kho** (*Owner-approved 2026-12-25*; cần `inventory.read` + `costs.read`):
  - Kỳ theo lịch Việt Nam, nửa mở `[from, to)`: ngày, tuần (từ thứ Hai), tháng, quý, năm, khoảng tự chọn tối đa 5 năm. So với kỳ liền trước; khoảng tự chọn so với đúng bấy nhiêu ngày liền trước.
  - Từng dòng và tổng: `tồn đầu + nhập + hoàn + lệch thừa − bán − hỏng − lệch thiếu = tồn cuối`. Nhập = `receipt` + `opening` (tồn đầu kỳ từ tệp tính vào "Nhập": *(`PROPOSED`, chưa hỏi Owner)*); bán = `sale` + `replacement_out`; hoàn = `return_restock`; hỏng = `damage`; lệch = `stocktake` + `adjustment`, nên hàng mất nằm trong "Lệch thiếu". Tiền theo giá vốn cộng như trên, thêm dòng "sửa giá, bổ sung giá vốn, làm tròn": giá trị đổi vì sửa giá vốn, vì hàng chưa có giá vốn nay đã có, hoặc vì chia bình quân. Món từng có trong sổ kho trước cuối kỳ mà tồn cuối bằng 0 vẫn hiện, là "hết hàng".
  - Tồn cuối của kỳ chứa hôm nay = `stock_levels`. Giá vốn của ngày đã qua tính lại từ sổ kho theo BR-INV-05; lần sửa giá vốn (BR-INV-14) chỉ có tác dụng từ lúc sửa, nên số của kỳ đã qua không đổi.
  - Xem theo sản phẩm, loại, danh mục. Danh mục là **danh mục chính**, mỗi sản phẩm tính một lần. Lọc theo một danh mục thì gồm cả danh mục con, cháu như danh sách sản phẩm quản trị *(`PROPOSED`, chưa hỏi Owner)*; bấm vào một dòng danh mục thì chỉ xem hàng nằm thẳng trong đó. Giá bán là giá niêm yết hiện tại, chưa trừ khuyến mãi, vì giá cũ không được lưu; màn hình và file ghi rõ. Lãi gộp dự kiến = giá bán − giá vốn bình quân cuối kỳ.
  - Hàng còn tồn mà chưa có giá vốn được đếm riêng, không tính tiền. Sổ kho và tồn lệch nhau (BR-INV-13) thì báo riêng theo loại: số lượng, thứ tự ghi sổ, giá vốn; không tự sửa. Số tiền quá lớn không cộng được thì trả `422 report_total_too_large`.
  - Màn hình và Excel dùng chung kỳ và bộ lọc, kể cả ô "Chỉ xem" cho phần Tồn lệch. Các sheet: Tổng quan, Theo sản phẩm, Theo loại, Theo danh mục, Tồn lệch, Phiếu nhập trong kỳ; tối đa 50.000 dòng và 32 MiB; chống công thức như BR-FIN-08; không có thông tin khách.
- **BR-INV-17** **Đối chiếu danh sách mã, tên** (*Owner-approved 2026-12-25*; cần `inventory.read`, chỉ đọc):
  - Tối đa 500 dòng mỗi lần. Mỗi dòng là địa chỉ trong tem QR, SKU, hoặc tên sản phẩm (có thể kèm tên biến thể); dòng chép từ bảng tính thì bỏ qua ô chỉ có số.
  - Thứ tự khớp: tem QR → SKU đúng nguyên mã, không phân biệt hoa thường → tên đúng nguyên tên sau khi bỏ dấu, dấu câu và khoảng trắng thừa. Còn lại chỉ gợi ý, tối đa 5 món.
  - Có từ hai cách hiểu trở lên (tên trùng, một sản phẩm nhiều biến thể, mã và tên không khớp nhau, mã lạ đi kèm tên đúng) thì không tự chọn, nhân viên chọn.
  - Số tồn chỉ trả cho người có `inventory.write`; không bao giờ trả giá vốn.
- **BR-INV-18** **Khối chọn hàng dùng chung** ở tồn kho, phiếu nhập, kiểm kê, điều chỉnh (*Owner-approved 2026-12-25*; cách xử lý chi tiết đánh dấu *P* là `PROPOSED`, chưa hỏi Owner):
  - Năm cách vào cùng một chỗ: gõ mã hoặc tên; quét liên tục bằng camera; máy quét cầm tay; chọn ảnh có mã QR, một ảnh nhiều tem đọc được bao nhiêu báo bấy nhiêu; dán nhiều dòng. Dán hoặc ảnh nhiều tem luôn qua bảng xem trước, sửa được từng dòng, chỉ dòng đã rõ món và đúng số mới được thêm, dòng còn lại không bị mất.
  - Camera: một tem đang nằm trong khung chỉ tính một lần; đưa ra ngoài hơn 1,5 giây rồi đưa vào lại mới tính tiếp *(P)*.
  - Dòng dán: có hàng tiêu đề thì đọc theo tên cột; không có thì số đầu tiên sau tên món là số lượng, số kế tiếp là giá nhập. Cột "Giá bán", hay số tiền đứng trước số lượng, không bao giờ được hiểu là giá nhập *(P)*. Cùng một món ở nhiều dòng thì cộng số lượng; giá khác nhau thì phải sửa.
  - Phiếu nhập: quét lại món đã có thì cộng 1; giá dán theo loại tiền của phiếu (BR-INV-15); món đã có giá trong phiếu thì giữ giá cũ và báo *(P)*. Vẫn tối đa 500 dòng, hàng độc bản tối đa 1 (BR-INV-09).
  - Kiểm kê: quét thì mở ô đếm của món đó; quét món kế tiếp thì số vừa gõ được lưu trước *(P)*. Chế độ "Mỗi lần quét cộng 1" cộng vào số đếm đã lưu và lưu ngay; số tồn lúc đếm theo lần lưu cuối của món (BR-INV-10) *(P)*. Số dán vào thay số đếm cũ. Người khác vừa đếm cùng món thì dừng lại hỏi, không ghi đè.
  - Điều chỉnh nhiều món: từng món vào danh sách chờ, mỗi món vẫn có lý do riêng (BR-INV-08), một yêu cầu và một `Idempotency-Key` riêng; không ghi hàng loạt.
  - Nút "Quét mã" ở thanh trên cùng, cần `inventory.read`; chỉ hiện các việc người đó được làm.

## 4. PRC — Giá và khuyến mãi

- **BR-PRC-01** Variant inactive hoặc thiếu giá không bán được; không tính giá hiệu lực để bán. Giá hiệu lực của variant tại thời điểm t: nếu có `sale_prices` với `starts_at ≤ t < ends_at` → `sale_price_vnd`, ngược lại `price_vnd`.
- **BR-PRC-02** Không tạo KM cho giá niêm yết NULL. `sale_price_vnd < price_vnd` tại thời điểm tạo; nếu sau đó giá niêm yết giảm xuống ≤ giá KM thì giá hiệu lực = `min(price, sale_price)`.
- **BR-PRC-03** Sửa giá niêm yết/giá KM cần `pricing.write`, có audit, phát `StorefrontInvalidate`. Đơn đã đặt không bị ảnh hưởng (snapshot).
- **BR-PRC-04** Mỗi đơn dùng **tối đa 1 mã** (voucher **hoặc** mã giới thiệu). Kiểm voucher theo thứ tự, trả lỗi đầu tiên gặp:
  `voucher_not_found` → `voucher_disabled` → `voucher_not_started`/`voucher_expired` → `voucher_usage_exhausted` → `voucher_not_for_customer` (khi `bound_customer_id` khác khách) → `voucher_customer_limit` → `voucher_min_order`.
  `merchandise = Σ line_total` (sau giá KM). Giảm = `fixed`: `min(value, merchandise)`; `percent`: `min(floor(merchandise × value / 100), max_discount_vnd ?? ∞)`.
- **BR-PRC-05** Áp voucher khi đặt đơn: `UPDATE vouchers SET used_count = used_count + 1 WHERE id = @id AND (usage_limit IS NULL OR used_count < usage_limit)`; 0 dòng → `voucher_usage_exhausted`. Tạo `voucher_redemptions(applied)`. Đơn hủy/hết hạn → `reverted`, `used_count − 1`.
- **BR-PRC-06** Đơn Admin: giảm giá toàn đơn bằng tay cần `discount_note`. Người không có `costs.read` chỉ giảm tối đa `orders.max_staff_discount_percent` (mặc định 10%) của merchandise; vượt → `discount_requires_owner`.
- **BR-PRC-07** Sửa giá dòng (override) cần `orders.override_price` + lý do. Nếu `unit_price < avg_cost` và người thao tác không có `costs.read` → lỗi `price_below_allowed` (thông báo không lộ giá vốn).

## 5. CRT — Giỏ hàng và checkout

- **BR-CRT-01** Token giỏ: 32 byte ngẫu nhiên (base64url) trong cookie `tp_cart` (HttpOnly, Secure, SameSite=Lax, 30 ngày); DB chỉ lưu SHA-256.
- **BR-CRT-02** Thêm vào giỏ: product `active`, variant `active`, `quantity ≥ 1`, `quantity ≤ min(available, orders.max_quantity_per_line_web)`; hàng độc bản tối đa 1. Vượt → set bằng mức tối đa và trả cảnh báo.
- **BR-CRT-03** Xem giỏ luôn tính lại: giá hiệu lực, tồn, trạng thái; dòng không bán được đánh dấu `unavailable` và không tính vào tổng.
- **BR-CRT-04** Đăng nhập khi đang có giỏ khách vãng lai: gộp vào giỏ tài khoản (cộng số lượng, cắt theo BR-CRT-02), xóa giỏ khách vãng lai.
- **BR-CRT-05** Báo giá checkout (`POST checkout/quote`) và đặt đơn dùng **cùng một** `CheckoutCalculator`:
  ```
  merchandise   = Σ quantity × effective_price          (bỏ dòng unavailable)
  discount      = BR-PRC-04 hoặc BR-MKT-05               (≤ merchandise)
  shipping_fee  = BR-SHP-01(merchandise − discount)
  total         = merchandise − discount + shipping_fee
  ```
- **BR-CRT-06** Đặt đơn (`POST checkout/orders`, header `Idempotency-Key`), client gửi `expected_total_vnd`. Thứ tự trong **một transaction**:
  1. Kiểm idempotency (02 §5.3).
  2. Validate: họ tên 2–100 ký tự; SĐT di động VN hợp lệ; email hợp lệ nếu có; tỉnh + phường thuộc nhau; địa chỉ 5–255 ký tự; ghi chú ≤ 500; đồng ý điều khoản = true; phương thức thanh toán đang bật; giỏ có ≥ 1 dòng bán được; **không còn dòng unavailable** (có thì trả `cart_has_unavailable_items`).
  3. Tính lại theo BR-CRT-05; khác `expected_total_vnd` → 409 `price_changed` kèm báo giá mới, không tạo đơn.
  4. Chống lạm dụng (BR-CRT-09).
  5. Xác định khách (BR-CRT-07).
  6. Tạo `orders(pending)` + `order_lines` (snapshot) + `order_status_history`; chuyển khoản thì `payment_due_at = now + orders.bank_transfer_hold_hours`.
  7. Giữ hàng (BR-INV-03). Áp mã (BR-PRC-05 / BR-MKT-05).
  8. Phân bổ nguồn (BR-MKT-09). Consent nếu khách tích (BR-CRM-09).
  9. Outbox: `OrderPlaced` → email khách (nếu có email), Telegram + email shop; `StorefrontInvalidate` nếu có variant về 0.
  10. Xóa giỏ. Trả `{order_code, total_vnd, payment_method, payment_instructions?}`.
- **BR-CRT-07** Xác định khách khi đặt: tìm `customers` theo `contact_phone` (chưa gộp, chưa xóa).
  - Có → gắn đơn vào hồ sơ đó. **Không sửa** tên/email/nhóm của hồ sơ; nếu hồ sơ chưa có email và khách nhập email → điền email.
  - Không có → tạo khách `origin=web`, `acquisition_source` theo BR-MKT-09.
  - Đang đăng nhập → luôn dùng hồ sơ của tài khoản; `contact_phone` khác SĐT tài khoản vẫn được (mua hộ).
  - Đăng nhập và tích "Lưu địa chỉ" → lưu vào `customer_addresses`.
- **BR-CRT-08** Khách `do_not_contact` vẫn đặt được (chỉ chặn marketing).
- **BR-CRT-09** Chống đặt ảo (đơn web): mỗi SĐT tối đa 3 đơn chuyển khoản `pending` chưa thanh toán và 5 đơn/ngày; vượt → `too_many_pending_orders`. Honeypot field + rate limit (02 §6).

## 6. ORD — Đơn hàng

### 6.1 State machine

```
              ┌──────────── cancel (staff/khách/hệ thống) ──────────────┐
              │                                                        ▼
  [pending] ──confirm──▶ [confirmed] ──ship──▶ [shipping] ──deliver──▶ [delivered]
              │               │                     │
              │               └─cancel─▶ [cancelled]  └─fail──▶ [delivery_failed]
              └──────────────────────────────────────────────▶ [cancelled]
```

| Chuyển | Ai | Điều kiện | Tác động |
|---|---|---|---|
| pending → confirmed | staff (`orders.write`); hệ thống (BR-PAY-03) | `bank_transfer` (đơn web): `payment_status = paid`. COD: nhân viên đã liên hệ xác nhận (checkbox ghi chú bắt buộc nếu `orders.cod_requires_call=true`) | `confirmed_at` |
| pending → cancelled | staff (lý do bắt buộc); khách (qua tra đơn/tài khoản, lý do tùy chọn); hệ thống (BR-ORD-05) | Khách chỉ được tự hủy khi đơn ở trạng thái `pending`, không phải đơn backfill và chưa có thanh toán xác nhận (`confirmedPaidVnd == 0`; đã có thanh toán xác nhận → chặn hủy `409 order_has_payments`, phải liên hệ shop) | Nhả hàng, hoàn voucher, hủy referral, email khách |
| confirmed → cancelled | staff (lý do bắt buộc) | Không có shipment đang hoạt động | Như trên. Nếu đã thu tiền → đơn hiện trong "Cần hoàn tiền" |
| confirmed → shipping | staff | Tạo shipment (BR-SHP-02); `payment_status` ∈ {paid} **hoặc** `payment_method = cod` | Tiêu thụ reservation (BR-INV-04), chốt giá vốn, `shipped_at`, email theo BR-PLT-03 |
| shipping → delivered | staff; webhook (giai đoạn 5) | `delivered_at` ≤ now và ≥ `shipped_at` | BR-ORD-07 |
| shipping → delivery_failed | staff; webhook | Lý do bắt buộc | BR-SHP-03 |

- **BR-ORD-01** Mọi chuyển trạng thái phải qua method của aggregate `Order` (`Confirm`, `Cancel`, `MarkShipping`, `MarkDelivered`, `MarkDeliveryFailed`); không set `status` trực tiếp. Chuyển không hợp lệ → `invalid_status_transition`.
- **BR-ORD-02** Mỗi lần chuyển: 1 dòng `order_status_history`, audit, sự kiện outbox tương ứng (`OrderConfirmed`, `OrderCancelled`, `OrderShipped`, `OrderDelivered`, `OrderDeliveryFailed`).
- **BR-ORD-03** `delivered` và `cancelled`, `delivery_failed` là trạng thái cuối. Giao lại sau khi thất bại = nút "Tạo lại đơn" sao chép thành đơn mới (`pending`, giữ hàng lại).
- **BR-ORD-04** Đơn Admin (`origin=admin`): chọn `sales_channel` ≠ `web`; tạo ở `pending` hoặc tích "Đã xác nhận" để tạo thẳng `confirmed`. Không có `payment_due_at`, không tự hủy.
- **BR-ORD-05** **Tự hủy đơn chuyển khoản quá hạn** (job 5 phút): `status = pending AND payment_method = bank_transfer AND payment_status = unpaid AND payment_due_at < now` → `cancelled`, `status_reason = 'payment_expired'`, actor `system`. Đơn `partially_paid` **không** tự hủy, chỉ đưa vào danh sách cần xử lý.
- **BR-ORD-06** Gia hạn thanh toán: staff, mỗi lần tối đa +72 giờ, lý do bắt buộc. Hủy sớm: staff hủy với lý do (sau khi liên hệ khách).
- **BR-ORD-07** Khi `delivered`:
  1. COD: tạo `payments(cod, awaiting_settlement, amount = shipment.cod_amount_vnd)` nếu > 0.
  2. Cập nhật chỉ số khách (`delivered_orders_count`, `lifetime_value_vnd += total − Σ refunds(kind ∈ {'return','adjustment'})` — không trừ `overpayment`; *Owner-approved 2026-11-26: O3b Phương án 3*, `first/last_delivered_at`).
  3. Cập nhật sở thích khách (BR-CRM-08).
  4. Cấp mã giới thiệu nếu khách chưa có (BR-MKT-06).
  5. Bắt đầu đếm thời gian xét giới thiệu (BR-MKT-07).
- **BR-ORD-08** Sửa đơn (dòng, số lượng, địa chỉ, phí ship, giảm giá) chỉ khi `pending`/`confirmed`, cần `rowVersion`. Giữ/nhả hàng theo BR-INV-04; tính lại tổng; tính lại `payment_status`. Sửa đơn web có voucher thì kiểm lại `min_order`; không đạt → bỏ voucher và cảnh báo. Đơn có mã giới thiệu mà xuống dưới mức tối thiểu thì theo BR-MKT-05/07. Tăng số lượng của dòng đã có thì giá đã chốt áp cho cả số lượng mới; muốn giá khác, người có `orders.override_price` sửa giá của cả dòng kèm lý do (BR-PRC-07) (*Owner-approved 2026-12-26*). Ngoại lệ: dòng đang có giá sửa tay mà tăng số lượng thì là một quyết định giá mới, kiểm lại quyền và giá vốn theo BR-PRC-07.
- **BR-ORD-09** Đơn backfill (`is_backfilled`, chỉ owner): nhập lịch sử mua cũ; tạo thẳng `delivered` với `delivered_at` trong quá khứ; **không** giữ hàng, **không** tạo movement, **không** tạo payment; tính vào chỉ số khách và sở thích; **mặc định loại khỏi báo cáo tài chính** (BR-FIN-01).
- **BR-ORD-10** Mã đơn theo 03 §1; nội dung chuyển khoản = mã đơn (không dấu, không khoảng trắng).
- **BR-ORD-11** Khách chỉ thấy nhãn trạng thái tiếng Việt: Chờ xác nhận / Chờ thanh toán (pending + bank_transfer + chưa đủ tiền) / Đã xác nhận / Đang giao / Đã giao / Giao không thành công / Đã hủy.
- **BR-ORD-12** In phiếu giao hàng: mã đơn, mã vạch mã đơn, người nhận, SĐT, địa chỉ, dòng hàng (không giá nếu tích "ẩn giá"), số tiền COD.

## 7. PAY — Thanh toán

> **Cập nhật được Owner phê duyệt (`2026-11-26`):** `O1 = A`, `O2 = A`, `O3a = C`, `O3b = Phương án 3`, `ASSUMPTION-P207-01/02/04 = A`.

- **BR-PAY-01** Ghi nhận chuyển khoản/tiền mặt (staff `payments.write`, `Idempotency-Key`): `amount > 0`, `received_at ≤ now`, `bank_reference` không trùng (trừ bản ghi đã void). Đơn `cancelled` hoặc `delivery_failed` vẫn ghi được (tiền đã vào) và tự bật cờ `needs_refund`; chặn ghi nhận trên đơn `is_backfilled = true` (`422 backfilled_order_immutable`).
- **BR-PAY-02** Trạng thái thanh toán (chỉ `OrderPaymentStatusCalculator` được tính; *Owner-approved 2026-11-26: O1=A, O2=A, O3a=C, O3b=Phương án 3*):
  ```
  paid                 = Σ payments(confirmed).amount
  refunded             = Σ refunds.amount
  refunded_overpayment = Σ refunds(kind = 'overpayment').amount
  refunded_commercial  = refunded − refunded_overpayment
  effective_paid       = paid − refunded_overpayment
  net                  = paid − refunded                  (bất biến: net ≥ 0)

  Nhánh 1 — is_backfilled = true (chặn nếu paid ≠ 0 hoặc refunded ≠ 0):
    status = unpaid, remaining_to_pay = 0, overpaid = 0, is_overpaid = false, needs_refund = false

  Nhánh 2 — order.status ∈ {'cancelled', 'delivery_failed'} (ưu tiên refunded > 0):
    if refunded > 0: status = (net == 0) ? refunded : partially_refunded
    elif paid == 0:  status = unpaid
    elif paid < total: status = partially_paid
    else: status = paid
    remaining_to_pay = 0, overpaid = 0, is_overpaid = false, needs_refund = (net > 0)

  Nhánh 3 — đơn còn chạy hoặc delivered:
    if refunded_commercial > 0: status = (net == 0) ? refunded : partially_refunded
    elif net >= total: status = paid          (gồm đơn 0đ không sinh payment giả và đơn hoàn tiền thừa về đúng total)
    elif net == 0:     status = unpaid
    else:              status = partially_paid
    remaining_to_pay = max(0, total − effective_paid)
    overpaid         = (effective_paid > total) ? min(net, effective_paid − total) : 0
    is_overpaid      = (overpaid > 0)
    needs_refund     = is_overpaid
  ```
  Lưu ý bộ lọc `?flag=needs_refund` (và cờ `needsRefund` trên kết quả ghi nhận/void/refund): nối thêm `OR EXISTS return_requests(status = 'approved' AND resolution = 'refund')`. Tính lại `payment_status` khi tạo đơn, sửa đơn/payment/refund và khi chuyển `cancelled` hoặc `delivery_failed`.
- **BR-PAY-03** Chỉ tự chuyển `confirmed` (actor `system`, phát outbox `OrderConfirmed` với `ReasonCode = "auto_confirmed_on_full_payment"`, email "Đã nhận thanh toán" qua step ở P3-06) khi thao tác **ghi nhận payment** làm đơn web `pending` + `bank_transfer` chuyển sang `paid` và `orders.auto_confirm_on_full_payment = true` (mặc định `true`). Không tự auto-confirm khi tạo đơn `0đ` hoặc khi sửa đơn làm giảm tổng (`BR-ORD-08`).
- **BR-PAY-04** Hướng dẫn chuyển khoản: số tiền = `remaining_to_pay`; nội dung = mã đơn; VietQR payload theo 02 §5.7; kèm hạn `payment_due_at` (giờ VN). Khi `remaining_to_pay = 0` (gồm đơn `0đ`) không sinh VietQR.
- **BR-PAY-05** Đối soát COD: chọn các payment `awaiting_settlement` của cùng hãng → tạo `cod_settlements(gross = Σ amount, fee, net)`; các payment → `confirmed`, `received_at = settled_at`, gắn `cod_settlement_id`. `gross` phải đúng Σ đã chọn.
- **BR-PAY-06** Hủy (void) payment: chỉ owner, lý do bắt buộc; payment đã thuộc phiên đối soát COD không void được; chặn void làm `net < 0` (`409 payment_has_refunds`, *Owner-approved 2026-11-26: ASSUMPTION-P207-01=A*). Khi void khoản `confirmed`, đặt đồng thời `status = 'voided'`, `confirmed_at = NULL`, `void_reason = reason` (giữ mốc `confirmed_at` cũ trong `platform.audit_logs`).
- **BR-PAY-07** Hoàn tiền (`refunds.write`, `Idempotency-Key`, append-only; *Owner-approved 2026-11-26: O3b Phương án 3*): bắt buộc `kind ∈ {'overpayment','return','cancellation','adjustment'}`, `amount > 0`, `0 ≤ shipping_amount_vnd ≤ amount`, `amount ≤ net` hiện tại, lý do bắt buộc; mô hình **1 `return_request` ↔ tối đa 1 `refund`** (`ux_refunds_return_request`). Kiểm cộng dồn dưới khóa `sales.orders FOR UPDATE` theo ma trận trạng thái:
  - `overpayment`: cấm trên `cancelled | delivery_failed | is_backfilled`, `return_request_id IS NULL`, `shipping_amount_vnd = 0`, `amount ≤ min(net, max(0, effective_paid − total))`.
  - `cancellation`: CHỈ trên `cancelled | delivery_failed`, `return_request_id IS NULL`, `shipping_amount_vnd = 0`.
  - `adjustment`: CHỈ trên `delivered`, `return_request_id IS NULL`, `goods = amount − shipping_amount_vnd ≤ (subtotal − discount) − Σ goods(return + adjustment trước đó)` và `shipping_amount_vnd ≤ shipping_fee_vnd − Σ shipping_amount_vnd trước đó`.
  - `return`: CHỈ trên `delivered`, bắt buộc `return_request_id IS NOT NULL` (phiếu `approved` + `resolution = 'refund'`, có `≥ 1` dòng trả), kiểm trần hàng lũy kế half-up và điều kiện hoàn phí ship theo `BR-RET-02`.

## 8. SHP — Giao hàng

- **BR-SHP-01** Phí ship đơn web: `base = merchandise − discount`; nếu `shipping.free_threshold_vnd` khác null và `base ≥ threshold` → 0; ngược lại `shipping.flat_fee_vnd`. Đơn Admin: mặc định theo công thức, nhân viên sửa được.
- **BR-SHP-02** Tạo shipment (`ShippingProvider = manual`): đơn `confirmed`; nhập hãng, mã vận đơn (có thể để trống rồi bổ sung), `shipping_cost_vnd` (có thể bổ sung sau); `cod_amount = (payment_method = cod) ? remaining_to_pay : 0` (đơn `0đ` → `cod_amount = 0`, không yêu cầu thu COD; *Owner-approved 2026-11-26: O3a=C*). Tạo shipment chuyển đơn sang `shipping` (BR-ORD bảng).
- **BR-SHP-03** Shipment `failed` → đơn `delivery_failed` và tính lại `payment_status` (`BR-PAY-02`); nếu `net > 0` tự bật cờ `needs_refund` (hoàn tiền qua `kind = 'cancellation'`, *Owner-approved 2026-11-26: O1=A, O3b Phương án 3*). Khi hàng về kho (shipment `returned`, nhân viên xác nhận) → movement `return_restock` cho mọi dòng với cost = `unit_cost_vnd` của dòng; ghi `return_cost_vnd` nếu có. Hãng làm mất hàng thì theo BR-SHP-06.
- **BR-SHP-04** Một đơn chỉ có 1 shipment `purpose=order` đang hoạt động (index `ux_shipment_active_order`).
- **BR-SHP-05** Báo cáo liệt kê shipment chưa có `shipping_cost_vnd` → báo cáo lãi đánh dấu "chưa đủ dữ liệu".
- **BR-SHP-06** **Mất hàng khi giao** (*Owner-approved 2026-12-24*): shipment `failed` → `lost`, lý do bắt buộc, áp dụng cho cả kiện, cùng quyền với các sự kiện vận đơn khác. Hàng đã rời kho lúc tạo shipment nên không ghi movement; đơn giữ `delivery_failed`. Giá vốn cả kiện `purpose = 'order'` ghi vào F của kỳ có `lost_at` (BR-FIN-02). Tìm lại được: `lost` → `returned`, nhập kho như BR-SHP-03 và giảm lại F ở kỳ có `returned_at`; `lost_at` giữ nguyên để báo cáo kỳ cũ không đổi. Kiện hàng thay thế bị mất không ghi thêm chi phí (đã tính ở `replacement_out`) và được gửi tiếp hoặc chuyển sang hoàn tiền (BR-RET-02). Tiền hãng bồi thường chưa có chỗ ghi trong hệ thống.

## 9. RET — Đổi trả

- **BR-RET-01** Tạo yêu cầu: đơn `delivered`, trong `returns.window_days` (mặc định 7) ngày từ `delivered_at` (owner được bỏ qua với lý do); lý do thuộc `damaged_in_transit | defective | wrong_item`; cả 3 lý do đều bắt buộc ≥ 1 ảnh/video bằng chứng (owner được ngoại lệ có lý do, *G27*); số lượng mỗi dòng ≤ `quantity − returned_quantity` (tính cả các phiếu đang mở `requested | approved`). Bằng chứng ảnh ≤ 15 MiB/ảnh hoặc video mp4/mov ≤ 50 MiB/video, chỉ purpose=evidence, bucket private. Luồng đổi trả vận hành chỉ áp dụng cho đơn `is_backfilled=false`.
- **BR-RET-02** Duyệt → chọn `refund` hoặc `replacement` (*Owner-approved 2026-11-26: O3b Phương án 3, G04 + G29*):
  - `refund` (luồng 2 bước: `approve` dùng `returns.write` → owner ghi đúng `1` refund `kind = 'return'` qua `POST admin/orders/{id}/refunds` dùng `refunds.write` + `Idempotency-Key` chốt `resolved` trong cùng transaction): lượng dùng để tính trần tiền hàng cộng dồn và xét trả đủ 100% lấy từ các phiếu `resolved/refund` trước đó (kể cả phiếu 0đ) cộng phiếu hiện tại. Số tiền đã hoàn lấy từ chứng từ hoàn tiền thực tế. Trần tiền hàng làm tròn **half-up ở bước cuối** (`04-business-rules.md:4`), tức `cum_ceiling = (cum_gross ≥ subtotal) ? (subtotal − discount) : round_half_up(cum_gross × (subtotal − discount) / subtotal)`, `goods = amount − shipping_amount_vnd ≤ min(cum_ceiling − Σ goods(return trước đó), (subtotal − discount) − Σ goods(return + adjustment trước đó))`; chỉ cho phép `shipping_amount_vnd > 0` khi hoàn tất trả 100% mọi dòng của đơn qua các phiếu `resolution = 'refund'` (không tính `replacement`, không dựa vào `order_lines.returned_quantity`) và `Σ shipping_amount_vnd ≤ shipping_fee_vnd`; `returned_quantity += q`. Hàng gốc nhận về và còn bán được (`restockable`) → movement `return_restock` theo giá vốn lúc bán. Hàng vỡ không nhận về → không có movement; giá vốn của nó tự thành lỗ trong báo cáo (BR-FIN-02).
  - `replacement`: duyệt giữ số lượng. Khi gửi, xuất đúng biến thể của dòng gốc và tạo shipment `purpose=replacement` cùng movement `replacement_out` (−q, cost = avg) trong một transaction. Chỉ gửi tiếp khi các lần gửi trước đã kết thúc và toàn bộ lượng cần đảo đã được nhập lại; lần gửi đã ghi nhận mất hàng (BR-SHP-06) coi như kết thúc, không có gì để nhập lại. Hàng thay thế hoàn về nhập theo giá vốn của movement xuất đúng lần gửi. Không có doanh thu; chi phí = giá vốn + ship.
- **BR-RET-03** `resolved` khi refund đã ghi hoặc shipment thay thế `delivered`. Owner có thể chốt phiếu hoàn tiền qua `/resolve` khi cả trần tiền hàng và phần phí ship đủ điều kiện còn lại đều bằng 0. Chốt phiếu, tăng `returned_quantity` đúng một lần, ghi audit và outbox trong cùng transaction, với 0 dòng `sales.refunds` cho ca này. Từ chối cần `decision_note`.
- **BR-RET-04** Đơn bị trả toàn bộ qua các phiếu `resolution = 'refund'` và hoàn đủ tiền thương mại (`kind ∈ {'return','adjustment'}`, không tính `overpayment`; *Owner-approved 2026-11-26: O3b Phương án 3*) → không còn tính là khách đã mua (chỉ số khách tính lại). Lưu ý đối với chương trình giới thiệu bạn bè (`BR-MKT-07`, *Owner-approved Option A — `GAP-P5-09`*): bất kỳ khoản hoàn tiền thương mại nào (`kind ∈ {'return','adjustment'}`, dù hoàn 1 phần hay toàn phần) trên đơn đầu đều từ chối (`rejected`) referral tương ứng; hoàn tiền `overpayment` không ảnh hưởng.

## 10. CRM — Khách hàng

- **BR-CRM-01** Chuẩn hóa SĐT: bỏ khoảng trắng, `.`, `-`, `(`, `)`; chấp nhận `0xxxxxxxxx` (10 số, số thứ 2 ∈ {3,5,7,8,9}), `84xxxxxxxxx`, `+84xxxxxxxxx` → `+84xxxxxxxxx`. Khác → `invalid_phone`. SĐT bàn ghi ở ghi chú.
- **BR-CRM-02** SĐT duy nhất trong các hồ sơ chưa gộp. Tạo trùng → 409 `customer_phone_exists` kèm `existing_customer_id`.
- **BR-CRM-03** Import khách cũ: cột `full_name*, phone, zalo_name, customer_group, tags, note, had_purchase` (mặc định `true` theo xác nhận chủ shop), tối đa 2.000 dòng/lần. `origin=legacy_import`, `acquisition_source=legacy`. Trùng SĐT trong file → giữ dòng đầu; trùng hồ sơ có sẵn → bỏ qua (không ghi đè). Dòng thiếu cả phone lẫn zalo_name → lỗi. `note` → 1 interaction `kind=note`. Dry-run trả kết quả từng dòng; chạy thật validate lại.
- **BR-CRM-04** Sửa hồ sơ thường không đổi được `phone_e164`, `origin`, `acquisition_source`, `had_legacy_purchase`. Đổi các trường này qua `POST customers/{id}/correct-identity` (lý do bắt buộc; SĐT cần `customers.write`, các trường còn lại chỉ owner).
- **BR-CRM-05** Gộp hồ sơ (owner): giữ A, gộp B vào A. Chuyển đơn, interaction, địa chỉ, tags, interests, consents (mỗi cặp kênh+mục đích giữ bản `captured_at` mới nhất), recipients; mã giới thiệu giữ của A. Cả hai đều có tài khoản → từ chối. B: `merged_into_customer_id = A`, `phone_e164 = NULL`. Tính lại chỉ số A. Audit.
- **BR-CRM-06** Interaction: `occurred_at ≤ now`; `follow_up_at > occurred_at`; hoàn thành hẹn cần `follow_up_result`. Danh sách "Cần liên hệ hôm nay" = hẹn chưa xong có `follow_up_at` < cuối ngày hôm nay (giờ VN), sắp xếp quá hạn trước.
- **BR-CRM-07** `last_contacted_at` cập nhật khi thêm interaction (trừ `kind=note`) hoặc recipient chiến dịch được đánh dấu "Đã gửi".
- **BR-CRM-08** Sở thích từ đơn giao thành công: mỗi dòng cộng `score +1` cho `material`, `artisan`, `product_type`, `category` (danh mục chính) của sản phẩm, và `price_band` theo `unit_price` (`under_1m` < 1tr ≤ `1m_3m` < 3tr ≤ `3m_10m` < 10tr ≤ `over_10m`). Nhân viên thêm/xóa sở thích `manual`.
- **BR-CRM-09** **Consent marketing** (cần xác nhận lại với tư vấn pháp lý trước khi chạy chiến dịch):
  - Chiến dịch `new_arrival`, `promotion`, `reactivation` chỉ chọn được khách có consent `granted` đúng **kênh** và **mục đích** (`marketing_new_products` hoặc `marketing_promotions`).
  - Chiến dịch `care` (hỏi thăm, xin phép gửi thông tin hàng mới) được gửi cho khách `active` chưa có consent, **tối đa 1 lần/180 ngày/khách**. Khách đồng ý → nhân viên ghi consent (`source=staff`, `evidence` mô tả, ví dụ "Khách trả lời đồng ý qua Zalo 16/11/2026").
  - Checkout có ô tích (mặc định **không** tích) "Nhận thông tin sản phẩm mới qua Zalo/SMS" → consent `source=checkout`, evidence = mã đơn.
  - Khách từ chối/yêu cầu ngừng → consent `revoked` (hoặc `contact_status = do_not_contact` nếu ngừng mọi kênh).
- **BR-CRM-10** `do_not_contact`, `erased`, hồ sơ đã gộp → không bao giờ vào danh sách chiến dịch.
- **BR-CRM-11** Xóa dữ liệu (owner, FR-CRM-11): chặn nếu còn đơn `pending/confirmed/shipping`, đổi trả mở hoặc COD chưa đối soát. Thực hiện: `contact_status=erased`, `erased_at`; null `full_name→'[Đã xóa]'`, `phone_e164`, `email`, `zalo_name`, `note_summary`, `search_text=''`; xóa địa chỉ, tags, interests, consents, nội dung interaction (`content='[Đã xóa]'`); tài khoản `disabled`, `login_phone=NULL`, `email=NULL`, xóa `customer_logins`, `password_hash=NULL`, xóa giỏ hàng; đơn hàng: `contact_name/receiver_name='[Đã xóa]'`, `contact_phone/receiver_phone='+84000000000'`, `contact_email=NULL`, `address_line='[Đã xóa]'`, `customer_note=NULL`. Ghi `crm.data_requests` + audit.
- **BR-CRM-12** Job `DataRetention` xóa theo `retention.*` (03 §7).
- **BR-CRM-13** Xuất dữ liệu khách (owner): JSON gồm hồ sơ, địa chỉ, đơn, consent, interaction; audit `action=access`.
- **BR-CRM-14** `customers.search_text = f_unaccent(full_name ‖ zalo_name ‖ code ‖ chữ số SĐT dạng 0xxxxxxxxx ‖ email)`.

## 11. MKT — Marketing và giới thiệu

- **BR-MKT-01** Chọn người nhận chiến dịch: áp bộ lọc (FR-MKT-02) rồi loại: BR-CRM-10; không có kênh liên lạc phù hợp (Zalo cá nhân cần SĐT hoặc `zalo_name`); không thỏa consent (BR-CRM-09); đã nhận tin từ chiến dịch khác trong `marketing.min_days_between_messages` ngày (mặc định 14). Trả số bị loại theo từng lý do.
- **BR-MKT-02** Mỗi người nhận có 1 `tracking_link` (code 8 ký tự base62 ngẫu nhiên), `target_path = landing_path` của chiến dịch. Đổi `landing_path` thì link của mọi người nhận đổi theo, kể cả link đã gửi; đổi kênh thì chỉ link chưa gửi đổi theo (*Owner-approved 2026-12-25: `GAP-MKT-LINK-01`*). Tin nhắn render từ template với biến `{ten}`, `{link}`, `{san_pham}` (tên các sản phẩm của chiến dịch). Link đầy đủ: `https://shop.<domain>/r/{code}`.
- **BR-MKT-03** "Đã gửi": `status=sent`, `sent_at`, `sent_by`; tạo interaction `kind=campaign_message`; BR-CRM-07. Bỏ qua: `skipped` + lý do.
- **BR-MKT-04** `GET /r/{code}`: link không tồn tại/hết hạn → 302 về `/`. Ngược lại: nếu User-Agent là bot (danh sách) → `is_bot=true`, không đặt cookie; nếu không: `click_count + 1`, ghi `link_clicks(visitor_id)`, đặt cookie `tp_attr = {link_code, clicked_at}` 30 ngày (ghi đè — last click), 302 tới `target_path`. Không ghi IP.
- **BR-MKT-05** Mã giới thiệu ở checkout (*Owner-approved Option A — `GAP-P5-09`*, giữ chặt `G10`):
  - **Quote (`POST store/checkout/quote`)**: không nhận SĐT để chống oracle (`G10`), chỉ kiểm tra định dạng/tồn tại/hiệu lực mã (`is_active`, người giới thiệu chưa `erased`/`merged`), `merchandise ≥ referral.welcome_min_order_vnd`, và nếu đã đăng nhập `CustomerCookie` thì kiểm tra thêm chống tự giới thiệu và điều kiện khách mới.
  - **PlaceOrder (`POST store/checkout/orders`)**: hợp lệ khi mã `is_active` và người giới thiệu chưa `erased`/`merged`; **chặn tự giới thiệu (`422 referral_self_not_allowed`) trên cả 3 điểm**: trùng `customer_id`, trùng `contact_phone` (chuẩn hóa E.164), **hoặc** trùng `receiver_phone` (chuẩn hóa E.164) với người giới thiệu; SĐT người mua **không** thuộc hồ sơ đã có đơn giao thành công, `had_legacy_purchase=false`, `origin≠legacy_import` và chưa từng có bản ghi `marketing.referrals` làm người được giới thiệu (`422 referral_not_eligible`); `merchandise ≥ referral.welcome_min_order_vnd` (`422 referral_min_order`). Giảm `referral.welcome_discount_vnd` (≤ merchandise). Trong cùng transaction tạo `marketing.referrals(pending)`; khách mới tạo → `referred_by_customer_id`, `acquisition_source=referral`.
  - **Sửa đơn (`PATCH admin/orders/{id}`, *Owner-approved 2026-12-26*)**: sửa dòng hàng làm tiền hàng xuống dưới mức tối thiểu thì gỡ giảm giá giới thiệu **và** từ chối thưởng người giới thiệu (BR-MKT-07). Áp dụng cả khi đơn đang có hoặc trong cùng lần sửa được nhập giảm giá tay (giảm giá tay vẫn giữ). Trả cảnh báo `referral_removed_min_order` nói rõ cả hai điều. Sửa đơn tăng lại sau đó **không** tự khôi phục giảm giá hay thưởng.
  - Mức dùng để so khi sửa đơn (`PROPOSED`, `GAP-MKT-MIN-SNAPSHOT-01`, Owner chưa duyệt): số nhỏ hơn giữa `referral.welcome_min_order_vnd` hiện tại trong Cài đặt và tiền hàng của đơn trước lần sửa, nên lần sửa không làm giảm tiền hàng không từ chối thưởng.
- **BR-MKT-06** Cấp mã giới thiệu (6 ký tự, `23456789ABCDEFGHJKMNPQRSTUVWXYZ`) tự động khi khách có đơn giao thành công đầu tiên (`OrderDelivered`, loại đơn `is_backfilled=true`); nhân viên (`marketing.write`) cấp tay idempotent qua `POST admin/customers/{id}/referral-code`.
- **BR-MKT-07** Vòng đời `marketing.referrals` & Job `QualifyReferrals` (*Owner-approved Option A — `GAP-P5-09`*, `O3b`):
  - Chuyển ngay sang `rejected` (đồng bộ cùng transaction và/hoặc defense-in-depth trong outbox/job) khi đơn đầu bị hủy (`order_cancelled`), giao thất bại (`order_delivery_failed`), bị sửa xuống dưới mức tối thiểu của mã giới thiệu (`order_below_minimum`, BR-MKT-05, cùng transaction với lần sửa, có audit, *Owner-approved 2026-12-26*), **HOẶC** phát sinh **bất kỳ khoản hoàn tiền thương mại nào (`kind ∈ {'return','adjustment'}`, dù hoàn 1 phần hay toàn phần)** (`commercial_refund`); hoàn tiền `overpayment` bị bỏ qua và không từ chối referral.
  - Job `QualifyReferrals` quét referral `pending` có đơn đầu `delivered` với `now ≥ delivered_at + referral.qualify_after_days`, không có hoàn tiền thương mại `kind ∈ {'return','adjustment'}` và không có yêu cầu đổi trả đang mở (`requested`/`approved`): khóa đồng bộ theo `referrer_customer_id` (`pg_advisory_xact_lock`) để kiểm tra cứng trần `BR-MKT-08`, phát hành voucher `referral_reward` gắn người giới thiệu qua cổng `IVoucherIssuancePort` theo `referral.reward_voucher` → `rewarded`; gửi email `referral_reward_customer` qua outbox, **chỉ** tới email đã xác nhận của tài khoản đang `active` và đã mở khóa lịch sử (BR-IAM-04); email ghi trên hồ sơ khách không được dùng, không có địa chỉ như vậy thì không gửi, voucher và lịch hẹn vẫn tạo (*Owner-approved 2026-12-26*), và tạo lịch hẹn chăm sóc tự động trong `crm.interactions` với `staff_id = 00000000-0000-0000-0000-000000000000` (hiển thị `"Hệ thống"`, `follow_up_at = now + 1 tháng`, `0` DDL migration).
- **BR-MKT-08** Mỗi người giới thiệu tối đa `referral.max_rewards_per_year` (mặc định 20) phần thưởng/năm dương lịch Việt Nam (`[01/01 00:00, 01/01 năm sau 00:00)` giờ `Asia/Ho_Chi_Minh`, *Owner-approved Option A — `GAP-P5-09`*). Khi đã chạm trần dưới khóa đồng bộ `referrer_customer_id`, referral đủ điều kiện chuyển sang `status = 'qualified'`, `qualified_at = now`, `reject_reason = 'yearly_reward_cap_reached'`, `reward_voucher_id = NULL` (không phát hành voucher, không gửi email, không tạo hẹn chăm sóc).
- **BR-MKT-09** Phân bổ nguồn cho đơn web:
  - `tracking_link_id`/`campaign_id` từ cookie `tp_attr` nếu click ≤ 30 ngày.
  - `utm` từ cookie `tp_utm` (lưu `utm_source/medium/campaign` và `referrer_host` của lần vào đầu có tham số, 30 ngày).
  - `acquisition_source` của **khách mới** (thứ tự ưu tiên): có mã giới thiệu → `referral`; link theo dõi có kênh → kênh đó (`zalo_personal`, `zalo_oa`, `facebook`); `utm_medium ∈ {cpc, paid}` và `utm_source=google` → `google_ads`; `utm_source=facebook` → `facebook`; `referrer_host` là Google → `google_organic`; ngược lại `direct`. Khách cũ giữ nguyên `acquisition_source`. Khách được tạo khi tự đăng ký tài khoản (BR-IAM-03) cũng lấy nguồn theo thứ tự này từ cookie lúc đăng ký, trừ mã giới thiệu (*Owner-approved 2026-12-25: `GAP-MKT-SOURCE-01`*).
- **BR-MKT-10** Chỉ số chiến dịch: số người nhận, đã gửi, đã click (người nhận có ≥ 1 click không phải bot), đơn gắn chiến dịch (đặt trong `[starts_at, ends_at + 14 ngày)`), đơn đã giao, doanh thu thuần, lãi gộp (chỉ `costs.read`), chi phí (expenses có `campaign_id`).

## 12. CNT — Nội dung và SEO

- **BR-CNT-01** Bài viết `in_review → published` cần `content.publish`; điều kiện: tiêu đề, excerpt 50–300 ký tự, nội dung ≥ 300 từ, ảnh bìa có ALT, `seo_title`, `seo_description`, tác giả (`content.authors`) đã `published`. `content.write` không có `publish` chỉ gửi duyệt được.
- **BR-CNT-02** HTML sinh ở server từ Tiptap JSON qua sanitizer whitelist (thẻ: p, h2–h4, ul, ol, li, strong, em, a[href rel], img[src alt width height] chỉ từ domain media, blockquote, table cơ bản, figure, figcaption). Storefront chỉ render `content_html`. Link ngoài thêm `rel="noopener nofollow"`.
- **BR-CNT-03** Trang chính sách (`policy_return`, `policy_shipping`, `policy_payment`, `policy_privacy`, `terms`) và `about` phải `published` trước khi `SITE_INDEXABLE=true` và trước go-live.
- **BR-CNT-04** Sitemap theo BR-SEO-77; `SITE_INDEXABLE=false` → robots `Disallow: /` và sitemap rỗng.
- **BR-CNT-05** Index/canonical theo ma trận `09-seo.md §2`: trang phân trang **được index, canonical về chính nó** (BR-SEO-10); trang lọc/sắp xếp/tìm kiếm `noindex,follow`.
- **BR-CNT-06** Redirect: middleware storefront tra `content.redirects` (cache 5 phút) **chỉ khi** trang trả 404; tăng `hit_count` bất đồng bộ.
- **P3-14 (owner-approved) — Trang chủ đề & Tác giả:**
  - `content.landing_pages`: cho phép lưu `draft` với `intro_html < 150` từ; khi `publish` (từ `draft` hoặc `archived`) và khi `PATCH` bản `published`, bắt buộc `intro_html` đạt ≥ 150 từ plain text sau sanitize (chỉ đếm `intro_html`, không gộp `body_html`; `< 150` trả `422 publish_requirements_not_met`) và `filter` có ≥ 1 tiêu chí lọc hợp lệ. Khi có `< 4` sản phẩm khớp: không chặn publish, trả `200` kèm cảnh báo `landing_below_minimum_products` và tính động `noindex` (`indexable = false`), không tự sửa cờ thủ công `robots_noindex`.
  - `content.authors`: `bio_html` được sanitize theo `BR-CNT-02` và kiểm tra mọi `<img src>` thuộc ảnh công khai hoàn tất; `PATCH` bản `published` yêu cầu `content.publish`; gán/đổi/xóa `staff_id` phải kiểm quyền `staff.manage` trước khi truy vấn `iam.staff_users` hoặc `content.authors` và trả `409 author_staff_already_linked` khi vi phạm `ux_authors_staff_id`.

## 13. FIN — Báo cáo tài chính

Kỳ báo cáo `[from, to)` theo ngày giờ Việt Nam. Chỉ người có `finance.read`.

- **BR-FIN-01** **Đơn ghi nhận** của kỳ: `delivered_at ∈ kỳ` và `is_backfilled = false` (trừ khi tích "gồm đơn lịch sử").
- **BR-FIN-02** Công thức lãi lỗ (*Owner-approved 2026-11-26: O3b Phương án 3*):
  ```
  R1  Doanh thu hàng           = Σ (subtotal − discount)           của đơn ghi nhận
  S   Phí ship thu khách       = Σ shipping_fee                    của đơn ghi nhận
  RF  Hoàn tiền                = Σ refunds.amount (kind ∈ {'return','adjustment'}) có refunded_at ∈ kỳ,
                                 của đơn đã từng delivered (delivered_at IS NOT NULL) và cùng điều kiện is_backfilled như BR-FIN-01
                                 (không trừ overpayment, không gồm cancellation, 0 double-count)
  NR  Doanh thu thuần          = R1 + S − RF
  C1  Giá vốn hàng bán         = Σ quantity × unit_cost_vnd        dòng của đơn ghi nhận
  C2  Giá vốn hàng trả về kho  = Σ |quantity| × unit_cost_vnd      movement return_restock ∈ kỳ (ref_type='return')
  COGS                         = C1 − C2
  GP  Lãi gộp                  = NR − COGS
  F   Chi phí vận hành bán hàng = Σ shipments.shipping_cost + return_cost (shipment tạo ∈ kỳ)
                                + Σ cod_settlements.fee (settled_at ∈ kỳ)
                                + Σ cost movement replacement_out, damage, adjustment/stocktake âm − dương (∈ kỳ)
                                + Σ giá vốn kiện hàng của đơn bị mất (lost_at ∈ kỳ) − kiện đã mất nay tìm lại được (returned_at ∈ kỳ) (BR-SHP-06)
                                + Σ cost_corrections.expensed_vnd (occurred_at ∈ kỳ) (BR-INV-14)
                                + expenses(packaging, shipping_other, payment_fee, damage_other) ∈ kỳ
  CM1 Lãi sau vận hành         = GP − F
  M   Marketing                = expenses(marketing) ∈ kỳ
  CM2 Lãi sau marketing        = CM1 − M
  X   Chi phí cố định & khác   = expenses(fixed, other) ∈ kỳ
  NP  Lãi ròng                 = CM2 − X
  ```
  Chiết khấu voucher/giới thiệu đã nằm trong `discount` nên không tính lại ở M.
  (*Owner-approved Option A — GAP-P4-01*): với movement `return_restock` (`ref_type = 'return'`), tách qua `ReturnInventoryMarkers`: chỉ `return_receive_goods:*` tính vào `C2`, còn `replacement_returned:*` giảm trừ ngược vào `F` (đảo `replacement_out`), tuyệt đối không tính vào `C2`.
- **BR-FIN-03** Mỗi báo cáo kèm **độ đầy đủ dữ liệu**: số dòng thiếu `unit_cost_vnd` (gồm dòng của kiện hàng bị mất trong kỳ, BR-SHP-06), số shipment thiếu `shipping_cost_vnd`, số COD chưa đối soát, số đơn `shipping` quá 10 ngày. Có thiếu → hiện cảnh báo "Lãi chưa chính xác".
- **BR-FIN-04** Dòng tiền: vào = payments `confirmed` theo `received_at` (chuyển khoản, tiền mặt) + `cod_settlements.net_received` theo `settled_at`; ra = mọi refunds (gồm `overpayment`, `return`, `cancellation`, `adjustment`; *Owner-approved 2026-11-26: O3b Phương án 3*) theo `refunded_at`; COD đang treo = Σ payments `awaiting_settlement`.
- **BR-FIN-05** Theo kênh (`sales_channel`) và theo nguồn (`acquisition_source` trên đơn): số đơn, NR, COGS, GP; M theo `expenses.channel`; lãi sau marketing (`profitAfterMarketingVnd = GP − M`, chưa trừ `F` và `X` — *Owner-approved Option A — GAP-P4-02*, không đặt tên `CM2` để tránh xung đột với `P&L.CM2 = GP − F − M`). Phần `M` lệch chiều / không khớp hoặc `channel IS NULL` gom vào `unmappedMarketingVnd` để bảo toàn `Σ M_mapped + unmappedMarketingVnd = P&L.M` (*GAP-P4-05*). **Không** phân bổ chi phí vận hành (`F`) hay chi phí cố định (`X`) theo kênh. Hai bảng kênh và nguồn **không được cộng với nhau**.
- **BR-FIN-06** Khách: khách mới trong kỳ = khách có đơn ghi nhận đầu tiên với `is_first_purchase=true`; khách quay lại = có đơn ghi nhận và (đã có đơn delivered trước kỳ hoặc `had_legacy_purchase`); tỷ lệ mua lại = khách có ≥ 2 đơn delivered (tính `had_legacy_purchase` là 1) / khách có ≥ 1; AOV = R1 / số đơn ghi nhận. (*Owner-approved Option A — GAP-P4-03/07/08/09*): trên tập khách có đơn ghi nhận trong kỳ `[from, to)` (`BR-FIN-01`), phân hoạch loại trừ lẫn nhau: `returning` = `had_legacy_purchase = true` hoặc có ≥ 1 đơn `delivered` hợp lệ theo `BR-RET-04` (bao gồm cả đơn `is_backfilled = true`) với `delivered_at < fromUtc`; `new` = phần bù còn lại, luôn bảo đảm `new + returning == activeCustomers`. Tỷ lệ mua lại đánh giá trên tập khách chưa gộp tính đến mốc `< toUtc` theo cùng quy tắc `BR-RET-04` (bao gồm đơn backfill, tính `had_legacy_purchase = true` là `1`); `AOV = round_half_up(R1 / số đơn ghi nhận)` (`0` khi 0 đơn); chỉ yêu cầu quyền `finance.read`, tuyệt đối không trả PII hay giá vốn/lãi gộp.
- **BR-FIN-07** Sản phẩm: số lượng bán, NR theo dòng (phân bổ giảm giá đơn theo tỷ lệ giá trị dòng), GP; hàng tồn lâu = variant có `on_hand > 0` không có movement `sale` trong 90 ngày. (*Owner-approved Option A — GAP-P4-03/07/08/09*): phân tích sản phẩm (`groupBy=product|type|material|artisan`) phân bổ `order.discount_vnd` theo phương pháp **Largest Remainder** (tie-break theo `order_lines.id ASC`) bảo đảm `Σ line_R1 == P&L.R1`, `Σ line_C1 == P&L.C1`, `line_GP = line_R1 − line_C1` (lãi gộp cấp dòng dùng `checked long` có dấu không clamp `< 0`, chưa trừ `S`/`RF`/`C2`/`F`/`M`/`X`); `LEFT JOIN` `materials`/`artisans` gom `NULL` thành `"Chưa phân loại"` để tổng cả 4 chiều khớp 100%; kèm khối `completeness` (`BR-FIN-03` + `G16`). Hàng tồn lâu (`?days=90`, miền hợp lệ `1..3650`) lọc `on_hand > 0` và `COALESCE(last_sale_at, last_inbound_at, variant.created_at) <= cutoff(days)` (`last_inbound_at` là `MAX(occurred_at)` của movement `receipt`/`opening` nhằm tránh báo nhầm hàng mới nhập; giữ cả variant `status = 'inactive'` nếu còn tồn giam vốn), trả kèm `inventoryValueVnd` và `missingAvgCostCount`. Cả hai API đều yêu cầu đồng thời `finance.read` + `costs.read` (fail-closed) và 0 PII.
- **BR-FIN-08** Xuất doanh thu theo tháng/năm (Excel): mỗi đơn ghi nhận một dòng (mã đơn, ngày giao, tổng tiền, phí ship, giảm giá, hoàn tiền — chỉ tính `kind ∈ {'return','adjustment'}` của đơn đã `delivered` cùng điều kiện `is_backfilled` như `BR-FIN-01`, không gồm `overpayment`/`cancellation`, 0 double-count; *Owner-approved 2026-11-26: O3b Phương án 3*, phương thức thanh toán, số hóa đơn nếu có) + tổng tháng. Ghi chú trên file: "Căn cứ ghi nhận do kế toán xác nhận". (*Owner-approved Option A — GAP-P4-04/07/08/09*): xuất tệp `.xlsx` thuần OOXML (`ZipArchive` + `XmlWriter`, 0 gói NuGet mới, định dạng số `#,##0`, chuỗi dùng `t="inlineStr"`, 0 thẻ công thức `<f>`, chống Formula Injection bằng tiền tố `'` cho chuỗi bắt đầu bằng `=`, `+`, `-`, `@`, `\t`, `\r` kể cả sau khoảng trắng dẫn đầu); bổ sung cột **Ngày thu tiền** (`MAX(payments.received_at)` của payment `confirmed` theo giờ VN `Asia/Ho_Chi_Minh`, để trống nếu chưa thu — `Q6`); tách riêng sheet `"Hoàn tiền phát sinh trong kỳ cho đơn kỳ trước"` bên cạnh bảng đơn ghi nhận trong kỳ và bảng tổng hợp theo tháng để tổng doanh thu thuần đối soát 100% với `P&L.NR` mà không sửa hồi tố tệp tháng cũ; dùng snapshot đọc `RepeatableRead` + `checked long` có dấu; giới hạn cứng `50.000` dòng dữ liệu / `32 MiB` (`422 export_limit_exceeded`); chỉ yêu cầu `finance.read` (không cần `costs.read`), tuyệt đối 0 PII và 0 giá vốn/lãi, không ghi `audit_logs` (`B01`).
- **BR-FIN-09** **Xuất báo cáo tài chính** (*Owner-approved 2026-12-25*; cần `finance.read` + `costs.read`): một file Excel theo đúng kỳ và lựa chọn "gồm đơn lịch sử" đang xem.
  - Kỳ dùng chung với báo cáo kho (BR-INV-16): ngày, tuần từ thứ Hai, tháng, quý, năm, khoảng tự chọn; so với kỳ liền trước. Công thức BR-FIN-01 đến BR-FIN-07 không đổi.
  - Sheet: Tổng quan, Lãi lỗ, Kênh bán, Nguồn khách, Dòng tiền, Sản phẩm, Loại sản phẩm, Chất liệu, Nghệ nhân, Hàng tồn lâu (tính tới lúc xuất; mốc 90 ngày: *(`PROPOSED`, chưa hỏi Owner)*), Khách hàng (chỉ số tổng), Chi phí chi tiết. Kèm cảnh báo thiếu dữ liệu BR-FIN-03 và giải thích từng chỉ tiêu.
  - Số lấy từ đúng truy vấn của từng màn hình, đọc trong một snapshot; không có công thức thứ hai. Tổng trong file khớp màn hình từng đồng.
  - Không có thông tin khách. Nội dung chi phí là chữ người dùng tự gõ, đưa vào file như trên màn hình và không ghi vào log. `no-store`, chống công thức, tối đa 50.000 dòng và 32 MiB như BR-FIN-08. File kê khai thuế BR-FIN-08 giữ nguyên.

## 14. PLT — Nền tảng

- **BR-PLT-01** Audit theo 02 §5.4. Xem audit cần `audit.read`.
- **BR-PLT-02** Outbox: tối đa 10 lần thử, backoff `min(2^attempts phút, 6 giờ)`. Bản ghi `dead` hiện ở Admin "Sự cố hệ thống" và kích hoạt cảnh báo Telegram. Riêng `NotificationDelivery` ở trạng thái `dead` lưu dấu vết thất bại và mã lỗi an toàn, không tạo cảnh báo Telegram để tránh lặp.
- **BR-PLT-03** Thông báo (template tiếng Việt, lưu trong code):

| Template | Kênh | Khi | Nội dung không được chứa |
|---|---|---|---|
| `order_placed_customer` | email | `OrderPlaced` | — |
| `order_placed_shop` | Telegram + email shop | đặt đơn | SĐT, địa chỉ (chỉ mã đơn, tổng tiền, phương thức, số món, link Admin) |
| `payment_received_customer` | email | `OrderConfirmed(auto_confirmed_on_full_payment)` theo BR-PAY-03 và đơn vẫn `paid` khi gửi | — |
| `order_shipped_customer` | email | `OrderShipped` | — |
| `order_cancelled_customer` | email | `OrderCancelled` (biến thể riêng cho `payment_expired`) | Lý do dạng văn bản tự do |
| `referral_reward_customer` | email | BR-MKT-07 | — |
| `daily_digest_shop` | Telegram | 08:00 | PII. Gồm: đơn chờ xác nhận, chờ thanh toán sắp hết hạn, COD chưa đối soát, hẹn chăm sóc hôm nay, tồn thấp, outbox dead |

  Bốn email đơn hàng chỉ áp dụng cho `origin=web`, `is_backfilled=false`, và sự kiện từ mốc bật gửi khách trở đi. Mỗi bộ đơn, template và kênh có một bản ghi delivery bền vững. Kiểm địa chỉ `orders.contact_email` và lưu hash đã chuẩn hóa khi xếp hàng. Đọc lại địa chỉ trên đơn ngay trước SMTP và bỏ qua nếu thiếu, sai định dạng, bị xóa hoặc không khớp hash. Thay đổi email hồ sơ CRM hoặc tài khoản không thay địa chỉ của đơn. Thư đang gửi có thể đã tới SMTP trước khi ghi nhận yêu cầu xóa. Nếu SMTP đã nhận thư trước khi trạng thái `sent` được commit, lần thử lại có thể gửi trùng.

  Thư đang giao đọc tên hãng và mã tracking hiện có của vận đơn gốc `purpose=order` tại thời điểm gửi. Thư vẫn được gửi khi chưa có mã. Bổ sung mã qua PATCH và tạo vận đơn thay thế không kích hoạt thư mới.

- **BR-PLT-04** Email gửi qua SMTP provider; thất bại không làm hỏng giao dịch gốc (đi qua outbox).
