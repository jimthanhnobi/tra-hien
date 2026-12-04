"use client";

import { useState, useSyncExternalStore } from "react";
import { useAdmin } from "../providers";
import type { OrderPanelProps } from "./order-detail";
import type { OrderSchemas, Shipment } from "../../lib/orders-api";
import { dateTime, invalidField, label, optionalInteger, readInteger, readText, shipmentStatuses, transactionTime, vietnamNow, vnd } from "../../lib/orders-forms";
import { Field, Action, Note, Options, OrderForm, PersistentOrderForm, SelectField, Status } from "./order-ui";

export function carrierFields(data: FormData) {
  return {
    carrierName: readText(data, "carrierName"),
    trackingCode: readText(data, "trackingCode") || undefined,
    shippingCostVnd: optionalInteger(data, "shippingCostVnd"),
    note: readText(data, "note") || undefined
  };
}

export function CarrierFields() {
  return <>
    <div className="order-grid">
      <Field label="Hãng vận chuyển" name="carrierName" required maxLength={200} />
      <Field label="Mã vận đơn" name="trackingCode" maxLength={200} />
      <Field label="Phí giao thực trả (₫)" name="shippingCostVnd" type="number" min={0} step={1} />
    </div>
    <Note label="Ghi chú vận đơn" name="note" />
  </>;
}

export function Shipments({ api, order, user, refresh }: OrderPanelProps) {
  const writable = !order.isBackfilled && user.permissions.includes("orders.write");
  const canCreate = writable && order.status === "confirmed" && (order.paymentMethod === "cod" || order.paymentStatus === "paid");
  const reconcile = async () => { await refresh(); };
  return <section className="panel order-panel">
    <h2>Vận đơn</h2>
    {canCreate && <Action title="Tạo vận đơn">
      <OrderForm submit="Lưu vận đơn" onReconcile={reconcile} prepare={data => {
        const body = carrierFields(data);
        return async () => { await api.createShipment(order.id, body); void refresh().catch(() => {}); };
      }}>
        <p>Thu hộ dự kiến {vnd(order.paymentMethod === "cod" ? order.remainingToPayVnd : 0)}. Hệ thống xác nhận khi tạo vận đơn.</p>
        <CarrierFields />
      </OrderForm>
    </Action>}
    {order.shipments.length ? <ul className="order-list">
      {order.shipments.map(shipment => <li key={shipment.id} className="order-form-section">
        <div className="order-heading">
          <div><strong>{shipment.carrierName}{shipment.purpose === "replacement" && " · Gửi hàng thay thế"}</strong>
            <p>{shipment.trackingCode || "Chưa có mã vận đơn"}</p></div>
          <Status value={shipment.status} labels={shipmentStatuses} />
        </div>
        <dl className="order-totals">
          <div><dt>Tiền thu hộ</dt><dd>{vnd(shipment.codAmountVnd)}</dd></div>
          <div><dt>Phí giao thực trả</dt><dd>{vnd(shipment.shippingCostVnd)}</dd></div>
          {shipment.returnCostVnd != null && <div><dt>Phí hoàn hàng</dt><dd>{vnd(shipment.returnCostVnd)}</dd></div>}
        </dl>
        {shipment.note && <p>{shipment.note}</p>}
        <details className="order-disclosure"><summary>Lịch sử vận đơn</summary><ol className="order-timeline">
          {shipment.events.map(event => <li key={event.id}><time>{dateTime(event.occurredAt)}</time>
            <p>{label(shipmentStatuses, event.status)}{event.note && " · " + event.note}</p></li>)}
        </ol></details>
        {writable && shipment.status !== "cancelled" && <ShipmentActions api={api} shipment={shipment}
          refresh={refresh} />}
      </li>)}
    </ul> : <p>Chưa có vận đơn.</p>}
  </section>;
}

