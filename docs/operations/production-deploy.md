# Deploy production tratamgiao.vn

Tài liệu này dành cho Owner và người vận hành. Phần 1 là việc hằng ngày. Phần 2 đến 5 chỉ làm một lần khi dựng VPS.

## 1. Hằng ngày: từ sửa code đến lên website

1. Sửa code ở máy, mở PR, chờ CI xanh rồi merge vào `main`.
2. GitHub tự build năm image, kiểm rằng CI đầy đủ đã đạt trên đúng commit đó (lượt CI sau merge đã đầy đủ thì dùng luôn, chưa thì chạy) và ghi tóm tắt thay đổi. Nếu có migration, tóm tắt liệt kê từng migration.
3. GitHub gửi email chờ duyệt. Mở lượt chạy **Deploy production**, đọc tóm tắt, bấm **Review deployments** rồi **Approve and deploy**. Bấm **Reject** nếu chưa muốn lên bản này.
4. VPS tự làm lần lượt: kiểm bản phát hành, sao lưu cơ sở dữ liệu, chạy migration, thay ứng dụng, kiểm tra website.
5. Nếu bản mới lỗi, VPS tự chạy lại ứng dụng của bản trước và lượt chạy báo đỏ.

PR chỉ sửa tài liệu, công cụ nội bộ hoặc CI không tạo yêu cầu duyệt, khi hệ thống biết bản nào đang chạy.

### Đọc kết quả

| Dòng cuối trong tóm tắt | Ý nghĩa | Việc cần làm |
|---|---|---|
| `Release <mã> is live.` | Bản mới đang chạy. | Không cần làm gì. |
| `Release failed. The site is still running <mã>.` | Bản mới lỗi, website vẫn chạy bản cũ. | Sửa lỗi ở PR mới. |
| `... did not pass verification. Follow the recovery runbook now.` | Cả bản mới và bản cũ đều không đạt kiểm tra. | Làm mục 6 ngay. |
| `The running release is newer than this one.` | Duyệt nhầm một bản cũ hơn. | Bỏ qua. |

Log đầy đủ chỉ nằm trên VPS ở `/var/log/teapremium`, vì log GitHub Actions của repo công khai ai cũng đọc được.

### Quay về bản trước

Cách nên dùng là revert PR gây lỗi rồi merge, hệ thống deploy như bình thường. Giữ nguyên file migration đã chạy: revert một migration đã áp dụng sẽ bị từ chối. Cấu trúc cơ sở dữ liệu chỉ đi tới, không đi lùi.

## 2. Tài khoản cần có

| Dịch vụ | Dùng để | Ghi chú |
|---|---|---|
| Cloudflare | DNS, HTTPS, chặn truy cập thẳng vào VPS | Đổi name server của `tratamgiao.vn` tại P.A Việt Nam sang Cloudflare. |
| Cloudflare R2 | Ảnh sản phẩm | Hai bucket, một công khai và một riêng, khóa truy cập tách nhau. Gắn `media.tratamgiao.vn` cho bucket công khai. |
| Tailscale | Đường riêng để GitHub và người quản trị vào VPS | Không cần mở cổng SSH ra internet. |
| Object storage cho backup | Bản sao lưu ngoài VPS | Vị trí lưu dữ liệu cá nhân thuộc cổng `G24`, cần chốt trước khi có khách thật. |
| SMTP | Email đơn hàng | Cổng 587 STARTTLS. |

Không gửi mật khẩu hay khóa qua chat. Nhập thẳng vào VPS hoặc GitHub.

## 3. Dựng VPS

Cài Ubuntu 24.04. Tạo hai khóa SSH trên máy cá nhân, một cho người quản trị và một cho GitHub:

```powershell
ssh-keygen -t ed25519 -f "$HOME/.ssh/teapremium_admin"
ssh-keygen -t ed25519 -N '""' -f "$HOME/.ssh/teapremium_deploy"
```

Đăng nhập VPS bằng tài khoản root nhà cung cấp gửi, rồi chạy. Thay hai chuỗi khóa bằng nội dung hai file `.pub`:

```bash
apt-get update && apt-get install -y git
( umask 022; git clone https://github.com/jimthanhnobi/tra-hien.git /opt/teapremium/app )
cd /opt/teapremium/app
ADMIN_SSH_KEY='ssh-ed25519 ...' DEPLOY_SSH_KEY='ssh-ed25519 ...' sh infra/release/setup-host.sh install
tailscale up --advertise-tags=tag:teapremium-vps
```

Script cài Docker, Tailscale, fail2ban, cập nhật bảo mật tự động, tường lửa, lịch backup 02:30 và sinh mật khẩu ngẫu nhiên vào `/etc/teapremium`. Chạy lại script không ghi đè cấu hình hay mật khẩu đã có. Tài khoản `deploy` chỉ chạy được đúng một chương trình là cổng nhận bản phát hành.

Khóa SSH sau khi đã đăng nhập được qua Tailscale. Giữ nguyên phiên cũ và mở phiên mới để thử:

```bash
ssh -i ~/.ssh/teapremium_admin tpadmin@<tên máy trên Tailscale>
sudo sh /opt/teapremium/app/infra/release/setup-host.sh lock-ssh
```

Từ lúc này SSH chỉ nhận khóa và chỉ qua Tailscale. Đường dự phòng là console trên trang quản lý VPS.

### Backup

Tạo khóa `age` trên máy cá nhân, không tạo trên VPS. Cất khóa riêng ở hai nơi độc lập. Mất khóa này thì không mở được bản backup nào.

```powershell
age-keygen -o teapremium-backup.key
```

Mở `/etc/teapremium/.env.backup` trên VPS, thay mọi giá trị `CHANGE_ME`: `AGE_RECIPIENT` là dòng khóa công khai, còn lại là thông tin object storage (chọn nơi lưu theo mục 9.2, phải ở Việt Nam). VPS từ chối mọi bản phát hành khi còn `CHANGE_ME`. Bỏ dấu `#` và điền `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`: thiếu hai dòng này thì backup lỗi hoặc ổ đĩa sắp đầy mà không có tin báo.

Chép `/etc/teapremium/iam/active.pfx` và `active.password` ra nơi an toàn, tách khỏi bản backup. Mất hai file này thì backup mở được nhưng API không chạy được với dữ liệu trong đó. Lưu thêm nội dung các file `/etc/teapremium/.env.*` vào trình quản lý mật khẩu, và cập nhật mỗi khi sửa. Mục 7 cần những thứ này khi phải dựng VPS mới.

### Cloudflare

1. Bản ghi `A` cho `tratamgiao.vn` và `admin` trỏ về IP VPS, bật proxy (đám mây cam).
2. SSL/TLS chọn **Full (strict)**.
3. Tạo Origin Certificate cho `tratamgiao.vn` và `*.tratamgiao.vn`. Lưu vào `/var/lib/teapremium/caddy/origin/cert.pem` và `key.pem`, sau đó chạy:

```bash
sudo chown 10001:10001 /var/lib/teapremium/caddy/origin/*.pem
sudo chmod 0400 /var/lib/teapremium/caddy/origin/*.pem
```

4. Redirect Rule: `www.tratamgiao.vn/*` chuyển 301 về `https://tratamgiao.vn/` kèm đường dẫn và query, có bản ghi `www` bật proxy.
5. Không bật thử thách bot cho `/health/ready` và `/api/v1/store/settings`, vì bước kiểm tra sau deploy gọi hai địa chỉ này từ VPS.
6. Tạo quy tắc lưu ảnh đã thu nhỏ theo mục 9.6.

Caddy gửi HSTS kèm `includeSubDomains`. Với cửa hàng ở tên miền gốc, mọi tên miền con của `tratamgiao.vn` đều phải có HTTPS hợp lệ.

