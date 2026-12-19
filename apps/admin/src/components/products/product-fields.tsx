"use client";

import { useState } from "react";
import Image from "next/image";
import { Image as ImageIcon } from "lucide-react";
import { ApiError } from "../../lib/api";
import { productStatuses } from "../../lib/product-forms";
import { ProductUploadError } from "../../lib/products-api";
import { FormErrorBanner, PRODUCT_STATUS_BADGE, StatusBadge as UiStatusBadge } from "../ui/index";

export function StatusBadge({ status }: { status?: string }) {
  const meta = PRODUCT_STATUS_BADGE[status ?? ""];
  if (meta) return <UiStatusBadge label={meta.label} tone={meta.tone} />;
  return (
    <UiStatusBadge
      label={productStatuses[status ?? ""] ?? "Chưa rõ trạng thái"}
      tone="neu"
    />
  );
}

export function ProductThumbnail({
  url,
  alt,
  size = 56
}: {
  url?: string | null;
  alt?: string;
  size?: number;
}) {
  const [failed, setFailed] = useState<string>();
  const valid =
    url && !url.includes("\\") && (/^https:\/\//i.test(url) || /^\/(?!\/)/.test(url));
  return valid && url !== failed ? (
    <Image
      className="block aspect-square shrink-0 rounded-[var(--radius)] border border-[var(--border)] object-cover"
      style={{ width: size, height: size }}
      src={url}
      alt={alt ?? ""}
      width={size}
      height={size}
      unoptimized
      referrerPolicy="no-referrer"
      onError={() => setFailed(url)}
    />
  ) : (
    <span
      style={{ width: size, height: size }}
      className="inline-flex shrink-0 items-center justify-center rounded-[var(--radius)] border border-[var(--border)] bg-[var(--canvas)] text-[var(--faint)]"
      aria-hidden="true"
    >
      <ImageIcon size={Math.max(14, Math.round(size * 0.4))} strokeWidth={1.6} />
    </span>
  );
}

export function ProductError({ error }: { error: unknown }) {
  if (!error) return null;
  if (error instanceof ProductUploadError) return <FormErrorBanner error={error} />;
  return <FormErrorBanner error={error} />;
}

export function fieldMessage(error: unknown, field: string) {
  return error instanceof ApiError ? error.fields[field]?.join(" ") : undefined;
}

export function inputError(field: string, message: string) {
  return new ApiError(400, { code: "validation_failed", errors: { [field]: [message] } });
}

export function toggleId(ids: string[], id: string, checked: boolean) {
  return checked ? [...new Set([...ids, id])] : ids.filter((value) => value !== id);
}