const shipmentFields = {
  trackingCode: "Mã vận đơn mới",
  shippingCostVnd: "Phí giao thực trả mới (₫)",
  returnCostVnd: "Phí hoàn hàng mới (₫)"
} as const;
type ShipmentField = keyof typeof shipmentFields;
type ShipmentDraft = {
  base: Shipment;
  dirty: Partial<Record<ShipmentField, string>>;
  conflicts: ShipmentField[];
};
const fieldValue = (shipment: Shipment, field: ShipmentField) => String(shipment[field] ?? "");

function ShipmentActions({ api, shipment, refresh }: {
  api: OrderPanelProps["api"]; shipment: Shipment; refresh: OrderPanelProps["refresh"];
}) {
  const [draft, setDraft] = useState<ShipmentDraft>();
  const fields: ShipmentField[] = shipment.status === "returned"
    ? ["trackingCode", "shippingCostVnd", "returnCostVnd"] : ["trackingCode", "shippingCostVnd"];

  function change(field: ShipmentField, value: string) {
    setDraft(current => {
      const base = current?.base ?? shipment;
      const dirty = { ...current?.dirty };
      if (value.trim() === fieldValue(shipment, field)) delete dirty[field];
      else dirty[field] = value;
      return Object.keys(dirty).length ? { base, dirty, conflicts: current?.conflicts ?? [] } : undefined;
    });
  }

  function resolve(field: ShipmentField, keepDraft: boolean) {
    setDraft(current => {
      if (!current) return current;
      const dirty = { ...current.dirty };
      if (!keepDraft) delete dirty[field];
      const conflicts = current.conflicts.filter(conflict => conflict !== field);
      return Object.keys(dirty).length ? { ...current, dirty, conflicts } : undefined;
    });
  }

  async function reconcile() {
    const latest = (await refresh()).shipments.find(item => item.id === shipment.id);
    if (!latest) throw invalidField("shipment", "Vận đơn không còn trong đơn hàng.");
    setDraft(current => {
      if (!current) return current;
      const dirty = { ...current.dirty };
      const conflicts: ShipmentField[] = [];
      for (const field of Object.keys(dirty) as ShipmentField[]) {
        if (dirty[field]!.trim() === fieldValue(latest, field)) delete dirty[field];
        else if (latest[field] !== current.base[field] || current.conflicts.includes(field)) conflicts.push(field);
      }
      return { base: latest, dirty, conflicts };
    });
  }

  return <div className="order-disclosures">
    <Action title="Sửa mã và phí vận đơn">
      <OrderForm submit="Lưu mã và phí" onConflict={reconcile} onReconcile={reconcile} freezeConflict
        disabled={!!draft?.conflicts.length} onSaved={() => { setDraft(undefined); void refresh().catch(() => {}); }}
        prepare={data => {
          const body: OrderSchemas["PatchShipmentRequest"] = { rowVersion: (draft?.base ?? shipment).rowVersion };
          if (draft?.dirty.trackingCode !== undefined) body.trackingCode = readText(data, "trackingCode") || null;
          if (draft?.dirty.shippingCostVnd !== undefined) body.shippingCostVnd = optionalInteger(data, "shippingCostVnd") ?? null;
          if (fields.includes("returnCostVnd") && draft?.dirty.returnCostVnd !== undefined) {
            body.returnCostVnd = optionalInteger(data, "returnCostVnd") ?? null;
          }
          if (Object.keys(body).length === 1) throw invalidField("shipment", "Chưa có thay đổi để lưu.");
          return () => api.patchShipment(shipment.id, body);
        }}>
        <div className="order-grid">
          {fields.map(field => <Field key={field} label={shipmentFields[field]} name={field}
            type={field === "trackingCode" ? "text" : "number"} maxLength={field === "trackingCode" ? 200 : undefined}
            min={field === "trackingCode" ? undefined : 0} step={field === "trackingCode" ? undefined : 1}
            value={draft?.dirty[field] ?? fieldValue(shipment, field)}
            disabled={draft?.conflicts.includes(field)}
            onChange={event => change(field, event.target.value)} />)}
        </div>
        {draft?.conflicts.map(field => <div key={field} className="order-recovery">
          <p>{shipmentFields[field]} đã đổi. Máy chủ: {fieldValue(draft.base, field) || "trống"}. Bản nháp: {draft.dirty[field] || "trống"}.</p>
          <button type="button" className="button secondary" onClick={() => resolve(field, false)}>
            Dùng giá trị máy chủ
          </button>
          <button type="button" className="button secondary" onClick={() => resolve(field, true)}>
            Giữ giá trị đã nhập
          </button>
        </div>)}
      </OrderForm>
    </Action>
    <ShipmentProgress api={api} shipment={shipment} refresh={refresh} />
  </div>;
}

