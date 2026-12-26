"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { ColumnDef, PaginationState } from "@tanstack/react-table";
import { Loader2, Pencil, Plus } from "lucide-react";
import {
  CustomersApi,
  customerTagsKey,
  customersRootKey,
  type CustomerTag
} from "../../lib/customers-api";
import { isValidHexColor, presetTagColors, validateTagForm } from "../../lib/customers-forms";
import { keepListWarm } from "../../lib/query-cache";
import { useAdmin } from "../providers";
import {
  Alert,
  Button,
  CopyableText,
  DataTable,
  FormErrorBanner,
  FormField,
  Input,
  Modal,
  RowContextMenuButton,
  useToast,
  type RowContextMenuItem
} from "../ui/index";
import { TagChip } from "./customer-badges";

export function CustomerTagsPanel() {
  const { api: admin, queries } = useAdmin();
  const api = useMemo(() => new CustomersApi(admin), [admin]);
  const toast = useToast();

  const [search, setSearch] = useState("");
  const [pagination, setPagination] = useState<PaginationState>({ pageIndex: 0, pageSize: 20 });

  const [modalMode, setModalMode] = useState<"closed" | "create" | "edit">("closed");
  const [editingTag, setEditingTag] = useState<CustomerTag | null>(null);
  const [tagName, setTagName] = useState("");
  const [tagColor, setTagColor] = useState("#214f40");
  const [validationError, setValidationError] = useState<string | null>(null);
  const [serverError, setServerError] = useState<unknown>();
  const [pending, setPending] = useState(false);
  const busy = useRef(false);

  // Page is strictly gated by `customers.write` in CustomersModuleLayout / CustomersScreen (GAP-P202-02 = B).
  const tagsQuery = useQuery({
    queryKey: customerTagsKey,
    queryFn: ({ signal }) => api.listTags(signal),
    ...keepListWarm,
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false
  });

  const filteredTags = useMemo(() => {
    const all = tagsQuery.data ?? [];
    const q = search.trim().toLowerCase();
    if (!q) return all;
    return all.filter(
      (tag) =>
        tag.name.toLowerCase().includes(q) ||
        (tag.color ?? "").toLowerCase().includes(q)
    );
  }, [tagsQuery.data, search]);

  const pagedTags = useMemo(() => {
    const start = pagination.pageIndex * pagination.pageSize;
    return filteredTags.slice(start, start + pagination.pageSize);
  }, [filteredTags, pagination]);

  const openCreate = useCallback(() => {
    setModalMode("create");
    setEditingTag(null);
    setTagName("");
    setTagColor("#214f40");
    setValidationError(null);
    setServerError(undefined);
  }, []);

  const openEdit = useCallback((tag: CustomerTag) => {
    setModalMode("edit");
    setEditingTag(tag);
    setTagName(tag.name);
    setTagColor(tag.color ?? "");
    setValidationError(null);
    setServerError(undefined);
  }, []);

  const closeModal = useCallback(() => {
    if (pending) return;
    setModalMode("closed");
    setEditingTag(null);
    setValidationError(null);
    setServerError(undefined);
  }, [pending]);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (busy.current) return;
    setServerError(undefined);
    const check = validateTagForm(tagName, tagColor);
    if (check.error || !check.payload) {
      setValidationError(check.error ?? "Thông tin nhãn chưa hợp lệ.");
      return;
    }
    setValidationError(null);

    if (modalMode === "create") {
      busy.current = true;
      setPending(true);
      try {
        const created = await api.createTag(check.payload);
        setModalMode("closed");
        toast.success("Đã tạo nhãn khách hàng mới", created.name);
        await queries.invalidateQueries({ queryKey: customerTagsKey });
      } catch (error) {
        setServerError(error);
      } finally {
        busy.current = false;
        setPending(false);
      }
      return;
    }

    if (modalMode === "edit" && editingTag) {
      const patch: { name?: string; color?: string | null } = {};
      if (check.payload.name !== editingTag.name) patch.name = check.payload.name;
      if ((check.payload.color ?? null) !== (editingTag.color ?? null)) {
        patch.color = check.payload.color;
      }
      if (Object.keys(patch).length === 0) {
        setModalMode("closed");
        setEditingTag(null);
        toast.info("Chưa có thay đổi nào để lưu");
        return;
      }
      busy.current = true;
      setPending(true);
      try {
        const updated = await api.patchTag(editingTag.id, patch);
        setModalMode("closed");
        setEditingTag(null);
        toast.success("Đã cập nhật nhãn khách hàng", updated.name);
        await queries.invalidateQueries({ queryKey: customersRootKey });
      } catch (error) {
        setServerError(error);
      } finally {
        busy.current = false;
        setPending(false);
      }
    }
  }

  const getRowContextMenu = useCallback(
    (tag: CustomerTag) => {
      const items: RowContextMenuItem[] = [
        {
          id: "copy-tag-name",
          label: "Sao chép tên nhãn",
          copyValue: tag.name,
          copyLabel: "tên nhãn"
        },
        ...(tag.color
          ? [
              {
                id: "copy-tag-color",
                label: "Sao chép mã màu",
                hint: tag.color,
                copyValue: tag.color,
                copyLabel: "mã màu nhãn"
              }
            ]
          : []),
        {
          id: "edit-tag",
          label: "Đổi tên / màu nhãn",
          icon: <Pencil size={14} aria-hidden="true" />,
          onSelect: () => openEdit(tag),
          dividerBefore: true
        }
      ];
      return { title: tag.name, items };
    },
    [openEdit]
  );

  const columns = useMemo<ColumnDef<CustomerTag>[]>(
    () => [
      {
        id: "tag",
        header: "Nhãn khách hàng",
        cell: ({ row: { original: tag } }) => (
          <div className="flex flex-wrap items-center gap-2">
            <CopyableText
              variant="inline-hover"
              value={tag.name}
              label="tên nhãn"
              displayText={<TagChip tag={tag} />}
            />
          </div>
        )
      },
      {
        id: "color",
        header: "Mã màu hiển thị",
        cell: ({ row: { original: tag } }) =>
          tag.color ? (
            <CopyableText
              variant="code-badge"
              size="xs"
              value={tag.color}
              label="mã màu nhãn"
            />
          ) : (
            <span className="text-xs text-[var(--muted)]">Màu mặc định</span>
          )
      },
      {
        id: "actions",
        header: "Thao tác",
        enableHiding: false,
        meta: { align: "right" as const },
        cell: ({ row: { original: tag } }) => (
          <div className="flex items-center justify-end">
            <Button
              variant="outline"
              size="sm"
              aria-label={`Đổi tên / màu nhãn ${tag.name}`}
              onClick={() => openEdit(tag)}
            >
              <Pencil size={13} aria-hidden="true" />
              <span>Đổi tên / màu</span>
            </Button>
          </div>
        )
      }
    ],
    [openEdit]
  );

  const previewColor = isValidHexColor(tagColor.trim()) ? tagColor.trim() : null;

  return (
    <section className="min-w-0 space-y-3" aria-label="Quản lý nhãn khách hàng">
      <DataTable<CustomerTag>
        caption="Danh sách nhãn khách hàng Trà Tâm Giao"
        data={pagedTags}
        columns={columns}
        totalItems={filteredTags.length}
        pagination={pagination}
        onPaginationChange={setPagination}
        loading={tagsQuery.isPending}
        fetching={tagsQuery.isFetching && !tagsQuery.isPending}
        error={tagsQuery.error}
        onRetry={() => void tagsQuery.refetch()}
        onRefresh={() => void tagsQuery.refetch()}
        getRowId={(row) => row.id}
        showRowNumbers={true}
        searchValue={search}
        onSearchChange={(next) => {
          setSearch(next);
          setPagination((prev) => ({ ...prev, pageIndex: 0 }));
        }}
        searchPlaceholder="Tìm theo tên nhãn hoặc mã màu…"
        searchLabel="Tìm nhãn khách hàng"
        toolbarEnd={
          <Button variant="primary" size="sm" onClick={openCreate}>
            <Plus size={14} aria-hidden="true" />
            <span>Thêm nhãn mới</span>
          </Button>
        }
        getRowContextMenu={getRowContextMenu}
        itemUnitLabel="nhãn"
        emptyMessage={
          search.trim()
            ? "Không tìm thấy nhãn nào khớp từ khóa."
            : "Chưa có nhãn nào. Bấm Thêm nhãn mới để tạo nhãn phân nhóm khách hàng."
        }
        renderMobileCard={(tag, meta) => (
          <div className="min-w-0 space-y-2">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 flex-1 space-y-1.5">
                <CopyableText
                  variant="inline-hover"
                  value={tag.name}
                  label="tên nhãn"
                  displayText={<TagChip tag={tag} />}
                />
                <div>
                  {tag.color ? (
                    <CopyableText
                      variant="code-badge"
                      size="xs"
                      value={tag.color}
                      label="mã màu nhãn"
                    />
                  ) : (
                    <span className="text-xs text-[var(--muted)]">Màu mặc định</span>
                  )}
                </div>
              </div>
              {meta.openContextMenu && (
                <RowContextMenuButton
                  ariaLabel={`Tùy chọn nhãn ${tag.name}`}
                  onOpen={meta.openContextMenu}
                />
              )}
            </div>
            <div className="flex justify-end border-t border-[var(--border-soft)] pt-2">
              <Button variant="outline" size="sm" onClick={() => openEdit(tag)}>
                <Pencil size={13} aria-hidden="true" />
                <span>Đổi tên / màu</span>
              </Button>
            </div>
          </div>
        )}
      />

      <Modal
        open={modalMode !== "closed"}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) closeModal();
        }}
        size="md"
        title={modalMode === "create" ? "Tạo nhãn khách hàng mới" : "Đổi tên / màu nhãn"}
        subtitle="Nhãn dùng chung cho toàn bộ hồ sơ khách hàng, bộ lọc danh sách và import khách cũ."
        footer={
          <>
            <Button variant="outline" size="md" disabled={pending} onClick={closeModal}>
              Hủy
            </Button>
            <Button
              type="submit"
              form="customer-tag-form"
              variant="primary"
              size="md"
              disabled={pending}
            >
              {pending && <Loader2 size={14} aria-hidden="true" className="animate-spin" />}
              <span>
                {pending
                  ? "Đang lưu…"
                  : modalMode === "create"
                    ? "Thêm nhãn"
                    : "Lưu thay đổi"}
              </span>
            </Button>
          </>
        }
      >
        <form
          id="customer-tag-form"
          onSubmit={(event) => void handleSubmit(event)}
          noValidate
          className="min-w-0 space-y-4"
        >
          <FormErrorBanner error={serverError} />
          {validationError && (
            <Alert tone="bad" role="alert">
              {validationError}
            </Alert>
          )}

          <FormField id="tag-modal-name" label="Tên nhãn" required>
            <Input
              id="tag-modal-name"
              type="text"
              maxLength={60}
              disabled={pending}
              invalid={Boolean(validationError)}
              value={tagName}
              onChange={(e) => {
                setTagName(e.target.value);
                if (validationError) setValidationError(null);
              }}
              placeholder="Ví dụ: Yêu thích tử sa, Quà biếu Tết…"
            />
          </FormField>

          <FormField
            id="tag-modal-color"
            label="Màu hiển thị (#RRGGBB, tùy chọn)"
            hint="Để trống nếu muốn dùng màu mặc định của hệ thống."
          >
            <Input
              id="tag-modal-color"
              type="text"
              maxLength={7}
              disabled={pending}
              value={tagColor}
              onChange={(e) => {
                setTagColor(e.target.value);
                if (validationError) setValidationError(null);
              }}
              placeholder="#214f40"
            />
          </FormField>

          <div className="space-y-2">
            <p className="text-xs font-medium text-[var(--muted)]">Chọn nhanh màu nhãn</p>
            <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Chọn nhanh màu nhãn">
              {presetTagColors.map((color) => {
                const selected = tagColor.toLowerCase() === color;
                return (
                  <button
                    key={color}
                    type="button"
                    disabled={pending}
                    style={{ backgroundColor: color }}
                    aria-label={`Chọn màu ${color}`}
                    aria-pressed={selected}
                    onClick={() => setTagColor(color)}
                    className={`h-7 w-7 cursor-pointer rounded-full border-2 transition-transform hover:scale-105 ${
                      selected
                        ? "border-[var(--fg)] ring-2 ring-[var(--primary-soft)]"
                        : "border-white shadow-[var(--shadow-xs)]"
                    }`}
                  />
                );
              })}
              <Button
                variant="outline"
                size="sm"
                disabled={pending}
                onClick={() => setTagColor("")}
              >
                Không màu
              </Button>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--canvas)] px-3 py-2.5">
            <span className="text-xs text-[var(--muted)]">Xem trước:</span>
            <TagChip
              tag={{
                name: tagName.trim() || "Nhãn khách hàng",
                color: previewColor
              }}
            />
          </div>
        </form>
      </Modal>
    </section>
  );
}
