"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AdministrativeGeoClient, adminGeoProvincesKey, adminGeoWardsKey, selectWardsForProvince } from "../../lib/administrative-geo";
import { type Order, type OrderSchemas, OrdersApi, ordersKey } from "../../lib/orders-api";
import { optionalInteger, readInteger, readText, vnd } from "../../lib/orders-forms";
import { useAdmin } from "../providers";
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
};

export function useDebouncedTerm(value: string) {
  const [term, setTerm] = useState("");
  useEffect(() => {
    const timeout = setTimeout(() => setTerm(value.trim()), 300);
    return () => clearTimeout(timeout);
  }, [value]);
  return term;
}

export function orderLineDrafts(order: Order): DraftLine[] {
  return order.lines.map(line => ({
    variantId: line.variantId, sku: line.sku, name: line.variantName ? line.productName + " · " + line.variantName : line.productName,
    price: line.unitPriceVnd, quantity: String(line.quantity),
    override: line.priceSource === "override" || line.priceOverrideReason ? String(line.unitPriceVnd) : "",
    reason: line.priceOverrideReason ?? ""
  }));
}

export function linePayload(lines: DraftLine[]): OrderSchemas["CreateAdminOrderRequest"]["lines"] {
  return lines.map(line => ({
    variantId: line.variantId,
    quantity: readInteger(line.quantity, "quantity", 1, line.unique ? 1 : 2_147_483_647),
    ...(line.override !== "" ? { unitPriceVnd: readInteger(line.override, "unitPriceVnd"), priceOverrideReason: line.reason.trim() } : {})
  }));
}

export function LinesEditor({ api, lines, onChange, catalog, override }: {
  api: OrdersApi; lines: DraftLine[]; onChange: (lines: DraftLine[]) => void; catalog: boolean; override: boolean;
}) {
  const [input, setInput] = useState("");
  const term = useDebouncedTerm(input);
  const searching = catalog && term.length > 0 && term === input.trim();
  const products = useQuery({
    queryKey: [...ordersKey, "products", term],
    queryFn: ({ signal }) => api.products({ q: term, page: 1, pageSize: 10 }, signal),
    enabled: searching
  });
  function update(id: string, change: Partial<DraftLine>) {
    onChange(lines.map(line => line.variantId === id ? { ...line, ...change } : line));
  }
  const choices = (products.data ?? []).flatMap(product => (product.variants ?? []).flatMap(variant => {
    const price = Number(variant.priceVnd);
    if (!variant.id || variant.status !== "active" || variant.priceVnd == null || !Number.isSafeInteger(price) || price < 0) return [];
    return [{
      variantId: variant.id, sku: variant.sku ?? "", name: [product.name, variant.name].filter(Boolean).join(" · "),
      price, quantity: "1", override: "", reason: "", unique: variant.isUniquePiece
    }];
  }));
  return <section className="order-form-section">
    <h2>Sản phẩm</h2>
    {catalog && <Field label="Tìm sản phẩm theo tên hoặc SKU" name="order-product-search" type="search" autoComplete="off"
      value={input} onChange={event => setInput(event.target.value)} maxLength={120}
      onKeyDown={event => { if (event.key === "Enter") event.preventDefault(); }} />}
    {searching && <OrderLoad pending={products.isPending} error={products.error} retry={() => void products.refetch()}>
      {choices.length === 0 ? <p>Không tìm thấy biến thể đang bán.</p>
        : <ul className="order-choice-list">{choices.map(choice => <li key={choice.variantId}>
          <button type="button" className="button secondary" disabled={lines.some(line => line.variantId === choice.variantId)}
            onClick={() => { onChange([...lines, choice]); setInput(""); }}>
            <span>{choice.name} · {choice.sku}</span><strong>{vnd(choice.price)}</strong>
          </button>
        </li>)}</ul>}
    </OrderLoad>}
    {!lines.length && <p>Chưa có sản phẩm.</p>}
    {lines.map(line => <article className="order-line" key={line.variantId}>
      <div className="order-heading">
        <div><strong>{line.name}</strong><p>{line.sku} · {vnd(line.price)}</p></div>
        <button type="button" className="button secondary" aria-label={"Bỏ " + line.name}
          onClick={() => onChange(lines.filter(entry => entry.variantId !== line.variantId))}>Bỏ dòng</button>
      </div>
      <div className="order-grid">
        <Field label={"Số lượng · " + line.sku} name={"quantity-" + line.variantId} type="number" min={1} max={line.unique ? 1 : 2_147_483_647}
          step={1} value={line.quantity} onChange={event => update(line.variantId, { quantity: event.target.value })} required />
        {override && <Field label={"Giá tay (₫) · " + line.sku} name={"price-" + line.variantId} type="number" min={0} step={1}
          value={line.override} onChange={event => update(line.variantId, { override: event.target.value })} />}
        {override && line.override !== "" && <Field label={"Lý do sửa giá · " + line.sku} name={"reason-" + line.variantId}
          minLength={3} maxLength={500} required value={line.reason} onChange={event => update(line.variantId, { reason: event.target.value })} />}
      </div>
    </article>)}
  </section>;
}

