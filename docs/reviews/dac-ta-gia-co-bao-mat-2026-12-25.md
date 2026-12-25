# Đặc tả gia cố bảo mật Trà Hiên V2

- **Ngày:** 25/12/2026 · **Trạng thái:** Q1 đến Q15 đã `OWNER_APPROVED`, Q16 đến Q22 do người viết spec chốt theo ủy quyền của Owner, cùng ngày 25/12/2026; chưa code
- **Code đã đọc:** `main` tại `74b3e8d` và PR #113 tại `eddd463`. Mọi đường dẫn và tên hàm dưới đây lấy theo PR #113.
- **Phạm vi:** kho, đơn hàng, tài khoản, web bán hàng, trang quản trị, máy chủ, GitHub.
- **Người đọc:** người code và test phần này.

## 1. Kết luận

Không tìm thấy lỗi mất dữ liệu, chiếm quyền quản trị, sửa giá từ phía khách hay ghi tiền hai lần (không có mức P0, P1). Các việc dưới đây là gia cố, mức P2 và P3.

Kết quả đến từ việc đọc code, chưa chạy thử tấn công. Mục nào ghi **"cần chạy thử"** thì phải tái hiện trước khi sửa; không tái hiện được thì ghi lại và dừng.

## 2. Trước khi bắt đầu

1. **Chờ PR #113 merge vào `main`**, rồi mới tạo nhánh từ `main`. Nhiều file và test nhắc ở đây chỉ có trong PR đó.
2. Mỗi gói ở mục 4 là **một nhánh và một PR**. Làm theo thứ tự gói; gói 5, 7, 8 và 9 độc lập; gói 6 độc lập trừ mục 6.5 và 6.6, cần lệnh ở mục 1.4.
3. Đọc `AGENTS.md` và `docs/WORKFLOW.md`. Tất cả các gói thuộc **Tier A**, nên cần người soát độc lập trước khi publish.
4. Mã **Q** ở tiêu đề mỗi mục trỏ tới quyết định ở mục 3 (Q16 đến Q22 do người viết spec chốt theo ủy quyền, riêng Q19 Owner tự chọn). Tất cả đã chốt, không phải chờ. Riêng Q8 và Q10 có điều kiện, xem cột "Quyết định".
5. Owner đã cho sửa `docs/spec/` đúng theo các quyết định này. Sửa trong cùng PR với code, chỉ ở dòng quy tắc được nêu. Muốn đổi thêm chỗ khác thì hỏi Owner.
6. Đổi API thì chạy `./scripts/verify-linux.ps1 -Mode api -WriteBack` để sinh lại `packages/api-client`, rồi cập nhật test trong `backend/tests/TeaPremium.IntegrationTests/OpenApi/`.
7. Thêm migration thì tạo file mới có `Down`, cập nhật `docs/spec/schema.sql`, `docs/spec/03-database.md` và `ExpectedMigrationHistory.cs`. Không sửa migration cũ.

**Cách viết test chung:** mỗi mục phải có ít nhất một test đỏ trên code cũ và xanh sau khi sửa. Test tích hợp chạy trên PostgreSQL thật như các test đang có. Không chạy thử trên web thật.

## 3. Quyết định của Owner

Q1 đến Q15: Owner duyệt toàn bộ theo đề xuất ngày 25/12/2026.

| Mã | Nội dung | Quyết định |
|---|---|---|
| Q1 | Nhập sai mật khẩu 5 lần thì khóa **đăng nhập mới** 15 phút, còn phiên đang làm việc giữ nguyên? (`BR-IAM-01`) | Có |
| Q2 | Khách đổi email tài khoản phải nhập mật khẩu hiện tại? Tài khoản chỉ dùng Google thì đặt mật khẩu trước. | Có |
| Q3 | Đơn COD trên web: giới hạn số món độc bản mỗi đơn và báo nhân viên khi đơn chờ quá lâu, hay tự hủy? (`BR-CRT-09`, `BR-ORD-05`) | Tối đa 3 món độc bản mỗi đơn, báo trong tin tổng hợp sáng khi chờ quá 24 giờ, chưa tự hủy |
| Q4 | Khi xóa dữ liệu khách, xóa thêm những trường nào? Bảng ở mục 3.5 (`BR-CRM-11`) | Theo cột "Cách xử lý" của bảng; phần chứng từ hỏi thêm tư vấn thuế và pháp lý (`G24`) |
| Q5 | Khách vãng lai đặt bằng SĐT đã có hồ sơ: còn được điền email trống và bật nhận tin cho hồ sơ đó không? (`BR-CRT-07`, `BR-CRM-09`) Khách đã đăng nhập, chưa có đơn nào đã giao, có được ghi người giới thiệu không? (`BR-MKT-05`) | Vãng lai: không, chỉ khi hồ sơ mới tạo. Đã đăng nhập đúng tài khoản: có |
| Q6 | Ảnh của đánh giá bị từ chối giữ bao lâu? | Xóa sau 30 ngày; duyệt lại sau đó thì không còn ảnh |
| Q7 | Ảnh khách gửi trong đánh giá không đi qua bộ tối ưu ảnh? (ngoại lệ của `BR-SEO-84`) | Có, chỉ riêng ảnh đánh giá |
| Q8 | Web bán hàng dùng CSP có nonce như `06-infrastructure.md` mục 4 yêu cầu? Hồ sơ P3-18 từng chọn không dùng. | Có, sau khi đo tốc độ không giảm |
| Q9 | Chuyển log container từ `json-file` sang `journald` để không mất khi deploy? (`06-infrastructure.md` mục 3) | Có |
| Q10 | Khi nào bật `DataRetention__DeletionEnabled=true` để dọn dữ liệu cũ? | Sau khi tư vấn pháp lý chốt thời hạn (`G24`) |
| Q11 | Khi SĐT của khách thật đã bị người khác đăng ký tài khoản, nhân viên gỡ tài khoản đó rồi khách thật đăng ký lại bằng cách nào? | Đặt tài khoản cũ thành `disabled`, bỏ `login_phone`, tách khỏi hồ sơ, để khách thật đăng ký lại như bình thường. Tài khoản đã có đơn thì không gỡ tự động, chuyển Owner xem |
| Q12 | Sửa chữ của `BR-IAM-04`: tài khoản chưa xác minh thấy "địa chỉ **do chính tài khoản đó tạo**", thay cho "địa chỉ tạo sau thời điểm tạo tài khoản"? | Có |
| Q13 | Tin tổng hợp sáng báo số lần nhân viên giảm kho bằng tay? | Có |
| Q14 | Màn Cảnh báo kho hiện cả lệch số đang giữ? | Có |
| Q15 | Đồng ý thêm vào spec các quy định mới: giới hạn số lần gọi ở mục 3.2 và 5.3d (`02-architecture.md` mục 6), mã chống ghi trùng bắt buộc ở mục 7.1 (`05-api.md`), tin Telegram và thư báo mới ở mục 1.3 và 2.1 (`BR-PLT-03`)? | Có |

Bảy câu thêm sau khi đọc nốt phần Admin, nhập tệp và báo cáo. Ngày 25/12/2026 Owner giao người viết spec tự chọn cách hợp lý cho phần logic kho, web và thiết kế rồi ghi rõ, riêng phần dữ liệu cá nhân thì theo luật Việt Nam hiện hành và bảo mật. Các câu dưới đây chốt theo đó, Owner không duyệt từng câu; riêng Q19, Owner tự chọn cách hỏi xác nhận:

| Mã | Nội dung | Quyết định và lý do |
|---|---|---|
| Q16 | Từ chối hoàn tiền có ngày sớm hơn ngày giao hàng? (`BR-PAY-07`) | Có, với hoàn do trả hàng và điều chỉnh; hoàn cùng ngày giao vẫn được. Lý do: hoàn tiền không sửa được, gõ nhầm năm làm sai doanh thu hai kỳ |
| Q17 | Làm sao để nhập lại tệp khách cũ không tạo lại người đã xóa, đã gộp hoặc đã đổi SĐT? (`BR-CRM-03`, `BR-CRM-11`, `05-api.md`, `06-infrastructure.md` mục 8) | **Người đã yêu cầu xóa:** đơn hàng và số liệu báo cáo vẫn giữ ở dạng ẩn danh như hiện nay (`FR-CRM-11`); không giữ thêm dấu mã hóa của SĐT; chặn bằng bước xác nhận khi nhập tệp. **Người đã gộp hoặc đổi SĐT:** lưu dấu mã hóa của số cũ, xóa cùng lúc khi khách yêu cầu xóa. Lý do và căn cứ luật ở mục 8.5 |
| Q18 | Đổi các API ở mục 8.1, 8.3, 8.6 và thêm giới hạn báo cáo nặng ở mục 8.9? (`05-api.md`, `02-architecture.md` mục 6) | Có. Lý do: ghi trùng tiền và ghi đè dữ liệu chỉ chặn chắc được ở máy chủ |
| Q19 | Chặn gõ nhầm số tiền chi phí thế nào? | **Hỏi xác nhận** khi khoản chi từ 100 triệu đồng (Owner chọn cách hỏi xác nhận; mức 100 triệu do người viết spec đề xuất). Máy chủ vẫn giữ trần 100 tỷ đồng để tránh tràn số |
| Q20 | Sửa loại sản phẩm, thuộc tính thì hàng đang bán xử lý thế nào? (`BR-CAT-04`, `05-api.md`) | Loại đã tắt chỉ chặn tạo mới, đổi sang loại đó và công khai. Đổi trục biến thể không khóa hàng đang bán. Không cho đổi mã mà trang chủ đề đang dùng. Lý do: sửa một chỗ trong danh mục không được làm kẹt hàng đang bán hay làm trống trang |
| Q21 | Thêm vào `05-api.md`: tra tồn theo mã (mục 9.3), tên người làm trong sổ kho (mục 9.7), bỏ trống thời điểm thì dùng giờ máy chủ (mục 9.5)? | Có. Lý do: số tồn, ngày tiền và người chịu trách nhiệm phải lấy đúng từ máy chủ |
| Q22 | Hàng đã ngừng bán có báo tồn thấp không? (`BR-INV-11`) | Không. Lý do: không nhập thêm nữa nên cảnh báo chỉ che mất hàng cần nhập |

## 4. Các gói việc

| Gói | Nội dung | Phần code | Migration |
|---|---|---|---|
| 1 | Tài khoản nhân viên và cảnh báo | Backend | Không |
| 2 | Tài khoản khách | Backend, web, admin | Có |
| 3 | Đặt hàng, thanh toán, xóa dữ liệu | Backend, admin | Có thể |
| 4 | Ảnh tải lên | Backend, web | Không |
| 5 | Web bán hàng | Web, một phần backend | Không |
| 6 | Máy chủ, GitHub, sao lưu | `infra/`, `.github/`, tài liệu | Không |
| 7 | Kho | Backend, admin | Không |
| 8 | Thao tác nhân viên, nhập tệp, báo cáo | Backend, admin | Có, ở mục 8.5 phần 2 |
| 9 | Danh mục, ô ngày giờ, số liệu Admin | Backend, admin | Không |

---

## Gói 1. Tài khoản nhân viên và cảnh báo

### 1.1 Khóa đăng nhập không làm rớt phiên đang làm việc · P2 · Q1

**Vì sao.** Ai biết email của nhân viên cũng có thể nhập sai 5 lần, làm người đó văng khỏi phiên và bị khóa 15 phút, rồi lặp lại. Giới hạn 10 lần/phút/IP không chặn được việc này.

**File:** `backend/src/TeaPremium.Infrastructure/Iam/StaffIdentity.cs`

**Làm:**
- `FailedAsync` nhận thêm tham số cho biết lần sai đến từ đâu.
  - Từ `LoginAsync`: đặt `LockoutEnd`, xóa bộ đếm, **không** gọi `UpdateSecurityStampAsync`.
  - Từ `ChangePasswordAsync` và các thao tác trong phiên: giữ như hiện nay, tức khóa và đổi stamp.
- Tách `Usable` thành hai điều kiện:
  - Đăng nhập mới: `IsActive` và không bị khóa.
  - Phiên đang có: `IsActive` và `LockoutEnd != DateTimeOffset.MaxValue`. Giá trị `MaxValue` là khi owner chủ động khóa nhân viên, phải luôn chặn.
- Dùng điều kiện phiên cho `SessionAsync`, `CanManageAsync`, `ChangePasswordAsync`, `SetupTotpAsync` và bước xác nhận TOTP. Chỉ `LoginAsync` dùng điều kiện đăng nhập.
- Dùng **hai bộ đếm riêng** cho đăng nhập sai và nhập sai trong phiên. Hiện cả hai chung `FailedInstants`, nên người ngoài nhập sai 4 lần rồi nhân viên gõ nhầm 1 lần là vẫn bị văng.
- `PatchAsync` vẫn đổi stamp ngay khi owner khóa, đổi vai trò, đặt lại mật khẩu. Chỉ sửa câu đếm owner còn lại: khóa tạm 15 phút vẫn tính là owner; chỉ loại `IsActive = false` và `LockoutEnd = MaxValue`. Không sửa thì khi A đang bị khóa tạm, A không khóa được owner B (`last_active_owner`).

**Test** (`StaffIamTests.cs`, sửa test `T04T05BR_IAM_01FiveFailuresLockExactly15MinutesAndRevokeSessions`):
- 5 lần đăng nhập sai: phiên đang mở vẫn gọi được API; đăng nhập đúng mật khẩu bị từ chối trong 15 phút và được lại đúng khi hết hạn.
- Nhập sai mật khẩu hiện tại 5 lần ở màn đổi mật khẩu: phiên bị thu hồi.
- Owner khóa nhân viên: phiên của người đó bị từ chối ngay.
- Owner đang bị khóa đăng nhập nhưng còn phiên: vẫn khóa được nhân viên khác và khóa được owner thứ hai.
- 4 lần đăng nhập sai cộng 1 lần sai trong phiên: phiên vẫn còn.
- Owner duy nhất vẫn không tự khóa hay bỏ vai trò của mình được.

