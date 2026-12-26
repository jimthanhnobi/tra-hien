# Trà Hiên Admin — Design System & UI Architecture Foundation

Tài liệu quy chuẩn bắt buộc cho mọi Technical Lead và coding agent trước khi xây dựng mới hoặc nâng cấp bất kỳ màn hình nào trong `apps/admin/`.

---

## 1. Mục tiêu, Phạm vi & Nguồn sự thật duy nhất

- **Phạm vi áp dụng:** Mọi màn hình mới hoặc được nâng cấp dưới `apps/admin/src/` — bao gồm Orders (Bán hàng), Catalog (Sản phẩm), Inventory (Kho), Customers (Khách hàng), Content & SEO, Marketing, Finance (Báo cáo tài chính), Settings và Staff.
- **Single Source of Truth cho Visual Tokens:** `apps/admin/src/styles/tokens.css`. Toàn bộ màu sắc (Radix Colors **Jade + Sage** kết hợp điểm nhấn **Tea Bronze**), bo góc, bóng đổ, mật độ điều khiển và hệ font đều định nghĩa tại đây và ánh xạ vào Tailwind CSS v4 qua `@theme inline` trong `apps/admin/src/app/globals.css`.
- **Hệ chữ (Typography):** Nạp qua `next/font/google` tại `apps/admin/src/app/layout.tsx`:
  - UI chính: `Be Vietnam Pro` (`--font-sans` → `--font-ui`, hỗ trợ tiếng Việt đầy đủ, trọng số `400/500/600/700`).
  - Nhãn hiệu / tiêu đề thương hiệu: `Cormorant Garamond` (`--font-serif` → `--font-brand`, trọng số `500/600/700`).
  - Mã SKU / số liệu / slug kỹ thuật: `--font-mono` kèm `tabular-nums` khi canh cột số.
- **Tham chiếu thiết kế `ui.pen` vs Sự thật dữ liệu:**
  - Bộ màn hình mẫu trong `ui.pen` (Admin A01–A06, các frame/variable chuẩn `GSQRI`, `TPTWv`, `ypVb9`) là **chuẩn thẩm mỹ, bố cục và mật độ thông tin**.
  - **Không sao chép mù quáng dữ liệu giả:** Dữ liệu hiển thị trên màn hình Admin phải trung thực 100% với hợp đồng API thật và `docs/spec/`. Không tự bịa cột, không render chuỗi giả `—` để lấp chỗ trống, và không đưa nghiệp vụ chưa có trong spec ra UI (nếu chờ Owner quyết định thì ẩn sau `ADMIN_FEATURE_FLAGS`).

---

## 2. Bảng Design Tokens & Quy tắc CSS (Tailwind CSS v4)

### 2.1. Bảng Semantic Tokens (`apps/admin/src/styles/tokens.css`)

| Nhóm | Token CSS | Giá trị | Vai trò sử dụng |
|---|---|---|---|
| **Surfaces (Sage)** | `--bg` / `--surface` | `#ffffff` | Nền card, bảng, modal, input |
| | `--canvas` | `#f7f9f8` | Nền trang tổng thể, footer dialog, hover dòng |
| | `--head` | `#f7f9f8` | Nền `<thead>` bảng dữ liệu |
| | `--sidebar` | `#fbfdfc` | Nền thanh điều hướng trái (`Sidebar`) |
| **Typography / Ink** | `--fg` | `#1a211e` | Chữ chính, tiêu đề, giá trị nổi bật |
| | `--fg-2` | `#3b423f` | Chữ cấp 2, nhãn form, nội dung đọc dài |
| | `--muted` | `#5f6563` | Mô tả phụ, metadata, placeholder thứ cấp |
| | `--faint` | `#666e6b` | Placeholder input, nhãn section viết hoa nhỏ, icon tĩnh |
| **Borders & Fills** | `--border` | `#dfe2e0` | Viền chính của card, input, button outline, đường chia |
| | `--border-soft` | `#eef1f0` | Đường chia nhẹ giữa các dòng bảng / phần trong card |
| | `--accent` | `#eef1f0` | Nền hover và nền mục đang chọn của menu, skeleton, nút ghost |
| | `--rail` | `#cfd5d2` | Trục dọc và gạch ngang nối mục con trong Sidebar |
| **Brand Primary (Radix Jade)** | `--primary` | `#208368` | CTA chính, focus ring, progress bar (đạt tương phản `4.66:1` trên trắng) |
| | `--primary-hover` | `#1a6e57` | Trạng thái hover của CTA chính |
| | `--primary-soft` | `#e6f7ed` | Nền badge/item đang chọn, highlight focus |
| | `--primary-border` | `#c3e9d7` | Viền mềm cho vùng chọn / banner nổi bật |
| | `--primary-ink` | `#1d3b31` | Chữ đậm trên nền `--primary-soft` |
| | `--primary-active-bar` | `#1f4437` | Thanh gạch trái đánh dấu mục active (Master-Detail) |
| **Brand Accent (Tea Bronze)** | `--tea` | `#a35829` | Điểm nhấn thương hiệu phụ (trà cụ / nghệ nhân / tag đặc biệt) |
| | `--tea-soft` | `#fef1e4` | Nền dịu tương ứng `--tea` |
| **Semantic Status** | `--ok` / `--ok-bg` / `--ok-fg` | `#29a383` / `#e6f7ed` / `#1d6b52` | Thành công, đang bán, đã kích hoạt, đủ tồn |
| | `--warn` / `--warn-bg` / `--warn-fg` | `#ffba18` / `#fff4d5` / `#8a4f00` | Cảnh báo, sắp hết hàng, phản hồi chậm, chờ xử lý |
| | `--bad` / `--bad-bg` / `--bad-fg` | `#e5484d` / `#ffebec` / `#c62a2f` | Lỗi validation, nguy hiểm, hết hàng, thất bại |
| | `--info` / `--info-bg` / `--info-fg` | `#0090ff` / `#e6f4fe` / `#0960ad` | Thông tin vận hành, đang xử lý, ghi chú hệ thống |
| | `--neu` / `--neu-bg` / `--neu-fg` | `#b8bcba` / `#eef1f0` / `#5f6563` | Bản nháp, lưu trữ, ngừng hoạt động, trung tính |
| **Radii** | `--radius-sm` / `--radius-md` / `--radius` | `6px` / `8px` / `10px` | Item nhỏ / nút nhỏ & badge / input & control chuẩn |
| | `--radius-card` / `--radius-pill` | `14px` / `9999px` | Card, Modal / Pill badge, Switch |
| **Elevation / Shadows** | `--shadow-xs` / `--shadow-sm` | Xem `tokens.css` | Bóng nhẹ cho card và control nổi |
| | `--shadow-popover` / `--shadow-dialog` | Xem `tokens.css` | Bóng cho `Popover`, `DropdownMenu`, `Select` / `Modal`, `ConfirmDialog` |
| **Layout & Density** | `--sidebar-width` / `--sidebar-collapsed-width` | `256px` / `60px` | Chiều rộng Sidebar mở rộng / thu gọn |
| | `--topbar-height` / `--page-max-width` | `56px` / `1440px` | Chiều cao Topbar / bề rộng tối đa nội dung |
| | `--page-padding` / `--page-padding-mobile` | `24px` / `16px` | Đệm trang desktop / mobile |
| | `--control-height-sm` / `-md` / `-lg` | `28px` / `32px` / `36px` | Chiều cao chuẩn của control (`sm` / `md` / `lg`) |

