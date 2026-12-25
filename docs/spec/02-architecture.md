# 02 — Kiến trúc

## 1. Tổng quan

```
                Internet
                   │
        Cloudflare (DNS, CDN, WAF, cache ảnh)
                   │
           VPS Việt Nam ── Caddy (TLS, reverse proxy)
           ├── shop.<domain>   → web-store  (Next.js, SSR/ISR)     /api/* → api
           ├── admin.<domain>  → web-admin  (Next.js, client-heavy) /api/* → api
           └── api (ASP.NET Core .NET 10, 1 process: HTTP + background workers)
                   │
              PostgreSQL 17 (cùng VPS, volume riêng)

  media.<domain> → Cloudflare R2 (ảnh sản phẩm/bài viết, public read)
  Backup        → object storage tại VN (mã hóa age)
  Email         → SMTP provider · Telegram Bot API (thông báo shop)
```

- **Một API, một database, một process** chạy cả HTTP và job nền (`BackgroundService`).
- Hai app Next.js tách biệt (DEC-15): storefront tối ưu SEO và cache; admin không cần SEO, luôn sau đăng nhập.
- Trình duyệt luôn gọi API **cùng origin** (`https://shop.<domain>/api/...`, `https://admin.<domain>/api/...`); Caddy chuyển tiếp (DEC-16). Không có BFF.
- Storefront render server-side gọi API qua mạng nội bộ Docker (`http://api:8080`).

## 2. Cấu trúc repository

```
teapremium/
├─ backend/
│  ├─ src/
│  │  ├─ TeaPremium.Domain/            # entity, value object, enum, domain rule. Không phụ thuộc package nào.
│  │  ├─ TeaPremium.Application/       # use case (command/query + handler), interface port, DTO, validation.
│  │  ├─ TeaPremium.Infrastructure/    # EF Core, Npgsql, R2, SMTP, Telegram, providers, job, outbox.
│  │  └─ TeaPremium.Api/               # endpoint, auth, middleware, Program.cs, CLI commands.
│  └─ tests/
│     ├─ TeaPremium.UnitTests/         # domain + application (fake ports)
│     ├─ TeaPremium.IntegrationTests/  # Testcontainers PostgreSQL + WebApplicationFactory
│     └─ TeaPremium.ArchitectureTests/ # NetArchTest: luật phụ thuộc
├─ apps/
│  ├─ store/                           # Next.js storefront
│  └─ admin/                           # Next.js admin
├─ packages/
│  └─ api-client/                      # TS types sinh từ OpenAPI (openapi-typescript), dùng chung 2 app
├─ infra/
│  ├─ compose.dev.yml
│  ├─ compose.prod.yml
│  ├─ caddy/Caddyfile
│  ├─ postgres/init-roles.sql
│  └─ backup/ (backup.sh, restore-drill.sh)
├─ docs/spec/                          # bộ spec này
└─ .github/workflows/ (ci.yml, deploy.yml)
```

Trong mỗi project backend, **tổ chức theo module trước, theo kỹ thuật sau**:

```
TeaPremium.Domain/Catalog/Product.cs
TeaPremium.Domain/Inventory/StockLevel.cs
TeaPremium.Application/Orders/PlaceWebOrder/PlaceWebOrderCommand.cs
TeaPremium.Application/Orders/PlaceWebOrder/PlaceWebOrderHandler.cs
TeaPremium.Application/Orders/PlaceWebOrder/PlaceWebOrderValidator.cs
TeaPremium.Infrastructure/Persistence/Configurations/Orders/OrderConfiguration.cs
TeaPremium.Api/Endpoints/Admin/OrdersEndpoints.cs
```

## 3. Luật phụ thuộc (kiểm bằng ArchitectureTests)

