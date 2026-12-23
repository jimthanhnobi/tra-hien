# G3 Host-First Inner Loop & Final Manifest Verification

1. **Vòng lặp nhanh trên Windows Host** (không cần chờ Docker/PG17; lưu ý WDAC `0x800711C7` chặn `dotnet test`, `dotnet ef`, `generate:api` trên Windows nên 3 lệnh này chạy qua `verify-linux.ps1`):
   ```powershell
   $env:MSBUILDDISABLENODEREUSE = "1"; $env:DOTNET_CLI_USE_MSBUILD_SERVER = "0"
   dotnet build backend/TeaPremium.sln -warnaserror --nologo
   dotnet format whitespace backend/TeaPremium.sln --verify-no-changes --no-restore
   py scripts/test-ci-fastpath.py
   ./scripts/test-agent-tooling.ps1
   ```
2. **Kiểm thử trọng tâm trong Linux Docker** (khi sửa logic nghiệp vụ hoặc test PG17):
   ```powershell
   ./scripts/verify-linux.ps1 -Filter "FullyQualifiedName~<TestClassOrNamespace>" -LockWaitSeconds 300
   ```
   *(Phiên bản slim `-Filter` bỏ qua `test-ci-fastpath.py`, `dotnet format`, `migrations.ps1`, `check:api`; kết quả là `FOCUSED_PASS`, KHÔNG thay thế cho full verify.)*
3. **Hoàn thiện Immutable Implementation Record** (không ghi tự tham chiếu manifest SHA-256, commit SHA chưa publish, kết quả G4 hay CI).
4. **Đóng băng manifest & chạy đúng 1 lượt gắn cứng manifest** (`-Mode full` như dưới; candidate chỉ gồm chỉ dẫn agent/script công cụ thì dùng `-Mode tooling`, bỏ `-LockWaitSeconds`; tuyệt đối không đặt `TRA_HIEN_TEST_LOCK_PATH`):
   ```powershell
   ./scripts/candidate-manifest.ps1 -Write -Base <base-sha> -Out artifacts/<slug>/candidate.manifest
   ./scripts/verify-linux.ps1 -Mode full -Manifest artifacts/<slug>/candidate.manifest -LockWaitSeconds 300
   ```
5. Chạy `scripts/prepare-g4-handoff.ps1` và dừng tại `READY_FOR_LOCAL_G4` (không tự commit/push/PR/merge).