## 4. Cấu hình GitHub

**Settings → Environments → New environment**, đặt tên `production`:

- **Required reviewers:** Owner. Workflow tự dừng nếu thiếu mục này.
- **Deployment branches:** chỉ `main`.

| Nơi đặt | Tên | Giá trị |
|---|---|---|
| Environment secret | `DEPLOY_SSH_KEY` | Nội dung file khóa riêng `teapremium_deploy` |
| Environment variable | `DEPLOY_HOST` | Tên đầy đủ hoặc IP Tailscale của VPS, chữ thường |
| Environment variable | `DEPLOY_KNOWN_HOSTS` | Dòng `<DEPLOY_HOST> <khóa>`, khóa lấy từ `/etc/ssh/ssh_host_ed25519_key.pub` trên VPS |
| Environment variable | `TS_OAUTH_CLIENT_ID`, `TS_AUDIENCE` | Từ Tailscale, xem dưới |
| Repository variable | `MEDIA_PUBLIC_BASE_URL` | `https://media.tratamgiao.vn` |
| Repository variable | `DEPLOY_ENABLED` | `true`, đặt sau cùng khi mọi thứ đã sẵn sàng |

Trong Tailscale, tạo **Trust credential** kiểu OpenID Connect cho GitHub, subject `repo:jimthanhnobi/tra-hien:environment:production`, quyền ghi `auth_keys`, tag `tag:teapremium-ci`. GitHub nhận danh tính ngắn hạn nên không phải lưu khóa Tailscale. Chính sách truy cập cần có:

```json
{
  "tagOwners": {
    "tag:teapremium-vps": ["autogroup:admin"],
    "tag:teapremium-ci": ["autogroup:admin"]
  },
  "grants": [
    { "src": ["autogroup:admin"], "dst": ["tag:teapremium-vps"], "ip": ["tcp:22"] },
    { "src": ["tag:teapremium-ci"], "dst": ["tag:teapremium-vps"], "ip": ["tcp:22", "icmp:*"] }
  ]
}
```

## 5. Lần deploy đầu tiên

Trên VPS, cho phép khởi tạo cơ sở dữ liệu mới. File này tự mất sau lần deploy đầu thành công:

```bash
sudo -u deploy touch /var/lib/teapremium/release/allow-bootstrap
```

Đặt `DEPLOY_ENABLED=true` rồi merge một PR, hoặc chạy tay workflow **Deploy production** với mã commit mới nhất của `main` đã có đủ năm image. Duyệt như mục 1.

Sau đó làm tiếp theo [p3-10-infrastructure.md](p3-10-infrastructure.md) và [p3-12-golive-checklist.md](p3-12-golive-checklist.md): tạo tài khoản owner và TOTP, bật email cho khách, thử backup và khôi phục, nhập dữ liệu tỉnh thành. Website giữ `noindex` cho tới khi Owner ký cutover.

Kiểm tra tường lửa từ một máy ngoài VPS. Lệnh này phải hết giờ, không được trả về trang nào:

```powershell
curl.exe -k --max-time 10 https://<IP VPS>/
```

### Tạo tài khoản owner đầu tiên

Chạy trên VPS bằng tài khoản `tpadmin`, sau khi lần deploy đầu thành công. Lệnh hỏi email và mật khẩu ngay trên màn hình, mật khẩu không hiện ra:

```bash
sudo docker exec -it teapremium-api-1 dotnet TeaPremium.Api.dll bootstrap-owner
```

Mật khẩu có ít nhất 12 ký tự, gồm chữ hoa, chữ thường, số và ký tự đặc biệt. Phải giữ `-it`, vì lệnh từ chối chạy khi không có màn hình nhập. Thấy `Owner created` thì mở `https://admin.tratamgiao.vn`, đăng nhập, đổi mật khẩu và cài TOTP. Khi đã có owner, lệnh chỉ báo `Owner already exists` và không đổi gì.

Lệnh này đã đối chiếu với mã nguồn, chưa chạy trên VPS thật (`NOT_RUN`).

### Bật email cho khách

Khách chỉ nhận email đơn hàng khi có đủ hai phần: thông tin SMTP và mốc thời gian bắt đầu gửi.

1. Lấy giờ UTC hiện tại: `date -u +%Y-%m-%dT%H:%M:%SZ`.
2. Mở `sudo nano /etc/teapremium/.env.api`. Bỏ dấu `#` và điền tất cả các dòng `SMTP_`. Dùng cổng 587, cổng 465 không được hỗ trợ.
3. Bỏ dấu `#` ở dòng `Notifications__CustomerEmailEnabledFromUtc` và điền giờ ở bước 1. Giờ phải là UTC và kết thúc bằng `Z`. Ghi múi giờ khác, ví dụ `+07:00`, thì API không khởi động.
4. Áp dụng: `sudo -u deploy teapremium-release reapply`.
5. Đặt một đơn thử bằng email của mình. Kiểm email tới hộp thư đến, không vào spam, rồi hủy đơn thử.

Chỉ những đơn phát sinh sau mốc này mới có email. Đặt một lần rồi giữ nguyên: dời mốc về sau thì các đơn trước mốc mới không còn được gửi email. Nếu có SMTP mà thiếu mốc, deploy và `reapply` vẫn chạy nhưng in dòng `WARNING: SMTP_HOST is set...`.

Gửi email thật qua SMTP của cửa hàng: `NOT_RUN`.

### Bật cảnh báo qua Telegram

Có hai nơi cấu hình, dùng chung một bot được. Thiếu nơi nào thì loại cảnh báo đó không được gửi.

| Cảnh báo | Cần có |
|---|---|
| Backup đêm lỗi, ổ đĩa sắp đầy | `TELEGRAM_BOT_TOKEN` và `TELEGRAM_CHAT_ID` trong `/etc/teapremium/.env.backup` |
| Đơn mới, tin gửi lỗi, tác vụ định kỳ lỗi liên tiếp | `TELEGRAM_BOT_TOKEN` trong `/etc/teapremium/.env.api`, rồi điền **Mã nhóm Telegram (chat ID)** trong Cài đặt của Admin |

Sửa xong, chạy `sudo -u deploy teapremium-release reapply`. Lệnh này in dòng `WARNING: ... Telegram ...` khi còn thiếu token hoặc chat ID trên VPS. Khi deploy, GitHub chỉ hiện `WARNING: Host settings are incomplete`; tên mục còn thiếu nằm trong log trên VPS. Nếu chưa điền mã nhóm trong Admin, API ghi một dòng cảnh báo vào log khi có tác vụ lỗi liên tiếp mà không báo được cho ai.

Tin không lặp lại liên tục. Tác vụ lỗi từ ba lần liền được báo mỗi ngày một tin cho tới khi chạy lại được. Ổ đĩa được kiểm mỗi giờ, báo một lần khi còn dưới 8 GB và chỉ báo lại sau khi đã có đủ chỗ trống rồi lại đầy.

Tin thật tới Telegram của cửa hàng: `NOT_RUN`.

## 6. Xử lý sự cố

Các lệnh chạy trên VPS bằng tài khoản `tpadmin`.

| Việc | Lệnh |
|---|---|
| Xem log lần deploy hoặc khôi phục gần nhất | `sudo sh -c 'tail -n 80 "$(ls -t /var/log/teapremium/*.log \| head -n 1)"'` |
| Áp dụng sau khi sửa `/etc/teapremium` | `sudo -u deploy teapremium-release reapply` |
| Backup ngay | `sudo teapremium-release backup` |
| Khôi phục dữ liệu từ backup | Làm theo mục 7 |
| Xem đang chạy qua Cloudflare hay chạy thẳng | `sudo teapremium-release edge` |
| Chạy thẳng, không qua Cloudflare | `sudo teapremium-release edge direct` |
| Quay lại chạy qua Cloudflare | `sudo teapremium-release edge cloudflare` |
| Ghi nhận phần migration đã chạy xong | `sudo -u deploy teapremium-release accept-database` |
| Xem lịch và kết quả backup | `systemctl list-timers teapremium-backup.timer; journalctl -u teapremium-backup` |

