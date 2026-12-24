"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type MouseEvent as ReactMouseEvent
} from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Eye,
  Layers,
  Loader2,
  Pencil,
  Plus,
  Search,
  SlidersHorizontal,
  X
} from "lucide-react";
import {
  CatalogApi,
  type AttributeRow,
  type OptionRow,
  type ReferenceScope,
  type TypeRow
} from "../../lib/catalog-api";
import { defaults, referenceFields } from "../../lib/catalog-forms";
import { cn } from "../../lib/cn";
import { useAdmin } from "../providers";
import {
  ACTIVE_FLAG_BADGE,
  Badge,
  Button,
  ConfirmDialog,
  CopyableText,
  EmptyState,
  FormErrorBanner,
  PanelLoading,
  Input,
  Modal,
  PageHeader,
  RowContextMenu,
  RowContextMenuButton,
  SectionCard,
  SectionCardBody,
  SectionCardFooter,
  SectionCardHeader,
  SegmentedTabs,
  StatusBadge,
  useRowContextMenu,
  useToast,
  type RowContextMenuItem,
  type SegmentedTabItem
} from "../ui/index";
import { CatalogForm } from "./catalog-form";
import { useCatalogHubLayout } from "./catalog-layout";

const DATA_TYPE_LABELS: Readonly<Record<string, string>> = {
  text: "Văn bản",
  number: "Số",
  boolean: "Đúng/Sai",
  option: "Lựa chọn",
  dimensions: "Kích thước"
};

const SCOPE_LABELS: Readonly<Record<string, string>> = {
  product: "Sản phẩm",
  variant: "Biến thể"
};

interface EditorTarget {
  scope: ReferenceScope;
  id: string;
  contextLabel?: string;
}

type ReferenceContextTarget =
  | { readonly kind: "type"; readonly item: TypeRow }
  | { readonly kind: "attribute"; readonly item: AttributeRow; readonly type: TypeRow }
  | {
      readonly kind: "option";
      readonly item: OptionRow;
      readonly type: TypeRow;
      readonly attribute: AttributeRow;
    };

function normalizeText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .trim();
}

