# P3-10 — Hạ tầng và diễn tập phục hồi

## Chạy trên máy local

Dùng Docker Desktop ở chế độ Linux, PowerShell 7 và Git for Windows. Từ gốc worktree chạy các lệnh sau.

```powershell
./infra/release/build-local.ps1
./infra/release/local-drill.ps1 -LockWaitSeconds 180
```

Build tạo bản sao tạm của candidate, thử COPY với canary giả ở nhiều cấp rồi build năm image trong cùng context (mặc định truyền `-MediaPublicBaseUrl https://media.localhost` khớp `local-drill.ps1` vào build-arg `MEDIA_PUBLIC_BASE_URL` cho riêng image `store`; `admin` không cần biến này). Script xóa context tạm chứa canary. Kiểm luồng dừng sớm có thể chạy trong container PostgreSQL không mạng bằng `sh /repo/release/test-deploy.sh` khi mount `infra/` vào `/repo` chỉ đọc.

Drill tạo hai project Compose riêng, volume mới, cổng loopback, CA local, hai PFX và khóa age dùng một lần. Script giữ host PG lock và dọn container/volume do lượt chạy tạo. Thư mục ignored `artifacts/p3-10/drill-*` chứa log và vật liệu thử nghiệm cần bảo quản theo quyền user. Các release local chỉ dùng digest từ Docker Desktop cho thử nghiệm và ghi mã CI local.

Lượt kiểm tra gồm migration bằng owner và chạy lại, health khi DB ngừng/phục hồi, chặn API khi role runtime sai, smoke HTTPS và noindex, giữ dữ liệu bảo vệ qua thay container và xoay chứng chỉ, backup thực, checksum xấu, restore cô lập và rollback theo digest. Luồng HTTP trên DB đúng role cần vượt preflight key ring và mỗi kết nối EF production tự kiểm `current_user`.

## Cấu hình môi trường

Compose chính tách mạng edge, DB và backup egress. Chỉ Caddy publish cổng. Postgres khởi tạo cluster bằng entrypoint chính thức rồi chạy server dưới user postgres. API, web, migrate, backup và Caddy chạy dưới user riêng không đặc quyền. Không mở endpoint liveness của API ra ngoài. Uptime probe gọi đúng `/health/ready` qua shop origin. Probe kiểm DB truy cập được bằng phiên đăng nhập tp_app, migration của image đang chạy đã áp dụng và mọi khóa Data Protection giữ lại đều mở được. Quy trình release kiểm tương thích của bộ image quay lui trước migration. Dữ liệu tham chiếu và tích hợp ngoài có kiểm tra vận hành riêng.

Đặt file cấu hình và secret ngoài checkout, ví dụ tại `/opt/teapremium`. Với deployment thật, thư mục cấu hình chỉ dành cho operator và file bí mật dùng mode 0600. Cấp quyền đọc riêng cho UID của workload đối với PFX hoặc identity được mount và quyền ghi cho UID Caddy trên thư mục state, UID của backup trên thư mục backup. Tiến trình local tự tạo toàn bộ giá trị thử nghiệm.

