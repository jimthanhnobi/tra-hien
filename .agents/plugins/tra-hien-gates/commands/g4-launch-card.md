# G4 Blind-First Launch Card

1. Sau khi `verify-linux.ps1 -Mode full -Manifest ...` trả `RESULT=PASS coverage=FULL_ALL exit_code=0` (hoặc `-Mode tooling` trả `coverage=TOOLING` với candidate `scope=tooling`), sinh thẻ phát động G4 không phụ thuộc model:
   ```powershell
   ./scripts/prepare-g4-handoff.ps1 `
     -Task <slug> `
     -Tier <A|B> `
     -Manifest artifacts/<slug>/candidate.manifest `
     -VerifyLog artifacts/verify-linux/<stamp>-full/verify.log
   ```
2. Lệnh tự chạy `scripts/verify-evidence-audit.ps1` ở chế độ read-only:
   - Exit `0` (`EVIDENCE_AUDIT=PASS`): G4 chạy Evidence Audit (`AUDITED_G3_LOG`) + tối thiểu 1 Targeted Probe độc lập.
   - Exit `3` (`EVIDENCE_AUDIT=ESCALATE`): candidate sửa verifier/harness/CI/tools nên G4 **bắt buộc** leo thang chạy lại local `-Mode full -Manifest` (`scope=tooling` thì `-Mode tooling -Manifest`).
   - Exit `1`/`2`: fail-closed, từ chối sinh launch card.
3. Owner mở 1 tab độc lập (chọn model và mức suy luận trực tiếp trên UI) rồi dán khối prompt 5 dòng từ `artifacts/<slug>/g4-launch.md`.
