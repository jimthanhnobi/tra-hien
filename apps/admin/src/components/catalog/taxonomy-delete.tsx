"use client";

import { useMemo, useState, type ReactNode } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { CatalogApi, type CatalogRow, type DeletableResource } from "../../lib/catalog-api";
import { categoryPath } from "../../lib/catalog-forms";
import { useAdmin, useSession } from "../providers";
import {
  Alert,
  Button,
  ConfirmDialog,
  FormErrorBanner,
  FormField,
  InlineLoading,
  Input,
  Modal,
  Select
} from "../ui/index";

const count = new Intl.NumberFormat("vi-VN");

export interface DeletedTaxonomy {
  readonly name: string;
  readonly movedProducts: number;
  readonly redirectTo: string | null;
}

/**
 * Deletes a category, material or artisan (BR-CAT-06). Nothing uses it: one confirmation.
 * A category that still holds products: owner only, in three steps, and the products move first.
 */
export function TaxonomyDeleteDialog({ resource, singular, row, tree, onClose, onDeleted }: {
  resource: DeletableResource;
  singular: string;
  row: CatalogRow;
  tree?: readonly CatalogRow[];
  onClose: () => void;
  onDeleted: (result: DeletedTaxonomy) => void;
}) {
  const runtime = useAdmin();
  const session = useSession();
  const api = useMemo(() => new CatalogApi(runtime.api), [runtime.api]);
  const isOwner = session.data?.user.roles.includes("owner") ?? false;
  const [step, setStep] = useState<1 | 2>(1);
  const [replacementId, setReplacementId] = useState("");
  const [typedName, setTypedName] = useState("");
  const [finalOpen, setFinalOpen] = useState(false);

  const usage = useQuery({
    queryKey: ["catalog", resource, row.id, "usage"],
    queryFn: ({ signal }) => api.usage(resource, row.id, signal),
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false
  });
  const remove = useMutation({
    mutationFn: () =>
      api.remove(resource, row.id, {
        rowVersion: usage.data!.rowVersion,
        ...(products > 0 && { confirmName: typedName.trim(), ...(replacementId && { replacementId }) })
      }),
    onSuccess: (result) =>
      onDeleted({ name: result.name, movedProducts: Number(result.movedProducts), redirectTo: result.redirectTo }),
    onError: () => {
      // The counts or the version may have changed meanwhile, so start again from fresh numbers.
      setFinalOpen(false);
      setTypedName("");
      setStep(1);
      void usage.refetch();
    }
  });

  const data = usage.data;
  const products = Number(data?.usage.productCount ?? 0);
  const active = Number(data?.usage.activeProductCount ?? 0);
  const primary = Number(data?.usage.primaryProductCount ?? 0);
  const articles = Number(data?.usage.articleCount ?? 0);
  const name = data?.name ?? row.name;
  const replacements = useMemo(
    () =>
      (tree ?? [])
        .filter((item) => item.id !== row.id && (active === 0 || item.status === "visible"))
        .map((item) => ({ value: item.id, label: categoryPath(item, [...(tree ?? [])]) })),
    [tree, row.id, active]
  );
  const target = replacements.find((item) => item.value === replacementId)?.label;
  const title = `Xóa ${singular} “${row.name}”`;
  const close = (open: boolean) => {
    if (!open && !remove.isPending) onClose();
  };

  if (data && !data.blockedBy && products === 0) {
    return (
      <ConfirmDialog
        open
        onOpenChange={close}
        title={`Xóa ${singular} “${name}”?`}
        description={
          <>
            {remove.isError && <FormErrorBanner error={remove.error} className="mb-3" />}
            Không có sản phẩm nào dùng {singular} này. Xóa xong không lấy lại được.
            {articles > 0 && ` ${count.format(articles)} bài viết đang gắn mục này sẽ được gỡ liên kết, nội dung bài giữ nguyên.`}
            {row.firstPublishedAt && " Khách hoặc Google mở đường dẫn cũ sẽ được chuyển sang trang phù hợp."}
          </>
        }
        confirmLabel={remove.isPending ? "Đang xóa…" : "Xóa hẳn"}
        tone="danger"
        busy={remove.isPending}
        onConfirm={() => remove.mutate()}
      />
    );
  }

  let body: ReactNode;
  let footer: ReactNode = <Button variant="outline" onClick={onClose}>Đóng</Button>;
  if (usage.isError) {
    body = <FormErrorBanner error={usage.error} onReload={() => void usage.refetch()} reloadLabel="Thử lại" />;
  } else if (!data) {
    body = <InlineLoading label="Đang đếm sản phẩm và danh mục con…" />;
  } else if (data.blockedBy) {
    const children = Number(data.usage.childCount);
    body = (
      <Alert tone="warn" title="Chưa xóa được">
        {data.blockedBy === "has_children"
          ? `Còn ${count.format(children)} danh mục con ở bên trong. Xóa hoặc chuyển các danh mục con sang nơi khác trước, rồi quay lại xóa mục này.`
          : data.blockedBy === "used_by_landing_page"
            ? "Một trang chủ đề đang dùng mục này để lọc sản phẩm. Sửa trang chủ đề đó trước (Nội dung & SEO, mục Trang chủ đề)."
            : `Còn ${count.format(products)} sản phẩm đang dùng ${singular} này. Đổi ${singular} của các sản phẩm đó trước. Nếu chỉ muốn khách không thấy nữa, chuyển mục này sang trạng thái Lưu trữ.`}
      </Alert>
    );
  } else if (!isOwner) {
    body = (
      <Alert tone="warn" title="Chỉ chủ shop mới xóa được">
        Danh mục còn {count.format(products)} sản phẩm. Nhờ tài khoản chủ shop thực hiện, hoặc chuyển hết sản phẩm sang danh mục khác trước.
      </Alert>
    );
  } else if (step === 1) {
    body = (
      <div className="space-y-4">
        <Alert tone="bad" title={`Danh mục này còn ${count.format(products)} sản phẩm`}>
          {active > 0 && `${count.format(active)} sản phẩm đang bán. `}
          Sản phẩm không bị xóa, chỉ chuyển sang danh mục được chọn bên dưới.
        </Alert>
        <FormField id="replacementId" label="Chuyển sản phẩm sang danh mục" required={primary > 0}
          hint={active > 0 ? "Chỉ hiện các danh mục khách đang nhìn thấy, vì có sản phẩm đang bán." : undefined}>
          <Select id="replacementId" ariaLabel="Chuyển sản phẩm sang danh mục" searchable value={replacementId}
            placeholder="Chọn danh mục nhận sản phẩm" options={replacements} onValueChange={setReplacementId} />
        </FormField>
      </div>
    );
    footer = (
      <>
        <Button variant="outline" onClick={onClose}>Không xóa nữa</Button>
        <Button variant="danger" disabled={primary > 0 && !replacementId} onClick={() => setStep(2)}>Tiếp tục</Button>
      </>
    );
  } else {
    const matches = typedName.trim() === name.trim();
    body = (
      <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); if (matches) setFinalOpen(true); }}>
        <p className="text-[13.5px] leading-relaxed text-[var(--fg-2)]">
          Để chắc chắn không xóa nhầm, gõ lại đúng tên danh mục: <strong className="text-[var(--fg)]">{name}</strong>
        </p>
        <FormField id="confirmName" label="Tên danh mục cần xóa" required>
          <Input id="confirmName" autoComplete="off" autoFocus value={typedName} onChange={(event) => setTypedName(event.target.value)} />
        </FormField>
      </form>
    );
    footer = (
      <>
        <Button variant="outline" onClick={() => setStep(1)}>Quay lại</Button>
        <Button variant="danger" disabled={!matches} onClick={() => setFinalOpen(true)}>Tiếp tục xóa</Button>
      </>
    );
  }

  const guarded = data && !data.blockedBy && isOwner && products > 0;
  return (
    <>
      <Modal open onOpenChange={close} title={title} subtitle={guarded ? `Bước ${step} trên 3` : undefined} footer={footer}>
        <div className="space-y-4">
          {remove.isError && <FormErrorBanner error={remove.error} />}
          {body}
        </div>
      </Modal>
      <ConfirmDialog
        open={finalOpen}
        onOpenChange={setFinalOpen}
        title="Bước 3 trên 3: xóa hẳn danh mục?"
        description={
          <ul className="list-disc space-y-1 pl-4">
            <li>Xóa danh mục <strong>{name}</strong>, không lấy lại được.</li>
            <li>{target ? <>Chuyển {count.format(products)} sản phẩm sang <strong>{target}</strong>.</> : `Gỡ danh mục này khỏi ${count.format(products)} sản phẩm.`}</li>
            {articles > 0 && <li>{target ? `Chuyển liên kết của ${count.format(articles)} bài viết sang danh mục mới.` : `Gỡ liên kết danh mục này khỏi ${count.format(articles)} bài viết, nội dung bài giữ nguyên.`}</li>}
            {row.firstPublishedAt && <li>Đường dẫn cũ tự chuyển sang trang mới, không bị lỗi 404.</li>}
          </ul>
        }
        confirmLabel={remove.isPending ? "Đang xóa…" : "Tôi chắc chắn, xóa"}
        tone="danger"
        busy={remove.isPending}
        onConfirm={() => remove.mutate()}
      />
    </>
  );
}
