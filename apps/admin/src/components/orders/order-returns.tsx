"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  CheckCircle2,
  Eye,
  EyeOff,
  PackageCheck,
  Plus,
  RotateCcw,
  Trash2,
  Truck,
  XCircle
} from "lucide-react";
import { ApiError } from "../../lib/api";
import { OFFLINE_MESSAGE } from "../../lib/lost-answer";
import { cn } from "../../lib/cn";
import {
  ordersKey,
  privateAssetUrl,
  type Order,
  type OrderSchemas
} from "../../lib/orders-api";
import {
  dateTime,
  invalidField,
  label,
  orderErrors,
  readInteger,
  readText,
  returnReasons,
  returnResolutions,
  returnStatuses
} from "../../lib/orders-forms";
import {
  Alert,
  Badge,
  Button,
  CheckboxField,
  ConfirmDialog,
  CopyableText,
  Modal,
  RETURN_STATUS_BADGE,
  SHIPMENT_STATUS_BADGE,
  SectionCard,
  SectionCardBody,
  SectionCardHeader,
  useToast
} from "../ui/index";
import type { OrderPanelProps } from "./order-detail";
import { RefundForm } from "./order-payments";
import { CarrierFields, carrierFields } from "./order-shipments";
import {
  Field,
  Note,
  OrderError,
  OrderForm,
  OrderLoad,
  OrderStatusBadge,
  Pages,
  PersistentOrderForm,
  SelectField,
  mapToSelectOptions,
  usePendingOrderAttempt
} from "./order-ui";

const REASON_OPTIONS = mapToSelectOptions(returnReasons);
const RESOLUTION_OPTIONS = mapToSelectOptions(returnResolutions);

