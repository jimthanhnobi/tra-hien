"use client";

import { useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  History,
  Pencil,
  Plus,
  RefreshCw,
  Truck
} from "lucide-react";
import type { OrderSchemas, Shipment } from "../../lib/orders-api";
import {
  dateTime,
  invalidField,
  label,
  optionalInteger,
  readInteger,
  readText,
  shipmentStatuses,
  transactionTime,
  vietnamNow,
  vnd
} from "../../lib/orders-forms";
import {
  Alert,
  Badge,
  Button,
  CopyableText,
  Modal,
  SHIPMENT_STATUS_BADGE,
  SectionCard,
  SectionCardBody,
  SectionCardHeader
} from "../ui/index";
import type { OrderPanelProps } from "./order-detail";
import {
  DateTimeField,
  Field,
  Note,
  OrderForm,
  OrderStatusBadge,
  PersistentOrderForm,
  SelectField,
  mapToSelectOptions,
  usePendingOrderAttempt
} from "./order-ui";

export function carrierFields(data: FormData) {
  return {
    carrierName: readText(data, "carrierName"),
    trackingCode: readText(data, "trackingCode") || undefined,
    shippingCostVnd: optionalInteger(data, "shippingCostVnd"),
    note: readText(data, "note") || undefined
  };
}

export function CarrierFields() {
  return (
    <div className="space-y-3.5">
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
        <Field
          label="Hãng vận chuyển"
          name="carrierName"
          required
          maxLength={100}
        />
        <Field label="Mã vận đơn" name="trackingCode" maxLength={100} />
        <Field
          label="Phí giao thực trả (₫)"
          name="shippingCostVnd"
          type="number"
          min={0}
          step={1}
          fieldClassName="sm:col-span-2"
        />
      </div>
      <Note label="Ghi chú vận đơn" name="note" />
    </div>
  );
}

export function Shipments({ api, order, user, refresh }: OrderPanelProps) {
  const [createOpen, setCreateOpen] = useState(false);
  const writable = !order.isBackfilled && user.permissions.includes("orders.write");
  const canCreate =
    writable &&
    order.status === "confirmed" &&
    (order.paymentMethod === "cod" || order.paymentStatus === "paid");

  const reconcile = async () => {
    await refresh();
  };

  return (
    <SectionCard id="order-shipments" className="scroll-mt-28">
      <SectionCardHeader>
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-[15px] font-semibold text-[var(--fg)]">
            Vận đơn
          </h2>
          <Badge tone={order.shipments.length > 0 ? "info" : "neu"}>
            {order.shipments.length}
          </Badge>
        </div>

        {canCreate && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setCreateOpen(true)}
          >
            <Plus size={14} aria-hidden="true" />
            <span>Tạo vận đơn</span>
          </Button>
        )}
      </SectionCardHeader>

      <SectionCardBody>
        {order.shipments.length > 0 ? (
          <div className="space-y-3">
            {order.shipments.map(shipment => (
              <ShipmentCard
                key={shipment.id}
                api={api}
                shipment={shipment}
                writable={writable}
                refresh={refresh}
              />
            ))}
          </div>
        ) : (
          <p className="text-[13px] text-[var(--muted)]">Chưa có vận đơn.</p>
        )}
      </SectionCardBody>

      <Modal
        open={createOpen}
        onOpenChange={setCreateOpen}
        title="Tạo vận đơn"
        subtitle={`Đơn ${order.code}`}
        size="lg"
      >
        <OrderForm
          submit="Lưu vận đơn"
          successMessage="Đã tạo vận đơn mới."
          onReconcile={reconcile}
          onSaved={() => setCreateOpen(false)}
          footerExtra={
            <Button
              type="button"
              variant="outline"
              size="md"
              onClick={() => setCreateOpen(false)}
            >
              Đóng
            </Button>
          }
          prepare={data => {
            const body = carrierFields(data);
            return async () => {
              await api.createShipment(order.id, body);
              void refresh().catch(() => {});
            };
          }}
        >
          <Alert
            tone="info"
            description={`Thu hộ dự kiến ${vnd(order.paymentMethod === "cod" ? order.remainingToPayVnd : 0)}. Hệ thống xác nhận khi tạo vận đơn.`}
          />
          <CarrierFields />
        </OrderForm>
      </Modal>
    </SectionCard>
  );
}