- **VPS tắt đột ngột giữa lúc deploy.** Lệnh tiếp theo (deploy, `reapply` hoặc backup đêm) tự dọn khóa sót và đưa mã nguồn về đúng bản đã ghi nhận. Chạy `reapply` để website trở lại bản đó ngay.
- **`An earlier migration did not finish.`** Bản trước có nhiều migration, một phần đã chạy xong rồi dừng. Đọc log để biết migration nào lỗi. Trước khi ghi nhận, kiểm migration lỗi có để lại bảng, cột hay index dở dang không. Migration chạy trong transaction thì không để lại gì. Nếu có phần dở dang, xử lý xong rồi mới chạy `accept-database`: lệnh này so lịch sử migration với phần đầu của danh sách đang chạy dở, **không phát hiện được phần dở dang** và sẽ ghi luôn cấu trúc hiện có làm chuẩn. Sau đó sửa migration bị lỗi ở PR mới và deploy. Giữ nguyên các migration đã chạy xong.
- **`The database does not match the finished part of the interrupted migration.`** Lịch sử migration không khớp danh sách đang chạy dở, hoặc chưa có migration mới nào chạy xong nhưng cấu trúc đã đổi. Không sửa file trạng thái cho qua. Tìm phần thay đổi dở dang, hoặc khôi phục backup theo mục 7. Khôi phục xong thì dấu vết migration dở dang cũng được xóa.
- **`Database drift from the recorded known-good schema.`** Cấu trúc cơ sở dữ liệu bị đổi ngoài quy trình deploy. Tìm ai hoặc lệnh nào đã đổi và trả về như cũ trước khi deploy.
- **Telegram báo backup đêm không hoàn tất.** Xem `journalctl -u teapremium-backup`, xử lý lỗi rồi chạy backup ngay bằng lệnh ở bảng trên.
- **Telegram báo ổ đĩa sắp đầy.** Còn dưới 6 GB thì VPS từ chối bản phát hành mới. Xem chỗ nào chiếm nhiều bằng `sudo docker system df` và `sudo du -xh --max-depth=2 /var | sort -h | tail -n 15`. Thường là database cũ còn giữ sau khi khôi phục (mục 7, bước 7) hoặc log khôi phục. Không xóa volume `teapremium_pgdata`. Hết cách thì tăng dung lượng ổ đĩa.
- **Telegram báo một tác vụ định kỳ lỗi liên tiếp.** Tin ghi tên tác vụ và loại lỗi. Xem `sudo docker logs --since 24h teapremium-api-1 2>&1 | grep 'Periodic job'`. Tác vụ tự chạy lại theo lịch, nên lỗi do database ngừng tạm thời sẽ tự hết. Loại lỗi `PostgresException:<mã>` là mã lỗi của PostgreSQL. Nếu vẫn lỗi, gửi tên tác vụ và loại lỗi cho người lập trình.
- **`Candidate migrations are not an extension of the applied migrations.`** Bản mới sửa, xóa hoặc chèn một migration đã chạy. Trả migration cũ về nguyên trạng và thêm migration mới.
- **Lần deploy đầu lỗi sau khi đã chạy migration.** Database không còn trống nên không khởi tạo lại được. Khi chắc chắn chưa có dữ liệu thật, Owner duyệt xóa volume `teapremium_pgdata` rồi làm lại mục 5.
- **Cloudflare đổi dải IP.** Sửa `infra/caddy/production-servers.caddy` qua PR, deploy, rồi chạy lại `setup-host.sh config` và `sudo teapremium-edge-firewall`.
- **Docker không khởi động.** Tường lửa chạy trước Docker. Nếu không đặt được luật thì Docker không chạy và website đóng, thay vì mở cho mọi địa chỉ. Chạy `sudo teapremium-edge-firewall` để xem lỗi, sửa rồi `sudo systemctl restart docker`.
- **Sửa cổng nhận bản phát hành.** `remote-release.sh`, `edge-firewall.sh`, `setup-host.sh` và các lịch chạy (backup, kiểm ổ đĩa) không tự cập nhật theo deploy. Người quản trị xem lại thay đổi rồi chạy lại `setup-host.sh install`. Cấu hình PostgreSQL trong `compose.prod.yml` cũng cần áp dụng bằng tay trong giờ bảo trì, theo mục 9.1.
- **Trang web chậm.** Xem câu lệnh database chạy quá 0,5 giây: `sudo docker logs --since 24h teapremium-postgres-1 2>&1 | grep 'duration:'`. Log chỉ có câu lệnh, giá trị được thay bằng `$1`, `$2` nên không lộ thông tin khách. Xem RAM đang dùng: `sudo docker stats --no-stream`.

### Cập nhật PostgreSQL và Caddy

VPS ghim đúng một bản của hai image này trong `/etc/teapremium/.env.compose` từ ngày cài, và deploy không tự đổi. Dependabot cũng không thấy hai bản này. Từ 26/12/2026 Dependabot không còn tự mở PR báo bản mới, và cảnh báo bảo mật của GitHub không phủ các image nền trong `infra/Dockerfile*` (Node, .NET, PostgreSQL của bản sao lưu), nên xem luôn các image đó trong cùng lần kiểm tra. Nên cập nhật mỗi tháng một lần, và ngay khi có bản vá bảo mật.

1. Tải bản mới, xem mã đầy đủ và ghi lại hai dòng cũ để quay về khi cần:

```bash
sudo docker pull caddy:2-alpine
sudo docker pull postgres:17-alpine
sudo docker image inspect --format '{{index .RepoDigests 0}}' caddy:2-alpine postgres:17-alpine
sudo grep -E '^TP_(CADDY|POSTGRES)_IMAGE=' /etc/teapremium/.env.compose
```

2. Caddy: sửa dòng `TP_CADDY_IMAGE=` thành mã mới, rồi chạy `sudo -u deploy teapremium-release reapply`. Lệnh kiểm cấu hình bằng bản mới trước khi thay. Lỗi thì trả dòng cũ và chạy lại lệnh đó.
3. PostgreSQL: làm lúc vắng khách, website ngừng khoảng một phút. Chạy `sudo teapremium-release backup` và chờ `Backup complete`. Sửa dòng `TP_POSTGRES_IMAGE=`, rồi chạy:

```bash
sudo docker compose --env-file /etc/teapremium/.env.compose -p teapremium -f /opt/teapremium/app/infra/compose.prod.yml up -d --no-deps --wait postgres
sudo -u deploy teapremium-release reapply
```

Lỗi thì trả dòng cũ và chạy lại hai lệnh trên.

Chỉ đổi trong cùng số lớn `17`. Lên PostgreSQL 18 phải chuyển dữ liệu và đổi cả image backup, migrate, nên là một việc riêng có diễn tập. Quy trình này đã đối chiếu với mã nguồn, chưa chạy trên VPS thật (`NOT_RUN`).

### Chạy không qua Cloudflare

Dùng khi Cloudflare gặp sự cố kéo dài. Chế độ `direct` mở cổng 80/443 cho mọi địa chỉ, Caddy tự xin và gia hạn chứng chỉ công khai. Chế độ này giữ nguyên sau khi VPS khởi động lại và sau các lần deploy.