### 1.2 Đăng nhập nhân viên tốn thời gian như nhau ở mọi nhánh · P3

**Vì sao.** Tài khoản đang khóa hoặc ngừng hoạt động được trả lời ngay mà không băm mật khẩu, còn email không tồn tại thì có băm. Chênh thời gian cho biết email nào có thật.

**File:** cùng file, `LoginAsync`. Nhánh `user is null || !Usable(user)` cũng gọi `VerifyHashedPassword` với `DummyPasswordHash` như nhánh không tìm thấy email.

**Test:** dùng `IPasswordHasher` giả có đếm. Bốn trường hợp (email lạ, bị khóa, ngừng hoạt động, sai mật khẩu) đều băm đúng một lần và trả cùng một nội dung lỗi.

### 1.3 Ghi nhật ký và cảnh báo sự kiện bảo mật · P2 · tin Telegram Q15

**Vì sao.** Hiện khi có người dò mật khẩu, log chỉ có mã trạng thái và mã tra cứu, không có địa chỉ hay loại sự kiện. Không ai được báo khi có owner mới hay tài khoản bị khóa.

**Ghi log có cấu trúc** (dùng `LoggerMessage.Define` như `CorrelationIdMiddleware`), mỗi dòng gồm tên sự kiện, `correlation_id`, địa chỉ theo `ClientAddressKey.From`:

| Sự kiện | Khi nào | Thêm trường |
|---|---|---|
| `StaffLoginRejected` | Đăng nhập nhân viên thất bại | không ghi email |
| `StaffLockedOut` | Đủ 5 lần sai | `staff_id` |
| `RateLimited` | Bộ giới hạn trả 429 (`OnRejected` trong `AdminSecurity.cs`) | tên policy, không ghi query |
| `AdminPermissionDenied` | API quản trị trả 403 | `staff_id`, tên quyền |

Không ghi email, SĐT, mật khẩu, token, địa chỉ trang đầy đủ hay nội dung request.

**Gửi Telegram** qua outbox, theo đúng mẫu `TechnicalAlertNotifier` (`backend/src/TeaPremium.Infrastructure/Notifications/NotificationDeliveryHandler.cs`):
- Tài khoản nhân viên bị khóa do nhập sai: tối đa một tin mỗi tài khoản mỗi giờ.
- Có người được cấp vai trò `owner`.
- Owner đặt lại mật khẩu cho nhân viên.

Tin chỉ ghi tên hiển thị của nhân viên, loại sự kiện, giờ Việt Nam. Telegram chưa cấu hình thì bỏ qua, không làm hỏng thao tác chính.

**Test:** 5 lần sai tạo 1 dòng `StaffLockedOut` và 1 tin; sai thêm trong giờ đó không tạo tin thứ hai; cấp quyền owner tạo tin trong cùng transaction, thao tác bị hủy thì không có tin; log của các test này không chứa email hay mật khẩu đã dùng.

### 1.4 Lệnh thu hồi mọi phiên đăng nhập · P2

Cần khi lộ bí mật hoặc sau khi khôi phục dữ liệu. Thêm lệnh dòng lệnh `revoke-all-sessions` trong `Program.cs`, cạnh `rotate-data-protection-key`:
- Đổi `SecurityStamp` của mọi tài khoản nhân viên (và `ConcurrencyStamp`) cùng mọi tài khoản khách, trong một transaction.
- In số tài khoản đã đổi, không in email hay SĐT. Ghi một dòng audit với actor `system`.
- Chỉ chạy ở Production khi có tham số `--yes`; thiếu thì in hướng dẫn và thoát mã 1.
- **Không** đụng tới bộ khóa Data Protection, vì nó còn bảo vệ mã TOTP của nhân viên.

**Test:** cookie cũ của nhân viên và khách nhận 401; đăng nhập lại với TOTP cũ vẫn được; thiếu `--yes` thì không đổi gì.

### 1.5 Chốt danh sách API không cần đăng nhập · P3

Hiện mọi API quản trị đều có kiểm quyền. Thêm test để API thêm sau này không bị bỏ sót: liệt kê mọi endpoint từ `EndpointDataSource`, so với danh sách cố định trong test.
- Đường dẫn `/api/v1/admin/*` phải có policy, trừ `auth/csrf` và `auth/login`.
- Endpoint `AllowAnonymous` khác phải nằm trong danh sách; thêm mới mà quên thì test đỏ và in đường dẫn.

Đặt cạnh `StoreSecurityTests.cs`.

---

## Gói 2. Tài khoản khách

### 2.1 Đổi email phải xác nhận mật khẩu · P2 · Q2 · thư báo Q15

**Vì sao.** Người đang cầm phiên của khách (máy dùng chung, máy cho mượn) đổi được email, xác minh email của họ, dùng "quên mật khẩu" rồi giữ luôn tài khoản. Việc này đi vòng qua bước hỏi mật khẩu ở màn đổi mật khẩu.

**File:** `PatchAccountProfileHandler` (`backend/src/TeaPremium.Application/Crm/CustomerAccountHandlers.cs`), `PATCH /api/v1/account/profile` (`backend/src/TeaPremium.Api/Account/AccountEndpoints.cs`), màn tài khoản `apps/store/src/components/account-dashboard-client.tsx`.

**Hành vi:**

| Trường hợp | Kết quả |
|---|---|
| Chỉ đổi họ tên | Không hỏi mật khẩu |
| Gửi email trùng email hiện tại (sau chuẩn hóa) | Coi như không đổi, không hỏi mật khẩu |
| Đổi hoặc xóa email, thiếu `currentPassword` | 400 `validation_failed`, lỗi trường `currentPassword` = `required` |
| Sai mật khẩu | 400 `validation_failed`, lỗi trường `currentPassword` = `invalid_current_password`, email không đổi |
| Tài khoản chưa có mật khẩu (chỉ Google) | `password_not_set`, dùng lại đúng thông báo của màn đổi mật khẩu |
| Đúng mật khẩu | Đổi email, `EmailVerifiedAt = null` như hiện nay |

- Kiểm mật khẩu **trước** khi kiểm email trùng.
- Gắn giới hạn `AccountPasswordChangeRateLimitPolicy` (5 lần/15 phút/tài khoản), dùng chung bộ đếm với màn đổi mật khẩu. Tên hiển thị và email đang chung một API, nên tách `POST /api/v1/account/profile/change-email` là cách gọn nhất để giới hạn không ảnh hưởng việc đổi tên; khi đó `PATCH profile` từ chối trường `email`.
- Email cũ đã xác minh thì gửi thư báo tới **địa chỉ cũ**: "Email tài khoản vừa được đổi. Nếu không phải bạn, hãy liên hệ shop." Không ghi email mới trong thư. Thêm mẫu thư mới cạnh `AccountPasswordReset`.
- Form: chỉ hiện ô "Mật khẩu hiện tại" khi email khác ban đầu. Lỗi giữ nguyên nội dung đã nhập.

**Test:** đủ 6 dòng trong bảng; lần thứ 6 trong 15 phút trả 429; thư báo tới địa chỉ cũ đúng một lần; phiên hiện tại vẫn dùng được; test trình duyệt cho form ở cỡ điện thoại.

### 2.2 Email chưa xác minh không chặn chủ thật · P3

**Vì sao.** Người lạ đăng ký bằng email của người khác thì chủ email đăng nhập Google sẽ bị báo `account_email_not_verified`, đăng ký thì bị báo email đã dùng.

**File:** nhánh "Case 2" trong handler Google callback (`CustomerAccountHandlers.cs`).

**Làm:** khi Google xác nhận email (`identity.EmailVerified`) mà tài khoản đang giữ email đó **chưa** xác minh:
1. Lấy khóa dòng tài khoản đó (`LockByEmailAsync` đã làm), bỏ `Email`, ghi audit.
2. Tiếp tục luồng như thể chưa có tài khoản nào dùng email này.
3. **Không** liên kết Google vào tài khoản cũ.

Hai bên đều đã xác minh thì giữ luồng liên kết tự động hiện nay. Google báo email chưa xác minh thì giữ lỗi hiện nay.

**Test:** tài khoản cũ mất email và không có dòng `customer_logins` mới; mật khẩu và đơn của nó không đổi; người dùng Google vào được luồng tạo tài khoản; hai yêu cầu song song chỉ bỏ email một lần.

### 2.3 Giãn cách thư tài khoản theo từng người nhận · P3

Hiện chỉ giới hạn theo địa chỉ mạng. Thêm khoảng cách tối thiểu **2 phút** cho mỗi tài khoản và mỗi loại thư (đặt lại mật khẩu, xác minh email), kiểm trước `AccountEmailOutbox.Enqueue`.
- Dựa trên outbox hoặc `notification_logs` đang có, không thêm bảng.
- Trong khoảng này vẫn trả **202 với cùng nội dung**, để không lộ email có tồn tại hay không.

**Test:** gọi hai lần liền nhau được hai lần 202 và một thư; sau 2 phút (đồng hồ giả) gửi được thư mới; email không tồn tại trả lời giống hệt.

### 2.4 Địa chỉ khách phải biết tài khoản nào tạo ra · P2 · Q12

**Vì sao.** Đăng ký không cần OTP. Người lạ đăng ký bằng SĐT của khách chưa có tài khoản; sau đó nhân viên thêm địa chỉ vào hồ sơ khách. `IsAddressVisibleToAccount` chỉ so thời gian tạo, nên người lạ thấy tên, SĐT, số nhà mới đó, còn sửa và xóa được. Ngoài ra, đặt địa chỉ mặc định của tài khoản chưa xác minh làm mất dấu mặc định của địa chỉ cũ mà họ không được thấy.

**Dữ liệu:** migration thêm `crm.customer_addresses.created_by_account_id uuid NULL REFERENCES crm.customer_accounts(id) ON DELETE SET NULL`. Dòng cũ để `NULL`, tức không rõ người tạo và coi như của shop. `Down` bỏ cột.

**Làm:**
- Ghi cột này khi **tài khoản** tạo địa chỉ: `CreateAccountAddressAsync` (`EfCustomerAccountStore.cs`) và `SaveCheckoutAddressAsync` (`EfStoreCheckoutCustomerPort.cs`). Địa chỉ nhân viên thêm (`EfCustomerStore.CreateAddressAsync`) để `NULL`.
- Đổi `CustomerAccountRules.IsAddressVisibleToAccount`: đã mở khóa thì thấy hết; chưa mở khóa thì chỉ thấy khi `created_by_account_id` là chính mình. Hồ sơ do chính lần đăng ký đó tạo cũng theo luật này, vì nhân viên vẫn có thể thêm địa chỉ vào đó.
- Áp dụng ở cả bốn chỗ: liệt kê, xem một, sửa, xóa. Kiểm lại lựa chọn địa chỉ ở trang thanh toán.
- Khi chưa mở khóa, `ClearDefaultAddressAsync` chỉ bỏ mặc định của địa chỉ do chính tài khoản tạo. Index `ux_customer_default_address` cho một mặc định mỗi khách: nếu mặc định đang thuộc địa chỉ bị ẩn thì lưu địa chỉ mới với `is_default = false` và trả đúng giá trị đó, không báo lỗi lộ có địa chỉ ẩn.
- Tài khoản chưa xác minh đã tạo địa chỉ trước migration sẽ tạm không thấy địa chỉ đó. Chấp nhận, hoặc điền lại cho hồ sơ không có dòng audit nào do nhân viên thêm địa chỉ.

**Test** (`CustomerAccountTests.cs`, `CustomerTagsAddressesAndSecurityTests.cs`): đăng ký, nhân viên thêm địa chỉ, tài khoản thấy danh sách rỗng, `PATCH` và `DELETE` trả 404; sau khi xác minh thì thấy; dấu mặc định cũ còn nguyên; địa chỉ tự tạo vẫn dùng bình thường; migration Up/Down/Up.

### 2.5 Xác minh SĐT không mở nhầm tài khoản người lạ · P2 · Q11

**Vì sao.** Người lạ đăng ký bằng SĐT khách thật. Khách thật gọi shop, nhân viên thấy đúng số nên bấm "Xác minh". Tài khoản của **người lạ** được mở khóa và xem được đơn, địa chỉ, voucher cũ. Khách thật thì không đăng ký được vì số đã dùng.

**Làm, phần 1:**
- Hộp thoại xác minh trong `apps/admin/src/components/customers/customer-detail-screen.tsx`: hiện ngày tạo tài khoản và email dạng che bớt. Thêm ô bắt buộc: "Khách xác nhận chính họ đã tạo tài khoản web này".
- API nhận thêm `customerConfirmedAccount: true`; thiếu hoặc `false` thì trả lỗi kiểm tra dữ liệu. Ghi giá trị này vào audit `RecordPhoneVerified`.
- Sửa ghi chú mẫu cho khớp.

**Làm, phần 2 (sau mục 2.4):** thêm hành động "Không phải tài khoản của khách", cùng quyền với xác minh, bắt buộc lý do. Trong một transaction, khóa theo đúng thứ tự của `VerifyAccountPhoneByStaffAsync` rồi: đặt `status = disabled`, bỏ `login_phone`, email, mật khẩu, xóa `customer_logins`, đổi stamp, ghi audit. Vì `customer_accounts.customer_id` là `UNIQUE NOT NULL`, phải chuyển tài khoản cũ sang một hồ sơ mới để khách thật đăng ký lại được. Hồ sơ mới đặt `contact_status = 'erased'`, `erased_at` là lúc làm, `full_name = '[Đã xóa]'`, vì ràng buộc `ck_customer_contact` không cho hồ sơ đang hoạt động mà thiếu cả SĐT lẫn tên Zalo. Đã từng mở khóa thì hỏi lại trước khi làm.

