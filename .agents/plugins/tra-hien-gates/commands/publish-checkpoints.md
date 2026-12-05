# Publish Checkpoints (A–D)

Chỉ thực thi sau khi có **Independent G4 PASS** gắn đúng `manifest_sha256` và **lệnh phê duyệt publish rõ ràng của Owner trong phiên hiện tại**. Đồng bộ 1-1 với `.agents/skills/publish-pr/SKILL.md` và `docs/TOOLING.md`. **Cấm force push. Không tự merge trừ khi Owner ủy quyền rõ ràng cho đúng PR đó.**

1. **Checkpoint A (Pre-stage — dừng ngay nếu bất kỳ mục nào lỗi):**
   - Xác nhận Owner cho phép publish trong phiên hiện tại và Independent G4 `PASS` cho đúng `manifest_sha256`.
   - Chạy `git fetch origin --prune` và xác minh `origin/main` trùng `<base>` trong manifest (nếu `origin/main` đã dịch chuyển -> dừng và chạy `base-integration` + G4 re-review).
   - Xác minh phạm vi, topology và nhánh remote:
     - **Initial publish (nhánh mới):**
       ```powershell
       ./scripts/candidate-manifest.ps1 -Verify artifacts/<slug>/candidate.manifest -RequireBase origin/main -PublishMode initial
       ```
       Xác nhận `CANDIDATE MATCH` và `git ls-remote --heads origin <branch>` rỗng.
     - **Republish (nhánh đã publish — sửa CI hoặc sau `base-integration`):**
       ```powershell
       ./scripts/candidate-manifest.ps1 -Verify artifacts/<slug>/candidate.manifest -RequireBase origin/main -PublishMode republish -PublishedHead origin/<branch>
       ```
       Đối chiếu trực tiếp remote HEAD (`git ls-remote --heads origin <branch>` == `git rev-parse origin/<branch>`) và kiểm lịch sử commit `origin/main..HEAD`.

2. **Checkpoint B (Post-stage / Pre-commit):**
   - Stage đúng các path trong manifest (gồm cả mục `DELETED` qua `git rm` / `git add --`; cấm `git add -A` mù).
   - Xác minh đồng thời working tree + staged index + base + topology:
     ```powershell
     # Initial:
     ./scripts/candidate-manifest.ps1 -Verify artifacts/<slug>/candidate.manifest -Both -RequireBase origin/main -PublishMode initial
     # Republish:
     ./scripts/candidate-manifest.ps1 -Verify artifacts/<slug>/candidate.manifest -Both -RequireBase origin/main -PublishMode republish -PublishedHead origin/<branch>
     ```
     Nếu lệch, chạy `git restore --staged -- <paths>` và dừng.
   - Kiểm `git diff --cached --stat` và `git ls-files -s` (0 `.env`, secret, `artifacts/`, dữ liệu khách hàng thật).
   - Kiểm **tương đương cây candidate không tuần hoàn**:
     - Tính `$stagedTree = (git write-tree).Trim()`.
     - Dựng `$reviewedTree` **độc lập** từ `<manifest base>` + các entry trong manifest bằng `GIT_INDEX_FILE` tạm (`git read-tree <base>` + `git update-index --add --cacheinfo <mode>,<blob>,<path>` / `--force-remove` -> `git write-tree`), hoặc đối chiếu với `tree <snapshotTree>` trong log `verify-linux.ps1 -Manifest` của đúng `manifest_sha256`.
     - Xác nhận `$stagedTree == $reviewedTree` (tuyệt đối không so `git write-tree` của index với chính nó).

3. **Checkpoint C (Post-commit / Pre-push):**
   - Tạo commit Conventional Commits (`git commit -m "<message>"`, hoặc commit merge hợp lệ từ `base-integration`).
   - Đối chiếu `git rev-parse HEAD^{tree}` == `$reviewedTree`.
   - Kiểm parent/commit topology (`git rev-list --parents -n 1 HEAD`, `git log --oneline <base>..HEAD`), delta được ủy quyền (`git diff --stat <base>..HEAD`), working tree sạch 100% (`git status --short -uall` rỗng) và `origin/main` vẫn khớp `<base>`.
   - **Lưu ý:** không chạy `-PublishMode initial` sau commit (vì `HEAD != base`). **Cấm force push.**

4. **Checkpoint D (Post-push, PR & 4-job CI):**
   - Chạy `git push -u origin <branch>` và xác nhận `git ls-remote --heads origin <branch>` == `git rev-parse HEAD`.
   - Ghi PR body (Dynamic Task Status theo `.github/pull_request_template.md`) ra `artifacts/<slug>/pr-body.md` và tạo/cập nhật PR bằng `gh pr create --body-file` (hoặc `gh pr edit --body-file`).
   - Theo dõi đủ **4 job GitHub Actions** tại đúng published SHA (`Classify changes and validate docs`, `Backend and API contract`, `Frontend verification`, `Docker regression builds`) bằng `gh run view <id> --json status,conclusion,jobs` cho tới khi 4/4 `completed/success`, phân biệt rõ job `success`, suite thực sự chạy và fast-path/`not applicable`. Owner tự review và merge.