export function ShippingFields({ order, recipient }: { order?: Order; recipient?: { name: string; phone: string } }) {
  const { api } = useAdmin();
  const geo = useMemo(() => new AdministrativeGeoClient(api), [api]);
  const [province, setProvince] = useState(order?.provinceCode ?? "");
  const [ward, setWard] = useState(order?.wardCode ?? "");
  const provinces = useQuery({ queryKey: adminGeoProvincesKey, queryFn: ({ signal }) => geo.listProvinces(signal) });
  const wards = useQuery({
    queryKey: adminGeoWardsKey(province), queryFn: ({ signal }) => geo.listWards(province, signal), enabled: !!province
  });
  const nameField = useRef<HTMLInputElement>(null);
  const phoneField = useRef<HTMLInputElement>(null);
  const provinceItems = provinces.data?.items ?? [];
  const wardItems = selectWardsForProvince(wards.data, province);
  return <section className="order-form-section">
    <h2>Giao nhận</h2>
    {recipient && <div><button type="button" className="button secondary" onClick={() => {
      if (nameField.current) nameField.current.value = recipient.name;
      if (phoneField.current) phoneField.current.value = recipient.phone;
    }}>Dùng khách này làm người nhận</button></div>}
    <div className="order-grid">
      <Field label="Tên người nhận" name="receiverName" required ref={nameField} defaultValue={order?.receiverName} maxLength={200} />
      <Field label="Số điện thoại nhận hàng" name="receiverPhone" type="tel" required ref={phoneField} defaultValue={order?.receiverPhone} maxLength={24} />
      <SelectField label="Tỉnh hoặc thành phố" name="provinceCode" value={province} required onChange={event => {
        setProvince(event.target.value); setWard("");
      }}>
        <option value="">{provinces.isPending ? "Đang tải tỉnh, thành phố…" : "Chọn tỉnh hoặc thành phố"}</option>
        {order && !provinceItems.some(item => item.code === order.provinceCode) && <option value={order.provinceCode}>{order.provinceName}</option>}
        {provinceItems.map(item => <option key={item.code} value={item.code}>{item.name}</option>)}
      </SelectField>
      <SelectField label="Phường hoặc xã" name="wardCode" value={ward} onChange={event => setWard(event.target.value)}>
        <option value="">Nhập tên phường hoặc xã</option>
        {order?.wardCode && order.provinceCode === province && !wardItems.some(item => item.code === order.wardCode)
          && <option value={order.wardCode}>{order.wardName}</option>}
        {wardItems.map(item => <option key={item.code} value={item.code}>{item.name}</option>)}
      </SelectField>
      {!ward && <Field key={province} label="Tên phường hoặc xã" name="wardNameText" required
        defaultValue={order?.provinceCode === province && !order.wardCode ? order.wardName : ""} maxLength={160} />}
      <Field label="Địa chỉ giao hàng" name="addressLine" required defaultValue={order?.addressLine} maxLength={500} />
      <Field label="Ghi chú giao hàng" name="customerNote" defaultValue={order?.customerNote ?? ""} maxLength={1000} />
    </div>
    <OrderError error={provinces.error ?? wards.error} />
    {(provinces.error || wards.error) && <button type="button" className="button secondary"
      onClick={() => void (provinces.error ? provinces.refetch() : wards.refetch())}>Tải lại địa giới</button>}
  </section>;
}

export function shippingFields(data: FormData): OrderSchemas["CreateAdminOrderRequest"]["shipping"] {
  const wardCode = readText(data, "wardCode");
  return {
    receiverName: readText(data, "receiverName"), receiverPhone: readText(data, "receiverPhone"),
    provinceCode: readText(data, "provinceCode"), addressLine: readText(data, "addressLine"),
    wardCode: wardCode || null, wardNameText: wardCode ? null : readText(data, "wardNameText"),
    customerNote: readText(data, "customerNote") || null
  };
}

export function orderEstimate(lines: DraftLine[], discount: string, fee: string) {
  try {
    const subtotal = lines.reduce((amount, line) => amount + readInteger(line.quantity, "quantity", 1)
      * (line.override === "" ? line.price : readInteger(line.override, "price")), 0);
    const decrease = discount ? readInteger(discount, "discount") : 0;
    const total = subtotal - decrease + (fee ? readInteger(fee, "fee") : 0);
    return Number.isSafeInteger(subtotal) && Number.isSafeInteger(total) && decrease <= subtotal ? { subtotal, total } : undefined;
  } catch { return undefined; }
}

export function discountInputs(data: FormData) {
  return { discountVnd: optionalInteger(data, "discountVnd"), discountNote: readText(data, "discountNote") || undefined };
}