1. `Domain` không tham chiếu project/package nào (trừ BCL).
2. `Application` chỉ tham chiếu `Domain` và các package trừu tượng (`Microsoft.Extensions.*.Abstractions`, `FluentValidation`). **Không** tham chiếu EF Core.
3. `Infrastructure` tham chiếu `Application`, `Domain`.
4. `Api` tham chiếu `Application`, `Infrastructure` (chỉ để đăng ký DI).
5. **Ranh giới module:** handler của module A không đọc/ghi trực tiếp bảng của module B. Muốn dùng thì gọi interface do module B công bố trong `Application/<B>/Contracts/` (ví dụ `IInventoryReservations`, `ICustomerResolver`, `IPricingCalculator`).
   Ngoại lệ được phép: query báo cáo (`Application/Reports`) được đọc nhiều schema, **chỉ đọc**.
6. Endpoint không chứa nghiệp vụ: chỉ bind input → gọi handler → map kết quả.

## 4. Mẫu use case

Không dùng MediatR. Mỗi use case:

```csharp
public sealed record ConfirmOrderCommand(Guid OrderId, string RowVersion) : ICommand<OrderDto>;

public sealed class ConfirmOrderHandler(IOrderRepository orders, IUnitOfWork uow, IClock clock, ICurrentActor actor)
    : ICommandHandler<ConfirmOrderCommand, OrderDto>
{
    public async Task<Result<OrderDto>> Handle(ConfirmOrderCommand cmd, CancellationToken ct) { ... }
}
```

- `ICommandHandler<TCommand, TResult>` / `IQueryHandler<TQuery, TResult>` tự định nghĩa, đăng ký DI bằng scan assembly.
- Trả về `Result<T>` với lỗi kiểu `Error(code, message, type)`; `type ∈ {validation, not_found, conflict, forbidden, business_rule}`. Không ném exception cho lỗi nghiệp vụ dự kiến.
- Validation input bằng FluentValidation trước khi vào handler (pipeline decorator).
- Domain invariant kiểm trong entity (method của entity ném `DomainException` → map thành `business_rule`).
- Application **không** thấy `DbContext`/`DbSet`. Application chỉ thấy repository/port theo module (ví dụ `IOrderRepository`, `IStockRepository`) và `IUnitOfWork`; Infrastructure hiện thực bằng EF Core. Repository chỉ load/save aggregate, **không chứa luật nghiệp vụ**. Query đọc phức tạp dùng `I<Module>Queries` hiện thực ở Infrastructure, trả DTO trực tiếp.

## 5. Cross-cutting

### 5.1 Tiền và thời gian
- `Money` trong Domain là `readonly record struct Money(long Vnd)`; cấm số âm trừ khi field cho phép (điều chỉnh).
- `IClock` (bọc `TimeProvider`) — **không** gọi `DateTime.Now`/`DateTimeOffset.UtcNow` trực tiếp (ArchitectureTests chặn).
- `BusinessCalendar` chuyển UTC ↔ ngày giờ Việt Nam (`Asia/Ho_Chi_Minh`, UTC+7, không DST). Kỳ báo cáo là khoảng nửa mở `[from, to)` theo ngày Việt Nam.

### 5.2 Giao dịch và đồng thời
- Mỗi command chạy trong **một transaction** (`IUnitOfWork.ExecuteAsync`).
- Adapter DB của P0-04 dùng cùng `DbContext`/transaction cho command, cho phép nhiều `SaveChanges` trong transaction; trước commit Result thành công phải lưu các thay đổi EF còn pending. Result lỗi, exception hoặc cancellation phải rollback cả thay đổi đã save trong transaction. Giữ nguyên contract `IUnitOfWork` của P0-03.
- Khóa lạc quan: các aggregate sửa được từ Admin (`products`, `variants`, `orders`, `customers`, `campaigns`) dùng `xmin` làm concurrency token; API trả `rowVersion` chuỗi mờ (nguồn xmin uint; IAM giữ ConcurrencyStamp riêng, không lộ SecurityStamp); client gửi lại, không phân tích; lệch → HTTP 409 `concurrency_conflict`.
- Tồn kho dùng **UPDATE có điều kiện nguyên tử**, không đọc-rồi-ghi:
  ```sql
  UPDATE inventory.stock_levels
     SET reserved = reserved + @qty, updated_at = now()
   WHERE variant_id = @id AND on_hand - reserved >= @qty;
  -- 0 dòng bị ảnh hưởng → hết hàng
  ```
  Khi giữ nhiều variant trong 1 đơn, xử lý theo thứ tự `variant_id` tăng dần để tránh deadlock.