> **Lưu ý legacy aliases:** Các biến `--forest`, `--forest-deep`, `--ink`, `--line`, `--paper` ở cuối `tokens.css` chỉ tồn tại để không làm vỡ các màn hình cũ chưa nâng cấp. **Không sử dụng** trong code mới.

### 2.2. Quy tắc CSS bắt buộc với Tailwind CSS v4

1. **Bọc đúng `@layer`:** Mọi quy tắc reset hay legacy CSS trong `apps/admin/src/app/globals.css` **phải** nằm trong `@layer base` hoặc `@layer components`. CSS viết trần ngoài `@layer` sẽ ghi đè mọi utility class của Tailwind v4.
2. **Không hardcode màu hex rời rạc:** Dùng semantic token (`var(--bg)`, `var(--fg)`, `var(--primary)`, `var(--border)`…) thay vì `#1f4437`, `#208368`, `#f7f9f8` lặp lại trong JSX (ngoại lệ duy nhất là màu backdrop overlay có độ mờ trong primitive chuẩn như `bg-[#15271e]/40`).
3. **Không có `tailwind-merge` trong dependencies:** Hàm `cn()` tại `apps/admin/src/lib/cn.ts` chỉ nối chuỗi class, **không giải quyết xung đột utility**. Tránh truyền class xung đột display/spacing trực tiếp lên component đã có base class (ví dụ không truyền `hidden md:inline-flex` vào `<Button>` vốn có sẵn `inline-flex`); thay vào đó bọc bằng thẻ wrapper: `<div className="hidden md:block"><Button ... /></div>`.
4. **Khóa khung ảnh vuông với `next/image`:** Tailwind Preflight đặt `img { height: auto; }`, dễ làm méo hoặc tràn khung các ảnh sản phẩm thật không có tỷ lệ 1:1. Mọi thumbnail vuông dùng `next/image` bắt buộc gắn đồng thời `style={{ width: size, height: size }}` và class `aspect-square object-cover` (kèm container `shrink-0 overflow-hidden`).

---

## 3. Thư viện UI Primitives chuẩn & Admin Shell

Luôn import từ `@/components/ui` (`apps/admin/src/components/ui/index.ts`) — **không viết lại primitive tương đương từ đầu**.

### 3.1. UI Primitives (`apps/admin/src/components/ui/`)

