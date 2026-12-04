import type { Order, OrderSchemas } from "./orders-api";

type Patch = OrderSchemas["PatchAdminOrderRequest"];
type Shipping = NonNullable<Patch["shipping"]>;
type Line = NonNullable<Patch["lines"]>[number];
export type EditConflict = { key: string; label: string; local: string; remote: string };
type Choice = "local" | "remote";
export type EditChoices = Partial<Record<string, Choice>>;

const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const display = (value: string | number | null | undefined) => value == null || value === "" ? "Không có" : String(value);

function orderLines(order: Order): Line[] {
  return order.lines.map(line => ({
    variantId: line.variantId, quantity: line.quantity,
    ...(line.priceSource === "override" ? { unitPriceVnd: line.unitPriceVnd, priceOverrideReason: line.priceOverrideReason ?? "" } : {})
  }));
}

function describeLine(line: Line | undefined) {
  if (!line) return "Bỏ dòng";
  return "Số lượng " + line.quantity + (line.unitPriceVnd == null ? " · giá hệ thống"
    : " · giá tay " + line.unitPriceVnd + " ₫ · " + line.priceOverrideReason);
}

export function reconcileOrderEdit(base: Order, local: Patch, latest: Order, choices: EditChoices) {
  const patch: Patch = { rowVersion: latest.rowVersion };
  const conflicts: EditConflict[] = [];

  function choose<T>(key: string, label: string, previous: T, desired: T, current: T, describe: (value: T) => string): T {
    if (equal(desired, previous) || equal(desired, current)) return current;
    if (equal(previous, current)) return desired;
    conflicts.push({ key, label, local: describe(desired), remote: describe(current) });
    return choices[key] === "local" ? desired : current;
  }

  function scalar<K extends "discountVnd" | "discountNote" | "internalNote" | "shippingFeeVnd">(key: K, label: string) {
    if (!(key in local)) return;
    const selected = choose(key, label, base[key], local[key], latest[key], display);
    if (!equal(selected, latest[key])) patch[key] = selected as Patch[K];
  }

  scalar("discountVnd", "Giảm giá");
  scalar("discountNote", "Lý do giảm giá");
  scalar("internalNote", "Ghi chú nội bộ");
  scalar("shippingFeeVnd", "Phí giao hàng");

  if (local.shipping) {
    const requested = local.shipping;
    const shipping: Shipping = {};
    function field<K extends "receiverName" | "receiverPhone" | "addressLine" | "customerNote">(key: K, label: string) {
      if (!(key in requested)) return;
      const selected = choose(key, label, base[key], requested[key], latest[key], display);
      if (!equal(selected, latest[key])) shipping[key] = selected as Shipping[K];
    }
    field("receiverName", "Tên người nhận");
    field("receiverPhone", "Điện thoại người nhận");
    field("addressLine", "Địa chỉ giao hàng");
    field("customerNote", "Ghi chú giao hàng");

    const position = (order: Order) => ({
      provinceCode: order.provinceCode, wardCode: order.wardCode, wardNameText: order.wardCode ? null : order.wardName
    });
    if ("provinceCode" in requested || "wardCode" in requested || "wardNameText" in requested) {
      const previous = position(base);
      const current = position(latest);
      const desired = {
        provinceCode: requested.provinceCode ?? previous.provinceCode,
        wardCode: requested.wardCode === undefined ? previous.wardCode : requested.wardCode,
        wardNameText: requested.wardNameText === undefined
          ? requested.wardCode ? null : previous.wardNameText : requested.wardNameText
      };
      const selected = choose("location", "Tỉnh và phường/xã", previous, desired, current,
        value => value.provinceCode + " / " + (value.wardCode ?? value.wardNameText ?? ""));
      if (!equal(selected, current)) {
        shipping.provinceCode = selected.provinceCode;
        shipping.wardCode = selected.wardCode;
        if (!selected.wardCode) shipping.wardNameText = selected.wardNameText;
      }
    }
    if (Object.keys(shipping).length) patch.shipping = shipping;
  }

  if (local.lines) {
    const original = new Map(orderLines(base).map(line => [line.variantId, line]));
    const desired = new Map(local.lines.map(line => [line.variantId, line]));
    const current = new Map(orderLines(latest).map(line => [line.variantId, line]));
    const merged: Line[] = [];
    const changedIds = new Set([...current.keys(), ...desired.keys(), ...original.keys()]);
    for (const id of changedIds) {
      const sku = latest.lines.find(line => line.variantId === id)?.sku ?? base.lines.find(line => line.variantId === id)?.sku ?? id;
      const line = choose("line-" + id, sku, original.get(id), desired.get(id), current.get(id), describeLine);
      if (line) merged.push(line);
    }
    if (!equal(merged, [...current.values()])) patch.lines = merged;
  }

  return { patch, conflicts };
}
