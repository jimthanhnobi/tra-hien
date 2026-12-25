"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Printer } from "lucide-react";
import { formatInt } from "../../lib/inventory-forms";
import { MAX_PRINTED_LABELS } from "../../lib/label-sheet";
import { ProductsApi, labelsKey } from "../../lib/products-api";
import type { QrMatrix } from "../../lib/qr-label";
import { countListPages, printQrList } from "../../lib/qr-list-sheet";
import { useAdmin } from "../providers";
import { Button, FormErrorBanner, InlineLoading, Modal, SwitchField } from "../ui/index";
import { LabelNotices, contentOf } from "./product-labels";

const none: readonly string[] = [];

/** Prints the chosen products as an A4 list of QR codes with SKU, name and price. Needs only catalog.read. */
export function ProductQrListDialog({ open, onOpenChange, productIds }: { open: boolean; onOpenChange: (open: boolean) => void; productIds: readonly string[] }) {
  return <Modal open={open} onOpenChange={onOpenChange} title="In danh sách mã QR" size="lg"
    subtitle="Giấy A4, mỗi mã có hình QR, mã sản phẩm, tên và giá. Dùng để quét tra nhanh hoặc cắt ra dán.">
    {open && <QrListPrinter productIds={productIds} />}
  </Modal>;
}

function QrListPrinter({ productIds }: { productIds: readonly string[] }) {
  const { api } = useAdmin();
  const sheet = useQuery({
    queryKey: labelsKey(productIds, none),
    queryFn: ({ signal }) => new ProductsApi(api).labels({ productIds }, signal),
    refetchOnWindowFocus: false
  });
  const [matrix, setMatrix] = useState<{ of: (url: string) => QrMatrix }>();
  const [drawFailed, setDrawFailed] = useState(false);
  const [showPrice, setShowPrice] = useState(true);
  const [progress, setProgress] = useState<{ done: number; total: number }>();
  const [problem, setProblem] = useState("");
  const printing = useRef<AbortController>(null);

  useEffect(() => {
    let active = true;
    import("qrcode").then(({ default: qrcode }) => { if (active) setMatrix({ of: url => qrcode.create(url, { errorCorrectionLevel: "M" }).modules }); },
      () => { if (active) setDrawFailed(true); });
    // Closing the dialog stops the drawing.
    return () => { active = false; printing.current?.abort(); };
  }, []);

  const labels = useMemo(() => sheet.data?.labels ?? [], [sheet.data]);
  const codes = useMemo(() => labels.map(row => contentOf(row, showPrice)), [labels, showPrice]);

  async function print() {
    if (!matrix || progress) return;
    const controller = new AbortController();
    printing.current = controller;
    setProblem("");
    setProgress({ done: 0, total: codes.length });
    try {
      const outcome = await printQrList(matrix.of, codes, { signal: controller.signal, onProgress: (done, total) => setProgress({ done, total }) });
      if (outcome === "blocked") setProblem("Trình duyệt đã chặn cửa sổ in. Hãy cho phép trang này mở cửa sổ mới rồi bấm In lại.");
    } catch {
      setProblem("Không vẽ được danh sách. Hãy thử lại.");
    } finally {
      setProgress(undefined);
    }
  }

  if (sheet.isPending) return <InlineLoading label="Đang tải danh sách mã QR…" />;
  if (sheet.isError) return <><FormErrorBanner error={sheet.error} />
    <Button type="button" variant="outline" onClick={() => void sheet.refetch()}>Tải lại</Button></>;
  if (!labels.length) return <p>Các sản phẩm đã chọn chưa có phân loại đang bán để in mã QR.</p>;
  if (drawFailed) return <p role="alert">Không tải được phần vẽ mã QR. Hãy đóng hộp này rồi mở lại.</p>;

  const tooMany = codes.length > MAX_PRINTED_LABELS;
  return <div className="space-y-4">
    <LabelNotices sheet={sheet.data} />
    {labels.some(row => row.priceVnd != null) && <SwitchField id="qr-list-price" label="In giá niêm yết" checked={showPrice} disabled={progress !== undefined} onChange={setShowPrice} />}
    {problem && <p role="alert" className="text-xs text-[var(--bad-fg)]">{problem}</p>}
    <p aria-live="polite" className="text-[13px] text-[var(--muted)]">
      {progress ? `Đang vẽ mã ${formatInt(progress.done)}/${formatInt(progress.total)}…`
        : tooMany ? `${formatInt(codes.length)} mã là quá nhiều cho một lần. Mỗi lần in tối đa ${formatInt(MAX_PRINTED_LABELS)} mã, hãy chọn bớt lại.`
          : `Sẽ in ${formatInt(codes.length)} mã trên ${formatInt(countListPages(codes.length))} tờ A4. Muốn lưu thành file PDF thì chọn máy in “Lưu dưới dạng PDF”.`}
    </p>
    {progress
      ? <Button type="button" variant="outline" onClick={() => printing.current?.abort()}>Hủy in</Button>
      : <Button type="button" variant="primary" disabled={!matrix || tooMany} onClick={() => void print()}>
        <Printer size={16} aria-hidden="true" /> In danh sách
      </Button>}
  </div>;
}
