# P2-15 — Admin UI đơn hàng

- **Tầng A.** Lát cắt quản trị có lệnh ghi tiền, thay đổi giữ/xuất/nhập tồn, xử lý PII và kiểm quyền theo thao tác.
- **BASE được duyệt.** `89a90c3621160bf23ce7fe4ded62655d25cb5987` sau PR #64 (tích hợp từ `8dbc23a01b9404301e83dbf5223ffb6d541949d5` sau PR #63), nhánh `feature/p2-15-admin-orders-ui`, worktree `D:/tra-hien-p2-15`.
- **Phạm vi.** Danh sách, tạo nhanh, chi tiết và xử lý đơn, thanh toán/hoàn tiền, vận đơn/in phiếu, đổi trả/thay thế, chờ chuyển khoản và đối soát COD. `O6a=A` giữ gia hạn thanh toán ở P3-03. Dashboard thuộc P2-16.

## Readiness và các quyết định

Full G1 ngày 30/11/2026 được thực hiện tại `4f6065f8576fc8f11f95d3b9fb400d456f6d1080`, cây `docs/spec` `7e982c98ce17157935bd7627efe7f85403ea238d`. Đối chiếu trên BASE của P2-15 cho thấy ba tệp thay đổi. PR #60 đổi `05-api.md` cho reorder, audit theo đơn và tìm kiếm riêng tư. PR #61 đổi `00-README.md`, `04-business-rules.md`, `05-api.md` cho đổi trả. Dùng lại bằng chứng Full G1 cùng Design Spike P2-15 ngày 02/12/2026 và rà lại đúng các đoạn đặc tả, quyền, DTO và operation chịu tác động. Tất cả phụ thuộc P2-05 đến P2-10 đã vào BASE qua PR #46, #55, #52, #54, #58 và #61. P2-14 qua PR #56 cung cấp các mẫu Admin CRM và client tìm khách.

