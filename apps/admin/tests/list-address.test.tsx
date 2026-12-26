import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import {
  customersAddress,
  followAddress,
  lastPageOf,
  leavesPage,
  ordersAddress,
  productsAddress,
  readListAddress,
  writeListAddress
} from "../src/lib/list-address";

const id = "00000000-0000-7000-8000-000000000001";

test("order filters come from the address, unknown values and customer data never do", () => {
  assert.deepEqual(readListAddress("status=pending&flag=needs_refund", ordersAddress), { status: "pending", flag: "needs_refund" });
  assert.deepEqual(readListAddress("?status=confirmed", ordersAddress), { status: "confirmed" });
  assert.deepEqual(
    readListAddress(`status=invalid&flag=secret&q=0912345678&customerId=${id}&customer=Lan&from=2026-02-31&page=0&pageSize=9999`, ordersAddress),
    {}
  );
  // Payment-entry statuses share the label map but are not order filters.
  assert.deepEqual(readListAddress("paymentStatus=voided", ordersAddress), {});
});

test("neither orders nor customers can write a search or a person into the address", () => {
  const personal = { q: "0912345678", phone: "0912345678", email: "a@example.invalid", name: "Lan", customerId: id };
  for (const rules of [ordersAddress, customersAddress]) {
    for (const key of Object.keys(personal)) assert.equal(key in rules, false);
  }
  const order: Record<string, string> = { status: "pending", ...personal };
  const customer: Record<string, string> = { group: "retail", ...personal };
  assert.equal(writeListAddress(order, ordersAddress), "status=pending");
  assert.equal(writeListAddress(customer, customersAddress), "group=retail");
});

test("the address round-trips and leaves out page 1 and unusable values", () => {
  const values = { q: "ấm tử sa", status: "active", category: id, page: "3", pageSize: "50" };
  assert.deepEqual(readListAddress(writeListAddress(values, productsAddress), productsAddress), values);
  assert.equal(writeListAddress({ page: "1", stock: "nhieu", category: "x" }, productsAddress), "");
  const customers = { contactStatus: "active", tag: id, minLtv: "1000000", deliveredFrom: "2026-11-01", deliveredTo: "2026-11-30", sort: "fullName:asc", page: "2" };
  assert.deepEqual(readListAddress(writeListAddress(customers, customersAddress), customersAddress), customers);
});

test("typing goes on while our own address change lands, and a change from elsewhere replaces the text", () => {
  const typing = { text: "ấm tử", seen: "", sent: ["ấm", "ấm t"] };
  assert.deepEqual(followAddress(typing, "ấm"), { text: "ấm tử", seen: "ấm", sent: ["ấm t"] });
  // Only the last of two quick changes may ever be rendered.
  assert.deepEqual(followAddress(typing, "ấm t"), { text: "ấm tử", seen: "ấm t", sent: [] });
  assert.deepEqual(followAddress(typing, "chén"), { text: "chén", seen: "chén", sent: [] });
  assert.equal(followAddress(typing, ""), typing);
});

test("only a plain click on a link to another page counts as leaving the list", () => {
  const dom = new JSDOM(`<a id="other" href="/orders/1"><b>DH-001</b></a><a id="same" href="/orders">x</a><a id="hash" href="#main">x</a>
    <a id="tab" href="/orders/1" target="_blank">x</a><a id="file" href="/x.csv" download>x</a><a id="phone" href="tel:0912345678">x</a>
    <a id="site" href="https://zalo.example/1">x</a><button id="button">x</button>`, { url: "https://admin.example.invalid/orders?page=2" });
  const { document, MouseEvent } = dom.window;
  const leaves = (selector: string, init: MouseEventInit = {}) => {
    let result: boolean | undefined;
    const listen = (event: Event) => { result = leavesPage(event as MouseEvent); event.preventDefault(); };
    document.addEventListener("click", listen, { capture: true, once: true });
    document.querySelector(selector)!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...init }));
    return result;
  };
  assert.equal(leaves("#other"), true);
  assert.equal(leaves("#other b"), true);
  assert.equal(leaves("#site"), true);
  for (const init of [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }]) {
    assert.equal(leaves("#other", init), false, JSON.stringify(init));
  }
  for (const selector of ["#same", "#hash", "#tab", "#file", "#phone", "#button"]) assert.equal(leaves(selector), false, selector);
});

test("the last page of a list is at least page 1", () => {
  assert.deepEqual([[0, 20], [20, 20], [21, 20], [41, 10]].map(([total, size]) => lastPageOf(total, size)), [1, 1, 2, 5]);
});
