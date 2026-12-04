"use client";

import { forwardRef, useEffect, useId, useRef, useState, useSyncExternalStore, type ComponentPropsWithoutRef, type FormEvent, type ReactNode } from "react";
import { ApiError, isConcurrencyConflict } from "../../lib/api";
import { label, orderErrors, uncertainWrite } from "../../lib/orders-forms";
import type { OrderDispatch } from "../../lib/order-attempts";
import { useAdmin } from "../providers";
import { Feedback, Field as AdminField, FormError, Pending } from "../ui";

export const Field = forwardRef<HTMLInputElement, ComponentPropsWithoutRef<typeof AdminField>>(
  function OrderField({ id: existingId, ...props }, ref) {
    const id = useId();
    return <AdminField {...props} id={existingId ?? id} ref={ref} />;
  }
);

export function OrderError({ error }: { error: unknown }) {
  const message = error instanceof ApiError ? orderErrors[error.code] : undefined;
  return message ? <div className="alert" role="alert">{message}</div> : <FormError error={error} />;
}

export function OrderLoad({ pending, error, retry, children }: {
  pending: boolean; error: unknown; retry: () => void; children: ReactNode;
}) {
  if (pending) return <Pending>Đang tải dữ liệu…</Pending>;
  if (error) return <div><OrderError error={error} />
    <button className="button secondary" onClick={retry}>Tải lại</button></div>;
  return children;
}

export function Options({ labels }: { labels: Readonly<Record<string, string>> }) {
  return Object.entries(labels).map(([key, text]) => <option key={key} value={key}>{text}</option>);
}

export function SelectField({ label: title, children, ...props }: React.SelectHTMLAttributes<HTMLSelectElement> & { label: string }) {
  const id = useId();
  return <div className="field"><label htmlFor={id}>{title}</label><select {...props} id={id}>{children}</select></div>;
}

export function Note({ name, label: title, required, defaultValue }: {
  name: string; label: string; required?: boolean; defaultValue?: string;
}) {
  const id = useId();
  return <div className="field"><label htmlFor={id}>{title}</label>
    <textarea id={id} name={name} required={required} defaultValue={defaultValue} rows={2} /></div>;
}

export function Status({ value, labels }: { value: string; labels: Readonly<Record<string, string>> }) {
  const tone = ["delivered", "paid", "resolved", "confirmed"].includes(value) ? "success"
    : ["cancelled", "failed", "delivery_failed", "rejected", "voided"].includes(value) ? "danger"
      : "neutral";
  return <span className={"order-status " + tone}>{label(labels, value)}</span>;
}

export function Pages({ page, size, total, change }: { page: number; size: number; total: number; change: (page: number) => void }) {
  return <nav aria-label="Phân trang" className="order-actions order-pages">
    <button className="button secondary" disabled={page <= 1} onClick={() => change(page - 1)}>Trang trước</button>
    <span>Trang {page} / {Math.max(1, Math.ceil(total / size))}</span>
    <button className="button secondary" disabled={page * size >= total} onClick={() => change(page + 1)}>Trang sau</button>
  </nav>;
}

type Submission = { execute: () => Promise<unknown>; started: number };

