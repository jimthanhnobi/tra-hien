"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import type { Auth } from "../../lib/api";
import { customersRootKey } from "../../lib/customers-api";
import { inventoryKey } from "../../lib/inventory-api";
import { type Order, type OrdersApi, ordersKey, type OrderSchemas } from "../../lib/orders-api";
import { dateTime, invalidField, label, optionalInteger, orderStatuses, paymentMethods, paymentStatuses, readInteger, readText, salesChannels, vnd } from "../../lib/orders-forms";
import { useAdmin } from "../providers";
import { reconcileOrderEdit, type EditChoices } from "../../lib/order-edit-reconciliation";
import { Feedback } from "../ui";
import { LinesEditor, linePayload, orderLineDrafts, ShippingFields, shippingFields } from "./order-editor";
import { Field, Action, Note, Options, OrderForm, OrderLoad, Pages, PersistentOrderForm, SelectField, Status } from "./order-ui";
import { Payments } from "./order-payments";
import { Shipments } from "./order-shipments";
import { Returns } from "./order-returns";

export type OrderPanelProps = {
  api: OrdersApi;
  order: Order;
  user: Auth["user"];
  refresh: () => Promise<Order>;
};

export function OrderDetail({ api, id, user }: { api: OrdersApi; id: string; user: Auth["user"] }) {
  const { queries, notice, setNotice } = useAdmin();
  const [initialNotice] = useState(notice);
  useEffect(() => { if (initialNotice) setNotice(""); }, [initialNotice, setNotice]);
  const [warnings, setWarnings] = useState<Order["warnings"]>([]);
  const detail = useQuery({ queryKey: [...ordersKey, "detail", id], queryFn: ({ signal }) => api.get(id, signal) });
  async function refresh() {
    const result = await detail.refetch({ throwOnError: true });
    void queries.invalidateQueries({ queryKey: ordersKey, predicate: query => query.queryKey[1] !== "detail" || query.queryKey[2] !== id });
    void queries.invalidateQueries({ queryKey: customersRootKey });
    void queries.invalidateQueries({ queryKey: inventoryKey });
    return result.data!;
  }
  return <div className="orders-workspace"><Link href="/orders">Về danh sách đơn</Link>
    {initialNotice && <Feedback>{initialNotice}</Feedback>}
    <OrderLoad pending={detail.isPending} error={detail.data ? undefined : detail.error} retry={() => void detail.refetch()}>
      {detail.data && <OrderContent api={api} order={detail.data} user={user} refresh={refresh}
        warnings={warnings} setWarnings={setWarnings} />}
    </OrderLoad>
  </div>;
}

