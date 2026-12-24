"use client";

import {
  createContext,
  forwardRef,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
  type ReactNode
} from "react";
import { ChevronLeft, ChevronRight, ExternalLink, Loader2, RefreshCw } from "lucide-react";
import { ApiError, isConcurrencyConflict } from "../../lib/api";
import { cn } from "../../lib/cn";
import type { OrderDispatch } from "../../lib/order-attempts";
import { orderErrorDetails, orderErrors, uncertainWrite } from "../../lib/orders-forms";
import { useAdmin } from "../providers";
import {
  Alert,
  Button,
  CheckboxField,
  DateTimePicker,
  FormErrorBanner,
  FormField,
  PanelLoading,
  Input,
  Select,
  StatusBadge,
  Textarea,
  useToast,
  type DateTimePickerProps,
  type InputProps,
  type SelectOption,
  type StatusMeta,
  type TextareaProps
} from "../ui/index";

const OrderFormNotifyContext = createContext<(() => void) | null>(null);

export function mapToSelectOptions(
  labels: Readonly<Record<string, string>>,
  leading?: SelectOption
): SelectOption[] {
  const mapped = Object.entries(labels).map(([value, label]) => ({ value, label }));
  return leading ? [leading, ...mapped] : mapped;
}

export interface OrderFieldProps extends Omit<InputProps, "size"> {
  label: string;
  hint?: string;
  error?: string;
  size?: "sm" | "md";
  fieldClassName?: string;
}

export const Field = forwardRef<HTMLInputElement, OrderFieldProps>(
  function OrderField(
    {
      id: existingId,
      label,
      hint,
      error,
      required,
      type,
      size,
      leadingIcon,
      trailingAddon,
      wrapperClassName,
      invalid,
      className,
      fieldClassName,
      ...props
    },
    ref
  ) {
    const generatedId = useId();
    const id = existingId ?? generatedId;
    const describedBy = [hint ? `${id}-hint` : "", error ? `${id}-error` : ""]
      .filter(Boolean)
      .join(" ") || undefined;

    return (
      <FormField
        id={id}
        label={label}
        required={required}
        hint={hint}
        error={error}
        className={fieldClassName}
      >
        {type === "file" ? (
          <input
            ref={ref}
            id={id}
            type="file"
            required={required}
            aria-describedby={describedBy}
            aria-invalid={Boolean(error || invalid) || undefined}
            className={cn(
              "block w-full min-w-0 cursor-pointer rounded-[10px] border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1.5 text-[13px] text-[var(--fg)] transition-colors file:mr-3 file:cursor-pointer file:rounded-[6px] file:border-0 file:bg-[var(--primary-soft)] file:px-3 file:py-1 file:text-[12.5px] file:font-medium file:text-[var(--primary-ink)] hover:border-[var(--muted)]/60 focus:border-[var(--primary)] focus:outline-none focus:ring-2 focus:ring-[var(--primary-soft)] disabled:cursor-not-allowed disabled:bg-[var(--canvas)] disabled:opacity-60",
              className
            )}
            {...props}
          />
        ) : (
          <Input
            ref={ref}
            id={id}
            type={type}
            size={size}
            leadingIcon={leadingIcon}
            trailingAddon={trailingAddon}
            wrapperClassName={wrapperClassName}
            required={required}
            invalid={Boolean(error || invalid)}
            aria-describedby={describedBy}
            className={className}
            {...props}
          />
        )}
      </FormField>
    );
  }
);

export interface OrderNoteProps extends Omit<TextareaProps, "id"> {
  id?: string;
  name: string;
  label: string;
  hint?: string;
  error?: string;
  fieldClassName?: string;
}

export function Note({
  id: existingId,
  name,
  label,
  required,
  defaultValue,
  hint,
  error,
  rows = 3,
  fieldClassName,
  ...props
}: OrderNoteProps) {
  const generatedId = useId();
  const id = existingId ?? generatedId;
  const describedBy = [hint ? `${id}-hint` : "", error ? `${id}-error` : ""]
    .filter(Boolean)
    .join(" ") || undefined;

  return (
    <FormField
      id={id}
      label={label}
      required={required}
      hint={hint}
      error={error}
      className={fieldClassName}
    >
      <Textarea
        id={id}
        name={name}
        required={required}
        defaultValue={defaultValue}
        rows={rows}
        invalid={Boolean(error)}
        aria-describedby={describedBy}
        {...props}
      />
    </FormField>
  );
}