Đổi sang chạy thẳng, làm đúng thứ tự:

1. Trỏ DNS thẳng về VPS cho ba tên `tratamgiao.vn`, `www`, `admin`. Nếu trang quản lý Cloudflare còn vào được: tắt proxy ở ba bản ghi này (đám mây xám). Nếu không vào được: đổi name server tại P.A Việt Nam về nhà cung cấp DNS khác rồi tạo ba bản ghi `A`. Đổi name server có thể mất tới một ngày.
2. Chờ `nslookup tratamgiao.vn 1.1.1.1` trả về IP của VPS.
3. Chạy `sudo teapremium-release edge direct`.

Đổi DNS trước vì tổ chức cấp chứng chỉ phải gọi được vào VPS qua tên miền. Lệnh tự trả về chế độ cũ khi cấu hình bị từ chối. Khi lệnh báo `the site check has not passed`, chế độ mới đã bật nhưng website chưa trả lời: kiểm DNS, chờ vài phút rồi chạy lại đúng lệnh đó.

Quay lại Cloudflare: bật lại proxy (đám mây cam), chờ DNS trả về IP của Cloudflare, rồi chạy `sudo teapremium-release edge cloudflare`. Chế độ này cần Origin Certificate ở mục 3.

Khi chạy thẳng:

- IP của VPS bị lộ và không còn lớp chặn tấn công của Cloudflare. Sau khi quay lại, IP cũ vẫn có thể bị gọi, nhưng tường lửa chỉ nhận Cloudflare.
- Ảnh sản phẩm ở `media.tratamgiao.vn` vẫn nằm trên Cloudflare R2. Nếu R2 cũng lỗi, hoặc DNS đã rời Cloudflare, website bán hàng vẫn chạy nhưng thiếu ảnh. Chưa có phương án dự phòng cho ảnh.

Nên thử đổi đi và đổi về một lần trước khi mở bán.

## 7. Khôi phục dữ liệu từ backup

> **`NOT_RUN` trên hạ tầng thật.** Phần đổi database đã diễn tập trên máy cá nhân với PostgreSQL 17 thật và dữ liệu giả. Chưa thử: VPS, `sudo`, tải backup từ object storage. Phải diễn tập trọn mục này trên VPS trước khi có khách thật, và ghi lại thời gian làm.

Lệnh khôi phục nạp backup vào một database mới bên cạnh database đang dùng, kiểm tra, rồi mới đổi tên hai database trong một bước. Website đóng trong lúc nạp. Lỗi trước bước đổi tên thì website mở lại với dữ liệu cũ. Database cũ không bị xóa, được giữ với tên `teapremium_before_<giờ>`.

Cần biết trước khi làm:

- **Mất mọi thứ phát sinh sau giờ backup**, tối đa khoảng 24 giờ: đơn, khách, thanh toán, thay đổi tồn kho, sửa sản phẩm.
- **Một số email có thể gửi lại**, vì backup không biết email nào đã gửi sau đó.
- **Đơn chuyển khoản chưa trả tiền trong backup mà đã quá hạn sẽ tự hủy sau vài phút**, kể cả khi khách đã chuyển tiền sau giờ backup. Khách có thể nhận email hủy. Chuẩn bị sẵn sao kê để đối chiếu.
- **Ảnh nằm ở Cloudflare R2, không có trong backup này.** Ảnh đã mất ở R2 thì lệnh không lấy lại được.
- Ổ đĩa cần còn trống ít nhất 6 GB, và đủ chỗ cho thêm một bản dữ liệu.

### Trường hợp A: VPS vẫn chạy, dữ liệu bị hỏng

Làm bằng tài khoản `tpadmin`.

**1. Chọn bản backup.** Tên thư mục là giờ UTC, cộng 7 giờ ra giờ Việt Nam. Chọn bản gần nhất **trước** khi dữ liệu hỏng:

```bash
sudo ls /var/backups/teapremium
```

VPS giữ 14 ngày. Bản cũ hơn xem tên thư mục trên trang quản lý object storage; lệnh khôi phục tự tải về. Khóa object storage trong `.env.backup` phải có quyền đọc, không chỉ quyền ghi.

**2. Ghi lại các khách đã được xóa dữ liệu sau giờ backup**, vì khôi phục sẽ làm dữ liệu của họ hiện lại. Thay giờ bằng giờ của bản backup:

```bash
sudo docker exec teapremium-postgres-1 psql -U postgres -d teapremium -c "SELECT entity_id, occurred_at FROM platform.audit_logs WHERE entity_type = 'crm.customers' AND changes->>'operation' = 'erase' AND occurred_at > '2030-01-30T19:30:00Z' ORDER BY occurred_at"
```

**3. Đưa khóa `age` vào bộ nhớ tạm của VPS.** Không chép khóa vào thư mục nào khác. Trên VPS, tạo trước file trống chỉ mình đọc được:

```bash
install -m 0600 /dev/null /dev/shm/teapremium-backup.key
```

Trên máy cá nhân đang giữ khóa:

```powershell
scp -i "$HOME/.ssh/teapremium_admin" teapremium-backup.key tpadmin@<tên máy trên Tailscale>:/dev/shm/teapremium-backup.key
```

**4. Khôi phục, rồi xóa khóa ngay**, dù lệnh thành công hay lỗi. Thay tên bằng thư mục đã chọn:

```bash
sudo teapremium-release restore 20300130T193000Z-AbCd1234 /dev/shm/teapremium-backup.key
rm -f /dev/shm/teapremium-backup.key
ls /dev/shm
```

Lệnh chạy tách khỏi phiên SSH: mất kết nối hoặc bấm Ctrl+C **không dừng** việc khôi phục. Khi đó đừng chạy lại và đừng xóa khóa ngay. Đăng nhập lại, xem log tới khi có dòng kết quả rồi mới xóa khóa. Xóa khóa sớm thì lần khôi phục đang chạy báo lỗi và trả về dữ liệu cũ.

```bash
sudo sh -c 'tail -n 40 -f "$(ls -t /var/log/teapremium/*-restore.log | head -n 1)"'
```

`/dev/shm` nằm trong RAM, nhưng VPS có 2 GB swap nên khi thiếu RAM khóa có thể bị ghi tạm xuống ổ đĩa. Xóa khóa ngay sau khi xong để giảm khả năng này; lệnh khôi phục không tự ghi khóa vào log hay ổ đĩa.

Nếu một dòng dữ liệu không nạp được, PostgreSQL có thể in nguyên dòng đó, gồm cả thông tin khách, vào log. Log chỉ root đọc được và không tự xóa. Khi đã xử lý xong một lần khôi phục lỗi, xem tên file rồi xóa nó:

```bash
sudo sh -c 'ls /var/log/teapremium/*-restore.log'
sudo rm /var/log/teapremium/<tên file>
```

