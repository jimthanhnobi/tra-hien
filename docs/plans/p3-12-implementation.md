# P3-12: Checklist go-live (`06 §10`) + Sửa hạ tầng safe-by-default `infra/` + Repo Gate

> **Loại hồ sơ:** Immutable Implementation Record cho task roadmap `P3-12` (`docs/spec/07-roadmap.md:140`). Hoàn tất trước khi đóng băng `candidate.manifest`; mọi Dynamic Task Status (manifest SHA-256, verify log sau freeze, verdict G4, published commit, PR/CI/merge) nằm ở báo cáo bàn giao và `artifacts/`.

## P3-12: Checklist go-live (06 §10)

- **Tier:** `A` (chạm cấu hình reverse proxy `infra/caddy/Caddyfile`, `infra/compose.prod.yml`, cổng index/canonical `X-Robots-Tag` / `SITE_INDEXABLE`, cơ chế strip header secret nội bộ `X-Store-Internal-Secret`, và cổng phát hành go-live; làn G4 mục tiêu: `A2` — 0 DB migration, 0 gói npm mới, 0 sửa `docs/spec/`, không chạm bất kỳ tệp leo thang nào trong `scripts/verify-evidence-audit.ps1`).
- **Approved BASE & Context:**
  - `origin/main` SHA: `212dcb2757aefcdd8a9e5d500ce2c48a739c09a5` (17/18 task Phase 3 đã merge: `P3-10` PR `#62`, `P3-06` PR `#63`, `P3-07` PR `#64`, `P3-14` PR `#68`, `P3-01` PR `#69`, `P3-02` PR `#70`, `P3-03` PR `#71`, `P3-04` PR `#72`, `P3-05` PR `#73`, `P3-08` PR `#74`, `P3-09` PR `#75`, `P3-13` PR `#76`, `P3-18` PR `#78`, `P3-15` PR `#79`, `P3-16` PR `#80`, `P3-17` PR `#81`, `P3-11` PR `#82`).
  - Branch: `feature/p3-12-golive-checklist-gate` · Worktree: `D:\tra-hien-p3-12`.
- **Scope / Out of scope:**
  - **Trong phạm vi (`GAP-P312-01..04`, Option A `OWNER_APPROVED`):**
    1. Sửa hạ tầng safe-by-default trên `infra/caddy/Caddyfile` (tách `X-Robots-Tag` của shop sang `import /etc/caddy/shop-robots.caddy`, tạo `shop-robots.noindex.caddy` & `shop-robots.indexable.caddy`, strip `X-Store-Internal-Secret` từ internet trên cả `(api)` và `reverse_proxy store:3000`, giữ `admin` luôn `noindex, nofollow`).
    2. Cập nhật `infra/compose.prod.yml` (mount mặc định `shop-robots.noindex.caddy`, chuyển `SITE_INDEXABLE` của `api` & `store` sang `${TP_SITE_INDEXABLE:-false}`, bổ sung `env_file: ${TP_CONFIG_DIR}/.env.store` cho `store`) và đồng bộ `infra/.env.example`, `infra/README.md`, `docs/operations/p3-10-infrastructure.md`, `infra/release/local-drill.ps1` (gồm live probe spoof `X-Store-Internal-Secret` qua Caddy và tương thích Windows PowerShell 5.1 + PowerShell 7).
    3. Tạo script tự động hóa Nhóm 1 (Repo-Verifiable Gate) tại `infra/release/check-golive-repo.sh` (không đặt trong `scripts/`).
    4. Bàn giao tài liệu vận hành `docs/operations/p3-12-golive-checklist.md` phân tách minh bạch Nhóm 1 (`VERIFIED`) vs Nhóm 2 (`HOLD_FOR_OWNER_EXTERNAL_SIGN_OFF`), ánh xạ đầy đủ 16 mục `06 §10`, 7 mục `B01`, `G24`, `Q1–Q8`, `O5`, 16 tiêu chí `AC-P3-01..16`, pre-release follow-up từ `P3-16` (`ARG MEDIA_PUBLIC_BASE_URL`), và quy trình cutover `noindex -> indexable`.
  - **Ngoài phạm vi:**
    - Không chỉnh `infra/Dockerfile*`, `.github/workflows/*`, `scripts/*`, `docs/spec/*`, `package.json`, `pnpm-lock.yaml`, hay thêm DB migration.
    - Không ký duyệt hoặc tạo PASS giả cho bất kỳ hạng mục Nhóm 2 nào (VPS/TLS/SMTP/backup/restore Production thật, thẩm định pháp lý/thuế `G24`, chốt `Q1–Q8`, xác nhận `O5`, Search Console/Merchant Center/GBP thật, hay follow-up build-arg `MEDIA_PUBLIC_BASE_URL` cho tag Production).