Đơn mà tài khoản đó đã đặt đang nằm **trong hồ sơ khách thật**, vì đơn của người đăng nhập luôn gắn với hồ sơ của tài khoản (`BR-CRT-07`). Để nguyên thì khách thật sẽ thấy địa chỉ của người lạ. Vì vậy tài khoản đã có đơn (`orders.customer_account_id`) thì hệ thống từ chối gỡ và báo nhân viên chuyển Owner xử lý từng trường hợp. Phải kiểm "đã có đơn" **sau khi** đã khóa dòng khách, để đơn đặt cùng lúc không lọt qua.

Địa chỉ người lạ đã lưu cũng nằm trong hồ sơ khách thật:
- Trong cùng transaction, xóa các địa chỉ có `created_by_account_id` là tài khoản bị gỡ (cột thêm ở mục 2.4). Địa chỉ do shop thêm giữ nguyên.
- Địa chỉ có trước migration mang `NULL`, không rõ ai tạo. Hộp thoại liệt kê các địa chỉ tạo sau ngày tạo tài khoản để nhân viên xem và xử lý.
- Hồ sơ do chính lần đăng ký đó tạo ra, hoặc tài khoản từng được mở khóa: họ tên và đồng ý nhận tin cũng có thể là của người lạ. Hộp thoại nhắc nhân viên hỏi lại khách và sửa.

**Test:** thiếu xác nhận thì không mở khóa; tài khoản đã có đơn thì bị từ chối, không đổi gì; đặt đơn và gỡ cùng lúc thì chỉ một việc thành công; sau khi gỡ, đăng ký lại và xác minh, khách thật không thấy địa chỉ của người lạ, còn địa chỉ do shop thêm vẫn đủ; sau khi gỡ, cookie và mật khẩu cũ trả 401, SĐT đăng ký lại được và tài khoản mới chưa thấy lịch sử; hai nhân viên bấm cùng lúc chỉ một người thành công; test giao diện theo `docs/design-system/ADMIN_UI_FOUNDATION.md`.

---

## Gói 3. Đặt hàng, thanh toán và xóa dữ liệu khách

### 3.1 Đơn COD không giữ hàng vô thời hạn · P2 · Q3

**Vì sao.** Giới hạn hiện nay chỉ tính theo SĐT khách tự gõ, không xác minh. Đổi số là đếm lại từ đầu; còn lại 10 đơn/phút/IP. Một đơn chứa tới 50 dòng, nên một đơn COD ảo khóa được rất nhiều món độc bản cho tới khi nhân viên hủy tay.

**File:** `backend/src/TeaPremium.Application/Orders/StoreCheckoutUseCases.cs`, tin tổng hợp sáng.

**Làm:**
- Đơn web COD có quá **3 dòng hàng độc bản** (`IsUniquePiece`) bị từ chối với mã `too_many_unique_items`, thông báo: "Mỗi đơn thanh toán khi nhận hàng tối đa 3 món độc bản. Vui lòng bớt món hoặc chọn chuyển khoản." Kiểm sau khi đã khóa biến thể, trước khi giữ hàng. Quote trả cùng cảnh báo để khách biết sớm.
- Số 3 là cài đặt `orders.cod_max_unique_items` có giá trị mặc định, theo cách các cài đặt đơn hàng khác đang làm.
- Tin tổng hợp sáng thêm dòng: số đơn COD web `pending` quá 24 giờ và số món độc bản đang bị giữ. Danh sách đơn trong Admin lọc được nhóm này.

Không tự hủy đơn COD. Owner đã chọn chỉ giới hạn và báo nhân viên.

**Test:** 3 món thì đặt được, 4 món thì bị từ chối và không giữ hàng, không tạo khách; đơn chuyển khoản không bị ảnh hưởng; tin tổng hợp đếm đúng ở mốc 24 giờ. Đơn COD chờ quá 24 giờ vẫn giữ nguyên trạng thái và số hàng đang giữ.

### 3.2 Đếm số lần đặt hàng bị từ chối theo địa chỉ mạng · P3 · Q15

**Vì sao.** Mã lỗi khi đặt hàng có thể cho biết một SĐT có phải khách cũ hay không. Lần đặt bị từ chối không tạo đơn nên giới hạn theo SĐT không đếm. Quote đã cố ý không nhận SĐT để tránh việc này (`G10`).

**Làm:** đếm các lần `POST store/checkout/orders` trả lỗi liên quan tới khách hoặc mã (`referral_not_eligible`, `referral_self_not_allowed`, `voucher_not_for_customer`, `voucher_customer_limit`) theo `ClientAddressKey`. Quá **10 lần/giờ** thì trong 1 giờ trả 429 `rate_limited` cho các lần đặt **có gửi mã giới thiệu hoặc mã giảm giá** từ địa chỉ đó. Đơn không có mã vẫn đặt được, vì nhiều khách có thể dùng chung một địa chỉ mạng. Dùng lại cách đếm lần sai của `StoreOrderLookupEndpoints.cs`. Giữ nguyên mã lỗi theo `BR-MKT-05`.

**Test:** lần thứ 11 có mã, với SĐT khác nhau, nhận 429; cùng lúc đó đơn không có mã từ địa chỉ ấy vẫn thành công; hai địa chỉ không chung bộ đếm; đặt hàng thành công không bị đếm; lỗi `price_changed` thông thường không bị đếm.

### 3.3 Khách vãng lai không đổi hồ sơ có sẵn · P3 · Q5

**Vì sao.** Chỉ cần biết SĐT của một khách, người đặt hàng vãng lai điền được email vào hồ sơ trống, gán người giới thiệu cho khách cũ, bật nhận tin cho người chưa từng trả lời và ghi đè nguồn, bằng chứng của đồng ý đã có.

**File:** `backend/src/TeaPremium.Infrastructure/Crm/EfStoreCheckoutCustomerPort.cs`

**Làm:**
- `EnsureCustomerForWebCheckoutAsync`: chỉ gán `ReferredByCustomerId` khi hồ sơ vừa được tạo trong lần đặt này. Áp dụng cho đơn **vãng lai**. Khách đăng nhập mà `IsProfileOwnerAsync` đúng, chưa có người giới thiệu và đủ điều kiện theo `ReferralRules.IsEligibleReferee` thì vẫn được gán, vì khách vừa đăng ký rồi mới đặt đơn đầu cũng có thể được giới thiệu. Hàm này tính theo đơn **đã giao** và theo việc đã từng được giới thiệu: đơn đầu bị hủy mà không dùng mã thì lần sau vẫn được gán; đơn đầu bị hủy mà đã dùng mã thì không, vì bản ghi `marketing.referrals` vẫn còn. Ghi rõ cả hai trường hợp vào `BR-MKT-05`.
- `GrantCheckoutMarketingConsentAsync`: đồng ý đang là `granted` thì thoát, không ghi đè nguồn, bằng chứng, thời điểm.
- Chỉ gọi `FillMissingEmailIfProvidedAsync` và tạo đồng ý mới khi hồ sơ vừa tạo hoặc `IsProfileOwnerAsync` đúng. Sửa `BR-CRT-07` và `BR-CRM-09`. Email đơn hàng vẫn gửi tới email ghi trên đơn như cũ.

**Test:** đơn vãng lai bằng SĐT có sẵn không đổi người giới thiệu, đồng ý, email của hồ sơ; khách mới vẫn được ghi đủ; khách đăng nhập đúng tài khoản đã mở khóa vẫn cập nhật được; khách vừa đăng ký, chưa mở khóa, đặt đơn đầu có mã giới thiệu thì được ghi người giới thiệu; khách có đơn đầu không dùng mã bị hủy, đặt lại có mã thì vẫn được ghi; khách có đơn đầu đã dùng mã bị hủy, hoặc đã có đơn giao, thì trả `referral_not_eligible` như hiện nay.

### 3.4 Mã giao dịch ngân hàng được chuẩn hóa · P3

`"FT123"` và `"ft 123"` hiện được coi là hai giao dịch khác nhau, nên nhân viên có thể ghi trùng một khoản tiền.

**File:** `backend/src/TeaPremium.Application/Payments/PaymentUseCases.cs`, `backend/src/TeaPremium.Infrastructure/Payments/EfPaymentStores.cs`

**Làm:**
- Thêm một hàm chuẩn hóa duy nhất: bỏ mọi khoảng trắng, đổi chữ hoa. Dùng cho ghi thanh toán và hoàn tiền, trước khi kiểm trùng và trước khi lưu.
- Trước khi sửa dữ liệu cũ, chạy câu lệnh **chỉ đọc** liệt kê các mã sẽ trùng sau chuẩn hóa. Có dòng nào thì dừng và đưa Owner xem. Không tự gộp hay hủy khoản thu.
- Dữ liệu cũ sạch thì thêm migration chuẩn hóa các dòng còn hiệu lực. `Down` không khôi phục được chữ gốc, ghi rõ điều này trong file.
- Form ghi nhận chuyển khoản trong Admin nhắc khi bỏ trống mã giao dịch, không chặn.
- Hoàn tiền trùng mã: cảnh báo, không chặn, vì spec chưa cấm.

**Test:** ghi lần hai khác chữ hoa hoặc khoảng trắng trả đúng lỗi trùng đang có; khoản cũ đã hủy thì ghi lại được; hai yêu cầu song song chỉ một thành công.

### 3.5 Xóa dữ liệu khách đủ mọi chỗ · P2 · Q4

**File:** `backend/src/TeaPremium.Infrastructure/Orders/EfOrderCustomerPrivacyPort.cs` (`AnonymizeCustomerOrdersAsync`), ảnh theo mẫu `DeleteReviewPhotosAsync` trong `backend/src/TeaPremium.Infrastructure/Catalog/EfReviewCustomerPrivacyPort.cs`.

Hiện đã xóa: tên, SĐT, email, dòng địa chỉ, ghi chú của khách trên đơn. Owner đã duyệt xử lý thêm các trường sau:

| Bảng | Trường | Cách xử lý |
|---|---|---|
| `sales.orders` | `internal_note`, `discount_note` | Xóa (`NULL`) |
| `sales.orders`, lịch sử trạng thái | `status_reason`, `reason` | Giữ mã do hệ thống đặt (`payment_expired`…); chữ tự nhập thay bằng `[Đã xóa]` |
| `sales.order_lines` | `price_override_reason` | Thay bằng `[Đã xóa]` (ràng buộc cần ít nhất 3 ký tự) |
| Vận đơn và sự kiện vận đơn | ghi chú | Xóa |
| Đổi trả | `description`, `decision_note` | Thay bằng `[Đã xóa]` hoặc `NULL` tùy cột |
| Đổi trả | ảnh và video bằng chứng | Xóa dòng và xếp hàng xóa tệp |
| Thanh toán, hoàn tiền | `note`, `void_reason`, `reason` | Thay bằng `[Đã xóa]` |
| Thanh toán, hoàn tiền | `bank_reference`, số tiền, ngày | **Giữ**, là chứng từ. Chỉ đổi khi tư vấn thuế, pháp lý có ý kiến khác (`G24`) |

**Làm:**
- Cập nhật trong cùng transaction và cùng thứ tự khóa của lệnh xóa hiện có. Không đổi số tiền, trạng thái, tồn kho.
- Kiểm `CHECK` và `NOT NULL` của từng cột trong `docs/spec/schema.sql` trước khi chọn `NULL` hay chữ thay thế.
- Tệp bằng chứng: xóa dòng liên kết và `media.assets`, đưa khóa tệp vào `DeleteMediaFiles` với đúng `purpose = evidence` (bucket riêng tư). Kiểm handler có hỗ trợ purpose này; chưa có thì bổ sung. Tìm phiên tải theo `asset_id` và bỏ liên kết trước khi xóa, vì `media.upload_sessions.asset_id` trỏ tới `media.assets`. Không tìm theo `created_by` như mẫu ảnh đánh giá: ở ảnh bằng chứng cột đó là nhân viên.
- Audit chỉ ghi số dòng đã xử lý, không chép nội dung cũ.
- Khách đã xóa trước đây: thêm cách chạy lại an toàn cho hồ sơ `erased` để dọn phần còn sót.
- Sửa `BR-CRM-11` theo đúng bảng trên.

**Test** (`CustomerEraseAndExportTests.cs`): điền một chuỗi đánh dấu vào mọi trường chữ tự do liên quan tới khách, xóa, rồi quét các bảng để chắc chuỗi không còn, trừ các cột được duyệt giữ. Tổng tiền và báo cáo lãi lỗ trước và sau bằng nhau. Tệp bằng chứng có lệnh xóa. Chạy lại lần hai không lỗi.

### 3.6 Đếm ảnh đánh giá có khóa · P3 · cần chạy thử

Trong `backend/src/TeaPremium.Infrastructure/Catalog/EfProductReviewStore.cs`, bước xin tải ảnh và bước hoàn tất đếm số ảnh mà chưa khóa dòng đơn hàng; bước gửi đánh giá thì có khóa.

**Làm:** lấy cùng khóa `FOR UPDATE` trên `sales.order_lines` trước khi đếm. Giữ thứ tự khóa dòng đơn trước, phiên tải sau, như ghi chú trong `ExpireUploadSessions.cs`.

**Test:** 6 yêu cầu hoàn tất song song cho cùng dòng đơn, cuối cùng còn tối đa 3 ảnh và không bị khóa chéo.

---

## Gói 4. Ảnh tải lên

### 4.1 Xóa siêu dữ liệu ảnh do nhân viên tải · P3

Ảnh chụp bằng điện thoại có thể mang vị trí GPS. Ảnh đánh giá của khách đã được xử lý; ảnh sản phẩm, bài viết, logo thì chưa.

**File:** `backend/src/TeaPremium.Infrastructure/Media/EfMediaWorkflow.cs`, bước hoàn tất tải lên.

**Làm:** với mọi `purpose` trừ `evidence`, gọi `ImageMetadataSanitizer.Sanitize` trước `validator.ValidateAsync`, theo đúng cách `EfProductReviewStore.cs` đang làm. Hàm trả `null` thì từ chối `upload_content_invalid`. Lưu `ByteSize` và mã SHA-256 của **bản đã xử lý**. Ảnh bằng chứng giữ nguyên từng byte.