export function Returns(props: OrderPanelProps) {
  const { api, order, user } = props;
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<string>();
  const [createOpen, setCreateOpen] = useState(false);

  const canManage =
    user.permissions.includes("returns.write") && !order.isBackfilled;
  const createScope = user.id + ":create-return:" + order.id;
  const pendingCreate = usePendingOrderAttempt(createScope);
  const hasPendingCreate =
    Boolean(pendingCreate) && pendingCreate?.phase !== "rejected";

  const listing = useQuery({
    queryKey: [...ordersKey, "returns", order.id, page],
    queryFn: ({ signal }) => api.returns(order.id, page, signal),
    enabled: canManage,
    staleTime: 15_000,
    refetchOnWindowFocus: false
  });

  const items = listing.data?.items ?? [];
  const maxQuantities = order.lines.map(line => {
    const reserved = order.returns
      .filter(
        entry => entry.status === "requested" || entry.status === "approved"
      )
      .flatMap(entry => entry.lines)
      .filter(entry => entry.orderLineId === line.id)
      .reduce((sum, entry) => sum + entry.quantity, 0);
    return {
      line,
      max: Math.max(0, line.quantity - line.returnedQuantity - reserved)
    };
  });

  return (
    <SectionCard id="order-returns" className="scroll-mt-28">
      <SectionCardHeader>
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-[15px] font-semibold text-[var(--fg)]">
            Đổi trả và thay thế
          </h2>
          <Badge tone={order.returns.length > 0 ? "warn" : "neu"}>
            {order.returns.length}
          </Badge>
        </div>

        {canManage && (order.status === "delivered" || hasPendingCreate) && (
          <Button
            type="button"
            variant={hasPendingCreate ? "danger" : "outline"}
            size="sm"
            onClick={() => setCreateOpen(true)}
          >
            <Plus size={14} aria-hidden="true" />
            <span>
              {hasPendingCreate ? "Đối chiếu phiếu đổi trả" : "Tạo phiếu đổi trả"}
            </span>
          </Button>
        )}
      </SectionCardHeader>

      <SectionCardBody className="space-y-4">
        {hasPendingCreate && (
          <Alert
            tone="warn"
            title="Có phiếu đổi trả chưa rõ kết quả"
            description="Mở hộp thoại Tạo phiếu đổi trả để thử lại hoặc đối chiếu trước khi tạo phiếu mới."
            action={
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setCreateOpen(true)}
              >
                Mở hộp thoại
              </Button>
            }
          />
        )}

        {canManage ? (
          <OrderLoad
            pending={listing.isPending}
            error={listing.data ? undefined : listing.error}
            retry={() => void listing.refetch()}
            loadingLabel="Đang tải danh sách phiếu đổi trả…"
          >
            {items.length > 0 ? (
              <ul className="space-y-2">
                {items.map(entry => {
                  const isOpen = selected === entry.id;
                  return (
                    <li
                      key={entry.id}
                      className={cn(
                        "flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius)] border px-3.5 py-2.5 transition-colors",
                        isOpen
                          ? "border-[var(--primary)] bg-[var(--primary-soft)]/45"
                          : "border-[var(--border-soft)] bg-[var(--canvas)]/60"
                      )}
                    >
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <CopyableText
                          variant="code-badge"
                          size="xs"
                          tone="primary"
                          value={entry.code}
                          label="mã phiếu đổi trả"
                        />
                        <button
                          type="button"
                          aria-expanded={isOpen}
                          onClick={() =>
                            setSelected(current =>
                              current === entry.id ? undefined : entry.id
                            )
                          }
                          className="text-left text-[13px] font-medium text-[var(--fg)] hover:text-[var(--primary-hover)] hover:underline"
                        >
                          {entry.code} · {label(returnReasons, entry.reason)}
                        </button>
                      </div>
                      <div className="flex items-center gap-2">
                        <OrderStatusBadge
                          value={entry.status}
                          map={RETURN_STATUS_BADGE}
                        />
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() =>
                            setSelected(current =>
                              current === entry.id ? undefined : entry.id
                            )
                          }
                        >
                          {isOpen ? "Thu gọn" : "Xem chi tiết"}
                        </Button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-[13px] text-[var(--muted)]">
                Chưa có phiếu đổi trả.
              </p>
            )}
            {listing.data &&
              Number(listing.data.totalItems) > Number(listing.data.pageSize) && (
                <Pages
                  page={Number(listing.data.page)}
                  size={Number(listing.data.pageSize)}
                  total={Number(listing.data.totalItems)}
                  change={value => {
                    setPage(value);
                    setSelected(undefined);
                  }}
                />
              )}
          </OrderLoad>
        ) : order.returns.length > 0 ? (
          <ul className="divide-y divide-[var(--border-soft)] rounded-[var(--radius)] border border-[var(--border-soft)]">
            {order.returns.map(entry => (
              <li
                key={entry.id}
                className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-[13px]"
              >
                <span className="font-medium text-[var(--fg)]">
                  {entry.code} · {label(returnReasons, entry.reason)}
                </span>
                <OrderStatusBadge
                  value={entry.status}
                  map={RETURN_STATUS_BADGE}
                  fallbackLabel={label(returnStatuses, entry.status)}
                />
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[13px] text-[var(--muted)]">
            Chưa có phiếu đổi trả.
          </p>
        )}

        {canManage && selected && (
          <ReturnDetails key={selected} {...props} id={selected} />
        )}
      </SectionCardBody>

      <Modal
        open={createOpen}
        onOpenChange={setCreateOpen}
        title="Tạo phiếu đổi trả"
        subtitle={`Đơn ${order.code}`}
        size="xl"
      >
        <CreateReturnForm
          {...props}
          scope={createScope}
          quantities={maxQuantities}
          onClose={() => setCreateOpen(false)}
          onSaved={id => {
            setSelected(id);
            setCreateOpen(false);
          }}
        />
      </Modal>
    </SectionCard>
  );
}

function CreateReturnForm({
  api,
  order,
  user,
  refresh,
  scope,
  quantities,
  onSaved,
  onClose
}: OrderPanelProps & {
  scope: string;
  quantities: { line: Order["lines"][number]; max: number }[];
  onSaved: (id: string) => void;
  onClose: () => void;
}) {
  const toast = useToast();
  const overrideId = useId();
  const [assets, setAssets] = useState<{ id: string; fileName: string }[]>([]);
  const [override, setOverride] = useState(false);
  const incoming = useRef(false);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<unknown>();

  return (
    <PersistentOrderForm<OrderSchemas["ReturnSummary"]>
      scope={scope}
      reconcileHref={"/orders/" + order.id}
      onReconcile={() => Promise.all([refresh(), api.returns(order.id, 1)])}
      submit="Lưu phiếu đổi trả"
      silentToast
      disabled={uploading || !quantities.some(item => item.max > 0)}
      footerExtra={
        <Button type="button" variant="outline" size="md" onClick={onClose}>
          Đóng
        </Button>
      }
      onSaved={result => {
        toast.success(
          `Đã tạo phiếu đổi trả ${result.code}`,
          "Phiếu đã được ghi nhận vào đơn hàng."
        );
        onSaved(result.id);
        void refresh().catch(() => {});
      }}
      prepare={data => {
        const lines = quantities.flatMap(({ line, max }) => {
          const raw = readText(data, "return-" + line.id);
          if (!raw || raw === "0") return [];
          return [
            {
              orderLineId: line.id,
              quantity: readInteger(raw, "returnQuantity", 1, max)
            }
          ];
        });
        if (!lines.length) {
          throw invalidField("lines", "Chọn ít nhất một dòng hàng cần đổi trả.");
        }
        if (!assets.length && !override) {
          throw invalidField(
            "evidence",
            "Cần ít nhất một ảnh hoặc video bằng chứng."
          );
        }
        const body: OrderSchemas["CreateReturnRequest"] = {
          orderId: order.id,
          reason: readText(data, "reason"),
          description: readText(data, "description"),
          lines,
          evidenceAssetIds: assets.map(asset => asset.id),
          ...(override ? { overrideReason: readText(data, "override") } : {})
        };
        const key = crypto.randomUUID();
        return dispatch => api.createReturn(body, key, dispatch);
      }}
    >
      <SelectField
        label="Lý do đổi trả"
        name="reason"
        defaultValue="damaged_in_transit"
        options={REASON_OPTIONS}
        searchable={false}
      />
      <Note name="description" label="Mô tả tình trạng" required />

      {!quantities.some(item => item.max > 0) ? (
        <Alert
          tone="warn"
          description="Không còn số lượng có thể yêu cầu đổi trả."
        />
      ) : (
        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
          {quantities
            .filter(item => item.max > 0)
            .map(({ line, max }) => (
              <Field
                key={line.id}
                label={line.productName + " · " + line.sku}
                name={"return-" + line.id}
                type="number"
                min={0}
                max={max}
                step={1}
                defaultValue={0}
                hint={"Có thể yêu cầu tối đa " + max}
              />
            ))}
        </div>
      )}

      <div className="space-y-2.5">
        <Field
          label="Ảnh hoặc video bằng chứng"
          name="order-evidence"
          type="file"
          multiple
          accept="image/jpeg,image/png,image/webp,image/avif,video/mp4,video/quicktime"
          onChange={async event => {
            if (incoming.current) return;
            const files = Array.from(event.target.files ?? []);
            event.target.value = "";
            if (!files.length) return;
            incoming.current = true;
            setUploading(true);
            setUploadError(undefined);
            try {
              for (const file of files) {
                const id = await api.uploadEvidence(file);
                setAssets(previous => [
                  ...previous,
                  { id, fileName: file.name }
                ]);
              }
            } catch (failure) {
              setUploadError(failure);
            } finally {
              setUploading(false);
              incoming.current = false;
            }
          }}
        />
        {uploading && (
          <p role="status" className="text-[12.5px] text-[var(--muted)]">
            Đang tải bằng chứng…
          </p>
        )}
        <OrderError error={uploadError} />
        {assets.length > 0 && (
          <ul className="divide-y divide-[var(--border-soft)] rounded-[var(--radius-sm)] border border-[var(--border-soft)] bg-[var(--canvas)]">
            {assets.map(asset => (
              <li
                key={asset.id}
                className="flex items-center justify-between gap-2 px-3 py-2 text-[12.5px]"
              >
                <span className="truncate font-medium text-[var(--fg)]">
                  {asset.fileName}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label={"Bỏ bằng chứng " + asset.fileName}
                  onClick={() =>
                    setAssets(previous =>
                      previous.filter(entry => entry.id !== asset.id)
                    )
                  }
                >
                  <Trash2 size={13} aria-hidden="true" />
                  <span>Bỏ tệp</span>
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {user.roles.includes("owner") && (
        <div className="space-y-3 rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--canvas)] p-3.5">
          <CheckboxField
            id={overrideId}
            label="Áp dụng ngoại lệ khi quá hạn hoặc thiếu bằng chứng"
            checked={override}
            onChange={setOverride}
          />
          {override && <Note label="Lý do ngoại lệ" name="override" required />}
        </div>
      )}
    </PersistentOrderForm>
  );
}

type ReturnModalKind =
  | null
  | "approve"
  | "reject"
  | "refund"
  | "replacement"
  | "switch-refund";

function ReturnDetails(props: OrderPanelProps & { id: string }) {
  const { api, id, user, order, refresh } = props;
  const toast = useToast();
  const [activeModal, setActiveModal] = useState<ReturnModalKind>(null);
  const [confirmAction, setConfirmAction] = useState<
    null | "receive-goods" | "resolve"
  >(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [confirmError, setConfirmError] = useState<unknown>();

  const detail = useQuery({
    queryKey: [...ordersKey, "return", id],
    queryFn: ({ signal }) => api.getReturn(id, signal),
    staleTime: 15_000,
    refetchOnWindowFocus: false
  });
  const refreshReturn = () => detail.refetch({ throwOnError: true });
  const reconcile = async () => {
    await Promise.all([refreshReturn(), refresh()]);
  };

  const data = detail.data;
  if (!data) {
    return (
      <OrderLoad
        pending={detail.isPending}
        error={detail.error}
        retry={() => void detail.refetch()}
        loadingLabel="Đang tải chi tiết phiếu đổi trả…"
      >
        {null}
      </OrderLoad>
    );
  }

  const entry = data.return;
  const refunds =
    user.roles.includes("owner") && user.permissions.includes("refunds.write");
  const requested = entry.status === "requested";
  const approved = entry.status === "approved";
  const replacement = approved && entry.resolution === "replacement";
  const refund = approved && entry.resolution === "refund";
  const canSendOrSwitch =
    replacement &&
    data.shipments.every(shipment => shipment.status === "returned" || shipment.status === "lost");

  async function executeConfirm(action: "receive-goods" | "resolve") {
    setConfirmBusy(true);
    setConfirmError(undefined);
    try {
      await api.finishReturn(id, action, entry.rowVersion);
      setConfirmAction(null);
      toast.success(
        action === "receive-goods"
          ? "Đã xác nhận nhận hàng gốc về kho."
          : "Đã chốt phiếu hoàn 0 ₫."
      );
      void reconcile().catch(() => {});
    } catch (failure) {
      setConfirmError(failure);
      setConfirmAction(null);
      const message =
        failure instanceof ApiError && orderErrors[failure.code]
          ? orderErrors[failure.code]
          : failure instanceof ApiError
            ? failure.message
            : OFFLINE_MESSAGE;
      toast.error("Không thể thực hiện thao tác", message);
      void refreshReturn().catch(() => {});
    } finally {
      setConfirmBusy(false);
    }
  }

  return (
    <article
      aria-label={"Chi tiết phiếu " + entry.code}
      className="min-w-0 space-y-4 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--canvas)]/70 p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[var(--border-soft)] pb-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-[15px] font-semibold text-[var(--fg)]">
              {entry.code}
            </h3>
            <CopyableText
              variant="code-badge"
              size="xs"
              value={entry.code}
              label="mã phiếu đổi trả"
            />
            <OrderStatusBadge value={entry.status} map={RETURN_STATUS_BADGE} />
            {data.goodsReceived && (
              <Badge tone="ok">Đã nhận hàng gốc về kho</Badge>
            )}
          </div>
          <p className="text-[12.5px] text-[var(--muted)]">
            {dateTime(entry.requestedAt)} · {label(returnReasons, entry.reason)}
            {entry.resolution && " · " + label(returnResolutions, entry.resolution)}
          </p>
        </div>
      </div>

      <div className="space-y-1.5 text-[13px] text-[var(--fg-2)]">
        <p>{data.description}</p>
        {data.decisionNote && (
          <p className="text-[12.5px] text-[var(--muted)]">
            Ghi chú quyết định: {data.decisionNote}
          </p>
        )}
      </div>

      <div className="space-y-1.5">
        <h4 className="text-[12.5px] font-semibold uppercase tracking-wide text-[var(--faint)]">
          Dòng hàng đổi trả
        </h4>
        <ul className="divide-y divide-[var(--border-soft)] rounded-[var(--radius-sm)] border border-[var(--border-soft)] bg-[var(--bg)]">
          {data.lines.map(item => {
            const sku =
              order.lines.find(line => line.id === item.orderLineId)?.sku ??
              "Dòng hàng";
            return (
              <li
                key={item.orderLineId}
                className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-[13px]"
              >
                <span className="font-medium text-[var(--fg)]">
                  {sku} × <span className="tabular-nums">{item.quantity}</span>
                </span>
                {(approved || entry.status === "resolved") && (
                  <Badge tone={item.restockable ? "ok" : "neu"}>
                    {item.restockable ? "Có thể nhập kho" : "Không nhập kho"}
                  </Badge>
                )}
              </li>
            );
          })}
        </ul>
      </div>

      <div className="space-y-2">
        <h4 className="text-[12.5px] font-semibold uppercase tracking-wide text-[var(--faint)]">
          Bằng chứng
        </h4>
        {data.evidence.length > 0 ? (
          <ul className="flex flex-wrap gap-2">
            {data.evidence.map((item, index) => (
              <EvidencePreview
                key={item.id}
                item={item}
                index={index}
                reload={async () => {
                  const fresh = await refreshReturn();
                  return fresh.data?.evidence.find(
                    asset => asset.id === item.id
                  );
                }}
              />
            ))}
          </ul>
        ) : (
          <p className="text-[12.5px] text-[var(--muted)]">
            Phiếu không đính kèm bằng chứng.
          </p>
        )}
      </div>

      <OrderError error={detail.error ?? confirmError} />

      {data.shipments.length > 0 && (
        <div className="space-y-1.5">
          <h4 className="text-[12.5px] font-semibold uppercase tracking-wide text-[var(--faint)]">
            Vận đơn thay thế
          </h4>
          <ul className="divide-y divide-[var(--border-soft)] rounded-[var(--radius-sm)] border border-[var(--border-soft)] bg-[var(--bg)]">
            {data.shipments.map(shipment => {
              const tracking = order.shipments.find(
                item => item.id === shipment.id
              )?.trackingCode;
              return (
                <li
                  key={shipment.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-[12.5px]"
                >
                  {tracking ? (
                    <CopyableText
                      variant="code-badge"
                      size="xs"
                      value={tracking}
                      label="mã vận đơn thay thế"
                    />
                  ) : (
                    <span className="text-[var(--muted)]">
                      Chưa có mã vận đơn
                    </span>
                  )}
                  <OrderStatusBadge
                    value={shipment.status}
                    map={SHIPMENT_STATUS_BADGE}
                  />
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 border-t border-[var(--border-soft)] pt-3">
        {requested && (
          <>
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={() => setActiveModal("approve")}
            >
              <CheckCircle2 size={14} aria-hidden="true" />
              <span>Duyệt phiếu</span>
            </Button>
            <Button
              type="button"
              variant="danger"
              size="sm"
              onClick={() => setActiveModal("reject")}
            >
              <XCircle size={14} aria-hidden="true" />
              <span>Từ chối phiếu</span>
            </Button>
          </>
        )}

        {!data.goodsReceived &&
          (approved || entry.status === "resolved") &&
          data.lines.some(item => item.restockable) && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setConfirmAction("receive-goods")}
            >
              <PackageCheck size={14} aria-hidden="true" />
              <span>Nhận hàng gốc về kho</span>
            </Button>
          )}

        {refund && refunds && order.netPaidVnd > 0 && (
          <Button
            type="button"
            variant="primary"
            size="sm"
            onClick={() => setActiveModal("refund")}
          >
            <RotateCcw size={14} aria-hidden="true" />
            <span>Hoàn tiền cho phiếu</span>
          </Button>
        )}

        {refund && refunds && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setConfirmAction("resolve")}
          >
            <CheckCircle2 size={14} aria-hidden="true" />
            <span>Chốt phiếu hoàn 0 ₫</span>
          </Button>
        )}

        {canSendOrSwitch && (
          <>
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={() => setActiveModal("replacement")}
            >
              <Truck size={14} aria-hidden="true" />
              <span>Gửi hàng thay thế</span>
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setActiveModal("switch-refund")}
            >
              <RotateCcw size={14} aria-hidden="true" />
              <span>Đổi phương án sang hoàn tiền</span>
            </Button>
          </>
        )}

        {replacement && !canSendOrSwitch && (
          <p className="text-[12.5px] text-[var(--muted)]">
            Hoàn tất vận đơn thay thế đang mở ở mục Vận đơn trước khi xử lý
            tiếp.
          </p>
        )}
      </div>

      <Modal
        open={activeModal === "approve"}
        onOpenChange={open => !open && setActiveModal(null)}
        title="Duyệt phiếu đổi trả"
        subtitle={entry.code}
        size="lg"
      >
        <ApproveReturnForm
          api={api}
          order={order}
          data={data}
          id={id}
          version={entry.rowVersion}
          reload={async () => {
            await refreshReturn();
          }}
          afterSave={() => {
            setActiveModal(null);
            void reconcile().catch(() => {});
          }}
          onClose={() => setActiveModal(null)}
        />
      </Modal>

      <Modal
        open={activeModal === "reject"}
        onOpenChange={open => !open && setActiveModal(null)}
        title="Từ chối phiếu đổi trả"
        subtitle={entry.code}
        size="md"
      >
        <ReturnAction
          submit="Xác nhận từ chối"
          successMessage="Đã từ chối phiếu đổi trả."
          danger
          version={entry.rowVersion}
          reload={async () => {
            await refreshReturn();
          }}
          afterSave={() => {
            setActiveModal(null);
            void reconcile().catch(() => {});
          }}
          onClose={() => setActiveModal(null)}
          prepare={(form, rowVersion) => {
            const note = readText(form, "note");
            return () => api.rejectReturn(id, { rowVersion, note });
          }}
        >
          <Note name="note" label="Lý do từ chối" required />
        </ReturnAction>
      </Modal>

      <Modal
        open={activeModal === "refund"}
        onOpenChange={open => !open && setActiveModal(null)}
        title="Hoàn tiền cho phiếu đổi trả"
        subtitle={entry.code}
        size="lg"
      >
        <RefundForm
          {...props}
          kinds={{ return: "Hoàn do trả hàng" }}
          returnRequestId={id}
          onClose={() => setActiveModal(null)}
          afterSave={() => {
            setActiveModal(null);
            void refreshReturn().catch(() => {});
          }}
        />
      </Modal>

      <Modal
        open={activeModal === "replacement"}
        onOpenChange={open => !open && setActiveModal(null)}
        title="Gửi hàng thay thế"
        subtitle={entry.code}
        size="lg"
      >
        <ReturnAction
          submit="Tạo vận đơn thay thế"
          successMessage="Đã tạo vận đơn thay thế."
          version={entry.rowVersion}
          reload={async () => {
            await refreshReturn();
          }}
          afterSave={() => {
            setActiveModal(null);
            void reconcile().catch(() => {});
          }}
          onClose={() => setActiveModal(null)}
          prepare={(form, rowVersion) => {
            const body = { rowVersion, ...carrierFields(form) };
            return () => api.createReplacement(id, body);
          }}
        >
          <CarrierFields />
        </ReturnAction>
      </Modal>

      <Modal
        open={activeModal === "switch-refund"}
        onOpenChange={open => !open && setActiveModal(null)}
        title="Đổi phương án sang hoàn tiền"
        subtitle={entry.code}
        size="md"
      >
        <ReturnAction
          submit="Xác nhận đổi phương án"
          successMessage="Đã chuyển phương án xử lý sang hoàn tiền."
          version={entry.rowVersion}
          reload={async () => {
            await refreshReturn();
          }}
          afterSave={() => {
            setActiveModal(null);
            void reconcile().catch(() => {});
          }}
          onClose={() => setActiveModal(null)}
          prepare={(form, rowVersion) => {
            const body = {
              rowVersion,
              resolution: "refund",
              lines: [],
              note: readText(form, "note")
            };
            return () => api.approveReturn(id, body);
          }}
        >
          <Note name="note" label="Lý do đổi phương án" required />
        </ReturnAction>
      </Modal>

      <ConfirmDialog
        open={confirmAction === "receive-goods"}
        onOpenChange={open => !open && setConfirmAction(null)}
        title="Xác nhận đã nhận hàng gốc về kho?"
        description={`Xác nhận đã nhận đủ hàng gốc của phiếu ${entry.code} về kho để cập nhật tồn kho đối với các dòng có thể nhập lại.`}
        confirmLabel="Xác nhận đã nhận hàng gốc"
        busy={confirmBusy}
        onConfirm={() => void executeConfirm("receive-goods")}
      />

      <ConfirmDialog
        open={confirmAction === "resolve"}
        onOpenChange={open => !open && setConfirmAction(null)}
        title="Chốt phiếu hoàn 0 ₫?"
        description="Chỉ chốt khi hệ thống xác nhận toàn bộ quyền hoàn tiền hàng và phí giao hàng đã bằng 0."
        confirmLabel="Xác nhận chốt 0 ₫"
        busy={confirmBusy}
        onConfirm={() => void executeConfirm("resolve")}
      />
    </article>
  );
}

function ApproveReturnForm({
  api,
  order,
  data,
  id,
  version,
  reload,
  afterSave,
  onClose
}: {
  api: OrderPanelProps["api"];
  order: Order;
  data: Awaited<ReturnType<OrderPanelProps["api"]["getReturn"]>>;
  id: string;
  version: string;
  reload: () => Promise<void>;
  afterSave: () => void;
  onClose: () => void;
}) {
  const [restockMap, setRestockMap] = useState<Record<string, boolean>>({});
  return (
    <ReturnAction
      submit="Duyệt đổi trả"
      successMessage="Đã duyệt phiếu đổi trả."
      version={version}
      reload={reload}
      afterSave={afterSave}
      onClose={onClose}
      prepare={(form, rowVersion) => {
        const body = {
          rowVersion,
          resolution: readText(form, "resolution"),
          note: readText(form, "note") || undefined,
          lines: data.lines.map(item => ({
            orderLineId: item.orderLineId,
            restockable: Boolean(restockMap[item.orderLineId])
          }))
        };
        return () => api.approveReturn(id, body);
      }}
    >
      <SelectField
        label="Phương án xử lý"
        name="resolution"
        defaultValue="refund"
        options={RESOLUTION_OPTIONS}
        searchable={false}
      />
      <div className="space-y-2 rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--canvas)] p-3">
        <p className="text-[12.5px] font-medium text-[var(--fg)]">
          Đánh dấu hàng có thể nhập lại kho
        </p>
        {data.lines.map(item => {
          const sku =
            order.lines.find(line => line.id === item.orderLineId)?.sku ??
            "Dòng hàng";
          return (
            <CheckboxField
              key={item.orderLineId}
              id={`restock-${item.orderLineId}`}
              label={`Có thể nhập lại · ${sku}`}
              checked={Boolean(restockMap[item.orderLineId])}
              onChange={checked =>
                setRestockMap(prev => ({
                  ...prev,
                  [item.orderLineId]: checked
                }))
              }
            />
          );
        })}
      </div>
      <Note name="note" label="Ghi chú duyệt" />
    </ReturnAction>
  );
}

function ReturnAction({
  submit,
  successMessage,
  prepare,
  version,
  reload,
  afterSave,
  onClose,
  children,
  danger
}: {
  submit: string;
  successMessage?: string;
  prepare: (body: FormData, version: string) => () => Promise<unknown>;
  version: string;
  reload: () => Promise<void>;
  afterSave: () => void;
  onClose?: () => void;
  children?: ReactNode;
  danger?: boolean;
}) {
  return (
    <OrderForm
      submit={submit}
      successMessage={successMessage}
      danger={danger}
      footerExtra={
        onClose ? (
          <Button type="button" variant="outline" size="md" onClick={onClose}>
            Đóng
          </Button>
        ) : undefined
      }
      prepare={body => {
        const send = prepare(body, version);
        return async () => {
          await send();
          afterSave();
        };
      }}
      onConflict={reload}
      onReconcile={reload}
    >
      {children}
    </OrderForm>
  );
}

function EvidencePreview({
  item,
  index,
  reload
}: {
  item: OrderSchemas["ReturnEvidenceView"];
  index: number;
  reload: () => Promise<OrderSchemas["ReturnEvidenceView"] | undefined>;
}) {
  const [error, setError] = useState<unknown>();
  const [pending, setPending] = useState(false);
  const [preview, setPreview] = useState<{
    objectUrl: string;
    video: boolean;
  }>();
  const current = useRef<AbortController | null>(null);
  useEffect(() => () => {
    current.current?.abort();
  }, []);
  useEffect(() => () => {
    if (preview) URL.revokeObjectURL(preview.objectUrl);
  }, [preview]);

  async function view() {
    if (current.current) return;
    const controller = new AbortController();
    current.current = controller;
    setPending(true);
    setError(undefined);
    try {
      const asset =
        !error && privateAssetUrl(item.url, item.expiresAt)
          ? item
          : await reload();
      const url = asset && privateAssetUrl(asset.url, asset.expiresAt);
      if (!url || !asset) throw new Error();
      const response = await fetch(url, {
        credentials: "omit",
        referrerPolicy: "no-referrer",
        redirect: "error",
        cache: "no-store",
        signal: controller.signal
      });
      if (!response.ok) throw new Error();
      const blob = await response.blob();
      const video = /^video\/(mp4|quicktime)$/.test(asset.mimeType);
      const image = /^image\/(jpeg|png|webp|avif)$/.test(asset.mimeType);
      if (
        (!video && !image) ||
        blob.type !== asset.mimeType ||
        blob.size !== Number(asset.byteSize)
      ) {
        throw new Error();
      }
      if (!controller.signal.aborted) {
        setPreview({ objectUrl: URL.createObjectURL(blob), video });
      }
    } catch {
      if (!controller.signal.aborted) {
        setError(new ApiError(503, { code: "evidence_read_failed" }));
      }
    } finally {
      current.current = null;
      if (!controller.signal.aborted) setPending(false);
    }
  }

  return (
    <li className="space-y-2">
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={pending}
        aria-expanded={!!preview}
        onClick={() => {
          if (preview) setPreview(undefined);
          else void view();
        }}
      >
        {preview ? (
          <EyeOff size={13} aria-hidden="true" />
        ) : (
          <Eye size={13} aria-hidden="true" />
        )}
        <span>
          {pending
            ? "Đang tải bằng chứng "
            : preview
              ? "Ẩn bằng chứng "
              : "Xem bằng chứng "}
          {index + 1}
        </span>
      </Button>
      {preview &&
        (preview.video ? (
          <video
            className="max-h-72 max-w-full rounded-[var(--radius)] border border-[var(--border)] bg-black"
            src={preview.objectUrl}
            controls
            aria-label={"Video bằng chứng " + (index + 1)}
          />
        ) : (
          // Blob is local to this view and cannot use image optimization.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            className="max-h-72 max-w-full rounded-[var(--radius)] border border-[var(--border)] object-contain"
            src={preview.objectUrl}
            alt={"Ảnh bằng chứng " + (index + 1)}
          />
        ))}
      <OrderError error={error} />
    </li>
  );
}
