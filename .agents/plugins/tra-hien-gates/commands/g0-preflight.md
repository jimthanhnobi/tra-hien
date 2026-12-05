# G0 Preflight & Isolated Worktree

1. Xác minh trạng thái Git thực tế tại `main`:
   ```powershell
   git fetch origin --prune
   git status --porcelain
   git rev-parse origin/main
   git worktree list
   ```
2. Đảm bảo `main` sạch và khớp `origin/main` trước khi cắt nhánh mới. Không tạo worktree sớm cho plan chưa được Owner duyệt.
3. Tạo worktree cô lập cho đúng **1 task** hoặc **1 chore** đã được Owner duyệt:
   ```powershell
   ./scripts/new-task-worktree.ps1 -Task <slug> -Branch <branch-name> -Base <origin-main-sha>
   ```
4. Mọi thao tác sửa file, sinh OpenAPI và chạy verifier trong G3 bắt buộc dùng đường dẫn tuyệt đối hoặc `WorkingDirectory` trỏ vào worktree mới tạo; tuyệt đối không làm bẩn `main`.
