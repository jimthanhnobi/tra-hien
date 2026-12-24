"use client";

import { useId, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { JSONContent } from "@tiptap/react";
import type { components } from "@teapremium/api-client";
import {
  Archive,
  ArrowLeft,
  Eye,
  EyeOff,
  Loader2,
  Plus,
  Save,
  UploadCloud,
  X
} from "lucide-react";
import { ApiError } from "../../lib/api";
import { CatalogApi } from "../../lib/catalog-api";
import { formatInt, parseOptionalCostVnd } from "../../lib/inventory-forms";
import { useAdmin } from "../providers";
import {
  Alert,
  Badge,
  Button,
  CheckboxField,
  FormErrorBanner,
  FormField,
  InlineLoading,
  PanelLoading,
  Input,
  Modal,
  SectionCard,
  SectionCardBody,
  SectionCardHeader,
  Select,
  StatusBadge,
  SwitchField,
  Textarea,
  useToast,
  type SelectOption
} from "../ui/index";
import { ProductRichText } from "../products/product-rich-text";
import { SeoPageCheckPanel } from "../seo/seo-page-check-panel";
import { AssetField, RichTools } from "./editor-tools";
import { required, resolveContentStatusBadge, states } from "./content-utils";
import {
  EditorialSession,
  EditorialWarning,
  useEditorialReload,
  useUnsavedChanges,
  versionConflict
} from "./editorial-session";

type Schema = components["schemas"];
type Landing = Schema["AdminLandingPage"];
type Filter = Schema["LandingPageFilter"];
type AttributeFilter = Schema["LandingPageAttributeFilter"];
type CatalogOption = { id: string; name: string };

const emptyDocument: JSONContent = { type: "doc", content: [{ type: "paragraph" }] };
const emptyFilter: Filter = { inStockOnly: false };

type PriceTexts = { priceMin: string; priceMax: string };

/** Accepts "500000" and "500.000"; anything else is an error, never a smaller amount. */
function readPrice(text: string): { value: number | null; error?: string } {
  try {
    return { value: parseOptionalCostVnd(text) ?? null };
  } catch {
    return { value: null, error: "Nhập số tiền nguyên, ví dụ 500000 hoặc 500.000." };
  }
}

function priceText(value: Filter["priceMin"]): string {
  return value === null || value === undefined || value === "" ? "" : formatInt(value);
}

function countWords(doc: JSONContent | undefined): number {
  if (!doc) return 0;
  const parts: string[] = [];
  const walk = (node: JSONContent) => {
    if (node.type === "text" && typeof node.text === "string") parts.push(node.text);
    if (node.type === "hardBreak") parts.push(" ");
    if (Array.isArray(node.content)) {
      const block = node.type !== "text" && node.type !== "doc";
      if (block) parts.push(" ");
      for (const child of node.content) walk(child);
      if (block) parts.push(" ");
    }
  };
  walk(doc);
  const text = parts.join("").trim();
  return text ? text.split(/\s+/).length : 0;
}

function isUuid(value: string) {
  return /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value.trim());
}

export function LandingPagePanel({
  id,
  select,
  onClose,
  canPublish,
  canReadCatalog
}: {
  id: string;
  select: (id: string) => void;
  onClose?: () => void;
  canPublish: boolean;
  canReadCatalog: boolean;
}) {
  const { api } = useAdmin();
  const query = useQuery({
    queryKey: ["content", "landing-pages", id],
    enabled: id !== "new",
    queryFn: async ({ signal }) =>
      required(
        (
          await api.client.GET("/api/v1/admin/landing-pages/{id}", {
            params: { path: { id } },
            signal
          })
        ).data
      )
  });

  const catalogOptions = useQuery({
    queryKey: ["content", "landing-filter-options"],
    enabled: canReadCatalog,
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }) => {
      const catalog = new CatalogApi(api);
      const q = { page: 1, pageSize: 100 };
      const [categories, productTypes, materials, artisans] = await Promise.all([
        catalog.list("categories", q, signal),
        required(
          (await api.client.GET("/api/v1/admin/product-types", { params: { query: q }, signal }))
            .data
        ),
        catalog.list("materials", q, signal),
        catalog.list("artisans", q, signal)
      ]);
      return {
        categories: categories.items.map((x) => ({ id: x.id, name: x.name })),
        productTypes: productTypes.items.map((x) => ({ id: x.id, name: x.name })),
        materials: materials.items.map((x) => ({ id: x.id, name: x.name })),
        artisans: artisans.items.map((x) => ({ id: x.id, name: x.name }))
      };
    }
  });

  if (
    (query.isError && !query.data) ||
    (canReadCatalog && catalogOptions.isError && !catalogOptions.data)
  ) {
    return (
      <div className="space-y-3">
        {onClose && (
          <Button variant="outline" size="sm" onClick={onClose}>
            <ArrowLeft size={14} aria-hidden="true" />
            <span>Quay lại danh sách</span>
          </Button>
        )}
        <FormErrorBanner error={query.error ?? catalogOptions.error} />
      </div>
    );
  }

  if ((id !== "new" && !query.data) || (canReadCatalog && !catalogOptions.data)) {
    return <PanelLoading label="Đang tải trình biên tập trang chủ đề…" rows={6} />;
  }

  return (
    <EditorialSession latest={query.data} version={(row) => row.landingPage.rowVersion}>
      {(opened, newer, acknowledge) => (
        <LandingPageForm
          item={opened}
          options={catalogOptions.data}
          select={select}
          onClose={onClose}
          canPublish={canPublish}
          canReadCatalog={canReadCatalog}
          newer={newer}
          acknowledge={acknowledge}
          loadLatest={async () => {
            const result = await query.refetch({ throwOnError: true });
            if (result.data) acknowledge(result.data);
          }}
        />
      )}
    </EditorialSession>
  );
}