### 5.3 Idempotency
- Header `Idempotency-Key` (UUID) bắt buộc trên endpoint **[idem]**. Có thể thêm đúng một header `Idempotency-Mode: replay-only` để chỉ phát lại kết quả. Bỏ header giữ hành vi hiện hành cho lần gửi đầu. Mode sai hoặc lặp trả `400 validation_failed`. Mode nằm ngoài fingerprint của request.
- Bảng `platform.idempotency_keys(key, scope, request_hash, response_status, response_body, created_at)`. Dưới khóa giao dịch của cùng actor, thao tác và key, receipt còn hạn khi `created_at >= thời điểm kiểm - 48 giờ`, kể cả đúng mốc. Cùng fingerprint trả kết quả và `Location` ban đầu nếu có. Fingerprint khác trên receipt còn hạn trả `409 idempotency_key_reused`.
- Với `replay-only`, receipt thiếu hoặc quá hạn trả `409 idempotency_reconciliation_required`. Đường phát lại không chạy lệnh nghiệp vụ, tạo reservation hay gia hạn receipt.

### 5.4 Audit
- `SaveChanges` interceptor ghi `platform.audit_logs` cho mọi entity **đã chủ động đánh dấu** `[Audited]`: entity, id, action, actor (staff/customer/system), thay đổi trước/sau theo field, correlation id. **Phạm vi v1:** bật audit cho giá, kho/sổ kho, trạng thái đơn/hoàn tiền, quyền nhân viên, settings, consent/xóa/sửa thông tin khách nhạy cảm; không đánh dấu toàn bộ entity hoặc log thao tác đọc/UI. Giữ những entity đã audit ở P0, chỉ bổ sung theo feature có yêu cầu. Không tắt audit đang chạy bằng comment code.
- Định danh audit: entity có khóa chính UUID dùng `entity_id`; khóa chính TEXT dùng `entity_key`; **đúng một** trường có giá trị, `entity_key` không rỗng. Không tự ép UUID sang TEXT. `entity_type` là tên bảng ổn định gồm schema, ví dụ `platform.settings`, không phải tên lớp C#; đổi tên lớp không đổi lịch sử audit. Đổi tên bảng DB phải có chính sách tương thích truy vấn lịch sử được duyệt trước. Audit là tham chiếu lịch sử đa loại, không đặt FK chung tới mọi bảng nguồn.
- Nếu về sau một entity khóa ghép được đánh dấu `[Audited]`, biểu diễn khóa trong `entity_key` phải xác định, không va chạm và tương thích với log cũ qua các phiên bản; task đánh dấu entity đó phải định nghĩa định dạng và test tương ứng. P0-04 không xây framework serialize khóa ghép.
- Giá trị trước/sau được lọc theo **bảng phân loại field/path cho từng `entity_type`** (`Safe`/`Pii`/`Secret`). Field/path chưa khai báo → `[redacted]`, áp dụng đệ quy JSON/object/array, không để tên key không tin cậy chứa PII lọt log. Mỗi task đánh dấu `[Audited]` khai báo phân loại và test. Các ứng viên Safe như slug/SKU/code, tên sản phẩm, tiền/số lượng/trạng thái/thời điểm phải được xét **cụ thể từng entity và kiểu giá trị**, không whitelist toàn cục bằng tên/hậu tố. Tên nghệ nhân là tên người → Pii mặc định; muốn audit nguyên văn phải có quyết định riêng. Tên/SĐT/email/địa chỉ người, free-text note, token/secret luôn che; không tự coi tên material/product là Safe nếu có nội dung nhạy cảm. Giữ nguyên phân loại settings/bank/credential hiện có, audit cùng transaction và identity UUID/TEXT G26. Quy trình sửa quyền/khôi phục ngoại tuyến về sau vẫn phải che secret/PII, không ghi raw lý do/operator vào changes.
- Thay đổi nghiệp vụ được audit và bản ghi audit phải nằm cùng transaction: audit thất bại thì không commit thay đổi nghiệp vụ. Tuân theo `IUnitOfWork.ExecuteAsync` (commit chỉ khi Result thành công; rollback khi Result lỗi, exception hoặc cancellation). Raw SQL ngoài interceptor không tự có audit, nên thao tác trên bảng `[Audited]` phải đi qua đường có audit hoặc cơ chế được đặc tả riêng.
- Cấm `ExecuteUpdate/ExecuteDelete` trên bảng có audit, **trừ** `stock_levels` (đã có sổ `stock_movements`) và các job dọn dẹp ghi rõ trong spec.
- DB: role ứng dụng không có quyền `UPDATE/DELETE/TRUNCATE` trên `platform.audit_logs` và `inventory.stock_movements`.