| Dòng cuối | Ý nghĩa | Việc cần làm |
|---|---|---|
| `The site check passed.` | Đã dùng dữ liệu khôi phục. | Làm tiếp bước 5. |
| `... The previous database is still in use.` | Chưa đổi gì, website đã mở lại. | Xem lỗi phía trên rồi làm lại. |
| `... The shop was already closed and stays closed.` | Lần này chưa đổi gì. Website đã đóng từ trước nên vẫn đóng. | Nếu đang chạy lại theo hai dòng `The shop stays closed` bên dưới: sửa lỗi rồi khôi phục lại, không `reapply`. Trường hợp khác: `sudo -u deploy teapremium-release reapply` để mở. |
| `... but the shop did not start. Run reapply.` | Chưa đổi dữ liệu, website đang đóng. | Chạy `sudo -u deploy teapremium-release reapply`. |
| `The backup is restored, but the site check has not passed.` | Đã dùng dữ liệu khôi phục và đã ghi trạng thái, website chưa trả lời đúng. | Chạy `reapply`. Vẫn lỗi thì xem `sudo docker logs --tail 80 teapremium-api-1`. |
| `The state of the restored database was not recorded. The shop stays closed. ...` | Đã đổi sang dữ liệu khôi phục nhưng chưa ghi trạng thái. **Website đóng.** | Xem lỗi phía trên, thường là đầy ổ đĩa. Sửa rồi chạy lại đúng lệnh khôi phục. **Không chạy `reapply`, không deploy.** |
| `Could not confirm the swap. The shop stays closed. ...` | Không rõ đã đổi hay chưa. **Website đóng.** | Xem danh sách database ở bước 7. Có đúng tên `teapremium_before_...` mà dòng này nêu: chạy lại lệnh khôi phục. Không có: chạy `reapply`, website mở với dữ liệu cũ. |
| `PostgreSQL is not healthy. ...` | Chưa đóng website, chưa đổi gì. | Xem "Database chính bị mất" bên dưới. |
| Các dòng khác | Dừng trước khi đóng website. | Sửa theo nội dung báo, làm lại. |

**Vì sao không mở website khi trạng thái chưa rõ.** Lần khôi phục sau lại thay database đang dùng bằng bản backup. Đơn đặt trong khoảng giữa hai lần sẽ biến mất khỏi website và chỉ còn trong database `teapremium_before_...` mới nhất. Trong lúc chờ, không merge vào `main` và **không duyệt lượt "Deploy production" nào đang chờ**, kể cả lượt của lần merge trước: deploy xong hay deploy lỗi đều tự mở lại website.

**VPS tắt giữa chừng.** Đừng chạy `reapply` ngay. Xem website có đang chạy không, rồi xem danh sách database ở bước 7:

```bash
sudo docker ps --format '{{.Names}} {{.Status}}'
```

| Có `teapremium_before_...` với giờ của lần khôi phục này? | `teapremium-api-1` đang chạy? | Việc cần làm |
|---|---|---|
| Không | Có hoặc không | Chưa đổi dữ liệu. Chạy `sudo -u deploy teapremium-release reapply`, rồi khôi phục lại từ đầu nếu vẫn cần. |
| Có | Không | Đã đổi dữ liệu nhưng có thể chưa ghi trạng thái. Giữ website đóng, chép lại khóa (bước 3) và chạy lại lệnh khôi phục. |
| Có | Có | Trạng thái đã được ghi trước khi website mở. Chạy `reapply` để chắc cả ba ứng dụng đều chạy, rồi làm bước 5. |

Giờ trong tên database là giờ UTC lúc bắt đầu khôi phục, muộn hơn giờ trong tên file log vài giây.

**Lỡ mở website khi trạng thái chưa được ghi** (đã chạy `reapply`, hoặc deploy sau đó báo `Database drift`). Không khôi phục lại bản backup cũ, vì sẽ mất các đơn vừa đặt. Đóng website, backup dữ liệu hiện tại rồi khôi phục chính bản vừa tạo; cách này giữ mọi đơn và ghi lại trạng thái:

```bash
sudo docker stop teapremium-store-1 teapremium-admin-1 teapremium-api-1
sudo teapremium-release backup
```

Dòng `Backup complete:` cho tên bản mới. Khôi phục bản đó theo bước 3 và 4. Nếu lần này lỗi trước bước đổi tên thì website vẫn đóng; muốn mở tạm thì chạy `reapply`.

**Database chính bị mất.** Khi database `teapremium` không còn, PostgreSQL không được coi là khỏe và lệnh khôi phục dừng. Xem danh sách ở bước 7 trước. Có `teapremium` thì lỗi nằm ở chỗ khác, xem `sudo docker logs --tail 80 teapremium-postgres-1`. Không có thì tạo một database trống cùng các tài khoản, chờ khoảng 10 giây rồi khôi phục lại:

```bash
sudo docker exec teapremium-postgres-1 sh /docker-entrypoint-initdb.d/10-roles.sh
```

Đừng để khách đặt hàng trên database trống này: đóng website bằng lệnh `docker stop` ở trên trước khi tạo.

**5. Xóa lại dữ liệu các khách ở bước 2.** Website tự mở khi lệnh khôi phục xong. Nếu danh sách ở bước 2 có khách, đóng trang bán hàng ngay:

```bash
sudo docker stop teapremium-store-1
```

Owner gọi lại `POST /api/v1/admin/customers/{id}/erase` cho từng khách, như lần xóa trước; Admin chưa có nút cho việc này. Xong thì mở lại bằng `sudo -u deploy teapremium-release reapply`. Trong lúc đó API vẫn chạy, nên email chờ sẵn trong backup vẫn có thể gửi đi. Đừng duyệt lượt "Deploy production" nào cho tới khi mở lại, vì deploy cũng tự mở trang bán hàng.

Trang bán hàng có thể còn hiện giá và nội dung cũ khoảng 5 phút sau khi khôi phục, vì trang được lưu tạm.

**6. Đối chiếu.** Lệnh sau in số đơn, số khách và tổng tồn. Chạy thêm một lần với `-d teapremium_before_<giờ>` để so với dữ liệu cũ:

```bash
sudo docker exec -i teapremium-postgres-1 psql -U postgres -d teapremium < /opt/teapremium/app/infra/release/verify-restore.sql
```

Đăng nhập Admin, mở vài đơn và khách gần giờ backup, đếm lại tồn của hàng độc bản. Dùng email đơn hàng và sao kê ngân hàng để nhập lại đơn và khoản thu bị mất.

**7. Xóa database cũ.** Nó chứa dữ liệu khách thật nên không để lâu. Xóa khi đã đối chiếu xong và Owner đồng ý, nên trong vòng vài ngày. Xem danh sách trước:

```bash
sudo docker exec teapremium-postgres-1 psql -U postgres -c "SELECT datname, pg_size_pretty(pg_database_size(datname)) FROM pg_database WHERE datname LIKE 'teapremium%'"
```

`teapremium` là database đang dùng, **không xóa**. Xóa `teapremium_before_...`, và `teapremium_restore_...` nếu còn sót từ lần bị ngắt. Xóa là mất hẳn.

Có hai `teapremium_before_...` trở lên là đã khôi phục nhiều lần: bản giờ sớm nhất giữ dữ liệu trước sự cố, các bản sau giữ dữ liệu giữa hai lần khôi phục. Trước khi xóa, chạy lệnh ở bước 6 với từng bản. **Không xóa** bản có đơn mà website đang dùng không có, cho tới khi đã nhập lại các đơn đó:

```bash
sudo docker exec teapremium-postgres-1 psql -U postgres -c 'DROP DATABASE teapremium_before_20300131031500'
```

### Trường hợp B: mất VPS hoặc hỏng ổ đĩa, dựng VPS mới

1. Làm mục 3 trên VPS mới tới hết lệnh `setup-host.sh install` và khóa SSH.
2. **Trước lần deploy đầu**, đưa lại các giá trị đã lưu vào `/etc/teapremium`. Năm file `.env.postgres`, `.env.api`, `.env.migrate`, `.env.backup`, `.env.store` dùng chung mật khẩu, nên thay cả năm hoặc giữ cả năm file mới rồi điền lại phần backup, SMTP, R2 và Telegram. Giữ quyền `root:deploy`, `0640`. Nếu website đã mở cho Google tìm kiếm, đặt lại hai dòng indexable trong `.env.compose` theo [p3-12-golive-checklist.md](p3-12-golive-checklist.md) mục 4.2.
3. Đưa lại chứng chỉ cũ, thay cho bản vừa sinh. Nếu từng xoay chứng chỉ, đưa lại cả thư mục `previous`:

