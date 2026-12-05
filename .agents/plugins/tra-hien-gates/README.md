# Trà Hiên V2 — `tra-hien-gates` Local Plugin Bundle

Bộ hướng dẫn lệnh chuẩn hóa cho quy trình cổng `G0 -> G3 -> G4 -> Publish` của Trà Hiên V2 (`DEC-CHORE-02 = P1`).

## Nguyên tắc bắt buộc
- **100% model-independent** theo `AGENTS.md`: không hardcode tên model hay vendor. Owner chọn model và mức suy luận trực tiếp trên UI.
- **Một nguồn chuẩn duy nhất:** mọi bất biến về cổng và kịch bản kiểm chứng đều bám `AGENTS.md`, `docs/WORKFLOW.md`, `docs/TOOLING.md` và `.agents/skills/*/SKILL.md`.
- **Single Main Lane:** mỗi thời điểm chỉ 1 task giữ khóa PG17 và đi trọn luồng chốt DB/OpenAPI + G4 + Merge.

## Danh sách lệnh trong bundle
1. [`commands/g0-preflight.md`](commands/g0-preflight.md): Kiểm tra hiện trạng Git, tạo worktree cô lập (`scripts/new-task-worktree.ps1`).
2. [`commands/g3-inner-loop.md`](commands/g3-inner-loop.md): Vòng lặp nội bộ Host-First + chốt manifest + 1 lần `verify-linux.ps1 -Mode full -Manifest`.
3. [`commands/g4-launch-card.md`](commands/g4-launch-card.md): Sinh thẻ phát động Blind-First G4 5 dòng bằng `scripts/prepare-g4-handoff.ps1`.
4. [`commands/g4-rereview.md`](commands/g4-rereview.md): Tái kiểm G4 sau sửa lỗi hoặc `base-integration`.
5. [`commands/publish-checkpoints.md`](commands/publish-checkpoints.md): Quy trình 4 checkpoint A–D và theo dõi 4 job GitHub Actions CI.
