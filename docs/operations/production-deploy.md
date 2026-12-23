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

Mở `/etc/teapremium/.env.backup` trên VPS, thay mọi giá trị `CHANGE_ME`: `AGE_RECIPIENT` là dòng khóa công khai, còn lại là thông tin object storage. VPS từ chối mọi bản phát hành khi còn `CHANGE_ME`. Bỏ dấu `#` và điền `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`: thiếu hai dòng này thì backup lỗi mà không có tin báo.

Chép `/etc/teapremium/iam/active.pfx` và `active.password` ra nơi an toàn, tách khỏi bản backup.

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

Sau đó làm tiếp theo [p3-10-infrastructure.md](p3-10-infrastructure.md) và [p3-12-golive-checklist.md](p3-12-golive-checklist.md): tạo tài khoản owner và TOTP, thử backup và khôi phục, nhập dữ liệu tỉnh thành. Website giữ `noindex` cho tới khi Owner ký cutover.

Kiểm tra tường lửa từ một máy ngoài VPS. Lệnh này phải hết giờ, không được trả về trang nào:

```powershell
curl.exe -k --max-time 10 https://<IP VPS>/
```

## 6. Xử lý sự cố

Các lệnh chạy trên VPS bằng tài khoản `tpadmin`.

| Việc | Lệnh |
|---|---|
| Xem log lần deploy gần nhất | `sudo sh -c 'tail -n 80 "$(ls -t /var/log/teapremium/*.log \| head -n 1)"'` |
| Áp dụng sau khi sửa `/etc/teapremium` | `sudo -u deploy teapremium-release reapply` |
| Backup ngay | `sudo teapremium-release backup` |
| Xem đang chạy qua Cloudflare hay chạy thẳng | `sudo teapremium-release edge` |
| Chạy thẳng, không qua Cloudflare | `sudo teapremium-release edge direct` |
| Quay lại chạy qua Cloudflare | `sudo teapremium-release edge cloudflare` |
| Ghi nhận phần migration đã chạy xong | `sudo -u deploy teapremium-release accept-database` |
| Xem lịch và kết quả backup | `systemctl list-timers teapremium-backup.timer; journalctl -u teapremium-backup` |

- **VPS tắt đột ngột giữa lúc deploy.** Lệnh tiếp theo (deploy, `reapply` hoặc backup đêm) tự dọn khóa sót và đưa mã nguồn về đúng bản đã ghi nhận. Chạy `reapply` để website trở lại bản đó ngay.
- **`An earlier migration did not finish.`** Bản trước có nhiều migration, một phần đã chạy xong rồi dừng. Đọc log để biết migration nào lỗi. Trước khi ghi nhận, kiểm migration lỗi có để lại bảng, cột hay index dở dang không. Migration chạy trong transaction thì không để lại gì. Nếu có phần dở dang, xử lý xong rồi mới chạy `accept-database`: lệnh này so lịch sử migration với phần đầu của danh sách đang chạy dở, **không phát hiện được phần dở dang** và sẽ ghi luôn cấu trúc hiện có làm chuẩn. Sau đó sửa migration bị lỗi ở PR mới và deploy. Giữ nguyên các migration đã chạy xong.
- **`The database does not match the finished part of the interrupted migration.`** Lịch sử migration không khớp danh sách đang chạy dở, hoặc chưa có migration mới nào chạy xong nhưng cấu trúc đã đổi. Không sửa file trạng thái cho qua. Tìm phần thay đổi dở dang, hoặc khôi phục backup.
- **`Database drift from the recorded known-good schema.`** Cấu trúc cơ sở dữ liệu bị đổi ngoài quy trình deploy. Tìm ai hoặc lệnh nào đã đổi và trả về như cũ trước khi deploy.
- **Telegram báo backup đêm không hoàn tất.** Xem `journalctl -u teapremium-backup`, xử lý lỗi rồi chạy backup ngay bằng lệnh ở bảng trên.
- **`Candidate migrations are not an extension of the applied migrations.`** Bản mới sửa, xóa hoặc chèn một migration đã chạy. Trả migration cũ về nguyên trạng và thêm migration mới.
- **Lần deploy đầu lỗi sau khi đã chạy migration.** Database không còn trống nên không khởi tạo lại được. Khi chắc chắn chưa có dữ liệu thật, Owner duyệt xóa volume `teapremium_pgdata` rồi làm lại mục 5.
- **Cloudflare đổi dải IP.** Sửa `infra/caddy/production-servers.caddy` qua PR, deploy, rồi chạy lại `setup-host.sh config` và `sudo teapremium-edge-firewall`.
- **Docker không khởi động.** Tường lửa chạy trước Docker. Nếu không đặt được luật thì Docker không chạy và website đóng, thay vì mở cho mọi địa chỉ. Chạy `sudo teapremium-edge-firewall` để xem lỗi, sửa rồi `sudo systemctl restart docker`.
- **Sửa cổng nhận bản phát hành.** `remote-release.sh`, `edge-firewall.sh` và `setup-host.sh` không tự cập nhật theo deploy. Người quản trị xem lại thay đổi rồi chạy lại `setup-host.sh install`. Cấu hình PostgreSQL trong `compose.prod.yml` cũng cần áp dụng bằng tay trong giờ bảo trì.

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

## 7. Giới hạn đã biết

- Tự quay lui chỉ an toàn khi migration là additive: thêm bảng, thêm cột cho phép trống hoặc có mặc định. Hệ thống chặn việc sửa migration đã chạy, kể cả migration của một bản đã quay lui, nhưng không đọc được ý nghĩa của migration mới. Người duyệt PR phải kiểm điều này, tóm tắt deploy có nhắc lại.
- Website gián đoạn vài giây khi thay ứng dụng, vì chỉ có một VPS.
- VPS giữ image của hai bản gần nhất và bản backup cục bộ 14 ngày. Hạn giữ dài hơn đặt ở object storage.