| Component / Export | File nguồn | Mục đích & Hành vi chuẩn |
|---|---|---|
| `Button`, `buttonClassName` | `button.tsx` | Nút hành động chuẩn (`primary`, `outline`, `ghost`, `danger`, `subtle`; kích thước `sm`, `md`, `lg`, `icon`) |
| `Badge` | `badge.tsx` | Nhãn trạng thái / thẻ đếm nhỏ theo semantic tone |
| `StatusBadge`, `PRODUCT_STATUS_BADGE`, `CATALOG_STATUS_BADGE`, `INVENTORY_AVAILABILITY_BADGE`, `RECEIPT_STATUS_BADGE`, `STOCKTAKE_STATUS_BADGE`, `ACTIVE_FLAG_BADGE` | `status-badge.tsx` | Huy hiệu trạng thái có chấm màu đồng nhất toàn hệ thống; thêm map mới theo cùng cấu trúc `StatusMeta` cho module mới |
| `Input`, `Textarea`, `inputClassName` | `input.tsx` | Ô nhập văn bản 1 dòng / nhiều dòng, hỗ trợ `leadingIcon`, `trailingAddon`, trạng thái `invalid` / `aria-invalid` |
| `Select` | `select.tsx` | **Dropdown chọn tùy chỉnh theo Radix Jade + Sage** (thay hoàn toàn `<select>` OS). Hỗ trợ `searchable="auto"` tự bật ô tìm kiếm tiếng Việt không dấu khi `options.length >= 8`; render qua portal ở `z-[75]` kèm thuộc tính `data-ui-select-content="true"`, hoạt động mượt cả bên trong `Popover`, `Modal` gốc (`z-50`) và `Modal` lồng nhau (`z-[65]`) |
| `DatePicker`, `MonthPicker`, `DateTimePicker` | `date-picker.tsx` | **Bộ chọn ngày (`YYYY-MM-DD`), tháng (`YYYY-MM`) và ngày-giờ 24h (`YYYY-MM-DDTHH:mm`) chuẩn Radix Jade + Sage** (thay hoàn toàn popup lịch OS). Dùng toán lịch số nguyên thuần + mốc giờ Việt Nam (`Asia/Ho_Chi_Minh`), hỗ trợ controlled lẫn uncontrolled (`FormData`), lịch bắt đầu từ Thứ 2 (`T2..CN`), nhảy nhanh Tháng/Năm (`2000–2100`), render qua portal ở `z-[75]` kèm `data-ui-picker-content="true"`, hoạt động mượt trong `Popover`, `Modal` gốc (`z-50`) và `Modal` lồng nhau (`z-[65]`) |
| `Popover` | `popover.tsx` | Panel nổi cho bộ lọc nhiều tiêu chí (`Lọc thêm`) ở tầng `z-40`; chủ động bỏ qua sự kiện click/`Escape` trong `[data-ui-select-content], [data-ui-picker-content]` để người dùng chọn `<Select>` hoặc `<DatePicker>` / `<MonthPicker>` / `<DateTimePicker>` bên trong mà không làm đóng Popover |
| `FormField`, `CheckboxField`, `SwitchField` | `form-field.tsx` | Bọc nhãn, dấu bắt buộc, mô tả gợi ý, thông báo lỗi dưới input; checkbox & switch chuẩn |
| `Alert`, `FormErrorBanner`, `EmptyState`, `InlineLoading`, `PanelLoading` | `alert.tsx` | Banner cảnh báo / lỗi API / trạng thái rỗng / tải nội tuyến (chỗ nhỏ trong nút, ô chọn) / khung xám khi cả một khối hoặc biểu mẫu đang tải |
| `ToastProvider`, `useToast` | `toast.tsx` | Hệ thống thông báo nổi góc trên-phải toàn cục (`z-[90]`, tự động ẩn và tạm dừng đếm giờ khi hover/focus, 4 sắc thái `ok \| warn \| bad \| info`, đã gắn sẵn trong `AdminProvider`) |
| `Modal`, `Drawer` *(deprecated)*, `ConfirmDialog` | `dialog.tsx` | `Modal` là hộp thoại **căn giữa màn hình vừa vặn trên desktop** (`sm: 384px`, `md: 448px`, `lg: 576px`, `xl: 672px`, `2xl: 768px`, chiều cao tối đa `min(82dvh, 720px)`, hỗ trợ `subtitle`, `badge`, `layer: "base" \| "nested"` — `z-50` cho `base` và `z-[65]` cho `nested`; nhóm phụ như SEO thu gọn mặc định trừ khi có lỗi); `Drawer` là **deprecated alias** chỉ ủy quyền sang `Modal` căn giữa để tương thích ngược (không dùng cho code mới); `ConfirmDialog` là hộp thoại xác nhận hành động quan trọng/xóa nổi trên cùng mọi lớp (`z-[80]`, có `tone="danger"` và trạng thái `busy`) |
| `SegmentedTabs`, `SectionAnchorBar` | `tabs.tsx` | Thanh tab chuyển nhiều mục (hỗ trợ chế độ link route, ví dụ 5 tab của Hub phân loại Catalog) và thanh neo cuộn mượt cho workspace chỉnh sửa nhiều phần |
| `PageHeader` | `page-header.tsx` | Tiêu đề trang, mô tả ngắn, badge/metadata và vùng nút hành động phải |
| `SectionCard`, `SectionCardHeader`, `SectionCardBody`, `SectionCardFooter` | `card.tsx` | Khối card tiêu chuẩn (`rounded-[var(--radius-card)]`, viền `--border`, nền `--bg`) |
| `DataTable`, `paginationParams` | `data-table.tsx` | Bảng dữ liệu chuẩn trên TanStack Table: tích hợp sẵn cột **`STT`** liên tục theo trang (`showRowNumbers = true` mặc định, tính `pageIndex * pageSize + rowIndex + 1`, `w-12 text-center tabular-nums`, hiển thị `#STT` trên mobile card), `<thead>` memoized, toolbar tìm kiếm + bộ lọc + `Cột hiển thị` + `Làm mới`, thanh tiến độ `2px` `.ui-progress-bar`, cảnh báo phản hồi chậm `> 1500ms`, phân trang tùy chỉnh bằng `<Select>` và `renderMobileCard` cho `< 768px`. Chọn nhiều dòng: `enableRowSelection` + `rowSelection` do màn hình giữ (dòng ở trang khác vẫn được chọn), `getRowLabel` để đọc tên dòng, thanh thao tác do màn hình tự vẽ. Nhiều bộ lọc: `toolbarSplit` (tách bộ lọc xuống dòng riêng khi màn hẹp hơn `1360px`), `toolbarChips` cho các bộ lọc đang bật |
| `copyTextToClipboard`, `CopyableText`, `RowContextMenu` | `lib/clipboard.ts`, `copyable-text.tsx`, `context-menu.tsx` | Hệ thống **Quick-Copy 3 lớp** không cần cài thêm gói npm: (1) `copyTextToClipboard()` dùng `navigator.clipboard` kèm fallback `<textarea>` + `execCommand("copy")` hoạt động 100% trên HTTP local (`http://127.0.0.1:3100`) & iframe; (2) `CopyableText` gồm 2 biến thể `"inline-hover"` (hiện icon copy + tooltip sát tên SP/danh mục/slug khi hover, hiển thị sẵn trên mobile) và `"code-badge"` (thẻ monospace bấm nguyên thẻ là copy cho SKU/Barcode/mã phiếu/mã danh mục/ID, đổi viền & icon sang xanh Jade `Check`); (3) `RowContextMenu` menu chuột phải nổi tầng `z-[70]` tự căn biên màn hình, tôn trọng vùng chữ đang bôi đen (`window.getSelection()`), đi kèm nút `…` cho mobile và bắn `useToast().success(...)` (`z-[90]`) |
| `SegmentedSummaryBar` | `segmented-summary-bar.tsx` | Thanh tóm tắt chỉ số chia đoạn có thể nhấn để lọc nhanh danh sách |
| `CommandSearch` | `command-search.tsx` | Bảng lệnh nhanh `⌘K` / `Ctrl+K` tra cứu tiếng Việt không dấu |
| `useCatalogMediaMap`, `ResourceThumbnail` | `components/catalog/catalog-media-map.tsx` | Tải giới hạn bản đồ ảnh Catalog công khai (`purpose=catalog`, cache `5m`) và hiển thị ảnh bìa/chân dung vuông thật cho Hub Catalog + Edit Modal (có fallback icon/monogram an toàn) |