**Test:** ảnh JPEG có GPS tải lên với `catalog`: tệp lưu không còn GPS, vẫn đúng chiều xoay và màu; gọi lại lần hai ra cùng kết quả; ảnh `evidence` giữ nguyên byte; PNG và WebP vẫn tải được.

### 4.2 Xử lý lại ảnh đã tải trước đây · P2

Ảnh đánh giá tải lên trước PR #113 chưa được xóa siêu dữ liệu và được đặt lưu đệm một năm. Chưa biết trên máy chủ có ảnh nào thuộc nhóm này không.

**Làm:** thêm lệnh `sanitize-existing-media` trong `Program.cs`, mặc định **chỉ đếm**, có `--apply` mới ghi.
1. Duyệt `media.assets` theo lô, mục `review` trước, rồi tới các mục công khai khác.
2. Tải tệp, xử lý, nếu khác thì ghi dưới **khóa tệp mới**, đổi `storage_key`, kích thước, mã SHA-256 trong transaction, rồi xếp hàng xóa tệp cũ. Khóa mới giúp bản lưu đệm cũ không còn được trang nào dẫn tới.
3. Ảnh dùng trong nội dung bài viết theo đường dẫn: tìm và đổi đường dẫn, hoặc bỏ qua và in danh sách để xử lý tay.
4. In số đã xem, đã sửa, bỏ qua, lỗi. Chạy lại được khi bị ngắt giữa chừng.
5. Hướng dẫn xóa bộ nhớ đệm Cloudflare cho các đường dẫn cũ, đặt trong `docs/operations/production-deploy.md`.

**Test:** chế độ đếm không đổi gì; `--apply` đổi đúng ảnh có siêu dữ liệu, chạy lần hai đếm 0; lỗi giữa lô không làm mất ảnh nào.

### 4.3 Ảnh đánh giá không để lại bản sao ở bộ tối ưu ảnh · P2 · Q7 · cần chạy thử

**Vì sao.** Xóa dữ liệu khách xóa tệp gốc trên R2, nhưng bản thu nhỏ nằm trong `.next/cache/images` của web. Khi bản đó hết hạn, Next trả bản cũ rồi mới tải lại; tải lại gặp 404 thì giữ bản cũ. Ai có đường dẫn `/_next/image` vẫn mở được cho tới khi thay container.

**File:** `apps/store/src/components/product-reviews-section.tsx`

**Làm:** thêm `unoptimized: true` vào `getImageProps` của ảnh đánh giá. Giữ `width`, `height`, `sizes`, tải lười. Ghi trong quy trình xóa dữ liệu rằng CDN có thể còn giữ ảnh tới 24 giờ. Ghi ngoại lệ vào `BR-SEO-84`.

**Test:** `<img>` của ảnh đánh giá không có `/_next/image`; ảnh sản phẩm vẫn qua bộ tối ưu. Đo lại dung lượng trang sản phẩm có 10 đánh giá kèm ảnh 5 MB; nếu quá nặng thì tạo sẵn ảnh nhỏ 320 px lúc tải lên và dùng ảnh đó, rồi xóa nó cùng ảnh gốc.

### 4.4 Xóa ảnh của đánh giá bị từ chối · P3 · Q6

**Làm:** job đêm tìm đánh giá `rejected` quá 30 ngày kể từ `moderated_at`, xóa `review_media`, `media.assets` và xếp hàng xóa tệp bằng `DeleteMediaFiles`. Khóa theo thứ tự của `EfReviewCustomerPrivacyPort.cs`: `order_lines`, `product_reviews`, rồi `upload_sessions`. Sau khi khóa phải kiểm lại `status` và `moderated_at`, để đánh giá vừa được duyệt lại không bị mất ảnh. Màn duyệt trong Admin ghi rõ ảnh sẽ bị xóa sau 30 ngày.

**Test:** ngày 29 còn ảnh, ngày 31 đã xóa; đánh giá được duyệt lại trước hạn giữ ảnh; duyệt lại đúng lúc job chạy thì hoặc giữ đủ ảnh, hoặc job đã xóa xong trước; hai lượt job không gửi trùng lệnh xóa.

---

## Gói 5. Web bán hàng

### 5.1 Không nạp Google Analytics ở trang có mã trong địa chỉ · P2

**Vì sao.** `gtag("config")` gửi địa chỉ đầy đủ của trang. Khách đã đồng ý đo lường mở link đặt lại mật khẩu, xác minh email hay link đánh giá thì mã trong link được gửi sang Google khi mã còn dùng được.

**File:** `apps/store/src/components/analytics-consent-provider.tsx`

**Làm:**
- Hàm `isAnalyticsBlockedPath(pathname)` trả đúng cho `/danh-gia/*`, `/tai-khoan/dat-lai-mat-khau`, `/tai-khoan/xac-minh-email`. Đúng thì không gọi `ensureGa4` và không chèn thẻ script.
- Trường hợp GA đã nạp ở trang khác rồi khách chuyển trang không tải lại: đặt `window["ga-disable-<id>"] = true` khi vào các trang này, bật lại khi rời đi.
- Truyền `page_location` tự dựng cho mọi trang: chỉ gồm tên miền, đường dẫn và các tham số `utm_*`, `gclid`. Bỏ mọi tham số khác.
- Truyền cả `page_referrer` theo cùng quy tắc. Trang trước là một trong ba nhóm trang trên thì gửi địa chỉ trang chủ của shop. Cần vì mã đánh giá nằm ngay trong đường dẫn, và `Referrer-Policy` hiện tại giữ nguyên địa chỉ khi mở link trong cùng tên miền.
- Trang đặt lại mật khẩu và xác minh email: đọc `token` xong thì bỏ nó khỏi thanh địa chỉ bằng `history.replaceState`. Tải lại trang thì hiện hướng dẫn mở lại link trong thư.

**Test** (`store-analytics-consent.spec.ts`): đã đồng ý, mở từng trang trong ba trang trên: không có yêu cầu nào tới Google, `dataLayer` không chứa mã; chuyển từ trang chủ sang cũng vậy; trang sản phẩm vẫn gửi như cũ; `utm_source` còn, tham số lạ thì mất; từ trang đánh giá mở một link của shop ở tab mới thì không yêu cầu nào tới Google chứa mã.

### 5.2 CSP của web bán hàng dùng nonce · P2 · Q8 · cần chạy thử

**File:** `apps/store/src/proxy.ts`, `apps/store/src/lib/seo/csp.ts`, `apps/store/next.config.ts`

**Làm:** theo mẫu `apps/admin/src/proxy.ts` và `apps/admin/src/lib/csp.ts`.
1. **Thử trước:** đo tốc độ và số lần gọi API với nonce, so với hiện nay. Trang gốc đang `force-dynamic`, nên dự kiến không mất bộ nhớ đệm trang. Kết quả ngược lại thì dừng và báo Owner.
2. `script-src` gồm `'self'`, nonce, `'strict-dynamic'`; bỏ `'unsafe-inline'`. Giữ các nguồn GA và giữ nguyên những dòng CSP khác.
3. `proxy.ts` của web có nhiều nhánh trả về (chuyển hướng, 404, 503): nhánh nào trả HTML cũng phải có CSP.
4. Bỏ header CSP tĩnh trong `next.config.ts` để không có hai chính sách.
5. Script GA tạo từ code phải chạy được; JSON-LD không phải script thực thi, kiểm vẫn hiện đủ.

**Test:** mỗi yêu cầu có nonce khác nhau, không có `unsafe-inline` trong `script-src`; toàn bộ test trình duyệt của web có 0 lỗi CSP; trang 404 và 503 có CSP; GA nạp sau khi đồng ý; Lighthouse vẫn đạt ngưỡng hiện có.

### 5.3 Chịu tải ở các trang và API công khai · P2 · cần chạy thử

**Vì sao.** Người ngoài không cần đăng nhập cũng có thể làm đầy ổ đĩa, bộ nhớ hoặc database của máy chủ, vốn chỉ có một VPS dùng chung.

**a) Bộ nhớ đệm dữ liệu của web** (`apps/store/src/lib/server-api.ts`)
- Mỗi giá trị mới của `gia-tu`, `gia-den`, `q`, `trang` là một địa chỉ API mới, và Next ghi từng câu trả lời 200 vào `.next/cache/fetch-cache`, chưa thấy giới hạn dung lượng.
- `getStoreProducts`: có bộ lọc (`hasActiveCatalogFilters`) hoặc trang lớn hơn 5 thì truyền `noStore: true` sẵn có. Áp dụng cho danh mục, bộ sưu tập, chất liệu, chủ đề, nghệ nhân.
- Đánh giá, danh sách bài viết, tác giả: trang lớn hơn 5 cũng không lưu.
- Không đặt `isrFlushToDisk: false`, vì sẽ tắt luôn bộ đệm ảnh.
- Thử: 500 giá ngẫu nhiên, số tệp trong `fetch-cache` không tăng theo; trang 1 không lọc vẫn được lưu và vẫn làm mới theo tag.

**b) Ảnh chia sẻ `/og`** (`apps/store/src/app/og/route.tsx`, `buildOgImageUrl` trong `lib/seo/metadata.ts`)
- Ai cũng tạo được ảnh mang tên shop với chữ và giá tùy ý; mỗi chữ mới là một lần dựng ảnh, và ký tự lạ có thể khiến thư viện tải phông từ ngoài rồi giữ trong bộ nhớ.
- Ký tham số bằng HMAC-SHA256, khóa suy ra từ `REVALIDATE_SECRET` với nhãn riêng `og-image-v1`. Thiếu hoặc sai chữ ký thì trả ảnh mặc định, mã 200, có lưu đệm. So chữ ký bằng `timingSafeEqual`.
- Đóng gói sẵn phông tiếng Việt và truyền vào `ImageResponse`; bỏ biểu tượng cảm xúc và ký tự ngoài bộ phông trước khi dựng.
- Test: chữ ký đúng ra đúng ảnh; đổi tiêu đề ra ảnh mặc định; không có kết nối ra ngoài khi dựng ảnh; thiếu khóa thì luôn ra ảnh mặc định.

**c) Bộ tối ưu ảnh** (`apps/store/src/lib/seo/image-config.ts`)
- Thêm `search: ""` vào mẫu nguồn ảnh, để cùng một ảnh với `?x=1`, `?x=2` không bị xử lý lại nhiều lần. Đặt `images.maximumDiskCacheSize` khoảng 1 GB sau khi kiểm tùy chọn này có trong Next 16.5.3.
- Test: ảnh có query lạ trả 400, ảnh thường trả 200. Sửa test so khớp trong `vitals-and-images.test.tsx`.

**d) Giới hạn số lần gọi API công khai · Q15** (`backend/src/TeaPremium.Api/Store/StoreSecurity.cs`)

| Policy mới | Áp dụng | Mức |
|---|---|---|
| `store-cart-write` | `PUT` và `DELETE /store/cart` | 60/phút mỗi địa chỉ |
| `store-public-read` | `GET` danh sách sản phẩm, landing, sitemap-data, feed | 300/phút mỗi địa chỉ |

- Khóa đếm là `ClientAddressKey`. Web gọi API từ máy chủ sẽ mang **địa chỉ của container web**, nên phải tách ra, nếu không shop tự chặn mình: gửi `X-Store-Internal-Secret` trong `serverStoreFetch` và miễn giới hạn khi mã đúng. Dùng lại cách so mã của `ResolveLinkClickPartitionKey`. Caddy đã xóa header này từ bên ngoài.
- Thiếu `STORE_INTERNAL_SECRET` ở máy chủ: ghi cảnh báo, dùng mức cao cho địa chỉ nội bộ, không làm sập trang.
- `PUT` giỏ hàng khi không có cookie tạo dòng mới mỗi lần; giới hạn trên áp dụng trước khi ghi database.
- `GET store/landing-pages`: `ContentReader.cs` chạy một truy vấn đếm cho từng trang. Gộp thành một truy vấn hoặc hạ `pageSize` tối đa xuống 24.
- Test: lần gọi thứ N+1 trả 429 và không thêm dòng giỏ; hai địa chỉ không chung bộ đếm; 400 lượt đọc từ máy chủ web không bị chặn; mã nội bộ sai vẫn bị đếm; số truy vấn của landing không tăng theo số trang.

---

## Gói 6. Máy chủ, GitHub và sao lưu

### 6.1 Chỉ deploy image do đúng quy trình tạo ra · P2

**Vì sao.** Bước deploy tìm image theo tag commit rồi chỉ kiểm nhãn `revision`, mà nhãn do người build tự ghi. Ai có quyền ghi vào repo có thể chạy workflow ở nhánh của mình và ghi đè tag của một commit thật trên `main`. Người ngoài repo không làm được việc này.

**File:** `.github/workflows/release-images.yml`, `.github/workflows/deploy.yml`

**Làm:**
- Sau `docker push`, lấy digest và tạo chứng nhận nguồn gốc bằng `actions/attest-build-provenance`, ghim theo SHA như các action khác. Job build thêm quyền `id-token: write` và `attestations: write`, chỉ job đó.
- Bước "Verify release images": với từng digest chạy `gh attestation verify`, yêu cầu workflow ký là `release-images.yml` và nhánh nguồn `refs/heads/main`. Thêm quyền `attestations: read`.
- Không so commit trong chứng nhận với commit cần deploy, vì `workflow_run` ghi commit mới nhất của `main`. Vẫn giữ bước so nhãn `revision`.
- Image cũ không có chứng nhận: quay lại bản cũ phải còn dùng được. Ghi rõ cách xử lý trong `production-deploy.md`.

**Nghiệm thu:** image bình thường qua; image đẩy cùng tag từ workflow hoặc nhánh khác bị từ chối (thử với một gói thử riêng, không thử trên gói thật).

### 6.2 Cổng deploy kiểm luôn quy định nhánh · P3

