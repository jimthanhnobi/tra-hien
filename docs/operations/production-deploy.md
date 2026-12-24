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

Mở `/etc/teapremium/.env.backup` trên VPS, thay mọi giá trị `CHANGE_ME`: `AGE_RECIPIENT` là dòng khóa công khai, còn lại là thông tin object storage. VPS từ chối mọi bản phát hành khi còn `CHANGE_ME`. Bỏ dấu `#` và điền `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`: thiếu hai dòng này thì backup lỗi hoặc ổ đĩa sắp đầy mà không có tin báo.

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
- **Sửa cổng nhận bản phát hành.** `remote-release.sh`, `edge-firewall.sh`, `setup-host.sh` và các lịch chạy (backup, kiểm ổ đĩa) không tự cập nhật theo deploy. Người quản trị xem lại thay đổi rồi chạy lại `setup-host.sh install`. Cấu hình PostgreSQL trong `compose.prod.yml` cũng cần áp dụng bằng tay trong giờ bảo trì.

### Cập nhật PostgreSQL và Caddy

VPS ghim đúng một bản của hai image này trong `/etc/teapremium/.env.compose` từ ngày cài, và deploy không tự đổi. Dependabot cũng không thấy hai bản này. Nên cập nhật mỗi tháng một lần, và ngay khi có bản vá bảo mật.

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
- Website gián đoạn vài giây khi thay ứng dụng, vì chỉ có một VPS.
- VPS giữ image của hai bản gần nhất và bản backup cục bộ 14 ngày. Hạn giữ dài hơn đặt ở object storage.