export interface SelectFieldProps {
  id?: string;
  label: string;
  name?: string;
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  options: readonly SelectOption[];
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
  searchable?: boolean | "auto";
  searchPlaceholder?: string;
  emptyMessage?: string;
  hint?: string;
  error?: string;
  size?: "sm" | "md";
  className?: string;
  fieldClassName?: string;
}

export function SelectField({
  id: existingId,
  label,
  name,
  value: controlledValue,
  defaultValue,
  onValueChange,
  options,
  placeholder = "Chọn…",
  disabled = false,
  required = false,
  searchable = "auto",
  searchPlaceholder,
  emptyMessage,
  hint,
  error,
  size = "md",
  className,
  fieldClassName
}: SelectFieldProps) {
  const generatedId = useId();
  const id = existingId ?? generatedId;
  const notifyFormChange = useContext(OrderFormNotifyContext);
  const [uncontrolledValue, setUncontrolledValue] = useState(
    () => defaultValue ?? options[0]?.value ?? ""
  );
  const isControlled = controlledValue !== undefined;
  const currentValue = isControlled ? controlledValue : uncontrolledValue;
  const describedBy = [hint ? `${id}-hint` : "", error ? `${id}-error` : ""]
    .filter(Boolean)
    .join(" ") || undefined;

  const handleChange = useCallback(
    (next: string) => {
      if (!isControlled) {
        setUncontrolledValue(next);
      }
      onValueChange?.(next);
      if (notifyFormChange) {
        queueMicrotask(() => notifyFormChange());
      }
    },
    [isControlled, notifyFormChange, onValueChange]
  );

  return (
    <FormField
      id={id}
      label={label}
      required={required}
      hint={hint}
      error={error}
      className={fieldClassName}
    >
      {name && (
        <input
          type="hidden"
          name={name}
          value={currentValue}
          disabled={disabled}
        />
      )}
      <div className={cn("min-w-0", className)}>
        <Select
          id={id}
          value={currentValue}
          onValueChange={handleChange}
          options={options}
          placeholder={placeholder}
          disabled={disabled}
          invalid={Boolean(error)}
          size={size}
          searchable={searchable}
          searchPlaceholder={searchPlaceholder}
          emptyMessage={emptyMessage}
          ariaLabel={label}
          ariaDescribedBy={describedBy}
        />
      </div>
    </FormField>
  );
}

export interface DateTimeFieldProps {
  id?: string;
  label: string;
  name?: string;
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  min?: string;
  max?: string;
  dayFilter?: DateTimePickerProps["dayFilter"];
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
  clearable?: boolean;
  align?: DateTimePickerProps["align"];
  hint?: string;
  error?: string;
  size?: DateTimePickerProps["size"];
  className?: string;
  contentClassName?: string;
  fieldClassName?: string;
}

export function DateTimeField({
  id: existingId,
  label,
  name,
  value,
  defaultValue,
  onValueChange,
  min,
  max,
  dayFilter,
  placeholder,
  disabled = false,
  required = false,
  clearable,
  align,
  hint,
  error,
  size = "md",
  className,
  contentClassName,
  fieldClassName
}: DateTimeFieldProps) {
  const generatedId = useId();
  const id = existingId ?? generatedId;
  const notifyFormChange = useContext(OrderFormNotifyContext);
  const describedBy =
    [hint ? `${id}-hint` : "", error ? `${id}-error` : ""]
      .filter(Boolean)
      .join(" ") || undefined;

  const handleValueChange = useCallback(
    (next: string) => {
      onValueChange?.(next);
      if (notifyFormChange) {
        queueMicrotask(() => notifyFormChange());
      }
    },
    [notifyFormChange, onValueChange]
  );

  return (
    <FormField
      id={id}
      label={label}
      required={required}
      hint={hint}
      error={error}
      className={fieldClassName}
    >
      <div className={cn("min-w-0", className)}>
        <DateTimePicker
          id={id}
          name={name}
          value={value}
          defaultValue={defaultValue}
          onValueChange={handleValueChange}
          min={min}
          max={max}
          dayFilter={dayFilter}
          placeholder={placeholder}
          disabled={disabled}
          required={required}
          invalid={Boolean(error)}
          clearable={clearable}
          size={size}
          align={align}
          ariaLabel={label}
          ariaDescribedBy={describedBy}
          contentClassName={contentClassName}
        />
      </div>
    </FormField>
  );
}