- `deploy.yml`, bước "Require the approval gate": kiểm thêm environment `production` chỉ cho nhánh `main`. Không đọc được quy định thì dừng.
- Thêm `.github/CODEOWNERS` cho `.github/`, `infra/`, thư mục migration và `docs/spec/`, chủ là Owner của repo.
- **Owner tự kiểm trên GitHub:** `main` bắt buộc có người duyệt; environment `production` có người duyệt và giới hạn nhánh; `DEPLOY_SSH_KEY` là secret của environment; ai đang có quyền ghi; quyền Actions của từng gói image.

### 6.3 Siết container và cổng vào · P3 · cần chạy thử

**File:** `infra/compose.prod.yml`, `infra/caddy/Caddyfile`, `infra/release/check-golive-repo.sh`

| Phần | Việc |
|---|---|
| `postgres` | `cap_drop: [ALL]`, thêm lại đúng quyền mà lệnh khởi động cần, `no-new-privileges`. Thử với volume trống và volume có sẵn |
| `postgres` | Thêm `-c log_error_verbosity=terse` để log lỗi không in giá trị dữ liệu |
| `api`, `store`, `admin` | `read_only: true`, `tmpfs` cho `/tmp`, thư mục cache của Next ghi được, `pids_limit` |
| `caddy` | `mem_limit` |
| Kết nối database | Đặt `Maximum Pool Size` khoảng 40 cho API vì PostgreSQL chỉ cho 60 kết nối. Tính cả kết nối của các job nền |
| Kích thước request | `request_body max_size` ở Caddy: khoảng 1 MB cho web, 6 MB cho admin (file import tối đa 5 MB). Ảnh tải thẳng lên R2 nên không bị ảnh hưởng |
| `check-golive-repo.sh` | Kiểm **từng** service có đủ mục bảo vệ, thay vì tìm một lần trong cả file. Kiểm Caddy có `X-Forwarded-For {client_ip}` ở cả API và web |

**Nghiệm thu:** `infra/release/local-drill.ps1` qua, gồm tải một ảnh và tạo database mới; gửi 2 MB tới API của web nhận 413; import 5 MB trong Admin vẫn được; 80 truy vấn đồng thời mà tài khoản backup vẫn đăng nhập được; tạo lỗi trùng SĐT trong container thử, log không có số đó.

### 6.4 Bản sao lưu ngoài máy chủ không xóa được từ máy chủ · P2

**Vì sao.** Khóa object storage nằm trên VPS. Nếu khóa có quyền xóa, người chiếm được VPS xóa được cả bản sao lưu trên máy lẫn bản ở ngoài. Chưa biết quyền thật của khóa đang dùng.

- `docs/operations/production-deploy.md` mục sao lưu: khóa trên VPS chỉ có quyền ghi và đọc, **không có quyền xóa hay ghi đè**; bật giữ phiên bản hoặc khóa đối tượng nếu nhà cung cấp có; dọn bản cũ bằng quy định vòng đời của bucket.
- Thêm vào `docs/operations/p3-12-golive-checklist.md`: dùng khóa của VPS xóa một tệp thử, kết quả phải bị từ chối.
- `infra/release/deploy.sh` và `backup.sh`: giữ tệp mã kiểm `.sha256` tại máy sau khi bản sao lưu 14 ngày bị dọn, và so với tệp này khi tải bản cũ về để khôi phục. Không có mã tại máy thì dừng và yêu cầu người chạy nhập mã đã ghi ở nơi khác.
- Ghi mã kiểm của bản sao lưu hằng tháng cùng chỗ Owner giữ bản đó.

**Test** (`test-deploy.sh`): thay cả bản sao lưu lẫn mã kiểm ở kho ngoài thì lệnh khôi phục từ chối; bản đúng vẫn khôi phục được.

### 6.5 Khôi phục dữ liệu không làm sống lại quyền cũ · P2

Khôi phục bản cũ cũng đưa vai trò, mật khẩu và trạng thái khóa của nhân viên về lúc sao lưu. Bổ sung `production-deploy.md`, phần khôi phục:
- **Bước 2:** liệt kê thêm thay đổi của `iam.staff_users` trong `platform.audit_logs` sau giờ sao lưu. Nhật ký che `lockout_end` thành `[redacted]`, nên phải chụp thêm `id`, `is_active`, `lockout_end` và vai trò trực tiếp từ database **trước khi** khôi phục. Database hỏng không đọc được thì Owner xác nhận từng tài khoản.
- **Bước 5, trước khi mở web:** làm lại các thay đổi đó, nhất là tài khoản đã khóa hoặc bỏ vai trò, rồi chạy `revoke-all-sessions` (mục 1.4).
- Lệnh khôi phục hiện tự mở web khi xong. Thêm tùy chọn giữ web đóng để kịp làm bước 5.

**Nghiệm thu:** diễn tập trên máy thử: sao lưu, khóa một nhân viên, khôi phục, làm theo hướng dẫn; mật khẩu và cookie cũ của người đó đều bị từ chối.

### 6.6 Hướng dẫn xử lý khi lộ bí mật · P2

`06-infrastructure.md` mục 8 yêu cầu xoay bí mật mỗi 6 tháng, nhưng chưa có hướng dẫn. Viết `docs/runbooks/xu-ly-su-co-bao-mat.md`:
1. **15 phút đầu:** ai làm gì, đóng web ra sao, giữ log lại thế nào trước khi khởi động lại.
2. **Bảng bí mật**, mỗi dòng gồm: nằm ở file nào, thứ tự đổi, có làm gián đoạn không, cách kiểm. Gồm ba tài khoản database, `STORE_INTERNAL_SECRET`, `REVALIDATE_SECRET`, SMTP, R2, kho sao lưu, Telegram, Google, khóa SSH deploy, khóa `age`, chứng chỉ Data Protection. Chỉ ghi tên biến, không ghi giá trị.
3. **Thu hồi phiên** bằng lệnh ở mục 1.4. Ghi rõ xoay chứng chỉ Data Protection **không** làm hết phiên cũ, và không được xóa bộ khóa vì mất mã TOTP.
4. **Nhân viên nghỉ việc hoặc mất máy.**
5. **Lộ dữ liệu khách:** lưu bằng chứng, danh sách khách bị ảnh hưởng, và mốc hỏi tư vấn pháp lý. Không tự kết luận nghĩa vụ pháp lý.

**Nghiệm thu:** diễn tập đổi mật khẩu `tp_app` trên máy thử theo đúng từng bước.

### 6.7 Theo dõi và bảo trì · P2, P3

- **Log không mất khi deploy** (P2, Q9): đổi sang `journald` có giới hạn dung lượng. Kiểm log cũ còn đọc được sau `reapply`. Không bật access log của Caddy, vì địa chỉ link đánh giá có mã.
- **SSH** (P3): `check_host` trong `remote-release.sh` in cảnh báo khi thiếu `/etc/teapremium/ssh-locked`.
- **Thư viện npm** (P3): thêm `pnpm audit --prod --audit-level high` vào đường phát hành. Owner bật Dependabot security updates trong cài đặt GitHub.
- **Dọn dữ liệu cũ** (Q10): ghi `DataRetention__DeletionEnabled` vào file mẫu cấu hình và hướng dẫn, mặc định **tắt**. Chỉ bật khi tư vấn pháp lý đã chốt thời hạn (`G24`). Trước khi bật, chạy chế độ đếm và đưa Owner xem số dòng.

### 6.8 CI chặn bí mật lọt vào repo · P3

Repo đang công khai. Bước kiểm tên file bí mật nằm trong `check-golive-repo.sh`, hiện chỉ chạy tay. Chưa có bước nào quét mật khẩu hay token nằm trong nội dung file.

**Làm:**
- Tách phần kiểm tên file trong `infra/release/check-golive-repo.sh` thành script riêng, gọi lại từ script cũ, và chạy trong job `scope` của `.github/workflows/ci.yml` cho **mọi** loại thay đổi, kể cả chỉ sửa tài liệu.
- Thêm bước quét nội dung bằng `gitleaks`, ghim phiên bản và mã SHA-256. Mật khẩu giả trong test đưa vào danh sách bỏ qua theo từng dòng cụ thể, không bỏ qua cả thư mục.
- Quét toàn bộ lịch sử Git một lần. Có bí mật thật thì đổi bí mật đó trước, rồi mới bàn chuyện lịch sử. Không đưa kết quả quét lên repo.
- **Owner tự bật trên GitHub:** secret scanning và push protection.

**Test:** nhánh thử có file `.env` hoặc chuỗi giả dạng khóa thì CI đỏ; file `.example` vẫn qua.

---

## Gói 7. Kho

Đã soát tồn kho, sổ kho, phiếu nhập, điều chỉnh, kiểm kê, nhập tồn đầu kỳ và sửa giá vốn. Không thấy lỗ hổng. Ba việc dưới đây là gia cố thêm.

### 7.1 Điều chỉnh kho bắt buộc có mã chống ghi trùng · P3 · Q15

`POST /api/v1/admin/inventory/adjustments` đang nhận `Idempotency-Key` tùy chọn (`KeyOptional: true`). Trang quản trị luôn gửi mã, nhưng công cụ khác gọi API mà quên thì gửi lại có thể trừ kho hai lần.

**File:** `backend/src/TeaPremium.Api/Inventory/InventoryDocumentEndpoints.cs`

**Làm:** bỏ `KeyOptional`, đặt `Required = true` trong mô tả OpenAPI như phiếu nhập và sửa giá vốn. Tìm mọi chỗ gọi API này trong `apps/admin` và `tests/` để chắc đều gửi mã. Thêm `[idem]` vào dòng API này trong `docs/spec/05-api.md`.

**Test** (`InventoryApiTests.cs`): thiếu mã bị từ chối và không ghi sổ kho; cùng mã gửi hai lần chỉ trừ một lần; cùng mã khác nội dung bị từ chối.

### 7.2 Chủ shop thấy các lần giảm kho bằng tay · P3 · Q13

Nhân viên có `inventory.write` được giảm tồn và báo vỡ hỏng, đúng `BR-INV-08`. Mỗi lần có lý do trong sổ kho và mã người làm trong database, nhưng màn hình sổ kho chưa hiện tên (mục 9.7), và chủ shop phải tự mở từng mặt hàng mới biết.

**File:** tin tổng hợp sáng, phần dựng nội dung ở `backend/src/TeaPremium.Application/Notifications/NotificationTemplates.cs`.

**Làm:** thêm một dòng vào tin tổng hợp: hôm qua có bao nhiêu lần điều chỉnh giảm và vỡ hỏng, tổng số chiếc, trong đó bao nhiêu món độc bản. Liệt kê tối đa 5 SKU nhiều nhất. Tính ngày theo giờ Việt Nam. Không ghi giá vốn vào tin. Không có lần nào thì bỏ dòng này.

**Test:** đúng số ở ranh giới 0 giờ Việt Nam; kiểm kê và xuất hàng theo đơn không bị đếm; tin không có giá vốn; quá 5 SKU thì ghi "và N mã khác".

### 7.3 Màn Cảnh báo kho hiện lệch số đang giữ · P3 · Q14

Job đêm `ReconcileInventory` đã kiểm cả tồn và số đang giữ, tin Telegram cũng ghi cả hai. Màn Cảnh báo kho mới hiện lệch tồn.

**File:** `backend/src/TeaPremium.Infrastructure/Inventory/EfInventoryQueries.cs` (`AlertsAsync`), màn cảnh báo trong `apps/admin/src/components/inventory/`.

**Làm:** thêm vào kết quả các mặt hàng có tổng giữ hàng đang hoạt động khác `reserved`, trả cả hai số. Màn hình ghi rõ loại lệch: "Lệch tồn" hoặc "Lệch số đang giữ". Chỉ báo, không tự sửa số.

**Test:** tạo lệch số giữ trong database thử thì hiện đúng một dòng; hết lệch thì mất; người thiếu `inventory.write` vẫn không xem được; kết quả không có trường giá vốn.

### 7.4 Bảng kiểm quyền kho

Thêm một test bảng chạy qua **mọi** API kho với ba vai trò và một người chưa đăng nhập, so với bảng dưới. Mục đích là giữ nguyên những gì đang đúng.

| API | Cần quyền |
|---|---|
| Xem tồn | `inventory.read`; thiếu `inventory.write` chỉ thấy còn hay hết |
| Sổ kho, cảnh báo | `inventory.read` và `inventory.write` |
| Phiếu nhập, kiểm kê | `inventory.write` |
| Điều chỉnh giảm, vỡ hỏng | `inventory.write` |
| Điều chỉnh tăng, duyệt kiểm kê | thêm `inventory.approve` |
| Nhập tồn đầu kỳ | `inventory.approve` |
| Sửa giá vốn | `inventory.approve` và `costs.read` |
| Mọi trường giá vốn trong câu trả lời | chỉ có khi có `costs.read` |

---

## Gói 8. Thao tác nhân viên, nhập tệp và báo cáo

Phần này không phải lỗ hổng cho người ngoài. Đây là các chỗ nhân viên làm đúng thao tác mà dữ liệu vẫn có thể sai: ghi trùng, đè nhau, rơi sai kỳ.

**Quy ước "chưa rõ kết quả"** dùng cho cả gói: yêu cầu ghi bị mất phản hồi (`isLostAnswer` trong `apps/admin/src/lib/lost-answer.ts`) thì màn hình không được báo "thất bại". Phải ghi "Chưa rõ đã lưu hay chưa", tải lại danh sách liên quan, và bắt người dùng đối chiếu trước khi gửi lại.

### 8.1 Không ghi thu tiền hai lần từ màn hình đã cũ · P2 · Q18

Đơn còn phải thu 500.000đ, hai nhân viên cùng mở. Người thứ nhất ghi thu 500.000đ; form của người thứ hai vẫn điền sẵn 500.000đ và bấm ghi. Hai lần có mã chống ghi trùng khác nhau, tiền mặt lại không có mã giao dịch, nên hệ thống nhận cả hai.