- **Readiness & Decision References:**
  - **Audited Full G1 Spec SHA:** `cadce575597738bf40ad7c45689482de5a5fbc3d` ([spec-inventory.md](../analysis/spec-inventory.md)); `P3-12` không sửa `docs/spec/*`.
  - **Quyết định `OWNER_APPROVED`:** Wave 3 Option A (`GAP-P312-01..04`, 2026-12-06); `B01` ([ADR-B01-right-sized-operations.md](../decisions/ADR-B01-right-sized-operations.md)); `DEC-12`, `DEC-18`, `DEC-19`, `DEC-21`, `DEC-29`, `DEC-30` ([00-README.md](../spec/00-README.md)).
  - **Quyết định giữ nguyên trạng thái chưa xác nhận / mở:**
    - `O5` (`P1-13`, `P2-02`, `P2-05`, `P2-13`): **`IMPLEMENTED_BUT_NOT_CONFIRMED`** ([ADR-P2-01-phase2-contracts.md](../decisions/ADR-P2-01-phase2-contracts.md) §5).
    - `G24` (pháp lý NĐ 13/2023 & Luật BVDLCN 2025, Bộ Công Thương, thuế/kế toán, vị trí dữ liệu R2/backup VN, chuyển dữ liệu GA4): **`EXTERNAL_VERIFICATION` / `OPEN` / `NOT_RUN`** ([spec-gaps.md](../analysis/spec-gaps.md)).
    - `Q1–Q8`: **`OPEN`** ([00-README.md](../spec/00-README.md) §5).
    - `B01` §3 (6 mục bắt buộc + 1 mục optional trên Production thật): **`NOT_RUN`** ([p0-closure-acceptance.md](../plans/p0-closure-acceptance.md) §3).
- **Requirements & Spec Traceability:**
  - [06-infrastructure.md](../spec/06-infrastructure.md) §10 (dòng 261–276) -> `docs/operations/p3-12-golive-checklist.md` §3.1.
  - [06-infrastructure.md](../spec/06-infrastructure.md) §4, §8 & `GAP-P317-01` -> `infra/caddy/Caddyfile`, `infra/caddy/shop-robots.{noindex,indexable}.caddy`, `infra/compose.prod.yml`, `infra/release/local-drill.ps1`.
  - [07-roadmap.md](../spec/07-roadmap.md) dòng 140, 145–160 (`P3-12`, `AC-P3-01..16`) -> `docs/operations/p3-12-golive-checklist.md` §2.2, `infra/release/check-golive-repo.sh`.
  - [p0-closure-acceptance.md](../plans/p0-closure-acceptance.md) §3 (`B01`), [spec-gaps.md](../analysis/spec-gaps.md) (`G24`), [00-README.md](../spec/00-README.md) §5 (`Q1–Q8`), [ADR-P2-01-phase2-contracts.md](../decisions/ADR-P2-01-phase2-contracts.md) §5 (`O5`) -> `docs/operations/p3-12-golive-checklist.md` §3.2–3.5.
  - `NFR-05`, `NFR-12`, `NFR-13`, `BR-CNT-03`, `BR-CRM-12`, `BR-SEO-12/13/60/80/84/93/94/96` -> `docs/operations/p3-12-golive-checklist.md`, `infra/release/check-golive-repo.sh`, `infra/release/local-drill.ps1`.
- **Design Decisions & Shared Contracts:**
  - **Safe-by-default cutover (`GAP-P312-01`):** Tách `X-Robots-Tag` của shop khỏi `Caddyfile` sang file fragment mount chỉ đọc `/etc/caddy/shop-robots.caddy` với mặc định `./caddy/shop-robots.noindex.caddy`, đồng bộ với `SITE_INDEXABLE: ${TP_SITE_INDEXABLE:-false}` cho cả `api` và `store`. Khi chưa khai báo biến cutover, mọi triển khai mới đều mặc định chặn lập chỉ mục (`AC-P3-09`); `admin` giữ cứng `X-Robots-Tag: noindex, nofollow`.
  - **Defense-in-depth cho 404 internal logger (`GAP-P317-01`):** Caddy luôn chạy `header_up -X-Store-Internal-Secret` trên cả `(api)` và `reverse_proxy store:3000`. Request từ internet gửi kèm đúng giá trị `STORE_INTERNAL_SECRET` vẫn bị loại bỏ header tại edge proxy và bị `StoreNotFoundEndpoints` từ chối HTTP `401` với `0` bản ghi vào `content.not_found_logs`, trong khi cuộc gọi nội bộ server-to-server `store -> http://api:8080` không đi qua Caddy vẫn hoạt động bình thường.
  - **Runtime `.env.store` isolation:** Service `store` nạp runtime `${TP_CONFIG_DIR}/.env.store` đặt ngoài checkout (mode `0600`), chứa `REVALIDATE_SECRET`, `STORE_INTERNAL_SECRET`, `GA4_MEASUREMENT_ID`, `MEDIA_PUBLIC_BASE_URL`; `infra/.env.example` chỉ giữ placeholder dạng comment, 0 secret thật.
  - **Tương thích PowerShell 5.1 & PowerShell 7 trong `local-drill.ps1`:** Chuyển sinh credential/SHA-256 sang `RandomNumberGenerator.Create()` / `SHA256.Create()` / `FileStream.Write(bytes, 0, len)`, bọc tạm `$ErrorActionPreference` khi `docker compose cp ... 2>$null`, và truyền JSON cho `curl.exe` qua tệp tạm trong `$artifacts` để tránh PowerShell 5.1 làm mất dấu ngoặc kép trên dòng lệnh native.
  - **Phân tách trung thực Nhóm 1 vs Nhóm 2:** `check-golive-repo.sh` chỉ chứng minh Nhóm 1 (Repo-Verifiable Gate); toàn bộ Nhóm 2 được giữ tường minh ở trạng thái `HOLD_FOR_OWNER_EXTERNAL_SIGN_OFF`.
