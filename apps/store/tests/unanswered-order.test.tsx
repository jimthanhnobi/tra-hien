import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { clearOrderSent, hasUnansweredOrder, markOrderSent } from "../src/lib/unanswered-order";

function useStorage(t: TestContext, storage: Partial<Storage>) {
  Object.defineProperty(globalThis, "window", { value: { sessionStorage: storage }, configurable: true });
  t.after(() => Reflect.deleteProperty(globalThis, "window"));
}

function memoryStorage(): Partial<Storage> {
  const items = new Map<string, string>();
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
    removeItem: (key) => void items.delete(key)
  };
}

test("marking a sent order works where crypto.randomUUID is missing", (t) => {
  useStorage(t, memoryStorage());
  t.mock.method(crypto, "randomUUID", () => {
    throw new TypeError("crypto.randomUUID is not a function");
  });
  const first = markOrderSent();
  assert.equal(hasUnansweredOrder(), true);
  assert.notEqual(markOrderSent(), first);
});

test("a late answer clears only its own order, never the mark of a newer one", (t) => {
  useStorage(t, memoryStorage());
  const older = markOrderSent();
  const newer = markOrderSent();

  clearOrderSent(older);
  assert.equal(hasUnansweredOrder(), true);
  clearOrderSent(newer);
  assert.equal(hasUnansweredOrder(), false);

  markOrderSent();
  clearOrderSent();
  assert.equal(hasUnansweredOrder(), false);
});

test("blocked storage never stops an order from being sent", (t) => {
  const blocked = () => {
    throw new Error("storage is blocked");
  };
  useStorage(t, { getItem: blocked, setItem: blocked, removeItem: blocked });
  const mark = markOrderSent();
  assert.ok(mark);
  clearOrderSent(mark);
  assert.equal(hasUnansweredOrder(), false);
});
