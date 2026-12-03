## P3-10 — Hạ tầng production

- **Tier A.** Quyền PostgreSQL, dữ liệu backup, HTTPS và phát hành image.
- **Approved BASE & Context.** `807a65364ee9bef670d1d3a4f3b02084cc784020`, nhánh `feature/p3-10-production-infrastructure`, worktree `D:\tra-hien-p3-10`.
- **Readiness.** Dùng lại Full G1 `4f6065f8576fc8f11f95d3b9fb400d456f6d1080`, cây spec đã audit `7e982c98ce17157935bd7627efe7f85403ea238d`. Đối chiếu các delta đã merge xác nhận hợp đồng settings và hạ tầng P3-10 giữ nguyên. Design Spike dùng [G2 baseline](../architecture/conformance-review.md). P0-09 settings, Closure #1 quyền DB và P1-14 catalog đã merge. P2-10 đã merge qua PR #61. Workflow V2.1 vẫn ở candidate riêng.
- **OWNER_APPROVED.** Ngoại lệ làm P3-10 trước khi đóng P2 chỉ áp dụng với hạ tầng disposable và dữ liệu giả. Owner duyệt Phương án 1 để triển khai GET công khai `/api/v1/store/settings` trong phiên này. Các điều kiện vận hành G24 và Q1–Q8 vẫn mở tại mốc xác minh tương ứng. B01 tiếp tục áp dụng trước dữ liệu thật hay go-live.

### Phạm vi và traceability

| Nguồn | Hiện thực và bằng chứng |
|---|---|
| [API §2](../spec/05-api.md), [DB §5](../spec/03-database.md), BR-SHP-01, Q1 | `PublicSettings` dùng DTO typed, đọc đúng danh sách khóa trong một truy vấn. Thay đổi từ Admin qua validation P0-09 và áp dụng cho lần đọc ẩn danh kế tiếp. Integration test kiểm mặc định, update, freeship null và trường nội bộ. `OpenApiTests` kiểm schema và inventory operation. OpenAPI và TS sinh từ API thật qua verifier. |
| [Kiến trúc §5.9](../spec/02-architecture.md), [DB §8](../spec/03-database.md), NFR-06/07/08, DEC-01/15/16/30 | API live và ready nội bộ. Caddy đưa shop ready qua HTTPS tới API. App ready khi kết nối được và các migration do image biết đã áp. API chạy bằng tp_app. Compose chỉ publish Caddy. Migration bundle qua preflight với tp_owner. |
| [Hạ tầng §§5–7](../spec/06-infrastructure.md), NFR-04/05/08/12, DEC-19/30 | Backup streaming pg_dump và age bằng tp_readonly, SHA-256 ciphertext, kiểm checksum và restore vào PG17 cô lập. So sánh count đơn/khách và tổng tồn. Deploy script backup rồi migrate, chờ health/smoke, quay lại bộ image trước khi app thất bại. |
| [Hạ tầng §§7–11](../spec/06-infrastructure.md), B01, DEC-21/29, G24, Q1–Q8 | Hai workflow chuẩn bị image theo SHA và xác minh release. Drill local dùng CA, PFX và mật khẩu dùng một lần. SITE_INDEXABLE=false và noindex header. [Runbook](../operations/p3-10-infrastructure.md) lưu cổng vận hành cho môi trường thật. |

### Thiết kế và tài sản