```bash
sudo install -m 0640 -o root -g 1654 active.pfx active.password /etc/teapremium/iam/
```

4. Làm lại phần Cloudflare ở mục 3 với IP mới. Ở mục 4, đổi `DEPLOY_HOST` và `DEPLOY_KNOWN_HOSTS` theo VPS mới.
5. Deploy lần đầu theo mục 5, dùng đúng bản đang chạy trước sự cố hoặc bản mới hơn. Không cần tạo owner, tài khoản cũ nằm trong backup.
6. Khôi phục theo trường hợp A, có ba điểm khác:
   - Lần deploy đầu tự tạo một bản backup **trống**, và nó là bản mới nhất. Chọn thư mục có giờ trước khi mất VPS, xem tên trên trang quản lý object storage.
   - Không còn database cũ để lấy danh sách ở bước 2. Dùng nhật ký các yêu cầu xóa dữ liệu lưu ngoài VPS.
   - Database `teapremium_before_...` là database trống của lần deploy đầu.

## 8. Giới hạn đã biết

- Tự quay lui chỉ an toàn khi migration là additive: thêm bảng, thêm cột cho phép trống hoặc có mặc định. Hệ thống chặn việc sửa migration đã chạy, kể cả migration của một bản đã quay lui. CI báo đỏ khi migration mới xóa, đổi tên, đổi kiểu hoặc bắt buộc nhập một cột (`MigrationSafetyTests`). Khi thật sự cần, thêm đúng dòng mà test in ra vào danh sách `Acknowledged` kèm lý do, và người duyệt PR xem lý do đó. Test không hiểu hết mọi câu SQL viết tay, nên người duyệt vẫn đọc migration.
- Website chậm lại vài giây khi thay ứng dụng, vì chỉ có một VPS. Caddy giữ khách chờ tối đa khoảng 30 giây cho tới khi bản mới nhận kết nối; quá thời gian đó khách thấy lỗi 502. Nên deploy lúc vắng khách.
- Ảnh đã thu nhỏ nằm trong volume `teapremium_store-images`, tối đa 2 GB, giữ nguyên qua các lần deploy. Xóa volume này không mất ảnh gốc, chỉ phải thu nhỏ lại.
- VPS giữ image của hai bản gần nhất và bản backup cục bộ 14 ngày. Hạn giữ dài hơn đặt ở object storage.

## 9. Việc cần làm trên VPS trước khi mở bán

Làm đúng thứ tự, vì việc sau cần việc trước:

| Thứ tự | Việc | Vì sao ở vị trí này |
|---|---|---|
| 1 | Giới hạn kết nối và cấu hình PostgreSQL (9.1) | Tránh lỗi khi đông khách |
| 2 | Đưa backup ra ngoài VPS (9.2) | Hỏng VPS vẫn còn dữ liệu |
| 3 | Diễn tập khôi phục (9.3) | Backup chưa mở thử thì chưa chắc dùng được; việc nhập tỉnh thành đòi bước này |
| 4 | Telegram và giám sát từ ngoài (9.4) | Các việc sau có lỗi thì có người biết |
| 5 | Đổi tên và tiền tố loại ấm (9.7) | Phải xong trước khi tạo hoặc import sản phẩm đầu tiên |
| 6 | Nhập tỉnh thành, rồi bật email (9.5) | Khách chọn được địa chỉ mới đặt được đơn thử để kiểm email |
| 7 | Quy tắc lưu ảnh ở Cloudflare (9.6) | Giảm việc cho VPS |
| 8 | Mở đường cho ảnh đánh giá của khách (9.8) | Phải có R2 và website chạy trước; thiếu bước này khách không gửi được ảnh |
| 9 | Lưu lại nghệ nhân, chất liệu đã lưu trữ từ trước (9.9) | Cần bản mới chạy trước; chỉ làm khi có mục như vậy |

Cả mục này chưa chạy trên VPS thật (`NOT_RUN`). Phần khôi phục trên máy cá nhân ở 9.3 đã chạy với dữ liệu giả.

### 9.1 Giới hạn kết nối và cấu hình PostgreSQL trên VPS đang chạy

PostgreSQL nhận 60 kết nối. API dùng tối đa 40, phần còn lại dành cho migration, backup và người quản trị. Bản API mới tự giới hạn ở 40 cả khi cấu hình chưa ghi. Nên ghi rõ vào cấu hình để người sau nhìn thấy.

1. Thêm giới hạn vào cuối dòng kết nối. Lệnh không in mật khẩu và chạy lại không thêm lần hai:

```bash
sudo sed -i '/^ConnectionStrings__Default=/{/Maximum Pool Size/!s/$/;Maximum Pool Size=40/}' /etc/teapremium/.env.api
sudo grep -c '^ConnectionStrings__Default=.*;Maximum Pool Size=40$' /etc/teapremium/.env.api
sudo -u deploy teapremium-release reapply
```

Lệnh thứ hai phải in `1`.

2. Deploy không tự khởi động lại PostgreSQL, nên giới hạn RAM mới, cấu hình log và việc tắt JIT chỉ có hiệu lực sau bước này. Làm lúc vắng khách, sau khi đã deploy bản có thay đổi đó. Website ngừng khoảng một phút:

```bash
sudo teapremium-release backup
sudo docker compose --env-file /etc/teapremium/.env.compose -p teapremium -f /opt/teapremium/app/infra/compose.prod.yml up -d --no-deps --wait postgres
sudo -u deploy teapremium-release reapply
```

3. Kiểm lại. Kết quả phải là `500ms`, `0`, `terse`, `60` và `off`:

```bash
sudo docker exec teapremium-postgres-1 psql -U postgres -At -c 'SHOW log_min_duration_statement' -c 'SHOW log_parameter_max_length' -c 'SHOW log_error_verbosity' -c 'SHOW max_connections' -c 'SHOW jit'
```

Hai giá trị `0` và `terse` giữ số điện thoại, email và địa chỉ của khách ngoài log PostgreSQL (`NFR-04`). Vì vậy log không có dòng `DETAIL` khi câu lệnh lỗi.

Dòng `off` cuối cùng là JIT đã tắt. Khi có nhiều đơn, JIT mất nhiều thời gian biên dịch câu truy vấn của trang Tổng quan hơn là chạy câu đó.

### 9.2 Đưa backup ra ngoài VPS

Khi `.env.backup` có dòng `TP_BACKUP_LOCAL_ONLY=1`, backup chỉ nằm trên chính VPS. Hỏng VPS là mất hết đơn và khách.

1. Tạo một bucket riêng tư có giao diện S3. **Bucket phải đặt tại Việt Nam**, vì dữ liệu khách không được ra nước ngoài (`DEC-19`). Không dùng Cloudflare R2 hay vùng nước ngoài của AWS cho backup, dù file đã mã hóa. Owner chọn nhà cung cấp, nên khác với nơi đặt VPS, và xin họ xác nhận bằng văn bản nơi đặt máy chủ lưu trữ (cổng `G24`).
2. Tạo khóa truy cập chỉ cho bucket đó, có quyền ghi và đọc. Đặt quy tắc tự xóa ở bucket sau 370 ngày (giải thích ngay dưới danh sách này). Bật khóa chống xóa (object lock) nếu có, để người chiếm được VPS không xóa được backup.
3. Mở `sudo nano /etc/teapremium/.env.backup`. Điền `S3_BACKUP_URI` (dạng `s3://<tên bucket>/teapremium`), `S3_ENDPOINT` (bắt đầu bằng `https://`), `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_DEFAULT_REGION`. **Xóa dòng `TP_BACKUP_LOCAL_ONLY=1`.**
4. Chạy `sudo teapremium-release backup` và chờ dòng `Backup complete: <tên>`.
5. Mở trang quản lý của nhà cung cấp. Phải thấy thư mục cùng tên, có đủ hai file `database.dump.age` và `database.dump.age.sha256`.
6. Kiểm những thứ phải cất ngoài VPS, ở hai nơi: khóa riêng `teapremium-backup.key`, hai file `active.pfx` và `active.password`, nội dung các file `/etc/teapremium/.env.*`. Thiếu khóa riêng thì không ai mở được backup.
7. Mỗi tháng tải một bản về máy riêng của Owner, để nguyên dạng mã hóa.