- **Changed Assets:**
  - `infra/caddy/Caddyfile` (Modified)
  - `infra/caddy/shop-robots.noindex.caddy` (Added)
  - `infra/caddy/shop-robots.indexable.caddy` (Added)
  - `infra/compose.prod.yml` (Modified)
  - `infra/.env.example` (Modified)
  - `infra/README.md` (Modified)
  - `infra/release/local-drill.ps1` (Modified)
  - `infra/release/check-golive-repo.sh` (Added)
  - `docs/operations/p3-10-infrastructure.md` (Modified)
  - `docs/operations/p3-12-golive-checklist.md` (Added)
  - `docs/plans/p3-12-implementation.md` (Added)
- **Migration / Recovery:**
  - `none` (0 DB migration; giữ nguyên 13 EF Core migrations hiện hữu tới `202612061200_P3_17_NotFoundLogs.cs`).
  - Rollback cutover `indexable -> noindex`: đổi lại `TP_SITE_INDEXABLE=false` và `TP_CADDY_SHOP_ROBOTS_FILE=./caddy/shop-robots.noindex.caddy` trong `$TP_COMPOSE_ENV` rồi `docker compose up -d --wait api store caddy`.
- **Pre-Freeze Evidence:**
  - Ma trận kiểm chứng đã chạy trước khi đóng băng:
    - **Repo Gate (7 hạng mục fail-closed):** `bash infra/release/check-golive-repo.sh` -> `GOLIVE_REPO_GATE=PASS` (exit `0`), gồm `test-deploy.sh` (backup/pull/migrate rollback safety) và `validate_docs` (`scripts/ci-fastpath.py`).
    - **Docker release build & canary exclusion:** `./infra/release/build-local.ps1` -> exit `0` (loại trừ 15 canary secret/backup paths, giữ `infra/.env.example`, build đủ 5 image `api`, `migrate`, `store`, `admin`, `backup`).
    - **Live Production-like Stack Drill:** `./infra/release/local-drill.ps1 -LockWaitSeconds 300` -> `P3-10 local drill PASS.` (exit `0`), xác minh sống 13 migrations, `.env.store`, `X-Robots-Tag: noindex, nofollow` mặc định, strip `X-Store-Internal-Secret` qua Caddy (HTTP `401`, `0` dòng trong `content.not_found_logs`), từ chối `tp_owner`/`tp_readonly`, giữ CSRF qua xoay chứng chỉ A->B, backup mã hóa `age` + phát hiện tamper + restore cô lập, và rollback theo digest.
  - Toàn bộ lượt kiểm chứng cuối cùng gắn `candidate.manifest` (`check-golive-repo.sh`, `test-deploy.sh`, `local-drill.ps1`, `verify-linux.ps1 -Mode full`, `verify-evidence-audit.ps1`) được thực thi sau khi đóng băng và ghi đầy đủ trong báo cáo bàn giao cùng `artifacts/`.
- **Known Limitations, Residual Risks & Follow-ups:**
  - **Nhóm 2 Go-Live Gate (`HOLD_FOR_OWNER_EXTERNAL_SIGN_OFF`):** Chưa thực hiện trên VPS/domain/SMTP/S3/R2 Production thật (`06 §10`, `B01` §3, `G24`, `Q1–Q8`, `O5`).
  - **Pre-release follow-up từ `P3-16` (`ARG MEDIA_PUBLIC_BASE_URL`):** `apps/store` dùng `output: "standalone"` đóng băng `images.remotePatterns` lúc `next build`; cần một PR follow-up riêng truyền `ARG MEDIA_PUBLIC_BASE_URL` vào `infra/Dockerfile.release-web` và `.github/workflows/release-images.yml` trước khi phát hành tag Production với domain `media.<domain>` thật và xác minh `/_next/image` trả HTTP `200`.
  - **Local verification boundaries:** `verify-linux.ps1 -Mode full` và `local-drill.ps1` chạy cục bộ trên Docker Desktop; GitHub Actions CI và `Docker regression builds` trên runner GitHub chỉ chạy sau khi publish PR (báo cáo `NOT_RUN` ở bước G3).