### 3.2. Admin Shell (`apps/admin/src/components/shell/`)

- `AdminShell` (`admin-shell.tsx`): Khung bố cục gốc quản lý Sidebar thu gọn tự động dưới `1024px` (lưu thuần trong React state, không ghi storage), mobile navigation drawer và `CommandSearch`.
- `Sidebar` (`sidebar.tsx`): Thanh điều hướng trái `256px` / `60px`, đổi bề rộng có chuyển động `200ms`; mục đang chọn dùng đúng nền hover `--accent`, không viền, không nền trắng; mục con đang chọn có một gạch ngang ngắn cùng màu trục `--rail`, cách trục và cách mục một khoảng nhỏ (dạng `| -`), trục không đậm lên và uốn cong mềm vào mục cuối; khi thu gọn, rê chuột vào mục có con thì menu con hiện ra cạnh icon; tự ẩn nhóm/mục theo RBAC. Phần menu nằm ở `sidebar-nav.tsx`, `nav-collapse.tsx`, `nav-flyout.tsx`.
- `Topbar` (`topbar.tsx`): Thanh trên cố định `56px` gồm breadcrumb động, nút kích hoạt `⌘K` và thông tin phiên đăng nhập.
- `nav-config.ts`: Nguồn cấu hình điều hướng tập trung gồm `ADMIN_FEATURE_FLAGS`, `SHELL_NAV_GROUPS`, `filterNavGroups`, `resolveBreadcrumbs`, `getCommandNavItems`. Mọi route mới phải khai báo tại đây (kèm đúng `permission` và `activePrefixes`) để Sidebar, Breadcrumb và `⌘K` đồng bộ tự động.

---

## 4. 11 Luật Cấm Cứng (Zero-Exception Rules)

Mọi màn hình Admin mới hoặc nâng cấp **bắt buộc** tuân thủ tuyệt đối 11 luật sau:

1. **Cấm `<select>` gốc trình duyệt:** Thẻ `<select>` gốc sinh popup danh sách màu xanh của hệ điều hành, phá vỡ hoàn toàn Design System. Bắt buộc dùng `<Select>` từ `@/components/ui`.
   - *Ngoại lệ duy nhất được phép:* Legacy adapter `apps/admin/src/components/data-table.tsx` giữ `pageSizeControl="native"` để bảo toàn unit test cũ `apps/admin/tests/table.test.tsx`. Không tái sử dụng adapter này cho màn hình mới.
2. **Cấm `window.confirm()` và `window.alert()`:** Mọi xác nhận xóa, lưu trữ, chuyển trạng thái hoặc thông báo chặn đều phải dùng `<ConfirmDialog>` hoặc `<Modal>`.
3. **Cấm lồng `<Select>` trong `DropdownMenu.Content`:** `Radix DropdownMenu` chiếm quyền focus/dismiss và gây xung đột sự kiện chuột/bàn phím với listbox portal. Bảng bộ lọc nhiều tiêu chí (`Lọc thêm`) bắt buộc dùng `<Popover>` kết hợp `<Select>`.
4. **Cấm dùng CSS và component legacy trong màn đã nâng cấp:** Không dùng các class cũ (`.catalog`, `.catalog-nav`, `.catalog-form`, `.button`, `.field`, `.pending`…) và không import từ `apps/admin/src/components/ui.tsx` trong bất kỳ màn hình mới/nâng cấp nào.
5. **Cấm ghi `localStorage` hoặc `sessionStorage`:** Tuyệt đối không lưu trạng thái sidebar, cột bảng, bộ lọc, tìm kiếm hay tab vào web storage. Bất biến `localStorage.length === 0 && sessionStorage.length === 0` được khóa cứng bởi `apps/admin/tests/browser/shell.spec.ts`.
6. **Cấm tự ý cài thêm gói npm mới:** Không tự thêm thư viện vào `apps/admin/package.json` khi chưa có phê duyệt rõ ràng của Owner. Mọi primitive mới phải dựng trên stack sẵn có (`Tailwind CSS v4`, `@radix-ui/react-dialog`, `@radix-ui/react-dropdown-menu`, `@tanstack/react-table`, `@tanstack/react-query`, `lucide-react`, `react-hook-form`, `zod`). Nếu thực sự cần gói mới, ghi rõ lý do và chờ Owner duyệt trước khi cài.
7. **Cấm hiển thị cột giả / `—` hoặc tính năng ngoài spec:** Mọi cột, chỉ số KPI và nút hành động phải nối API thật có kiểm soát quyền RBAC. Chỉ hiển thị các chỉ số tính được từ dữ liệu thật có giá trị hành động; các tính năng chưa được xác nhận trong `docs/spec/` phải ẩn sau `ADMIN_FEATURE_FLAGS`.
8. **Cấm dùng Drawer trượt lệch bên phải cho popup tạo/sửa:** Mọi popup tạo mới, chỉnh sửa hoặc chọn dữ liệu bắt buộc dùng **`<Modal>` căn giữa màn hình** (`size="lg" | "xl" | "2xl"`) như một tab nổi rộng rãi (`Drawer` chỉ còn là alias deprecated ủy quyền sang `Modal` căn giữa). Mọi picker mở lồng bên trong Modal sửa (`MediaPicker`, `ProductPicker`…) bắt buộc truyền `layer="nested"` (`z-[65]`).
9. **Cấm dùng banner xanh nội tuyến đầu trang (`<Alert tone="ok">` / `<div>` tĩnh) cho kết quả tạo/sửa/lưu/xuất bản/sao chép:** Bắt buộc dùng `useToast()` (`toast.success` / `toast.warning` / `toast.error` / `toast.info`) ở tầng `z-[90]` để phản hồi rõ ràng bất kể vị trí cuộn hay modal đang mở; vẫn giữ `FormErrorBanner` và lỗi dưới từng `FormField` cho lỗi validation / `409` / `422`.
10. **Cấm unmount / reload toàn màn hình (`AdminShell`, `Sidebar`, `Topbar`, thanh tab module) khi chuyển tab hoặc chuyển route con:**
    - Tuyệt đối không đặt `<AdminShell>` và `useSession()` lặp lại bên trong từng leaf `page.tsx` gây refetch `/auth/me` + chớp `<Pending />` toàn trang khi chuyển route (ví dụ `/inventory` → `/inventory/receipts` hay `/catalog/categories` → `/catalog/materials`).
    - Bắt buộc dùng **Persistent Root Shell Layout** trong `app/layout.tsx` (giữ sống `Sidebar`, `Topbar`, `CommandSearch`, `ToastProvider` và observer `useSession()` xuyên suốt điều hướng, trong khi vẫn giữ nguyên `createAdminRuntime()` default options và bảo toàn 100% bất biến bảo mật `T08`/`T16`: SSR trung tính, focus-recheck / `401` ẩn dữ liệu cũ & chuyển `/login`).
    - Với các module Hub đa tab (`/inventory/*`, `/catalog/(categories|product-types|materials|artisans|collections)`), bắt buộc dùng **Persistent Module Layout (`layout.tsx`)** giữ cố định `PageHeader` + `SegmentedTabs`; khi đổi tab chỉ vùng nội dung con thay đổi kèm **loading cục bộ** (skeleton lần đầu, `loading.tsx` tuyến con, hoặc thanh tiến độ `2px` khi refetch).