export function OrderStatusBadge({
  value,
  map,
  fallbackLabel
}: {
  value: string;
  map: Readonly<Record<string, StatusMeta>>;
  fallbackLabel?: string;
}) {
  const meta = map[value] ?? {
    label: fallbackLabel ?? value ?? "Không rõ",
    tone: "neu" as const
  };
  return <StatusBadge label={meta.label} tone={meta.tone} />;
}

export function OrderError({ error }: { error: unknown }) {
  if (!error) return null;
  const mappedMessage = error instanceof ApiError ? orderErrors[error.code] : undefined;
  if (mappedMessage) {
    return (
      <Alert tone="bad" role="alert">
        {mappedMessage}
      </Alert>
    );
  }
  const explained = error instanceof ApiError ? orderErrorDetails(error) : null;
  if (explained) {
    return (
      <Alert tone="bad" role="alert">
        <p>{explained.message}</p>
        {explained.details.length > 0 && (
          <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[12.5px]">
            {explained.details.map(detail => (
              <li key={detail}>{detail}</li>
            ))}
          </ul>
        )}
      </Alert>
    );
  }
  return <FormErrorBanner error={error} />;
}

export function OrderLoad({
  pending,
  error,
  retry,
  loadingLabel = "Đang tải dữ liệu…",
  children
}: {
  pending: boolean;
  error: unknown;
  retry: () => void;
  loadingLabel?: string;
  children: ReactNode;
}) {
  if (pending) return <PanelLoading label={loadingLabel} rows={5} />;
  if (error) {
    return (
      <div className="space-y-3 py-2">
        <OrderError error={error} />
        <div>
          <Button type="button" variant="outline" size="sm" onClick={retry}>
            <RefreshCw size={14} aria-hidden="true" />
            <span>Tải lại</span>
          </Button>
        </div>
      </div>
    );
  }
  return children;
}

export function Pages({
  page,
  size,
  total,
  change
}: {
  page: number;
  size: number;
  total: number;
  change: (page: number) => void;
}) {
  const totalPages = Math.max(1, Math.ceil(total / size));
  return (
    <nav
      aria-label="Phân trang"
      className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-soft)] pt-3 text-[12.5px] text-[var(--muted)]"
    >
      <span className="tabular-nums">
        Trang <strong className="font-semibold text-[var(--fg)]">{page}</strong> / {totalPages}
      </span>
      <div className="flex items-center gap-1.5">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={page <= 1}
          onClick={() => change(page - 1)}
        >
          <ChevronLeft size={14} aria-hidden="true" />
          <span>Trang trước</span>
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={page * size >= total}
          onClick={() => change(page + 1)}
        >
          <span>Trang sau</span>
          <ChevronRight size={14} aria-hidden="true" />
        </Button>
      </div>
    </nav>
  );
}

type Submission = { execute: () => Promise<unknown>; started: number };