| Đầu vào | Nội dung |
|---|---|
| `TP_COMPOSE_ENV` | `TP_IMAGE_PREFIX`, `APP_VERSION`, `TP_CONFIG_DIR`, `TP_DATABASE`, `TP_IAM_CERT_DIR`, `TP_CADDY_TLS_FILE`, `TP_CADDY_SERVERS_FILE`, `TP_CADDY_SHOP_ROBOTS_FILE` (mặc định `./caddy/shop-robots.noindex.caddy`), `TP_CADDY_STATE_DIR`, `TP_BACKUP_DIR`, `TP_SHOP_HOST`, `TP_ADMIN_HOST`, và `TP_SITE_INDEXABLE` (mặc định `false`). Mặc định bind loopback và dùng subnet 172.30.0.0/24. |
| `.env.postgres` | `POSTGRES_PASSWORD` và ba giá trị `TP_OWNER_PASSWORD`, `TP_APP_PASSWORD`, `TP_READONLY_PASSWORD` khi provision cluster mới. PostgreSQL dùng DB bảo trì `postgres`, SQL chung tạo DB ứng dụng thuộc `tp_owner`. |
| `.env.api` | `ConnectionStrings__Default` với `tp_app`, danh sách ID chứng chỉ trước cần giữ, `REVALIDATE_SECRET`, và `STORE_INTERNAL_SECRET` (khớp `.env.store`). Email cho khách cần nhóm `SMTP_*` và `Notifications__CustomerEmailEnabledFromUtc` (giờ UTC kết thúc bằng `Z`), xem [production-deploy.md](production-deploy.md) mục 5. Chỉ thêm cấu hình dịch vụ ngoài đã được duyệt cho môi trường thật. |
| `.env.store` | Biến runtime storefront (`REVALIDATE_SECRET`, `STORE_INTERNAL_SECRET`, `GA4_MEASUREMENT_ID`, `MEDIA_PUBLIC_BASE_URL`, `MEDIA_UPLOAD_ORIGIN`). `MEDIA_UPLOAD_ORIGIN` phải trùng `MediaStorage__Endpoint` trong `.env.api`; thiếu thì trình duyệt chặn ảnh đánh giá của khách. Đổi xong chỉ cần khởi động lại `store`, không phải build lại. Bucket riêng của R2 cũng phải cho CORS `PUT` từ địa chỉ shop. Không commit secret thật; Caddy luôn strip header `X-Store-Internal-Secret` từ internet trên cả `api` và `store`. |
| `.env.migrate` | `PGPASSWORD` của `tp_owner`. Preflight SQL và EF bundle cùng dùng role này. |
| `.env.backup` | `PGPASSWORD` của `tp_readonly` và `AGE_RECIPIENT`. Khi đã duyệt đích lưu mới cấu hình `S3_BACKUP_URI`, `S3_ENDPOINT`, credential ghi có phạm vi bucket/prefix, và Telegram nếu có. Chỉ drill synthetic local đặt `TP_BACKUP_LOCAL_ONLY=1`. |
| `.env.restore-postgres`, `.env.restore` | Dùng project restore riêng với mật khẩu cluster tạm, cùng tên ba role và credential riêng. Khai báo `TP_RESTORE_DATABASE` có tiền tố `teapremium_restore_` và `TP_RESTORE_KEY_FILE` trên máy restore. |

Local dùng fragment TLS nội bộ và server block không tin header forwarded từ client. Khi Owner phê duyệt VPS/domain, cấp thư mục Caddy state bền vững và dùng fragment TLS bỏ `tls internal` để bật cấp chứng chỉ cho domain thật. Fragment servers cần khối `servers` với `trusted_proxies static` cho các dải IPv4/IPv6 Cloudflare đã xác minh, `client_ip_headers CF-Connecting-IP` và `trusted_proxies_strict`. Đặt Cloudflare Full (strict), firewall nhà cung cấp hoặc DOCKER-USER chỉ cho Cloudflare vào 80/443 và IP quản trị vào SSH, kiểm chặn truy cập trực tiếp origin. Pin digest Caddy và PostgreSQL trước môi trường thật.

Với volume DB có sẵn, entrypoint init không tự chạy lại. Theo quy trình hiện có, lấy backup, kiểm object owner/grants và chạy cùng SQL đã được Owner ủy quyền. Dừng khi phát hiện owner bất thường. Role backup chỉ cấp cho job backup. Điều tra dùng quyền riêng và dữ liệu đã che theo DEC-30.

## Data Protection và khôi phục

Mount thư mục secret chỉ đọc qua `TP_IAM_CERT_DIR`. Tệp `active.pfx` và `active.password` chứa vật liệu hiện hành. Mỗi chứng chỉ trước đó cần thư mục `previous/<id>/` chứa `certificate.pfx` và `password`. Khai báo đúng các ID cần giữ qua `Iam__PreviousKeyCertificates__0`, `Iam__PreviousKeyCertificates__1` và các chỉ số tiếp theo trong cấu hình API. Không đặt mật khẩu PFX trong biến môi trường. Cấp quyền đọc tệp cho UID runtime và giữ thư mục dưới quyền operator.