export function ReferencePanel({
  permissions,
  hubTitle = "Loại sản phẩm & Thuộc tính",
  hubDescription = "Thiết lập khung thuộc tính và danh sách lựa chọn dùng chung cho từng dòng sản phẩm.",
  hubTabs
}: {
  permissions: string[];
  hubTitle?: string;
  hubDescription?: string;
  hubTabs?: readonly SegmentedTabItem[];
}) {
  const runtime = useAdmin();
  const toast = useToast();
  const hubLayout = useCatalogHubLayout();
  const api = useMemo(() => new CatalogApi(runtime.api), [runtime.api]);
  const writable = permissions.includes("catalog.write");

  const [typePage, setTypePage] = useState(1);
  const [typeSearch, setTypeSearch] = useState("");
  const [selectedTypeId, setSelectedTypeId] = useState<string | null>(null);
  const [attrPage, setAttrPage] = useState(1);
  const [collapsedOptionIds, setCollapsedOptionIds] = useState<Record<string, true>>({});
  const [editor, setEditor] = useState<EditorTarget | null>(null);
  const contextMenu = useRowContextMenu<ReferenceContextTarget>();

  const typesQuery = useQuery({
    queryKey: ["catalog", "references", { kind: "types" as const }, { page: typePage, pageSize: 50 }],
    queryFn: ({ signal }) => api.references({ kind: "types" }, { page: typePage, pageSize: 50 }, signal),
    placeholderData: keepPreviousData,
    staleTime: 30_000,
    gcTime: 5 * 60_000,
    refetchOnWindowFocus: false
  });

  const allTypes = useMemo(
    () => (typesQuery.data?.items ?? []) as TypeRow[],
    [typesQuery.data?.items]
  );
  const totalTypes = Number(typesQuery.data?.totalItems ?? 0);

  const filteredTypes = useMemo(() => {
    const query = normalizeText(typeSearch);
    if (!query) return allTypes;
    return allTypes.filter((item) =>
      normalizeText(`${item.name} ${item.code} ${item.skuPrefix ?? ""}`).includes(query)
    );
  }, [allTypes, typeSearch]);

  // Auto-select the first product type on load so the right detail pane is immediately rich.
  const selectedType = useMemo<TypeRow | null>(() => {
    if (selectedTypeId) {
      const exact = allTypes.find((item) => item.id === selectedTypeId);
      if (exact) return exact;
    }
    return filteredTypes[0] ?? allTypes[0] ?? null;
  }, [allTypes, filteredTypes, selectedTypeId]);

  const attrsScope = useMemo<ReferenceScope | null>(
    () => (selectedType ? { kind: "attributes", typeId: selectedType.id } : null),
    [selectedType]
  );

  const attrsQuery = useQuery({
    queryKey: ["catalog", "references", attrsScope, { page: attrPage, pageSize: 50 }],
    enabled: Boolean(attrsScope) && !typesQuery.isPlaceholderData,
    queryFn: ({ signal }) =>
      api.references(attrsScope!, { page: attrPage, pageSize: 50 }, signal),
    placeholderData: keepPreviousData,
    staleTime: 30_000,
    gcTime: 5 * 60_000,
    refetchOnWindowFocus: false
  });

  const attributes = useMemo(
    () => (attrsQuery.data?.items ?? []) as AttributeRow[],
    [attrsQuery.data?.items]
  );
  const totalAttributes = Number(attrsQuery.data?.totalItems ?? 0);

  const openEditor = useCallback((target: EditorTarget) => {
    setEditor(target);
  }, []);

  const handleCreateType = useCallback(() => {
    setEditor({ scope: { kind: "types" }, id: "new" });
  }, []);

  useEffect(() => {
    if (!hubLayout) return;
    return hubLayout.registerCreateHandler(writable ? handleCreateType : null);
  }, [hubLayout, writable, handleCreateType]);

  const contextMenuPayload = contextMenu.state?.payload ?? null;
  const contextMenuTitle = contextMenuPayload
    ? contextMenuPayload.kind === "option"
      ? contextMenuPayload.item.label
      : contextMenuPayload.item.name
    : undefined;

  const contextMenuItems = useMemo<readonly RowContextMenuItem[]>(() => {
    if (!contextMenuPayload) return [];
    if (contextMenuPayload.kind === "type") {
      const { item } = contextMenuPayload;
      return [
        {
          id: "copy-type-name",
          label: "Sao chép tên loại sản phẩm",
          copyValue: item.name,
          copyLabel: "tên loại sản phẩm"
        },
        {
          id: "copy-type-code",
          label: "Sao chép mã loại",
          hint: item.code,
          copyValue: item.code,
          copyLabel: "mã loại sản phẩm"
        },
        ...(item.skuPrefix
          ? [
              {
                id: "copy-type-sku",
                label: "Sao chép tiền tố SKU",
                hint: item.skuPrefix,
                copyValue: item.skuPrefix,
                copyLabel: "tiền tố SKU"
              }
            ]
          : []),
        {
          id: "copy-type-id",
          label: "Sao chép mã bản ghi (ID)",
          hint: item.id.slice(0, 8),
          copyValue: item.id,
          copyLabel: "mã loại sản phẩm"
        },
        {
          id: "edit-type",
          label: writable ? "Chỉnh sửa loại sản phẩm" : "Xem chi tiết loại sản phẩm",
          icon: writable ? (
            <Pencil size={14} aria-hidden="true" />
          ) : (
            <Eye size={14} aria-hidden="true" />
          ),
          dividerBefore: true,
          onSelect: () =>
            openEditor({
              scope: { kind: "types" },
              id: item.id,
              contextLabel: `Mã loại: ${item.code}`
            })
        }
      ];
    }

    if (contextMenuPayload.kind === "attribute") {
      const { item, type } = contextMenuPayload;
      return [
        {
          id: "copy-attr-name",
          label: "Sao chép tên thuộc tính",
          copyValue: item.name,
          copyLabel: "tên thuộc tính"
        },
        {
          id: "copy-attr-code",
          label: "Sao chép mã thuộc tính",
          hint: item.code,
          copyValue: item.code,
          copyLabel: "mã thuộc tính"
        },
        {
          id: "copy-attr-id",
          label: "Sao chép mã bản ghi (ID)",
          hint: item.id.slice(0, 8),
          copyValue: item.id,
          copyLabel: "mã thuộc tính"
        },
        ...(item.dataType === "option" && writable
          ? [
              {
                id: "add-option",
                label: "Thêm lựa chọn mới",
                icon: <Plus size={14} aria-hidden="true" />,
                dividerBefore: true,
                onSelect: () =>
                  openEditor({
                    scope: { kind: "options", typeId: type.id, attributeId: item.id },
                    id: "new",
                    contextLabel: `${type.name} · Thuộc tính: ${item.name}`
                  })
              }
            ]
          : []),
        {
          id: "edit-attr",
          label: writable ? "Chỉnh sửa thuộc tính" : "Xem chi tiết thuộc tính",
          icon: writable ? (
            <Pencil size={14} aria-hidden="true" />
          ) : (
            <Eye size={14} aria-hidden="true" />
          ),
          dividerBefore: !(item.dataType === "option" && writable),
          onSelect: () =>
            openEditor({
              scope: { kind: "attributes", typeId: type.id },
              id: item.id,
              contextLabel: `Loại sản phẩm: ${type.name}`
            })
        }
      ];
    }

    const { item, type, attribute } = contextMenuPayload;
    return [
      {
        id: "copy-opt-label",
        label: "Sao chép nhãn lựa chọn",
        copyValue: item.label,
        copyLabel: "nhãn lựa chọn"
      },
      {
        id: "copy-opt-code",
        label: "Sao chép mã lựa chọn",
        hint: item.code,
        copyValue: item.code,
        copyLabel: "mã lựa chọn"
      },
      {
        id: "edit-opt",
        label: writable ? "Chỉnh sửa lựa chọn" : "Xem chi tiết lựa chọn",
        icon: writable ? (
          <Pencil size={14} aria-hidden="true" />
        ) : (
          <Eye size={14} aria-hidden="true" />
        ),
        dividerBefore: true,
        onSelect: () =>
          openEditor({
            scope: { kind: "options", typeId: type.id, attributeId: attribute.id },
            id: item.id,
            contextLabel: `${type.name} · Thuộc tính: ${attribute.name}`
          })
      }
    ];
  }, [contextMenuPayload, openEditor, writable]);

  const toggleOptionsExpanded = (attributeId: string) => {
    setCollapsedOptionIds((prev) => {
      if (prev[attributeId]) {
        const next = { ...prev };
        delete next[attributeId];
        return next;
      }
      return { ...prev, [attributeId]: true };
    });
  };

  const selectType = (typeId: string) => {
    setSelectedTypeId(typeId);
    setAttrPage(1);
  };

  return (
    <div className="space-y-4">
      {!hubLayout && (
        <>
          <PageHeader
            title={hubTitle}
            description={hubDescription}
            actions={
              writable ? (
                <Button variant="primary" size="md" onClick={handleCreateType}>
                  <Plus size={15} aria-hidden="true" />
                  <span>Thêm loại sản phẩm</span>
                </Button>
              ) : undefined
            }
          />

          {hubTabs && hubTabs.length > 0 && (
            <SegmentedTabs items={hubTabs} value="product-types" ariaLabel={hubTitle} />
          )}
        </>
      )}

      <div className="grid items-start gap-5 lg:grid-cols-[340px_minmax(0,1fr)]">
        {/* Left Pane: Master list of Product Types */}
        <SectionCard aria-label="Danh sách loại sản phẩm" className="overflow-hidden">
          <SectionCardHeader>
            <div className="flex items-center gap-2">
              <h2 className="text-[15px] font-semibold text-[var(--fg)]">Loại sản phẩm</h2>
              <Badge tone="neu" className="tabular-nums">
                {totalTypes}
              </Badge>
            </div>
          </SectionCardHeader>

          <div
            aria-hidden="true"
            className="relative h-[2px] w-full overflow-hidden bg-transparent"
          >
            {typesQuery.isFetching && (
              <div className="ui-progress-bar h-full w-1/3 rounded-full bg-[var(--primary)]" />
            )}
          </div>

          <div className="border-b border-[var(--border-soft)] px-3 py-2.5">
            <Input
              size="sm"
              type="search"
              aria-label="Tìm loại sản phẩm"
              placeholder="Tìm theo tên, mã hoặc tiền tố SKU…"
              value={typeSearch}
              leadingIcon={<Search size={14} />}
              trailingAddon={
                typeSearch ? (
                  <button
                    type="button"
                    aria-label="Xóa từ khóa tìm loại sản phẩm"
                    onClick={() => setTypeSearch("")}
                    className="rounded p-0.5 text-[var(--muted)] hover:bg-[var(--accent)] hover:text-[var(--fg)]"
                  >
                    <X size={13} aria-hidden="true" />
                  </button>
                ) : undefined
              }
              onChange={(event) => setTypeSearch(event.target.value)}
            />
          </div>

          {typesQuery.isPending && !typesQuery.data ? (
            <div
              role="status"
              aria-busy="true"
              aria-label="Đang tải loại sản phẩm"
              className="divide-y divide-[var(--border-soft)]"
            >
              {[0, 1, 2, 3].map((idx) => (
                <div key={idx} className="space-y-2 px-3.5 py-3">
                  <div className="h-4 w-3/4 animate-pulse rounded bg-[var(--accent)]" />
                  <div className="h-3.5 w-1/2 animate-pulse rounded bg-[var(--accent)]" />
                </div>
              ))}
              <span className="sr-only">Đang tải loại sản phẩm…</span>
            </div>
          ) : typesQuery.isError && !typesQuery.data ? (
            <SectionCardBody>
              <FormErrorBanner
                error={typesQuery.error}
                onReload={() => {
                  void typesQuery.refetch();
                }}
                reloadLabel="Thử tải lại"
              />
            </SectionCardBody>
          ) : filteredTypes.length === 0 ? (
            <SectionCardBody>
              <EmptyState
                icon={<Layers size={20} />}
                title={typeSearch ? "Không khớp loại sản phẩm nào" : "Chưa có loại sản phẩm"}
                description={
                  typeSearch
                    ? "Thử xóa bộ lọc tìm kiếm để xem toàn bộ loại sản phẩm."
                    : "Tạo loại sản phẩm đầu tiên để thiết lập thuộc tính."
                }
                action={
                  typeSearch ? (
                    <Button variant="outline" size="sm" onClick={() => setTypeSearch("")}>
                      Xóa từ khóa
                    </Button>
                  ) : writable ? (
                    <Button variant="primary" size="sm" onClick={handleCreateType}>
                      <Plus size={14} aria-hidden="true" />
                      <span>Thêm loại sản phẩm</span>
                    </Button>
                  ) : undefined
                }
                className="border-0 py-8 shadow-none"
              />
            </SectionCardBody>
          ) : (
            <ul className="m-0 list-none divide-y divide-[var(--border-soft)] p-0">
              {filteredTypes.map((typeItem, idx) => {
                const isActive = selectedType?.id === typeItem.id;
                const rowNumber = (typePage - 1) * 50 + idx + 1;
                const flagBadge = typeItem.isActive
                  ? ACTIVE_FLAG_BADGE.active
                  : ACTIVE_FLAG_BADGE.inactive;

                return (
                  <li
                    key={typeItem.id}
                    onClick={() => selectType(typeItem.id)}
                    onContextMenu={(event) =>
                      contextMenu.handleContextMenu(event, { kind: "type", item: typeItem })
                    }
                    className={cn(
                      "group/row relative flex cursor-pointer items-start gap-2 px-3.5 py-3 transition-colors",
                      isActive
                        ? "bg-[var(--primary-soft)]/55"
                        : "hover:bg-[var(--canvas)]"
                    )}
                  >
                    {isActive && (
                      <span
                        aria-hidden="true"
                        className="absolute inset-y-0 left-0 w-[3px] bg-[var(--primary-active-bar)]"
                      />
                    )}

                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="inline-flex h-5 min-w-[24px] shrink-0 items-center justify-center rounded-[5px] border border-[var(--border-soft)] bg-[var(--canvas)] px-1 font-mono text-[10.5px] font-medium text-[var(--muted)] tabular-nums">
                          #{rowNumber}
                        </span>
                        <CopyableText
                          value={typeItem.name}
                          label="tên loại sản phẩm"
                          variant="inline-hover"
                          displayText={
                            <button
                              type="button"
                              aria-current={isActive ? "true" : undefined}
                              onClick={(event) => {
                                event.stopPropagation();
                                selectType(typeItem.id);
                              }}
                              className={cn(
                                "block max-w-full truncate text-left text-[13.5px] leading-5 focus-visible:outline-none",
                                isActive
                                  ? "font-semibold text-[var(--primary-ink)]"
                                  : "font-medium text-[var(--fg)]"
                              )}
                            >
                              {typeItem.name}
                            </button>
                          }
                        />
                        <StatusBadge label={flagBadge.label} tone={flagBadge.tone} />
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 text-[11.5px] text-[var(--muted)]">
                        <CopyableText
                          value={typeItem.code}
                          label="mã loại sản phẩm"
                          variant="code-badge"
                          size="xs"
                        />
                        {typeItem.skuPrefix && (
                          <CopyableText
                            value={typeItem.skuPrefix}
                            displayText={`SKU: ${typeItem.skuPrefix}`}
                            label="tiền tố SKU"
                            variant="code-badge"
                            tone="tea"
                            size="xs"
                          />
                        )}
                        <span className="tabular-nums">
                          Thứ tự: {Number(typeItem.sortOrder ?? 0)}
                        </span>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-0.5">
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`${writable ? "Chỉnh sửa" : "Xem"} ${typeItem.code}`}
                        title={`${writable ? "Chỉnh sửa" : "Xem"} ${typeItem.name}`}
                        onClick={(event) => {
                          event.stopPropagation();
                          openEditor({
                            scope: { kind: "types" },
                            id: typeItem.id,
                            contextLabel: `Mã loại: ${typeItem.code}`
                          });
                        }}
                      >
                        {writable ? (
                          <Pencil size={14} aria-hidden="true" />
                        ) : (
                          <Eye size={14} aria-hidden="true" />
                        )}
                      </Button>

                      <RowContextMenuButton
                        ariaLabel={`Tùy chọn sao chép cho ${typeItem.name}`}
                        onOpen={(anchor) =>
                          contextMenu.openAtElement(anchor, { kind: "type", item: typeItem })
                        }
                      />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          {totalTypes > 50 && (
            <SectionCardFooter className="text-xs text-[var(--muted)]">
              <span className="tabular-nums">
                Trang {typePage} / {Math.max(1, Math.ceil(totalTypes / 50))}
              </span>
              <div className="flex items-center gap-1">
                <Button
                  variant="outline"
                  size="icon-sm"
                  aria-label="Trang loại trước"
                  disabled={typePage === 1}
                  onClick={() => setTypePage((prev) => Math.max(1, prev - 1))}
                >
                  <ChevronLeft size={14} aria-hidden="true" />
                </Button>
                <Button
                  variant="outline"
                  size="icon-sm"
                  aria-label="Trang loại sau"
                  disabled={typePage * 50 >= totalTypes}
                  onClick={() => setTypePage((prev) => prev + 1)}
                >
                  <ChevronRight size={14} aria-hidden="true" />
                </Button>
              </div>
            </SectionCardFooter>
          )}
        </SectionCard>

        {/* Right Pane: Attributes & Inline Options for the selected Product Type */}
        <SectionCard aria-label="Chi tiết thuộc tính loại sản phẩm" className="overflow-hidden">
          {!selectedType ? (
            <SectionCardBody>
              <EmptyState
                icon={<SlidersHorizontal size={22} />}
                title="Chọn hoặc tạo một loại sản phẩm"
                description="Mỗi loại sản phẩm định nghĩa khung thuộc tính (dung tích, dáng ấm, loại men…) dùng chung cho các sản phẩm và biến thể."
                className="border-0 py-14 shadow-none"
              />
            </SectionCardBody>
          ) : (
            <>
              <SectionCardHeader className="group/row bg-[var(--canvas)]/60 py-3.5">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <CopyableText
                      value={selectedType.name}
                      label="tên loại sản phẩm"
                      variant="inline-hover"
                      displayText={
                        <h2 className="text-[16px] font-semibold text-[var(--fg)]">
                          Thuộc tính của {selectedType.name}
                        </h2>
                      }
                    />
                    <StatusBadge
                      label={
                        selectedType.isActive
                          ? ACTIVE_FLAG_BADGE.active.label
                          : ACTIVE_FLAG_BADGE.inactive.label
                      }
                      tone={
                        selectedType.isActive
                          ? ACTIVE_FLAG_BADGE.active.tone
                          : ACTIVE_FLAG_BADGE.inactive.tone
                      }
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--muted)]">
                    <span className="inline-flex items-center gap-1">
                      <span>Mã:</span>
                      <CopyableText
                        value={selectedType.code}
                        label="mã loại sản phẩm"
                        variant="code-badge"
                        size="xs"
                      />
                    </span>

                    {selectedType.skuPrefix && (
                      <span className="inline-flex items-center gap-1">
                        <span>Tiền tố SKU:</span>
                        <CopyableText
                          value={selectedType.skuPrefix}
                          label="tiền tố SKU"
                          variant="code-badge"
                          tone="tea"
                          size="xs"
                        />
                      </span>
                    )}

                    {selectedType.googleProductCategory && (
                      <span className="truncate max-w-[300px]" title={selectedType.googleProductCategory}>
                        Google: <strong className="font-medium text-[var(--fg-2)]">{selectedType.googleProductCategory}</strong>
                      </span>
                    )}
                  </div>

                  {selectedType.description && (
                    <p className="text-[12.5px] leading-relaxed text-[var(--muted)]">
                      {selectedType.description}
                    </p>
                  )}
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      openEditor({
                        scope: { kind: "types" },
                        id: selectedType.id,
                        contextLabel: `Mã loại: ${selectedType.code}`
                      })
                    }
                  >
                    {writable ? (
                      <Pencil size={13} aria-hidden="true" />
                    ) : (
                      <Eye size={13} aria-hidden="true" />
                    )}
                    <span>{writable ? "Sửa loại" : "Xem loại"}</span>
                  </Button>

                  {writable && (
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() =>
                        openEditor({
                          scope: { kind: "attributes", typeId: selectedType.id },
                          id: "new",
                          contextLabel: `Loại sản phẩm: ${selectedType.name}`
                        })
                      }
                    >
                      <Plus size={14} aria-hidden="true" />
                      <span>Thêm thuộc tính</span>
                    </Button>
                  )}
                </div>
              </SectionCardHeader>

              <div
                aria-hidden="true"
                className="relative h-[2px] w-full overflow-hidden bg-transparent"
              >
                {attrsQuery.isFetching && (
                  <div className="ui-progress-bar h-full w-1/3 rounded-full bg-[var(--primary)]" />
                )}
              </div>

              <SectionCardBody className="space-y-3">
                {attrsQuery.isPending && !attrsQuery.data ? (
                  <div
                    role="status"
                    aria-busy="true"
                    aria-label="Đang tải danh sách thuộc tính"
                    className="space-y-3"
                  >
                    {[0, 1, 2].map((idx) => (
                      <div
                        key={idx}
                        className="h-24 animate-pulse rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--canvas)]/70"
                      />
                    ))}
                    <span className="sr-only">Đang tải danh sách thuộc tính…</span>
                  </div>
                ) : attrsQuery.isError && !attrsQuery.data ? (
                  <FormErrorBanner
                    error={attrsQuery.error}
                    onReload={() => {
                      void attrsQuery.refetch();
                    }}
                    reloadLabel="Thử tải lại"
                  />
                ) : attributes.length === 0 ? (
                  <EmptyState
                    icon={<SlidersHorizontal size={20} />}
                    title="Chưa có thuộc tính nào"
                    description={`Loại «${selectedType.name}» chưa có thuộc tính. Thêm thuộc tính để khai báo thông số kỹ thuật hoặc trục biến thể.`}
                    action={
                      writable ? (
                        <Button
                          variant="primary"
                          size="sm"
                          onClick={() =>
                            openEditor({
                              scope: { kind: "attributes", typeId: selectedType.id },
                              id: "new",
                              contextLabel: `Loại sản phẩm: ${selectedType.name}`
                            })
                          }
                        >
                          <Plus size={14} aria-hidden="true" />
                          <span>Thêm thuộc tính đầu tiên</span>
                        </Button>
                      ) : undefined
                    }
                    className="border-dashed py-10 shadow-none"
                  />
                ) : (
                  <div
                    className={cn(
                      "space-y-3",
                      attrsQuery.isFetching && "opacity-65 transition-opacity"
                    )}
                  >
                    {attributes.map((attr, attrIdx) => {
                      const attrNumber = (attrPage - 1) * 50 + attrIdx + 1;
                      const flagBadge = attr.isActive
                        ? ACTIVE_FLAG_BADGE.active
                        : ACTIVE_FLAG_BADGE.inactive;
                      const isOptionType = attr.dataType === "option";
                      const isExpanded = isOptionType && !collapsedOptionIds[attr.id];

                      return (
                        <article
                          key={attr.id}
                          onContextMenu={(event) =>
                            contextMenu.handleContextMenu(event, {
                              kind: "attribute",
                              item: attr,
                              type: selectedType
                            })
                          }
                          className="group/row overflow-hidden rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)] transition-colors hover:border-[var(--primary-border)]"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-3 px-4 py-3">
                            <div className="min-w-0 flex-1 space-y-2">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="inline-flex h-5 min-w-[24px] shrink-0 items-center justify-center rounded-[5px] border border-[var(--border-soft)] bg-[var(--canvas)] px-1 font-mono text-[11px] font-medium text-[var(--muted)] tabular-nums">
                                  #{attrNumber}
                                </span>
                                <CopyableText
                                  value={attr.name}
                                  label="tên thuộc tính"
                                  variant="inline-hover"
                                  displayText={
                                    <h3 className="text-[14px] font-semibold text-[var(--fg)]">
                                      {attr.name}
                                    </h3>
                                  }
                                />
                                <CopyableText
                                  value={attr.code}
                                  label="mã thuộc tính"
                                  variant="code-badge"
                                  size="xs"
                                />
                                <StatusBadge label={flagBadge.label} tone={flagBadge.tone} />
                              </div>

                              <div className="flex flex-wrap items-center gap-1.5">
                                <Badge tone="info">
                                  {DATA_TYPE_LABELS[attr.dataType] ?? attr.dataType}
                                </Badge>
                                <Badge tone={attr.scope === "variant" ? "tea" : "neu"}>
                                  {SCOPE_LABELS[attr.scope] ?? attr.scope}
                                </Badge>
                                {attr.unit && (
                                  <Badge tone="neu">Đơn vị: {attr.unit}</Badge>
                                )}
                                {attr.isVariantAxis && (
                                  <Badge tone="primary">Trục biến thể</Badge>
                                )}
                                {attr.isRequiredForPublish && (
                                  <Badge tone="warn">Bắt buộc</Badge>
                                )}
                                {attr.isFilterable && (
                                  <Badge tone="neu">Lọc</Badge>
                                )}
                                {!attr.isVisible && (
                                  <Badge tone="neu">Ẩn hiển thị</Badge>
                                )}
                                <span className="ml-1 text-[11.5px] text-[var(--muted)] tabular-nums">
                                  Thứ tự: {Number(attr.sortOrder ?? 0)}
                                </span>
                              </div>
                            </div>

                            <div className="flex shrink-0 items-center gap-1.5">
                              {isOptionType && (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  aria-expanded={isExpanded}
                                  onClick={() => toggleOptionsExpanded(attr.id)}
                                >
                                  <span>Lựa chọn</span>
                                  {isExpanded ? (
                                    <ChevronUp size={14} aria-hidden="true" />
                                  ) : (
                                    <ChevronDown size={14} aria-hidden="true" />
                                  )}
                                </Button>
                              )}

                              <Button
                                variant="outline"
                                size="sm"
                                aria-label={`${writable ? "Chỉnh sửa" : "Xem"} ${attr.code}`}
                                onClick={() =>
                                  openEditor({
                                    scope: { kind: "attributes", typeId: selectedType.id },
                                    id: attr.id,
                                    contextLabel: `Loại sản phẩm: ${selectedType.name}`
                                  })
                                }
                              >
                                {writable ? (
                                  <Pencil size={13} aria-hidden="true" />
                                ) : (
                                  <Eye size={13} aria-hidden="true" />
                                )}
                                <span>{writable ? "Sửa" : "Xem"}</span>
                              </Button>

                              <RowContextMenuButton
                                ariaLabel={`Tùy chọn sao chép cho thuộc tính ${attr.name}`}
                                onOpen={(anchor) =>
                                  contextMenu.openAtElement(anchor, {
                                    kind: "attribute",
                                    item: attr,
                                    type: selectedType
                                  })
                                }
                              />
                            </div>
                          </div>

                          {!attrsQuery.isPlaceholderData &&
                            (!attr.productTypeId || attr.productTypeId === selectedType.id) &&
                            isOptionType &&
                            isExpanded && (
                            <AttributeOptionsInline
                              typeId={selectedType.id}
                              attribute={attr}
                              writable={writable}
                              onOptionContextMenu={(event, option) =>
                                contextMenu.handleContextMenu(event, {
                                  kind: "option",
                                  item: option,
                                  type: selectedType,
                                  attribute: attr
                                })
                              }
                              onAddOption={() =>
                                openEditor({
                                  scope: {
                                    kind: "options",
                                    typeId: selectedType.id,
                                    attributeId: attr.id
                                  },
                                  id: "new",
                                  contextLabel: `${selectedType.name} · Thuộc tính: ${attr.name}`
                                })
                              }
                              onEditOption={(option) =>
                                openEditor({
                                  scope: {
                                    kind: "options",
                                    typeId: selectedType.id,
                                    attributeId: attr.id
                                  },
                                  id: option.id,
                                  contextLabel: `${selectedType.name} · Thuộc tính: ${attr.name}`
                                })
                              }
                            />
                          )}
                        </article>
                      );
                    })}
                  </div>
                )}
              </SectionCardBody>

              {totalAttributes > 50 && (
                <SectionCardFooter className="text-xs text-[var(--muted)]">
                  <span className="tabular-nums">
                    Trang {attrPage} / {Math.max(1, Math.ceil(totalAttributes / 50))} · {totalAttributes} thuộc tính
                  </span>
                  <div className="flex items-center gap-1.5">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={attrPage === 1}
                      onClick={() => setAttrPage((prev) => Math.max(1, prev - 1))}
                    >
                      <ChevronLeft size={14} aria-hidden="true" />
                      <span>Trang trước</span>
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={attrPage * 50 >= totalAttributes}
                      onClick={() => setAttrPage((prev) => prev + 1)}
                    >
                      <span>Trang sau</span>
                      <ChevronRight size={14} aria-hidden="true" />
                    </Button>
                  </div>
                </SectionCardFooter>
              )}
            </>
          )}
        </SectionCard>
      </div>

      {editor && (
        <ReferenceEditorDrawer
          key={`${JSON.stringify(editor.scope)}-${editor.id}`}
          target={editor}
          writable={writable}
          onClose={() => setEditor(null)}
          onSaved={async (savedId) => {
            const label =
              editor.scope.kind === "types"
                ? "loại sản phẩm"
                : editor.scope.kind === "attributes"
                  ? "thuộc tính"
                  : "lựa chọn thuộc tính";
            const isNew = editor.id === "new";
            await Promise.all([
              runtime.queries.invalidateQueries({
                queryKey: ["catalog", "references", editor.scope]
              }),
              runtime.queries.invalidateQueries({ queryKey: ["catalog", "hub-types-preview"] }),
              runtime.queries.invalidateQueries({ queryKey: ["catalog", "hub-type-attrs"] })
            ]);
            if (editor.scope.kind === "types" && isNew && savedId) {
              setSelectedTypeId(savedId);
              setAttrPage(1);
            }
            setEditor(null);
            toast.success(isNew ? `Đã tạo ${label} mới` : `Đã lưu cập nhật ${label}`);
          }}
        />
      )}

      <RowContextMenu
        open={Boolean(contextMenu.state)}
        position={contextMenu.state?.position ?? null}
        title={contextMenuTitle}
        items={contextMenuItems}
        onClose={contextMenu.close}
      />
    </div>
  );
}

function AttributeOptionsInline({
  typeId,
  attribute,
  writable,
  onOptionContextMenu,
  onAddOption,
  onEditOption
}: {
  typeId: string;
  attribute: AttributeRow;
  writable: boolean;
  onOptionContextMenu: (event: ReactMouseEvent<HTMLButtonElement>, option: OptionRow) => void;
  onAddOption: () => void;
  onEditOption: (option: OptionRow) => void;
}) {
  const { api: admin } = useAdmin();
  const api = useMemo(() => new CatalogApi(admin), [admin]);
  const [page, setPage] = useState(1);

  const scope = useMemo<ReferenceScope>(
    () => ({ kind: "options", typeId, attributeId: attribute.id }),
    [typeId, attribute.id]
  );

  const query = useQuery({
    queryKey: ["catalog", "references", scope, { page, pageSize: 50 }],
    queryFn: ({ signal }) => api.references(scope, { page, pageSize: 50 }, signal),
    placeholderData: keepPreviousData,
    staleTime: 30_000,
    gcTime: 5 * 60_000,
    refetchOnWindowFocus: false
  });

  const options = (query.data?.items ?? []) as OptionRow[];
  const totalOptions = Number(query.data?.totalItems ?? 0);

  return (
    <div className="space-y-2.5 border-t border-[var(--border-soft)] bg-[var(--canvas)]/75 px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-semibold text-[var(--fg-2)]">
          <span>Danh sách lựa chọn</span>
          {query.data && (
            <Badge tone="neu" className="tabular-nums">
              {totalOptions}
            </Badge>
          )}
          {query.isFetching && !query.isPending && (
            <Loader2 size={12} className="animate-spin text-[var(--primary)]" aria-hidden="true" />
          )}
        </div>

        {writable && (
          <Button variant="outline" size="sm" onClick={onAddOption}>
            <Plus size={12} aria-hidden="true" />
            <span>Thêm lựa chọn</span>
          </Button>
        )}
      </div>

      {query.isPending && !query.data ? (
        <p role="status" className="flex items-center gap-1.5 text-xs text-[var(--muted)]">
          <Loader2 size={13} className="animate-spin text-[var(--primary)]" aria-hidden="true" />
          <span>Đang tải lựa chọn…</span>
        </p>
      ) : query.isError && !query.data ? (
        <FormErrorBanner
          error={query.error}
          onReload={() => {
            void query.refetch();
          }}
          reloadLabel="Thử tải lựa chọn lại"
        />
      ) : options.length === 0 ? (
        <p className="text-xs text-[var(--muted)]">
          Chưa có lựa chọn nào cho thuộc tính «{attribute.name}».
        </p>
      ) : (
        <>
          <div className="flex flex-wrap gap-2">
            {options.map((option) => (
              <button
                key={option.id}
                type="button"
                aria-label={`${writable ? "Chỉnh sửa" : "Xem"} lựa chọn ${option.label} (${option.code})`}
                onClick={() => onEditOption(option)}
                onContextMenu={(event) => onOptionContextMenu(event, option)}
                className={cn(
                  "group inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[12.5px] transition-colors",
                  option.isActive
                    ? "border-[var(--border)] bg-[var(--bg)] text-[var(--fg)] hover:border-[var(--primary)] hover:bg-[var(--primary-soft)]/45"
                    : "border-[var(--border-soft)] bg-[var(--accent)]/80 text-[var(--muted)] hover:border-[var(--border)]"
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    "h-1.5 w-1.5 shrink-0 rounded-full",
                    option.isActive ? "bg-[var(--ok)]" : "bg-[var(--neu)]"
                  )}
                />
                <span className={cn("font-medium", !option.isActive && "line-through")}>
                  {option.label}
                </span>
                <code className="font-mono text-[11px] text-[var(--muted)]">{option.code}</code>
                <Pencil
                  size={11}
                  aria-hidden="true"
                  className="text-[var(--faint)] transition-colors group-hover:text-[var(--primary)]"
                />
              </button>
            ))}
          </div>

          {totalOptions > 50 && (
            <div className="flex items-center justify-between pt-1 text-xs text-[var(--muted)]">
              <span className="tabular-nums">
                Trang {page} / {Math.max(1, Math.ceil(totalOptions / 50))}
              </span>
              <div className="flex items-center gap-1">
                <Button
                  variant="outline"
                  size="icon-sm"
                  aria-label="Trang lựa chọn trước"
                  disabled={page === 1}
                  onClick={() => setPage((prev) => Math.max(1, prev - 1))}
                >
                  <ChevronLeft size={13} aria-hidden="true" />
                </Button>
                <Button
                  variant="outline"
                  size="icon-sm"
                  aria-label="Trang lựa chọn sau"
                  disabled={page * 50 >= totalOptions}
                  onClick={() => setPage((prev) => prev + 1)}
                >
                  <ChevronRight size={13} aria-hidden="true" />
                </Button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function ReferenceEditorDrawer({
  target,
  writable,
  onClose,
  onSaved
}: {
  target: EditorTarget;
  writable: boolean;
  onClose: () => void;
  onSaved: (savedId?: string) => Promise<void>;
}) {
  const { api: admin, queries } = useAdmin();
  const api = useMemo(() => new CatalogApi(admin), [admin]);
  const [formDirty, setFormDirty] = useState(false);
  const [discardCloseOpen, setDiscardCloseOpen] = useState(false);
  const { scope, id, contextLabel } = target;

  const query = useQuery({
    queryKey: ["catalog", "reference", scope, id],
    queryFn: ({ signal }) => api.reference(scope, id, signal),
    enabled: id !== "new",
    refetchOnWindowFocus: false,
    refetchOnReconnect: false
  });

  const titleByKind: Record<ReferenceScope["kind"], { create: string; edit: string }> = {
    types: { create: "Thêm loại sản phẩm", edit: "Chỉnh sửa loại sản phẩm" },
    attributes: { create: "Thêm thuộc tính", edit: "Chỉnh sửa thuộc tính" },
    options: { create: "Thêm lựa chọn", edit: "Chỉnh sửa lựa chọn" }
  };

  const title =
    id === "new"
      ? titleByKind[scope.kind].create
      : writable
        ? titleByKind[scope.kind].edit
        : `Xem ${titleByKind[scope.kind].edit.replace("Chỉnh sửa ", "")}`;

  const requestClose = () => {
    if (formDirty) {
      setDiscardCloseOpen(true);
      return;
    }
    onClose();
  };

  const row = query.data;
  const fields = useMemo(() => referenceFields(scope.kind), [scope.kind]);
  const initial = useMemo(() => defaults(fields, row), [fields, row]);

  return (
    <>
      <Modal
        open
        onOpenChange={(nextOpen) => {
          if (!nextOpen) requestClose();
        }}
        size="lg"
        title={title}
        subtitle={contextLabel}
        badge={
          row ? (
            <StatusBadge
              label={
                row.isActive
                  ? ACTIVE_FLAG_BADGE.active.label
                  : ACTIVE_FLAG_BADGE.inactive.label
              }
              tone={
                row.isActive
                  ? ACTIVE_FLAG_BADGE.active.tone
                  : ACTIVE_FLAG_BADGE.inactive.tone
              }
            />
          ) : undefined
        }
      >
      {id !== "new" && query.isPending ? (
        <PanelLoading label="Đang tải thông tin…" rows={5} />
      ) : id !== "new" && query.isError && !query.data ? (
        <div className="space-y-3">
          <FormErrorBanner
            error={query.error}
            onReload={() => {
              void query.refetch();
            }}
            reloadLabel="Thử tải lại"
          />
          <Button variant="outline" size="md" onClick={onClose}>
            Đóng
          </Button>
        </div>
      ) : (
        <div className="space-y-4">
          <FormErrorBanner error={query.error} />
          <CatalogForm
            fields={fields}
            initial={initial}
            kind={scope.kind}
            writable={writable}
            onDirtyChange={setFormDirty}
            onCancel={onClose}
            onReload={
              id === "new"
                ? undefined
                : async () => {
                    const result = await query.refetch();
                    if (result.error) throw result.error;
                    return defaults(fields, result.data);
                  }
            }
            onSave={async (values) => {
              const code = String(values.code);
              const name = String(values.name ?? "");
              const sortOrder = Number(values.sortOrder);
              const isActive = Boolean(values.isActive);

              let savedId: string | undefined;
              if (scope.kind === "types") {
                const saved = await api.saveType(
                  {
                    code,
                    name,
                    sortOrder,
                    isActive,
                    skuPrefix: String(values.skuPrefix) || null,
                    description: String(values.description) || null,
                    googleProductCategory: String(values.googleProductCategory) || null
                  },
                  row
                );
                queries.setQueryData(["catalog", "reference", scope, saved.id], saved);
                savedId = saved.id;
              } else if (scope.kind === "attributes") {
                const saved = await api.saveAttribute(
                  scope.typeId,
                  {
                    code,
                    name,
                    sortOrder,
                    isActive,
                    dataType: String(values.dataType),
                    scope: String(values.scope),
                    unit: String(values.unit) || null,
                    isVariantAxis: Boolean(values.isVariantAxis),
                    isRequiredForPublish: Boolean(values.isRequiredForPublish),
                    isFilterable: Boolean(values.isFilterable),
                    isVisible: Boolean(values.isVisible)
                  },
                  row
                );
                queries.setQueryData(["catalog", "reference", scope, saved.id], saved);
                savedId = saved.id;
              } else {
                const saved = await api.saveOption(
                  scope.typeId,
                  scope.attributeId,
                  { code, label: String(values.label), sortOrder, isActive },
                  row
                );
                queries.setQueryData(["catalog", "reference", scope, saved.id], saved);
                savedId = saved.id;
              }
              await onSaved(savedId);
            }}
          />
        </div>
      )}
      </Modal>

      <ConfirmDialog
        open={discardCloseOpen}
        onOpenChange={setDiscardCloseOpen}
        title="Bỏ các thay đổi chưa lưu?"
        description="Bạn đang có chỉnh sửa chưa được lưu. Đóng hộp thoại này sẽ hủy các thay đổi đó."
        confirmLabel="Bỏ thay đổi"
        cancelLabel="Tiếp tục sửa"
        tone="danger"
        onConfirm={() => {
          setDiscardCloseOpen(false);
          onClose();
        }}
      />
    </>
  );
}