function LandingPageForm({
  item,
  options,
  select,
  onClose,
  canPublish,
  canReadCatalog,
  newer,
  loadLatest,
  acknowledge
}: {
  item?: Landing;
  options?: {
    categories: CatalogOption[];
    productTypes: CatalogOption[];
    materials: CatalogOption[];
    artisans: CatalogOption[];
  };
  select: (id: string) => void;
  onClose?: () => void;
  canPublish: boolean;
  canReadCatalog: boolean;
  newer: boolean;
  loadLatest: () => Promise<void>;
  acknowledge: (updated: Landing) => void;
}) {
  const { api } = useAdmin();
  const cache = useQueryClient();
  const toast = useToast();
  const fieldPrefix = useId();
  const formId = `${fieldPrefix}-landing-form`;

  const summary = item?.landingPage;
  const locked =
    summary?.status === "archived" || (summary?.status === "published" && !canPublish);

  const [title, setTitle] = useState(summary?.title ?? "");
  const [h1, setH1] = useState(summary?.h1 ?? "");
  const [slug, setSlug] = useState(summary?.slug ?? "");
  const [focusKeyword, setFocusKeyword] = useState(item?.focusKeyword ?? "");
  const [seoTitle, setSeoTitle] = useState(item?.seoTitle ?? "");
  const [seoDescription, setSeoDescription] = useState(item?.seoDescription ?? "");
  const [robotsNoindex, setRobotsNoindex] = useState(Boolean(summary?.robotsNoindex));
  const [introDoc, setIntroDoc] = useState<JSONContent | undefined>(undefined);
  const [hasBody, setHasBody] = useState(Boolean(item?.bodyJson));
  const [bodyDoc, setBodyDoc] = useState<JSONContent | undefined>(undefined);
  const [cover, setCover] = useState(item?.coverMediaId ?? "");
  const [filter, setFilter] = useState<Filter>(item?.filter ?? emptyFilter);
  const [prices, setPrices] = useState<PriceTexts>({
    priceMin: priceText(item?.filter?.priceMin),
    priceMax: priceText(item?.filter?.priceMax)
  });
  const [priceErrors, setPriceErrors] = useState<Partial<PriceTexts>>({});
  const checkPrices = () => {
    const errors = { priceMin: readPrice(prices.priceMin).error, priceMax: readPrice(prices.priceMax).error };
    setPriceErrors(errors);
    return errors;
  };
  const [redirectTo, setRedirectTo] = useState("");
  const [archiveModalOpen, setArchiveModalOpen] = useState(false);
  const [changed, markChanged] = useState(false);
  const [preview, showPreview] = useState(false);

  const introWordCount =
    introDoc !== undefined ? countWords(introDoc) : Number(item?.introWordCount ?? 0);

  const onSaved = async (updated: Landing) => {
    const queryKey = ["content", "landing-pages", updated.landingPage.id];
    await cache.cancelQueries({ queryKey, exact: true });
    cache.setQueryData<Landing>(queryKey, (latest) =>
      !latest || latest.landingPage.rowVersion === summary?.rowVersion ? updated : latest
    );
    if (summary) acknowledge(updated);
    else select(updated.landingPage.id);
    await cache.invalidateQueries({ queryKey: ["content", "landing-pages"] });
  };

  const buildFilter = (): Filter => ({
    categoryIds: filter.categoryIds?.length ? filter.categoryIds : null,
    productTypeIds: filter.productTypeIds?.length ? filter.productTypeIds : null,
    materialIds: filter.materialIds?.length ? filter.materialIds : null,
    artisanIds: filter.artisanIds?.length ? filter.artisanIds : null,
    attributes: filter.attributes?.length ? filter.attributes : null,
    priceMin: readPrice(prices.priceMin).value,
    priceMax: readPrice(prices.priceMax).value,
    inStockOnly: Boolean(filter.inStockOnly)
  });

  const save = useMutation({
    mutationFn: async () => {
      const request: Schema["LandingPageRequest"] = {
        slug: slug.trim(),
        title: title.trim(),
        h1: h1.trim(),
        introJson: (introDoc ?? item?.introJson ?? emptyDocument) as Schema["JsonElement"],
        bodyJson: hasBody
          ? ((bodyDoc ?? item?.bodyJson ?? emptyDocument) as Schema["JsonElement"])
          : null,
        filter: buildFilter(),
        coverMediaId: cover || null,
        focusKeyword: focusKeyword.trim() || null,
        seoTitle: seoTitle.trim() || null,
        seoDescription: seoDescription.trim() || null,
        robotsNoindex
      };
      if (!summary) {
        return required(
          (await api.client.POST("/api/v1/admin/landing-pages", { body: request })).data
        );
      }
      const patch: Schema["LandingPagePatch"] = { ...request, rowVersion: summary.rowVersion };
      return required(
        (
          await api.client.PATCH("/api/v1/admin/landing-pages/{id}", {
            params: { path: { id: summary.id } },
            body: patch
          })
        ).data
      );
    },
    onSuccess: async (updated) => {
      toast.success(summary ? "Đã lưu trang chủ đề." : "Đã tạo trang chủ đề mới.");
      await onSaved(updated);
    }
  });

  const publish = useMutation({
    mutationFn: async () => {
      if (!summary) throw new ApiError(400, {});
      return required(
        (
          await api.client.POST("/api/v1/admin/landing-pages/{id}/publish", {
            params: { path: { id: summary.id } },
            body: { rowVersion: summary.rowVersion }
          })
        ).data
      );
    },
    onSuccess: async (updated) => {
      toast.success("Đã xuất bản trang chủ đề.");
      await onSaved(updated);
    }
  });

  const archive = useMutation({
    mutationFn: async () => {
      if (!summary) throw new ApiError(400, {});
      return required(
        (
          await api.client.POST("/api/v1/admin/landing-pages/{id}/archive", {
            params: { path: { id: summary.id } },
            body: { rowVersion: summary.rowVersion, redirectTo: redirectTo.trim() || null }
          })
        ).data
      );
    },
    onSuccess: async (updated) => {
      setArchiveModalOpen(false);
      setRedirectTo("");
      toast.success("Đã lưu trữ trang chủ đề.");
      await onSaved(updated);
    }
  });

  const previewQuery = useQuery({
    queryKey: ["content", "landing-preview", summary?.id, summary?.rowVersion],
    enabled: preview && !!summary,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }) =>
      required(
        (
          await api.client.GET("/api/v1/admin/landing-pages/{id}/preview-products", {
            params: { path: { id: summary!.id }, query: { page: 1, pageSize: 20 } },
            signal
          })
        ).data
      )
  });

  const reload = useEditorialReload(loadLatest, changed);
  const busy = save.isPending || publish.isPending || archive.isPending || reload.pending;
  const unsaved = useUnsavedChanges(changed, busy, onClose);
  const stale =
    newer ||
    versionConflict(save.error) ||
    versionConflict(publish.error) ||
    versionConflict(archive.error);
  const statusMeta = resolveContentStatusBadge(summary?.status ?? "draft");

  const updateFilter = (next: Partial<Filter>) => {
    setFilter((current) => ({ ...current, ...next }));
    markChanged(true);
  };

  return (
    <div className="min-w-0 space-y-5">
      {unsaved.dialog}
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          {onClose && (
            <Button
              variant="outline"
              size="icon"
              aria-label="Quay lại danh sách"
              title="Quay lại danh sách"
              onClick={unsaved.close}
            >
              <ArrowLeft size={16} aria-hidden="true" />
            </Button>
          )}
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="break-words text-xl font-semibold leading-tight text-[var(--fg)]">
                {summary?.title ?? "Tạo trang chủ đề mới"}
              </h2>
              <StatusBadge label={statusMeta.label} tone={statusMeta.tone} />
              {changed && <Badge tone="warn">Chưa lưu</Badge>}
            </div>
            <p className="text-xs text-[var(--muted)]">
              Thiết lập nội dung biên tập, bộ lọc sản phẩm động (AND) và điều kiện index SEO.
            </p>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {onClose && (
            <Button variant="outline" size="md" onClick={unsaved.close}>
              Đóng
            </Button>
          )}
          {!locked && (
            <Button
              type="submit"
              form={formId}
              variant="primary"
              size="md"
              disabled={busy || stale}
            >
              {save.isPending ? (
                <Loader2 size={14} aria-hidden="true" className="animate-spin" />
              ) : (
                <Save size={14} aria-hidden="true" />
              )}
              <span>Lưu trang chủ đề</span>
            </Button>
          )}
        </div>
      </div>

      {stale && <EditorialWarning reload={reload} busy={busy} />}

      {item && item.warnings.length > 0 && (
        <Alert tone="warn" role="alert" title="Cảnh báo chất lượng trang chủ đề">
          <ul className="list-disc space-y-1 pl-4">
            {item.warnings.map((w) => (
              <li key={w.code}>
                {w.message} ({w.actualCount}/{w.minimumCount} sản phẩm)
              </li>
            ))}
          </ul>
        </Alert>
      )}

      {(save.error || publish.error || (archive.error && !archiveModalOpen)) && (
        <FormErrorBanner error={save.error ?? publish.error ?? archive.error} />
      )}

      {/* Mẫu 2: 2-column Entity Workspace */}
      <div className="grid min-w-0 grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
        <form
          id={formId}
          className="min-w-0 space-y-5"
          onSubmit={(event) => {
            event.preventDefault();
            if (locked || busy || stale) return;
            const errors = checkPrices();
            const wrong = errors.priceMin ? "priceMin" : errors.priceMax ? "priceMax" : null;
            if (wrong) {
              event.currentTarget.querySelector<HTMLElement>(`[name="${wrong}"]`)?.focus();
              return;
            }
            save.mutate();
          }}
        >
          {/* Section 1: Thông tin chung */}
          <SectionCard>
            <SectionCardHeader>
              <h3 className="text-[14.5px] font-semibold text-[var(--fg)]">Thông tin chung</h3>
            </SectionCardHeader>
            <SectionCardBody className="min-w-0 space-y-4">
              <div className="grid min-w-0 grid-cols-1 gap-4 md:grid-cols-2">
                <FormField id={`${fieldPrefix}-title`} label="Tiêu đề" required>
                  <Input
                    id={`${fieldPrefix}-title`}
                    name="title"
                    value={title}
                    disabled={locked || busy}
                    required
                    maxLength={300}
                    onChange={(event) => {
                      setTitle(event.target.value);
                      markChanged(true);
                    }}
                  />
                </FormField>

                <FormField id={`${fieldPrefix}-h1`} label="Tiêu đề H1" required>
                  <Input
                    id={`${fieldPrefix}-h1`}
                    name="h1"
                    value={h1}
                    disabled={locked || busy}
                    required
                    maxLength={300}
                    onChange={(event) => {
                      setH1(event.target.value);
                      markChanged(true);
                    }}
                  />
                </FormField>
              </div>

              <FormField
                id={`${fieldPrefix}-slug`}
                label="Đường dẫn (slug)"
                required
                hint="Đường dẫn công khai sẽ là /chu-de/<slug>."
              >
                <Input
                  id={`${fieldPrefix}-slug`}
                  name="slug"
                  value={slug}
                  disabled={locked || busy}
                  required
                  maxLength={80}
                  pattern="[a-z0-9]+(-[a-z0-9]+)*"
                  className="font-mono"
                  onChange={(event) => {
                    setSlug(event.target.value);
                    markChanged(true);
                  }}
                />
              </FormField>

              <AssetField
                title="Ảnh bìa"
                value={cover}
                disabled={locked || busy}
                onChange={(next) => {
                  setCover(next);
                  markChanged(true);
                }}
                canReadCatalog={canReadCatalog}
                uploadTo={{ folder: "chu-de", slug }}
              />
            </SectionCardBody>
          </SectionCard>

          {/* Section 2: Nội dung biên tập */}
          <SectionCard>
            <SectionCardHeader>
              <h3 className="text-[14.5px] font-semibold text-[var(--fg)]">
                Nội dung giới thiệu & mở rộng
              </h3>
              <Badge tone={introWordCount >= 150 ? "ok" : "warn"} className="tabular-nums">
                {introWordCount} / 150 từ
              </Badge>
            </SectionCardHeader>
            <SectionCardBody className="min-w-0 space-y-4">
              <p
                role="status"
                aria-label="Đếm từ giới thiệu"
                className="text-xs text-[var(--muted)]"
              >
                Số từ đoạn giới thiệu: <strong className="text-[var(--fg)]">{introWordCount}</strong>{" "}
                / 150 từ tối thiểu
                {introWordCount < 150 ? " (chưa đủ để xuất bản)" : " (đạt)"}
              </p>

              <ProductRichText
                id="landing-intro"
                label="Đoạn giới thiệu (≥ 150 từ)"
                initialJson={JSON.stringify(item?.introJson ?? emptyDocument)}
                productCards={false}
                disabled={locked || busy}
                onChange={
                  locked
                    ? undefined
                    : (change) => {
                        setIntroDoc(change && "json" in change ? change.json : undefined);
                        markChanged(true);
                      }
                }
                contentTools={(editor) => (
                  <RichTools editor={editor} cards={false} canReadCatalog={canReadCatalog} uploadTo={{ folder: "chu-de", slug }} />
                )}
              />

              <div className="border-t border-[var(--border-soft)] pt-3">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={locked || busy}
                  onClick={() => {
                    setHasBody((prev) => {
                      if (prev) setBodyDoc(undefined);
                      return !prev;
                    });
                    markChanged(true);
                  }}
                >
                  {hasBody ? "Bỏ nội dung mở rộng" : "Thêm nội dung mở rộng"}
                </Button>
              </div>

              {hasBody && (
                <ProductRichText
                  id="landing-body"
                  label="Nội dung mở rộng"
                  initialJson={JSON.stringify(item?.bodyJson ?? emptyDocument)}
                  productCards={false}
                  disabled={locked || busy}
                  onChange={
                    locked
                      ? undefined
                      : (change) => {
                          setBodyDoc(change && "json" in change ? change.json : undefined);
                          markChanged(true);
                        }
                  }
                  contentTools={(editor) => (
                    <RichTools editor={editor} cards={false} canReadCatalog={canReadCatalog} uploadTo={{ folder: "chu-de", slug }} />
                  )}
                />
              )}
            </SectionCardBody>
          </SectionCard>

          {/* Section 3: Bộ lọc sản phẩm (AND) */}
          <FilterBuilder
            filter={filter}
            prices={prices}
            priceErrors={priceErrors}
            onPriceBlur={checkPrices}
            onPriceChange={(next) => {
              setPrices((current) => ({ ...current, ...next }));
              setPriceErrors({});
              markChanged(true);
            }}
            options={options}
            canReadCatalog={canReadCatalog}
            disabled={locked || busy}
            onChange={updateFilter}
          />

          {/* Section 4: SEO */}
          <SectionCard>
            <SectionCardHeader>
              <h3 className="text-[14.5px] font-semibold text-[var(--fg)]">
                Tối ưu tìm kiếm (SEO)
              </h3>
            </SectionCardHeader>
            <SectionCardBody className="min-w-0 space-y-4">
              <div className="grid min-w-0 grid-cols-1 gap-4 md:grid-cols-2">
                <FormField id={`${fieldPrefix}-focusKeyword`} label="Từ khóa chính">
                  <Input
                    id={`${fieldPrefix}-focusKeyword`}
                    name="focusKeyword"
                    maxLength={200}
                    disabled={locked || busy}
                    value={focusKeyword}
                    onChange={(event) => {
                      setFocusKeyword(event.target.value);
                      markChanged(true);
                    }}
                  />
                </FormField>

                <FormField id={`${fieldPrefix}-seoTitle`} label="Tiêu đề SEO">
                  <Input
                    id={`${fieldPrefix}-seoTitle`}
                    name="seoTitle"
                    maxLength={300}
                    disabled={locked || busy}
                    value={seoTitle}
                    onChange={(event) => {
                      setSeoTitle(event.target.value);
                      markChanged(true);
                    }}
                  />
                </FormField>
              </div>

              <FormField id={`${fieldPrefix}-seoDesc`} label="Mô tả SEO">
                <Textarea
                  id={`${fieldPrefix}-seoDesc`}
                  name="seoDescription"
                  maxLength={1000}
                  disabled={locked || busy}
                  value={seoDescription}
                  onChange={(event) => {
                    setSeoDescription(event.target.value);
                    markChanged(true);
                  }}
                />
              </FormField>

              <div className="border-t border-[var(--border-soft)] pt-3">
                <SwitchField
                  id={`${fieldPrefix}-noindex`}
                  label="Ẩn khỏi chỉ mục (thủ công)"
                  description="Đặt noindex thủ công kể cả khi trang chủ đề đạt đủ số lượng sản phẩm tối thiểu."
                  checked={robotsNoindex}
                  disabled={locked || busy}
                  tone="warn"
                  onChange={(next) => {
                    setRobotsNoindex(next);
                    markChanged(true);
                  }}
                />
              </div>
            </SectionCardBody>
          </SectionCard>

          {/* Matching products preview */}
          {preview && summary && (
            <SectionCard aria-label="Xem trước sản phẩm khớp">
              <SectionCardHeader>
                <h4 className="text-[14px] font-semibold text-[var(--fg)]">
                  Sản phẩm khớp bộ lọc
                </h4>
                <Button variant="ghost" size="sm" onClick={() => showPreview(false)}>
                  Đóng
                </Button>
              </SectionCardHeader>
              <SectionCardBody className="min-w-0 space-y-3">
                {previewQuery.isPending ? (
                  <InlineLoading label="Đang tải sản phẩm khớp bộ lọc…" />
                ) : previewQuery.isError ? (
                  <FormErrorBanner error={previewQuery.error} />
                ) : (
                  <>
                    <p className="text-sm text-[var(--fg)]">
                      Tổng cộng:{" "}
                      <strong className="tabular-nums">{previewQuery.data.totalItems}</strong> sản
                      phẩm
                    </p>
                    {Number(previewQuery.data.totalItems) < 4 && (
                      <Alert tone="warn" role="alert">
                        Cảnh báo: Dưới 4 sản phẩm khớp — trang sẽ tự đặt noindex và không vào
                        sitemap.
                      </Alert>
                    )}
                    {previewQuery.data.items.length > 0 && (
                      <ul className="divide-y divide-[var(--border-soft)] rounded-[var(--radius)] border border-[var(--border-soft)]">
                        {previewQuery.data.items.map((card) => (
                          <li
                            key={card.slug}
                            className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                          >
                            <span className="font-medium text-[var(--fg)]">{card.name}</span>
                            <code className="font-mono text-[var(--muted)]">{card.slug}</code>
                          </li>
                        ))}
                      </ul>
                    )}
                  </>
                )}
              </SectionCardBody>
            </SectionCard>
          )}
        </form>

        {/* Sticky right rail */}
        <aside className="min-w-0 space-y-4 xl:sticky xl:top-[calc(var(--topbar-height)+16px)] xl:self-start">
          <SectionCard aria-label="Trạng thái trang chủ đề">
            <SectionCardHeader className="py-3">
              <h3 className="text-[14px] font-semibold text-[var(--fg)]">Trạng thái & Xuất bản</h3>
              <StatusBadge label={statusMeta.label} tone={statusMeta.tone} />
            </SectionCardHeader>
            <SectionCardBody className="min-w-0 space-y-3 p-3.5">
              {summary ? (
                <div className="space-y-2">
                  <p role="status" className="text-xs leading-relaxed text-[var(--muted)]">
                    {states[summary.status]} · {item?.matchingProductCount ?? 0} sản phẩm khớp ·{" "}
                    {item?.indexable ? "Đủ điều kiện index" : "Đang noindex"}
                    {changed ? " · Có thay đổi chưa lưu" : ""}
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    <Badge tone={Number(item?.matchingProductCount ?? 0) >= 4 ? "ok" : "warn"}>
                      {item?.matchingProductCount ?? 0} SP khớp
                    </Badge>
                    <Badge tone={item?.indexable ? "ok" : "neu"}>
                      {item?.indexable ? "Indexable" : "Noindex"}
                    </Badge>
                  </div>
                </div>
              ) : (
                <p className="text-xs leading-relaxed text-[var(--muted)]">
                  Lưu bản nháp để xem danh sách sản phẩm khớp và xuất bản trang chủ đề.
                </p>
              )}

              <div className="flex flex-col gap-2">
                {!locked && (
                  <Button
                    type="submit"
                    form={formId}
                    variant="primary"
                    size="md"
                    disabled={busy || stale}
                    className="w-full"
                  >
                    {save.isPending ? (
                      <Loader2 size={14} aria-hidden="true" className="animate-spin" />
                    ) : (
                      <Save size={14} aria-hidden="true" />
                    )}
                    <span>Lưu trang chủ đề</span>
                  </Button>
                )}

                {summary && (
                  <>
                    <Button
                      variant="outline"
                      size="md"
                      className="w-full"
                      onClick={() => showPreview((open) => !open)}
                    >
                      {preview ? (
                        <EyeOff size={14} aria-hidden="true" />
                      ) : (
                        <Eye size={14} aria-hidden="true" />
                      )}
                      <span>
                        {preview ? "Đóng xem trước sản phẩm" : "Xem trước sản phẩm khớp"}
                      </span>
                    </Button>

                    {canPublish &&
                      (summary.status === "draft" || summary.status === "archived") && (
                        <Button
                          variant="primary"
                          size="md"
                          className="w-full"
                          disabled={busy || stale || changed}
                          onClick={() => publish.mutate()}
                        >
                          <UploadCloud size={14} aria-hidden="true" />
                          <span>Xuất bản</span>
                        </Button>
                      )}

                    {canPublish && summary.status === "published" && (
                      <Button
                        variant="outline"
                        size="md"
                        className="w-full"
                        disabled={busy || stale || changed}
                        onClick={() => {
                          archive.reset();
                          setArchiveModalOpen(true);
                        }}
                      >
                        <Archive size={14} aria-hidden="true" />
                        <span>Lưu trữ</span>
                      </Button>
                    )}
                  </>
                )}
              </div>
            </SectionCardBody>
          </SectionCard>

          <SeoPageCheckPanel
            variant="rail"
            entityType="landing"
            entityId={summary?.id}
            rowVersion={summary?.rowVersion}
            livePreview={{
              title: seoTitle || title || item?.seoTitle || summary?.title,
              description: seoDescription || item?.seoDescription,
              path: (slug || summary?.slug) ? `/chu-de/${slug || summary?.slug}` : undefined,
              ogType: "website"
            }}
          />
        </aside>
      </div>

      <Modal
        open={archiveModalOpen}
        onOpenChange={(open) => {
          if (!open && !archive.isPending) {
            setArchiveModalOpen(false);
          }
        }}
        size="md"
        title="Lưu trữ trang chủ đề"
        subtitle="Trang sẽ chuyển sang trạng thái Đã lưu trữ. Bạn có thể thiết lập chuyển hướng 301 tùy chọn."
        footer={
          <>
            <Button
              variant="outline"
              size="md"
              disabled={archive.isPending}
              onClick={() => setArchiveModalOpen(false)}
            >
              Hủy
            </Button>
            <Button
              variant="danger"
              size="md"
              disabled={archive.isPending}
              onClick={() => archive.mutate()}
            >
              {archive.isPending && (
                <Loader2 size={14} aria-hidden="true" className="animate-spin" />
              )}
              <span>Xác nhận lưu trữ</span>
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          {archive.error && <FormErrorBanner error={archive.error} />}
          <FormField
            id={`${fieldPrefix}-archive-redirect`}
            label="Đích chuyển hướng 301 (tùy chọn)"
            hint="Để trống nếu không tạo chuyển hướng 301. Đường dẫn nội bộ bắt đầu bằng /."
          >
            <Input
              id={`${fieldPrefix}-archive-redirect`}
              value={redirectTo}
              disabled={archive.isPending}
              onChange={(event) => setRedirectTo(event.target.value)}
              placeholder="/danh-muc/am-tra"
            />
          </FormField>
        </div>
      </Modal>
    </div>
  );
}