1. Đóng lưu lượng và backup với bộ release đã xác minh. Lưu ngoài VPS một bản sao an toàn của từng PFX và mật khẩu, tách quyền truy cập theo quy trình Owner. Ghi fingerprint chứng chỉ hiện hành và các chứng chỉ trước đó bên cạnh ID backup. Key ring thuộc `platform.data_protection_keys` trong DB, vì vậy bắt buộc giữ bộ chứng chỉ khớp từng archive được lưu.
2. Dừng API. Đưa chứng chỉ cũ vào `previous/<id>/`, khai báo ID và mount bộ hiện hành mới. Dùng ref API theo digest đã ghi trong trạng thái release.
3. Chạy `docker compose run --rm --no-deps api check-data-protection-keys`. Lệnh mở các khóa giữ lại qua Data Protection trên DB bằng `tp_app`. Nếu preflight lỗi, giữ lưu lượng đóng và khôi phục bộ chứng chỉ phù hợp. Không xóa hoặc tái tạo key ring.
4. Chạy `docker compose run --rm --no-deps api rotate-data-protection-key` để thêm khóa hiện hành được bảo vệ bằng chứng chỉ mới. Recreate API, kiểm readiness và kiểm phiên Admin cùng CSRF tạo từ trước và sau rotation. Sau khôi phục cô lập, chạy lại preflight bằng bộ chứng chỉ tương ứng và lặp các kiểm tra trước khi mở lưu lượng.
   Trên VPS cài bằng `setup-host.sh`, hai lệnh `docker compose run` ở bước 3 và 4 cần ref API đã ghi trong trạng thái release, vì `.env.compose` không chứa tag thật:

   ```bash
   sudo sh -c '. /etc/teapremium/release.env
   TP_API_IMAGE=$(sed -n "s/^api=//p" "$TP_RELEASE_STATE_DIR/known-good" | head -n 1) \
     docker compose --env-file "$TP_COMPOSE_ENV" -p "$COMPOSE_PROJECT_NAME" -f "$TP_APP_DIR/infra/compose.prod.yml" \
     run --rm --no-deps api check-data-protection-keys'
   ```
5. Chỉ bỏ chứng chỉ khỏi bộ runtime khi không còn khóa giữ lại cần chứng chỉ đó và các kiểm tra phục hồi thực tế đã qua. Giữ vật liệu ngoài VPS cho đến khi backup và dữ liệu bảo vệ phụ thuộc đã hết hạn theo chính sách được duyệt. Hết hạn khóa tạo mã mới vẫn có thể cần khóa cũ để đọc dữ liệu đã bảo vệ.

## Release, migration và rollback

Quy trình deploy hằng ngày, dựng VPS và xử lý sự cố nằm ở [production-deploy.md](production-deploy.md). Phần này mô tả các điều kiện mà script kiểm.