11. **Bắt buộc có cột `STT` trên bảng danh sách và Quick-Copy 3 lớp cho dữ liệu định danh:**
    - Mọi `DataTable` danh sách thực thể nhiều dòng (Sản phẩm, Kho hàng, Phiếu nhập, Kiểm kê, Đơn hàng, Khách hàng…) bắt buộc bật cột **`STT`** liên tục theo trang (`pageIndex * pageSize + rowIndex + 1`, `tabular-nums`, căn giữa, `#STT` trên mobile card). Cây phân cấp (Cây danh mục 3 cấp) **KHÔNG đánh số STT** — giữ gọn theo cấu trúc thư mục thụt lề + tổng đếm nhánh.
    - Mọi tên thực thể chính, SKU, Barcode, mã chứng từ, mã danh mục và đường dẫn slug bắt buộc áp dụng **Quick-Copy 3 lớp** (`CopyableText` `"inline-hover"` + `"code-badge"` + `RowContextMenu` chuột phải `z-[70]` kèm nút `…` mobile), dùng `copyTextToClipboard()` có fallback HTTP và báo kết quả qua `useToast()`.

---

## 5. Thang phân tầng `z-index` bắt buộc (Overlay Stacking Contract)

Tất cả overlay và phần tử dính phải tuân thủ đúng thang `z-index` chuẩn (trong đó 6 tầng overlay là `Modal (z-50)` < `Nested Picker Modal (z-[65])` < `RowContextMenu / Tooltip (z-[70])` < `Select (z-[75])` < `ConfirmDialog (z-[80])` < `ToastViewport (z-[90])`) để không bao giờ bị che khuất hoặc tranh chấp con trỏ:

| Tầng `z-index` | Thành phần áp dụng | Quy tắc bắt buộc |
|---|---|---|
| `z-20` | Sticky table header, `SectionAnchorBar`, thanh lưu dính đáy (`sticky bottom`) | Luôn nằm dưới Topbar và Sidebar |
| `z-30` | `Topbar` (`56px`), `Sidebar` (`256px` / `60px`) | Khung điều hướng cố định của `AdminShell` |
| `z-40` | `Popover` bộ lọc (`Lọc thêm`), toolbar `DropdownMenu` (`Cột hiển thị`, menu hành động hàng `…`) | Đè lên nội dung trang và Topbar khi mở gần mép trên |
| `z-50` | `Modal` tạo/sửa (`layer="base"`), `CommandSearch` (`⌘K`) | Che phủ toàn khung shell bằng hộp thoại căn giữa màn hình với lớp phủ mờ |
| `z-[65]` | `Modal` lồng nhau (`layer="nested"` — `MediaPicker`, `ProductPicker` mở từ bên trong Modal sửa) | Luôn nổi trên Modal gốc (`z-50`) mà không làm mất trạng thái form phía dưới |
| `z-[70]` | `RowContextMenu` (menu chuột phải copy nhanh) & hover `Tooltip` | Tự căn biên viewport, đóng khi click ngoài/`Escape`/cuộn trang, tôn trọng `window.getSelection()` |
| `z-[75]` | `<Select>` listbox portal & `<DatePicker>` / `<MonthPicker>` / `<DateTimePicker>` calendar portal | Bắt buộc có `pointer-events-auto` và `data-ui-select-content="true"` (cho `Select`) hoặc `data-ui-picker-content="true"` (cho bộ chọn ngày/tháng/ngày-giờ), nổi trên cả `Popover`, `Modal` gốc lẫn `Modal` lồng nhau |
| `z-[80]` | `<ConfirmDialog>` | Luôn nổi trên mọi lớp hộp thoại và bộ chọn (kể cả khi mở xác nhận xóa từ trong `Modal` gốc hoặc `Modal` lồng nhau) |
| `z-[90]` | `ToastViewport` (`ToastProvider`) | Tầng trên cùng cho thông báo nổi góc trên-phải; không bao giờ bị che khuất dưới `Modal`, `Nested Picker`, `ContextMenu`, `Select` hay `ConfirmDialog` |

---

## 6. 4 Mẫu Layout Chuẩn & Cây quyết định

