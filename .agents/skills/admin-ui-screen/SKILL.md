---
name: admin-ui-screen
description: Implement or upgrade a Trà Hiên V2 Admin screen under apps/admin/ strictly on the Radix Jade + Sage Design System (tokens.css, persistent layouts with partial loading, shared components/ui primitives, 4 layout archetypes, overlay z-index contract, 3-layer Quick-Copy, continuous STT row numbers, 11 anti-pattern bans, and lag-resilient UX).
---

# Admin UI Screen Implementation (`admin-ui-screen`)

Shared by Codex (`$admin-ui-screen`) and Antigravity (name the skill or its path). Always combine with `AGENTS.md`, `docs/WORKFLOW.md`, and `implementation-slice` (G3) gate rules when working inside an authorized task worktree.

## 1. Mandatory Pre-Read (before writing any code)
Read these real files in the active worktree first — never guess tokens, exports, or routes:
1. `docs/design-system/ADMIN_UI_FOUNDATION.md` (single source of truth for Admin UI rules).
2. `apps/admin/src/styles/tokens.css` (all semantic colors, radii, shadows, typography, layout sizes).
3. `apps/admin/src/components/ui/index.ts` (available shared primitives — reuse, do not reinvent).
4. `apps/admin/src/components/shell/nav-config.ts` (`ADMIN_FEATURE_FLAGS`, Sidebar hierarchy, RBAC permissions, breadcrumbs, `⌘K` entries).
5. `apps/admin/src/app/layout.tsx` and the target module's `layout.tsx` (verify persistent shell & persistent module tab frame before adding/changing routes).
6. The module's real API client contracts (`apps/admin/src/lib/api.ts`, `packages/api-client/`), existing tests (`foundations.test.tsx`, `shell.spec.ts`, module unit tests), and relevant sections in `docs/spec/`.

## 2. Choose the Layout Archetype & Persistence Boundaries
Before editing, declare which of the 4 standard archetypes fits the screen:
- **Mẫu 1 — List Screen** (ref: `products-screen.tsx`, `stock-list-panel.tsx`): `PageHeader` + independent `SegmentedSummaryBar` + `DataTable` (built-in continuous `STT` column, `keepPreviousData`, `Popover` `Lọc thêm`, 3-layer Quick-Copy, `renderMobileCard`).
- **Mẫu 2 — Entity Workspace** (ref: `product-editor.tsx`, `receipt-editor.tsx`, `stocktake-detail.tsx`): 2-column `xl:grid-cols-[minmax(0,1fr)_340px]`, `SectionAnchorBar` smooth scroll (when multi-section), direct edit (no view-first lock), sticky right rail for classification/summary/checklist/preview, and Centered `Modal` (`layer="base"` / `layer="nested"`) for auxiliary forms/pickers.
- **Mẫu 3 — Unified Catalog Hub & Compact Directory Tree** (ref: `taxonomy-panel.tsx`, `category-tree-view.tsx`): Group related taxonomy entities into **1 unified horizontal-tab Hub** wrapped in a persistent module `layout.tsx`. Render the **3-level category tree** as continuous directory rows inside **1 single `SectionCard`** with indentation + `↳` arrows (NO per-category cards and NO `STT` numbering on the 3-level tree), `Mở tất cả` / `Thu gọn`, Quick-Copy on category name/code/slug, and a 2-card contextual right rail. Open all create/edit forms in a **Centered `Modal`** (`size="lg"|"xl"|"2xl"`).
- **Mẫu 4 — Master-Detail** (ref: `reference-panel.tsx`): `lg:grid-cols-[340px_minmax(0,1fr)]`, parent list with `#1F4437` active bar on left, child details + inline level-3 chips + **Centered `Modal`** CRUD on right (no right-sliding Drawer).

**Component responsibility & partial-load check (mandatory before coding):**
- **Root Shell stays persistent:** `AdminProvider`, `ToastProvider`, `useSession()`, `Sidebar`, `Topbar`, `CommandSearch` live in persistent Root Layout (`app/layout.tsx`) — never re-mount `<AdminShell>` per leaf `page.tsx`, and never trigger full-screen `<Pending />` on `<Link>` route switches while preserving `T08`/`T16` auth invariants (neutral SSR, focus/401 expiry clears queries & redirects to `/login`).
- **Module Hub frame stays persistent:** Multi-tab modules (`/inventory/*`, `/catalog/*`) keep `PageHeader` + `SegmentedTabs` + RBAC gate in `app/<module>/layout.tsx`; switching tabs swaps ONLY `{children}` with scoped `loading.tsx` / component skeletons.
- **API & `rowVersion` boundary analysis (for Mẫu 2–4):** Merge sections sharing the same `PATCH` endpoint & `rowVersion` into one unified form + single `Lưu thay đổi` action; split sub-resources with separate endpoints, `rowVersion`, or RBAC permissions into a Centered `Modal` (`layer="base"`/`"nested"`) and sync parent `rowVersion` in background without wiping unsaved drafts.
- Only display real fields/KPIs backed by the API; hide unconfirmed design ideas behind `ADMIN_FEATURE_FLAGS`.