### 5.5 Outbox, sự kiện và job nền
- Thay đổi cần tác động bên ngoài (email, Telegram, sau này webhook/SePay/GHN) ghi `platform.outbox_messages` **trong cùng transaction**.
- `OutboxDispatcher` (BackgroundService) lấy batch bằng `FOR UPDATE SKIP LOCKED`, gửi, đánh dấu `processed_at`; lỗi thì tăng `attempts`, backoff lũy thừa, tối đa 10 lần rồi `dead`.
- Sự kiện nội bộ trong cùng process (ví dụ `OrderDelivered` → cập nhật chỉ số khách, xét giới thiệu) cũng đi qua outbox để chạy lại được.
- P1-10 có consumer InventoryAlert nội bộ idempotent ngay khi phát message, xử lý và hoàn tất an toàn không cần Telegram. Lỗi theo backoff/giới hạn 10 lần/dead ở trên; không treo thiếu handler. P2-13 chỉ gửi cảnh báo hiện tại/digest, không phát lại message P1 cũ; test duplicate/error/exhaustion và stale alerts.
- Job định kỳ (`PeriodicJob`), mỗi job giữ `pg_try_advisory_lock` riêng để an toàn khi chạy nhiều instance:

| Job | Chu kỳ | Việc |
|---|---|---|
| `ExpireUnpaidOrders` | 5 phút | BR-ORD-05 (giữ session advisory lock riêng của `PeriodicJob`, lọc lô `<= 100` đơn qua LINQ tuân thủ `JobExecutionGuard`, xử lý từng đơn qua use case / `IUnitOfWork` độc lập) |
| `ExpireCarts` | Gộp vào `DataRetention` (03:00 VN) | (owner-approved P3-01) gộp dọn giỏ hết hạn vào `DataRetentionJob`, không tạo job xóa ngầm mỗi giờ |
| `ExpireUploadSessions` | 1 giờ | dọn upload dở |
| `RecomputeCustomerStats` | 02:00 hằng ngày | đối chiếu chỉ số khách (sự kiện cập nhật realtime, job này sửa lệch) |
| `ActivateScheduledPrices` | 5 phút | P3-09 revalidate cache khi giá KM bắt đầu/kết thúc, trước khi bật cache giá/tồn |
| `QualifyReferrals` | 1 giờ | BR-MKT-07 |
| `DataRetention` | 03:00 hằng ngày (giờ VN) | BR-CRM-12 (dọn giỏ hết hạn, `notification_logs`, `upload_sessions` trạng thái `expired` theo `retention.*`; fail-closed dry-run cho tới khi bật `DataRetention:DeletionEnabled`) |
| `PurgeIdempotencyKeys` | 1 giờ | xóa key > 48h |