function OrderContent(props: OrderPanelProps & { warnings: Order["warnings"]; setWarnings: (warnings: Order["warnings"]) => void }) {
  const { order, api, user, refresh, warnings, setWarnings } = props;
  const [showAudit, setShowAudit] = useState(false);
  const [hidePrices, setHidePrices] = useState(false);
  const [editing, setEditing] = useState(false);
  const [reviewLinks, setReviewLinks] = useState<Record<string, { url?: string; error?: string; loading?: boolean; copied?: boolean }>>({});
  const writable = user.permissions.includes("orders.write");
  const canEdit = writable && !order.isBackfilled && ["pending", "confirmed"].includes(order.status);
  const canConfirm = writable && !order.isBackfilled && order.status === "pending"
    && (order.origin !== "web" || order.paymentMethod !== "bank_transfer" || order.paymentStatus === "paid");
  const canCancel = canEdit && (order.status === "pending" || !order.shipments.some(shipment =>
    shipment.purpose === "order" && ["created", "picked_up", "in_transit"].includes(shipment.status)));
  const canExtendPayment = writable && !order.isBackfilled && order.origin === "web"
    && order.paymentMethod === "bank_transfer" && order.status === "pending"
    && (order.paymentStatus === "unpaid" || order.paymentStatus === "partially_paid")
    && order.remainingToPayVnd > 0;
  const canReorder = writable && ["delivered", "delivery_failed", "cancelled"].includes(order.status);
  return <>
    <header className="order-heading">
      <div><h1>{order.code}</h1><p>{dateTime(order.placedAt)} · {label(salesChannels, order.salesChannel)}</p></div>
      <div className="order-states"><Status value={order.status} labels={orderStatuses} /><Status value={order.paymentStatus} labels={paymentStatuses} /></div>
    </header>
    {order.isBackfilled && <Feedback>Đơn lịch sử đã giao</Feedback>}
    {warnings.map(warning => <Feedback key={warning.code}>{warning.message}</Feedback>)}
    <section className="panel order-panel">
      <div className="order-heading"><h2>Thông tin đơn</h2>
        <div className="order-actions">
          {canEdit && <button className="button secondary" aria-expanded={editing} onClick={() => setEditing(value => !value)}>
            {editing ? "Đóng phần sửa đơn" : "Sửa đơn"}
          </button>}
          <label className="order-check"><input type="checkbox" checked={hidePrices}
            onChange={event => setHidePrices(event.target.checked)} /> Ẩn giá trên phiếu</label>
          <a className="button secondary" href={"/api/v1/admin/orders/" + order.id + "/packing-slip?hidePrices=" + hidePrices}
            target="_blank" rel="noopener noreferrer">Mở phiếu đóng gói</a>
        </div>
      </div>
      <div className="order-grid">
        <div><h3>Khách hàng</h3><p>{order.contactName} · {order.contactPhone}</p>
          {order.contactEmail && <p>{order.contactEmail}</p>}
          {user.permissions.includes("customers.read") && <Link href={"/customers/" + order.customerId}>Mở hồ sơ khách</Link>}
        </div>
        <div><h3>Giao nhận</h3><p>{order.receiverName} · {order.receiverPhone}</p>
          <p>{[order.addressLine, order.wardName, order.provinceName].filter(Boolean).join(", ")}</p>
          {order.customerNote && <p>{order.customerNote}</p>}
        </div>
        {order.paymentDueAt && <div><h3>Hạn thanh toán</h3><p>{dateTime(order.paymentDueAt)}</p>
          {order.isExpiring && <p>Sắp hết hạn thanh toán</p>}
        </div>}
        {order.internalNote && <div><h3>Ghi chú nội bộ</h3><p>{order.internalNote}</p></div>}
      </div>
      {canEdit && <div hidden={!editing}>
        {editing && <EditOrder api={api} order={order} user={user} refresh={refresh} onSaved={result => { setWarnings(result); setEditing(false); }} />}
      </div>}
      {writable && <div className="order-disclosures">
        {canConfirm && <Action title="Xác nhận đơn">
          <VersionedAction order={order} refresh={refresh} submit="Xác nhận"
            prepare={(data, rowVersion) => () => api.confirm(order.id, {
              rowVersion, ...(order.paymentMethod === "cod" ? {
                callConfirmed: data.has("callConfirmed"), callNote: readText(data, "callNote") || undefined
              } : {})
            })}>
            {order.paymentMethod === "cod" && <>
              <label className="order-check"><input type="checkbox" name="callConfirmed" /> Đã gọi xác nhận với khách</label>
              <Field label="Ghi chú cuộc gọi" name="callNote" maxLength={500} />
            </>}
          </VersionedAction>
        </Action>}
        {canCancel && <Action title="Hủy đơn">
          <VersionedAction order={order} refresh={refresh} submit="Xác nhận hủy đơn" danger
            prepare={(data, rowVersion) => () => api.cancel(order.id, { rowVersion, reason: readText(data, "reason") })}>
            <Note label="Lý do hủy đơn" name="reason" required />
          </VersionedAction>
        </Action>}
        {canExtendPayment && <Action title="Gia hạn thanh toán">
          <VersionedAction order={order} refresh={refresh} submit="Xác nhận gia hạn"
            prepare={(data, rowVersion) => {
              const hours = readInteger(readText(data, "hours"), "hours", 1, 72);
              const reason = readText(data, "reason");
              if (reason.length < 3 || reason.length > 500) {
                throw invalidField("reason", "Lý do gia hạn thanh toán phải từ 3 đến 500 ký tự.");
              }
              return () => api.extendPayment(order.id, { rowVersion, hours, reason });
            }}>
            <Field label="Số giờ gia hạn (1–72)" name="hours" type="number" min={1} max={72} step={1} required defaultValue={24} />
            <Note label="Lý do gia hạn thanh toán" name="reason" required />
          </VersionedAction>
        </Action>}
        {canReorder && <Action title="Tạo lại đơn"><Reorder {...props} /></Action>}
      </div>}
    </section>
    <section className="panel order-panel">
      <h2>Hàng và tổng tiền</h2>
      <ul className="order-list">{order.lines.map(line => {
        const canIssueReviewLink = writable && !order.isBackfilled && order.status === "delivered" && line.returnedQuantity < line.quantity;
        const linkState = reviewLinks[line.id];
        return <li className="order-detail-line" key={line.id}>
          <div><strong>{line.productName}{line.variantName ? " · " + line.variantName : ""}</strong>
            <p>{line.sku} · {line.quantity} × {vnd(line.unitPriceVnd)}</p>
            {line.priceOverrideReason && <p>{line.priceOverrideReason}</p>}
            {user.permissions.includes("costs.read") && line.unitCostVnd != null && <p>Giá vốn {vnd(line.unitCostVnd)}</p>}
            {canIssueReviewLink && <div className="order-actions">
              <button
                type="button"
                className="button secondary"
                disabled={linkState?.loading}
                onClick={async () => {
                  setReviewLinks(prev => ({ ...prev, [line.id]: { ...prev[line.id], loading: true, error: undefined, copied: false } }));
                  try {
                    const issued = await api.createReviewLink(line.id);
                    setReviewLinks(prev => ({ ...prev, [line.id]: { url: issued.reviewUrl, loading: false } }));
                  } catch (err) {
                    const message = err instanceof Error ? err.message : "Không thể tạo link đánh giá.";
                    setReviewLinks(prev => ({ ...prev, [line.id]: { error: message, loading: false } }));
                  }
                }}
              >
                {linkState?.loading ? "Đang tạo link…" : "Lấy link đánh giá"}
              </button>
              {linkState?.url && <>
                <input type="text" readOnly value={linkState.url} aria-label={"Link đánh giá " + line.productName} />
                <button
                  type="button"
                  className="button secondary"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(linkState.url!);
                      setReviewLinks(prev => ({ ...prev, [line.id]: { ...prev[line.id], copied: true } }));
                    } catch {
                      // Fallback: readonly input remains selectable.
                    }
                  }}
                >
                  {linkState.copied ? "Đã sao chép" : "Sao chép link"}
                </button>
              </>}
              {linkState?.error && <span role="alert">{linkState.error}</span>}
            </div>}
          </div>
          <strong>{vnd(line.lineTotalVnd)}</strong>
        </li>;
      })}</ul>
      <dl className="order-totals">
        <div><dt>Tiền hàng</dt><dd>{vnd(order.subtotalVnd)}</dd></div>
        <div><dt>Giảm giá</dt><dd>{vnd(order.discountVnd)}</dd></div>
        <div><dt>Phí giao hàng</dt><dd>{vnd(order.shippingFeeVnd)}</dd></div>
        <div><dt>Tổng đơn</dt><dd>{vnd(order.totalVnd)}</dd></div>
      </dl>
    </section>
    <Payments {...props} />
    <Shipments {...props} />
    <Returns {...props} />
    <section className="panel order-panel">
      <h2>Lịch sử trạng thái</h2>
      {order.history.length ? <ol className="order-timeline">
        {order.history.map(entry => <li key={entry.id}><time>{dateTime(entry.occurredAt)}</time>
          <p>{label(orderStatuses, entry.fromStatus)} → {label(orderStatuses, entry.toStatus)}{entry.reason && " · " + entry.reason}</p></li>)}
      </ol> : <p>Chưa có lịch sử trạng thái.</p>}
    </section>
    {user.permissions.includes("audit.read") && user.permissions.includes("orders.read") &&
      <section className="panel order-panel"><h2>Nhật ký thay đổi</h2>
        <details className="order-disclosure" onToggle={event => setShowAudit(event.currentTarget.open)}>
          <summary>Xem nhật ký thay đổi</summary>{showAudit && <Audit api={api} id={order.id} />}
        </details>
      </section>}
  </>;
}

