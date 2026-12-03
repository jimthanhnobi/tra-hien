# P3-06 · Email khách (đặt đơn, đã nhận tiền, đang giao, hủy)

## Phạm vi và căn cứ

- Tier A vì xử lý địa chỉ email khách, trạng thái thanh toán và retry gửi ra ngoài.
- BASE tích hợp được Owner duyệt là `174151e6d1aa5c6cbb59333091bac13770bea3ca` sau PR #62 (P3-10). BASE trước là `807a65364ee9bef670d1d3a4f3b02084cc784020`. Nhánh `feature/p3-06-customer-emails`, worktree `D:\tra-hien-p3-06`.
- Full G1 đã ghi trong [hồ sơ P2-11](p2-11-implementation.md) tại `4f6065f8576fc8f11f95d3b9fb400d456f6d1080`. Cây spec lần Full G1 là `7e982c98ce17157935bd7627efe7f85403ea238d`, cây spec của BASE là `f17aeaf65645fad653bfd689f198eee75e7947df`. Đã rà diff ba tệp spec của #60/#61. Thay đổi audit/tìm kiếm/reorder Admin, `DEC-12`, `G27`, luồng đổi trả và shipment thay thế giữ được hợp đồng P3-06. Pipeline Notifications, hợp đồng outbox đơn và producer thu đủ tiền giữ nguyên qua delta này. Artifact audit gốc vắng mặt cục bộ, còn SHA và diff đã được đối chiếu trực tiếp bằng Git.
- G2 dùng [baseline kiến trúc](../architecture/conformance-review.md) và [ADR Phase 2](../decisions/ADR-P2-01-phase2-contracts.md), gồm `G22`, `ASSUMPTION-P207-04=A` và P2-13 đã merge ở `591f872`. Hợp đồng nghiệp vụ tối thiểu P3-06 là `OWNER_APPROVED`. Phạm vi amendment được duyệt gồm BR-PLT-02, BR-PLT-03 và dòng chuyển `confirmed → shipping`.

## Tích hợp P3-10

- `task-integrate.ps1` chuyển candidate sang base mới. Cả chín đường dẫn và blob khớp manifest trước tích hợp ngay sau khi chuyển base. Spec upstream của #62 giữ cây `f17aeaf65645fad653bfd689f198eee75e7947df`. So khớp blob xác nhận tính toàn vẹn của candidate khi chuyển base.
- DI của P3-10 giữ đăng ký `IClock` và `TimeProvider`; producer, worker và bước gửi cùng lấy thời gian qua cổng hiện có. `RuntimeDatabaseRoleGuard` kiểm `current_user = session_user = tp_app` khi EF mở kết nối production. `PeriodicJob` kiểm role trên chính kết nối giữ advisory lock. Persistence và periodic job tắt multiplexing và bật reset session khi trả về pool trong production. [Hồ sơ P3-10](p3-10-implementation.md)
- Bước fan-out vẫn insert trong transaction của `OutboxBatchProcessor`. Handler gửi giữ scope log riêng, lần đọc lại người nhận trước SMTP, và khóa/đồng nhất delivery như trước. Pipeline shop và hook shipment thay thế P2-10 được giữ nguyên. API sinh sẵn và cấu hình hạ tầng được kế thừa từ #62.

## Sửa finding P1 về phạm vi đặc tả

Theo ủy quyền remediation, khôi phục nguyên văn BR-PAY-03 từ BASE. Hunk BR-PAY-03 trong candidate được G4 xem xét đã vượt phạm vi ủy quyền. Giữ nguyên các amendment đã duyệt tại BR-PLT-02, BR-PLT-03 và dòng chuyển `confirmed → shipping`.

D1 vẫn được thể hiện ở dòng `payment_received_customer` của BR-PLT-03: chỉ `OrderConfirmed(auto_confirmed_on_full_payment)` theo BR-PAY-03 kích hoạt thư và đơn phải còn `paid` tại lúc gửi. BR-PAY-03 mô tả điều kiện phát đúng sự kiện đó, gồm setting auto-confirm bật. Xác nhận tay và thu đủ tiền khi setting tắt không tạo trigger gửi thư. Hai điều khoản mô tả hai bước của cùng luồng hiện có.

## Thiết kế và traceability

| Yêu cầu | Cách triển khai |
|---|---|
| FR-CRT-06, BR-CRT-05, BR-PLT-03 | `OrderPlaced` → `order_placed_customer`. Step shop vẫn chạy trên cùng composite. |
| BR-PAY-03, AC-P3-03 | `OrderConfirmed(auto_confirmed_on_full_payment)` → `payment_received_customer`, kiểm đơn vẫn `paid` ngay trước SMTP. |
| FR-SHP-02, BR-ORD-02, BR-SHP-02, DEC-09 | `OrderShipped` → `order_shipped_customer`. Đọc vận đơn `purpose=order` cùng mốc tạo với `orders.shipped_at`. Đọc tracking tại lượt gửi. |
| BR-ORD-02/05, DEC-10, AC-P3-02 | `OrderCancelled` → `order_cancelled_customer`. Chỉ mã hệ thống `payment_expired` chọn biến thể hết hạn. |
| BR-ORD-09, BR-CRM-11, NFR-04 | Chỉ đơn web đủ điều kiện. Ràng buộc hash của `orders.contact_email` khi xếp hàng. Đọc lại từ đơn ngay trước SMTP. Payload khách chỉ giữ tham chiếu, hash và metadata sự kiện để render muộn. |
| FR-PLT-02/03, BR-PLT-02/04, DEC-01 | Step ghi delivery trong transaction xử lý outbox. ID xác định theo đơn, template và kênh email. PK với `ON CONFLICT DO NOTHING` giữ snapshot đầu tiên và ngân sách retry qua worker, sự kiện lặp và các trạng thái đã gửi/dead. Consumer dùng claim `FOR UPDATE SKIP LOCKED`, log trạng thái hiện có và retry tối đa 10 lượt. |