### 6.1. Bốn mẫu Layout chuẩn

| Mẫu | Tên & Tham chiếu thật | Cấu trúc chuẩn | Khi nào dùng |
|---|---|---|---|
| **Mẫu 1** | **Danh sách (`List Screen`)**<br>Tham chiếu `A02`: `apps/admin/src/components/products/products-screen.tsx` | `PageHeader` → `SegmentedSummaryBar` (query đếm tổng quan độc lập) → `DataTable` (`keepPreviousData`, `<thead>` memoized, `Popover` `Lọc thêm`, `renderMobileCard` cho `< 768px`) | Danh sách đơn hàng, sản phẩm, tồn kho, khách hàng, bài viết, phiếu nhập |
| **Mẫu 2** | **Chi tiết / Chỉnh sửa thực thể phức hợp (`Entity Workspace`)**<br>Tham chiếu `A03`: `apps/admin/src/components/products/product-editor.tsx` & `apps/admin/src/app/catalog/products/new/page.tsx` | Bố cục 2 cột `xl:grid-cols-[minmax(0,1fr)_340px]`: thanh `SectionAnchorBar` cuộn mượt (thay cho 5 tab khóa cứng), mở ra sửa trực tiếp (không khóa view-first); cột trái là các `SectionCard` nội dung chính; cột phải `sticky` cho phân loại, checklist điều kiện xuất bản và preview; các thao tác phụ/chọn tài nguyên mở qua **Centered `Modal`** (`layer="base"` / `layer="nested"`) | Thực thể lớn có nhiều nhóm trường, rich text, SEO, biến thể/ảnh đi kèm (Sản phẩm, Đơn hàng chi tiết, Bài viết) |
| **Mẫu 3** | **Hub phân loại hợp nhất & Cây thư mục gọn (`Unified Catalog Hub & Compact Directory Tree`)**<br>Tham chiếu: `Danh mục & Phân loại` (`apps/admin/src/components/catalog/taxonomy-panel.tsx`, `category-tree-view.tsx`) | Gom các mục phân loại chung miền vào **1 Hub tab ngang duy nhất** (ví dụ 5 tab: `Cây danh mục`, `Loại SP & Thuộc tính`, `Chất liệu`, `Nghệ nhân`, `Bộ sưu tập`; Sidebar chỉ giữ 2 mục gọn `Tất cả sản phẩm` + `Danh mục & Phân loại`). Riêng **Cây danh mục 3 cấp** hiển thị dạng dòng thư mục liên tục trong **1 `SectionCard` duy nhất** với thụt lề + mũi tên `↳` (KHÔNG tách card riêng từng danh mục), có nút `Mở tất cả` / `Thu gọn`, nút `+ Con` gắn sẵn `parentId`, lọc tiếng Việt không dấu giữ nguyên chuỗi node cha và ghép **cột phải 2 khối ngữ cảnh nhanh** (2-card contextual right rail). Mọi thao tác tạo/sửa mở bằng **Centered `Modal`** (`size="lg"\|"xl"\|"2xl"`) ngay trên nền danh sách (giữ nguyên bộ lọc & trạng thái mở/đóng phía sau) | Nhiều thực thể CRUD/phân loại chung miền nghiệp vụ cần gom gọn trong 1 Hub đa tab để giảm độ sâu Sidebar, đặc biệt khi có cây danh mục 3 cấp cần quét nhanh |
| **Mẫu 4** | **Phân cấp tham chiếu 2–3 tầng (`Master-Detail`)**<br>Tham chiếu: `Loại sản phẩm & Thuộc tính` (`apps/admin/src/components/catalog/reference-panel.tsx`) | Lưới 2 cột `lg:grid-cols-[340px_minmax(0,1fr)]` cho dữ liệu tham chiếu 2–3 tầng: cột trái là danh sách nhóm cha với gạch trái active `#1F4437`, cột phải là chi tiết thuộc tính/mục con + inline chips tầng 3 và thao tác tạo/sửa qua **Centered `Modal`** (`size="lg"\|"xl"\|"2xl"`) | Dữ liệu tham chiếu cha–con–cháu cần đối chiếu song song hai cột; **không** dùng drill-down thay trang làm mất ngữ cảnh khi F5 |

### 6.2. Cây quyết định: "Khi nào gộp, khi nào tách?"

1. **Gộp section trong cùng `Entity Workspace` (Mẫu 2):**
   - Các section dùng **chung 1 endpoint `PATCH` và chung 1 `rowVersion`** (ví dụ: thông tin chung + mô tả + SEO + thuộc tính của sản phẩm) → **gộp vào 1 form state và 1 nút `Lưu thay đổi` duy nhất** (kèm thanh dính khi có thay đổi chưa lưu).
2. **Tách sang Centered `Modal` hoặc nút lưu riêng:**
   - Sub-resource có **endpoint riêng, `rowVersion` riêng hoặc quyền RBAC riêng** (ví dụ: Biến thể SKU, Thư viện ảnh, Thanh toán đơn hàng) → tách sang **Centered `Modal`** (`size="lg" | "xl" | "2xl"`; picker lồng nhau dùng `layer="nested"`) hoặc khối thao tác độc lập. Khi sub-resource cập nhật thành công và làm thay đổi `rowVersion` của bản ghi cha, đồng bộ `rowVersion` mới ở nền mà **không được reset bản nháp đang gõ dở** của người dùng.
3. **Chọn giữa Mẫu 1 / 2 / 3 / 4:**
   - Thực thể đơn lẻ dạng bảng dài → **Mẫu 1**.
   - Nhóm các thực thể phân loại/CRUD chung miền gom dưới 1 mục Sidebar (kèm cây danh mục 3 cấp dạng thư mục gọn) → **Mẫu 3**.
   - Cấu trúc tham chiếu cha–con 2–3 tầng quy mô nhỏ/vừa cần đối chiếu song song 2 cột → **Mẫu 4**.
   - Chi tiết bản ghi phức hợp nhiều khối dữ liệu & checklist trạng thái → **Mẫu 2**.