function VersionedAction({ order, refresh, submit, prepare, danger, children }: {
  order: Order; refresh: () => Promise<Order>; submit: string; prepare: (data: FormData, rowVersion: string) => () => Promise<unknown>;
  danger?: boolean; children?: ReactNode;
}) {
  return <OrderForm submit={submit} danger={danger}
    onConflict={async () => { await refresh(); }}
    onReconcile={async () => { await refresh(); }}
    prepare={data => {
      const send = prepare(data, order.rowVersion);
      return async () => { await send(); void refresh().catch(() => {}); };
    }}>{children}</OrderForm>;
}

function EditOrder({ api, order, user, refresh, onSaved }: OrderPanelProps & { onSaved: (warnings: Order["warnings"]) => void }) {
  const [base] = useState(order);
  const [review, setReview] = useState<{ latest: Order; local: OrderSchemas["PatchAdminOrderRequest"] }>();
  const [choices, setChoices] = useState<EditChoices>({});
  const submitted = useRef<OrderSchemas["PatchAdminOrderRequest"] | undefined>(undefined);
  const [lines, setLines] = useState(() => orderLineDrafts(base));
  const [feeMode, setFeeMode] = useState("keep");

  async function reload() {
    const latest = await refresh();
    if (submitted.current) {
      setReview({ latest, local: submitted.current });
      setChoices({});
    }
  }
  const merged = review && reconcileOrderEdit(base, review.local, review.latest, choices);
  const unresolved = merged?.conflicts.some(conflict => !choices[conflict.key]);

  function send(body: OrderSchemas["PatchAdminOrderRequest"]) {
    if (body.lines?.length === 0) throw invalidField("lines", "Đơn phải có ít nhất một dòng hàng.");
    return async () => {
      if (Object.keys(body).length === 1) { onSaved([]); return; }
      const saved = await api.patch(order.id, body);
      onSaved(saved.warnings);
      void refresh().catch(() => {});
    };
  }

  return <OrderForm submit="Lưu thay đổi đơn" freezeConflict disabled={unresolved} onConflict={reload} onReconcile={reload} prepare={data => {
    if (merged) return send(merged.patch);
    const body: OrderSchemas["PatchAdminOrderRequest"] = { rowVersion: base.rowVersion };
    const originalLines = orderLineDrafts(base);
    if (JSON.stringify(originalLines) !== JSON.stringify(lines)) {
      if (!lines.length) throw invalidField("lines", "Đơn phải có ít nhất một dòng hàng.");
      body.lines = linePayload(lines);
    }
    const shipping = shippingFields(data);
    const original: typeof shipping = { receiverName: base.receiverName, receiverPhone: base.receiverPhone,
      provinceCode: base.provinceCode, addressLine: base.addressLine, wardCode: base.wardCode, wardNameText: base.wardCode ? null : base.wardName,
      customerNote: base.customerNote };
    if (JSON.stringify(shipping) !== JSON.stringify(original)) {
      body.shipping = {};
      if (shipping.receiverName !== original.receiverName) body.shipping.receiverName = shipping.receiverName;
      if (shipping.receiverPhone !== original.receiverPhone) body.shipping.receiverPhone = shipping.receiverPhone;
      if (shipping.addressLine !== original.addressLine) body.shipping.addressLine = shipping.addressLine;
      if (shipping.customerNote !== original.customerNote) body.shipping.customerNote = shipping.customerNote;
      if (shipping.provinceCode !== original.provinceCode || shipping.wardCode !== original.wardCode || shipping.wardNameText !== original.wardNameText) {
        body.shipping.provinceCode = shipping.provinceCode;
        body.shipping.wardCode = shipping.wardCode;
        if (!shipping.wardCode) body.shipping.wardNameText = shipping.wardNameText;
      }
    }
    const discount = optionalInteger(data, "discountVnd");
    const discountNote = readText(data, "discountNote") || null;
    if (discount !== undefined && discount !== base.discountVnd) body.discountVnd = discount;
    if (discountNote !== base.discountNote) body.discountNote = discountNote;
    if (feeMode === "rule") body.shippingFeeVnd = null;
    if (feeMode === "manual") body.shippingFeeVnd = optionalInteger(data, "shippingFeeVnd");
    const note = readText(data, "internalNote") || null;
    if (note !== base.internalNote) body.internalNote = note;
    if (Object.keys(body).length === 1) throw invalidField("order", "Chưa có thay đổi để lưu.");
    submitted.current = body;
    return send(body);
  }}>
    {merged && <section className="order-form-section" aria-label="Đối chiếu thay đổi">
      <h3>Đối chiếu thay đổi</h3>
      <p>Đã giữ các thay đổi độc lập trên phiên bản mới. Kiểm tra trước khi lưu.</p>
      {merged.conflicts.map(conflict => <SelectField key={conflict.key} label={"Xung đột · " + conflict.label}
        value={choices[conflict.key] ?? ""} onChange={event => {
          const value = event.target.value as "local" | "remote" | "";
          setChoices(previous => ({ ...previous, [conflict.key]: value || undefined }));
        }}>
        <option value="">Chọn giá trị cần giữ</option>
        <option value="local">Bản nháp của tôi · {conflict.local}</option>
        <option value="remote">Phiên bản mới · {conflict.remote}</option>
      </SelectField>)}
      {merged.patch.lines && <ul className="order-list">{merged.patch.lines.map(line =>
        <li key={line.variantId}>{[...review!.latest.lines, ...base.lines].find(item => item.variantId === line.variantId)?.sku ?? line.variantId} × {line.quantity}</li>
      )}</ul>}
    </section>}
    <fieldset className="order-fields" disabled={!!review}>
    <LinesEditor api={api} lines={lines} onChange={setLines} catalog={user.permissions.includes("catalog.read")} override={user.permissions.includes("orders.override_price")} />
    <ShippingFields order={base} />
    <div className="order-grid">
      <Field label="Giảm giá (₫)" name="discountVnd" type="number" min={0} step={1} defaultValue={base.discountVnd} />
      <Field label="Lý do giảm giá" name="discountNote" defaultValue={base.discountNote ?? ""} maxLength={500} />
      <SelectField label="Cách tính phí giao hàng" value={feeMode} onChange={event => setFeeMode(event.target.value)}>
        <option value="keep">Theo đơn hiện tại</option><option value="rule">Tính lại theo cấu hình</option><option value="manual">Nhập phí mới</option>
      </SelectField>
      {feeMode === "manual" && <Field label="Phí giao hàng mới (₫)" name="shippingFeeVnd" type="number" min={0} step={1} required defaultValue={base.shippingFeeVnd} />}
    </div>
    <Note label="Ghi chú nội bộ" name="internalNote" defaultValue={base.internalNote ?? ""} />
    </fieldset>
  </OrderForm>;
}