## 3. Implementation Rules (Zero Exceptions)
Enforce every invariant from `docs/design-system/ADMIN_UI_FOUNDATION.md`:
- **11 Hard Bans:**
  1. Zero raw `<select>` tags (always use `<Select>` from `@/components/ui/index`; never use legacy `components/data-table.tsx` for new screens).
  2. Zero `window.confirm()` / `window.alert()` (always use `<ConfirmDialog>` or `<Modal>`).
  3. Zero `<Select>` nested inside `DropdownMenu.Content` (use `<Popover>` + `<Select>` for multi-filter panels).
  4. Zero legacy CSS classes (`.catalog`, `.catalog-nav`, `.catalog-form`, `.button`, `.field`, `.pending`) and zero imports from legacy `components/ui.tsx`.
  5. Zero writes to `localStorage` or `sessionStorage` in shell, table, filter, search, or tab state.
  6. Zero new npm packages without explicit Owner approval.
  7. Zero fake `—` columns or out-of-spec features.
  8. Zero right-sliding Drawers for create/edit popups — always use a **Centered `<Modal>`** (`size="lg"|"xl"|"2xl"`, wide tab-like dialog; `Drawer` is a deprecated alias only), and always pass `layer="nested"` (`z-[65]`) to nested picker modals (`MediaPicker`, `ProductPicker`, `VariantPicker`) opened inside another modal.
  9. Zero inline top-of-page `<Alert tone="ok">` (or static green `<div>`) banners for create/edit/save/publish/copy mutation results — always use `useToast()` (`toast.success` / `toast.warning` / `toast.error` / `toast.info`) from `@/components/ui/index` at `z-[90]` (keep `FormErrorBanner` and per-`FormField` errors for validation/409/422).
  10. Zero full-screen reload / unmount of `AdminShell`, `Sidebar`, `Topbar`, or module `SegmentedTabs` on route/tab transitions — use persistent Root & Module `layout.tsx`, scoped `loading.tsx` / skeletons, and a subtle `2px` route progress indicator so only the changed data slot updates.
  11. Zero list `DataTable` without a continuous `STT` column (`pageIndex * pageSize + rowIndex + 1`, `#STT` on mobile cards) and zero entity name / SKU / code / slug without 3-layer Quick-Copy (`CopyableText` `"inline-hover"` + `"code-badge"` + `RowContextMenu` right-click `z-[70]` + mobile `…` menu, powered by `copyTextToClipboard()` with HTTP/iframe fallback and `useToast()`).
- **Overlay Stacking Contract (`z-index`):** `z-20` sticky headers/anchors/save bars · `z-30` Topbar & Sidebar · `z-40` `Popover` & toolbar `DropdownMenu` · `z-50` Centered `Modal` (`layer="base"`), `CommandSearch` (`⌘K`) · `z-[65]` Nested picker `Modal` (`layer="nested"`) · `z-[70]` `RowContextMenu` & hover `Tooltip` · `z-[75]` `<Select>` listbox portal (`pointer-events-auto`, `data-ui-select-content="true"`) · `z-[80]` `<ConfirmDialog>` · `z-[90]` `ToastViewport` (`ToastProvider`, always on top).
- **Tailwind CSS v4 pitfalls:** Keep any reset/legacy CSS inside `@layer base` / `@layer components`; use semantic `var(--*)` tokens; remember `tailwind-merge` is **not** installed (wrap `<Button>` / `<Select>` in a sized `div` instead of passing conflicting `hidden`/`w-full` classes); lock square `next/image` thumbnails with `style={{ width: size, height: size }}` + `aspect-square object-cover`.
- **Performance, Cache & Lag-Resilient UX:**
  - Isolate Header / Summary / Alerts / Table (or editor `SectionCard`s) with `React.memo`.
  - Never alter global defaults in `apps/admin/src/components/providers.tsx`; set per-query `staleTime` (`5m` reference, `30s–60s` summary/stock, `15s` + `keepPreviousData` lists) and `refetchOnWindowFocus: false`.
  - Guard Master-Detail child queries against `parentQuery.isPlaceholderData === true` and stale parent IDs.
  - Separate initial `loading` (scoped skeleton) from `fetching` (keep rows + `opacity-55` + `2px` `.ui-progress-bar` + spinning `Loader2` + `Làm mới` + `> 1500ms` slow notice + `AbortSignal` cancellation).
  - Apply `450ms` search debounce (`0ms` on clear) with 1 single custom `<X />` button.
