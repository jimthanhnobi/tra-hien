"use client";

import { memo, useMemo, useState } from "react";
import Link from "next/link";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  BookOpen,
  ChevronDown,
  ChevronUp,
  Loader2,
  PackagePlus,
  RefreshCw,
  ShieldCheck
} from "lucide-react";
import {
  InventoryApi,
  cacheVariantLabels,
  inventoryAlertsKey,
  toVariantLabel
} from "../../lib/inventory-api";
import {
  formatInt,
  formatSignedDelta,
  formatVnDateTime,
  shortVariantId
} from "../../lib/inventory-forms";
import { keepListWarm } from "../../lib/query-cache";
import { useAdmin } from "../providers";
import {
  Alert,
  Badge,
  Button,
  CopyableText,
  FormErrorBanner,
  PanelLoading,
  RowContextMenu,
  RowContextMenuButton,
  SectionCard,
  buttonClassName,
  useRowContextMenu,
  type RowContextMenuItem
} from "../ui/index";

interface AlertMenuTarget {
  readonly kind: "mismatch" | "low-stock";
  readonly variantId: string;
  readonly sku: string;
  readonly productName: string;
  readonly variantName?: string | null;
}

export const AlertsPanel = memo(function AlertsPanel() {
  const { api: admin, queries } = useAdmin();
  const api = useMemo(() => new InventoryApi(admin), [admin]);
  const [userExpanded, setUserExpanded] = useState<boolean | null>(null);
  const contextMenu = useRowContextMenu<AlertMenuTarget>();

  const query = useQuery({
    queryKey: [...inventoryAlertsKey, 50],
    ...keepListWarm,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) => {
      const data = await api.alerts(50, signal);
      if (!signal.aborted) {
        cacheVariantLabels(queries, [
          ...data.lowStockItems.map(toVariantLabel),
          ...data.mismatches.map(toVariantLabel)
        ]);
      }
      return data;
    }
  });

  const data = query.data;
  const lowStockTotal = Number(data?.lowStockTotal ?? 0);
  const mismatchTotal = Number(data?.mismatchTotal ?? 0);
  const deadOutboxCount = Number(data?.deadAlertOutboxCount ?? 0);
  const hasCritical = mismatchTotal > 0 || deadOutboxCount > 0;
  const hasItems = Boolean(
    data && (data.lowStockItems.length > 0 || data.mismatches.length > 0)
  );
  const expanded = userExpanded ?? hasCritical;
  const showBody = Boolean(data && (deadOutboxCount > 0 || (expanded && hasItems)));

  const activeContextMenu = useMemo(() => {
    const target = contextMenu.state?.payload;
    if (!target) return null;
    const fullName = target.variantName
      ? `${target.productName} · ${target.variantName}`
      : target.productName;
    const items: RowContextMenuItem[] = [
      {
        id: "copy-sku",
        label: "Sao chép SKU",
        hint: target.sku,
        copyValue: target.sku,
        copyLabel: "SKU"
      },
      {
        id: "copy-product-name",
        label: "Sao chép tên sản phẩm",
        copyValue: target.productName,
        copyLabel: "tên sản phẩm"
      },
      ...(target.variantName
        ? [
            {
              id: "copy-variant-name",
              label: "Sao chép tên biến thể",
              copyValue: fullName,
              copyLabel: "tên biến thể"
            }
          ]
        : []),
      {
        id: "copy-variant-id",
        label: "Sao chép mã biến thể",
        hint: shortVariantId(target.variantId),
        copyValue: target.variantId,
        copyLabel: "mã biến thể"
      },
      {
        id: "open-movements",
        label: "Xem sổ kho",
        href: `/inventory/${target.variantId}/movements`,
        icon: <BookOpen size={14} aria-hidden="true" className="opacity-70" />,
        dividerBefore: true
      },
      ...(target.kind === "low-stock"
        ? [
            {
              id: "create-receipt",
              label: "Nhập thêm hàng",
              href: `/inventory/receipts/new?variantId=${target.variantId}`,
              icon: <PackagePlus size={14} aria-hidden="true" className="opacity-70" />
            }
          ]
        : [])
    ];
    return { title: target.sku, items };
  }, [contextMenu.state]);

  return (
    <SectionCard aria-labelledby="inventory-alerts-heading" className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2.5 px-4 py-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-2">
            {hasCritical ? (
              <AlertTriangle
                size={16}
                aria-hidden="true"
                className="shrink-0 text-[var(--bad-fg)]"
              />
            ) : lowStockTotal > 0 ? (
              <AlertTriangle
                size={16}
                aria-hidden="true"
                className="shrink-0 text-[var(--warn-fg)]"
              />
            ) : (
              <ShieldCheck
                size={16}
                aria-hidden="true"
                className="shrink-0 text-[var(--ok-fg)]"
              />
            )}
            <h2
              id="inventory-alerts-heading"
              className="text-[14px] font-semibold text-[var(--fg)]"
            >
              Cảnh báo kho
            </h2>
          </div>

          {data && (
            <>
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge
                  tone={lowStockTotal > 0 ? "warn" : "ok"}
                  showDot={lowStockTotal > 0}
                >
                  Tồn thấp: {formatInt(lowStockTotal)}
                </Badge>
                <Badge
                  tone={mismatchTotal > 0 ? "bad" : "ok"}
                  showDot={mismatchTotal > 0}
                >
                  Lệch sổ kho: {formatInt(mismatchTotal)}
                </Badge>
                {deadOutboxCount > 0 && (
                  <Badge tone="bad" showDot>
                    Lỗi hàng đợi: {formatInt(deadOutboxCount)}
                  </Badge>
                )}
              </div>

              <span className="text-xs text-[var(--muted)] tabular-nums">
                Kiểm tra lúc {formatVnDateTime(data.checkedAt)}
              </span>
            </>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <Button
            variant="outline"
            size="sm"
            aria-label="Làm mới cảnh báo"
            title="Làm mới cảnh báo kho"
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
          >
            {query.isFetching ? (
              <Loader2
                size={13}
                aria-hidden="true"
                className="animate-spin text-[var(--primary)]"
              />
            ) : (
              <RefreshCw size={13} aria-hidden="true" />
            )}
            <span className="hidden sm:inline">Làm mới</span>
          </Button>

          {hasItems && (
            <Button
              variant="ghost"
              size="sm"
              aria-expanded={expanded}
              onClick={() => setUserExpanded(!expanded)}
            >
              <span>{expanded ? "Thu gọn" : "Xem chi tiết"}</span>
              {expanded ? (
                <ChevronUp size={14} aria-hidden="true" />
              ) : (
                <ChevronDown size={14} aria-hidden="true" />
              )}
            </Button>
          )}
        </div>
      </div>

      {query.isPending && !data ? (
        <div className="border-t border-[var(--border-soft)] px-4">
          <PanelLoading label="Đang tải cảnh báo kho…" rows={2} />
        </div>
      ) : query.isError ? (
        <div className="border-t border-[var(--border-soft)] p-4">
          <FormErrorBanner
            error={query.error}
            onReload={() => void query.refetch()}
            reloadLabel="Thử tải lại"
          />
        </div>
      ) : showBody && data ? (
        <div className="space-y-4 border-t border-[var(--border-soft)] px-4 py-3.5">
          {deadOutboxCount > 0 && (
            <Alert tone="bad" role="alert">
              <p>
                Có {formatInt(deadOutboxCount)} thông điệp cảnh báo kho trong hàng đợi gặp lỗi xử lý (dead outbox).
                Cần kiểm tra vận hành để tránh bỏ sót cảnh báo tồn thấp.
              </p>
            </Alert>
          )}

          {expanded && data.mismatches.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--bad-fg)]">
                Lệch đối soát sổ kho ({formatInt(mismatchTotal)})
              </h3>

              <div className="hidden max-h-[300px] overflow-auto rounded-[var(--radius)] border border-[var(--bad)]/35 md:block">
                <table className="w-full border-collapse text-left text-sm">
                  <caption className="sr-only">
                    Danh sách biến thể lệch đối soát sổ kho ({formatInt(mismatchTotal)})
                  </caption>
                  <thead>
                    <tr className="h-9 border-b border-[var(--bad)]/25 bg-[var(--bad-bg)]/45">
                      <th
                        scope="col"
                        className="w-12 py-2 pl-3 pr-2 text-center text-[12px] font-medium text-[var(--fg)]"
                      >
                        STT
                      </th>
                      <th
                        scope="col"
                        className="px-2.5 py-2 text-[12px] font-medium text-[var(--fg)]"
                      >
                        Biến thể
                      </th>
                      <th
                        scope="col"
                        className="whitespace-nowrap px-2.5 py-2 text-right text-[12px] font-medium text-[var(--fg)]"
                      >
                        Tồn hiện tại
                      </th>
                      <th
                        scope="col"
                        className="whitespace-nowrap px-2.5 py-2 text-right text-[12px] font-medium text-[var(--fg)]"
                      >
                        Sổ kho
                      </th>
                      <th
                        scope="col"
                        className="whitespace-nowrap px-2.5 py-2 text-right text-[12px] font-medium text-[var(--fg)]"
                      >
                        Chênh lệch
                      </th>
                      <th
                        scope="col"
                        className="whitespace-nowrap py-2 pl-2.5 pr-3 text-right text-[12px] font-medium text-[var(--fg)]"
                      >
                        Thao tác
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.mismatches.map((item, idx) => {
                      const fullName = item.variantName
                        ? `${item.productName} · ${item.variantName}`
                        : item.productName;
                      const menuTarget: AlertMenuTarget = {
                        kind: "mismatch",
                        variantId: item.variantId,
                        sku: item.sku,
                        productName: item.productName,
                        variantName: item.variantName
                      };
                      return (
                        <tr
                          key={item.variantId}
                          onContextMenu={(event) =>
                            contextMenu.handleContextMenu(event, menuTarget)
                          }
                          className="group/row border-b border-[var(--border-soft)] bg-[var(--bad-bg)]/20 last:border-b-0 transition-colors hover:bg-[var(--bad-bg)]/35"
                        >
                          <td className="w-12 py-2.5 pl-3 pr-2 text-center align-middle text-[12.5px] font-medium tabular-nums text-[var(--muted)]">
                            {idx + 1}
                          </td>
                          <td className="px-2.5 py-2.5 align-middle">
                            <div className="min-w-[180px] space-y-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <CopyableText
                                  variant="code-badge"
                                  size="xs"
                                  value={item.sku}
                                  label="SKU"
                                />
                                {!item.hasStockLevel && (
                                  <Badge tone="bad">Thiếu dòng tồn kho</Badge>
                                )}
                              </div>
                              <div className="min-w-0">
                                <CopyableText
                                  variant="inline-hover"
                                  value={fullName}
                                  label={item.variantName ? "tên biến thể" : "tên sản phẩm"}
                                  textClassName="text-[13px] text-[var(--fg-2)]"
                                  displayText={
                                    <>
                                      <span className="font-medium text-[var(--fg)]">
                                        {item.productName}
                                      </span>
                                      {item.variantName ? (
                                        <span className="text-[var(--muted)]">
                                          {" "}
                                          · {item.variantName}
                                        </span>
                                      ) : null}
                                    </>
                                  }
                                />
                              </div>
                            </div>
                          </td>
                          <td className="whitespace-nowrap px-2.5 py-2.5 text-right align-middle text-[13px] font-medium tabular-nums text-[var(--fg)]">
                            {formatInt(item.onHand)}
                          </td>
                          <td className="whitespace-nowrap px-2.5 py-2.5 text-right align-middle text-[13px] tabular-nums text-[var(--fg-2)]">
                            {formatInt(item.ledgerQuantity)}
                          </td>
                          <td className="whitespace-nowrap px-2.5 py-2.5 text-right align-middle">
                            <Badge tone="bad" className="tabular-nums">
                              {formatSignedDelta(item.delta)}
                            </Badge>
                          </td>
                          <td className="whitespace-nowrap py-2.5 pl-2.5 pr-3 text-right align-middle">
                            <Link
                              href={`/inventory/${item.variantId}/movements`}
                              className={buttonClassName({ variant: "outline", size: "sm" })}
                            >
                              Xem sổ kho
                            </Link>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <ul className="m-0 max-h-[280px] list-none space-y-2 overflow-y-auto p-0 pr-1 md:hidden">
                {data.mismatches.map((item, idx) => {
                  const fullName = item.variantName
                    ? `${item.productName} · ${item.variantName}`
                    : item.productName;
                  const menuTarget: AlertMenuTarget = {
                    kind: "mismatch",
                    variantId: item.variantId,
                    sku: item.sku,
                    productName: item.productName,
                    variantName: item.variantName
                  };
                  return (
                    <li
                      key={item.variantId}
                      onContextMenu={(event) =>
                        contextMenu.handleContextMenu(event, menuTarget)
                      }
                      className="space-y-2 rounded-[var(--radius)] border border-[var(--bad)]/35 bg-[var(--bad-bg)]/35 px-3 py-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              data-mobile-row-number={idx + 1}
                              className="inline-flex items-center rounded-[5px] border border-[var(--border-soft)] bg-[var(--bg)] px-1.5 py-0.5 font-mono text-[11px] font-medium leading-4 tabular-nums text-[var(--muted)]"
                            >
                              #{idx + 1}
                            </span>
                            <CopyableText
                              variant="code-badge"
                              size="xs"
                              value={item.sku}
                              label="SKU"
                            />
                            <Badge tone="bad" className="tabular-nums">
                              Chênh lệch {formatSignedDelta(item.delta)}
                            </Badge>
                            {!item.hasStockLevel && (
                              <Badge tone="bad">Thiếu dòng tồn kho</Badge>
                            )}
                          </div>
                          <div className="min-w-0">
                            <CopyableText
                              variant="inline-hover"
                              value={fullName}
                              label={item.variantName ? "tên biến thể" : "tên sản phẩm"}
                              textClassName="text-[13px] font-medium text-[var(--fg)]"
                              displayText={
                                <>
                                  <span>{item.productName}</span>
                                  {item.variantName ? (
                                    <span className="font-normal text-[var(--muted)]">
                                      {" "}
                                      · {item.variantName}
                                    </span>
                                  ) : null}
                                </>
                              }
                            />
                          </div>
                        </div>
                        <RowContextMenuButton
                          ariaLabel={`Tùy chọn sao chép cho ${item.sku}`}
                          onOpen={(anchor) => contextMenu.openAtElement(anchor, menuTarget)}
                        />
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-xs text-[var(--muted)] tabular-nums">
                          Tồn hiện tại:{" "}
                          <strong className="font-semibold text-[var(--fg)]">
                            {formatInt(item.onHand)}
                          </strong>{" "}
                          · Sổ kho:{" "}
                          <strong className="font-semibold text-[var(--fg)]">
                            {formatInt(item.ledgerQuantity)}
                          </strong>
                        </p>
                        <Link
                          href={`/inventory/${item.variantId}/movements`}
                          className={buttonClassName({ variant: "outline", size: "sm" })}
                        >
                          Xem sổ kho
                        </Link>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {expanded && data.lowStockItems.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--warn-fg)]">
                Tồn thấp ({formatInt(lowStockTotal)})
              </h3>

              <div className="hidden max-h-[300px] overflow-auto rounded-[var(--radius)] border border-[var(--border)] md:block">
                <table className="w-full border-collapse text-left text-sm">
                  <caption className="sr-only">
                    Danh sách biến thể tồn thấp ({formatInt(lowStockTotal)})
                  </caption>
                  <thead>
                    <tr className="h-9 border-b border-[var(--border)] bg-[var(--head)]">
                      <th
                        scope="col"
                        className="w-12 py-2 pl-3 pr-2 text-center text-[12px] font-medium text-[var(--fg)]"
                      >
                        STT
                      </th>
                      <th
                        scope="col"
                        className="px-2.5 py-2 text-[12px] font-medium text-[var(--fg)]"
                      >
                        Biến thể
                      </th>
                      <th
                        scope="col"
                        className="whitespace-nowrap px-2.5 py-2 text-right text-[12px] font-medium text-[var(--fg)]"
                      >
                        Khả dụng / Ngưỡng
                      </th>
                      <th
                        scope="col"
                        className="whitespace-nowrap px-2.5 py-2 text-right text-[12px] font-medium text-[var(--fg)]"
                      >
                        Tồn / Đang giữ
                      </th>
                      <th
                        scope="col"
                        className="whitespace-nowrap py-2 pl-2.5 pr-3 text-right text-[12px] font-medium text-[var(--fg)]"
                      >
                        Thao tác
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.lowStockItems.map((item, idx) => {
                      const fullName = item.variantName
                        ? `${item.productName} · ${item.variantName}`
                        : item.productName;
                      const menuTarget: AlertMenuTarget = {
                        kind: "low-stock",
                        variantId: item.variantId,
                        sku: item.sku,
                        productName: item.productName,
                        variantName: item.variantName
                      };
                      return (
                        <tr
                          key={item.variantId}
                          onContextMenu={(event) =>
                            contextMenu.handleContextMenu(event, menuTarget)
                          }
                          className="group/row border-b border-[var(--border-soft)] bg-[var(--bg)] last:border-b-0 transition-colors hover:bg-[var(--canvas)]"
                        >
                          <td className="w-12 py-2.5 pl-3 pr-2 text-center align-middle text-[12.5px] font-medium tabular-nums text-[var(--muted)]">
                            {idx + 1}
                          </td>
                          <td className="px-2.5 py-2.5 align-middle">
                            <div className="min-w-[180px] space-y-1">
                              <div>
                                <CopyableText
                                  variant="code-badge"
                                  size="xs"
                                  value={item.sku}
                                  label="SKU"
                                />
                              </div>
                              <div className="min-w-0">
                                <CopyableText
                                  variant="inline-hover"
                                  value={fullName}
                                  label={item.variantName ? "tên biến thể" : "tên sản phẩm"}
                                  textClassName="text-[13px] text-[var(--fg-2)]"
                                  displayText={
                                    <>
                                      <span className="font-medium text-[var(--fg)]">
                                        {item.productName}
                                      </span>
                                      {item.variantName ? (
                                        <span className="text-[var(--muted)]">
                                          {" "}
                                          · {item.variantName}
                                        </span>
                                      ) : null}
                                    </>
                                  }
                                />
                              </div>
                            </div>
                          </td>
                          <td className="whitespace-nowrap px-2.5 py-2.5 text-right align-middle text-[13px] tabular-nums">
                            <strong className="font-semibold text-[var(--warn-fg)]">
                              {formatInt(item.available)}
                            </strong>{" "}
                            <span className="text-[var(--muted)]">
                              / {formatInt(item.lowStockThreshold)}
                            </span>
                          </td>
                          <td className="whitespace-nowrap px-2.5 py-2.5 text-right align-middle text-[13px] tabular-nums text-[var(--muted)]">
                            <strong className="font-medium text-[var(--fg)]">
                              {formatInt(item.onHand)}
                            </strong>{" "}
                            / {formatInt(item.reserved)}
                          </td>
                          <td className="whitespace-nowrap py-2.5 pl-2.5 pr-3 text-right align-middle">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              <Link
                                href={`/inventory/${item.variantId}/movements`}
                                className={buttonClassName({ variant: "outline", size: "sm" })}
                              >
                                Sổ kho
                              </Link>
                              <Link
                                href={`/inventory/receipts/new?variantId=${item.variantId}`}
                                className={buttonClassName({ variant: "outline", size: "sm" })}
                              >
                                Nhập thêm
                              </Link>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <ul className="m-0 max-h-[280px] list-none space-y-2 overflow-y-auto p-0 pr-1 md:hidden">
                {data.lowStockItems.map((item, idx) => {
                  const fullName = item.variantName
                    ? `${item.productName} · ${item.variantName}`
                    : item.productName;
                  const menuTarget: AlertMenuTarget = {
                    kind: "low-stock",
                    variantId: item.variantId,
                    sku: item.sku,
                    productName: item.productName,
                    variantName: item.variantName
                  };
                  return (
                    <li
                      key={item.variantId}
                      onContextMenu={(event) =>
                        contextMenu.handleContextMenu(event, menuTarget)
                      }
                      className="space-y-2 rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--canvas)]/70 px-3 py-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              data-mobile-row-number={idx + 1}
                              className="inline-flex items-center rounded-[5px] border border-[var(--border-soft)] bg-[var(--bg)] px-1.5 py-0.5 font-mono text-[11px] font-medium leading-4 tabular-nums text-[var(--muted)]"
                            >
                              #{idx + 1}
                            </span>
                            <CopyableText
                              variant="code-badge"
                              size="xs"
                              value={item.sku}
                              label="SKU"
                            />
                          </div>
                          <div className="min-w-0">
                            <CopyableText
                              variant="inline-hover"
                              value={fullName}
                              label={item.variantName ? "tên biến thể" : "tên sản phẩm"}
                              textClassName="text-[13px] font-medium text-[var(--fg)]"
                              displayText={
                                <>
                                  <span>{item.productName}</span>
                                  {item.variantName ? (
                                    <span className="font-normal text-[var(--muted)]">
                                      {" "}
                                      · {item.variantName}
                                    </span>
                                  ) : null}
                                </>
                              }
                            />
                          </div>
                        </div>
                        <RowContextMenuButton
                          ariaLabel={`Tùy chọn sao chép cho ${item.sku}`}
                          onOpen={(anchor) => contextMenu.openAtElement(anchor, menuTarget)}
                        />
                      </div>

                      <p className="text-xs text-[var(--muted)] tabular-nums">
                        Khả dụng / Ngưỡng:{" "}
                        <strong className="font-semibold text-[var(--warn-fg)]">
                          {formatInt(item.available)}
                        </strong>{" "}
                        / {formatInt(item.lowStockThreshold)} · Tồn:{" "}
                        <strong className="font-semibold text-[var(--fg)]">
                          {formatInt(item.onHand)}
                        </strong>{" "}
                        · Đang giữ:{" "}
                        <strong className="font-semibold text-[var(--fg)]">
                          {formatInt(item.reserved)}
                        </strong>
                      </p>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <Link
                          href={`/inventory/${item.variantId}/movements`}
                          className={buttonClassName({ variant: "outline", size: "sm" })}
                        >
                          Sổ kho
                        </Link>
                        <Link
                          href={`/inventory/receipts/new?variantId=${item.variantId}`}
                          className={buttonClassName({ variant: "outline", size: "sm" })}
                        >
                          Nhập thêm
                        </Link>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>
      ) : null}

      <RowContextMenu
        open={Boolean(contextMenu.state && activeContextMenu)}
        position={contextMenu.state?.position ?? null}
        title={activeContextMenu?.title}
        items={activeContextMenu?.items ?? []}
        onClose={contextMenu.close}
      />
    </SectionCard>
  );
});