---

## 7. Chuẩn Kiến trúc Đúng vai, Hiệu năng, Cache & UX chống Lag

### 7.1. Nguyên tắc Đúng vai — Không tải thừa (Persistent Shell, Partial-Load & Scoped Loading)

Mỗi tầng component chỉ làm đúng một nhiệm vụ và chỉ tải lại đúng phần dữ liệu thay đổi:

1. **Root Persistent Shell (`app/layout.tsx` + `AdminWorkspaceShell`):**
   - Khung gốc `AdminProvider`, `ToastProvider`, `useSession()`, `Sidebar`, `Topbar`, `CommandSearch` và thanh tiến độ chuyển tuyến mảnh `2px` ở mép dưới `Topbar` được mount **duy nhất 1 lần ở Root Layout** — không bao giờ unmount khi điều hướng giữa các route Admin.
   - Observer `useSession()` luôn sống xuyên suốt điều hướng nên không bị `gcTime: 0` dọn mất cache phiên và không gọi lại `/auth/me` ở mỗi lần bấm `<Link>`; đồng thời vẫn recheck khi quay lại tab (`focus`), theo chu kỳ `60s`, và xử lý ngay `401` qua `api.onUnauthorized` (bảo toàn 100% test bảo mật `T08`/`T16` trong `foundations.test.tsx` và `shell.spec.ts`). Các route xác thực (`/login`, `/change-password`, `/totp-setup`, `/403`) render standalone không gắn `AdminShell`.
2. **Module Hub Persistent Frame (`app/<module>/layout.tsx`):**
   - Các module đa tab (Kho `/inventory/*`, Hub Danh mục & Phân loại `/catalog/(categories|product-types|materials|artisans|collections)`) đặt `PageHeader`, `SegmentedTabs` và cổng kiểm tra RBAC ở `layout.tsx` cấp module. Chuyển giữa các tab giữ nguyên Sidebar + Topbar + PageHeader + Tabs, chỉ hoán đổi `{children}` bên trong.
3. **Loading cục bộ thay cho màn hình chờ toàn trang:**
   - Cung cấp `loading.tsx` theo segment (render skeleton chỉ trong vùng nội dung chính) và skeleton khớp chiều cao dòng/card ở từng panel con khi `isPending && !data`. Cấm hiện `<Pending />` che phủ toàn màn hình khi chuyển tab hoặc đổi trang.
4. **Hàm Clipboard dùng chung an toàn HTTP & iframe (`lib/clipboard.ts`):**
   - Mọi thao tác copy đi qua `copyTextToClipboard()` (`navigator.clipboard.writeText` khi secure context + fallback `<textarea>` ẩn + `document.execCommand("copy")`) để chạy ổn định cả trên production HTTPS lẫn preview HTTP cục bộ (`http://127.0.0.1:3100`).

### 7.2. Cô lập Re-render, Cache cục bộ & Chống spam API

1. **Cô lập re-render theo vùng (`React.memo`):**
   - Tách riêng Header, Summary bar, Table/Filters (hoặc từng `SectionCard` trong Editor) bằng `React.memo` và memo hóa `columns` / callback ổn định. Khi người dùng gõ ô tìm kiếm, chọn filter hoặc đổi trang, không kéo re-render toàn bộ trang hay làm giật con trỏ gõ.
2. **Cấu hình TanStack Query cục bộ — giữ nguyên default toàn cục:**
   - **Không chỉnh sửa** `defaultOptions` trong `apps/admin/src/components/providers.tsx` (`staleTime: 0`, `gcTime: 0`, `refetchOnWindowFocus: "always"` được bảo vệ bởi `apps/admin/tests/foundations.test.tsx`).
   - Thay vào đó, cấu hình `staleTime`, `gcTime` và `refetchOnWindowFocus: false` ngay tại từng `useQuery` theo tính chất dữ liệu:
     - Danh mục / dữ liệu tham chiếu ít biến động: `staleTime: 5 * 60_000` (5 phút).
     - Tổng quan / thanh tóm tắt / tồn kho: `staleTime: 30_000`–`60_000` (30–60 giây).
     - Danh sách phân trang: `staleTime: 15_000` (15 giây) kết hợp `placeholderData: keepPreviousData`.
   - `clearOtherQueries()` trong `providers.tsx` vẫn đảm bảo xóa sạch toàn bộ cache nghiệp vụ khi đổi tài khoản, đăng xuất hoặc nhận `401`.
3. **Chặn race condition trong Master-Detail:**
   - Không kích hoạt query tầng con khi `parentQuery.isPlaceholderData === true` hoặc khi ID mục cha đang chọn không khớp danh sách cha đã tải xong.
4. **Tách biệt rạch ròi `loading` vs `fetching` & phản hồi khi mạng chậm:**
   - **`loading` (lần tải đầu chưa có dữ liệu):** Render skeleton khớp chiều cao dòng/card để tránh nhảy layout (CLS).
   - **`fetching` (đổi trang / lọc / làm mới đã có dữ liệu):** Giữ nguyên dữ liệu cũ (làm mờ nhẹ `opacity-55`), chạy thanh tiến độ mảnh `2px` `.ui-progress-bar` ở mép trên bảng, icon `Loader2` xoay, nút `Làm mới`, và truyền `AbortSignal` từ `queryFn({ signal })` xuống `api` để hủy request cũ khi người dùng gõ/lọc liên tiếp.
   - **Cảnh báo chậm `> 1500ms`:** Nếu request kéo dài quá `1500ms`, hiển thị banner trạng thái nhẹ (`Hệ thống đang phản hồi chậm hơn bình thường…`) kèm nút `Tải lại ngay` (đã tích hợp sẵn trong `DataTable`).