- **OWNER_APPROVED.** `O6a=A`, G11 và backfill của P2-06. `O1=A`, `O2=A`, `O3a=C` và `O3b` phương án 3 cho thanh toán, hoàn tiền và COD. G04/G29 và G30 giữ luồng trả hàng hai bước và tồn kho theo từng lần gửi. [ADR Phase 2](../decisions/ADR-P2-01-phase2-contracts.md)
- **OWNER_APPROVED.** A+B+C ngày 02/12/2026 cho reorder `201` và `Location` ổn định khi replay, audit đúng đơn có quyền kép, tìm đơn và khách qua POST có CSRF. [PR #60](https://github.com/jimthanhnobi/tra-hien/pull/60)
- **OWNER_APPROVED.** G27/B1–B4, D1=A1, D2=A, D3=A ngày 30/11/2026 quản lý lý do, bằng chứng, ngoại lệ owner, chốt 0 ₫, nhận hàng gốc và hàng thay thế. [P2-10](p2-10-implementation.md)

## Truy vết

| Đặc tả | Mã, hành vi và kiểm thử |
| --- | --- |
| FR-ORD-01, NFR-04 | `orders-screen.tsx` và `orders-api.ts` tách tìm kiếm POST và lọc có cấu trúc GET. Nhập từ khóa trong bộ nhớ, tìm đơn hoặc khách bằng JSON body. Desktop dùng `DataTable`, điện thoại dùng danh sách đọc theo từng đơn. Ca Playwright kiểm status, phân trang, xem vận đơn theo yêu cầu và từ khóa vắng mặt trong URL/storage. |
| FR-ORD-03, BR-ORD-04/09, BR-PRC-01/06/07, NFR-03, AC-P2-06 | `create-order.tsx`, `customer-lookup.tsx` và `order-editor.tsx` dùng hợp đồng tìm khách riêng tư, tạo khách trong đơn, chọn biến thể bằng `catalog.read`, địa giới và giá VND nguyên. Kiểm mobile, khách mới/cũ, key khi mất phản hồi, lỗi giảm giá, quyền backfill và giữ nháp. |
| FR-ORD-02/04/05, BR-ORD-01/02/03/08, NFR-03/04, AC-P2-05 | `order-detail.tsx` dùng `rowVersion` cho sửa, xác nhận và hủy. Thân PATCH phân biệt giữ nguyên, tính lại hay sửa phí giao hàng. Sửa có thao tác tải phiên bản mới trước khi gửi lại. Reorder kiểm cả `201` và `Location` khớp ID trả về. Nhật ký chỉ truy vấn theo đơn sau khi mở mục tương ứng và có `orders.read` cùng `audit.read`. |
| FR-PAY-01–05, BR-PAY-02/05–07, AC-P2-07 | `order-payments.tsx` và `settlements.tsx` dùng sổ tiền từ server, quyền void owner, các loại hoàn tiền và lô cùng hãng. Ca Playwright kiểm mất phản hồi, body/key giữ nguyên, nút ghi tiền và số gross, phí, net trả từ server. |
| FR-ORD-07, FR-SHP-02/03, BR-ORD-12, BR-SHP-02–05 | `order-shipments.tsx` dùng vận đơn thủ công và lịch sử server. Đường dẫn phiếu in cùng origin dùng tùy chọn `hidePrices`. Ca Playwright kiểm sửa mã, giao thất bại và xác nhận hàng về. |
| DEC-12, FR-RET-01–03, BR-RET-01–04, BR-PAY-07, G27/G30 | `order-returns.tsx` dùng tám operation P2-10, luồng xuất/nhập kho của P2-08/10 và thao tác hoàn dương của P2-07. Chốt 0 ₫ dùng route riêng với quyền kép. Bằng chứng riêng tư tải theo URL giới hạn, xem trong Admin bằng blob cục bộ và thu hồi khi đóng. Ca Playwright kiểm payload, CSRF, duyệt, từ chối, nhập hàng, hoàn dương, chốt 0 ₫ và gửi hàng thay thế. |

## Tích hợp và toàn vẹn

- Các lệnh dùng `AdminApi`, AdminCookie, same-origin và CSRF của runtime chung. Backend sở hữu kiểm quyền, trạng thái, giới hạn tồn kho, giá, điều kiện hoàn tiền và giao dịch. Các giá trị tạm tính ghi rõ tính chất trước khi gửi.
- Với các route `[idem]`, mỗi lần xác nhận tạo một key và giữ nguyên key, đường dẫn, payload khi kết quả chưa rõ. Lỗi từ chối có kết quả rõ ràng cho phép chỉnh bản nháp. Lệnh thất bại sau khi mất kết nối và nằm ngoài `[idem]` yêu cầu tải dữ liệu để đối chiếu trước khi thao tác lại. Tạo phiếu đổi trả dùng idempotency theo phê duyệt F3. Sau mất phản hồi, client giữ nguyên request và key, rồi làm mới dữ liệu đơn và phiếu từ server.
- Bảng danh sách chỉ tải trạng thái vận đơn khi mở hàng tương ứng vì DTO danh sách cung cấp trạng thái đơn và trạng thái tiền. Lọc, xóa dữ liệu phiên và làm mới truy vấn tái dùng Query Client của Admin. Tìm kiếm có PII và nháp chỉ ở bộ nhớ của phiên hiện hành.
- Tích hợp PR #62 qua ref phục hồi riêng của Workflow V2, kế thừa hợp đồng hạ tầng P3-10 và API public settings. P3-06 và P3-07 thực hiện trên worktree riêng. Phần vận hành hạ tầng và public return policy giữ quyền sở hữu theo roadmap.

## Tài sản, kiểm chứng và phục hồi

Mã mới nằm tại `apps/admin/src/app/orders/`, `apps/admin/src/components/orders/` và các mô-đun Orders trong `apps/admin/src/lib/`. Dùng điểm tích hợp `AdminScreen` và các quy tắc CSS giới hạn trong màn hình đơn hàng. Các ca Node kiểm VND nguyên, thời điểm, phân loại kết quả chưa rõ và URL bằng chứng. Ca Playwright nằm ở [orders.spec.ts](../../apps/admin/tests/browser/orders.spec.ts) và fixture tổng hợp đi kèm. Không có migration hoặc thay đổi grants. Riêng remediation F3 bổ sung idempotency cho thao tác tạo phiếu đổi trả và sinh lại hợp đồng API. Khi quay lui bản Admin, giữ và đối chiếu các đơn, khoản thu, hoàn tiền và chứng từ đã ghi qua API.

Kiểm tra tập trung trước freeze qua Playwright xác nhận hai ca danh sách đi từ Tổng quan và đổi trả có tải, xem ảnh hợp lệ rồi hoàn dương. Lượt này dùng dữ liệu tổng hợp.

Kiểm chứng candidate dùng `./scripts/verify-linux.ps1 -Mode full -Manifest artifacts/p2-15/candidate.manifest -LockWaitSeconds 300`. Kết quả manifest-bound lưu trong Dynamic Task Status và log verifier. Chạy Playwright với fixture tổng hợp, không chạm dữ liệu shop. Kết nối R2 thật, triển khai và đối chiếu nghiệp vụ nhiều kỳ thuộc mốc vận hành riêng.

## Remediation F1–F8

Đã đối chiếu Full G1 và Design Spike trước đó. PR #62 giữ nguyên cây đặc tả và lớp hợp đồng đổi trả. Scoped G2 rà điều kiện cấp quyền, tính nguyên tử và hợp đồng phát lại của phần bổ sung F3 được Owner duyệt cho §4.4. Hợp đồng của thao tác GET giữ nguyên. Với POST, bắt buộc UUID, trả HTTP 201 và Location cùng ID gốc trong 48 giờ, và trả 409 khi fingerprint khác.

F3 dùng `orders.admin.returns.create.v1` với AdminCookie và định danh nhân viên. Kiểm Ready, returns.write và CSRF ở pipeline, kiểm Owner có điều kiện trước filter idempotency. Filter giữ receipt và kết quả nghiệp vụ trong cùng đơn vị công việc EF. Giữ thứ tự khóa idempotency → cấp mã ngày → đơn. Receipt giới hạn trong chín trường `ReturnSummary` với giá trị được kiểm tra. Location lấy từ UUID đã kiểm tra. Giới hạn request 64 KiB của cơ chế idempotency dùng chung áp dụng cho thao tác tạo phiếu. So sánh OpenAPI theo cấu trúc giữ đủ 152 thao tác và chỉ thay metadata của POST tạo phiếu.

| Finding | Kiểm chứng hồi quy |
| --- | --- |
| F1 | So sánh từng trường, cặp địa giới và từng variant giữa bản gốc, nháp và bản mới. Chromium đổi độc lập, giữ dòng từ nhân viên khác thêm/xóa, và yêu cầu chọn lại khi có 409 lần hai. |
| F2 | Giữ lần gửi tạo đơn trong runtime theo nhân viên và thao tác. Chromium rời trang rồi gửi lại cùng request, reload chỉ còn dấu đối chiếu trong phiên. |
| F3 | Browser giữ lần gửi tạo phiếu khi đổi trang và có phiếu tương tự. PostgreSQL 17 kiểm header, replay đồng thời, fingerprint, actor, quyền, CSRF, 48 giờ, rollback sát commit và mất phản hồi sau commit. |
| F4 | Thu tiền thành công làm mới sổ và xóa dữ liệu giao dịch vừa gửi. Kiểm đổi phương thức với số tiền trống. |
| F5 | Sau 409 có kết quả xác định, tải lại khoản còn phù hợp theo hãng, bỏ ID hết điều kiện, giữ phí và tham chiếu. Kiểm lô 100 khoản giảm còn 99 và chỉ gửi sau khi xác nhận lại. |
| F6 | Kiểm riêng xác nhận đơn web chuyển khoản và tạo lại đơn lịch sử đã giao. |
| F7 | Tái dùng cache chi tiết 20 giây khi mở vận đơn nhiều lần. Làm mới dữ liệu sau lệnh ghi. Kiểm số request Chromium. |
| F8 | Khi focus vào trường nhập, nút tạo đơn về vị trí thường để tránh che nội dung. Kiểm ở 360 px và 390 px. |

Ở candidate vòng 1, payload và UUID idempotency của tạo đơn/tạo phiếu chỉ nằm trong bộ nhớ của runtime. Dấu trong session storage chỉ ghi rằng có một thao tác cần đối chiếu, theo nhân viên và thao tác. Sau reload, logout, thay đổi quyền hoặc hết hạn gửi lại, người dùng phải đối chiếu kết quả trước khi tạo yêu cầu mới. Đóng tab có thể mất dấu phiên. Các tab hoặc thiết bị độc lập không dùng chung lần gửi. Sau thành công, trạng thái nghiệp vụ lấy lại từ API hiện tại, kể cả khi replay trả trạng thái cũ.

Trước freeze, Playwright Orders đạt 20 ca. Mười ca hồi quy F1–F8 thất bại khi chạy trên cây ứng viên cũ. Ca tích hợp F3 trên backend chưa sửa nhận HTTP 201 khi thiếu key, trong khi hợp đồng yêu cầu HTTP 400. Bằng chứng chạy lại và handoff G4 độc lập lưu trong `artifacts/p2-15/`. Lượt sinh API cuối đạt và đã ghi lại cả OpenAPI và TypeScript.

## Remediation vòng 2 — F2, F3 và N1–N5

Owner phê duyệt hai amendment sau G2 có mục tiêu. Hợp đồng `GET admin/auth/csrf` thêm `actorId` nullable từ cùng principal AdminCookie cấp token. Client Orders ràng buộc actor khi tạo client và kiểm actor trong phản hồi chứa token. Token chỉ thuộc một request. Đổi cookie trước khi cấp token chặn dispatch. Đổi cookie sau khi cấp token bị antiforgery chặn trước handler. Anonymous, login, onboarding, TOTP và logout tiếp tục dùng hợp đồng CSRF chung. Kiểm thử HTTP xác nhận danh tính ở lần cấp token, đọc đồng thời và từ chối token cấp trước khi đổi cookie trong cùng cookie jar.

Cơ chế `OrderAttempts` dùng chung cho tạo đơn, tạo phiếu, ghi thu, hoàn tiền, reorder, COD và sự kiện vận đơn. Mỗi lần gửi lưu trước một dấu gồm nonce riêng và khóa theo actor, thao tác và tài nguyên. Web Locks bao quanh việc kiểm, ghi dấu và gửi, còn sự kiện storage đồng bộ các tab cùng origin. Khi thiếu khóa hoặc lưu trữ, lệnh ghi bị chặn. Payload và UUID idempotency chỉ ở bộ nhớ. Thành công chỉ xóa dấu của chính yêu cầu khi màn hình tiếp nhận kết quả, sau đó lấy trạng thái nghiệp vụ từ API hiện tại. Từ chối lần đầu có kết quả xác định cho phép sửa và gửi mới. Lỗi khi replay giữ dấu. Hạn replay 48 giờ được kiểm cả sau khi nhận CSRF, trước khi gửi mutation. Sau reload, logout hoặc mất payload, nhân viên tải dữ liệu hiện tại và xác nhận kết quả đã đối chiếu với chủ shop trước khi kết thúc dấu. Cùng cơ chế chặn sự kiện mất phản hồi và không cung cấp nút replay cho sự kiện. Lịch sử và kết quả đối chiếu là căn cứ để ghi tiếp, kể cả lặp có chủ đích `in_transit`.

PATCH vận đơn bắt buộc `rowVersion` riêng từ `xmin`; `orderRowVersion` giữ vai trò hiện có. DTO dùng chung cung cấp phiên bản ở chi tiết đơn, phản hồi tạo/sửa/ghi sự kiện và `ReplacementShipmentCreated.shipment`. Tham chiếu tối thiểu trong `ReturnDetail.shipments` vẫn có ID và trạng thái. Dưới thứ tự khóa đơn → vận đơn, handler trả `409` trước khi thay đổi hoặc audit nếu phiên bản cũ. EF lấy `xmin` từ truy vấn khóa, projection và giá trị PostgreSQL trả về sau ghi. Ghi sự kiện cùng trạng thái vẫn cập nhật phiên bản của vận đơn. UI chỉ gửi trường đã sửa, phân biệt bỏ qua và `null`, giữ sửa đổi độc lập và yêu cầu chọn rõ ràng khi cùng trường xung đột. Kiểm thử PostgreSQL có hai PATCH chờ cùng khóa, một lần ghi và audit, cùng một lần `409`. Kiểm thử vận đơn thay thế dùng chính phiên bản trả về khi tạo.

OpenAPI và TypeScript được sinh qua verifier, vẫn đủ 152 operation. Delta so với bản trước vòng 2 gồm `CsrfResponse`, `PatchShipmentRequest` và `ShipmentDetailView`. EF model snapshot được đồng bộ cho system column `xmin`, công cụ EF xác nhận không có model change chờ migration. Không có migration hoặc thay đổi grants. Endpoint và bộ test PostgreSQL idempotency F3 giữ đúng nội dung đã được review. Bảo đảm phối hợp và dấu đối chiếu giới hạn trong cùng origin và hồ sơ trình duyệt còn giữ storage. Thiết bị khác, hồ sơ khác hoặc thao tác xóa storage nằm ngoài cơ chế này.

## Tích hợp BASE sau P3-06

PR #63 đưa chín tệp P3-06 vào BASE. Đã đối chiếu BR-PLT-02/03 và chuyển trạng thái giao hàng với hợp đồng Orders. P3-06 vẫn gửi từ composite outbox, đọc vận đơn gốc khi gửi email và giữ mốc bật gửi, quy tắc hash người nhận và ngân sách retry đã duyệt. Sau khi tích hợp, cả 46 mục trước đó khớp blob và mode trước khi cập nhật hồ sơ này và các caller kiểm thử.

Hai caller trong bộ kiểm thử Notifications được cập nhật theo hợp đồng đã duyệt. Ca vận đơn thay thế gửi key idempotency khi tạo phiếu đổi trả theo F3. Ca tracking truyền phiên bản trả về từ lần tạo hoặc PATCH gần nhất theo N4, rồi tiếp tục kiểm email đọc mã tại lúc gửi và PATCH không tạo thêm email. Các assertion nghiệp vụ giữ nguyên. Không có delta production, OpenAPI, migration hoặc grants phát sinh do tích hợp. Hợp đồng CSRF của N1 và toàn bộ cơ chế phục hồi Orders vòng 2 vẫn được kế thừa từ candidate trước tích hợp.

## Điều chỉnh kiểm thử sau lượt xác minh PostgreSQL

Fixture ca hai PATCH cạnh tranh dùng mã catalog chỉ gồm ký tự hợp lệ. Kiểm thử migration P2-07 vẫn đối chiếu mô hình lịch sử với mô hình thiết kế hiện hành. Chênh lệch duy nhất được chấp nhận là ánh xạ cột hệ thống `sales.shipments.xmin` kiểu `xid`. Bộ sinh SQL PostgreSQL phải trả đúng không lệnh SQL cho chênh lệch đó. Kiểm tra model snapshot, các assertion về migration refunds và kiểm tra PostgreSQL catalog được giữ nguyên. Hai điều chỉnh này chỉ áp dụng cho kiểm thử.

## Remediation P1 tại ranh giới idempotency

Owner duyệt amendment §5.3 của kiến trúc và quy ước idempotency, Problem Details của API. G4 ghi nhận cùng một lần ghi thu có thể phát sinh khoản thứ hai khi request mất phản hồi được gửi lại trước hạn nhưng đến lượt kiểm receipt sau hạn. Filter dùng chung giữ thứ tự xác thực, kiểm quyền và CSRF trước khi phát lại. Với `Idempotency-Mode: replay-only`, filter lấy cùng advisory lock, đọc thời điểm sau khi lấy khóa và chỉ trả nội dung, status và Location gốc của receipt khớp còn hạn. Đúng mốc 48 giờ vẫn còn hạn. Receipt thiếu hoặc cũ hơn mốc trả `409 idempotency_reconciliation_required`, không ghi nghiệp vụ, không tạo reservation và không gia hạn receipt. Fingerprint khác trên receipt còn hạn vẫn trả `409 idempotency_key_reused`. Header sai, rỗng hoặc trùng trả `400 validation_failed`. Header không đi vào fingerprint. Client bỏ header vẫn dùng cơ chế ban đầu với cùng giao dịch nguyên tử và allowlist response.

Sáu luồng Orders gửi mode ở mọi lần thử lại cùng key và payload. Khi server yêu cầu đối chiếu, UI giữ dấu, chặn thử lại và yêu cầu tải dữ liệu hiện tại cùng xác nhận thủ công để kết thúc dấu. Web Locks, CSRF theo actor và quy tắc lưu trữ tiếp tục áp dụng. Việc kiểm hạn ở trình duyệt hỗ trợ luồng UX. Điều kiện phát lại phụ thuộc vào receipt và đồng hồ phía API.

Ca Chromium reorder kiểm riêng lần gửi đầu bỏ mode và lần thử lại gửi `replay-only`. Assertion vẫn so sánh toàn bộ request còn lại, gồm method, endpoint của đơn gốc, query, CSRF, key và payload. Ca này và cả 36 ca Chromium Orders, gồm ca đối chiếu khoản thu khi receipt hết hạn, đã đạt trước khi đóng băng.

Ca HTTP ghi thu tiền mặt dùng PostgreSQL 17, ngắt phản hồi sau commit và xác nhận request phát lại đang đợi khóa bằng `pg_blocking_pids` trước khi đưa đồng hồ qua hạn. Kiểm thử phân biệt một giây trước hạn, đúng hạn, sau hạn và sau purge. Các phép đếm payment, audit, outbox và receipt kiểm việc giữ nguyên trạng thái khi không thể phát lại. Bộ kiểm thử chung bao phủ rollback, đồng thời với lần gửi gốc, đúng bytes và Location, khác fingerprint, cô lập actor, quyền, CSRF, mode sai và caller không gửi mode. Chromium quy định header ở cả sáu luồng, dấu lưu qua reload và hành vi đối chiếu sau 409. Trạng thái chạy được ghi ở handoff và nhật ký verifier.

Mốc đo audit cho các lần phát lại được lấy sau bước đăng nhập lại của fixture. Fixture vẫn kiểm payment, outbox và receipt giữ nguyên qua bước đăng nhập, rồi so sánh cả bốn bộ đếm qua các lần phát lại. Ca header rỗng đặt giá trị trực tiếp vào request của TestServer để giữ nguyên header khi đi qua pipeline. Lượt kiểm thử PostgreSQL tập trung đạt 56 ca sau hai điều chỉnh này.

OpenAPI và TypeScript sử dụng công cụ sinh API chính thức. So sánh theo cấu trúc giữ đủ 152 operation và giữ nguyên schema. Delta gồm header tùy chọn và mã lỗi trong mô tả 409 của bảy POST hiện có cho tạo đơn, reorder, ghi thu, hoàn tiền, đối soát COD, tạo phiếu đổi trả và xác nhận phiếu nhập. Amendment này không thêm migration, grant, cột hay endpoint. Khi chuyển phiên bản, cần dùng API hỗ trợ mode trước khi phát hành Admin gửi mode. API cũ bỏ qua header nên bản Admin mới không được ghép với API cũ.

## Tích hợp BASE sau P3-07

PR #64 đưa 54 tệp P3-07 (Content CMS, 28 operation Content, migration thứ 10 cùng năm bảng `content.*` và cột `cover_alt`, `EditorialSession`, kiểm tra media public inline, Problem Details cho JSON lỗi định dạng, cache redirect đơn đồng hồ và `PreContentRelationalModelTests`) vào BASE `89a90c3621160bf23ce7fe4ded62655d25cb5987`. Tích hợp thực hiện qua `scripts/task-integrate.ps1` sau khi chụp bản sao đầy đủ toàn bộ 53 mục candidate trước đó.

Ba xung đột gộp chung được xử lý bảo toàn đầy đủ cả P2-15 và P3-07:

- `apps/admin/src/components/admin-screen.tsx`: giữ đồng thời điều hướng, màn hình và thẻ khu vực làm việc của cả `OrdersScreen` (`/orders`) và `ContentScreen` (`/content`), cùng ghi chú khu vực sẵn sàng bao gồm cả đơn hàng và nội dung.
- `backend/tests/TeaPremium.IntegrationTests/OpenApiTests.cs`: giữ tổng 180 operation cùng toàn bộ assertion `ArticlePatch` và `/api/v1/store/redirects` của P3-07, đồng thời giữ đủ vòng kiểm tra `Idempotency-Mode: replay-only` và mô tả `409 idempotency_reconciliation_required` cho cả bảy POST đã duyệt của P2-15.
- `backend/tests/TeaPremium.IntegrationTests/RefundsMigrationTests.cs`: giữ kiểm tra catalog PostgreSQL theo `P207Head` của P3-07 và toàn bộ phép so sánh cấu trúc quan hệ đầy đủ của `PreContentRelationalModelTests`, chỉ bổ sung phạm vi cho phép hẹp cho đúng một `AddColumnOperation` cột hệ thống `sales.shipments.xmin` (`xid`) kèm khẳng định `IMigrationsSqlGenerator` sinh đúng không lệnh SQL và `Statements(approved) == Statements(actual)`. Kiểm thử phát hiện lệch lịch sử (`RejectsDriftInHistoricalColumnTypeAndCheckDefinition`) giữ nguyên.

`AppDbContextModelSnapshot.cs` tự gộp sạch, giữ đủ toàn bộ 10 migration và các bảng/cột P3-07 (gồm `cover_alt`) và chỉ thêm ánh xạ hệ thống `sales.shipments.xmin`; không có migration mới, không đổi lịch sử migration, không có thay đổi EF chờ migration và giữ nguyên ownership/grants. `packages/api-client/openapi.json` và `packages/api-client/src/generated/schema.ts` được sinh lại từ nguồn tích hợp qua `./scripts/verify-linux.ps1 -Mode api -WriteBack`, giữ đủ 180 operation (bảo toàn nguyên vẹn 28 operation và 26 schema P3-07) và chỉ giữ các delta đã duyệt của P2-15 trên bảy POST và ba schema (`CsrfResponse`, `PatchShipmentRequest`, `ShipmentDetailView`). Yêu cầu thứ tự triển khai API trước Admin giữ nguyên. Trạng thái manifest, kết quả verifier và G4 được ghi trong Dynamic Task Status và log kiểm chứng.