// The prepared closure captures the original key, path and immutable payload.
// Definite rejections allow edits. Uncertain writes require reconciliation or
// a retry of the same request, with no background mutation retries.
export function OrderForm({
  children,
  prepare,
  onSaved,
  onReconcile,
  onConflict,
  onLock,
  onInputChange,
  freezeConflict,
  submit,
  danger,
  disabled,
  successMessage,
  silentToast = false,
  footerExtra
}: {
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
  successMessage?: string;
  silentToast?: boolean;
  footerExtra?: ReactNode;
}) {
  const toast = useToast();
  const formRef = useRef<HTMLFormElement | null>(null);
  const busy = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<unknown>();
  const [success, setSuccess] = useState(false);
  const [uncertain, setUncertain] = useState<Submission | undefined>();
  const [conflict, setConflict] = useState(false);
  const locked = pending || !!uncertain;
  useEffect(() => {
    onLock?.(locked);
  }, [locked, onLock]);
  const [expired, setExpired] = useState(false);

  const notifyFormChange = useCallback(() => {
    setSuccess(false);
    if (onInputChange && formRef.current) {
      onInputChange(new FormData(formRef.current));
    }
  }, [onInputChange]);

  async function execute(submission: Submission) {
    busy.current = true;
    setPending(true);
    setError(undefined);
    setSuccess(false);
    try {
      await submission.execute();
      setUncertain(undefined);
      setSuccess(true);
      if (!silentToast) {
        toast.success(successMessage ?? "Đã lưu thay đổi.");
      }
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
      const executeRequest = prepare(new FormData(event.currentTarget));
      void execute({ execute: executeRequest, started: Date.now() });
    } catch (failure) {
      setError(failure);
    }
  }

  async function reload(load: () => Promise<void>, complete: () => void) {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    try {
      await load();
      complete();
      setError(undefined);
    } catch (failure) {
      setError(failure);
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  return (
    <OrderFormNotifyContext.Provider value={notifyFormChange}>
      <form
        ref={formRef}
        className="min-w-0 space-y-4"
        autoComplete="off"
        onSubmit={handle}
        onChange={event => {
          setSuccess(false);
          if (onInputChange) onInputChange(new FormData(event.currentTarget));
        }}
      >
        <fieldset
          className="min-w-0 space-y-4 border-0 p-0"
          disabled={pending || !!uncertain || (freezeConflict && conflict)}
        >
          {children}
          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            {footerExtra}
            <Button
              type="submit"
              variant={danger ? "danger" : "primary"}
              size="md"
              disabled={conflict || success || disabled}
            >
              {pending && <Loader2 size={14} aria-hidden="true" className="animate-spin" />}
              <span>{pending ? "Đang xử lý…" : submit}</span>
            </Button>
          </div>
        </fieldset>

        <OrderError error={error} />

        {conflict && (
          <Alert
            tone="warn"
            title="Phát hiện thay đổi mới từ hệ thống"
            description="Dữ liệu đã thay đổi. Tải bản mới, kiểm tra lại đơn rồi xác nhận gửi bản nháp."
            action={
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={pending}
                onClick={() => {
                  if (onConflict) void reload(onConflict, () => setConflict(false));
                }}
              >
                Tải phiên bản mới
              </Button>
            }
          />
        )}

        {uncertain && (
          <Alert
            tone="warn"
            role="status"
            title="Chưa xác định được kết quả xử lý"
            description={
              expired
                ? "Đã quá thời hạn thử lại. Hãy kiểm tra kết quả trước khi gửi yêu cầu mới."
                : onReconcile
                  ? "Chưa xác định được kết quả. Hãy đối chiếu dữ liệu trước khi thực hiện lại."
                  : "Chưa biết máy chủ đã xử lý hay chưa. Thử lại sẽ giữ nguyên nội dung và mã yêu cầu."
            }
            action={
              onReconcile ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={pending}
                  onClick={() => {
                    void reload(onReconcile, () => setUncertain(undefined));
                  }}
                >
                  Tải lại để đối chiếu
                </Button>
              ) : !expired ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={pending}
                  onClick={() => {
                    if (busy.current) return;
                    if (Date.now() - uncertain.started >= 48 * 60 * 60 * 1000) {
                      setExpired(true);
                      setError(new ApiError(409, { code: "order_retry_expired" }));
                      return;
                    }
                    void execute(uncertain);
                  }}
                >
                  Thử lại yêu cầu cũ
                </Button>
              ) : undefined
            }
          />
        )}
      </form>
    </OrderFormNotifyContext.Provider>
  );
}

const emptyAttempt = () => undefined;

const RECONCILE_OUTCOME_OPTIONS: readonly SelectOption[] = [
  { value: "", label: "Chọn kết quả" },
  { value: "committed", label: "Đã xác định bản ghi của yêu cầu cũ" },
  { value: "rejected", label: "Đã xác nhận yêu cầu cũ không được ghi" }
];

