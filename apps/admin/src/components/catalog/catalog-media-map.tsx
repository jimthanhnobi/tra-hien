"use client";

import { memo, useMemo, useState } from "react";
import Image from "next/image";
import { useQuery } from "@tanstack/react-query";
import { FolderTree, Gem, Layers } from "lucide-react";
import { CatalogApi, type CatalogResource } from "../../lib/catalog-api";
import { cn } from "../../lib/cn";
import { useAdmin } from "../providers";

export interface CatalogMediaThumb {
  readonly id: string;
  readonly url: string;
  readonly alt: string;
  readonly width?: number;
  readonly height?: number;
}

export const CATALOG_MEDIA_MAP_KEY = ["catalog", "media-thumb-map"] as const;

const MAX_MEDIA_PAGES = 5;
const MEDIA_PAGE_SIZE = 100;

export function isSafeMediaUrl(url?: string | null): url is string {
  return Boolean(
    url && !url.includes("\\") && (/^https:\/\//i.test(url) || /^\/(?!\/)/.test(url))
  );
}

function toPositiveDimension(value: number | string | null | undefined): number | undefined {
  if (value === null || value === undefined || value === "") return undefined;
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? num : undefined;
}

export function useCatalogMediaMap(enabled = true) {
  const { api: admin } = useAdmin();
  const api = useMemo(() => new CatalogApi(admin), [admin]);

  return useQuery<ReadonlyMap<string, CatalogMediaThumb>>({
    queryKey: CATALOG_MEDIA_MAP_KEY,
    enabled,
    staleTime: 5 * 60_000,
    gcTime: 10 * 60_000,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }) => {
      const map = new Map<string, CatalogMediaThumb>();
      const load = (page: number) => api.media(page, "", signal, MEDIA_PAGE_SIZE, "catalog", true);
      const first = await load(1);
      const pages = Math.min(MAX_MEDIA_PAGES, Math.ceil(Number(first.totalItems ?? 0) / MEDIA_PAGE_SIZE));
      const rest = await Promise.all(Array.from({ length: Math.max(0, pages - 1) }, (_, index) => load(index + 2)));

      for (const batch of [first, ...rest]) {
        for (const item of batch.items) {
          if (
            item.purpose !== "evidence" &&
            item.mimeType.startsWith("image/") &&
            !item.urlExpiresAt &&
            isSafeMediaUrl(item.url)
          ) {
            const width = toPositiveDimension(item.width);
            const height = toPositiveDimension(item.height);
            map.set(item.id, {
              id: item.id,
              url: item.url,
              alt: item.defaultAlt?.trim() ?? "",
              ...(width ? { width } : {}),
              ...(height ? { height } : {})
            });
          }
        }
      }

      return map;
    }
  });
}

export interface ResourceThumbnailProps {
  readonly resource: CatalogResource;
  readonly name: string;
  readonly media?: CatalogMediaThumb | null;
  readonly hasMediaId?: boolean;
  readonly size?: number;
  readonly className?: string;
}

export const ResourceThumbnail = memo(function ResourceThumbnail({
  resource,
  name,
  media,
  hasMediaId = false,
  size = 40,
  className
}: ResourceThumbnailProps) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const canRenderImage = Boolean(media && isSafeMediaUrl(media.url) && failedUrl !== media.url);

  if (canRenderImage && media) {
    return (
      <span
        style={{ width: size, height: size }}
        className={cn(
          "relative inline-flex shrink-0 overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--bg)]",
          className
        )}
      >
        <Image
          unoptimized
          src={media.url}
          alt={media.alt || name}
          width={size}
          height={size}
          style={{ width: size, height: size }}
          referrerPolicy="no-referrer"
          onError={() => setFailedUrl(media.url)}
          className="h-full w-full shrink-0 aspect-square object-cover"
        />
      </span>
    );
  }

  const iconSize = size <= 32 ? 14 : size <= 36 ? 15 : 17;
  const initial = (name.trim()[0] ?? "T").toUpperCase();

  return (
    <span
      style={{ width: size, height: size }}
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--canvas)] text-[var(--primary-ink)]",
        className
      )}
    >
      {resource === "categories" ? (
        <FolderTree size={iconSize} strokeWidth={1.75} aria-hidden="true" />
      ) : resource === "collections" ? (
        <Layers size={iconSize} strokeWidth={1.75} aria-hidden="true" />
      ) : resource === "materials" ? (
        <Gem size={iconSize} strokeWidth={1.75} aria-hidden="true" />
      ) : (
        <span
          className={cn(
            "font-semibold leading-none",
            size <= 32 ? "text-[11px]" : "text-[13px]"
          )}
          aria-hidden="true"
        >
          {initial}
        </span>
      )}

      {hasMediaId && (
        <span
          title="Đã gắn ảnh"
          aria-hidden="true"
          className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-[var(--bg)] bg-[var(--primary)]"
        />
      )}
    </span>
  );
});