Workflow Release images chuẩn bị năm image theo SHA sau CI push-main thành công. Với image `store`, `infra/Dockerfile.release-web` yêu cầu build-arg `MEDIA_PUBLIC_BASE_URL` là URL `https://` hợp lệ (không khoảng trắng, wildcard `*`, userinfo, query hay fragment) để `next build` đóng băng `images.remotePatterns` vào standalone `server.js` mà không ghi `MEDIA_PUBLIC_BASE_URL` vào `ENV` của runtime image (`APP=admin` build bình thường không cần biến này). Trong `.github/workflows/release-images.yml` (cơ chế Option B), bước build đọc `inputs.media_public_base_url || vars.MEDIA_PUBLIC_BASE_URL`: khi biến rỗng, `workflow_dispatch` thoát lỗi fail-closed (`exit 1`), còn `workflow_run` ghi `::warning::` và bỏ qua bước build/push image `store` (tránh đẩy image có `/_next/image` hỏng lên GHCR trong khi 4 image `api`, `migrate`, `admin`, `backup` vẫn tiếp tục); khi biến khác rỗng nhưng sai định dạng HTTPS chặt thì cả hai trigger đều fail-closed (`exit 1`). Trước khi chạy Workflow Deploy production cho bản phát hành thật, Operator bắt buộc cấu hình GitHub Actions Repository Variable `MEDIA_PUBLIC_BASE_URL` trỏ tới domain Cloudflare R2 thật (`https://media.<domain>`), đẩy lại image `store` cho đúng SHA, và kiểm live `/_next/image` trả HTTP `200` trên ảnh R2 thật (`HOLD_FOR_OWNER_EXTERNAL_SIGN_OFF` / `NOT_RUN`). Lưu ý: `workflow_dispatch` trên `Release images` chỉ chạy kiểm build (dry-run, không push GHCR vì bước publish yêu cầu `github.event_name == 'workflow_run' && env.TP_BUILT_IMAGE != ''`); để đẩy image `store` lên GHCR sau khi đặt biến `vars.MEDIA_PUBLIC_BASE_URL`, Operator cần re-run lượt `workflow_run` của `Release images` cho đúng SHA `main` đó (hoặc push/merge commit mới lên `main`). Workflow Deploy production xác minh full CI dispatch trên đúng SHA (tự khởi chạy nếu chưa có), kiểm OCI revision, lấy ref theo digest của cả năm image và ghi vào `release.txt`. Giữ file và thư mục trạng thái release dưới quyền ghi riêng của operator trên host. Metadata chứa SHA, CI run, fingerprint source migration và danh sách migration dự kiến cùng các ref digest. Bước gửi `release.txt` lên VPS chờ Owner duyệt trên GitHub Environment `production`, đi qua Tailscale và một khóa SSH chỉ chạy được `infra/release/remote-release.sh`.

Cấu hình `COMPOSE_PROJECT_NAME`, `TP_COMPOSE_ENV`, `TP_RELEASE_REPOSITORY`, `TP_RELEASE_FILE`, `TP_RELEASE_STATE_DIR`, `TP_SHOP_URL` và `TP_ADMIN_URL`, rồi gọi `sh infra/release/deploy.sh`. Dùng một thư mục trạng thái cho mỗi project và một file Compose env. `remote-release.sh` trên VPS tự dọn lock sót khi đang giữ khóa host. Khi gọi trực tiếp `deploy.sh` mà tiến trình bị dừng cưỡng bức, xác minh tiến trình đã kết thúc trước khi dọn lock trong thư mục trạng thái.

Script kiểm bộ digest đã xác minh từ release trước, fingerprint lịch sử đã áp và fingerprint schema DB trước khi backup/migrate. Release chỉ được nối thêm migration mới vào sau danh sách đã áp dụng, theo quy ước migration additive ở [06-infrastructure.md](../spec/06-infrastructure.md) §7. Script so từng migration theo ID và SHA-256 nguồn, nên từ chối bản sửa, xóa, chèn hoặc thiếu migration đã chạy. Sau khi migrate, script ghi fingerprint mới cùng ID và SHA-256 nguồn của các migration đã áp dụng vào file `database` cạnh `known-good`. Danh sách này gồm cả migration của bản đã quay lui, nên sửa migration đó cũng bị từ chối. Khi migration dừng giữa chừng, file `migrating` giữ danh sách đang chạy để operator ghi nhận phần đã xong bằng `accept-database`. Nhờ đó khi app mới lỗi và quay về image cũ, bản sửa tiếp theo vẫn deploy được trên schema mới. Dừng trước migration nếu metadata, ref, owner preflight hoặc fingerprint sai. Lỗi ở backup, pull hay migrate dừng trước khi đổi image runtime. Khi app hoặc smoke lỗi sau migration, chạy bộ digest đã ghi và kiểm smoke lại. Giữ lưu lượng đóng nếu rollback thất bại.

