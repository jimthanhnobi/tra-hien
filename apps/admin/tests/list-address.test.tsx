import assert from "node:assert/strict";
import test from "node:test";
import {
  customersAddress,
  followAddress,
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
