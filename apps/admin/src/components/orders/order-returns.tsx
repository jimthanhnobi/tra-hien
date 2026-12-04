"use client";

import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ApiError } from "../../lib/api";
import { type Order, type OrderSchemas, ordersKey, privateAssetUrl } from "../../lib/orders-api";
import { dateTime, invalidField, label, readInteger, readText, returnReasons, returnResolutions, returnStatuses, shipmentStatuses } from "../../lib/orders-forms";
import { Feedback } from "../ui";
import type { OrderPanelProps } from "./order-detail";
import { RefundForm } from "./order-payments";
import { CarrierFields, carrierFields } from "./order-shipments";
import { Field, Action, Note, Options, OrderError, OrderForm, OrderLoad, Pages, PersistentOrderForm, SelectField, Status } from "./order-ui";

export function Returns(props: OrderPanelProps) {
  const { api, order, user } = props;
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<string>();
  const canManage = user.permissions.includes("returns.write") && !order.isBackfilled;
  const listing = useQuery({
    queryKey: [...ordersKey, "returns", order.id, page],
    queryFn: ({ signal }) => api.returns(order.id, page, signal),
    enabled: canManage
  });
  const items = listing.data?.items ?? [];
  const maxQuantities = order.lines.map(line => {
    const reserved = order.returns.filter(entry => entry.status === "requested" || entry.status === "approved")
      .flatMap(entry => entry.lines).filter(entry => entry.orderLineId === line.id)
      .reduce((sum, entry) => sum + entry.quantity, 0);
    return { line, max: Math.max(0, line.quantity - line.returnedQuantity - reserved) };
  });
  return <section className="panel order-panel"><h2>Đổi trả và thay thế</h2>
    {canManage && order.status === "delivered" && <Action title="Tạo phiếu đổi trả">
      <CreateReturn {...props} quantities={maxQuantities} onSaved={setSelected} />
    </Action>}
    {canManage ? <OrderLoad pending={listing.isPending} error={listing.data ? undefined : listing.error} retry={() => void listing.refetch()}>
      {items.length ? <ul className="order-list">{items.map(entry => <li key={entry.id}>
        <div className="order-heading"><button type="button" className="button secondary" aria-expanded={selected === entry.id}
          onClick={() => setSelected(current => current === entry.id ? undefined : entry.id)}>{entry.code} · {label(returnReasons, entry.reason)}</button>
          <Status value={entry.status} labels={returnStatuses} /></div>
      </li>)}</ul> : <p>Chưa có phiếu đổi trả.</p>}
      {listing.data && Number(listing.data.totalItems) > Number(listing.data.pageSize) && <Pages
        page={Number(listing.data.page)} size={Number(listing.data.pageSize)} total={Number(listing.data.totalItems)}
        change={value => { setPage(value); setSelected(undefined); }} />}
    </OrderLoad> : order.returns.length ? <ul className="order-list">
      {order.returns.map(entry => <li key={entry.id}>{entry.code} · {label(returnReasons, entry.reason)} · {label(returnStatuses, entry.status)}</li>)}
    </ul> : <p>Chưa có phiếu đổi trả.</p>}
    {canManage && selected && <ReturnDetails key={selected} {...props} id={selected} />}
  </section>;
}

