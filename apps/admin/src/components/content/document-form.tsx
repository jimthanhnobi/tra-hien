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
  Save,
  Send,
  UploadCloud
} from "lucide-react";
import { ApiError } from "../../lib/api";
import { useAdmin } from "../providers";
import {
  Badge,
  Button,
  ConfirmDialog,
  FormErrorBanner,
  FormField,
  InlineLoading,
  Input,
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
import { AssetField, ReferenceFields, RichTools } from "./editor-tools";
import { PAGE_KIND_LABELS, resolveContentStatusBadge, required, states } from "./content-utils";
import { EditorialWarning, useEditorialReload, useUnsavedChanges, versionConflict } from "./editorial-session";

type Schema = components["schemas"];
type Article = Schema["AdminArticle"];
type Page = Schema["AdminContentPage"];
type Transition = "submit-review" | "publish" | "archive";

/** Cửa hàng hiển thị trang này dạng bấm câu hỏi để mở câu trả lời. */
const FAQ_PAGE_SLUG = "cau-hoi-thuong-gap";

const emptyDocument: JSONContent = { type: "doc", content: [{ type: "paragraph" }] };

const PAGE_KIND_OPTIONS: readonly SelectOption[] = Object.entries(PAGE_KIND_LABELS).map(
  ([value, label]) => ({ value, label })
);

function isArticle(item: Article | Page): item is Article {
  return "article" in item;
}

export function DocumentForm({
  item,
  article,
  authors,
  categories,
  select,
  onClose,
  canPublish,
  canReadCatalog,
  newer,
  loadLatest,
  acknowledge
}: {
  item?: Article | Page;
  article: boolean;
  authors: Schema["AdminAuthor"][];
  categories: Schema["NamedContent"][];
  select: (id: string) => void;
  onClose?: () => void;
  canPublish: boolean;
  canReadCatalog: boolean;
  newer: boolean;
  loadLatest: () => Promise<void>;
  acknowledge: (row: Article | Page) => void;
}) {
  const { api } = useAdmin();
  const cache = useQueryClient();
  const toast = useToast();
  const fieldPrefix = useId();
  const formId = `${fieldPrefix}-document-form`;

  const a = item && isArticle(item) ? item : undefined;
  const p = item && !isArticle(item) ? item : undefined;
  const summary = a?.article ?? p?.page;
  const locked =
    summary?.status === "archived" || (summary?.status === "published" && !canPublish);

  const [title, setTitle] = useState(summary?.title ?? "");
  const [slug, setSlug] = useState(summary?.slug ?? "");
  const [authorId, setAuthorId] = useState(a?.article.authorId ?? "");
  const [categoryId, setCategoryId] = useState(a?.article.categoryId ?? "");
  const [pageKind, setPageKind] = useState(p?.page.kind ?? "custom");
  const [excerpt, setExcerpt] = useState(a?.article.excerpt ?? "");
  const [focusKeyword, setFocusKeyword] = useState(a?.focusKeyword ?? "");
  const [canonicalUrl, setCanonicalUrl] = useState(a?.canonicalUrl ?? "");
  const [robotsNoindex, setRobotsNoindex] = useState(Boolean(a?.robotsNoindex));
  const [seoTitle, setSeoTitle] = useState(item?.seoTitle ?? "");
  const [seoDescription, setSeoDescription] = useState(item?.seoDescription ?? "");
  const [document, setDocument] = useState<JSONContent>();
  const [cover, setCover] = useState(a?.coverMediaId ?? "");
  const [coverAlt, setCoverAlt] = useState(a?.coverAlt ?? "");
  const [og, setOg] = useState(a?.ogMediaId ?? "");
  const [links, setLinks] = useState((a?.links ?? []).filter((x) => x.targetType !== "product"));
  const [changed, markChanged] = useState(false);
  const [preview, showPreview] = useState(false);
  const [archiveConfirmOpen, setArchiveConfirmOpen] = useState(false);
  const [authorError, setAuthorError] = useState<string | undefined>(undefined);

  const authorOptions = useMemo<SelectOption[]>(
    () => [
      { value: "", label: "Chọn tác giả" },
      ...authors.map((author) => ({
        value: author.id,
        label: author.name,
        badge: states[author.status ?? "draft"] ?? author.status
      }))
    ],
    [authors]
  );

  const categoryOptions = useMemo<SelectOption[]>(
    () => [
      { value: "", label: "Chưa chọn chuyên mục" },
      ...categories.map((cat) => ({
        value: cat.id,
        label: cat.name,
        description: cat.slug
      }))
    ],
    [categories]
  );

  const result = async (updated: Article | Page) => {
    const row = isArticle(updated) ? updated.article : updated.page;
    const type = isArticle(updated) ? "articles" : "pages";
    const queryKey = ["content", type, row.id];
    await cache.cancelQueries({ queryKey, exact: true });
    cache.setQueryData<Article | Page>(queryKey, (latest) => {
      const version = latest && (isArticle(latest) ? latest.article : latest.page).rowVersion;
      // Retain any external version already observed while this request was in flight.
      return !latest || version === summary?.rowVersion ? updated : latest;
    });
    if (summary) acknowledge(updated);
    else select(row.id);
    await cache.invalidateQueries({ queryKey: ["content", type] });
  };

  const save = useMutation({
    mutationFn: async () => {
      const body = {
        title: title.trim(),
        slug: slug.trim(),
        rowVersion: summary?.rowVersion,
        contentJson: document ?? item?.contentJson ?? emptyDocument,
        seoTitle: seoTitle.trim(),
        seoDescription: seoDescription.trim()
      };
      if (article) {
        const request: Schema["ArticleRequest"] = {
          ...body,
          authorId: authorId.trim(),
          categoryId: categoryId.trim() || null,
          excerpt: excerpt.trim(),
          coverMediaId: cover || null,
          coverAlt: coverAlt.trim(),
          ogMediaId: og || null,
          focusKeyword: focusKeyword.trim(),
          canonicalUrl: canonicalUrl.trim(),
          robotsNoindex,
          links
        };
        return summary
          ? required(
              (
                await api.client.PATCH("/api/v1/admin/articles/{id}", {
                  params: { path: { id: summary.id } },
                  body: { ...request, rowVersion: summary.rowVersion }
                })
              ).data
            )
          : required((await api.client.POST("/api/v1/admin/articles", { body: request })).data);
      }
      const request: Schema["PageRequest"] = {
        ...body,
        kind: p?.page.kind ?? pageKind
      };
      return summary
        ? required(
            (
              await api.client.PATCH("/api/v1/admin/pages/{id}", {
                params: { path: { id: summary.id } },
                body: { ...request, rowVersion: summary.rowVersion }
              })
            ).data
          )
        : required((await api.client.POST("/api/v1/admin/pages", { body: request })).data);
    },
    onSuccess: async (updated) => {
      toast.success(
        summary
          ? article
            ? "Đã lưu bài viết."
            : "Đã lưu trang tĩnh."
          : article
            ? "Đã tạo bài viết mới."
            : "Đã tạo trang tĩnh mới."
      );
      await result(updated);
    }
  });

  const action = useMutation({
    mutationFn: async (operation: Transition) => {
      if (!summary) throw new ApiError(400, {});
      const options = {
        params: { path: { id: summary.id } },
        body: { rowVersion: summary.rowVersion }
      };
      return article
        ? required((await api.client.POST(`/api/v1/admin/articles/{id}/${operation}`, options)).data)
        : required((await api.client.POST("/api/v1/admin/pages/{id}/publish", options)).data);
    },
    onSuccess: async (updated, operation) => {
      setArchiveConfirmOpen(false);
      if (operation === "submit-review") {
        toast.success("Đã gửi bài viết sang trạng thái chờ duyệt.");
      } else if (operation === "publish") {
        toast.success(article ? "Đã xuất bản bài viết." : "Đã xuất bản trang tĩnh.");
      } else {
        toast.success("Đã lưu trữ bài viết và chuyển hướng đường dẫn cũ về trang Kiến thức.");
      }
      await result(updated);
    }
  });

  const previewQuery = useQuery({
    queryKey: ["content", "preview", summary?.id, summary?.rowVersion],
    enabled: preview && !!summary && article,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }) =>
      required(
        (
          await api.client.GET("/api/v1/admin/articles/{id}/preview", {
            params: { path: { id: summary!.id } },
            signal
          })
        ).data
      )
  });

  const reload = useEditorialReload(loadLatest, changed);
  const busy = action.isPending || save.isPending || reload.pending;
  const previewChanged =
    article && !!previewQuery.data && previewQuery.data.article.rowVersion !== summary?.rowVersion;
  const unsaved = useUnsavedChanges(changed, busy, onClose);
  const stale =
    newer || previewChanged || versionConflict(save.error) || versionConflict(action.error);
  const statusMeta = resolveContentStatusBadge(summary?.status ?? "draft");

  return (
    <div className="min-w-0 space-y-5">
      {unsaved.dialog}
      {/* Workspace header */}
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
                {summary?.title ?? (article ? "Soạn bài viết mới" : "Soạn trang tĩnh mới")}
              </h2>
              <StatusBadge label={statusMeta.label} tone={statusMeta.tone} />
              {changed && <Badge tone="warn">Chưa lưu</Badge>}
            </div>
            <p className="text-xs text-[var(--muted)]">
              {article
                ? "Trình soạn thảo bài viết kiến thức, thẻ sản phẩm và kiểm tra điểm SEO trực tiếp."
                : "Trình soạn thảo trang tĩnh và kiểm tra chuẩn SEO."}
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
              <span>Lưu nội dung</span>
            </Button>
          )}
        </div>
      </div>

      {stale && <EditorialWarning reload={reload} busy={busy} />}
      {(save.error || action.error) && (
        <FormErrorBanner error={save.error ?? action.error} />
      )}

      {/* Mẫu 2: 2-column Entity Workspace */}
      <div className="grid min-w-0 grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
        <form
          id={formId}
          className="min-w-0 space-y-5"
          onSubmit={(event) => {
            event.preventDefault();
            if (locked || busy || stale) return;
            if (article && !authorId.trim()) {
              setAuthorError("Vui lòng chọn tác giả trước khi lưu bài viết.");
              return;
            }
            setAuthorError(undefined);
            save.mutate();
          }}
        >
          {/* Section 1: Thông tin cơ bản */}
          <SectionCard>
            <SectionCardHeader>
              <h3 className="text-[14.5px] font-semibold text-[var(--fg)]">Thông tin cơ bản</h3>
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

                <FormField
                  id={`${fieldPrefix}-slug`}
                  label="Đường dẫn (slug)"
                  required
                  hint="Chỉ gồm chữ thường không dấu, số và dấu gạch ngang."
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
              </div>

              {article ? (
                <>
                  <div className="grid min-w-0 grid-cols-1 gap-4 md:grid-cols-2">
                    <FormField
                      id={`${fieldPrefix}-author`}
                      label="Tác giả"
                      required
                      error={authorError}
                    >
                      <Select
                        id={`${fieldPrefix}-author`}
                        ariaLabel="Tác giả"
                        disabled={locked || busy}
                        invalid={Boolean(authorError)}
                        value={authorId}
                        options={authorOptions}
                        placeholder="Chọn tác giả"
                        onValueChange={(next) => {
                          setAuthorId(next);
                          if (next) setAuthorError(undefined);
                          markChanged(true);
                        }}
                      />
                    </FormField>

                    <FormField id={`${fieldPrefix}-category`} label="Chuyên mục">
                      <Select
                        id={`${fieldPrefix}-category`}
                        ariaLabel="Chuyên mục"
                        disabled={locked || busy}
                        value={categoryId}
                        options={categoryOptions}
                        placeholder="Chưa chọn"
                        onValueChange={(next) => {
                          setCategoryId(next);
                          markChanged(true);
                        }}
                      />
                    </FormField>
                  </div>

                  <FormField
                    id={`${fieldPrefix}-excerpt`}
                    label="Tóm tắt"
                    hint={`${Array.from(excerpt).length}/300 ký tự`}
                  >
                    <Textarea
                      id={`${fieldPrefix}-excerpt`}
                      name="excerpt"
                      maxLength={300}
                      disabled={locked || busy}
                      value={excerpt}
                      onChange={(event) => {
                        setExcerpt(event.target.value);
                        markChanged(true);
                      }}
                    />
                  </FormField>
                </>
              ) : (
                <FormField
                  id={`${fieldPrefix}-kind`}
                  label="Loại trang"
                  hint={summary ? "Loại trang được cố định sau khi tạo." : undefined}
                >
                  <Select
                    id={`${fieldPrefix}-kind`}
                    ariaLabel="Loại trang"
                    searchable={false}
                    disabled={locked || busy || Boolean(summary)}
                    value={pageKind}
                    options={PAGE_KIND_OPTIONS}
                    onValueChange={(next) => {
                      setPageKind(next);
                      markChanged(true);
                    }}
                  />
                </FormField>
              )}
            </SectionCardBody>
          </SectionCard>

          {/* Section 2: Nội dung chi tiết */}
          <SectionCard>
            <SectionCardHeader>
              <h3 className="text-[14.5px] font-semibold text-[var(--fg)]">Nội dung chi tiết</h3>
            </SectionCardHeader>
            <SectionCardBody className="min-w-0 space-y-3">
              {!article && slug.trim() === FAQ_PAGE_SLUG && (
                <p className="rounded-[10px] bg-[var(--canvas)] px-3.5 py-2.5 text-[13px] leading-relaxed text-[var(--fg-2)]">
                  Bôi đen dòng chữ rồi bấm <strong>Tiêu đề</strong> để làm tên nhóm, bấm{" "}
                  <strong>Mục nhỏ</strong> để làm câu hỏi. Chữ viết ngay bên dưới là câu trả lời.
                  Câu hỏi chưa có trả lời thì khách chưa thấy.
                </p>
              )}
              <ProductRichText
                id="content-document"
                label="Nội dung"
                initialJson={JSON.stringify(item?.contentJson ?? emptyDocument)}
                productCards={article}
                disabled={locked || busy}
                onChange={
                  locked
                    ? undefined
                    : (change) => {
                        setDocument(change && "json" in change ? change.json : undefined);
                        markChanged(true);
                      }
                }
                contentTools={(editor) => (
                  <RichTools editor={editor} cards={article} canReadCatalog={canReadCatalog} uploadTo={{ folder: article ? "bai-viet" : "trang", slug }} />
                )}
              />
            </SectionCardBody>
          </SectionCard>

          {/* Section 3: Ảnh bìa, ảnh chia sẻ & Liên kết nội dung (Article only) */}
          {article && (
            <>
              <SectionCard>
                <SectionCardHeader>
                  <h3 className="text-[14.5px] font-semibold text-[var(--fg)]">
                    Hình ảnh đại diện & Chia sẻ
                  </h3>
                </SectionCardHeader>
                <SectionCardBody className="min-w-0 space-y-4">
                  <AssetField
                    title="Ảnh bìa"
                    value={cover}
                    disabled={locked || busy}
                    onChange={(id, alt) => {
                      setCover(id);
                      if (alt && !coverAlt) setCoverAlt(alt);
                      markChanged(true);
                    }}
                    canReadCatalog={canReadCatalog}
                    uploadTo={{ folder: article ? "bai-viet" : "trang", slug }}
                  />

                  <FormField
                    id={`${fieldPrefix}-coverAlt`}
                    label="Mô tả ALT ảnh bìa"
                    hint={`${Array.from(coverAlt).length}/125 ký tự`}
                  >
                    <Input
                      id={`${fieldPrefix}-coverAlt`}
                      name="coverAlt"
                      maxLength={125}
                      disabled={locked || busy}
                      value={coverAlt}
                      onChange={(event) => {
                        setCoverAlt(event.target.value);
                        markChanged(true);
                      }}
                    />
                  </FormField>

                  <div className="border-t border-[var(--border-soft)] pt-4">
                    <AssetField
                      title="Ảnh chia sẻ"
                      value={og}
                      disabled={locked || busy}
                      onChange={(id) => {
                        setOg(id);
                        markChanged(true);
                      }}
                      canReadCatalog={canReadCatalog}
                      uploadTo={{ folder: article ? "bai-viet" : "trang", slug }}
                    />
                  </div>
                </SectionCardBody>
              </SectionCard>

              <SectionCard>
                <SectionCardHeader>
                  <h3 className="text-[14.5px] font-semibold text-[var(--fg)]">
                    Liên kết nội dung
                  </h3>
                </SectionCardHeader>
                <SectionCardBody className="min-w-0">
                  <ReferenceFields
                    value={links}
                    disabled={locked || busy}
                    canReadCatalog={canReadCatalog}
                    onChange={(nextLinks) => {
                      setLinks(nextLinks);
                      markChanged(true);
                    }}
                  />
                </SectionCardBody>
              </SectionCard>
            </>
          )}

          {/* Section 4: Tối ưu tìm kiếm (SEO) */}
          <SectionCard>
            <SectionCardHeader>
              <h3 className="text-[14.5px] font-semibold text-[var(--fg)]">
                Tối ưu tìm kiếm (SEO)
              </h3>
            </SectionCardHeader>
            <SectionCardBody className="min-w-0 space-y-4">
              <FormField
                id={`${fieldPrefix}-seoTitle`}
                label="Tiêu đề SEO"
                hint="Khuyến nghị 10–60 ký tự. Để trống sẽ dùng tiêu đề chính."
              >
                <Input
                  id={`${fieldPrefix}-seoTitle`}
                  name="seoTitle"
                  disabled={locked || busy}
                  value={seoTitle}
                  onChange={(event) => {
                    setSeoTitle(event.target.value);
                    markChanged(true);
                  }}
                />
              </FormField>

              <FormField
                id={`${fieldPrefix}-seoDesc`}
                label="Mô tả SEO"
                hint="Khuyến nghị 50–160 ký tự."
              >
                <Textarea
                  id={`${fieldPrefix}-seoDesc`}
                  name="seoDescription"
                  disabled={locked || busy}
                  value={seoDescription}
                  onChange={(event) => {
                    setSeoDescription(event.target.value);
                    markChanged(true);
                  }}
                />
              </FormField>

              {article && (
                <>
                  <div className="grid min-w-0 grid-cols-1 gap-4 md:grid-cols-2">
                    <FormField id={`${fieldPrefix}-focusKeyword`} label="Từ khóa chính">
                      <Input
                        id={`${fieldPrefix}-focusKeyword`}
                        name="focusKeyword"
                        disabled={locked || busy}
                        value={focusKeyword}
                        onChange={(event) => {
                          setFocusKeyword(event.target.value);
                          markChanged(true);
                        }}
                      />
                    </FormField>

                    <FormField id={`${fieldPrefix}-canonicalUrl`} label="Canonical URL">
                      <Input
                        id={`${fieldPrefix}-canonicalUrl`}
                        name="canonicalUrl"
                        disabled={locked || busy}
                        value={canonicalUrl}
                        onChange={(event) => {
                          setCanonicalUrl(event.target.value);
                          markChanged(true);
                        }}
                      />
                    </FormField>
                  </div>

                  <div className="border-t border-[var(--border-soft)] pt-3">
                    <SwitchField
                      id={`${fieldPrefix}-noindex`}
                      label="Ẩn khỏi chỉ mục"
                      description="Thêm thẻ meta robots noindex để công cụ tìm kiếm không lập chỉ mục trang này."
                      checked={robotsNoindex}
                      disabled={locked || busy}
                      tone="warn"
                      onChange={(next) => {
                        setRobotsNoindex(next);
                        markChanged(true);
                      }}
                    />
                  </div>
                </>
              )}
            </SectionCardBody>
          </SectionCard>

          {/* Saved Preview Section */}
          {preview && summary && (
            <SectionCard aria-label="Xem trước">
              <SectionCardHeader>
                <h4 className="text-[14px] font-semibold text-[var(--fg)]">Xem trước bản đã lưu</h4>
                <Button variant="ghost" size="sm" onClick={() => showPreview(false)}>
                  Đóng
                </Button>
              </SectionCardHeader>
              <SectionCardBody className="min-w-0 space-y-3 text-sm leading-relaxed text-[var(--fg)]">
                {article ? (
                  previewQuery.isError ? (
                    <FormErrorBanner error={previewQuery.error} />
                  ) : previewQuery.isPending ? (
                    <InlineLoading label="Đang tải bản xem trước…" />
                  ) : (
                    !previewChanged &&
                    previewQuery.data?.parts.map((part, index) =>
                      part.productId ? (
                        <div
                          key={index}
                          className="rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--canvas)] px-3 py-2 font-mono text-xs text-[var(--fg-2)]"
                        >
                          Thẻ sản phẩm · {part.productId}
                        </div>
                      ) : (
                        <div
                          key={index}
                          className="prose prose-sm max-w-none break-words"
                          dangerouslySetInnerHTML={{ __html: part.html ?? "" }}
                        />
                      )
                    )
                  )
                ) : (
                  <div
                    className="prose prose-sm max-w-none break-words"
                    dangerouslySetInnerHTML={{ __html: p?.contentHtml ?? "" }}
                  />
                )}
              </SectionCardBody>
            </SectionCard>
          )}
        </form>

        {/* Right sticky rail */}
        <aside className="min-w-0 space-y-4 xl:sticky xl:top-[calc(var(--topbar-height)+16px)] xl:self-start">
          <SectionCard aria-label="Trạng thái xuất bản">
            <SectionCardHeader className="py-3">
              <h3 className="text-[14px] font-semibold text-[var(--fg)]">Trạng thái & Xuất bản</h3>
              <StatusBadge label={statusMeta.label} tone={statusMeta.tone} />
            </SectionCardHeader>
            <SectionCardBody className="min-w-0 space-y-3 p-3.5">
              {summary ? (
                <p role="status" className="text-xs leading-relaxed text-[var(--muted)]">
                  {states[summary.status]}
                  {changed ? " · Có thay đổi chưa lưu" : ""}
                </p>
              ) : (
                <p className="text-xs leading-relaxed text-[var(--muted)]">
                  Lưu bản nháp trước khi xem trước hoặc chuyển trạng thái duyệt/xuất bản.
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
                    <span>Lưu nội dung</span>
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
                      <span>{preview ? "Đóng xem trước" : "Xem bản đã lưu"}</span>
                    </Button>

                    {article && summary.status === "draft" && (
                      <Button
                        variant="outline"
                        size="md"
                        className="w-full"
                        disabled={busy || stale || changed}
                        onClick={() => action.mutate("submit-review")}
                      >
                        <Send size={14} aria-hidden="true" />
                        <span>Gửi duyệt</span>
                      </Button>
                    )}

                    {canPublish && summary.status === (article ? "in_review" : "draft") && (
                      <Button
                        variant="primary"
                        size="md"
                        className="w-full"
                        disabled={busy || stale || changed}
                        onClick={() => action.mutate("publish")}
                      >
                        <UploadCloud size={14} aria-hidden="true" />
                        <span>Xuất bản</span>
                      </Button>
                    )}

                    {canPublish && article && summary.status === "published" && (
                      <Button
                        variant="outline"
                        size="md"
                        className="w-full"
                        disabled={busy || stale || changed}
                        onClick={() => setArchiveConfirmOpen(true)}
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
            entityType={article ? "article" : "page"}
            entityId={summary?.id}
            rowVersion={summary?.rowVersion}
            livePreview={{
              title: seoTitle || title || item?.seoTitle || summary?.title,
              description: seoDescription || excerpt || item?.seoDescription || a?.article.excerpt,
              path: (slug || summary?.slug)
                ? `${article ? "/kien-thuc/" : "/trang/"}${slug || summary?.slug}`
                : undefined,
              ogType: article ? "article" : "website"
            }}
          />
        </aside>
      </div>

      <ConfirmDialog
        open={archiveConfirmOpen}
        onOpenChange={(open) => {
          if (!open && !action.isPending) setArchiveConfirmOpen(false);
        }}
        title="Lưu trữ bài viết này?"
        description="Lưu trữ bài và chuyển các đường dẫn cũ về trang Kiến thức?"
        confirmLabel="Xác nhận lưu trữ"
        tone="danger"
        busy={action.isPending}
        onConfirm={() => action.mutate("archive")}
      />
    </div>
  );
}