Sau khi app healthy, schema đã kiểm và smoke qua, cập nhật file `known-good` bằng rename trên cùng filesystem. File giữ cả bản hiện hành và bản previous đã nghiệm thu. Tùy chọn bootstrap `TP_BOOTSTRAP=1` chỉ dùng cho cluster ứng dụng mới, DB đã provision và chưa có migration. Bootstrap dùng image backup đã xác minh của release đầu. Bootstrap lỗi giữ lưu lượng đóng để operator xử lý. Mọi phục hồi dữ liệu hoặc thay đổi schema sau dữ liệu thật đều theo hướng roll-forward và quy trình recovery được Owner duyệt.

## Backup và restore

`setup-host.sh` cài lịch chạy `teapremium-release backup` mỗi ngày lúc 02:30 giờ Việt Nam. Mỗi lần deploy cũng backup trước migration. Kết quả báo qua Telegram khi đã cấu hình. Với S3 đã được duyệt, cặp archive mã hóa và SHA-256 có cùng prefix theo lượt chạy. Chỉ chọn cặp đã có đủ hai object và kiểm integrity. Áp dụng retention 14 ngày, 8 tuần, 12 tháng, giữ một bản hằng tháng ngoài VPS và snapshot VPS hằng tuần nếu nhà cung cấp hỗ trợ. Bảo quản khóa giải mã ngoài VPS, hai nơi độc lập theo spec. Không ghi archive rõ ra đĩa.

Khôi phục dữ liệu thật trên VPS dùng `sudo teapremium-release restore`, theo [production-deploy.md](production-deploy.md) mục 7. Đoạn dưới là diễn tập cô lập trên máy khác, không đụng tới database thật.

Diễn tập restore hằng tháng. Tải archive và sidecar vào thư mục staging riêng trên máy restore. Khởi động `infra/compose.restore.yml` với tên project duy nhất và volume mới. Chạy service restore với tên thư mục backup và identity mount read-only. Script xác minh checksum, xác thực age và restore giao dịch vào DB tạm trên mạng cô lập. So với snapshot trước backup qua số đơn, số khách và tổng tồn, kiểm role runtime và ghi thời gian thực tế. Khi khôi phục dữ liệu thật về một ngày trước đó, đối chiếu nhật ký ID khách đã hoàn tất erase và chạy lại quy trình ẩn danh theo runbook ở mục 7. Báo Telegram qua quy trình operator. Mục tiêu NFR-05 là RPO ≤ 24 giờ và RTO ≤ 4 giờ. Đo trên quy mô vận hành thật trước khi nhận nghiệm thu chỉ tiêu.

## Các cổng trước dữ liệu thật và go-live

- G24 và Q1–Q8 cần bằng chứng riêng về nhà cung cấp, vùng lưu/xử lý dữ liệu, chi phí, pháp lý, kế toán, consent và các quyết định nghiệp vụ. Mọi dữ liệu và kết nối trong drill đều là synthetic, local.
- B01 yêu cầu nghiệm thu HTTPS và ít nhất một owner thực tế đổi mật khẩu và hoàn tất TOTP, cùng CSRF, lockout, logout, quyền DB, audit và khôi phục.
- Thiết lập monitor qua shop origin mỗi 1–5 phút và xác nhận cảnh báo Telegram khi ngừng quá 5 phút. Kiểm SPF/DKIM/DMARC, SMTP, R2, S3 và giới hạn tài nguyên trên hạ tầng có cấu hình thật. Giữ mặc định an toàn `TP_SITE_INDEXABLE=false` và `TP_CADDY_SHOP_ROBOTS_FILE=./caddy/shop-robots.noindex.caddy` trong Compose này; chỉ chuyển sang `TP_SITE_INDEXABLE=true` và `./caddy/shop-robots.indexable.caddy` theo quy trình cutover sau khi Owner ký duyệt Nhóm 2 tại [p3-12-golive-checklist.md](p3-12-golive-checklist.md).

[Đặc tả vận hành](../spec/06-infrastructure.md) · [Checklist Go-Live P3-12](p3-12-golive-checklist.md) · [B01](../decisions/ADR-B01-right-sized-operations.md) · [DEC-30](../spec/03-database.md) · [Tooling và host PG lock](../TOOLING.md)