function ShipmentCard({
  api,
  shipment,
  writable,
  refresh
}: {
  api: OrderPanelProps["api"];
  shipment: Shipment;
  writable: boolean;
  refresh: OrderPanelProps["refresh"];
}) {
  const [showHistory, setShowHistory] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [progressOpen, setProgressOpen] = useState(false);

  const scope = api.actorId + ":shipment-event:" + shipment.id;
  const attempt = usePendingOrderAttempt(scope);
  const hasPendingAttempt = Boolean(attempt) && attempt?.phase !== "rejected";

  const allowed: EventStatus[] =
    shipment.status === "failed"
      ? ["returned", "lost"]
      : shipment.status === "lost"
        ? ["returned"]
        : shipment.status === "created"
          ? ["picked_up", "in_transit", "delivered", "failed"]
          : shipment.status === "in_transit" || shipment.status === "picked_up"
            ? ["in_transit", "delivered", "failed"]
            : [];

  const canProgress =
    writable &&
    shipment.status !== "cancelled" &&
    (allowed.length > 0 || hasPendingAttempt);

  return (
    <article className="min-w-0 space-y-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--canvas)]/60 p-3.5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Truck
              size={15}
              aria-hidden="true"
              className="shrink-0 text-[var(--primary)]"
            />
            <strong className="text-[14px] font-semibold text-[var(--fg)]">
              {shipment.carrierName}
            </strong>
            {shipment.purpose === "replacement" && (
              <Badge tone="tea">Gửi hàng thay thế</Badge>
            )}
          </div>
          <div>
            {shipment.trackingCode ? (
              <CopyableText
                variant="code-badge"
                size="xs"
                value={shipment.trackingCode}
                label="mã vận đơn"
              />
            ) : (
              <span className="text-[12px] text-[var(--muted)]">
                Chưa có mã vận đơn
              </span>
            )}
          </div>
        </div>

        <OrderStatusBadge
          value={shipment.status}
          map={SHIPMENT_STATUS_BADGE}
        />
      </div>

      <dl className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
        <div className="rounded-[var(--radius-sm)] border border-[var(--border-soft)] bg-[var(--bg)] px-2.5 py-2">
          <dt className="text-[11.5px] text-[var(--muted)]">Tiền thu hộ</dt>
          <dd className="mt-0.5 text-[13.5px] font-semibold tabular-nums text-[var(--fg)]">
            {vnd(shipment.codAmountVnd)}
          </dd>
        </div>
        <div className="rounded-[var(--radius-sm)] border border-[var(--border-soft)] bg-[var(--bg)] px-2.5 py-2">
          <dt className="text-[11.5px] text-[var(--muted)]">
            Phí giao thực trả
          </dt>
          <dd className="mt-0.5 text-[13.5px] font-semibold tabular-nums text-[var(--fg)]">
            {vnd(shipment.shippingCostVnd)}
          </dd>
        </div>
        {shipment.returnCostVnd != null && (
          <div className="rounded-[var(--radius-sm)] border border-[var(--border-soft)] bg-[var(--bg)] px-2.5 py-2">
            <dt className="text-[11.5px] text-[var(--muted)]">Phí hoàn hàng</dt>
            <dd className="mt-0.5 text-[13.5px] font-semibold tabular-nums text-[var(--fg)]">
              {vnd(shipment.returnCostVnd)}
            </dd>
          </div>
        )}
      </dl>

      {shipment.note && (
        <p className="text-[12.5px] text-[var(--fg-2)]">{shipment.note}</p>
      )}

      {hasPendingAttempt && (
        <Alert
          tone="warn"
          description="Có yêu cầu cập nhật trạng thái vận đơn trước đó cần đối chiếu trước khi ghi sự kiện mới."
          action={
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setProgressOpen(true)}
            >
              Đối chiếu ngay
            </Button>
          }
        />
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-soft)] pt-2.5">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-expanded={showHistory}
          onClick={() => setShowHistory(v => !v)}
        >
          <History size={13} aria-hidden="true" />
          <span>Lịch sử vận đơn ({shipment.events.length})</span>
          {showHistory ? (
            <ChevronUp size={13} aria-hidden="true" />
          ) : (
            <ChevronDown size={13} aria-hidden="true" />
          )}
        </Button>

        {writable && shipment.status !== "cancelled" && (
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setEditOpen(true)}
            >
              <Pencil size={13} aria-hidden="true" />
              <span>Sửa mã và phí vận đơn</span>
            </Button>
            {canProgress && (
              <Button
                type="button"
                variant={hasPendingAttempt ? "danger" : "primary"}
                size="sm"
                onClick={() => setProgressOpen(true)}
              >
                <RefreshCw size={13} aria-hidden="true" />
                <span>Cập nhật trạng thái vận đơn</span>
              </Button>
            )}
          </div>
        )}
      </div>

      {showHistory && (
        <div className="rounded-[var(--radius-sm)] border border-[var(--border-soft)] bg-[var(--bg)] p-3">
          {shipment.events.length > 0 ? (
            <ol className="space-y-2 border-l-2 border-[var(--border)] pl-3">
              {shipment.events.map(event => (
                <li key={event.id} className="space-y-0.5 text-[12.5px]">
                  <time className="block text-[11.5px] tabular-nums text-[var(--muted)]">
                    {dateTime(event.occurredAt)}
                  </time>
                  <p className="font-medium text-[var(--fg)]">
                    {label(shipmentStatuses, event.status)}
                    {event.note && (
                      <span className="font-normal text-[var(--fg-2)]">
                        {" "}
                        · {event.note}
                      </span>
                    )}
                  </p>
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-[12.5px] text-[var(--muted)]">
              Chưa có sự kiện vận đơn.
            </p>
          )}
        </div>
      )}

      <Modal
        open={editOpen}
        onOpenChange={setEditOpen}
        title="Sửa mã và phí vận đơn"
        subtitle={shipment.carrierName}
        size="lg"
      >
        <EditShipmentForm
          api={api}
          shipment={shipment}
          refresh={refresh}
          onClose={() => setEditOpen(false)}
        />
      </Modal>

      <Modal
        open={progressOpen}
        onOpenChange={setProgressOpen}
        title="Cập nhật trạng thái vận đơn"
        subtitle={`${shipment.carrierName}${shipment.trackingCode ? " · " + shipment.trackingCode : ""}`}
        size="lg"
      >
        <ShipmentProgressForm
          api={api}
          shipment={shipment}
          allowed={allowed}
          scope={scope}
          refresh={refresh}
          onClose={() => setProgressOpen(false)}
        />
      </Modal>
    </article>
  );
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

const fieldValue = (shipment: Shipment, field: ShipmentField) =>
  String(shipment[field] ?? "");

function EditShipmentForm({
  api,
  shipment,
  refresh,
  onClose
}: {
  api: OrderPanelProps["api"];
  shipment: Shipment;
  refresh: OrderPanelProps["refresh"];
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<ShipmentDraft>();
  const fields: ShipmentField[] =
    shipment.status === "returned"
      ? ["trackingCode", "shippingCostVnd", "returnCostVnd"]
      : ["trackingCode", "shippingCostVnd"];

  function change(field: ShipmentField, value: string) {
    setDraft(current => {
      const base = current?.base ?? shipment;
      const dirty = { ...current?.dirty };
      if (value.trim() === fieldValue(shipment, field)) delete dirty[field];
      else dirty[field] = value;
      return Object.keys(dirty).length
        ? { base, dirty, conflicts: current?.conflicts ?? [] }
        : undefined;
    });
  }

  function resolve(field: ShipmentField, keepDraft: boolean) {
    setDraft(current => {
      if (!current) return current;
      const dirty = { ...current.dirty };
      if (!keepDraft) delete dirty[field];
      const conflicts = current.conflicts.filter(
        conflict => conflict !== field
      );
      return Object.keys(dirty).length
        ? { ...current, dirty, conflicts }
        : undefined;
    });
  }

  async function reconcile() {
    const latest = (await refresh()).shipments.find(
      item => item.id === shipment.id
    );
    if (!latest) {
      throw invalidField("shipment", "Vận đơn không còn trong đơn hàng.");
    }
    setDraft(current => {
      if (!current) return current;
      const dirty = { ...current.dirty };
      const conflicts: ShipmentField[] = [];
      for (const field of Object.keys(dirty) as ShipmentField[]) {
        if (dirty[field]!.trim() === fieldValue(latest, field)) {
          delete dirty[field];
        } else if (
          latest[field] !== current.base[field] ||
          current.conflicts.includes(field)
        ) {
          conflicts.push(field);
        }
      }
      return { base: latest, dirty, conflicts };
    });
  }

  return (
    <OrderForm
      submit="Lưu mã và phí"
      successMessage="Đã cập nhật mã và phí vận đơn."
      onConflict={reconcile}
      onReconcile={reconcile}
      freezeConflict
      disabled={!!draft?.conflicts.length}
      onSaved={() => {
        setDraft(undefined);
        void refresh().catch(() => {});
        onClose();
      }}
      footerExtra={
        <Button type="button" variant="outline" size="md" onClick={onClose}>
          Đóng
        </Button>
      }
      prepare={data => {
        const body: OrderSchemas["PatchShipmentRequest"] = {
          rowVersion: (draft?.base ?? shipment).rowVersion
        };
        if (draft?.dirty.trackingCode !== undefined) {
          body.trackingCode = readText(data, "trackingCode") || null;
        }
        if (draft?.dirty.shippingCostVnd !== undefined) {
          body.shippingCostVnd =
            optionalInteger(data, "shippingCostVnd") ?? null;
        }
        if (
          fields.includes("returnCostVnd") &&
          draft?.dirty.returnCostVnd !== undefined
        ) {
          body.returnCostVnd = optionalInteger(data, "returnCostVnd") ?? null;
        }
        if (Object.keys(body).length === 1) {
          throw invalidField("shipment", "Chưa có thay đổi để lưu.");
        }
        return () => api.patchShipment(shipment.id, body);
      }}
    >
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
        {fields.map(field => (
          <Field
            key={field}
            label={shipmentFields[field]}
            name={field}
            type={field === "trackingCode" ? "text" : "number"}
            maxLength={field === "trackingCode" ? 100 : undefined}
            min={field === "trackingCode" ? undefined : 0}
            step={field === "trackingCode" ? undefined : 1}
            value={draft?.dirty[field] ?? fieldValue(shipment, field)}
            disabled={draft?.conflicts.includes(field)}
            onChange={event => change(field, event.target.value)}
          />
        ))}
      </div>

      {draft?.conflicts.map(field => (
        <Alert
          key={field}
          tone="warn"
          title={`${shipmentFields[field]} đã thay đổi trên máy chủ`}
          description={`Máy chủ: ${fieldValue(draft.base, field) || "trống"} · Bản nháp: ${draft.dirty[field] || "trống"}.`}
          action={
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => resolve(field, false)}
              >
                Dùng giá trị máy chủ
              </Button>
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={() => resolve(field, true)}
              >
                Giữ giá trị đã nhập
              </Button>
            </div>
          }
        />
      ))}
    </OrderForm>
  );
}

type EventStatus = OrderSchemas["RecordShipmentEventRequest"]["status"];

function ShipmentProgressForm({
  api,
  shipment,
  allowed,
  scope,
  refresh,
  onClose
}: {
  api: OrderPanelProps["api"];
  shipment: Shipment;
  allowed: EventStatus[];
  scope: string;
  refresh: OrderPanelProps["refresh"];
  onClose: () => void;
}) {
  const [selected, setSelected] = useState<EventStatus | undefined>();
  const status =
    selected && allowed.includes(selected) ? selected : allowed[0];

  const statusOptions = mapToSelectOptions(
    Object.fromEntries(
      allowed.map(value => [value, label(shipmentStatuses, value)])
    )
  );

  return (
    <PersistentOrderForm
      scope={scope}
      replayable={false}
      disabled={!status}
      submit={
        status === "returned"
          ? "Xác nhận hàng đã về kho"
          : status === "lost"
            ? "Ghi nhận mất hàng"
            : "Lưu trạng thái vận đơn"
      }
      successMessage="Đã cập nhật trạng thái vận đơn."
      onReconcile={refresh}
      reconcileHint="Đối chiếu thời điểm, người ghi và sự kiện trong lịch sử vận đơn với chủ shop. Chỉ trạng thái vận đơn hiện tại chưa xác định được kết quả của lần gửi cũ."
      onSaved={() => {
        void refresh().catch(() => {});
        onClose();
      }}
      danger={status === "failed" || status === "lost"}
      footerExtra={
        <Button type="button" variant="outline" size="md" onClick={onClose}>
          Đóng
        </Button>
      }
      prepare={data => {
        if (!status) {
          throw invalidField(
            "shipment",
            "Vận đơn không còn thao tác cập nhật trạng thái."
          );
        }
        const body: OrderSchemas["RecordShipmentEventRequest"] = {
          status,
          occurredAt: transactionTime(readText(data, "occurredAt"), [
            shipment.createdAt,
            ...shipment.events.map(event => event.occurredAt)
          ]),
          note: readText(data, "note") || undefined
        };
        if (status === "returned" && readText(data, "returnCostVnd")) {
          body.returnCostVnd = readInteger(
            readText(data, "returnCostVnd"),
            "returnCostVnd"
          );
        }
        return dispatch =>
          api.shipmentEvent(shipment.id, body, dispatch.beforeDispatch);
      }}
    >
      {status && (
        <>
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            <SelectField
              label="Trạng thái vận đơn mới"
              value={status}
              onValueChange={val => setSelected(val as EventStatus)}
              options={statusOptions}
              searchable={false}
            />
            <DateTimeField
              label="Xảy ra lúc (giờ Việt Nam)"
              name="occurredAt"
              max={vietnamNow()}
              clearable
              hint="Để trống để dùng thời điểm gửi."
            />
            {status === "returned" && (
              <Field
                label="Phí hoàn hàng (₫)"
                name="returnCostVnd"
                type="number"
                min={0}
                step={1}
                fieldClassName="sm:col-span-2"
              />
            )}
          </div>
          {status === "lost" && (
            <Alert tone="warn">
              Dùng khi đơn vị vận chuyển làm mất cả kiện. Hàng không nhập lại kho, giá vốn của kiện
              được tính vào chi phí. Nếu sau này tìm thấy, ghi “Đã nhận hàng hoàn” để nhập lại kho.
            </Alert>
          )}
          <Note
            label={
              status === "failed"
                ? "Lý do giao thất bại"
                : status === "lost"
                  ? "Lý do mất hàng"
                  : "Ghi chú trạng thái"
            }
            name="note"
            required={status === "failed" || status === "lost"}
          />
        </>
      )}
    </PersistentOrderForm>
  );
}
