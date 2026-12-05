# Immutable Implementation Record — `chore/speedup-ci-local-and-gates`

- **Scope:** Non-roadmap Tier A Chore PR approved by Owner (`DEC-CHORE-01 = A2`, `DEC-CHORE-02 = P1`, `DEC-CHORE-03 = S1`) — tối ưu tốc độ GitHub Actions CI, local Linux verifier, backend PG17 integration tests, Playwright browser tests, loại bỏ điểm xung đột multi-worktree, sửa flake/P3 tồn đọng, bổ sung gate scripts tối giản và gói plugin độc lập mô hình.
- **Approved Base SHA:** `06f62ded142cc8376866527815ce9daae842dce5`
- **Database Migrations:** `0` (`docs/spec/` không thay đổi)
- **Tier:** `A` (chạm verifier, harness, CI workflow, `Dockerfile.tools`, và governance gates -> kích hoạt leo thang `EVIDENCE_AUDIT=ESCALATE` bắt buộc chạy lại full local ở G4).

## 1. Quyết định đã phê duyệt (`OWNER_APPROVED`)
- **`DEC-CHORE-01 = A2` (+ `OWNER_APPROVED` Governance Sync tại `AGENTS.md:44`):** Áp dụng Evidence Audit fail-closed (`scripts/verify-evidence-audit.ps1`) + tối thiểu 1 Targeted Probe độc lập tại G4 cho cả Tầng A và Tầng B, ràng buộc chặt phạm vi candidate (`ci-fastpath.py`) với `(mode, coverage)` hợp lệ (`full -> FULL_ALL`, `backend -> FULL_BACKEND|FULL_ALL`, `frontend -> FRONTEND|FULL_ALL`, `docs -> DOCS|FULL_BACKEND|FULL_ALL`), tự động leo thang (exit `3`) chạy lại full local `-Mode full -Manifest` nếu candidate sửa governance/verifier/harness/CI/Docker/Playwright/build-deps hoặc có lệch bằng chứng; đồng bộ đủ 6 nhãn bằng chứng chuẩn (bổ sung `AUDITED_G3_LOG`) tại `AGENTS.md:44`, `docs/WORKFLOW.md`, `review-gate/SKILL.md` và `reviewer.toml`.
- **`DEC-CHORE-02 = P1`:** Gói `.agents/plugins/tra-hien-gates/` và toàn bộ tài liệu/script quy trình giữ **100% model-independent** theo `AGENTS.md` (không hardcode tên model hay vendor); `scripts/prepare-g4-handoff.ps1` sinh thẻ phát động Blind-First 5 dòng dùng đường dẫn worktree tuyệt đối.
- **`DEC-CHORE-03 = S1`:** Đóng gói toàn bộ vào 1 Chore PR duy nhất từ đỉnh `main` sau khi đóng Phase 2 (`P2-16` / `06f62ded142cc8376866527815ce9daae842dce5`).

## 2. Tóm tắt thay đổi kỹ thuật theo 3 Wave

### Wave A — Backend Integration Test Speedup, Multi-Worktree Conflict Elimination & Flake/P3 Fixes
- **Host & DB Fixture Pooling:**
  - `backend/tests/TeaPremium.IntegrationTests/SharedTestAppHost.cs`: mở rộng `TestAppScopeOptions` hỗ trợ `AsyncLocalClock`, `AsyncLocalTimeProvider`, `AsyncLocalLoggerProvider`, `DelegatingCommandInterceptor`, `DelegatingTransactionInterceptor`, scoped `IMediaStorage` / `MediaStorageOptions` và `ConfigOverrides`; giữ nguyên cách ly IP rate-limit và DB theo từng scope.
  - `P009Harness.cs` và `ProductApiTests.cs`: định tuyến overload nhận `TestAppScopeOptions` qua `SharedTestAppHost`, giảm >175 lần khởi tạo `WebApplicationFactory` dư thừa across ~29 test classes; giữ nguyên dedicated factory cho các test ghi đè DI đặc thù (`ISmtpTransport`, `IOrderOutboxStep`, `IOrderCodeGenerator`, `IVariantUsage`, `ICustomerImportSaveHook`, `HeaderPermissionAuthHandler`, `RedirectLookupCache` trên `ContentRedirectTests`).
  - `PlatformDatabaseTests.cs`: lười hóa (`EnsureClassDatabase`) bản clone DB cấp class để các class chỉ dùng `P009Harness` bỏ qua clone không dùng tới.
  - `DatabaseRolesTests.cs`: hợp nhất `DatabaseRoleTemplateFixture` vào `[CollectionDefinition("DatabaseRoleTemplate")]` (`ICollectionFixture<DatabaseRoleTemplateFixture>`).