- API trả `site` với chín field công khai được chỉ định, `paymentMethodsEnabled`, `shippingFlatFeeVnd`, `shippingFreeThresholdVnd`. Chỉ dữ liệu ghi bằng các validation hiện tại và giá trị mặc định P0-09 được dùng trong contract thông thường. Field website chưa cấu hình trả null. Cache-Control no-store.
- Probe API không mở thông tin lỗi DB hoặc migration ra mạng. Liveness kiểm tiến trình. Readiness được giới hạn thời gian, không tự migrate hoặc phụ thuộc seed nghiệp vụ. Health của hai app Next chỉ kiểm tiến trình phục vụ HTTP. Probe PostgreSQL đăng nhập qua TCP vào DB ứng dụng bằng tp_app, nên kiểm được cả provisioning và khả năng kết nối.
- Dockerfile release, Compose chính và restore, Caddy và script dưới `infra/` dùng chung SQL provisioning hiện hữu. App chạy trên mạng DB riêng và backup egress tách riêng. Worker backup có quyền đọc dữ liệu nhạy cảm, chỉ nhận credential trong job được ủy quyền. Khóa giải mã đặt ngoài môi trường backup.
- Workflow release riêng giữ nguyên các tên job CI bắt buộc. Workflow deploy chuẩn bị và kiểm tra metadata phát hành. Quyền thao tác deployment thật thuộc Owner/operator.
- **Migration / Recovery.** Không thêm migration hoặc thay đổi grants. Chạy bundle của phiên bản release bằng tp_owner trước khi thay image. Rollback image dùng khi schema tương thích, giữ DB tại chỗ. Sau dữ liệu thật xử lý schema bằng roll-forward. Diễn tập restore vào DB mới trước khi xin quyết định cutover.

### Kiểm chứng và giới hạn

- `./scripts/verify-linux.ps1 -Mode api -WriteBack` đã sinh contract từ API Linux. Kiểm thử cuối `FULL_ALL` gắn manifest có bằng chứng tại báo cáo bàn giao.
- Kiểm tra trước freeze xác nhận Caddyfile hợp lệ và hai Compose qua config validation. Release API chạy non-root trả live 200 / ready 503 khi không cấu hình DB, và Caddy HTTPS chuyển tiếp readiness 503, mở trang Store/Admin và chặn API trái origin theo spec. Đã build cả năm release image.
- VERIFIED: `infra/release/local-drill.ps1 -LockWaitSeconds 180` trả exit 0. Readiness qua Caddy trả 503 trước migration và khi dừng DB, rồi trả 200 sau migrate và khởi động lại DB. Liveness vẫn trả 200. Smoke HTTPS qua đủ route, gồm settings công khai và kiểm tra tách origin. Migration chạy lại không áp thêm. age và SHA-256 bảo vệ archive từ tp_readonly. Restore từ archive bị sửa trả lỗi, restore bản đúng vào PG17 cô lập giữ 0 đơn, 1 khách và tổng tồn 0, với bản ghi giả đọc được bằng tp_app. Candidate image cố ý lỗi được quay về bản đã chạy tốt, DB nguồn giữ bản ghi. Log `artifacts/p3-10/local-drill-resumed.log` và log Docker build nằm ngoài manifest.
- Dữ liệu giả và môi trường disposable chỉ kiểm hành vi kỹ thuật cục bộ. Uptime/Telegram, nhà cung cấp S3/R2/SMTP, capacity, RPO/RTO trên dữ liệu thực, HTTPS công khai, IAM thật theo B01, pháp lý và CI trên SHA publish cần bằng chứng riêng.

### Khắc phục bốn finding P1 từ G4

Owner duyệt phạm vi F1–F4 trên cùng worktree. Base ban đầu là `679a048c653621495a42b411aeff55f9471d8b44`. Tích hợp PR #60 lên base `5011ed1466ec3ad1cddbca5d76a2eac01e1e5a46` theo Workflow V2. PR #60 sửa API audit/reorder/search của Admin. Giữ middleware và các assertion của PR #60, kết hợp inventory 144 operation và sinh lại contract. Workflow V2.1 được hoãn theo Option C. Snapshot, manifest, log và chỉ thị remediation của bản G4 trước nằm trong `artifacts/p3-10/g4-28891d91/`.