function FilterBuilder({
  filter,
  prices,
  priceErrors,
  onPriceBlur,
  onPriceChange,
  options,
  canReadCatalog,
  disabled,
  onChange
}: {
  filter: Filter;
  prices: PriceTexts;
  priceErrors: Partial<PriceTexts>;
  onPriceBlur: () => void;
  onPriceChange: (next: Partial<PriceTexts>) => void;
  options?: {
    categories: CatalogOption[];
    productTypes: CatalogOption[];
    materials: CatalogOption[];
    artisans: CatalogOption[];
  };
  canReadCatalog: boolean;
  disabled: boolean;
  onChange: (next: Partial<Filter>) => void;
}) {
  const fieldPrefix = useId();
  const [attrCode, setAttrCode] = useState("");
  const [attrOptions, setAttrOptions] = useState("");
  const [attrMin, setAttrMin] = useState("");
  const [attrMax, setAttrMax] = useState("");

  const addAttribute = () => {
    const code = attrCode.trim();
    if (!code) return;
    const optionCodes = attrOptions
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const entry: AttributeFilter =
      optionCodes.length > 0
        ? { code, optionCodes }
        : {
            code,
            min: attrMin.trim() ? Number(attrMin) : null,
            max: attrMax.trim() ? Number(attrMax) : null
          };
    onChange({
      attributes: [...(filter.attributes ?? []).filter((a) => a.code !== code), entry]
    });
    setAttrCode("");
    setAttrOptions("");
    setAttrMin("");
    setAttrMax("");
  };

  return (
    <SectionCard aria-label="Bộ lọc trang chủ đề">
      <SectionCardHeader>
        <h3 className="text-[14.5px] font-semibold text-[var(--fg)]">Bộ lọc sản phẩm (AND)</h3>
      </SectionCardHeader>
      <SectionCardBody className="min-w-0 space-y-5">
        <div className="grid min-w-0 grid-cols-1 gap-4 md:grid-cols-2">
          <IdGroup
            label="Danh mục"
            ids={filter.categoryIds ?? []}
            options={options?.categories}
            canReadCatalog={canReadCatalog}
            disabled={disabled}
            onChange={(categoryIds) => onChange({ categoryIds })}
          />
          <IdGroup
            label="Loại sản phẩm"
            ids={filter.productTypeIds ?? []}
            options={options?.productTypes}
            canReadCatalog={canReadCatalog}
            disabled={disabled}
            onChange={(productTypeIds) => onChange({ productTypeIds })}
          />
          <IdGroup
            label="Chất liệu"
            ids={filter.materialIds ?? []}
            options={options?.materials}
            canReadCatalog={canReadCatalog}
            disabled={disabled}
            onChange={(materialIds) => onChange({ materialIds })}
          />
          <IdGroup
            label="Nghệ nhân"
            ids={filter.artisanIds ?? []}
            options={options?.artisans}
            canReadCatalog={canReadCatalog}
            disabled={disabled}
            onChange={(artisanIds) => onChange({ artisanIds })}
          />
        </div>

        <div className="grid min-w-0 grid-cols-1 gap-4 border-t border-[var(--border-soft)] pt-4 sm:grid-cols-2">
          <FormField
            id={`${fieldPrefix}-priceMin`}
            label="Giá tối thiểu (VND)"
            error={priceErrors.priceMin}
          >
            <Input
              id={`${fieldPrefix}-priceMin`}
              name="priceMin"
              type="text"
              inputMode="numeric"
              autoComplete="off"
              disabled={disabled}
              invalid={Boolean(priceErrors.priceMin)}
              onBlur={onPriceBlur}
              value={prices.priceMin}
              onChange={(event) => onPriceChange({ priceMin: event.target.value })}
            />
          </FormField>

          <FormField
            id={`${fieldPrefix}-priceMax`}
            label="Giá tối đa (VND)"
            error={priceErrors.priceMax}
          >
            <Input
              id={`${fieldPrefix}-priceMax`}
              name="priceMax"
              type="text"
              inputMode="numeric"
              autoComplete="off"
              disabled={disabled}
              invalid={Boolean(priceErrors.priceMax)}
              onBlur={onPriceBlur}
              value={prices.priceMax}
              onChange={(event) => onPriceChange({ priceMax: event.target.value })}
            />
          </FormField>
        </div>

        <CheckboxField
          id={`${fieldPrefix}-inStockOnly`}
          label="Chỉ sản phẩm còn hàng"
          description="Chỉ đưa vào trang chủ đề các sản phẩm đang còn tồn khả dụng."
          checked={Boolean(filter.inStockOnly)}
          disabled={disabled}
          onChange={(checked) => onChange({ inStockOnly: checked })}
        />

        <div className="space-y-3 border-t border-[var(--border-soft)] pt-4">
          <h4 className="text-[13px] font-semibold text-[var(--fg)]">Thuộc tính lọc</h4>
          {(filter.attributes ?? []).length > 0 && (
            <ul className="flex flex-wrap gap-2">
              {(filter.attributes ?? []).map((attr) => (
                <li
                  key={attr.code}
                  className="inline-flex items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--canvas)] px-2.5 py-1 text-xs text-[var(--fg)]"
                >
                  <span className="font-mono font-medium">{attr.code}</span>
                  <span className="text-[var(--muted)]">
                    {attr.optionCodes?.length
                      ? attr.optionCodes.join(", ")
                      : `${attr.min ?? ""}–${attr.max ?? ""}`}
                  </span>
                  <button
                    type="button"
                    disabled={disabled}
                    aria-label={`Bỏ thuộc tính ${attr.code}`}
                    onClick={() =>
                      onChange({
                        attributes: (filter.attributes ?? []).filter((x) => x.code !== attr.code)
                      })
                    }
                    className="inline-flex h-4 w-4 items-center justify-center rounded text-[var(--muted)] hover:bg-[var(--bad-bg)] hover:text-[var(--bad-fg)] disabled:pointer-events-none disabled:opacity-50"
                  >
                    <X size={12} aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          )}

          <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <FormField id={`${fieldPrefix}-attrCode`} label="Mã thuộc tính">
              <Input
                id={`${fieldPrefix}-attrCode`}
                size="sm"
                disabled={disabled}
                value={attrCode}
                onChange={(event) => setAttrCode(event.target.value)}
                placeholder="capacity"
              />
            </FormField>
            <FormField id={`${fieldPrefix}-attrOptions`} label="Mã lựa chọn (phẩy)">
              <Input
                id={`${fieldPrefix}-attrOptions`}
                size="sm"
                disabled={disabled}
                value={attrOptions}
                onChange={(event) => setAttrOptions(event.target.value)}
                placeholder="chu_ne,tu_ne"
              />
            </FormField>
            <FormField id={`${fieldPrefix}-attrMin`} label="Min">
              <Input
                id={`${fieldPrefix}-attrMin`}
                size="sm"
                type="number"
                disabled={disabled}
                value={attrMin}
                onChange={(event) => setAttrMin(event.target.value)}
              />
            </FormField>
            <FormField id={`${fieldPrefix}-attrMax`} label="Max">
              <Input
                id={`${fieldPrefix}-attrMax`}
                size="sm"
                type="number"
                disabled={disabled}
                value={attrMax}
                onChange={(event) => setAttrMax(event.target.value)}
              />
            </FormField>
          </div>
          <div>
            <Button
              variant="outline"
              size="sm"
              disabled={disabled || !attrCode.trim()}
              onClick={addAttribute}
            >
              <Plus size={13} aria-hidden="true" />
              <span>Thêm thuộc tính</span>
            </Button>
          </div>
        </div>
      </SectionCardBody>
    </SectionCard>
  );
}

function IdGroup({
  label,
  ids,
  options,
  canReadCatalog,
  disabled,
  onChange
}: {
  label: string;
  ids: string[];
  options?: CatalogOption[];
  canReadCatalog: boolean;
  disabled: boolean;
  onChange: (next: string[]) => void;
}) {
  const [selected, setSelected] = useState("");
  const [manual, setManual] = useState("");

  const selectOptions = useMemo<SelectOption[]>(
    () => [
      { value: "", label: `Chọn ${label.toLowerCase()}` },
      ...(options ?? []).map((opt) => ({
        value: opt.id,
        label: opt.name,
        disabled: ids.includes(opt.id)
      }))
    ],
    [ids, label, options]
  );

  const labelFor = (id: string) => options?.find((x) => x.id === id)?.name ?? id;

  const add = (id: string) => {
    const trimmed = id.trim();
    if (!isUuid(trimmed) || ids.includes(trimmed)) return;
    onChange([...ids, trimmed]);
  };

  return (
    <div className="min-w-0 space-y-2 rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--canvas)]/50 p-3">
      <p className="text-[13px] font-medium text-[var(--fg)]">{label}</p>

      {ids.length > 0 && (
        <ul className="flex flex-wrap gap-1.5">
          {ids.map((id) => (
            <li
              key={id}
              className="inline-flex max-w-full items-center gap-1 rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--bg)] px-2 py-0.5 text-xs text-[var(--fg)]"
            >
              <span className="max-w-[160px] truncate">{labelFor(id)}</span>
              <button
                type="button"
                disabled={disabled}
                aria-label={`Bỏ ${labelFor(id)}`}
                onClick={() => onChange(ids.filter((x) => x !== id))}
                className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded text-[var(--muted)] hover:bg-[var(--bad-bg)] hover:text-[var(--bad-fg)] disabled:pointer-events-none disabled:opacity-50"
              >
                <X size={11} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}

      {canReadCatalog && options ? (
        <div className="flex min-w-0 items-center gap-2">
          <div className="min-w-0 flex-1">
            <Select
              size="sm"
              ariaLabel={`Chọn ${label}`}
              disabled={disabled}
              value={selected}
              options={selectOptions}
              placeholder={`Chọn ${label.toLowerCase()}`}
              onValueChange={setSelected}
            />
          </div>
          <Button
            variant="outline"
            size="sm"
            disabled={disabled || !selected}
            onClick={() => {
              add(selected);
              setSelected("");
            }}
          >
            Thêm
          </Button>
        </div>
      ) : (
        <div className="flex min-w-0 items-center gap-2">
          <div className="min-w-0 flex-1">
            <Input
              size="sm"
              aria-label={`ID ${label}`}
              disabled={disabled}
              value={manual}
              onChange={(event) => setManual(event.target.value)}
              placeholder="UUID"
              className="font-mono"
            />
          </div>
          <Button
            variant="outline"
            size="sm"
            disabled={disabled || !isUuid(manual)}
            onClick={() => {
              add(manual);
              setManual("");
            }}
          >
            Thêm
          </Button>
        </div>
      )}
    </div>
  );
}
