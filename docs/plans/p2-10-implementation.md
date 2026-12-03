# P2-10 — Đổi trả

- **Tier A.** Thay đổi quyền thao tác, ghi hoàn tiền và biến động tồn kho.
- **Base được duyệt.** `5011ed1466ec3ad1cddbca5d76a2eac01e1e5a46`, nhánh `feature/p2-10-returns`, worktree `D:/tra-hien-p2-10`.
- **Readiness.** Full G1 ngày 30/11/2026 đối chiếu trực tiếp đặc tả tại `4f6065f8576fc8f11f95d3b9fb400d456f6d1080`. Cây `docs/spec` tại SHA audit và BASE triển khai ban đầu cùng là `7e982c98ce17157935bd7627efe7f85403ea238d`. P2-07, P2-08, P2-09 và P2-11 đều có trong base.
- **Quyết định.** `OWNER_APPROVED` G27/B1–B4, D1=A1, D2=A, D3=A theo scoped G2 và xác nhận Owner ngày 30/11/2026. Giữ G04/G29, G30, O2=A, O3a=C và O3b phương án 3. Owner cấp riêng quyền G3 trước khi Workflow V2.1 merge. Hồ sơ nguồn ở `D:/tra-hien-workflow-v21-f07/artifacts/workflow-v21-f07/evidence/` gồm `full-g1-lead.md`, `p2-10-proposal.md`, `p2-10-scoped-g2.md` và `p2-10-owner-approval.md`. [ADR Phase 2](../decisions/ADR-P2-01-phase2-contracts.md)
- **Phạm vi.** API đổi trả Admin, tích hợp luồng hoàn tiền và vận đơn hiện có, kho, audit, đồng bộ trạng thái bán và chỉ số khách. P2-15, P2-16, chính sách khách hàng công khai ở P3 và báo cáo P&L ở P4-02 nằm ngoài lát cắt này.

## Truy vết

| Hợp đồng | Thay đổi và kiểm chứng |
|---|---|
| DEC-12, FR-RET-01, BR-RET-01, NFR-04 | `ReturnEndpoints`, `ReturnHandlers`, `EfReturnStore`. Danh sách có phân trang và lọc để tra cứu sau timeout. Ba lý do đều cần bằng chứng hợp lệ. Chủ shop có thể ghi lý do ngoại lệ cho thời hạn hoặc thiếu bằng chứng. URL GET private tối đa 10 phút. Chỉ truy vấn chi tiết dùng bộ ký URL và chỉ ký asset đã gắn với phiếu. Khi gắn, giữ cùng phạm vi người tải lên như thư viện media. Lưu lý do ngoại lệ trong ghi chú quyết định và giữ lại qua các lần duyệt, từ chối hoặc chuyển phương án. Audit che nội dung tự do. |
| BR-RET-02/03, G04/G29, O2, O3a/O3b, BR-PAY-07 | `ApproveReturn` giữ lượng. `EfReturnRefundStore` dùng chung bước chốt và tăng counter cho hoàn dương, hoàn 0đ và giao hàng thay thế thành công. Trần tiền hàng và điều kiện hoàn phí ship dùng lượng `resolved/refund`, kể cả phiếu 0đ. Tiền đã hoàn lấy từ ledger. Hoàn dương giữ `refunds.write` và idempotency của P2-07. Zero resolve cần thêm quyền chủ shop và `returns.write`. |
| G30, BR-INV-01/02/05, FR-RET-02/03, BR-SEO-21 | `ReplacementShipmentHook`, `EfInventoryReservationService`, `EfCatalogInventoryRead`. Phiếu thay thế chỉ xuất cùng variant khi gửi. Khi vận đơn thất bại quay về, nhập đúng số lượng và giá vốn của movement xuất theo từng vận đơn, kể cả giá vốn NULL. Nhận hàng gốc dùng giá vốn lúc bán. Marker do server tạo. Đảo xuất thay thế không làm mất bằng chứng bán gốc. Ghi tồn, movement, audit và invalidation trong cùng transaction. |
| BR-RET-04, BR-CRM-08/11, AC-P2-07, BR-PAY-05 | Hoàn 0đ phát `ReturnResolved` qua outbox hiện có. Hoàn thương mại dương đi qua `IRefundRecordedHook`. Phí đối soát COD để riêng khỏi số tiền đã thu của đơn. Consumer P2-11 xử lý replay, merge/erase và giữ sở thích `manual`. |