// The prepared closure captures the original key, path and immutable payload.
// Definite rejections allow edits. Uncertain writes require reconciliation or
// a retry of the same request, with no background mutation retries.
export function OrderForm({ children, prepare, onSaved, onReconcile, onConflict, onLock, onInputChange, freezeConflict, submit, danger, disabled }: {
  children?: ReactNode;
  prepare: (data: FormData) => () => Promise<unknown>;
  onSaved?: () => void;
  onLock?: (locked: boolean) => void;
  onInputChange?: (data: FormData) => void;
  freezeConflict?: boolean;
  onReconcile?: () => Promise<void>;
  onConflict?: () => Promise<void>;
  submit: string;
  danger?: boolean;
  disabled?: boolean;
}) {
  const busy = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<unknown>();
  const [success, setSuccess] = useState(false);
  const [uncertain, setUncertain] = useState<Submission | undefined>();
  const [conflict, setConflict] = useState(false);
  const locked = pending || !!uncertain;
  useEffect(() => { onLock?.(locked); }, [locked, onLock]);
  const [expired, setExpired] = useState(false);

  async function execute(submission: Submission) {
    busy.current = true;
    setPending(true);
    setError(undefined);
    setSuccess(false);
    try {
      await submission.execute();
      setUncertain(undefined);
      setSuccess(true);
      onSaved?.();
    } catch (failure) {
      setError(failure);
      if (isConcurrencyConflict(failure) && onConflict) setConflict(true);
      if (uncertainWrite(failure)) setUncertain(submission);
      else setUncertain(undefined);
    } finally {
      setPending(false);
      busy.current = false;
    }
  }

  function handle(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy.current || uncertain || conflict || disabled || success) return;
    setError(undefined);
    try {
      const execute = prepare(new FormData(event.currentTarget));
      void perform(execute);
    } catch (failure) { setError(failure); }
  }

  function perform(submitRequest: () => Promise<unknown>) {
    return execute({ execute: submitRequest, started: Date.now() });
  }

  async function reload(load: () => Promise<void>, complete: () => void) {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    try { await load(); complete(); setError(undefined); }
    catch (failure) { setError(failure); }
    finally { busy.current = false; setPending(false); }
  }

  return <form className="order-form" autoComplete="off" onSubmit={handle} onChange={event => {
    setSuccess(false);
    if (onInputChange) onInputChange(new FormData(event.currentTarget));
  }}>
    <fieldset className="order-fields" disabled={pending || !!uncertain || (freezeConflict && conflict)}>
      {children}
      <button className={"button" + (danger ? " order-danger" : "")} disabled={conflict || success || disabled}>{pending ? "Đang xử lý…" : submit}</button>
    </fieldset>
    <OrderError error={error} />
    {conflict && <div className="order-actions">
      <p>Dữ liệu đã thay đổi. Tải bản mới, kiểm tra lại đơn rồi xác nhận gửi bản nháp.</p>
      <button type="button" className="button secondary" disabled={pending} onClick={() => {
        if (onConflict) void reload(onConflict, () => setConflict(false));
      }}>Tải phiên bản mới</button>
    </div>}
    {uncertain && <div className="order-recovery">
      <p role="status">{expired ? "Đã quá thời hạn thử lại. Hãy kiểm tra kết quả trước khi gửi yêu cầu mới."
        : onReconcile ? "Chưa xác định được kết quả. Hãy đối chiếu dữ liệu trước khi thực hiện lại."
          : "Chưa biết máy chủ đã xử lý hay chưa. Thử lại sẽ giữ nguyên nội dung và mã yêu cầu."}</p>
      {onReconcile ? <button type="button" className="button secondary" disabled={pending} onClick={() => {
        void reload(onReconcile, () => setUncertain(undefined));
      }}>Tải lại để đối chiếu</button> : !expired && <button type="button" className="button secondary" disabled={pending} onClick={() => {
        if (busy.current) return;
        if (Date.now() - uncertain.started >= 48 * 60 * 60 * 1000) {
          setExpired(true);
          setError(new ApiError(409, { code: "order_retry_expired" }));
          return;
        }
        void execute(uncertain);
      }}>Thử lại yêu cầu cũ</button>}
    </div>}
    {success && <Feedback>Đã lưu.</Feedback>}
  </form>;
}

export function Action({ title, children }: { title: string; children: ReactNode }) {
  return <details className="order-disclosure order-action"><summary>{title}</summary>{children}</details>;
}

const emptyAttempt = () => undefined;

