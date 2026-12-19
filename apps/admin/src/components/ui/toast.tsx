"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode
} from "react";
import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from "lucide-react";

export type ToastTone = "ok" | "warn" | "bad" | "info";

export interface ToastInput {
  tone?: ToastTone;
  title: string;
  description?: string;
  durationMs?: number;
}

export interface ToastApi {
  show: (input: ToastInput) => string;
  success: (title: string, description?: string, durationMs?: number) => string;
  warning: (title: string, description?: string, durationMs?: number) => string;
  error: (title: string, description?: string, durationMs?: number) => string;
  info: (title: string, description?: string, durationMs?: number) => string;
  dismiss: (id: string) => void;
  clear: () => void;
}

interface ToastEntry {
  id: string;
  tone: ToastTone;
  title: string;
  description?: string;
  durationMs: number;
}

const MAX_TOASTS = 4;

const DEFAULT_DURATION_MS: Record<ToastTone, number> = {
  ok: 4200,
  info: 4200,
  warn: 6000,
  bad: 6000
};

const TONE_STYLES: Record<
  ToastTone,
  {
    stripe: string;
    iconBox: string;
    progress: string;
  }
> = {
  ok: {
    stripe: "bg-[var(--ok)]",
    iconBox: "bg-[var(--ok-bg)] text-[var(--ok-fg)]",
    progress: "bg-[var(--ok)]"
  },
  warn: {
    stripe: "bg-[var(--warn)]",
    iconBox: "bg-[var(--warn-bg)] text-[var(--warn-fg)]",
    progress: "bg-[var(--warn)]"
  },
  bad: {
    stripe: "bg-[var(--bad)]",
    iconBox: "bg-[var(--bad-bg)] text-[var(--bad-fg)]",
    progress: "bg-[var(--bad)]"
  },
  info: {
    stripe: "bg-[var(--info)]",
    iconBox: "bg-[var(--info-bg)] text-[var(--info-fg)]",
    progress: "bg-[var(--info)]"
  }
};

const NOOP_TOAST_API: ToastApi = {
  show: () => "",
  success: () => "",
  warning: () => "",
  error: () => "",
  info: () => "",
  dismiss: () => {},
  clear: () => {}
};

const ToastContext = createContext<ToastApi | null>(null);

function ToastToneIcon({ tone }: { tone: ToastTone }) {
  if (tone === "ok") return <CheckCircle2 size={16} aria-hidden="true" />;
  if (tone === "warn") return <AlertTriangle size={16} aria-hidden="true" />;
  if (tone === "bad") return <AlertCircle size={16} aria-hidden="true" />;
  return <Info size={16} aria-hidden="true" />;
}

function ToastItem({
  item,
  onDismiss
}: {
  item: ToastEntry;
  onDismiss: (id: string) => void;
}) {
  const [paused, setPaused] = useState(false);
  const remainingRef = useRef(item.durationMs);
  const startedAtRef = useRef<number | null>(null);
  const timerRef = useRef<number | null>(null);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (item.durationMs <= 0) return;
    if (paused) {
      clearTimer();
      if (startedAtRef.current !== null) {
        const elapsed = Date.now() - startedAtRef.current;
        remainingRef.current = Math.max(0, remainingRef.current - elapsed);
        startedAtRef.current = null;
      }
      return;
    }

    const wait = remainingRef.current;
    if (wait <= 0) {
      onDismiss(item.id);
      return;
    }

    startedAtRef.current = Date.now();
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      startedAtRef.current = null;
      onDismiss(item.id);
    }, wait);

    return clearTimer;
  }, [clearTimer, item.durationMs, item.id, onDismiss, paused]);

  const styles = TONE_STYLES[item.tone];
  const isAlert = item.tone === "bad";

  return (
    <div
      data-ui-toast={item.tone}
      role={isAlert ? "alert" : "status"}
      aria-live={isAlert ? "assertive" : "polite"}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      className="ui-toast-enter pointer-events-auto relative flex items-start gap-3 overflow-hidden rounded-[12px] border border-[var(--border)] bg-[var(--bg)] py-3 pl-4 pr-3 shadow-[var(--shadow-dialog)]"
    >
      <span
        aria-hidden="true"
        className={`absolute inset-y-0 left-0 w-[3.5px] ${styles.stripe}`}
      />
      <span
        aria-hidden="true"
        className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${styles.iconBox}`}
      >
        <ToastToneIcon tone={item.tone} />
      </span>
      <div className="min-w-0 flex-1 pt-0.5">
        <p className="text-[13.5px] font-semibold leading-[1.35] text-[var(--fg)]">
          {item.title}
        </p>
        {item.description && (
          <p className="mt-0.5 break-words text-[12.5px] leading-[1.45] text-[var(--muted)]">
            {item.description}
          </p>
        )}
      </div>
      <button
        type="button"
        onClick={() => onDismiss(item.id)}
        aria-label="Đóng thông báo"
        className="shrink-0 rounded-[6px] p-1 text-[var(--muted)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--fg)]"
      >
        <X size={14} aria-hidden="true" />
      </button>
      {item.durationMs > 0 && (
        <span
          aria-hidden="true"
          className={`ui-toast-progress absolute inset-x-0 bottom-0 h-[2px] opacity-70 ${styles.progress}`}
          style={{
            animationDuration: `${item.durationMs}ms`,
            animationPlayState: paused ? "paused" : "running"
          }}
        />
      )}
    </div>
  );
}

function ToastViewport({
  toasts,
  onDismiss
}: {
  toasts: ToastEntry[];
  onDismiss: (id: string) => void;
}) {
  if (toasts.length === 0) return null;

  return (
    <div
      role="region"
      aria-label="Thông báo hệ thống"
      className="pointer-events-none fixed right-3 top-2.5 z-[90] flex w-[min(380px,calc(100vw-24px))] flex-col gap-2.5 sm:right-5 sm:top-3"
    >
      {toasts.map((item) => (
        <ToastItem key={item.id} item={item} onDismiss={onDismiss} />
      ))}
    </div>
  );
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastEntry[]>([]);
  const seqRef = useRef(0);

  const dismiss = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const clear = useCallback(() => {
    setToasts([]);
  }, []);

  const show = useCallback((input: ToastInput): string => {
    seqRef.current += 1;
    const id = `toast-${seqRef.current}-${Date.now()}`;
    const tone: ToastTone = input.tone ?? "info";
    const durationMs =
      typeof input.durationMs === "number" ? input.durationMs : DEFAULT_DURATION_MS[tone];
    const entry: ToastEntry = {
      id,
      tone,
      title: input.title,
      description: input.description,
      durationMs
    };
    setToasts((prev) => {
      const next = [...prev, entry];
      return next.length > MAX_TOASTS ? next.slice(next.length - MAX_TOASTS) : next;
    });
    return id;
  }, []);

  const api = useMemo<ToastApi>(
    () => ({
      show,
      success: (title, description, durationMs) =>
        show({ tone: "ok", title, description, durationMs }),
      warning: (title, description, durationMs) =>
        show({ tone: "warn", title, description, durationMs }),
      error: (title, description, durationMs) =>
        show({ tone: "bad", title, description, durationMs }),
      info: (title, description, durationMs) =>
        show({ tone: "info", title, description, durationMs }),
      dismiss,
      clear
    }),
    [clear, dismiss, show]
  );

  return (
    <ToastContext.Provider value={api}>
      {children}
      <ToastViewport toasts={toasts} onDismiss={dismiss} />
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi {
  return useContext(ToastContext) ?? NOOP_TOAST_API;
}