- **Loại bỏ xung đột multi-worktree cho Phase 3+:**
  - Tách `OpenApiTests.cs` nguyên khối thành `OpenApi/OpenApiContractFixture.cs` (dùng chung 1 tài liệu `/openapi/v1.json` cache trong tiến trình test cho cả 7 domain contract tests và 7 test file tiêu thụ OpenAPI khác) + 7 file theo domain (`Core`, `Store`, `CatalogInventory`, `Crm`, `OrdersPayments`, `Content`, `Reports`); thay kiểm số đếm cứng `181` bằng đối chiếu tập `(method, path)` khớp 100% với `packages/api-client/openapi.json` đã commit.
  - `ExpectedMigrationHistory.cs`, `ContentMigrationTests.cs`, `RefundsMigrationTests.cs`: neo kiểm tra lịch sử content tại mốc `UpToContent`, chuyển `ExpectedMigrationHistory.Latest` sang đọc động từ `IMigrationsAssembly` kèm khóa fail-closed `AssertDefinedPrefix`, và tách `PreContentRelationalModelTests` thành Check A (diff kề đóng băng `P207 -> Content`) + Check B (`Latest.TargetModel` vs `IDesignTimeModel` = 0 DDL).
- **Sửa lỗi tồn đọng & ổn định build:**
  - `IdempotencyTests.cs` (`T13RealAuthorizationAndAntiforgeryRunBeforeEveryReplay`): bổ sung lại luồng kiểm tra gửi lại không kèm `Idempotency-Mode` song song với `replay-only` (đóng `[P3]` từ P2-15).
  - `SalePriceApiTests.cs:249`: sửa flake ngẫu nhiên khi `System.Text.Json` escape ký tự Base64 `+` thành `\u002B` bằng `JsonSerializer.Serialize(eligible.RowVersion)`.
  - `scripts/dev-migrate.ps1`: cô lập biến môi trường `MSBUILDDISABLENODEREUSE=1` và `DOTNET_CLI_USE_MSBUILD_SERVER=0` trong `try/finally`.

### Wave B — Local Verifier, Playwright, Dockerfiles & GitHub Actions CI
- `infra/Dockerfile.tools`: tích hợp sẵn thư viện runtime Chromium/Xvfb/font Ubuntu 24.04 Noble để loại bỏ `apt-get` trong mỗi lượt chạy local; thêm `XDG_CACHE_HOME=/cache/xdg-cache` và `npm_config_update_notifier=false`.
- `apps/admin/playwright.config.ts`: bật `fullyParallel: true`, `workers: Number(process.env.PW_WORKERS) || 4`, và chọn `next start` khi `PW_USE_NEXT_START=1` (giữ mặc định `next dev` + `.next-p0-12-test` cho dev cục bộ).
- `scripts/verify-linux.ps1` & `scripts/verify-linux.sh`: đóng gói snapshot đã xác minh thành `snapshot.tar` mount `/src.tar:ro` song song `/src:ro` (tự xóa sau khi chạy), chạy `dotnet build-server shutdown` trước `dotnet test`, tinh gọn vòng `-Filter` (giữ nguyên 100% kiểm tra khi unfiltered), chạy 1 lần `pnpm install` trong `full`, song song `lint` + `typecheck`, `pnpm build` trước `PW_USE_NEXT_START=1 PW_WORKERS=4 pnpm test`, bỏ qua tải Chromium khi đã có trong `/cache/ms-playwright`, bỏ `check:api` trùng lặp trong `api()`.
- `.dockerignore`, `infra/Dockerfile.{api,release-api,web,release-web}`: thêm `**/.next-*`; đồng bộ SDK `10.0.403` cho `Dockerfile.api`; tách lớp `COPY *.csproj/packages.lock.json` + `dotnet restore` trước `COPY backend/`; đẩy `ARG APP` lên trước `COPY apps/$APP/` để thay đổi `admin` không phá cache `store` và ngược lại.
- `scripts/ci-fastpath.py`, `scripts/test-ci-fastpath.py`, `.github/workflows/ci.yml`, `.github/workflows/release-images.yml`:
  - Giữ nguyên tuyệt đối 3 tên job bắt buộc bởi branch protection (`Backend and API contract`, `Frontend verification`, `Docker regression builds`) và trigger `push: [main]`.
  - Bổ sung output fail-closed `run_admin` / `run_store` và bộ unit test ma trận đầy đủ.
  - Ghim SHA đầy đủ cho toàn bộ actions (`actions/checkout`, `setup-dotnet`, `setup-node`, `upload-artifact`, `actions/cache`, `docker/setup-buildx-action`, `docker/build-push-action`), khử gọi trùng `setup-node`, cache pnpm/Playwright/`.next/cache`, dùng Buildx GHA cache (`scope=ci-api|ci-store|ci-admin`).