**File:** `RecordOrderPayment` trong `backend/src/TeaPremium.Application/Payments/PaymentUseCases.cs`, `apps/admin/src/components/orders/order-payments.tsx`

**Làm:**
- API nhận thêm hai trường bắt buộc, lấy từ số màn hình đang hiện: `expectedPaidVnd` (đã thu) và `expectedRemainingVnd` (còn phải thu). Cần cả hai: đơn đã hủy hoặc đã thu đủ luôn có số còn phải thu bằng 0, nên chỉ so số đó thì không chặn được ghi trùng; số còn phải thu bắt trường hợp tổng đơn vừa bị sửa.
- Sau khi khóa đơn, so với `ConfirmedPaidVnd` và `RemainingToPayVnd` tính từ sổ thu. Một trong hai lệch thì trả 409 `payment_remaining_changed` và không ghi gì.
- Form tải lại đơn khi mở. Gặp 409 thì hiện số mới, giữ nội dung đã gõ, để người dùng tự bấm lại.
- Vẫn cho thu thừa có chủ ý: số tiền lớn hơn số còn thu thì hiện `ConfirmDialog` ghi rõ số thừa. Với đơn đã hủy hoặc giao thất bại thì ghi "Khoản này sẽ cần hoàn lại cho khách".

**Test:** hai yêu cầu khác mã, cùng số đang hiện, gửi song song: một thành công, một nhận 409, chỉ có một dòng thu; làm lại trên đơn đã hủy cũng chỉ một dòng; gửi lại cùng mã vẫn trả kết quả cũ; thu thừa sau khi xác nhận vẫn được.

### 8.2 Ngày hoàn tiền không sớm hơn ngày giao · P2 · Q16

Hệ thống chỉ chặn ngày hoàn ở tương lai. Đơn 1.000.000đ giao ngày 10/12/2026, hoàn 300.000đ ngày 20/12/2026 nhưng gõ nhầm năm 2025: doanh thu tháng 12/2026 cao hơn thật 300.000đ, tháng 12/2025 bị trừ 300.000đ. Mọi báo cáo sai giống nhau nên đối chiếu không ra, và không có cách sửa vì hoàn tiền chỉ ghi thêm.

**File:** `CreateOrderRefund` trong `backend/src/TeaPremium.Application/Payments/PaymentUseCases.cs`

**Làm:**
- Với `return` và `adjustment`, từ chối 422 `refunded_at_before_delivery` khi **ngày theo giờ Việt Nam** của `RefundedAt` sớm hơn ngày giao. Hoàn cùng ngày giao vẫn được. Không áp dụng cho `overpayment` và `cancellation`.
- Form báo lỗi ngay tại ô ngày. Thêm một câu vào `BR-PAY-07`.
- Dữ liệu cũ: chạy câu lệnh **chỉ đọc** liệt kê khoản hoàn sai ngày, đưa Owner xem. Không tự sửa.

**Test:** hoàn trước ngày giao trả 422 và không thêm dòng; hoàn cùng ngày được, kể cả sát 0 giờ Việt Nam; hai loại không áp dụng vẫn như cũ. `PaymentVoidAndRefundTests.cs` đang dùng ngày cố định, cần chỉnh dữ liệu mẫu.

### 8.3 Tạo chi phí không bị ghi hai lần · P2 · Q18

`POST admin/expenses` chưa có mã chống ghi trùng. Máy chủ đã ghi mà mất phản hồi, người dùng bấm Lưu lại thì có hai khoản, lãi ròng thấp hơn thật.

**File:** `backend/src/TeaPremium.Api/Finance/ExpenseEndpoints.cs`, `apps/admin/src/components/finance/expenses-tab.tsx`

**Làm:**
- Bắt buộc `Idempotency-Key`, theo mẫu `copy-from-month` trong cùng file. Thêm `[idem]` vào `05-api.md`.
- Phản hồi được lưu để phát lại không được chứa mô tả. Vì vậy API trả `{id, rowVersion}` thay cho cả `ExpenseView`; form ghép với nội dung vừa gửi để hiện danh sách "vừa tạo".
- Form giữ nguyên mã khi gửi lại **cùng nội dung**; sửa nội dung thì tạo mã mới.
- Bỏ mã cố định `00000000-0000-4000-8000-000000000000` trong `generateIdempotencyKey`. Trình duyệt không tạo được mã thì báo lỗi, không gửi.

**Test:** gửi hai lần cùng mã chỉ có một dòng; thiếu mã bị từ chối; dữ liệu lưu để phát lại không có mô tả; người chỉ có `marketing.spend` vẫn tạo được.

### 8.4 Nhập tệp bị mất phản hồi · P2

- **Sản phẩm:** mỗi nhóm lưu riêng. Rớt mạng giữa chừng thì các nhóm trước đã lưu, màn hình chỉ báo lỗi. Nhập lại thì dòng trống cả slug và SKU tạo thêm bản nháp trùng.
- **Khách:** cả tệp lưu một lần. Đã lưu mà mất phản hồi, nhập lại thì khách có SĐT được bỏ qua, khách **chỉ có Zalo** bị tạo trùng.

**File:** `product-import-panel.tsx`, `customer-import-panel.tsx`, `backend/src/TeaPremium.Api/Catalog/ProductImportEndpoint.cs`, `backend/src/TeaPremium.Application/Catalog/ProductImport.cs`

**Làm:**
- Hai màn dùng quy ước "chưa rõ kết quả", kèm link tới danh sách bản nháp hoặc danh sách khách, và luôn làm mới danh sách.
- Chạy thử sản phẩm thêm cảnh báo `name_already_in_catalog` cho nhóm trống slug có tên trùng sản phẩm đã có.
- Yêu cầu bị hủy giữa chừng: máy chủ ghi log số nhóm đã lưu và mã tra cứu, không ghi tên sản phẩm.
- Nhóm lỗi lạ: log thêm loại lỗi và `SqlState`. Hiện log không có nguyên nhân.

**Test:** hủy yêu cầu sau nhóm 1, chạy thử lại phải cảnh báo đúng nhóm 1; giả lập lỗi mạng ở hai màn, phải thấy câu đối chiếu và danh sách được tải lại.

### 8.5 Nhập khách cũ không làm sống lại người đã xóa · P2 · Q17

Import dò trùng theo SĐT đang lưu. Hồ sơ đã xóa dữ liệu hoặc đã gộp không còn SĐT, nên nhập lại tệp cũ sẽ tạo hồ sơ mới đủ tên, SĐT, ghi chú. Người đã gộp mà từng yêu cầu ngừng liên hệ cũng có thêm một hồ sơ ở trạng thái được liên hệ.

**Xóa dữ liệu là xóa mềm, giữ nguyên cách đang chạy.** Không xóa dòng hồ sơ hay đơn hàng:
- Hồ sơ chuyển sang `erased`, tài khoản ngừng dùng (`disabled`), tên, SĐT, email, địa chỉ bị xóa; phần còn sót xử lý ở mục 3.5. Mã khách, đơn, số tiền, ngày và tồn kho còn nguyên, nên báo cáo không đổi.
- Khách đăng ký lại bằng đúng SĐT cũ được, và có hồ sơ **mới**. Không nối với hồ sơ cũ, không hiện lại đơn cũ; mua hàng thì báo cáo tính là khách mới.
- Không được chỉ khóa hồ sơ mà để lại tên, SĐT: như vậy chưa phải là xóa, và SĐT còn nằm ở hồ sơ cũ sẽ vướng ràng buộc không trùng khi khách đăng ký lại.

**Vì sao không lưu dấu SĐT của người đã xóa.** Cách dễ nhất là giữ một dấu mã hóa một chiều (HMAC) để nhận ra số cũ. Nhưng shop giữ khóa thì thử từng số là dò ra được người, nên dấu đó nhiều khả năng vẫn là dữ liệu cá nhân. Người viết spec không thấy ngoại lệ nào rõ ràng cho phép giữ nó sau khi khách yêu cầu xóa, nên chọn cách chặt hơn.

**Làm, phần 1: người đã yêu cầu xóa**
- Hộp thoại xóa dữ liệu nhắc: "Xóa người này khỏi mọi tệp khách cũ đang giữ." Tệp cũ cũng là dữ liệu của khách, nên đây là một phần của việc xóa, không chỉ để tránh nhập lại.
- Từng có yêu cầu xóa thì màn nhập khách hiện ô phải tích: "Tệp này đã bỏ những người yêu cầu xóa dữ liệu (N người, gần nhất ngày …)". N là số `customer_id` khác nhau trong `crm.data_requests` có `request_type = 'erase'` và `status = 'completed'`, ngày lấy theo `completed_at`; bảng này còn chứa loại yêu cầu khác nên phải lọc. Không hiện tên hay SĐT.
- Máy chủ cũng kiểm: nhập thật mà thiếu xác nhận thì trả 422 `erased_customers_confirmation_required` và không ghi gì. Chạy thử không cần xác nhận. Gửi xác nhận bằng tham số trên URL như `dryRun`, vì `ReadUploadAsync` từ chối mọi trường ngoài `file`.
- Thêm vào hướng dẫn vận hành: trả lời khách trong **2 ngày làm việc**, xóa xong trong **20 ngày**, gia hạn tối đa một lần và không quá 20 ngày, có báo lý do. Dữ liệu nằm ở dịch vụ ngoài phải nhờ họ xóa thì thời hạn là 30 ngày.
- `BR-CRM-11` đang chặn xóa khi còn đơn mở, đổi trả mở hoặc COD chưa đối soát. Gặp trường hợp này phải báo khách lý do chưa xóa được, và xóa ngay khi hết vướng.

**Làm, phần 2: người đã gộp hoặc đổi SĐT** (khách chưa yêu cầu xóa)
- Lưu HMAC-SHA256 của số cũ vào bảng riêng, gắn với hồ sơ đang dùng, kèm ngày và phiên bản khóa. Khóa là bí mật riêng trên máy chủ, không nằm trong database, thêm vào bảng ở mục 6.6. Khóa **không xoay định kỳ**, vì không còn số gốc để tính lại; buộc phải đổi do lộ khóa thì giữ khóa cũ để đối chiếu. Sửa dòng xoay secret mỗi 6 tháng trong `06-infrastructure.md`, thêm ngoại lệ cho khóa này.
- Import gặp số trùng dấu thì bỏ qua với mã `phone_needs_review`: "Dòng này cần kiểm tra lại với khách trước khi thêm". Số cũ gõ nhầm có thể là của khách khác, nên nhân viên vẫn tạo tay được sau khi xác nhận.
- Khách yêu cầu xóa thì xóa luôn mọi dấu của hồ sơ đó và các hồ sơ đã gộp vào nó, trong cùng transaction.
- Khách tự đăng ký hoặc tự đặt hàng vẫn bình thường. Số đã đổi trước khi có tính năng này không điền bù được.

**Test:** xóa một khách có đơn đã giao: doanh thu và số khách trong báo cáo không đổi; khách đó đăng ký lại bằng SĐT cũ: có hồ sơ mới, không thấy đơn cũ; xóa một khách rồi nhập thật khi chưa xác nhận: 422, không có hồ sơ mới; gộp hoặc đổi SĐT rồi nhập lại tệp cũ: dòng đó bị bỏ qua; xóa khách đã gộp: bảng dấu không còn dòng nào của khách; bảng dấu không chứa SĐT gốc; có yêu cầu rút đồng ý thì N không tăng; đổi khóa thì dấu cũ vẫn nhận ra; tạo tay và tự đặt hàng vẫn được.

**Căn cứ luật** (tra ngày 25/12/2026, chưa có luật sư xác nhận, `G24` vẫn mở):