export function PersistentOrderForm<T>({
  scope, prepare, onSaved, onRejected, onLock, onInputChange, onReconcile, children, submit, disabled,
  reconcileHref, reconcileHint, danger, replayable = true
}: {
  scope: string; prepare: (data: FormData) => (dispatch: OrderDispatch) => Promise<T>;
  onSaved: (result: T) => void; onRejected?: (error: unknown) => void; onLock?: (locked: boolean) => void;
  onInputChange?: (data: FormData) => void; onReconcile: () => Promise<unknown>; children?: ReactNode;
  submit: string; disabled?: boolean; reconcileHref?: string; reconcileHint?: string; danger?: boolean; replayable?: boolean;
}) {
  const { orderAttempts } = useAdmin();
  const attempt = useSyncExternalStore(orderAttempts.subscribe, () => orderAttempts.read(scope), emptyAttempt);
  const [error, setError] = useState<unknown>();
  const [saved, setSaved] = useState(false);
  const [reviewed, setReviewed] = useState<string>();
  const [confirmMarker, setConfirmMarker] = useState<string>();
  const [reviewOutcome, setReviewOutcome] = useState("");
  const [reviewing, setReviewing] = useState(false);
  const rejected = useRef<unknown>(undefined);
  const blocked = !!attempt && attempt.phase !== "rejected";

  useEffect(() => { onLock?.(blocked); }, [blocked, onLock]);
  useEffect(() => {
    if (attempt?.phase === "rejected" && rejected.current !== attempt) {
      rejected.current = attempt;
      onRejected?.(attempt.error);
    }
    if (attempt?.phase === "saved") {
      void orderAttempts.acknowledgeSaved(scope, attempt).then(acknowledged => {
        if (acknowledged) {
          setSaved(true);
          onSaved(attempt.result as T);
        }
      }).catch(setError);
    }
  }, [attempt, onRejected, onSaved, orderAttempts, scope]);

  function handle(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled || blocked || saved && replayable) return;
    setError(undefined);
    const data = new FormData(event.currentTarget);
    void orderAttempts.start(scope, replayable, () => prepare(data)).catch(setError);
  }

  async function review() {
    setReviewing(true);
    setReviewed(undefined);
    setConfirmMarker(undefined);
    setReviewOutcome("");
    setError(undefined);
    try {
      const marker = orderAttempts.marker(scope);
      if (!marker) return;
      await onReconcile();
      if (orderAttempts.marker(scope) === marker) setReviewed(marker);
    } catch (failure) { setError(failure); }
    finally { setReviewing(false); }
  }

  async function completeReview() {
    if (!reviewOutcome || !confirmMarker || confirmMarker !== reviewed) return;
    try {
      if (await orderAttempts.reconcile(scope, confirmMarker)) {
        setReviewed(undefined);
        setConfirmMarker(undefined);
        setError(undefined);
      }
    } catch (failure) { setError(failure); }
  }

  return <form className="order-form" autoComplete="off" onSubmit={handle} onChange={event => {
    setSaved(false);
    onInputChange?.(new FormData(event.currentTarget));
  }}>
    <fieldset className="order-fields" disabled={blocked}>
      {children}
      <button className={"button" + (danger ? " order-danger" : "")} disabled={disabled || saved && replayable}>
        {attempt?.phase === "pending" ? "Đang xử lý…" : submit}
      </button>
    </fieldset>
    <OrderError error={error ?? (attempt && "error" in attempt ? attempt.error : undefined)} />
    {attempt?.phase === "uncertain" && <div className="order-recovery">
      <p role="status">Chưa rõ kết quả. Thử lại sẽ gửi đúng yêu cầu và mã đã dùng.</p>
      <button type="button" className="button secondary" onClick={() => {
        setError(undefined);
        void orderAttempts.retry(scope).catch(setError);
      }}>Thử lại yêu cầu cũ</button>
    </div>}
    {attempt?.phase === "reconcile" && <div className="order-recovery">
      <p role="status">{reconcileHint ?? "Hãy kiểm tra dữ liệu và xác nhận kết quả của yêu cầu cũ với chủ shop trước khi tạo yêu cầu mới."}</p>
      <button type="button" className="button secondary" disabled={reviewing} onClick={() => void review()}>Tải lại để đối chiếu</button>
      {reconcileHref && <a href={reconcileHref} target="_blank" rel="noopener noreferrer">Mở dữ liệu để đối chiếu</a>}
      <SelectField label="Kết quả đã đối chiếu" disabled={!reviewed || reviewing} value={reviewOutcome}
        onChange={event => { setReviewOutcome(event.target.value); setConfirmMarker(undefined); }}>
        <option value="">Chọn kết quả</option>
        <option value="committed">Đã xác định bản ghi của yêu cầu cũ</option>
        <option value="rejected">Đã xác nhận yêu cầu cũ không được ghi</option>
      </SelectField>
      <label className="order-check"><input type="checkbox" disabled={!reviewed || !reviewOutcome || reviewing} checked={!!reviewed && confirmMarker === reviewed}
        onChange={event => setConfirmMarker(event.target.checked ? reviewed : undefined)} />
        Tôi đã xác minh kết quả của yêu cầu cũ với chủ shop và có thể thực hiện thao tác mới.</label>
      <button type="button" className="button secondary" disabled={!reviewed || !reviewOutcome || confirmMarker !== reviewed || reviewing}
        onClick={() => void completeReview()}>Kết thúc đối chiếu</button>
    </div>}
    {saved && <Feedback>Đã lưu.</Feedback>}
  </form>;
}