### Wave C — Anti-Bloat Gate Scripts, Model-Independent Plugin & Governance Docs
- `scripts/verify-evidence-audit.ps1`: script chỉ đọc fail-closed kiểm chứng live manifest, tính độc lập candidate `tree` và suy xuất scope theo luật `scripts/ci-fastpath.py`, xác thực `verify.log` (`CANDIDATE MATCH`, `dockerfile-sha256`, cấm `lock-override=TEST_ONLY`, cặp `(mode, coverage)` hợp lệ và đủ cho scope: `full -> FULL_ALL`, `backend -> FULL_BACKEND|FULL_ALL`, `frontend -> FRONTEND|FULL_ALL`, `docs -> DOCS|FULL_BACKEND|FULL_ALL`), kiểm XML 3 tệp TRX (0 skip/0 fail) khi `coverage` bao gồm backend, và kích hoạt leo thang exit `3` (`ESCALATE`) cho toàn bộ nhóm file governance/verifier/harness/CI/Docker/Playwright/build-deps.
- `scripts/prepare-g4-handoff.ps1`: gọi `verify-evidence-audit.ps1` (hỗ trợ đủ `FULL_ALL`, `FULL_BACKEND`, `FRONTEND`, `DOCS`) và sinh `artifacts/<slug>/g4-launch.md` gồm prompt 5 dòng Blind-First 100% độc lập mô hình.
- `scripts/test-agent-tooling.ps1`: bổ sung bộ self-test cho `snapshot.tar`, `verify-evidence-audit.ps1` (ma trận scope-vs-coverage cho `frontend`/`docs`/`backend`/`full`, tamper, `FOCUSED_PASS`, `lock-override`, skipped TRX, và mở rộng `ESCALATE`), `prepare-g4-handoff.ps1`, và kiểm tĩnh chữ ký lệnh trong `publish-checkpoints.md`.
- `.agents/plugins/tra-hien-gates/`: bộ hướng dẫn lệnh cổng cục bộ 100% độc lập mô hình (`plugin.json`, `README.md`, 5 command checklists đồng bộ 1-1 với `.agents/skills/*/SKILL.md` và `docs/TOOLING.md`).
- Cập nhật đồng bộ `AGENTS.md` (dòng 44 theo `OWNER_APPROVED`), `docs/WORKFLOW.md`, `docs/TOOLING.md`, `docs/CODEX_USAGE.md`, `.agents/skills/{implementation-slice,review-gate}/SKILL.md`, `.codex/agents/reviewer.toml`.

## 3. Rủi ro & Kế hoạch hoàn tác (Rollback)
- **Không có thay đổi schema/dữ liệu** -> có thể hoàn tác sạch bằng `git revert` trên 1 commit duy nhất nếu cần.
- **Rủi ro chính đã kiểm soát:**
  - Tránh rò rỉ trạng thái singleton trên `SharedTestAppHost` bằng cách cô lập `ContentRedirectTests` (`RedirectLookupCache`) và các test ghi đè DI đặc thù trên factory riêng.
  - Bảo toàn 100% chuẩn fail-closed Tier A: giữ kiểm tra zero-skip, giữ đúng 3 tên job branch protection, không cho `-Manifest` đi kèm `-Filter`, tự động leo thang G4 khi chạm hạ tầng kiểm chứng.