### 5.6 Provider mở rộng
```csharp
public interface IPaymentProvider {
    string Code { get; }                                   // "manual_bank_transfer", "cod", sau này "sepay"
    PaymentInstructions BuildInstructions(OrderPaymentContext ctx);   // QR payload, nội dung CK
    Task<WebhookResult> HandleWebhookAsync(HttpRequest req, CancellationToken ct); // manual: NotSupported
}
public interface IShippingProvider {
    string Code { get; }                                   // "manual", sau này "ghn", "ghtk"
    Task<ShippingQuote?> QuoteAsync(ShippingQuoteRequest r, CancellationToken ct); // manual: null → dùng phí đồng giá
    Task<CreateShipmentResult> CreateAsync(CreateShipmentRequest r, CancellationToken ct); // manual: dùng mã do người nhập
    Task<WebhookResult> HandleWebhookAsync(HttpRequest req, CancellationToken ct);
}
public interface INotificationChannel { string Code { get; } Task SendAsync(Notification n, CancellationToken ct); } // email, telegram
public interface IOtpSender { ... }   // giai đoạn 5
```
Webhook đầu vào (giai đoạn 5) lưu thô vào `platform.inbound_webhooks` (unique theo `provider + external_id`) rồi mới xử lý → idempotent.

### 5.7 VietQR
Sinh payload EMVCo theo chuẩn VietQR (NAPAS) **tại server** từ cấu hình `bank_bin`, `account_number`, `account_name`, số tiền, nội dung = mã đơn. Không gọi dịch vụ ngoài. Trả về chuỗi payload; frontend render QR bằng thư viện (ví dụ `qrcode`). Có unit test CRC16.

### 5.8 Cache storefront
- P1-14 trả product list/detail động với `Cache-Control: no-store`, tính giá và tồn lúc đọc, giữ hợp đồng `StorefrontInvalidate`. P3-09 nghiệm thu cache đã làm nóng qua mốc lịch giá, tồn 0 ↔ dương và lowStock 3 ↔ 4 trước khi bật cache giá/tồn. P3-15 sở hữu cache và parity của Merchant Feed.
- Storefront dùng fetch có tag (`product:{slug}`, `category:{slug}`, `catalog`, `stock`, `settings`, `article:{slug}`) và `revalidate` mặc định 300s.
- API phát sự kiện outbox `StorefrontInvalidate(tags[])` khi publish/sửa sản phẩm, giá, KM, tồn chuyển 0↔>0 (nhãn theo BR-INV-12), bài viết, settings. Dispatcher gọi `POST http://store:3000/api/revalidate` (secret nội bộ) → `revalidateTag`.
- Sitemap và feed Merchant cache theo tag `sitemap`, `feed` (làm mới khi có `StorefrontInvalidate` liên quan, tối đa 1 giờ).
- Trang giỏ, checkout, tài khoản, tra đơn: **không cache**.
- Tồn kho và giá trên trang sản phẩm có thể trễ ≤ 5 phút; **checkout luôn kiểm lại** giá và tồn tại API.

### 5.9 Lỗi và logging
- Lỗi trả `application/problem+json` (RFC 9457) có `code` máy đọc được (xem `05-api.md §1`).
- Log JSON ra stdout, có `correlation_id`; không log body request; middleware che PII.
- Health: `/health/live` (process), `/health/ready` (DB + migration đã áp đủ).