Hạn giữ theo spec 06 mục 6 là 14 bản ngày, 8 bản tuần và 12 bản tháng. Quy tắc của bucket chỉ xóa theo tuổi file, không biết chọn bản tuần hay bản tháng. Đặt ngắn hơn 12 tháng thì mất bản tháng. Vì vậy tạm giữ mọi bản 370 ngày: đủ các bản spec cần, đổi lại tốn chỗ hơn. Muốn giữ đúng số bản thì cần thêm script dọn, hiện chưa có.

### 9.3 Diễn tập khôi phục

Diễn tập trên máy cá nhân có Docker Desktop. Cách này không đụng tới VPS. Làm trước khi mở bán, sau đó mỗi tháng một lần. File tải về và database tạm chứa dữ liệu khách thật, nên dùng máy của Owner và xóa ngay khi xong.

1. Tạo thư mục `D:\khoi-phuc\backups`. Từ trang quản lý bucket, tải cả thư mục backup mới nhất vào đó, giữ nguyên tên thư mục và tên hai file. Phải tải từ bucket, không chép từ VPS, vì mục đích là thử đúng bản nằm ngoài VPS.
2. Chép khóa riêng vào `D:\khoi-phuc\teapremium-backup.key`.
3. Mở PowerShell tại thư mục mã nguồn, thay tên backup ở dòng đầu rồi chạy cả đoạn:

```powershell
$backup = '20300130T193000Z-AbCd1234'
$dir = 'D:/khoi-phuc'
$start = Get-Date
docker build -t khoi-phuc-backup:local -f infra/Dockerfile.release-backup .
$password = [Guid]::NewGuid().ToString('N')
function Save($name, $lines) { [IO.File]::WriteAllLines("$dir/$name", [string[]]$lines) }
Save '.env.restore-postgres' @("POSTGRES_PASSWORD=$password", "TP_OWNER_PASSWORD=o$password", "TP_APP_PASSWORD=a$password", "TP_READONLY_PASSWORD=r$password")
Save '.env.restore' @("PGPASSWORD=$password")
Save '.env.compose' @('TP_IMAGE_PREFIX=khoi-phuc', 'APP_VERSION=local', "TP_CONFIG_DIR=$dir", "TP_BACKUP_DIR=$dir/backups",
    "TP_RESTORE_KEY_FILE=$dir/teapremium-backup.key", 'TP_RESTORE_DATABASE=teapremium_restore_dien_tap')
$compose = @('compose', '--env-file', "$dir/.env.compose", '-p', 'khoi-phuc', '-f', 'infra/compose.restore.yml', '--profile', 'tools')
docker @compose up -d --wait restore-db
docker @compose run --rm --no-deps restore $backup
"Ket qua: $LASTEXITCODE, thoi gian: $((Get-Date) - $start)"
```

4. Đạt khi có `Ket qua: 0`. Dòng cuối của phần khôi phục in ba số cách nhau bởi dấu `|`: số đơn, số khách, tổng tồn. So với số trên VPS lúc backup:

```bash
sudo docker exec -i teapremium-postgres-1 psql -U postgres -d teapremium < /opt/teapremium/app/infra/release/verify-restore.sql
```

5. Dọn sạch, kể cả khi lỗi. Lệnh đầu xóa database tạm, lệnh sau xóa file tải về và bản sao của khóa:

```powershell
docker @compose down --volumes
Remove-Item -Recurse -Force 'D:/khoi-phuc'
```

6. Ghi lại ngày, tên backup, ba số đối chiếu và thời gian làm. Mục tiêu là khôi phục xong trong 4 giờ.

| Báo lỗi | Ý nghĩa |
|---|---|
| `Encrypted backup checksum mismatch.` | File tải về hỏng hoặc thiếu. Tải lại. |
| `no identity matched any of the recipients` | Sai khóa. Tìm đúng khóa đi với `AGE_RECIPIENT` trong `.env.backup`. |
| `Restore target must be a fresh, provisioned database.` | Lần trước chưa dọn. Chạy `docker @compose down --volumes` rồi làm lại bước 3. |

Cách trên thử được file backup và khóa. Nó không thử lệnh khôi phục trên VPS. Trước khi có khách thật, làm thêm trọn mục 7 trường hợp A một lần trên VPS.

### 9.4 Telegram và giám sát từ ngoài

Làm phần "Bật cảnh báo qua Telegram" ở mục 5 trước. Cảnh báo đó chạy ngay trên VPS, nên VPS tắt thì nó cũng im. Vì vậy cần thêm một dịch vụ bên ngoài gọi vào website.

Owner chọn một dịch vụ có gói miễn phí, ví dụ UptimeRobot, Better Stack hoặc HetrixTools. Đọc điều khoản trước: có gói miễn phí không cho dùng với website bán hàng, và giới hạn hay thay đổi. Tạo ba mục kiểm tra, mỗi 5 phút hoặc nhanh hơn:

| Địa chỉ | Đạt khi | Báo điều gì |
|---|---|---|
| `https://tratamgiao.vn/health/ready` | Mã 200 và có chữ `Healthy` | API và database |
| `https://tratamgiao.vn/` | Mã 200 | Trang bán hàng |
| `https://admin.tratamgiao.vn/login` | Mã 200 | Trang quản trị |

- Bật báo qua Telegram hoặc email của Owner. Đừng dùng email tên miền `tratamgiao.vn`, vì nó có thể hỏng cùng lúc.
- Đặt thời gian chờ từ 30 giây trở lên và báo sau hai lần lỗi liền, để một lần deploy không gây báo động giả.
- Chỉ nhập địa chỉ công khai. Không đưa mật khẩu, khóa hay IP của VPS cho dịch vụ này.
- Thử thật một lần lúc vắng khách: chạy `sudo docker stop teapremium-store-1`, chờ tin báo, rồi mở lại bằng `sudo -u deploy teapremium-release reapply`.

### 9.5 Nhập tỉnh thành, rồi bật email

**Tỉnh thành.** Danh mục trên VPS trống cho tới khi nhập. Lệnh nhập cố ý bị khóa ở production cho tới khi đủ hồ sơ. Làm cùng người lập trình, theo thứ tự:

1. Owner hoặc người được giao đọc biên bản đối chiếu với danh mục của nhà nước và ký xác nhận.
2. Làm xong 9.2 và 9.3. Chỉ được khai `AdministrativeImport__RestoreDrillVerified=true` khi đã khôi phục thử thành công.
3. Chạy backup ngay trước khi nhập, ghi tên và mã SHA-256 của bản đó vào hồ sơ duyệt.
4. Chạy `import-provinces` với `--dry-run`, đọc kế hoạch: đúng số tỉnh, số xã, không xóa gì.
5. Owner duyệt đúng kế hoạch đó, rồi chạy lại với `--plan` và `--approval`. Lệnh hỏi email, mật khẩu và mã TOTP của tài khoản owner trên màn hình.
6. Mở trang đặt hàng, chọn thử vài tỉnh và phường xã.

Cấu hình và định dạng hồ sơ nằm ở [p0-09-implementation.md](../plans/p0-09-implementation.md).

