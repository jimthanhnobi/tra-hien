import { ApiError } from "./api";
import { uncertainWrite } from "./orders-forms";

export type OrderDispatch = {
  beforeDispatch: () => void;
  mode?: "replay-only";
};

type Prepared = {
  marker: string;
  send: (dispatch: OrderDispatch) => Promise<unknown>;
  started: number;
  wallStart: number;
  replayable: boolean;
};

type Attempt =
  | { phase: "pending"; request: Prepared }
  | { phase: "uncertain"; request: Prepared; error: unknown }
  | { phase: "saved"; result: unknown; marker: string }
  | { phase: "rejected"; error: unknown }
  | { phase: "reconcile"; error?: unknown }
  | { phase: "unavailable"; error: ApiError };

const reconcile: Attempt = { phase: "reconcile" };
const unavailable = {
  phase: "unavailable" as const, error: new ApiError(409, { code: "order_recovery_storage_unavailable" })
};
const retentionMs = 48 * 60 * 60 * 1000;
const keyFor = (scope: string) => "tra-hien:pending-order-write:" + scope;

// One runtime per tab. Web Locks protect the persistent marker and dispatch
// for each actor/operation/resource scope. Payloads and replay keys stay here.
export class OrderAttempts {
  private readonly attempts = new Map<string, Attempt>();
  private readonly listeners = new Set<() => void>();

  subscribe = (listener: () => void) => {
    if (this.listeners.size === 0) window.addEventListener("storage", this.storageChanged);
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0) window.removeEventListener("storage", this.storageChanged);
    };
  };

  read = (scope: string): Attempt | undefined => {
    if (typeof window === "undefined") return undefined;
    const current = this.attempts.get(scope);
    if (current?.phase === "pending") return current;
    try {
      if (!navigator.locks) return unavailable;
      const marker = this.marker(scope);
      if (current?.phase === "uncertain") return marker === current.request.marker ? current
        : marker ? reconcile : unavailable;
      if (current?.phase === "saved" && marker === current.marker) return current;
      if (marker) return current?.phase === "reconcile" ? current : reconcile;
      return current?.phase === "reconcile" ? unavailable : current;
    } catch { return unavailable; }
  };

  clearPayloads() {
    this.attempts.clear();
    this.notify();
  }

  async acknowledgeSaved(scope: string, expected: Extract<Attempt, { phase: "saved" }>) {
    return this.withLock(scope, async () => {
      if (this.attempts.get(scope) !== expected || this.marker(scope) !== expected.marker) return false;
      try { localStorage.removeItem(keyFor(scope)); }
      catch {
        this.update(scope, reconcile);
        throw unavailable.error;
      }
      this.attempts.delete(scope);
      this.notify();
      return true;
    }, true);
  }

  marker(scope: string) {
    return localStorage.getItem(keyFor(scope));
  }

  async reconcile(scope: string, reviewedMarker: string) {
    return this.withLock(scope, async () => {
      if (this.marker(scope) !== reviewedMarker || this.read(scope)?.phase !== "reconcile") return false;
      localStorage.removeItem(keyFor(scope));
      this.attempts.delete(scope);
      this.notify();
      return true;
    });
  }

  async start(scope: string, replayable: boolean, prepare: () => Prepared["send"]) {
    await this.withLock(scope, async () => {
      const current = this.read(scope);
      if (current && current.phase !== "rejected") return;
      if (this.marker(scope)) return;
      const send = prepare();
      const request = { send, replayable, marker: crypto.randomUUID(), started: performance.now(), wallStart: Date.now() };
      localStorage.setItem(keyFor(scope), request.marker);
      if (this.marker(scope) !== request.marker) throw unavailable.error;
      await this.execute(scope, request, false);
    });
  }

  async retry(scope: string) {
    await this.withLock(scope, async () => {
      const current = this.attempts.get(scope);
      if (current?.phase !== "uncertain") return;
      await this.execute(scope, current.request, true);
    });
  }

  private async execute(scope: string, request: Prepared, replay: boolean) {
    const pending: Attempt = { phase: "pending", request };
    this.update(scope, pending);
    const beforeDispatch = () => {
      try {
        if (this.marker(scope) !== request.marker) throw unavailable.error;
      } catch { throw unavailable.error; }
      if (replay && (performance.now() - request.started >= retentionMs
        || Date.now() - request.wallStart >= retentionMs)) {
        throw new ApiError(409, { code: "order_retry_expired" });
      }
    };
    let next: Attempt;
    try {
      beforeDispatch();
      const dispatch: OrderDispatch = { beforeDispatch, mode: replay ? "replay-only" : undefined };
      next = { phase: "saved", result: await request.send(dispatch), marker: request.marker };
    } catch (error) {
      const requiresReview = error instanceof ApiError && (
        error.code === "order_actor_changed" || error.code === "csrf_invalid"
        || error.code === "order_retry_expired" || error.code === "order_recovery_storage_unavailable"
        || error.code === "idempotency_reconciliation_required"
      );
      if (requiresReview) next = { phase: "reconcile", error };
      else if (replay || uncertainWrite(error)) {
        next = request.replayable ? { phase: "uncertain", request, error } : reconcile;
      } else next = { phase: "rejected", error };
    }

    if (next.phase === "rejected") {
      try {
        if (this.marker(scope) === request.marker) localStorage.removeItem(keyFor(scope));
        else next = reconcile;
      } catch { next = reconcile; }
    }

    // Keep a success marker until the active route can consume the result.
    // Session changes can discard payloads without discarding evidence.
    if (this.attempts.get(scope) === pending) this.update(scope, next);
    else this.notify();
  }

  private async withLock<T>(scope: string, work: () => Promise<T>, wait = false) {
    if (!navigator.locks) throw unavailable.error;
    let acquired = false;
    try {
      return await navigator.locks.request(keyFor(scope), { ifAvailable: !wait }, lock => {
        if (!lock) throw new ApiError(409, { code: "order_recovery_busy" });
        acquired = true;
        return work();
      });
    } catch (error) {
      if (error instanceof ApiError || acquired && !(error instanceof DOMException)) throw error;
      throw unavailable.error;
    }
  }

  private storageChanged = (event: StorageEvent) => {
    if (event.key === null || event.key.startsWith(keyFor(""))) this.notify();
  };

  private update(scope: string, attempt: Attempt) {
    this.attempts.set(scope, attempt);
    this.notify();
  }

  private notify() {
    for (const listener of this.listeners) listener();
  }
}