5. **Chuẩn ô tìm kiếm & chống spam API (`450ms` debounce):**
   - Nút xóa mặc định của trình duyệt (`::-webkit-search-cancel-button`) đã được ẩn toàn cục tại `globals.css` (`@layer base`); các ô tìm kiếm chỉ render đúng **1 nút `<X />` tùy biến** khi có nội dung để tránh lỗi hiển thị 2 dấu `×`.
   - Mọi ô tìm kiếm gọi API máy chủ (`DataTable`, `CommandSearch`, `MediaPicker`, `ProductPicker`…) bắt buộc áp dụng **debounce `450ms`** khi người dùng đang gõ (phù hợp tốc độ gõ dấu tiếng Việt Telex/VNI, tránh gọi API liên tục giữa từ) và xóa ngay (`0ms`) khi ô tìm kiếm về rỗng.

---

## 8. Checklist bàn giao & Kiểm thử trực quan (trước khi dừng / bàn giao G4)

Trước khi đánh dấu `READY_FOR_LOCAL_G4`, mọi màn hình Admin mới/nâng cấp phải vượt qua đủ các mục sau:

- [ ] **Kiểm tra tĩnh & build xanh:**
  - `pnpm --filter @teapremium/admin typecheck`
  - `pnpm --filter @teapremium/admin lint` (`--max-warnings=0`)
  - `pnpm --filter @teapremium/admin test:unit`
  - `pnpm --filter @teapremium/admin build`
- [ ] **Kiểm tra 11 Luật Cấm Cứng trên mã nguồn vừa chạm:**
  - `0` thẻ `<select>` trần trong màn hình mới/nâng cấp (chỉ dùng `<Select>` từ `@/components/ui`).
  - `0` lời gọi `window.confirm` / `window.alert`.
  - `0` `<Select>` lồng trong `DropdownMenu.Content`.
  - `0` class legacy (`.catalog`, `.catalog-nav`, `.catalog-form`, `.button`, `.field`, `.pending`) và `0` import từ `../ui.tsx`.
  - `0` ghi `localStorage` / `sessionStorage`.
  - `0` gói npm tự ý thêm ngoài phê duyệt Owner; `0` cột `—` giả / trường bịa ngoài API.
  - `0` Drawer trượt lệch bên phải cho popup tạo/sửa; 100% dùng `<Modal>` căn giữa (`size="lg"|"xl"|"2xl"`) và mọi picker lồng bên trong truyền `layer="nested"`.
  - **Toast Notification:** `0` banner `<Alert tone="ok">` nội tuyến đầu trang cho kết quả mutation; đã xác minh `useToast()` bật nổi rõ ràng ở tầng `z-[90]` trên cả `<Modal>` đang mở.
  - **Persistent Shell & Partial-Load:** Chuyển giữa các tab trong cùng module (`/inventory` ↔ `/inventory/receipts`, `/catalog/categories` ↔ `/catalog/materials`) và giữa các module (`/catalog/products` ↔ `/inventory`) không chớp `<Pending />` toàn trang, `Sidebar`/`Topbar`/`SegmentedTabs` không unmount, không gọi lại `/auth/me` ở mỗi lần bấm `<Link>`, và chỉ vùng nội dung mới hiển thị skeleton/progress cục bộ.
  - **Cột `STT` liên tục & Quick-Copy 3 lớp:** Mọi bảng danh sách nhiều dòng có cột `STT` liên tục qua trang (`1..20`, trang 2 tiếp `21..40`, mobile card hiển thị `#STT`); tên SP/danh mục, SKU, mã phiếu, slug hỗ trợ đầy đủ Hover Inline Copy, Click Code Badge và Right-Click `RowContextMenu` (`z-[70]`) + Toast (`z-[90]`) hoạt động thực tế trên `http://127.0.0.1:3100`.
- [ ] **Kiểm tra RBAC & Hợp đồng dữ liệu:**
  - Nút tạo/sửa/xóa/lưu ẩn hoặc khóa đúng theo quyền (`permissions`); route mới đã đăng ký trong `nav-config.ts` (Sidebar + Breadcrumb + `⌘K`).
  - Lỗi validation/API hiển thị rõ qua `FormErrorBanner` / `FormField`; đổi trang hoặc lọc không làm trắng bảng hay mất bản nháp đang sửa.
- [ ] **Browser QA trực quan trên 3 kích thước màn hình:**
  - Desktop `1440×900`: `0px` tràn ngang (`scrollWidth <= clientWidth`), canh lề/mật độ khớp Design System, không méo ảnh thumbnail.
  - Tablet `768×1024`: Sidebar thu gọn gọn gàng, bảng/form không chồng lấn.
  - Mobile `390×844`: `renderMobileCard` hiển thị đủ thông tin cốt lõi, nút hành động chạm dễ, không tràn ngang.
- [ ] **Kiểm tra thực tế mọi Overlay & Dropdown:**
  - Mở trực tiếp mọi popup tạo/sửa, xác nhận hiển thị bằng `<Modal>` **căn giữa màn hình** (`z-50`, không trượt lệch bên phải).
  - Mở các picker lồng nhau (`MediaPicker`, `ProductPicker`…) từ bên trong `<Modal>` sửa, xác nhận hiển thị ở tầng `layer="nested"` (`z-[65]`) nổi sạch trên Modal gốc mà không mất dữ liệu đang nhập.
  - Mở trực tiếp **từng `<Select>`** ở cả 4 ngữ cảnh (nếu có): ngoài trang chính, bên trong `<Popover>` lọc, bên trong `<Modal>` gốc (`z-50`), và bên trong `<Modal layer="nested">` (`z-[65]`). Xác nhận 100% dùng giao diện Radix Jade+Sage ở tầng `z-[75]` (không còn popup xanh OS), không bị cắt/khuất dưới overlay khác, và click chọn item không làm đóng nhầm `Popover` hoặc `Modal`.
  - Mở `<ConfirmDialog>` từ bên trong `Modal` gốc hoặc `Modal` lồng nhau, xác nhận nổi trên cùng mọi lớp (`z-[80]`).
  - Chụp ảnh màn hình đối chiếu cho báo cáo bàn giao.