| Finding | Hành vi và bằng chứng |
|---|---|
| F1 · DEC-30, NFR-07/08 | Interceptor kiểm `current_user` và `session_user` trên kết nối EF runtime production, đóng kết nối nếu nhận sai role. Periodic job kiểm trên chính session trước advisory lock và dùng kết nối reset khi trả pool ở production. Giữ hành vi pool ngoài production để kiểm ca dọn advisory lock thật. Bundle vẫn dùng preflight `tp_owner`, backup và truy vấn schema dùng `tp_readonly`. Test PostgreSQL và drill chạy các role sai qua readiness và API settings. |
| F2 · B01, DEC-29, NFR-07 | Giữ application name và kho key ring trong DB. Rotation lấy giờ qua IClock. ASP.NET Core bảo vệ khóa mới bằng PFX hiện hành và dùng các PFX giữ lại để giải mã. Preflight mở từng khóa bằng encryptor thật, readiness và API từ chối nếu key ring không đọc được. Test cookie Admin, CSRF, payload dùng khóa mới, thiếu/sai PFX cũ, cùng preflight trên DB restore của drill. |
| F3 · NFR-05/08, hạ tầng §7 | Release metadata theo SHA, run CI, digest và fingerprint migration. Ledger cập nhật nguyên tử sau smoke và giữ bản previous. So sánh fingerprint lịch sử và schema sống trước migration. Rollback tự động chỉ áp dụng cho hai bộ image có cùng fingerprint nguồn migration và tập migration dự kiến. Test bootstrap DB mới, metadata và digest sai, schema drift, đổi tag, lỗi pull/backup/migrate và image lỗi. |
| F4 · NFR-04/07 | Bổ sung ignore đệ quy cho file cấu hình nhạy cảm, PFX, khóa, backup và thư mục vận hành. Docker COPY probe với canary tại gốc và nhiều cấp của backend, web, package và infra. Giữ `infra/.env.example`. Năm image dùng cùng build context đã kiểm. |

Kiểm chứng trước freeze ghi nhận sáu ca PostgreSQL remediation đã qua, OpenAPI/TS sinh lại trong verifier khớp worktree và shell control-flow qua ba lỗi có chủ đích. Drill tiền kiểm chạy từ DB rỗng đã qua cả health/role, dữ liệu bảo vệ A/B, backup/restore và quay lui digest. Lượt build và drill cuối trên candidate đóng băng ghi kết quả và danh tính image trong `artifacts/p3-10/`. `FULL_ALL` và trạng thái review mới lưu tại báo cáo bàn giao.

Rollback giữ nguyên schema và dữ liệu nguồn trong phạm vi diễn tập local. Release có thay đổi schema cần quy trình recovery riêng được duyệt. Quay lui theo digest trên GHCR, G24, Q1–Q8, B01 và nghiệm thu môi trường thật vẫn cần bước vận hành độc lập.

### Tích hợp P2-10 sau PR #61

Owner duyệt tích hợp candidate từ `5011ed1466ec3ad1cddbca5d76a2eac01e1e5a46` lên base nêu trên bằng `scripts/task-integrate.ps1` theo Workflow V2. Bản sao 44 tệp và bằng chứng remediation trước tích hợp được giữ dưới `artifacts/p3-10/pre-integration/18545aca-after-pr61/`. Spec trên base mới có cây `f17aeaf65645fad653bfd689f198eee75e7947df`. Các sửa đổi DEC-12, BR-RET và API đổi trả giữ nguyên theo P2-10.

`Program.cs` giữ `MapReturns()`, middleware Admin search, wiring readiness và key ring. DI của Orders giữ các registration P2-10 theo base. `OpenApiTests` kết hợp assertion P2-10 về route đổi trả, CSRF, body và schema thay thế với assertion P3-10 về settings và health. Inventory kỳ vọng gồm 151 operation của base và một GET settings. OpenAPI và TypeScript sinh lại qua verifier. P3-10 giữ rotation theo `IClock`, xử lý connection pool của periodic job và các biện pháp F1–F4. Candidate không thêm migration. Kết quả kiểm tra cây Git, FULL_ALL và drill trên năm release image của candidate tích hợp được ghi tại báo cáo bàn giao.