- **RBAC & Shell Sync:** Gate every create/edit/delete/status control with `permissions`, and register new routes in `nav-config.ts` (Sidebar, breadcrumbs, `⌘K`).

## 4. Subagent Delegation Blueprint (Mandatory for Multi-Screen UI Work)
When implementing a cross-cutting UI upgrade or multi-screen module inside one worktree, split into parallel subagents with **100% strictly exclusive file ownership** (never two writers on the same file):
1. **Wave 1 — Foundation / Shared Primitives & Persistent Shell (1–2 workers, non-overlapping):**
   - *Shell & Persistent Layout worker:* `app/layout.tsx`, persistent `AdminWorkspaceShell`, module `layout.tsx` & `loading.tsx`, route progress indicator (preserving `T08`/`T16` auth invariants).
   - *Shared UI Primitives worker:* `lib/clipboard.ts`, `components/ui/copyable-text.tsx`, `components/ui/context-menu.tsx`, `components/ui/data-table.tsx` (`STT`), `components/ui/index.ts`.
2. **Wave 2 — Parallel Feature Module Workers (exclusive folders/files):**
   - Split cleanly by domain (e.g., Worker A: `components/products/*`, Worker B: `components/catalog/*`, Worker C: `components/inventory/*`, Worker D: external preview proxy if applicable).
3. **Wave 3 — Verification & Build (Parent):** Run `typecheck`, `lint --max-warnings=0`, `test:unit`, `build`, static 11-Hard-Bans audit, and restart local preview servers.
4. **Wave 4 — Parallel Read-Only Browser QA Workers (`browser` subagents):**
   - Split live verification across non-conflicting routes (`1440×900`, `768×1024`, `390×844`), inspect host-verified screenshots, and report concisely in Vietnamese.

## 5. Mandatory Verification Gate (before stopping at `READY_FOR_LOCAL_G4`)
Run and report actual command results — never fabricate output:
1. **Static & unit checks:**
   ```powershell
   pnpm --filter @teapremium/admin typecheck
   pnpm --filter @teapremium/admin lint
   pnpm --filter @teapremium/admin test:unit
   pnpm --filter @teapremium/admin build
   ```
2. **Anti-pattern static audit on touched files (all 11 Hard Bans):** Verify `0` raw `<select>`, `0` `window.confirm`/`window.alert`, `0` right-sliding `Drawer` create/edit popups, `0` inline top-of-page `<Alert tone="ok">` mutation banners, `0` `localStorage`/`sessionStorage` writes, `0` legacy CSS classes or imports from legacy `ui.tsx` / `data-table.tsx`, and `0` unauthorized `package.json` changes.
3. **Live Browser QA:**
   - Test at `1440×900` (`0px` horizontal overflow), `768×1024`, and `390×844` (`renderMobileCard` with `#STT`).
   - **Partial-load transition check:** Navigate `/inventory` → `/inventory/receipts` → `/inventory/stocktakes` and `/catalog/categories` → `/catalog/materials` → `/catalog/products`; confirm `0` full-screen `<Pending />` flash, persistent Sidebar/Topbar/Tabs DOM, `0` extra `/auth/me` calls on `<Link>` navigation, and scoped loading indicators during data fetches.
   - **Quick-Copy 3-layer check:** Test Hover Inline Copy, Click Code Badge, and Right-Click `RowContextMenu` (`z-[70]`) + `useToast()` (`z-[90]`) directly over `http://127.0.0.1:3100` (proving HTTP clipboard fallback works).
   - **Continuous `STT` check:** Verify page 1 shows `1..20` and page 2 continues `21..40` across Products, Inventory, Receipts, Stocktakes, and other `DataTable` screens (and confirm the 3-level Category Tree stays clean without `STT` numbers).
   - **Overlay & Dropdown check:** Open Centered `<Modal>` (`z-50`), nested picker (`z-[65]`), `<Select>` (`z-[75]`) in all active contexts, `<ConfirmDialog>` (`z-[80]`), and `useToast()` (`z-[90]`).
   - Capture verification screenshots and return one concise Vietnamese handoff report.