function CreateReturn({ api, order, user, refresh, quantities, onSaved }: OrderPanelProps & {
  quantities: { line: Order["lines"][number]; max: number }[]; onSaved: (id: string) => void;
}) {
  const [assets, setAssets] = useState<{ id: string; fileName: string }[]>([]);
  const [override, setOverride] = useState(false);
  const incoming = useRef(false);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<unknown>();
  const [created, setCreated] = useState<string>();
  if (created) return <div className="order-form-section"><Feedback>Phiếu {created} đã có trong đơn.</Feedback>
    <button className="button secondary" onClick={() => { setAssets([]); setOverride(false); setCreated(undefined); }}>Tạo phiếu khác</button>
  </div>;
  return <PersistentOrderForm<OrderSchemas["ReturnSummary"]> scope={user.id + ":create-return:" + order.id}
    reconcileHref={"/orders/" + order.id} onReconcile={() => Promise.all([refresh(), api.returns(order.id, 1)])}
    submit="Lưu phiếu đổi trả"
    disabled={uploading || !quantities.some(item => item.max > 0)}
    onSaved={result => {
      setCreated(result.code);
      onSaved(result.id);
      void refresh().catch(() => {});
    }} prepare={data => {
    const lines = quantities.flatMap(({ line, max }) => {
      const raw = readText(data, "return-" + line.id);
      if (!raw || raw === "0") return [];
      return [{ orderLineId: line.id, quantity: readInteger(raw, "returnQuantity", 1, max) }];
    });
    if (!lines.length) throw invalidField("lines", "Chọn ít nhất một dòng hàng cần đổi trả.");
    if (!assets.length && !override) throw invalidField("evidence", "Cần ít nhất một ảnh hoặc video bằng chứng.");
    const body: OrderSchemas["CreateReturnRequest"] = {
      orderId: order.id, reason: readText(data, "reason"), description: readText(data, "description"), lines,
      evidenceAssetIds: assets.map(asset => asset.id),
      ...(override ? { overrideReason: readText(data, "override") } : {})
    };
    const key = crypto.randomUUID();
    return dispatch => api.createReturn(body, key, dispatch);
  }}>
    <SelectField label="Lý do đổi trả" name="reason"><Options labels={returnReasons} /></SelectField>
    <Note name="description" label="Mô tả tình trạng" required />
    {!quantities.some(item => item.max > 0) && <p>Không còn số lượng có thể yêu cầu đổi trả.</p>}
    <div className="order-grid">
      {quantities.filter(item => item.max > 0).map(({ line, max }) =>
        <Field key={line.id} label={line.productName + " · " + line.sku} name={"return-" + line.id}
          type="number" min={0} max={max} step={1} defaultValue={0} hint={"Có thể yêu cầu tối đa " + max} />)}
    </div>
    <Field label="Ảnh hoặc video bằng chứng" name="order-evidence" type="file" multiple
      accept="image/jpeg,image/png,image/webp,image/avif,video/mp4,video/quicktime" onChange={async event => {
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
            setAssets(previous => [...previous, { id, fileName: file.name }]);
          }
        } catch (failure) { setUploadError(failure); }
        finally { setUploading(false); incoming.current = false; }
      }} />
    {uploading && <p role="status">Đang tải bằng chứng…</p>}
    <OrderError error={uploadError} />
    {assets.length > 0 && <ul className="order-list">{assets.map(asset => <li className="order-heading" key={asset.id}>
      <span>{asset.fileName}</span><button type="button" className="button secondary" aria-label={"Bỏ bằng chứng " + asset.fileName}
        onClick={() => setAssets(previous => previous.filter(entry => entry.id !== asset.id))}>Bỏ tệp</button>
    </li>)}</ul>}
    {user.roles.includes("owner") && <>
      <label className="order-check"><input type="checkbox" checked={override} onChange={event => setOverride(event.target.checked)} />
        Áp dụng ngoại lệ khi quá hạn hoặc thiếu bằng chứng</label>
      {override && <Note label="Lý do ngoại lệ" name="override" required />}
    </>}
  </PersistentOrderForm>;
}

