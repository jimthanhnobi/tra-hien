"use client";

import Link from "next/link";
import { useState, type ChangeEvent, type FormEvent } from "react";
import { storeApi, StoreApiError, type ReviewAssetView } from "@/lib/browser-api";
import type { StoreReviewRequestView } from "@/lib/server-api";
import { toNumber } from "@/lib/format";

const ALLOWED_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/avif"
]);

export function ReviewSubmitClient({
  token,
  request
}: {
  token: string;
  request: StoreReviewRequestView;
}) {
  const maxMediaCount = toNumber(request.maxMediaCount) || 3;
  const maxMediaBytes = toNumber(request.maxMediaBytes) || 5 * 1024 * 1024;

  const [rating, setRating] = useState<number>(5);
  const [content, setContent] = useState<string>("");
  const [uploadedAssets, setUploadedAssets] = useState<ReviewAssetView[]>([]);
  const [uploading, setUploading] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState<boolean>(false);

  const trimmedLength = content.trim().length;

  async function handleFileSelect(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    setErrorMessage(null);

    if (uploadedAssets.length >= maxMediaCount) {
      setErrorMessage(`Mỗi đánh giá chỉ được đính kèm tối đa ${maxMediaCount} ảnh.`);
      return;
    }

    if (!ALLOWED_MIME_TYPES.has(file.type)) {
      setErrorMessage("Chỉ hỗ trợ ảnh JPEG, PNG, WebP hoặc AVIF (không hỗ trợ SVG hoặc video).");
      return;
    }

    if (file.size <= 0 || file.size > maxMediaBytes) {
      setErrorMessage("Dung lượng mỗi ảnh không được vượt quá 5 MiB.");
      return;
    }

    setUploading(true);
    try {
      const intent = await storeApi.createReviewUploadIntent({
        token,
        fileName: file.name,
        mimeType: file.type,
        byteSize: file.size
      });

      const putHeaders = new Headers(intent.headers);
      putHeaders.delete("Authorization");
      putHeaders.delete("X-CSRF-TOKEN");
      putHeaders.delete("Cookie");

      const putRes = await fetch(intent.putUrl, {
        method: "PUT",
        headers: putHeaders,
        body: file,
        credentials: "omit",
        referrerPolicy: "no-referrer"
      });
      if (!putRes.ok) {
        throw new Error("Không thể tải ảnh lên kho lưu trữ. Vui lòng thử lại.");
      }

      const completed = await storeApi.completeReviewUploadIntent(intent.uploadId, token);
      setUploadedAssets((prev) => [...prev, completed]);
    } catch (err) {
      if (err instanceof StoreApiError) {
        setErrorMessage(err.message);
      } else if (err instanceof Error) {
        setErrorMessage(err.message);
      } else {
        setErrorMessage("Không thể tải ảnh lên. Vui lòng thử lại.");
      }
    } finally {
      setUploading(false);
    }
  }

  function removeAsset(assetId: string) {
    setUploadedAssets((prev) => prev.filter((item) => item.id !== assetId));
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setErrorMessage(null);

    if (trimmedLength < 20) {
      setErrorMessage("Vui lòng chia sẻ tối thiểu 20 ký tự để đánh giá hữu ích hơn.");
      return;
    }

    if (content.length > 3000) {
      setErrorMessage("Nội dung đánh giá không vượt quá 3.000 ký tự.");
      return;
    }

    setSubmitting(true);
    try {
      await storeApi.submitProductReview({
        token,
        rating,
        content,
        assetIds: uploadedAssets.map((a) => a.id)
      });
      setSubmitted(true);
    } catch (err) {
      if (err instanceof StoreApiError) {
        setErrorMessage(err.message);
      } else {
        setErrorMessage("Không thể gửi đánh giá lúc này. Vui lòng thử lại.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  if (submitted) {
    return (
      <div
        data-testid="review-submit-success"
        className="space-y-4 rounded-[2px] border border-[var(--ok-fg)]/30 bg-[var(--ok-bg)] p-6 text-[var(--ok-fg)]"
      >
        <h2 className="text-lg font-bold">Cảm ơn bạn đã gửi đánh giá!</h2>
        <p className="text-sm leading-relaxed">
          Đánh giá của bạn đã được ghi nhận ở trạng thái chờ duyệt và sẽ sớm hiển thị trên trang sản
          phẩm cùng nhãn &ldquo;Đã mua hàng&rdquo;.
        </p>
        <div>
          <Link
            href={`/san-pham/${request.productSlug}`}
            className="inline-flex rounded-[2px] bg-[#3B1F11] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#522C19] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
          >
            Quay lại trang sản phẩm
          </Link>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-6" noValidate>
      <fieldset className="min-w-0 space-y-2">
        <legend className="text-sm font-semibold text-[#0A0A0A]">Mức độ hài lòng của bạn</legend>
        <div role="radiogroup" aria-label="Chọn số sao đánh giá" className="flex flex-wrap gap-2">
          {[1, 2, 3, 4, 5].map((star) => {
            const selected = rating === star;
            return (
              <button
                key={star}
                type="button"
                role="radio"
                aria-checked={selected}
                data-testid={`review-star-${star}`}
                onClick={() => setRating(star)}
                className={
                  "rounded-[2px] border px-3.5 py-2 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)] " +
                  (selected
                    ? "border-[#3B1F11] bg-[#3B1F11] text-white"
                    : "border-[#CCCCCC] bg-[#F7F7F7] text-[#0A0A0A] hover:border-[#3B1F11]")
                }
              >
                {star} ★
              </button>
            );
          })}
        </div>
      </fieldset>

      <div className="space-y-2">
        <label htmlFor="review-content" className="block text-sm font-semibold text-[#0A0A0A]">
          Cảm nhận thực tế khi sử dụng (tối thiểu 20 ký tự)
        </label>
        <textarea
          id="review-content"
          name="content"
          rows={5}
          value={content}
          onChange={(e) => setContent(e.target.value)}
          maxLength={3000}
          placeholder="Chia sẻ về chất đất, độ khít nắp, dòng nước hoặc trải nghiệm pha trà..."
          className="w-full rounded-[2px] border border-[#CCCCCC] bg-white px-4 py-3 text-sm text-[#0A0A0A] focus:border-[#3B1F11] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
        />
        <p className="text-xs text-[#474747]">
          {trimmedLength}/3000 ký tự · Không ghi số điện thoại, địa chỉ hoặc thông tin cá nhân nhạy
          cảm.
        </p>
      </div>

      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label htmlFor="review-photo-input" className="text-sm font-semibold text-[#0A0A0A]">
            Ảnh thực tế (tùy chọn, tối đa {maxMediaCount} ảnh · JPEG/PNG/WebP/AVIF ≤ 5 MiB)
          </label>
          <span className="text-xs text-[#474747]">
            {uploadedAssets.length}/{maxMediaCount} ảnh
          </span>
        </div>

        <input
          id="review-photo-input"
          data-testid="review-photo-input"
          type="file"
          accept="image/jpeg,image/png,image/webp,image/avif"
          disabled={uploading || submitting || uploadedAssets.length >= maxMediaCount}
          onChange={handleFileSelect}
          className="block w-full max-w-full overflow-hidden text-sm text-[#474747] file:mr-4 file:rounded-[2px] file:border file:border-[#3B1F11] file:bg-white file:px-4 file:py-2 file:text-sm file:font-semibold file:text-[#3B1F11] hover:file:bg-[#3B1F11] hover:file:text-white focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
        />

        {uploading ? <p className="text-xs text-[#8A4B16]">Đang kiểm tra và tải ảnh lên…</p> : null}

        {uploadedAssets.length > 0 ? (
          <ul className="flex flex-wrap gap-3">
            {uploadedAssets.map((asset, idx) => (
              <li
                key={asset.id}
                data-testid="review-uploaded-photo"
                className="relative overflow-hidden rounded-none border border-[#EAEAEA] bg-[#F7F7F7] p-1"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={asset.url}
                  alt={`Ảnh đánh giá ${idx + 1}`}
                  className="h-20 w-20 rounded-none object-cover"
                />
                <button
                  type="button"
                  onClick={() => removeAsset(asset.id)}
                  className="mt-1 w-full rounded-[2px] border border-[var(--bad-fg)]/30 bg-white px-2 py-0.5 text-xs font-medium text-[var(--bad-fg)] hover:bg-[var(--bad-bg)] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)]"
                >
                  Xóa
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </div>

      {errorMessage ? (
        <div
          role="alert"
          data-testid="review-submit-error"
          className="rounded-[2px] border border-[var(--bad-fg)]/30 bg-[var(--bad-bg)] px-4 py-3 text-sm text-[var(--bad-fg)]"
        >
          {errorMessage}
        </div>
      ) : null}

      <button
        type="submit"
        data-testid="review-submit-btn"
        disabled={submitting || uploading}
        className="w-full rounded-[2px] bg-[#3B1F11] px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#522C19] focus-visible:outline-2 focus-visible:outline-[var(--tea-btn)] disabled:opacity-60"
      >
        {submitting ? "Đang gửi đánh giá…" : "Gửi đánh giá sản phẩm"}
      </button>
    </form>
  );
}
