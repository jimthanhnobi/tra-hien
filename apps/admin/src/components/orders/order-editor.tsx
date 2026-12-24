"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Plus, RefreshCw, Search, Trash2, UserCheck, X } from "lucide-react";
import {
  AdministrativeGeoClient,
  adminGeoProvincesKey,
  adminGeoWardsKey,
  selectWardsForProvince
} from "../../lib/administrative-geo";
import {
  OrdersApi,
  ordersKey,
  type Order,
  type OrderSchemas
} from "../../lib/orders-api";
import {
  invalidField,
  notSellableReason,
  optionalInteger,
  readInteger,
  readText,
  vnd
} from "../../lib/orders-forms";
import { useAdmin } from "../providers";
import {
  Button,
  CopyableText,
  FormField,
  Input,
  type SelectOption
} from "../ui/index";
import { Field, OrderError, OrderLoad, SelectField } from "./order-ui";

export type DraftLine = {
  variantId: string;
  sku: string;
  name: string;
  price: number;
  quantity: string;
  override: string;
  reason: string;
  unique?: boolean;
  /** Nguồn giá đã chốt trên đơn; bỏ trống khi dòng vừa được thêm từ danh mục. */
  agreed?: "price" | "override";
};

export function useDebouncedTerm(value: string) {
  const [term, setTerm] = useState("");
  useEffect(() => {
    const trimmed = value.trim();
    const timeout = window.setTimeout(
      () => setTerm(trimmed),
      trimmed ? 450 : 0
    );
    return () => window.clearTimeout(timeout);
  }, [value]);
  return term;
}

export function orderLineDrafts(order: Order): DraftLine[] {
  return order.lines.map(line => ({
    variantId: line.variantId,
    sku: line.sku,
    name: line.variantName
      ? line.productName + " · " + line.variantName
      : line.productName,
    price: line.unitPriceVnd,
    quantity: String(line.quantity),
    override:
      line.priceSource === "override" || line.priceOverrideReason
        ? String(line.unitPriceVnd)
        : "",
    reason: line.priceOverrideReason ?? "",
    agreed: line.priceSource === "override" ? "override" : "price"
  }));
}

/** BR-PRC-03: dòng đã có trong đơn giữ giá đã chốt; chỉ dòng mới mới lấy giá hiện tại. */
export function linePriceLabel(line: DraftLine) {
  if (line.agreed === "override" && line.override === "") {
    return "Bỏ giá tay: lấy giá bán hiện tại khi lưu";
  }
  return (line.agreed ? "Giá đã chốt trong đơn: " : "Giá bán: ") + vnd(line.price);
}

export function linePayload(
  lines: DraftLine[]
): OrderSchemas["CreateAdminOrderRequest"]["lines"] {
  return lines.map(line => ({
    variantId: line.variantId,
    quantity: readInteger(
      line.quantity,
      "quantity",
      1,
      line.unique ? 1 : 2_147_483_647
    ),
    ...(line.override !== ""
      ? {
          unitPriceVnd: readInteger(line.override, "unitPriceVnd"),
          priceOverrideReason: line.reason.trim()
        }
      : {})
  }));
}