Mỗi loại `Order*` tiếp tục có một `CompositeOrderOutboxHandler`. Step khách đăng ký trong Notifications. Payload shop dùng định dạng hiện hành và resolver settings. Template khách có kiểm tra kênh, ref và metadata riêng trước khi chọn resolver.

### Cấu hình và phục hồi

`Notifications__CustomerEmailEnabledFromUtc` nhận timestamp UTC cố định có hậu tố `Z`. Khi để trống hoặc đặt mốc tương lai, thư khách chưa được gửi. Khi bật, giữ nguyên mốc UTC qua các lần khởi động để bảo toàn ranh giới backlog. Cấu hình áp dụng đồng nhất cho các worker. Thư shop dùng cấu hình hiện hành. Có thể tắt gửi khách bằng cách bỏ mốc cấu hình. Khi lượt xử lý gặp cấu hình tắt, nó có thể hoàn tất theo quy tắc bỏ qua hiện hành.

Không có migration, Down, grants hoặc API mới. Kiểm thử fan-out chạy với role `tp_app` thông qua host ứng dụng. Candidate gồm Notifications, tệp test khách, hồ sơ này và amendment tại BR-PLT-02/03 cùng dòng chuyển `confirmed → shipping`. Remediation chỉ sửa hai tệp Markdown. Các amendment đổi trả đã merge của P2-10 nằm ngoài phạm vi.

## Ma trận kiểm chứng trước freeze

| Nhóm | Kiểm thử |
|---|---|
| Quyền producer, thu thiếu/đủ, auto-confirm bật/tắt, xác nhận tay, đơn 0đ | `BrPay03OnlyAutoConfirmationQueuesPaidEmailAndExistingApiStillEnforcesPermissions` |
| Thiếu/sai/đổi email, chống rebind khi sự kiện lặp, payload và log | `BrPlt03SendTimeRechecksMissingInvalidOrChangedOrderEmail` |
| Void làm mất paid, erase qua API thật | `BrCrm11EraseSuppressesQueuedCancellationAndVoidSuppressesQueuedPayment` |
| Tracking thiếu/có/bổ sung, HTML escape, vận đơn thay thế | `BrShp02OriginalShipmentUsesLatestTrackingAtDeliveryAndPatchDoesNotSendAgain`, `G30ReplacementCreatedBeforeDispatchDoesNotReplaceOriginalCarrierOrSendAnotherEmail` |
| Cutover, Admin/backfill, email CRM, shop, hủy hết hạn | `BrPlt03CutoverAndExclusionsLeaveShopAndCrmAddressIndependent` |
| Hủy thường, SMTP lỗi rồi phục hồi, chống gửi trùng | `BrPlt04FailedSmtpRetriesThenSendsGenericCancellationOnceWithoutPrivateReason` |
| Hai worker, một composite mỗi loại, 10 lượt thử, dead, mã lỗi an toàn | `BrPlt02ConcurrentFanoutAndDeadLetterKeepOneRowAndOneRetryBudget` |

Đã chạy `git diff --check` và lượt lọc `verify-linux.ps1 -Mode backend -Filter` cho ba lớp test Notifications. Hai lượt đầu phát hiện lỗi analyzer và định dạng. Lượt thứ ba có 57 ca đạt và một ca hồi quy shop thất bại khi fixture dùng `UPDATE`. Fixture đã đổi sang upsert.

Lượt kiểm chứng toàn bộ trên base trước bị dừng khi phát hiện base trôi, verifier trả 137. Lượt đó ghi nhận một timeout kết nối PostgreSQL ở ca Product Import. Nguyên nhân timeout còn `UNKNOWN`. Bản sao manifest, toàn bộ tệp candidate trước tích hợp và log cũ nằm tại `artifacts/p3-06/pre-integration/`. Kiểm chứng cuối gắn manifest mới được ghi trong báo cáo bàn giao và log verifier.

## Giới hạn đã duyệt

SMTP có thể đã nhận thư trước khi trạng thái `sent` commit. Khi thử lại sau lỗi tại thời điểm đó, người nhận có thể nhận thư trùng. Erase sau lần đọc cuối có thể xảy ra khi SMTP đã bắt đầu. Thư khách chỉ dùng SMTP giả và dữ liệu tổng hợp trong kiểm thử. `AC-P3-02/03` end-to-end phụ thuộc P3-02/P3-03 để chạy qua checkout công khai và job hết hạn trên cùng luồng.
