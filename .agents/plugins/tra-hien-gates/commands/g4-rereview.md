# G4 Focused Re-Review

1. Khi G3 đã khắc phục finding từ G4 hoặc đã chạy `base-integration`, phải đóng băng lại `candidate.manifest` mới và chạy lại xác minh tương ứng.
2. Tại phiên G4 độc lập (100% read-only):
   - Kiểm tra `candidate-manifest.ps1 -Verify <manifest>` khớp `manifest_sha256` mới.
   - Chạy `scripts/verify-evidence-audit.ps1 -Manifest <manifest> -VerifyLog <verify.log>` (hoặc leo thang `verify-linux.ps1 -Mode full -Manifest`, hoặc `-Mode tooling` khi `scope=tooling`, nếu exit `3` hay có chỉnh sửa vào verifier/harness/CI).
   - Soi toàn bộ delta từ manifest trước tới manifest mới và xác nhận từng finding cũ đã đóng triệt để mà không sinh regression mới.
3. Xuất verdict mới gắn cứng `manifest_sha256` mới (không bao giờ tái sử dụng verdict cũ cho manifest mới).
