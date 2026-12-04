"use client";

import Link from "next/link";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ApiError } from "../../lib/api";
import { customersRootKey } from "../../lib/customers-api";
import { type OrdersApi, ordersKey, type OrderSchemas } from "../../lib/orders-api";
import { dateTime, invalidField, optionalInteger, orderStatuses, paymentStatuses, readText, transactionTime, vietnamNow, vnd } from "../../lib/orders-forms";
import { useAdmin } from "../providers";
import { Feedback } from "../ui";
import { Field, OrderLoad, Pages, PersistentOrderForm, Status } from "./order-ui";

type CodItem = OrderSchemas["AwaitingCodPaymentItem"];
const carrierKey = (name: string | null) => name?.trim().toLowerCase() ?? "";

export function Settlements({ api, initialType = "cod" }: { api: OrdersApi; initialType?: "cod" | "bank_transfer" }) {
  const { queries } = useAdmin();
  const [type, setType] = useState<"cod" | "bank_transfer">(initialType);
  const [page, setPage] = useState(1);
  const [carrier, setCarrier] = useState("");
  const [carrierDraft, setCarrierDraft] = useState("");
  const [selected, setSelected] = useState<CodItem[]>([]);
  const [fee, setFee] = useState("");
  const [result, setResult] = useState<OrderSchemas["CodSettlementCreatedView"]>();
  const [locked, setLocked] = useState(false);
  const [batchVersion, setBatchVersion] = useState(0);
  const [needsRecheck, setNeedsRecheck] = useState(false);
  const [checking, setChecking] = useState(false);
  const [reconciled, setReconciled] = useState<{ removed: number }>();
  const query = { type, carrier: type === "cod" && carrier ? carrier : undefined, page, pageSize: 20 };
  const awaiting = useQuery({ queryKey: [...ordersKey, "awaiting", query], queryFn: ({ signal }) => api.awaiting(query, signal) });
  const selectedCarrier = selected[0]?.carrierName ?? "";
  const gross = selected.reduce((amount, item) => amount + item.amountVnd, 0);
  const feePreview = fee === "" ? 0 : Number(fee);
  const validFee = Number.isSafeInteger(gross) && Number.isSafeInteger(feePreview) && feePreview >= 0 && feePreview <= gross;
  const safeSelected = selected.length > 0 && selected.length <= 100 && !!carrierKey(selectedCarrier);

  async function reconcileBatch() {
    setChecking(true);
    try {
      const current = new Map<string, CodItem>();
      const carrier = selectedCarrier.trim();
      const wanted = new Set(selected.map(item => item.paymentId));
      let page = 1;
      let lastPage: number | undefined;
      for (;;) {
        const batch = await api.awaiting({ type: "cod", carrier, page, pageSize: 100 });
        lastPage ??= Math.max(1, Math.ceil(batch.totalItems / batch.pageSize));
        for (const item of batch.codItems) {
          if (wanted.has(item.paymentId) && carrierKey(item.carrierName) === carrierKey(carrier)) {
            current.set(item.paymentId, item);
          }
        }
        if (current.size === wanted.size || page >= lastPage || !batch.codItems.length) break;
        page++;
      }
      const revised = selected.flatMap(item => {
        const refreshed = current.get(item.paymentId);
        return refreshed ? [refreshed] : [];
      });
      setSelected(revised);
      setReconciled({ removed: selected.length - revised.length });
      setNeedsRecheck(false);
      void queries.invalidateQueries({ queryKey: [...ordersKey, "awaiting"] });
    } finally { setChecking(false); }
  }

  function toggle(item: CodItem) {
    setSelected(previous => {
      if (previous.some(entry => entry.paymentId === item.paymentId)) return previous.filter(entry => entry.paymentId !== item.paymentId);
      if (!item.carrierName || previous.length >= 100 || previous.length && carrierKey(previous[0].carrierName) !== carrierKey(item.carrierName)) return previous;
      return [...previous, item];
    });
  }

  return <div className="orders-workspace">
    <Link href="/orders">Về danh sách đơn</Link>
    <h1>Chờ thanh toán và đối soát</h1>
    <div className="order-actions" role="group" aria-label="Loại khoản thu">
      <button className="button secondary" aria-pressed={type === "cod"} onClick={() => { setType("cod"); setPage(1); }}>COD chờ đối soát</button>
      <button className="button secondary" aria-pressed={type === "bank_transfer"} onClick={() => { setType("bank_transfer"); setPage(1); }}>Chuyển khoản còn thiếu</button>
    </div>
    {type === "cod" && <section className="panel order-panel">
      <h2>Khoản COD chờ đối soát</h2>
      <form className="order-search" onSubmit={event => { event.preventDefault(); setCarrier(carrierDraft.trim()); setPage(1); }}>
        <Field label="Lọc theo hãng vận chuyển" name="carrierFilter" value={carrierDraft} onChange={event => setCarrierDraft(event.target.value)} />
        <button className="button secondary">Lọc hãng</button>
      </form>
      <OrderLoad pending={awaiting.isPending} error={awaiting.error} retry={() => void awaiting.refetch()}>
        {awaiting.data?.codItems.length ? <ul className="order-list">
          {awaiting.data.codItems.map(item => {
            const checked = selected.some(entry => entry.paymentId === item.paymentId);
            const allowed = !!carrierKey(item.carrierName) && (!selectedCarrier || carrierKey(selectedCarrier) === carrierKey(item.carrierName));
            return <li className="order-ledger-row" key={item.paymentId}>
              <label className="order-check"><input type="checkbox" checked={checked} disabled={locked || needsRecheck || checking || (!checked && (!allowed || selected.length >= 100))}
                onChange={() => toggle(item)} /> Chọn {item.orderCode}</label>
              <div><Link href={"/orders/" + item.orderId}>{item.orderCode}</Link>
                <p>{item.carrierName || "Chưa xác định hãng"}{item.trackingCode && " · " + item.trackingCode}</p></div>
              <strong>{vnd(item.amountVnd)}</strong>
              <span>{dateTime(item.deliveredAt)}</span>
            </li>;
          })}
        </ul> : <p>Không có khoản COD phù hợp.</p>}
        {awaiting.data && <Pages page={awaiting.data.page} size={awaiting.data.pageSize} total={awaiting.data.totalItems} change={setPage} />}
      </OrderLoad>
      <p className="hint">Chọn tối đa 100 khoản cùng một hãng. Có thể chọn trên nhiều trang.</p>
    </section>}
    {type === "bank_transfer" && <section className="panel order-panel">
      <h2>Đơn chuyển khoản còn thiếu</h2>
      <OrderLoad pending={awaiting.isPending} error={awaiting.error} retry={() => void awaiting.refetch()}>
        {awaiting.data?.bankTransferItems.length ? <ul className="order-list">{awaiting.data.bankTransferItems.map(item =>
          <li className="order-ledger-row" key={item.orderId}>
            <Link href={"/orders/" + item.orderId}>{item.orderCode}</Link>
            <Status labels={orderStatuses} value={item.orderStatus} /><Status labels={paymentStatuses} value={item.paymentStatus} />
            <strong>Còn thiếu {vnd(item.remainingVnd)}</strong><span>{dateTime(item.paymentDueAt)}</span>
          </li>)}</ul> : <p>Không có đơn chuyển khoản còn thiếu.</p>}
        {awaiting.data && <Pages page={awaiting.data.page} size={awaiting.data.pageSize} total={awaiting.data.totalItems} change={setPage} />}
      </OrderLoad>
    </section>}
    <section className="panel order-panel" hidden={type !== "cod"}>
      <div className="order-heading"><h2>Đối soát COD</h2>
        <span>{selected.length} khoản đã chọn{selectedCarrier && " · " + selectedCarrier}</span>
      </div>
      {reconciled && <Feedback>Đã đối chiếu {selected.length} khoản còn đủ điều kiện, bỏ {reconciled.removed} khoản. Kiểm tra lại phí, tổng tiền và xác nhận lô mới.</Feedback>}
      <PersistentOrderForm<OrderSchemas["CodSettlementCreatedView"]> key={batchVersion} scope={api.actorId + ":cod-settlement"} onLock={setLocked}
        onReconcile={() => awaiting.refetch({ throwOnError: true })}
        reconcileHint="Đối chiếu chứng từ của hãng và các khoản thu với chủ shop trước khi tạo lô đối soát mới."
        onRejected={error => {
          if (error instanceof ApiError && error.status === 409) {
            setNeedsRecheck(true);
            void reconcileBatch().catch(() => {});
          }
        }}
        onSaved={saved => {
          setReconciled(undefined);
          setResult(saved);
          setSelected([]);
          setFee("");
          setBatchVersion(version => version + 1);
          void queries.invalidateQueries({ queryKey: ordersKey });
          void queries.invalidateQueries({ queryKey: customersRootKey });
        }} submit={reconciled ? "Xác nhận lô đã đối chiếu" : "Xác nhận đối soát"}
        disabled={!safeSelected || !validFee || needsRecheck || checking}
        prepare={data => {
          const feeVnd = optionalInteger(data, "fee") ?? 0;
          if (!safeSelected || feeVnd > gross) throw invalidField("fee", "Kiểm tra hãng, khoản đã chọn và phí đối soát.");
          const body: OrderSchemas["CreateCodSettlementRequest"] = {
            carrierName: selectedCarrier.trim(), paymentIds: selected.map(item => item.paymentId), feeVnd,
            settledAt: transactionTime(readText(data, "settledAt")), reference: readText(data, "reference") || undefined
          };
          const key = crypto.randomUUID();
          return dispatch => api.settle(body, key, dispatch);
        }}>
        <div className="order-grid">
          <Field label="Phí đối soát (₫)" name="fee" type="number" min={0} max={gross} step={1} value={fee}
            onChange={event => setFee(event.target.value)} />
          <Field label="Nhận tiền lúc (giờ Việt Nam)" name="settledAt" type="datetime-local" max={vietnamNow()} hint="Để trống để dùng thời điểm gửi." />
          <Field label="Mã phiên của hãng" name="reference" maxLength={200} />
        </div>
        <dl className="order-totals">
          <div><dt>COD đã chọn</dt><dd>{vnd(gross)}</dd></div>
          <div><dt>Thực nhận dự kiến</dt><dd>{vnd(validFee ? gross - feePreview : undefined)}</dd></div>
        </dl>
      </PersistentOrderForm>
      <div className="order-actions">
        <button className="button secondary" disabled={locked || needsRecheck || checking || !selected.length} onClick={() => setSelected([])}>Bỏ chọn tất cả</button>
        <button className="button secondary" disabled={locked || checking} onClick={() => {
          if (needsRecheck) void reconcileBatch().catch(() => {});
          else void awaiting.refetch();
        }}>Tải lại danh sách chờ</button>
      </div>
      {result && <div className="order-form-section">
        <Feedback>Đã đối soát {result.settledPaymentCount} khoản theo kết quả hệ thống.</Feedback>
        <dl className="order-totals">
          <div><dt>Tổng COD</dt><dd>{vnd(result.grossCodVnd)}</dd></div>
          <div><dt>Phí đối soát</dt><dd>{vnd(result.feeVnd)}</dd></div>
          <div><dt>Thực nhận</dt><dd>{vnd(result.netReceivedVnd)}</dd></div>
        </dl>
        <ul className="order-list">{result.payments.map(payment => <li key={payment.paymentId}>
          <Link href={"/orders/" + payment.orderId}>{payment.orderCode}</Link> · {vnd(payment.amountVnd)} · <Status value={payment.paymentStatus} labels={paymentStatuses} />
        </li>)}</ul>
      </div>}
    </section>
  </div>;
}