function ReturnDetails(props: OrderPanelProps & { id: string }) {
  const { api, id, user, order, refresh } = props;
  const detail = useQuery({ queryKey: [...ordersKey, "return", id], queryFn: ({ signal }) => api.getReturn(id, signal) });
  const refreshReturn = () => detail.refetch({ throwOnError: true });
  const reconcile = async () => { await Promise.all([refreshReturn(), refresh()]); };
  const data = detail.data;
  if (!data) return <OrderLoad pending={detail.isPending} error={detail.error} retry={() => void detail.refetch()}>{null}</OrderLoad>;
  const entry = data.return;
  const refunds = user.roles.includes("owner") && user.permissions.includes("refunds.write");
  const requested = entry.status === "requested";
  const approved = entry.status === "approved";
  const replacement = approved && entry.resolution === "replacement";
  const refund = approved && entry.resolution === "refund";
  const canSendOrSwitch = replacement && data.shipments.every(shipment => shipment.status === "returned");

  const versioned = (submit: string, prepare: (body: FormData, version: string) => () => Promise<unknown>, children?: React.ReactNode, danger?: boolean) =>
    <ReturnAction submit={submit} prepare={prepare} version={entry.rowVersion}
      reload={async () => { await refreshReturn(); }} afterSave={() => { void reconcile().catch(() => {}); }}
      danger={danger}>{children}</ReturnAction>;

  return <article className="order-form-section" aria-label={"Chi tiết phiếu " + entry.code}>
    <div className="order-heading"><h3>{entry.code}</h3><Status value={entry.status} labels={returnStatuses} /></div>
    <p>{dateTime(entry.requestedAt)} · {label(returnReasons, entry.reason)}{entry.resolution && " · " + label(returnResolutions, entry.resolution)}</p>
    <p>{data.description}</p>
    {data.decisionNote && <p>{data.decisionNote}</p>}
    {data.goodsReceived && <p>Đã nhận hàng gốc về kho.</p>}
    <ul className="order-list">{data.lines.map(item => <li key={item.orderLineId}>
      {order.lines.find(line => line.id === item.orderLineId)?.sku ?? "Dòng hàng"} × {item.quantity}
      {(approved || entry.status === "resolved") && (item.restockable ? " · Có thể nhập kho" : " · Không nhập kho")}
    </li>)}</ul>
    <h4>Bằng chứng</h4>
    {data.evidence.length ? <ul className="order-list">{data.evidence.map((item, index) =>
      <EvidencePreview key={item.id} item={item} index={index} reload={async () => {
        const fresh = await refreshReturn();
        return fresh.data?.evidence.find(asset => asset.id === item.id);
      }} />)}</ul> : <p>Phiếu không đính kèm bằng chứng.</p>}
    <OrderError error={detail.error} />
    {data.shipments.length > 0 && <><h4>Vận đơn thay thế</h4>
      <ul className="order-list">{data.shipments.map(shipment => <li key={shipment.id}>
        {order.shipments.find(item => item.id === shipment.id)?.trackingCode || "Chưa có mã vận đơn"} · {label(shipmentStatuses, shipment.status)}
      </li>)}</ul></>}
    <div className="order-disclosures">
      {requested && <Action title="Duyệt phiếu">{versioned("Duyệt đổi trả", (form, rowVersion) => {
        const body = { rowVersion, resolution: readText(form, "resolution"), note: readText(form, "note") || undefined,
          lines: data.lines.map(item => ({ orderLineId: item.orderLineId, restockable: form.has("restock-" + item.orderLineId) })) };
        return () => api.approveReturn(id, body);
      }, <>
        <SelectField label="Phương án xử lý" name="resolution"><Options labels={returnResolutions} /></SelectField>
        {data.lines.map(item => <label className="order-check" key={item.orderLineId}>
          <input type="checkbox" name={"restock-" + item.orderLineId} />
          Có thể nhập lại · {order.lines.find(line => line.id === item.orderLineId)?.sku ?? "Dòng hàng"}
        </label>)}
        <Note name="note" label="Ghi chú duyệt" />
      </>)}</Action>}
      {requested && <Action title="Từ chối phiếu">{versioned("Xác nhận từ chối", (form, rowVersion) => {
        const note = readText(form, "note");
        return () => api.rejectReturn(id, { rowVersion, note });
      }, <Note name="note" label="Lý do từ chối" required />, true)}</Action>}
      {!data.goodsReceived && (approved || entry.status === "resolved") && data.lines.some(item => item.restockable)
        && <Action title="Nhận hàng gốc về kho">
          {versioned("Xác nhận đã nhận hàng gốc", (_, version) => () => api.finishReturn(id, "receive-goods", version))}
        </Action>}
      {refund && refunds && order.netPaidVnd > 0 && <Action title="Hoàn tiền cho phiếu">
        <RefundForm {...props} kinds={{ return: "Hoàn do trả hàng" }} returnRequestId={id} afterSave={() => { void refreshReturn().catch(() => {}); }} />
      </Action>}
      {refund && refunds && <Action title="Chốt phiếu hoàn 0 ₫">
        {versioned("Xác nhận chốt 0 ₫", (_, version) => () => api.finishReturn(id, "resolve", version),
          <p>Chỉ chốt khi hệ thống xác nhận toàn bộ quyền hoàn tiền hàng và phí giao hàng đã bằng 0.</p>)}
      </Action>}
      {canSendOrSwitch && <Action title="Gửi hàng thay thế">
        {versioned("Tạo vận đơn thay thế", (form, rowVersion) => {
          const body = { rowVersion, ...carrierFields(form) };
          return () => api.createReplacement(id, body);
        }, <CarrierFields />)}
      </Action>}
      {canSendOrSwitch && <Action title="Đổi phương án sang hoàn tiền">
        {versioned("Xác nhận đổi phương án", (form, rowVersion) => {
          const body = { rowVersion, resolution: "refund", lines: [], note: readText(form, "note") };
          return () => api.approveReturn(id, body);
        }, <Note name="note" label="Lý do đổi phương án" required />)}
      </Action>}
      {replacement && !canSendOrSwitch && <p>Hoàn tất vận đơn thay thế đang mở ở mục Vận đơn trước khi xử lý tiếp.</p>}
    </div>
  </article>;
}