export function LinesEditor({
  api,
  lines,
  onChange,
  catalog,
  override
}: {
  api: OrdersApi;
  lines: DraftLine[];
  onChange: (lines: DraftLine[]) => void;
  catalog: boolean;
  override: boolean;
}) {
  const searchId = useId();
  const [input, setInput] = useState("");
  const term = useDebouncedTerm(input);
  const searching = catalog && term.length > 0 && term === input.trim();

  const products = useQuery({
    queryKey: [...ordersKey, "products", term],
    queryFn: ({ signal }) =>
      api.products({ q: term, page: 1, pageSize: 10 }, signal),
    enabled: searching,
    staleTime: 15_000,
    refetchOnWindowFocus: false
  });

  function update(id: string, change: Partial<DraftLine>) {
    onChange(
      lines.map(line => (line.variantId === id ? { ...line, ...change } : line))
    );
  }

  const choices = (products.data ?? []).flatMap(product =>
    (product.variants ?? []).flatMap(variant => {
      if (!variant.id) return [];
      const line: DraftLine = {
        variantId: variant.id,
        sku: variant.sku ?? "",
        name: [product.name, variant.name].filter(Boolean).join(" · "),
        price: Number(variant.priceVnd ?? 0),
        quantity: "1",
        override: "",
        reason: "",
        unique: variant.isUniquePiece
      };
      return [
        { line, blocked: notSellableReason(product.status, variant.status, variant.priceVnd) }
      ];
    })
  );

  return (
    <div className="min-w-0 space-y-4">
      {catalog && (
        <div className="space-y-2">
          <FormField id={searchId} label="Tìm sản phẩm theo tên hoặc SKU">
            <Input
              id={searchId}
              name="order-product-search"
              type="search"
              autoComplete="off"
              maxLength={120}
              placeholder="Gõ tên sản phẩm hoặc mã SKU để thêm vào đơn…"
              value={input}
              leadingIcon={<Search size={14} aria-hidden="true" />}
              trailingAddon={
                input ? (
                  <button
                    type="button"
                    aria-label="Xóa từ khóa tìm sản phẩm"
                    onClick={() => setInput("")}
                    className="inline-flex h-5 w-5 items-center justify-center rounded-full text-[var(--muted)] hover:bg-[var(--accent)] hover:text-[var(--fg)]"
                  >
                    <X size={13} aria-hidden="true" />
                  </button>
                ) : undefined
              }
              onChange={event => setInput(event.target.value)}
              onKeyDown={event => {
                if (event.key === "Enter") event.preventDefault();
              }}
            />
          </FormField>

          {searching && (
            <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--canvas)] p-2">
              <OrderLoad
                pending={products.isPending}
                error={products.error}
                retry={() => void products.refetch()}
                loadingLabel="Đang tìm sản phẩm…"
              >
                {choices.length === 0 ? (
                  <p className="px-2 py-3 text-center text-[12.5px] text-[var(--muted)]">
                    Không tìm thấy sản phẩm phù hợp.
                  </p>
                ) : (
                  <ul className="max-h-60 space-y-1 overflow-y-auto" role="list">
                    {choices.map(({ line: choice, blocked }) => {
                      const alreadyAdded = lines.some(
                        line => line.variantId === choice.variantId
                      );
                      return (
                        <li key={choice.variantId}>
                          <button
                            type="button"
                            disabled={alreadyAdded || blocked !== null}
                            onClick={() => {
                              onChange([...lines, choice]);
                              setInput("");
                            }}
                            className="flex w-full min-w-0 items-center justify-between gap-2 rounded-[var(--radius-sm)] border border-transparent bg-[var(--bg)] px-3 py-2 text-left text-[13px] transition-colors hover:border-[var(--primary-border)] hover:bg-[var(--primary-soft)]/50 disabled:cursor-not-allowed disabled:opacity-55"
                          >
                            <span className="flex min-w-0 items-center gap-2">
                              <Plus
                                size={14}
                                aria-hidden="true"
                                className="shrink-0 text-[var(--primary)]"
                              />
                              <span className="truncate font-medium text-[var(--fg)]">
                                {choice.name} · {choice.sku}
                              </span>
                            </span>
                            <strong className="shrink-0 font-semibold tabular-nums text-[var(--fg)]">
                              {alreadyAdded ? "Đã thêm" : (blocked ?? vnd(choice.price))}
                            </strong>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </OrderLoad>
            </div>
          )}
        </div>
      )}

      {!lines.length ? (
        <div className="rounded-[var(--radius)] border border-dashed border-[var(--border)] bg-[var(--canvas)] px-4 py-6 text-center text-[13px] text-[var(--muted)]">
          Chưa có sản phẩm nào trong đơn.
        </div>
      ) : (
        <div className="space-y-3">
          {lines.map(line => (
            <article
              key={line.variantId}
              className="min-w-0 space-y-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--canvas)]/60 p-3.5"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 space-y-1">
                  <div className="font-semibold text-[var(--fg)] text-[13.5px]">
                    {line.name}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-[12px] text-[var(--muted)]">
                    <CopyableText
                      variant="code-badge"
                      size="xs"
                      value={line.sku}
                      label="SKU"
                    />
                    <span className="tabular-nums font-medium text-[var(--fg-2)]">
                      {linePriceLabel(line)}
                    </span>
                  </div>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label={"Bỏ " + line.name}
                  onClick={() =>
                    onChange(
                      lines.filter(entry => entry.variantId !== line.variantId)
                    )
                  }
                >
                  <Trash2 size={14} aria-hidden="true" />
                  <span>Bỏ dòng</span>
                </Button>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <Field
                  label={"Số lượng · " + line.sku}
                  name={"quantity-" + line.variantId}
                  type="number"
                  min={1}
                  max={line.unique ? 1 : 2_147_483_647}
                  step={1}
                  value={line.quantity}
                  onChange={event =>
                    update(line.variantId, { quantity: event.target.value })
                  }
                  required
                />
                {override && (
                  <Field
                    label={"Giá tay (₫) · " + line.sku}
                    name={"price-" + line.variantId}
                    type="number"
                    min={0}
                    step={1}
                    value={line.override}
                    onChange={event =>
                      update(line.variantId, { override: event.target.value })
                    }
                  />
                )}
                {override && line.override !== "" && (
                  <Field
                    label={"Lý do sửa giá · " + line.sku}
                    name={"reason-" + line.variantId}
                    minLength={3}
                    maxLength={500}
                    required
                    value={line.reason}
                    onChange={event =>
                      update(line.variantId, { reason: event.target.value })
                    }
                  />
                )}
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}

/** Select-only choice that opens the free-text ward field; never submitted. */
const MANUAL_WARD = "manual";

export function ShippingFields({
  order,
  recipient
}: {
  order?: Order;
  recipient?: { name: string; phone: string };
}) {
  const { api } = useAdmin();
  const geo = useMemo(() => new AdministrativeGeoClient(api), [api]);
  const [province, setProvince] = useState(order?.provinceCode ?? "");
  const [ward, setWard] = useState(order?.wardCode ?? "");
  const [manualWard, setManualWard] = useState(!!order && !order.wardCode);

  const provinces = useQuery({
    queryKey: adminGeoProvincesKey,
    queryFn: ({ signal }) => geo.listProvinces(signal),
    staleTime: 5 * 60_000,
    gcTime: 10 * 60_000,
    refetchOnWindowFocus: false
  });
  const wards = useQuery({
    queryKey: adminGeoWardsKey(province),
    queryFn: ({ signal }) => geo.listWards(province, signal),
    enabled: !!province,
    staleTime: 5 * 60_000,
    gcTime: 10 * 60_000,
    refetchOnWindowFocus: false
  });

  const nameField = useRef<HTMLInputElement>(null);
  const phoneField = useRef<HTMLInputElement>(null);

  const provinceOptions = useMemo<SelectOption[]>(() => {
    const items = provinces.data?.items ?? [];
    const list: SelectOption[] = [];
    if (order && order.provinceCode && !items.some(item => item.code === order.provinceCode)) {
      list.push({ value: order.provinceCode, label: order.provinceName });
    }
    for (const item of items) {
      list.push({ value: item.code, label: item.name });
    }
    return list;
  }, [order, provinces.data?.items]);

  const wardItems = useMemo(
    () => selectWardsForProvince(wards.data, province),
    [province, wards.data]
  );
  const wardsLoading = !!province && wards.isPending;
  // Without a usable list, typing the ward is the only way to finish the order.
  const wardListUnavailable =
    !!province && !wardsLoading && wardItems.length === 0;
  const typingWard = !!province && !ward && (manualWard || wardListUnavailable);

  const wardOptions = useMemo<SelectOption[]>(() => {
    const items = wardItems;
    const list: SelectOption[] = [
      { value: MANUAL_WARD, label: "Không có trong danh sách, nhập tay" }
    ];
    if (
      order?.wardCode &&
      order.provinceCode === province &&
      !items.some(item => item.code === order.wardCode)
    ) {
      list.push({ value: order.wardCode, label: order.wardName });
    }
    for (const item of items) {
      list.push({ value: item.code, label: item.name });
    }
    return list;
  }, [order, province, wardItems]);

  return (
    <div className="min-w-0 space-y-4">
      {recipient && (
        <div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              if (nameField.current) nameField.current.value = recipient.name;
              if (phoneField.current)
                phoneField.current.value = recipient.phone;
            }}
          >
            <UserCheck size={14} aria-hidden="true" />
            <span>Dùng khách này làm người nhận</span>
          </Button>
        </div>
      )}

      <OrderError error={provinces.error ?? wards.error} />
      {(provinces.error || wards.error) && (
        <div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() =>
              void (provinces.error ? provinces.refetch() : wards.refetch())
            }
          >
            <RefreshCw size={14} aria-hidden="true" />
            <span>Tải lại địa giới</span>
          </Button>
        </div>
      )}

      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
        <Field
          label="Tên người nhận"
          name="receiverName"
          required
          ref={nameField}
          defaultValue={order?.receiverName}
          maxLength={200}
        />
        <Field
          label="Số điện thoại nhận hàng"
          name="receiverPhone"
          type="tel"
          required
          ref={phoneField}
          defaultValue={order?.receiverPhone}
          maxLength={24}
        />
        <SelectField
          label="Tỉnh hoặc thành phố"
          name="provinceCode"
          value={province}
          required
          searchable="auto"
          searchPlaceholder="Tìm tỉnh hoặc thành phố…"
          placeholder={
            provinces.isPending
              ? "Đang tải tỉnh, thành phố…"
              : "Chọn tỉnh hoặc thành phố"
          }
          options={provinceOptions}
          onValueChange={next => {
            if (next === province) return;
            setProvince(next);
            setWard("");
            setManualWard(false);
          }}
        />
        <input type="hidden" name="wardCode" value={ward} />
        <SelectField
          label="Phường hoặc xã"
          value={ward || (typingWard ? MANUAL_WARD : "")}
          required
          disabled={!province || wardsLoading}
          searchable="auto"
          searchPlaceholder="Tìm phường hoặc xã…"
          placeholder={
            !province
              ? "Chọn tỉnh hoặc thành phố trước"
              : wardsLoading
                ? "Đang tải phường, xã…"
                : "Chọn phường hoặc xã"
          }
          options={wardOptions}
          onValueChange={next => {
            setManualWard(next === MANUAL_WARD);
            setWard(next === MANUAL_WARD ? "" : next);
          }}
        />
        {typingWard && (
          <Field
            key={province}
            label="Tên phường hoặc xã"
            name="wardNameText"
            required
            defaultValue={
              order?.provinceCode === province && !order.wardCode
                ? order.wardName
                : ""
            }
            maxLength={160}
            fieldClassName="sm:col-span-2"
          />
        )}
        <Field
          label="Địa chỉ giao hàng"
          name="addressLine"
          required
          defaultValue={order?.addressLine}
          maxLength={500}
          fieldClassName="sm:col-span-2"
        />
        <Field
          label="Ghi chú giao hàng"
          name="customerNote"
          defaultValue={order?.customerNote ?? ""}
          maxLength={1000}
          fieldClassName="sm:col-span-2"
        />
      </div>
    </div>
  );
}

export function shippingFields(
  data: FormData
): OrderSchemas["CreateAdminOrderRequest"]["shipping"] {
  const provinceCode = readText(data, "provinceCode");
  if (!provinceCode) {
    throw invalidField("provinceCode", "Chọn tỉnh hoặc thành phố.");
  }
  const wardCode = readText(data, "wardCode");
  const wardNameText = readText(data, "wardNameText");
  if (!wardCode && !wardNameText) {
    throw invalidField("wardCode", "Chọn phường hoặc xã.");
  }
  return {
    receiverName: readText(data, "receiverName"),
    receiverPhone: readText(data, "receiverPhone"),
    provinceCode,
    addressLine: readText(data, "addressLine"),
    wardCode: wardCode || null,
    wardNameText: wardCode ? null : wardNameText,
    customerNote: readText(data, "customerNote") || null
  };
}

export function orderEstimate(
  lines: DraftLine[],
  discount: string,
  fee: string
) {
  try {
    const subtotal = lines.reduce(
      (amount, line) =>
        amount +
        readInteger(line.quantity, "quantity", 1) *
          (line.override === ""
            ? line.price
            : readInteger(line.override, "price")),
      0
    );
    const decrease = discount ? readInteger(discount, "discount") : 0;
    const total = subtotal - decrease + (fee ? readInteger(fee, "fee") : 0);
    return Number.isSafeInteger(subtotal) &&
      Number.isSafeInteger(total) &&
      decrease <= subtotal
      ? { subtotal, total }
      : undefined;
  } catch {
    return undefined;
  }
}

export function discountInputs(data: FormData) {
  return {
    discountVnd: optionalInteger(data, "discountVnd"),
    discountNote: readText(data, "discountNote") || undefined
  };
}