| Quy định | Nội dung dùng ở đây |
|---|---|
| Luật Bảo vệ dữ liệu cá nhân 91/2025/QH15, hiệu lực 01/01/2026: [Điều 2](https://hethongphapluat.com/luat-bao-ve-du-lieu-ca-nhan-2025/dieu-2) khoản 1, 11 | Thông tin giúp xác định một người là dữ liệu cá nhân; chỉ khi không còn giúp xác định được ai thì mới coi là đã khử nhận dạng |
| [Điều 3](https://hethongphapluat.com/luat-bao-ve-du-lieu-ca-nhan-2025/dieu-3) khoản 2, 3 | Xử lý đúng mục đích, lưu trong thời gian phù hợp với mục đích |
| [Điều 12](https://hethongphapluat.com/luat-bao-ve-du-lieu-ca-nhan-2025/dieu-12) khoản 1 | Dữ liệu đã mã hóa vẫn là dữ liệu cá nhân |
| [Điều 14](https://hethongphapluat.com/luat-bao-ve-du-lieu-ca-nhan-2025/dieu-14) khoản 1 đến 5 | Phải xóa khi khách yêu cầu, trừ các trường hợp ở Điều 19 hoặc khi việc xóa trái khoản 3 Điều 4; phải ngăn khôi phục trái phép; có lý do chính đáng không xóa được thì phải báo khách |
| [Nghị định 356/2025/NĐ-CP](https://luatvietnam.vn/dan-su/nghi-dinh-356-2025-nd-cp-quy-dinh-chi-tiet-luat-bao-ve-du-lieu-ca-nhan-422896-d1.html), Điều 3 khoản 7 và Điều 5 khoản 4 | SĐT là dữ liệu cá nhân cơ bản; các thời hạn trả lời và xóa nêu ở phần 1 |

- Đọc từ trang tra cứu luật, chưa đối chiếu Công báo. Chưa đọc được nguyên văn phần lớn Nghị định 356 từ Điều 6 trở đi, và chưa đọc nguyên văn quy định xử phạt.
- Nghị định 356 thay Nghị định 13/2023 từ 01/01/2026. `05-api.md` mục 3 còn nhắc Nghị định 13/2023, sửa câu đó khi làm gói này. Mốc 72 giờ trong hồ sơ cũ `p2-12-implementation.md` không dùng nữa.

### 8.6 Người lưu sau không đè người lưu trước · P2 · Q18

| Nơi | Hiện nay | Làm |
|---|---|---|
| Tương tác với khách (`InteractionEndpoints.cs`, `buildPatchInteractionPayload`) | Chỉ đổi giờ hẹn vẫn gửi cả nội dung cũ, xóa phần người khác vừa thêm | Chỉ gửi trường đã đổi; API trả và bắt buộc `rowVersion`, lệch thì 409 |
| Sản phẩm của chiến dịch (`CampaignEndpoints.cs`, `campaigns-tab.tsx`) | Màn hình gửi `rowVersion` mới nhất cùng danh sách cũ; API nhận cả khi thiếu | Giữ `rowVersion` từ lúc bắt đầu chọn; API bắt buộc trường này |
| Link theo dõi (`TrackingLinkEndpoints.cs`) | Không kiểm phiên bản, có thể đè trang đích của mã QR đã in | Form gửi kèm giá trị ban đầu của `targetPath`, `channel`, `label`, `expiresAt`; API so sau khi khóa dòng, lệch thì 409 |

Tương tác và chiến dịch dùng cách `xmin` như các bảng khác. Giá trị ban đầu của `expiresAt` phải lấy thẳng từ API, không lấy từ ô ngày giờ, vì ô này cắt mất giây. **Link theo dõi không dùng `xmin`**, vì mỗi lượt khách bấm link đều cập nhật `click_count` trên chính dòng đó, nhân viên sẽ gặp 409 dù không ai sửa. Cả ba dùng mã `concurrency_conflict` và không cần thêm cột. Gặp 409 thì giữ nội dung đang gõ và cho xem bản mới.

**Test:** với từng dòng, hai người sửa từ cùng một bản: người sau nhận 409, thay đổi của người trước còn nguyên; thiếu `rowVersion` hoặc giá trị ban đầu bị từ chối; có khách bấm link giữa lúc mở và lúc lưu thì vẫn lưu được; `buildPatchInteractionPayload` khi chỉ đổi giờ hẹn không có `content`.

### 8.7 Sinh người nhận chiến dịch đúng bộ lọc đã xem · P2

**File:** `apps/admin/src/components/marketing/campaigns-tab.tsx`, `manual-send-panel.tsx`

Đổi bộ lọc thì số khách trên màn hình vẫn là của bộ lọc cũ. Mở chiến dịch khác thì bộ lọc của chiến dịch trước còn nguyên. Nút "Sinh người nhận" không cần xem trước, không hỏi lại, và bộ lọc trống nghĩa là mọi khách đủ điều kiện.

**Làm:**
- Đổi bộ lọc thì xóa kết quả xem trước. Đổi chiến dịch thì đặt lại bộ lọc.
- Nút chỉ bật khi có kết quả xem trước khớp bộ lọc hiện tại. Bấm thì hiện `ConfirmDialog` ghi tên chiến dịch và số khách sẽ thêm.
- Chỉ giữ dữ liệu cũ khi chuyển trang trong **cùng** chiến dịch, để không thoáng hiện người nhận của chiến dịch khác.
- "Mở Zalo" và "Chép tin" bị khóa khi chiến dịch không `active` hoặc người nhận đã gửi, đã bỏ qua. Tin nhắn ngoài hệ thống không được tính vào khoảng giãn cách 14 ngày.

**Test:** xem trước rồi đổi bộ lọc, nút phải khóa; đổi chiến dịch, bộ lọc phải trống; chiến dịch nháp không mở được Zalo; làm chậm API rồi đổi chiến dịch, không thấy người nhận cũ.

### 8.8 Không mất nội dung hồ sơ khách đang gõ · P2

Trong `apps/admin/src/components/customers/customer-detail-screen.tsx`, form thông tin dùng `key` theo `rowVersion`. Đang gõ ghi chú mà lưu nhãn ở thẻ bên cạnh, xác minh tài khoản hoặc đổi tab thì phần đang gõ mất, không có cảnh báo.

**Làm:** giữ bản nháp ở component cha và ghép với bản mới, theo mẫu `rebaseDraft` trong `lib/settings-forms.ts`. Trường nào người khác vừa đổi mà mình cũng đang sửa thì hỏi.

**Test:** gõ ghi chú, lưu một nhãn, ghi chú vẫn còn; đổi tab rồi quay lại vẫn còn; lưu xong thì hết cảnh báo chưa lưu.

### 8.9 Giới hạn cho chi phí và báo cáo · P3 · Q18, Q19

- **Số tiền chi phí** (Q19):
  - Tạo hoặc sửa thành khoản từ **100 triệu đồng** thì hiện `ConfirmDialog` trước khi gửi, ghi số tiền có dấu chấm kèm cách đọc gọn, loại chi phí và ngày. Ví dụ: "Ghi chi phí 1.500.000.000đ (1,5 tỷ đồng), tiền thuê, ngày 01/12/2026?". Bấm quay lại thì giữ nguyên nội dung đã gõ. Sửa khoản lớn mà không đổi số tiền thì không hỏi lại. Đặt mức này thành một hằng số trong `apps/admin/src/components/finance/expenses-tab.tsx`.
  - Máy chủ giữ trần **100 tỷ đồng** trong `ExpenseRules`, dùng cho tạo và sửa, trả 400 khi vượt. Câu hỏi trên màn hình không thay được trần này: một số quá lớn có thể làm tổng vượt giới hạn và báo cáo của kỳ đó không mở được.
  - Test: 99.999.999đ không hỏi; 100.000.000đ có hỏi, chưa xác nhận thì chưa gửi, xác nhận thì chỉ gửi một lần; đúng 100 tỷ được, vượt 1đ bị từ chối.
- **Báo cáo nặng** (Q18) · cần đo: báo cáo khách, báo cáo sản phẩm và file xuất doanh thu nạp nhiều dòng vào bộ nhớ API, là API dùng chung với web bán hàng. Thêm một `AddConcurrencyLimiter` chung: 2 lượt cùng lúc, 4 lượt chờ, quá thì 429. Theo mẫu `MediaProcessing` trong `AdminSecurity.cs`. Đo bộ nhớ với 50.000 đơn mẫu trước và sau.
- **Ai đã xuất doanh thu:** thêm `staff_id` vào log `LogRevenueExportGenerated`. Chỉ ghi log, không ghi `audit_logs`, vì spec đã chốt (`BR-FIN-08`, `B01`). Test: log có đúng mã nhân viên, không có tên hay email.
- **Sao chép chi phí cố định:** tháng đích đã có chi phí cố định thì hiện `ConfirmDialog` ghi số khoản sắp thêm. Hiện nay sửa tiền thuê rồi sao chép lại sẽ thêm khoản cũ lần nữa.

### 8.10 Việc nhỏ · P3

| Việc | File | Làm và test |
|---|---|---|
| Gửi lại tương tác, phiếu nhập nháp | `customer-interactions-panel.tsx`, `receipt-editor.tsx` | Dùng quy ước "chưa rõ kết quả". Test: máy chủ đã lưu nhưng mất phản hồi, form không cho gửi lại ngay |
| Đối chiếu xong form tiền còn số cũ | `order-ui.tsx`, `completeReview` | Chọn "đã ghi nhận" thì xóa form và tải lại đơn. Chọn "không có" mới giữ số. Test cả hai lựa chọn |
| Giảm thời hạn lưu dữ liệu | `settings-screen.tsx` | Giá trị `retention.*` giảm thì `ConfirmDialog` ghi số cũ, số mới, "không khôi phục được". Test: chưa xác nhận thì chưa gửi |
| Hàng ẩn trong Excel vẫn được nhập | `TabularImportFile.cs` | Chạy thử báo số hàng ẩn, trang ẩn. Không tự bỏ. Test bằng tệp có một hàng ẩn |
| 500 dòng cùng tên làm import chậm · cần đo | `ProductImport.cs` | Lấy các slug cùng gốc bằng một truy vấn. Test: số truy vấn mỗi nhóm không tăng theo số dòng trước |
| Nhập tỉnh/xã có thể khóa chéo với đặt hàng · cần chạy thử | `EfAdministrativeImport.cs` | Khóa `sales.orders` trước `crm.customer_addresses`, và hướng dẫn chỉ chạy khi web đóng |
| Giờ hiển thị theo máy người dùng | `content-utils.ts`, `seo-screen.tsx`, `product-list-helpers.ts` | Dùng chung một hàm có `timeZone: "Asia/Ho_Chi_Minh"`. Test với `TZ=America/New_York` |

---

## Gói 9. Danh mục, ô ngày giờ và số liệu trên màn hình Admin

Kết quả đọc từng dòng các màn Admin trước đây mới quét theo từ khóa. Không có lỗ hổng phân quyền.

### 9.1 Sửa loại sản phẩm, thuộc tính không khóa hàng đang bán · P2 · Q20

- **Tắt một loại sản phẩm:** mọi thao tác trên sản phẩm thuộc loại đó đều trả 400, kể cả sửa giá, đổi ảnh và **lưu trữ**. Màn hình không nói lý do, hàng vẫn hiện trên web.
- **Tắt trục biến thể duy nhất** (ví dụ "Dung tích"): các biến thể đang bán bị coi là trùng nhau, sửa mô tả hay giá đều trả 422.
- **Thêm trục mới:** mỗi lần chỉ sửa được một biến thể, nên điền biến thể 1 vẫn bị từ chối vì biến thể 2 còn thiếu. Muốn sửa phải tạm ngừng bán.

**File:** `backend/src/TeaPremium.Application/Catalog/ProductWorkflow.cs`, `VariantAxisErrors` trong `ProductRules.cs`, `apps/admin/src/components/catalog/reference-panel.tsx`

**Làm:**
- Loại đã tắt chỉ chặn ba việc: tạo sản phẩm mới, đổi sản phẩm sang loại đó, và công khai. Trả 422 `product_type_inactive` kèm câu "Loại sản phẩm này đã ngừng dùng". Riêng công khai thì đưa mã này vào danh sách lỗi của `publish_requirements_not_met`, ở trường `productTypeId`, để vẫn trả đủ mọi lỗi một lần. Các thao tác khác, gồm lưu trữ, vẫn chạy.
- Sản phẩm đang bán: tính lỗi trục **trước** và **sau** thao tác theo cùng định nghĩa thuộc tính, chỉ từ chối khi thao tác làm **phát sinh thêm** lỗi. Lỗi thiếu so theo từng cặp biến thể và trục. Lỗi trùng so theo **cặp biến thể**: cặp nào trước chưa trùng mà sau thao tác lại trùng thì từ chối. Không so theo số lỗi hay mã lỗi, vì `variant_axis_duplicate` hiện không cho biết biến thể nào trùng với biến thể nào. Lệnh công khai vẫn kiểm đủ như cũ.
- Màn hình hỏi `ConfirmDialog` khi tắt loại, và khi thêm, bật hoặc tắt trục biến thể.
- Ghi hai quy tắc này vào `04-business-rules.md` mục CAT, bổ sung cho `BR-CAT-04` điểm 6.

**Test:** tắt loại: sửa giá và lưu trữ được, tạo mới bị từ chối với mã mới, công khai trả mã mới cùng các lỗi khác; ấm đang bán có hai biến thể: thêm trục rồi điền lần lượt từng biến thể được, tắt trục rồi sửa mô tả được; ba biến thể, tắt trục cũ, thêm trục mới, điền biến thể 1 bằng 100 được, điền tiếp biến thể 2 cũng bằng 100 thì 422; tạo thêm một tổ hợp trùng vẫn 422.

### 9.2 Đổi mã thuộc tính không làm rỗng trang chủ đề · P2 · Q20

Trang chủ đề lưu bộ lọc bằng **mã** thuộc tính và mã lựa chọn. Đổi mã, tắt, bỏ "Dùng để lọc" hoặc bỏ "Hiển thị" thì màn hình báo đã lưu, còn trang chủ đề mất sản phẩm và có thể rơi khỏi sitemap (cần ít nhất 4 sản phẩm).

**File:** `CreateAttributeAsync`, `PatchAttributeAsync`, `PatchOptionAsync` trong `EfCatalogReference.cs`

**Làm:** trước khi lưu một trong các thay đổi trên, tìm trang chủ đề ở trạng thái nháp hoặc đã công khai đang dùng mã đó (trang không giới hạn loại sản phẩm, hoặc có gồm loại này). Có thì trả 409 `reference_in_use_by_landing` kèm tên tối đa 5 trang để nhân viên sửa trang trước. Đổi tên hiển thị và thứ tự vẫn tự do.

Trang chủ đề cũng rỗng khi một mã có hai định nghĩa khác nhau về kiểu, đơn vị hoặc phạm vi ở hai loại sản phẩm. Vì vậy kiểm cả khi tạo, bật lại, bật lọc, hoặc đổi kiểu, đơn vị, phạm vi của thuộc tính trùng mã; làm trang đang dùng bị rỗng thì cũng trả 409 như trên.

**Test:** đổi mã hoặc tắt lựa chọn đang dùng: 409, trang giữ nguyên số sản phẩm; mã không trang nào dùng thì đổi được; trang đã lưu trữ không chặn; tạo thuộc tính trùng mã nhưng khác đơn vị ở loại khác: 409 khi có trang đang dùng.

### 9.3 Đúng tên hàng và số tồn khi có hơn 500 biến thể · P2 · Q21

Admin chỉ dò 500 SKU đầu. `NFR-01` đặt mốc 2.000 biến thể. Vượt mốc thì phiên kiểm kê mở bằng link chỉ hiện mã rút gọn thay cho tên hàng, và màn Sản phẩm có thể cộng thiếu số tồn.

**File:** `hydrateVariantLabels` trong `apps/admin/src/lib/inventory-api.ts`, `product-references.tsx`, `EfInventoryQueries.cs`

**Làm:** `GET admin/inventory` nhận thêm `variantIds` và `productIds`, tối đa 100 mã mỗi lần, dùng chung phân trang và phần che số liệu theo quyền đang có. Màn hình chỉ hỏi các mã đang hiện, chia lô, và đọc **đủ mọi trang** của kết quả. Thiếu trang thì hiện "—", không hiện tổng chưa đủ. Việc này thay `GAP-P1-13-01`.

**Test:** 501 biến thể: phiên kiểm kê có SKU cuối vẫn hiện đúng tên; sản phẩm có biến thể nằm hai bên mốc 500 cộng đủ; 101 mã bị từ chối; người thiếu quyền vẫn không thấy số lượng.

### 9.4 Không mất nội dung đang gõ khi chuyển trang · P2

- **Tìm nhanh (Ctrl+K):** kết quả gọi `router.push`, còn bộ chặn "chưa lưu" chỉ bắt thẻ `a[href]`. Đang sửa sản phẩm mà chọn một kết quả thì mất hết, không có cảnh báo.
- **Form loại sản phẩm, thuộc tính:** đóng form lúc đang lưu rồi mở form khác, khi lượt lưu trước xong thì form mới bị đóng theo.

**File:** `apps/admin/src/components/ui/command-search.tsx`, `reference-panel.tsx`

**Làm:**
- Kết quả tìm nhanh là `Link` thật. Phím Enter gọi `.click()` trên link đó để đi qua bộ chặn có sẵn. Hộp hỏi phải nằm trên hộp tìm kiếm.
- Chỉ hiện sản phẩm khi kết quả thuộc đúng chữ đang gõ; hiện nay gõ nhanh rồi Enter có thể mở sản phẩm của từ khóa trước. Đổi `đ` thành `d` khi so chữ, để "don hang" ra "Đơn hàng".
- Form tham chiếu không cho đóng khi đang lưu, theo mẫu `metadataBusy` trong `taxonomy-panel.tsx`.

**Test:** sửa tên sản phẩm, Ctrl+K, chọn bằng Enter rồi bằng chuột: đều hỏi trước, chọn "Ở lại" thì chữ còn nguyên; đổi từ khóa rồi Enter ngay không mở sản phẩm cũ; làm chậm API, form đang lưu không đóng được.

### 9.5 Ô ngày giờ không tự đổi giá trị · P2 · Q21

| Hiện nay | Làm |
|---|---|
| Bấm hoặc Tab qua ô Giờ, Phút đang trống thì ô tự nhận **giờ hiện tại**. Với link theo dõi không có hạn, link hết hạn ngay, mã QR đã in ngừng chạy | `date-picker.tsx`: chỉ ghi khi người dùng đã đổi chữ trong ô đó |
| Chọn ngày kết thúc thì lấy giờ hiện tại, ví dụ 31/12 lúc 14:37. Khuyến mãi tắt giữa chiều ngày cuối | Thêm thuộc tính giờ mặc định, dùng **23:59** cho mọi ô kết thúc và hết hạn: giá khuyến mãi, voucher, chiến dịch, link. Ô đã có giờ thì giữ nguyên |
| Màn Chi phí nhớ "hôm nay" từ lúc mở. Để qua đêm thì khoản mới rơi vào ngày cũ, có thể sang tháng hay năm trước | `expenses-tab.tsx`: lấy lại ngày mỗi lần mở hộp thoại tạo hoặc sao chép |
| Để trống thời điểm thu tiền, hoàn tiền, đối soát, vận đơn thì lấy đồng hồ **máy nhân viên** (`transactionTime` trong `orders-forms.ts`) | Bốn API cho phép bỏ trống; để trống thì máy chủ dùng giờ của mình. Vẫn áp mục 8.2 cho giờ này |

Khi sửa link theo dõi, hạn mới đã qua thì hỏi xác nhận "Link sẽ ngừng chạy ngay".

**Test:** ô trống, Tab hết hộp rồi "Xong": vẫn trống; gõ 09:30 vẫn đúng; chọn ngày kết thúc ra 23:59; đồng hồ giả qua 0 giờ Việt Nam, form chi phí ra ngày mới; đồng hồ trình duyệt lệch 24 giờ, để trống: lưu giờ máy chủ; ba API tiền gửi lại cùng mã không đổi giờ (API sự kiện vận đơn chưa có mã chống ghi trùng nên không áp câu này). Chạy thử thêm trên điện thoại: gõ một chữ số rồi chạm ra ngoài không mất số.

### 9.6 Số liệu hiện đúng nghĩa · P2, P3

- **Mức thưởng giới thiệu** (P2, `referrals-tab.tsx`): màn hình viết cứng voucher thưởng 150.000đ, trong khi mặc định là 100.000đ và Owner đổi được trong Cài đặt. Bỏ mọi con số viết cứng, ghi "theo mức trong Cài đặt giới thiệu". Nhãn `yearly_reward_cap_reached` cũng bỏ số 20. Test: màn hình không còn các số này.
- **Lượt click của chiến dịch cũ** (P2, `EfCampaignMetricsQuery.cs`): bật dọn dữ liệu (Q10) thì sau 400 ngày số click về 0, còn đơn và doanh thu vẫn đủ. Tính từ `tracking_links.click_count`: người đã click là người nhận có link với số này lớn hơn 0. **Làm trước khi bật Q10.** Test: ghi click, chạy dọn, chỉ số không đổi.
- **Hàng thiếu giá vốn** (P3, `products-customers-tab.tsx`): đang hiện giá vốn 0đ và lãi bằng đúng doanh thu. Dòng có `missingCostLinesCount` lớn hơn 0 thì gắn nhãn "Thiếu giá vốn (N dòng)" và không tô màu lãi, cả trên bảng và thẻ điện thoại.
- **Số của kỳ cũ dưới tên kỳ mới** (P3, `products-customers-tab.tsx`, `expenses-tab.tsx`): chỉ giữ dữ liệu cũ khi đổi trang hoặc cách sắp xếp. Đổi kỳ hay bộ lọc thì hiện khung chờ. Test: làm chậm API rồi đổi kỳ, không còn số cũ.
- **Nhãn sai nghĩa** (P3):
  - `campaign-metrics-panel.tsx`: "Người nhận / Đã gửi" đổi thành "Đã gửi / Người nhận". "Chuyển đổi từ lượt click" đổi thành "Đơn đã giao / người nhận đã click", ghi chú có thể vượt 100% khi link được chia sẻ.
  - `products-customers-tab.tsx`: "Số ngày tồn" đổi thành "Số ngày chưa bán". Công thức giữ nguyên theo `BR-FIN-07`.
  - `category-tree-view.tsx`: thẻ "Nghệ nhân & Chất liệu" không đếm chữ của phần tóm tắt, đúng `05-api.md`.
  - `stock-list-panel.tsx`: "Tồn thấp" không cộng vào thanh tỷ lệ (`inBar: false`), vì đã nằm trong "Còn hàng" hoặc "Hết hàng".

### 9.7 Việc nhỏ về kho và danh sách · P3

| Việc | File | Làm và test |
|---|---|---|
| Sổ kho không hiện người làm (Q21) | `InventoryQueries.cs`, `movements-panel.tsx` | API trả thêm `actorName`, thêm cột "Người làm"; việc tự động ghi "Hệ thống". Test: nhân viên A điều chỉnh, dòng sổ hiện tên A |
| Hàng ngừng bán vẫn báo tồn thấp (Q22) | `EfInventoryQueries.cs`, `EfDailyDigestRead.cs`, `EfDashboardQueries.cs`, `InventoryAlertHandler.cs`, `EfProductStore.cs` | Chỉ báo khi cả sản phẩm và biến thể đang `active`; sửa cùng lúc cảnh báo, tin sáng, tổng quan, log cảnh báo nội bộ và bộ lọc tồn thấp ở cả màn Kho và màn Sản phẩm. Vẫn báo lệch sổ cho hàng ngừng bán. Test: lưu trữ sản phẩm thì các nơi cùng giảm 1 |
| Tạo phiên kiểm kê mất phản hồi rồi tạo lại ra hai phiên | `stocktakes-panel.tsx` | Dùng quy ước "chưa rõ kết quả" của gói 8. Test: máy chủ đã lưu nhưng cắt phản hồi, danh sách được tải lại |
| Cảnh báo kho chỉ hiện 50 dòng mà không nói | `alerts-panel.tsx` | Ghi "Đang hiện 50/120", kèm nút mở danh sách lọc "Tồn thấp". Làm chung mục 7.3. Test: tổng 51 thì thấy câu báo |
| Màn Sản phẩm còn số tồn cũ sau khi ghi kho | `adjustments-panel.tsx`, `receipt-editor.tsx`, `stocktake-detail.tsx` | Làm mới `inventoryKey` như `create-order.tsx`. Test: điều chỉnh rồi quay lại, có lần tải mới |
| Danh sách ngắn lại, trang đang xem báo trống | `data-table.tsx` | Tải xong mà vượt trang cuối thì lùi về trang cuối. Test: đang ở trang 2, tổng từ 21 còn 20 |
| Loại sản phẩm mới tạo chưa hiện ở màn khác tới 5 phút | `reference-panel.tsx` | Lưu xong thì làm mới `product-references` và `inventoryProductTypesKey`. Test: tạo loại rồi quay lại, thấy ngay |

---

## 5. Những phần đang tốt, không được làm yếu đi

- Mọi API quản trị có kiểm quyền; giá vốn bị ẩn khi thiếu `costs.read`; owner ở Production phải có TOTP; luôn còn ít nhất một owner.
- Giá, giảm giá và tổng tiền tính ở máy chủ, có khóa dòng và so tổng tiền khách thấy.
- Chống ghi trùng gắn với người gọi và nội dung yêu cầu; thanh toán, hoàn tiền, đối soát đều khóa đơn trước.
- HTML từ Admin qua danh sách thẻ cho phép; chữ của khách luôn hiện dạng văn bản; JSON-LD, email và phiếu giao hàng đều mã hóa ký tự.
- Bucket công khai và riêng tư tách nhau; ảnh được giải mã kiểm tra trước khi lưu; bằng chứng đổi trả chỉ mở bằng link 10 phút.
- Kho: khóa tồn trước khi đọc, ghi sổ và đổi tồn trong cùng transaction; nhập tồn đầu kỳ chỉ ghi khi đã chạy thử đúng tệp, đúng người, trong 30 phút; đọc file CSV và Excel có giới hạn dung lượng, từ chối macro.
- Chỉ Caddy mở cổng; database ở mạng nội bộ; ba tài khoản database quyền khác nhau; bảng nhật ký và sổ kho chỉ thêm.
- Báo cáo lãi lỗ, kênh, dashboard và file xuất dùng chung điều kiện nên khớp nhau; mỗi báo cáo đọc trong một snapshot; ngày tính theo giờ Việt Nam; file Excel không có tên, SĐT hay công thức.
- Import chỉ tạo mới, không ghi đè; sản phẩm luôn là bản nháp; import khách không tạo đồng ý nhận tin.
- Ô ngày tính lịch đúng, "Hôm nay" theo giờ Việt Nam; menu chuột phải và nút trên dòng luôn dùng mã của đúng dòng đó; danh mục, tác giả lưu có `rowVersion`.
- Admin: đăng xuất, đổi tài khoản hay đổi quyền đều xóa dữ liệu đã tải; bộ nhớ trình duyệt không giữ token hay dữ liệu khách; thu tiền, hoàn tiền, tạo đơn giữ nguyên mã khi gửi lại.
- Sao lưu được mã hóa trước khi ghi đĩa, khóa giải mã không nằm trên máy chủ.
- Action trong CI ghim theo SHA; SSH deploy chỉ chạy được một lệnh cố định.

## 6. Thế nào là xong một gói

1. Mỗi mục có test đỏ trước, xanh sau, đúng danh sách ở mục đó.
2. `./scripts/verify-linux.ps1 -Mode full -Manifest <manifest>` ra `RESULT=PASS`. Gói 1, 2, 3, 5, 7, 8, 9 chạy thêm `-Mode e2e`.
3. Có migration thì đã thử Up, Down, Up trên dữ liệu có sẵn.
4. Người soát độc lập cho `PASS` trên đúng manifest đó.
5. Mô tả PR ghi: mục đã làm, mã quyết định (Q1 đến Q22) liên quan, phần chưa kiểm được (`NOT_RUN`). Không mô tả cách khai thác.

## 7. Phạm vi đã soát

- **Đã đọc:** đăng nhập, phân quyền, tài khoản khách, kho, đặt hàng, thanh toán, đánh giá, ảnh, web, nhập tệp, báo cáo tài chính, màn hình Admin, hạ tầng, CI, sao lưu, script trong `scripts/`.
- **`NOT_RUN`:** chưa chạy thử tấn công, chưa đo tải.
- **Chưa kiểm được:** cài đặt GitHub, Cloudflare, R2, kho sao lưu và máy chủ thật.
- **Đọc từng dòng ở lượt cuối:** kho (xem kho, sổ kho, cảnh báo, danh sách phiếu nhập và kiểm kê), danh mục (cây danh mục, loại sản phẩm, bộ chọn sản phẩm và ảnh), báo cáo sản phẩm và khách, chỉ số chiến dịch, giới thiệu, form tác giả, và phần lớn thành phần dùng chung, gồm bộ chọn ngày.
- **Đọc phần xử lý, không đọc từng dòng phần hiển thị:** các màn Admin dài còn lại, như chi tiết đơn, chi tiết khách, sửa sản phẩm, chiến dịch, bài viết, tổng quan. Mọi file Admin đều đã được quét các chỗ chèn HTML, mở cửa sổ, lưu trình duyệt và gọi API ghi.
- **Biết trước, không sửa:** xem lại báo cáo khách của kỳ cũ có thể khác, vì khách trả hết hàng sau đó không còn tính là đã mua (`BR-RET-04`). Số tiền không bị ảnh hưởng.
- **Đã sửa sẵn trong PR #113, không làm lại:** chuyển hướng sau đăng nhập, địa chỉ khách sau Caddy, CSP của Admin, giới hạn đổi mật khẩu và báo giá, gom IPv6 theo `/64`, voucher thưởng gửi tới email đã xác minh, tự giới thiệu sau khi gộp hồ sơ, nhật ký 404 bị đầy.