type EventStatus = OrderSchemas["RecordShipmentEventRequest"]["status"];
const emptyAttempt = () => undefined;
function ShipmentProgress({ api, shipment, refresh }: {
  api: OrderPanelProps["api"]; shipment: Shipment; refresh: OrderPanelProps["refresh"];
}) {
  const allowed: EventStatus[] = shipment.status === "failed" ? ["returned"]
    : shipment.status === "created" ? ["picked_up", "in_transit", "delivered", "failed"]
      : shipment.status === "in_transit" || shipment.status === "picked_up" ? ["in_transit", "delivered", "failed"] : [];
  const [selected, setSelected] = useState<EventStatus | undefined>();
  const status = selected && allowed.includes(selected) ? selected : allowed[0];
  const { orderAttempts } = useAdmin();
  const scope = api.actorId + ":shipment-event:" + shipment.id;
  const attempt = useSyncExternalStore(orderAttempts.subscribe, () => orderAttempts.read(scope), emptyAttempt);
  if (!status && !attempt) return null;
  return <Action title="Cập nhật trạng thái vận đơn">
    <PersistentOrderForm scope={scope} replayable={false} disabled={!status}
      submit={status === "returned" ? "Xác nhận hàng đã về kho" : "Lưu trạng thái vận đơn"} onReconcile={refresh}
      reconcileHint="Đối chiếu thời điểm, người ghi và sự kiện trong lịch sử vận đơn với chủ shop. Chỉ trạng thái vận đơn hiện tại chưa xác định được kết quả của lần gửi cũ."
      onSaved={() => { void refresh().catch(() => {}); }}
      danger={status === "failed"} prepare={data => {
        if (!status) throw invalidField("shipment", "Vận đơn không còn thao tác cập nhật trạng thái.");
        const body: OrderSchemas["RecordShipmentEventRequest"] = {
          status, occurredAt: transactionTime(readText(data, "occurredAt")), note: readText(data, "note") || undefined
        };
        if (status === "returned" && readText(data, "returnCostVnd")) {
          body.returnCostVnd = readInteger(readText(data, "returnCostVnd"), "returnCostVnd");
        }
        return dispatch => api.shipmentEvent(shipment.id, body, dispatch.beforeDispatch);
      }}>
      {status && <>
      <div className="order-grid">
        <SelectField label="Trạng thái vận đơn mới" value={status} onChange={event => setSelected(event.target.value as EventStatus)}>
          <Options labels={Object.fromEntries(allowed.map(value => [value, label(shipmentStatuses, value)]))} />
        </SelectField>
        <Field label="Xảy ra lúc (giờ Việt Nam)" name="occurredAt" type="datetime-local" max={vietnamNow()} hint="Để trống để dùng thời điểm gửi." />
        {status === "returned" && <Field label="Phí hoàn hàng (₫)" name="returnCostVnd" type="number" min={0} step={1} />}
      </div>
      <Note label={status === "failed" ? "Lý do giao thất bại" : "Ghi chú trạng thái"} name="note" required={status === "failed"} />
      </>}
    </PersistentOrderForm>
  </Action>;
}