export function usePendingOrderAttempt(scope: string) {
  const { orderAttempts } = useAdmin();
  return useSyncExternalStore(
    orderAttempts.subscribe,
    () => orderAttempts.read(scope),
    emptyAttempt
  );
}

export function PersistentOrderForm<T>({
  scope,
  prepare,
  onSaved,
  onRejected,
  onLock,
  onInputChange,
  onReconcile,
  children,
  submit,
  disabled,
  reconcileHref,
  reconcileHint,
  danger,
  replayable = true,
  successMessage,
  silentToast = false,
  footerExtra,
  submitFullWidth = false,
  renderLayout
}: {
  scope: string;
  prepare: (data: FormData) => (dispatch: OrderDispatch) => Promise<T>;
  onSaved: (result: T) => void;
  onRejected?: (error: unknown) => void;
  onLock?: (locked: boolean) => void;
  onInputChange?: (data: FormData) => void;
  onReconcile: () => Promise<unknown>;
  children?: ReactNode;
  submit: string;
  disabled?: boolean;
  reconcileHref?: string;
  reconcileHint?: string;
  danger?: boolean;
  replayable?: boolean;
  successMessage?: string;
  silentToast?: boolean;
  footerExtra?: ReactNode;
  submitFullWidth?: boolean;
  renderLayout?: (parts: {
    submitControl: ReactNode;
    statusBlocks: ReactNode;
    blocked: boolean;
  }) => ReactNode;
}) {
  const { orderAttempts } = useAdmin();
  const toast = useToast();
  const formRef = useRef<HTMLFormElement | null>(null);
  const confirmCheckboxId = useId();
  const attempt = useSyncExternalStore(
    orderAttempts.subscribe,
    () => orderAttempts.read(scope),
    emptyAttempt
  );
  const [error, setError] = useState<unknown>();
  const [saved, setSaved] = useState(false);
  const [reviewed, setReviewed] = useState<string>();
  const [confirmMarker, setConfirmMarker] = useState<string>();
  const [reviewOutcome, setReviewOutcome] = useState("");
  const [reviewing, setReviewing] = useState(false);
  const rejected = useRef<unknown>(undefined);
  const blocked = !!attempt && attempt.phase !== "rejected";

  const notifyFormChange = useCallback(() => {
    setSaved(false);
    if (onInputChange && formRef.current) {
      onInputChange(new FormData(formRef.current));
    }
  }, [onInputChange]);

  useEffect(() => {
    onLock?.(blocked);
  }, [blocked, onLock]);

  useEffect(() => {
    if (attempt?.phase === "rejected" && rejected.current !== attempt) {
      rejected.current = attempt;
      onRejected?.(attempt.error);
    }
    if (attempt?.phase === "saved") {
      void orderAttempts
        .acknowledgeSaved(scope, attempt)
        .then(acknowledged => {
          if (acknowledged) {
            setSaved(true);
            if (!silentToast) {
              toast.success(successMessage ?? "Đã lưu.");
            }
            onSaved(attempt.result as T);
          }
        })
        .catch(setError);
    }
  }, [attempt, onRejected, onSaved, orderAttempts, scope, silentToast, successMessage, toast]);

  function handle(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled || blocked || (saved && replayable)) return;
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
    } catch (failure) {
      setError(failure);
    } finally {
      setReviewing(false);
    }
  }

  async function completeReview() {
    if (!reviewOutcome || !confirmMarker || confirmMarker !== reviewed) return;
    try {
      if (await orderAttempts.reconcile(scope, confirmMarker)) {
        setReviewed(undefined);
        setConfirmMarker(undefined);
        setError(undefined);
        toast.info("Đã hoàn tất đối chiếu yêu cầu cũ.");
      }
    } catch (failure) {
      setError(failure);
    }
  }

  const submitButton = (
    <div className={cn(submitFullWidth ? "w-full" : "inline-flex")}>
      <Button
        type="submit"
        variant={danger ? "danger" : "primary"}
        size="lg"
        disabled={disabled || blocked || (saved && replayable)}
        className={cn(
          "static min-h-[44px]",
          submitFullWidth && "w-full justify-center"
        )}
      >
        {attempt?.phase === "pending" && (
          <Loader2 size={15} aria-hidden="true" className="animate-spin" />
        )}
        <span>{attempt?.phase === "pending" ? "Đang xử lý…" : submit}</span>
      </Button>
    </div>
  );

  const statusBlocks = (
    <div className="space-y-3">
      <OrderError error={error ?? (attempt && "error" in attempt ? attempt.error : undefined)} />

      {attempt?.phase === "uncertain" && (
        <Alert
          tone="warn"
          role="status"
          title="Chưa rõ kết quả từ máy chủ"
          description="Thử lại sẽ gửi đúng yêu cầu và mã định danh đã dùng để tránh tạo trùng."
          action={
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setError(undefined);
                void orderAttempts.retry(scope).catch(setError);
              }}
            >
              Thử lại yêu cầu cũ
            </Button>
          }
        />
      )}

      {attempt?.phase === "reconcile" && (
        <div className="space-y-3 rounded-[var(--radius)] border border-[#f2d080] bg-[var(--warn-bg)]/60 p-4">
          <div className="space-y-1">
            <p className="text-[13px] font-semibold text-[var(--warn-fg)]">
              Cần đối chiếu thủ công trước khi tạo yêu cầu mới
            </p>
            <p role="status" className="text-[12.5px] leading-relaxed text-[var(--fg-2)]">
              {reconcileHint ??
                "Hãy kiểm tra dữ liệu và xác nhận kết quả của yêu cầu cũ với chủ shop trước khi tạo yêu cầu mới."}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={reviewing}
              onClick={() => void review()}
            >
              {reviewing && <Loader2 size={13} aria-hidden="true" className="animate-spin" />}
              <span>Tải lại để đối chiếu</span>
            </Button>
            {reconcileHref && (
              <a
                href={reconcileHref}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[12.5px] font-medium text-[var(--primary-ink)] underline-offset-2 hover:underline"
              >
                <span>Mở dữ liệu để đối chiếu</span>
                <ExternalLink size={12} aria-hidden="true" />
              </a>
            )}
          </div>

          <SelectField
            label="Kết quả đã đối chiếu"
            disabled={!reviewed || reviewing}
            value={reviewOutcome}
            onValueChange={next => {
              setReviewOutcome(next);
              setConfirmMarker(undefined);
            }}
            options={RECONCILE_OUTCOME_OPTIONS}
            searchable={false}
          />

          <CheckboxField
            id={confirmCheckboxId}
            label="Tôi đã xác minh kết quả của yêu cầu cũ với chủ shop và có thể thực hiện thao tác mới."
            disabled={!reviewed || !reviewOutcome || reviewing}
            checked={!!reviewed && confirmMarker === reviewed}
            onChange={checked => setConfirmMarker(checked ? reviewed : undefined)}
          />

          <div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!reviewed || !reviewOutcome || confirmMarker !== reviewed || reviewing}
              onClick={() => void completeReview()}
            >
              Kết thúc đối chiếu
            </Button>
          </div>
        </div>
      )}
    </div>
  );

  return (
    <OrderFormNotifyContext.Provider value={notifyFormChange}>
      <form
        ref={formRef}
        className="min-w-0 space-y-4"
        autoComplete="off"
        onSubmit={handle}
        onChange={event => {
          setSaved(false);
          onInputChange?.(new FormData(event.currentTarget));
        }}
      >
        {renderLayout ? (
          renderLayout({
            submitControl: (
              <div className="flex flex-wrap items-center gap-2">
                {footerExtra}
                {submitButton}
              </div>
            ),
            statusBlocks,
            blocked
          })
        ) : (
          <>
            <fieldset className="min-w-0 space-y-4 border-0 p-0" disabled={blocked}>
              {children}
              <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                {footerExtra}
                {submitButton}
              </div>
            </fieldset>
            {statusBlocks}
          </>
        )}
      </form>
    </OrderFormNotifyContext.Provider>
  );
}