### 5.10 Upload ảnh và evidence
- Upload intent kiểm whitelist ảnh jpeg/png/webp/avif ≤15 MiB; chỉ purpose=evidence thêm mp4/quicktime ≤50 MiB, giới hạn bytes đúng schema.sql. Ảnh evidence vẫn ≤15 MiB. R2 bucket/token tách dev/prod, token theo bucket/quyền object tối thiểu; không key toàn quyền trong app (D6).
- PUT presigned R2 hết hạn 10 phút; complete kiểm object thực bằng HEAD và nội dung/MIME, kích thước đúng intent; đọc width/height cho ảnh. Không tin đuôi file/Content-Type client, sai không tạo asset công khai. Evidence bucket private, chỉ ký GET sau kiểm quyền/đối tượng, hết hạn ≤10 phút; không domain public.
- Intent nhận `productId?` hoặc `folder?` + `slugHint?` theo BR-SEO-82, validate/sanitize; thư mục sản phẩm chỉ do server ghép từ sản phẩm có thật; fallback evidence/branding không chứa PII và không lấy email/tên khách làm key. Purpose phải khớp permission (05 §4.2).
- Biến thể ảnh dùng Cloudflare Image Resizing hoặc Next Image loader; DB lưu bản gốc. Kiểm provider/permissions thực tế tại P1-02, không suy từ owner có tài khoản.

## 6. Xác thực

| | Nhân viên | Khách hàng |
|---|---|---|
| Lưu trữ | ASP.NET Core Identity, schema `iam` | Bảng riêng `crm.customer_accounts`, `crm.customer_logins`; băm mật khẩu bằng `PasswordHasher<CustomerAccount>` |
| Cookie | `__Host-tp_admin`, chỉ trên `admin.<domain>`, sliding 8 giờ, tuyệt đối 7 ngày | `__Host-tp_customer`, chỉ trên `shop.<domain>`, sliding 30 ngày |
| Scheme | `AdminCookie` | `CustomerCookie` |
| CSRF | Antiforgery: cookie + header `X-CSRF-TOKEN` cho mọi method không an toàn | Như bên trái, cho các endpoint `account/*`, `cart/*`, `checkout/*` |
| 2 lớp | TOTP (bắt buộc với owner) | Không |
| Google | Không | OpenID Connect (giai đoạn 2) |

- Endpoint `admin/*` chỉ chấp nhận scheme `AdminCookie`; `account/*` chỉ `CustomerCookie`. Không có token trong localStorage.
- Rate limit (theo IP thật qua header `CF-Connecting-IP` chỉ khi request đến từ dải IP Cloudflare đã cấu hình ở Caddy):
  đăng nhập 10/phút/IP và 5 lần sai/15 phút/tài khoản; đặt đơn 10/phút/IP; tra đơn 20/phút/IP; đăng ký 5/giờ/IP.

B01/BR-IAM-07/08: owner Production vẫn bắt buộc TOTP và đổi mật khẩu; chỉ một owner là điều kiện tối thiểu. Không phát triển recovery CLI/owner coverage flag ở P0. Tạo thêm owner qua Admin API có `staff.manage` + CSRF là lựa chọn, không phải gate; không chia sẻ tài khoản. Nếu mất TOTP, xử lý ngoại tuyến qua SSH với operator được ủy quyền, backup và thao tác Identity-aware, không tự sửa các cột TOTP/stamp bằng SQL tay. HTTPS/backup và đăng nhập owner thực tế phải được nghiệm thu trước dữ liệu thật/go-live.

## 7. Phân quyền

Permission là claim; policy theo permission. Role → permission seed bằng migration.