Nguồn đặc tả đã cập nhật trong phạm vi duyệt gồm [DEC-12](../spec/00-README.md#6-nhật-ký-quyết-định-dec), [BR-RET](../spec/04-business-rules.md#9-ret--đổi-trả) và API mục 4.4. Hai hợp đồng sinh tự động là `packages/api-client/openapi.json` và `packages/api-client/src/generated/schema.ts`.

## Transaction, quyền và triển khai

- Khóa cấp mã theo ngày Việt Nam đứng trước khóa đơn. Luồng thay thế khóa đơn, rồi các vận đơn liên quan theo ID, rồi phiếu và kho theo thứ tự product → variant → stock level. Mọi luồng kiểm lại trạng thái và dữ liệu dưới khóa. Không khóa CRM từ transaction đổi trả.
- Mutations của phiếu có sẵn dùng `xmin` qua `rowVersion`. Gửi hoặc nhập hoàn hàng thay thế cập nhật version phiếu. Gửi lại hoặc chuyển phương án cần mọi lần trước đã kết thúc và có đủ cặp xuất/đảo theo variant, số lượng và giá vốn.
- API Admin áp dụng AdminCookie, quyền `returns.write`, CSRF trên mọi lệnh ghi và đối chiếu quyền kép khi zero resolve. Create ở ngoài `[idem]`. Sau timeout, tra cứu theo `orderId` trước khi gửi lại. Nếu còn lượng thì hai POST create giống nhau có thể tạo hai phiếu.
- **Migration/recovery.** Không có migration hoặc hạ tầng mới. Tái sử dụng bảng, quyền và outbox có sẵn. Khi rollback bản ứng dụng, giữ chứng từ và ledger đã phát sinh để đối chiếu, không sửa trực tiếp sổ append-only.

## Ma trận kiểm thử

| Nhóm | Ca kiểm |
|---|---|
| Create, quyền và dữ liệu | `ReturnsApiTests` kiểm khoảng thời gian sát hạn, các lý do, override, tài sản khác purpose hoặc uploader, URL private/no-store, CSRF, roles, dòng trùng hoặc sai đơn, backfill, create cạnh tranh và lượng được nhả khi reject. |
| Tiền và số lượng | `ReturnsApiTests` kiểm quà 0đ hoàn trước hàng có tiền, phí ship, adjustment đã dùng hết trần, COD chưa đối soát, gross/net, replay hoàn dương và việc cộng counter một lần. `PaymentVoidAndRefundTests` kiểm half-up, giới hạn cumulative, replacement không tính vào hoàn phí ship, race giữa hoàn dương và rollback. |
| Thay thế, nhận hàng, sold evidence | `ReturnsApiTests` kiểm shipment COD 0, tồn cuối tranh chấp giữa hai đơn, variant inactive, rollback, nhận hàng/resolve lặp và đồng thời, chuyển phương án, replay sau `returned`, ledger thiếu đảo và marker giả trong input. Kiểm giá vốn lúc bán và lúc xuất, sold-out timestamp và invalidation. `ShipmentsApiAndLifecycleTests` kiểm luồng vận đơn đơn gốc và khóa kho tiếp tục hoạt động. |
| Audit, chỉ số khách và hợp đồng | `ReturnsApiTests` kiểm audit che text, tín hiệu zero resolve duy nhất và no-store. `CustomerInterestsAndStatsIntegrationTests` kiểm consumer, replay, merge/erase và sở thích manual. `CodSettlementsApiTests` kiểm đối soát và ledger. `OpenApiTests` kiểm đúng route, CSRF và idempotency. |

Trước khi đóng băng, `./scripts/verify-linux.ps1 -Mode api -WriteBack` đã sinh OpenAPI và TypeScript từ API thật và kiểm SHA-256 khi ghi về worktree (`artifacts/verify-linux/20261202-163037-337-api/verify.log`). Lượt tập trung với `ReturnsApiTests`, `ShipmentsApiAndLifecycleTests`, `PaymentVoidAndRefundTests` và `OpenApiTests` ghi nhận 42 ca PostgreSQL 17 đạt (`artifacts/verify-linux/20261202-163007-820-backend/verify.log`). Xác minh cuối dùng full suite gắn candidate manifest. Bằng chứng sau freeze lưu ở `artifacts/verify-linux/` và bàn giao G3.

## Giới hạn đã duyệt

Khi toàn bộ dòng không restockable, API trả `422 no_restockable_lines` theo D2=A. Ca này không có sự kiện nhận hàng riêng. Quy trình vận hành nhập hoàn hàng thay thế dùng sự kiện `returned` đã có của P2-08. Hạ tầng R2 thật và báo cáo tài chính qua nhiều kỳ là các kiểm chứng ở mốc triển khai hoặc lát cắt phụ thuộc tương ứng.

## Remediation sau G4 BLOCK

| Mục | Bằng chứng triển khai |
|---|---|
| F1a · rollback chốt 0đ | `ZeroResolveRollsBackAfterReturnCounterAndAuditWritesWhenOutboxInsertFails` cài trigger `AFTER INSERT` trên `platform.outbox_messages` trong DB kiểm thử. Trigger kiểm phiếu đã `resolved`, counter đã tăng và audit đã ghi trong transaction, rồi tăng sequence và gây lỗi. Sequence giữ dấu sau rollback. Kết nối riêng đọc lại trạng thái, `resolved_at`, counter, audit, outbox, đơn, chứng từ và idempotency. Bỏ trigger rồi gửi lại cùng `rowVersion` để kiểm mỗi hiệu ứng đúng một lần. Route zero resolve nằm ngoài `[idem]`. |
| F1b · rollback xuất hai variant | `SecondReplacementVariantFailureRollsBackFirstStockWriteAndShipment` cài trigger `BEFORE UPDATE OF on_hand` cho variant thứ hai theo thứ tự khóa đã dùng. Trigger xác nhận stock của variant thứ nhất đã giảm và vận đơn cùng sự kiện `created` đã được ghi, rồi tăng sequence và gây lỗi. Đối chiếu bằng kết nối riêng toàn bộ stock, giá vốn, ledger, vận đơn, sự kiện, phiếu và `xmin`, audit, outbox và `sold_out_at`. Sau khi bỏ trigger và gửi lại cùng request, có đúng một vận đơn và hai movement `replacement_out` với giá vốn từng variant. |
| F2 · hợp đồng API | `ShipmentOpenApi` áp dụng quy tắc số nguyên nghiêm ngặt có sẵn cho `CreateReplacementShipmentRequest.shippingCostVnd`. `OpenApiTests` kiểm field tùy chọn, kiểu số nguyên hoặc null, định dạng `int64` và min 0. Ca HTTP xác nhận số nguyên và null được nhận, numeric string trả 400. Đối chiếu OpenAPI với R0 chỉ ra đúng một field thay đổi. TypeScript sinh ra trường tùy chọn `shippingCostVnd` kiểu số hoặc null. |
| T1 · tranh khóa hoàn tiền | Hai request HTTP chờ cùng khóa đơn. Kiểm bằng `pg_blocking_pids` trước khi nhả khóa. Hai fixture lần lượt có và không có quyền hoàn dương, đều có tiền thực thu. Mỗi fixture chốt đúng một lần, tăng counter một lần và chỉ ghi hiệu ứng tiền, audit, outbox và idempotency tương ứng. |
| T2 · tranh tồn cuối | Vận đơn thay thế và lệnh tạo đơn Admin thật cùng chờ khóa product khi chỉ còn một đơn vị khả dụng. Sau khi nhả khóa có đúng một bên thành công, tồn và lượng giữ khớp kết quả, marker `replacement_out` gắn đúng vận đơn nếu gửi thành công. |
| T3 · consumer chỉ số khách | Gọi API zero resolve, gộp khách trước khi tiêu thụ và kiểm hai nhánh giữ khách hoặc xóa sau gộp. `OutboxBatchProcessor` xử lý chính sự kiện đã phát. Kiểm ID khách hiện hành, chỉ số, interest thủ công khi còn khách và việc giữ nguyên trạng thái ẩn danh sau erase. |

Toàn bộ sửa đổi remediation nằm ở bộ test, lớp mô tả schema cho F2, hai hợp đồng sinh tự động và hồ sơ này. Fault injection nằm trong các DB kiểm thử riêng. Luồng nghiệp vụ, đặc tả Owner duyệt và migration giữ nguyên.

Đối chiếu ma trận scoped G2 trước freeze gồm các ca gốc về policy, quyền, số lượng, trần tiền, COD, ledger, sold evidence và replay, cộng các ca rollback, concurrency và consumer ở trên. Lượt tập trung PostgreSQL 17 ghi nhận 42 ca đạt trong `ReturnsApiTests`, `CustomerInterestsAndStatsIntegrationTests` và `OpenApiTests` (`artifacts/verify-linux/20261202-230633-787-backend/verify.log`). Sinh hợp đồng qua `./scripts/verify-linux.ps1 -Mode api -WriteBack` (`artifacts/verify-linux/20261202-230513-648-api/verify.log`).

## Tích hợp base sau corrective chore A+B+C

- Base tích hợp là `5011ed1466ec3ad1cddbca5d76a2eac01e1e5a46` (PR #60). Base đã dùng khi triển khai và remediation là `679a048c653621495a42b411aeff55f9471d8b44`. Phạm vi tuân theo Workflow V2.
- Giữ hai nhóm hợp đồng trong `docs/spec/05-api.md`. P2-10 giữ các route đổi trả, quyền và giới hạn đã duyệt. PR #60 giữ reorder có idempotency, audit đúng đơn với quyền kép, search bằng JSON body và xử lý truy vấn theo yêu cầu bảo vệ PII.
- `Program.cs` và đăng ký Orders giữ middleware, endpoint, query audit của PR #60 và handler, hook của P2-10. Xung đột trong `OpenApiTests.cs` được giải theo hợp đồng tích hợp gồm 143 thao tác từ base và 8 thao tác đổi trả, tổng 151. Giữ các assertion của cả hai phía.
- Sinh lại OpenAPI và TypeScript từ ứng dụng tích hợp bằng `./scripts/verify-linux.ps1 -Mode api -WriteBack`. Delta cho phép ở test remediation là bỏ đúng một dòng trống tại EOF. Các ca F1a, F1b, F2 và T1–T3 giữ nguyên logic. Hai phía dùng schema EF và migration hiện hành.