function ReturnAction({ submit, prepare, version, reload, afterSave, children, danger }: {
  submit: string; prepare: (body: FormData, version: string) => () => Promise<unknown>; version: string;
  reload: () => Promise<void>; afterSave: () => void; children?: React.ReactNode; danger?: boolean;
}) {
  return <OrderForm submit={submit} danger={danger} prepare={body => {
    const send = prepare(body, version);
    return async () => { await send(); afterSave(); };
  }} onConflict={reload} onReconcile={reload}>{children}</OrderForm>;
}

function EvidencePreview({ item, index, reload }: {
  item: OrderSchemas["ReturnEvidenceView"]; index: number; reload: () => Promise<OrderSchemas["ReturnEvidenceView"] | undefined>;
}) {
  const [error, setError] = useState<unknown>();
  const [pending, setPending] = useState(false);
  const [preview, setPreview] = useState<{ objectUrl: string; video: boolean }>();
  const current = useRef<AbortController | null>(null);
  useEffect(() => () => { current.current?.abort(); }, []);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview.objectUrl); }, [preview]);

  async function view() {
    if (current.current) return;
    const controller = new AbortController();
    current.current = controller;
    setPending(true);
    setError(undefined);
    try {
      const asset = !error && privateAssetUrl(item.url, item.expiresAt) ? item : await reload();
      const url = asset && privateAssetUrl(asset.url, asset.expiresAt);
      if (!url || !asset) throw new Error();
      const response = await fetch(url, {
        credentials: "omit", referrerPolicy: "no-referrer", redirect: "error", cache: "no-store", signal: controller.signal
      });
      if (!response.ok) throw new Error();
      const blob = await response.blob();
      const video = /^video\/(mp4|quicktime)$/.test(asset.mimeType);
      const image = /^image\/(jpeg|png|webp|avif)$/.test(asset.mimeType);
      if ((!video && !image) || blob.type !== asset.mimeType || blob.size !== Number(asset.byteSize)) throw new Error();
      if (!controller.signal.aborted) setPreview({ objectUrl: URL.createObjectURL(blob), video });
    } catch {
      if (!controller.signal.aborted) setError(new ApiError(503, { code: "evidence_read_failed" }));
    } finally {
      current.current = null;
      if (!controller.signal.aborted) setPending(false);
    }
  }

  return <li>
    <button type="button" className="button secondary" disabled={pending} aria-expanded={!!preview}
      onClick={() => { if (preview) setPreview(undefined); else void view(); }}>
      {pending ? "Đang tải bằng chứng " : preview ? "Ẩn bằng chứng " : "Xem bằng chứng "}{index + 1}
    </button>
    {preview && (preview.video
      ? <video className="order-evidence" src={preview.objectUrl} controls aria-label={"Video bằng chứng " + (index + 1)} />
      // Blob is local to this view and cannot use image optimization.
      // eslint-disable-next-line @next/next/no-img-element
      : <img className="order-evidence" src={preview.objectUrl} alt={"Ảnh bằng chứng " + (index + 1)} />)}
    <OrderError error={error} />
  </li>;
}