| Permission | owner | sales | content |
|---|:-:|:-:|:-:|
| `catalog.read` | ✓ | ✓ | ✓ |
| `catalog.write` (sản phẩm, ảnh, thuộc tính, SEO) | ✓ |  | ✓ |
| `catalog.publish` | ✓ |  | ✓ |
| `pricing.write` (giá bán, giá KM) | ✓ |  |  |
| `costs.read` (giá vốn, lãi) | ✓ |  |  |
| `inventory.read` | ✓ | ✓ | ✓ (chỉ còn/hết) |
| `inventory.write` (nhập kho, điều chỉnh, kiểm kê) | ✓ | ✓ |  |
| `inventory.approve` (duyệt kiểm kê, điều chỉnh lớn) | ✓ |  |  |
| `orders.read` / `orders.write` | ✓ | ✓ |  |
| `orders.override_price` (sửa giá dòng) | ✓ | ✓ |  |
| `payments.write` (ghi nhận, đối soát) | ✓ | ✓ |  |
| `refunds.write` | ✓ |  |  |
| `returns.write` | ✓ | ✓ |  |
| `customers.read` / `customers.write` | ✓ | ✓ |  |
| `customers.export` / `customers.erase` / `customers.merge` | ✓ |  |  |
| `marketing.write` (chiến dịch, link) | ✓ | ✓ |  |
| `marketing.spend` (chi phí marketing) | ✓ |  |  |
| `content.write` / `content.publish` | ✓ |  | ✓ |
| `finance.read` / `finance.write` | ✓ |  |  |
| `settings.write` | ✓ |  |  |
| `staff.manage` | ✓ |  |  |
| `audit.read` | ✓ |  |  |

**Lọc field theo quyền:** DTO trả cho người không có `costs.read` **không chứa** `unit_cost`, `avg_cost`, `gross_profit`... (không phải chỉ ẩn ở UI). Có integration test cho mỗi endpoint trả giá vốn.

## 8. Cấu hình và secret

- Cấu hình qua biến môi trường; file `.env` chỉ ở máy chủ, quyền 600, không commit.
- Secret: chuỗi kết nối DB, khóa R2, SMTP, Telegram bot token, Google client secret, revalidate secret, khóa Data Protection.
- Data Protection: lưu khóa trong DB (`PersistKeysToDbContext`), `SetApplicationName("teapremium")`, bảo vệ khóa bằng chứng chỉ X.509 lưu trong secret (để chạy được nhiều instance sau này).
- Cấu hình nghiệp vụ (phí ship, ngưỡng freeship, giờ giữ hàng, tài khoản ngân hàng) lưu DB `platform.settings`, sửa qua Admin, có audit.

## 9. Frontend

- **Chung:** TypeScript strict, Next.js App Router, Tailwind, `packages/api-client` sinh từ OpenAPI của API (`/openapi/v1.json`), không viết tay type DTO.
- **Admin (`apps/admin`):** shadcn/ui, TanStack Query + TanStack Table, React Hook Form + Zod, Tiptap cho rich text. Ưu tiên chức năng và tốc độ thao tác, mobile dùng được.
- **Store (`apps/store`):** bản base: layout, trang chủ đơn giản, danh mục/lọc, chi tiết sản phẩm, giỏ, checkout, xác nhận + QR, tra đơn, tài khoản, bài viết, trang nghệ nhân/chất liệu, trang chính sách. UX/visual làm lại sau → tách component trình bày khỏi data-fetching để thay giao diện không đụng logic.

## 10. Chiến lược test

| Tầng | Công cụ | Bắt buộc cho |
|---|---|---|
| Unit | xUnit, FluentAssertions | Mọi BR trong Domain/Application; tính tiền; state machine; VietQR CRC; chuẩn hóa SĐT |
| Integration | Testcontainers PostgreSQL, WebApplicationFactory | Endpoint, phân quyền, lọc field giá vốn, idempotency, xmin 409, audit, migration áp từ rỗng |
| Đồng thời | Integration, `Task.WhenAll` 20 request | NFR-02 giữ hàng độc bản; idempotency song song |
| Kiến trúc | NetArchTest | §3 và cấm `DateTime.Now` |
| E2E (giai đoạn 2+) | Playwright | Đặt đơn COD, đặt đơn QR + admin xác nhận, hủy tự động |