function Reorder({ api, order, refresh }: OrderPanelProps) {
  const { queries, setNotice } = useAdmin();
  const router = useRouter();
  return <PersistentOrderForm<OrderSchemas["AdminOrderCreatedView"]> scope={api.actorId + ":reorder:" + order.id} onReconcile={refresh}
    onSaved={created => {
      void queries.invalidateQueries({ queryKey: ordersKey });
      void queries.invalidateQueries({ queryKey: inventoryKey });
      void queries.invalidateQueries({ queryKey: customersRootKey });
      setNotice("Đã tạo đơn " + created.code);
      router.push("/orders/" + created.id);
    }} submit="Tạo đơn mới từ đơn này" prepare={data => {
    const method = readText(data, "paymentMethod") as OrderSchemas["ReorderAdminOrderRequest"]["paymentMethod"];
    const body: OrderSchemas["ReorderAdminOrderRequest"] = {
      ...(method ? { paymentMethod: method } : {}),
      internalNote: readText(data, "internalNote") || undefined
    };
    const key = crypto.randomUUID();
    return dispatch => api.reorder(order.id, body, key, dispatch);
  }}>
    <p>Đơn mới áp dụng giá và tồn kho hiện tại.</p>
    <SelectField label="Thanh toán đơn mới" name="paymentMethod">
      <option value="">Giữ phương thức cũ</option><Options labels={{ cod: paymentMethods.cod, bank_transfer: paymentMethods.bank_transfer }} />
    </SelectField>
    <Note label="Ghi chú nội bộ của đơn mới" name="internalNote" />
  </PersistentOrderForm>;
}

function Audit({ api, id }: { api: OrdersApi; id: string }) {
  const [page, setPage] = useState(1);
  const audit = useQuery({ queryKey: [...ordersKey, "audit", id, page], queryFn: ({ signal }) => api.audit(id, page, signal) });
  return <OrderLoad pending={audit.isPending} error={audit.error} retry={() => void audit.refetch()}>
    {audit.data && <>
      {audit.data.items.length ? <ol className="order-timeline">
        {audit.data.items.map(entry => <li key={entry.id}>
          <time>{dateTime(entry.occurredAt)}</time>
          <p>{entry.actorType === "system" ? "Hệ thống" : "Nhân viên"} {entry.actorId} · {entry.action}</p>
          <ul>{entry.changes.map(change => <li key={change.field}>{change.field} · {change.before ?? "—"} → {change.after ?? "—"}</li>)}</ul>
        </li>)}
      </ol> : <p>Chưa có bản ghi thay đổi.</p>}
      <Pages page={Number(audit.data.page)} size={Number(audit.data.pageSize)} total={Number(audit.data.totalItems)} change={setPage} />
    </>}
  </OrderLoad>;
}