**Email.** Làm phần "Bật email cho khách" ở mục 5. Đơn thử ở bước cuối của phần đó cần có tỉnh thành và ít nhất một sản phẩm đang bán.

### 9.6 Lưu ảnh đã thu nhỏ ở Cloudflare

Trang bán hàng thu nhỏ ảnh ngay trên VPS, tại địa chỉ `/_next/image`. Cloudflare mặc định không lưu địa chỉ này, nên mọi lượt xem ảnh đều tới VPS. Quy tắc dưới để Cloudflare trả ảnh thay.

Trong Cloudflare, mở **Caching → Cache Rules → Create rule**, bấm **Edit expression** và dán:

```text
(http.host eq "tratamgiao.vn" and http.request.uri.path eq "/_next/image" and any(http.request.headers["accept"][*] contains "image/avif"))
```

- **Cache eligibility:** Eligible for cache.
- **Edge TTL:** Use cache-control header if present, bypass cache if not. Không chọn thời gian cố định, vì khi đó trang lỗi cũng có thể bị lưu.
- **Browser TTL:** Respect origin.
- Không đổi phần **Cache key**: địa chỉ ảnh có kèm kích thước trong query, bỏ query là mọi ảnh bị lẫn vào nhau.

Phần `image/avif` là bắt buộc. Cùng một địa chỉ, website trả ảnh AVIF cho trình duyệt mới và WebP hoặc JPEG cho máy cũ. Nếu bỏ điều kiện, máy cũ có thể nhận ảnh AVIF và không hiện được. Với điều kiện này, máy cũ vẫn lấy ảnh từ VPS.

Kiểm tra: mở một trang sản phẩm bằng Chrome, bấm F12, thẻ **Network**, chọn một dòng `image?url=`. Tải lại trang hai lần, phần header phải có `cf-cache-status: HIT`.

Khi ảnh sai vẫn còn hiện, hoặc sau khi mở website cho Google tìm kiếm (ảnh đã lưu còn mang `noindex`), vào **Caching → Configuration → Purge Everything**. Không tạo quy tắc lưu cho trang HTML, `/api/` hay tên miền `admin`.

### 9.7 Đổi tên và tiền tố loại ấm

Database trên VPS được tạo từ bản cũ, nên loại ấm vẫn tên "Ấm", tiền tố `AM`. Bản mới dùng "Ấm tử sa", tiền tố `ATS`, nhưng deploy không ghi đè loại đã có (`GAP-CAT-PREFIX-01`). Mã sản phẩm và thư mục ảnh lấy theo loại lúc tạo, đổi loại sau đó không đổi mã đã cấp. Vì vậy làm bước này **trước khi tạo hoặc import sản phẩm đầu tiên**:

1. Vào Admin, mở **Loại sản phẩm**, chọn loại có mã `teapot`, bấm sửa.
2. Đổi tên thành `Ấm tử sa`, tiền tố SKU thành `ATS`. Giữ nguyên mã `teapot`. Lưu.
3. Mở lại loại đó, phải thấy `SKU: ATS`. Nếu đã là `ATS` từ đầu thì không cần làm gì.
4. Tạo sản phẩm đầu tiên rồi xem mã trước khi nhập tiếp. Ví dụ "Ấm tử sa Tây Thi – Lục Nê 200ml", chất liệu lục nê, dung tích 200 ml phải ra `ATS-TAYTHI-LN-200`.

Nếu lỡ tạo sản phẩm với mã `AM-...`: dừng nhập và báo người lập trình. Mã chỉ sửa tay được khi sản phẩm chưa có nhập xuất kho và chưa có trong đơn nào (`BR-CAT-02`). Ảnh đã tải lên vẫn nằm ở thư mục cũ.

### 9.8 Mở đường cho ảnh đánh giá của khách

Khách tải ảnh đánh giá thẳng từ trình duyệt lên bucket riêng tư của R2. Hai chỗ phải cho phép: website và bucket. Thiếu một trong hai thì khách vẫn gửi được đánh giá bằng chữ, nhưng đính ảnh sẽ báo lỗi. `setup-host.sh` không sửa file `.env.store` đã có, nên VPS dựng từ trước phải thêm tay.

0. VPS dựng từ trước bản này: cài lại cổng nhận bản phát hành sau khi đã deploy bản mới, vì deploy không tự cập nhật `/usr/local/bin/teapremium-release` (mục 6). Bỏ qua bước này thì dòng `WARNING` ở bước 3 không bao giờ hiện, kể cả khi địa chỉ sai. Xem lại thay đổi trong `infra/release/` trước, chạy lúc vắng khách vì lệnh có thể cập nhật và khởi động lại Docker. Lệnh dùng lại đúng hai khóa SSH đang có:

```bash
cd /opt/teapremium/app
sudo env ADMIN_SSH_KEY="$(cat /etc/ssh/authorized_keys.d/tpadmin)" DEPLOY_SSH_KEY="$(cat /etc/ssh/authorized_keys.d/deploy)" sh infra/release/setup-host.sh install
```

1. Xem địa chỉ R2 mà API đang dùng:

```bash
sudo grep '^MediaStorage__Endpoint=' /etc/teapremium/.env.api
```

2. Mở `sudo nano /etc/teapremium/.env.store`. Thêm dòng `MEDIA_UPLOAD_ORIGIN=` với đúng địa chỉ đó, dạng `https://<mã tài khoản>.r2.cloudflarestorage.com`. Không thêm tên bucket hay đường dẫn phía sau.
3. Áp dụng: `sudo -u deploy teapremium-release reapply`. Không cần build lại. Nếu còn dòng `WARNING: MEDIA_UPLOAD_ORIGIN...` thì hai địa chỉ chưa giống nhau. Không thấy dòng này chỉ có nghĩa khi đã làm bước 0.
4. Trong Cloudflare, mở **R2 → bucket riêng tư** (tên ở `MediaStorage__Private__Bucket`) **→ Settings → CORS Policy**. Danh sách `AllowedOrigins` phải có cả website và trang quản trị:

```json
[
  {
    "AllowedOrigins": ["https://tratamgiao.vn", "https://admin.tratamgiao.vn"],
    "AllowedMethods": ["PUT", "GET", "HEAD"],
    "AllowedHeaders": ["Content-Type"],
    "ExposeHeaders": ["ETag"],
    "MaxAgeSeconds": 600
  }
]
```

Chỉ sửa bucket riêng tư. Không dùng `*`, và không cho `PUT` ở bucket công khai (xem [media-r2.md](../runbooks/media-r2.md)).

5. Thử thật: mở một link đánh giá của đơn thử, đính một ảnh, phải thấy ảnh hiện trong form. Nếu lỗi, bấm F12, thẻ **Console**: dòng có `Content Security Policy` là sai bước 2, dòng có `CORS` là sai bước 4.

Chạy trên VPS và R2 thật: `NOT_RUN`.

### 9.9 Nghệ nhân, chất liệu đã lưu trữ từ trước

Bản mới tự chuyển link cũ về trang danh sách khi lưu trữ một nghệ nhân hoặc chất liệu đã từng công khai (`BR-CAT-08` mục 5). Mục lưu trữ từ trước bản này chưa có chuyển hướng nên link cũ vẫn báo không tìm thấy.

1. Vào Admin, mở **Nghệ nhân**, lọc trạng thái **Đã lưu trữ**.
2. Mở từng mục đã từng công khai, bấm **Lưu thay đổi**, không cần sửa gì.
3. Mở link cũ của mục đó trên website, phải về trang danh sách nghệ nhân.
4. Làm tương tự ở **Chất liệu**.

Chạy trên VPS thật: `NOT_RUN`.
