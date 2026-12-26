import type { Page } from "@playwright/test";
import type { Auth } from "../../src/lib/api";
import type { Order, OrderSchemas, Shipment } from "../../src/lib/orders-api";

export const uuid = (n: number) => "10000000-0000-7000-8000-" + String(n).padStart(12, "0");
export const orderId = uuid(1);
export const nextId = uuid(2);
export const customerId = uuid(3);
export const lineId = uuid(6);
export const shipmentId = uuid(7);
export const returnId = uuid(8);
export const paymentId = uuid(9);
export const evidenceId = uuid(10);
export const evidencePng = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNQ9Hf4DwAC9QGwu8Nv9gAAAABJRU5ErkJggg==", "base64");
export const variantId = uuid(5);
export const root = "/api/v1/admin";
export const time = "2026-11-20T03:00:00Z";
export const phone = "0912345678";
export const name = "Khách kiểm thử";
export const address = "12 Đường Kiểm Thử";
export const readOnly = ["orders.read"];
const sales = [...readOnly, "orders.write", "catalog.read", "customers.read", "payments.write", "returns.write"];
export const owner = [...sales, "audit.read", "refunds.write", "orders.override_price", "costs.read"];

export const shipment: Shipment = {
  id: shipmentId, orderId, orderCode: "DH-001", orderStatus: "shipping", orderRowVersion: "v1", rowVersion: "s1", purpose: "order",
  returnRequestId: null, provider: "manual", carrierName: "Hãng A", trackingCode: "MA-001", status: "created",
  codAmountVnd: 150000, shippingCostVnd: null, returnCostVnd: null, note: null, createdBy: uuid(101), createdAt: time,
  pickedUpAt: null, deliveredAt: null, failedAt: null, returnedAt: null, lostAt: null, events: []
};
export function orderData(overrides: Partial<Order> = {}): Order {
  return {
    id: orderId, code: "DH-001", customerId, customerCode: "KH-001", origin: "admin", salesChannel: "phone",
    status: "pending", paymentMethod: "cod", paymentStatus: "unpaid", paymentDueAt: null, contactName: name, contactPhone: phone,
    contactEmail: null, receiverName: name, receiverPhone: phone, provinceCode: "01", provinceName: "Hà Nội",
    wardCode: "00001", wardName: "Phúc Xá", addressLine: address, subtotalVnd: 150000, discountVnd: 0, shippingFeeVnd: 0,
    totalVnd: 150000, discountNote: null, voucherId: null, referralCode: null, acquisitionSource: "other", isFirstPurchase: true,
    customerNote: null, internalNote: null, statusReason: null, paidVnd: 0, refundedVnd: 0, overpaymentRefundedVnd: 0,
    effectivePaidVnd: 0, netPaidVnd: 0, remainingToPayVnd: 150000, overpaidVnd: 0, isOverpaid: false, needsRefund: false,
    isExpiring: false, isBackfilled: false, createdByStaffId: uuid(101), placedAt: time, confirmedAt: null, shippedAt: null,
    deliveredAt: null, failedAt: null, cancelledAt: null, createdAt: time, updatedAt: time, rowVersion: "v1",
    lines: [{ id: lineId, variantId, productId: uuid(4), sku: "TRA-01", productName: "Trà sen", variantName: "100 g", quantity: 1,
      listPriceVnd: 150000, unitPriceVnd: 150000, priceSource: "list", priceOverrideReason: null, lineTotalVnd: 150000, returnedQuantity: 0 }],
    payments: [], refunds: [], shipments: [], returns: [], history: [], warnings: [], ...overrides
  };
}
export const payment: Order["payments"][number] = {
  id: paymentId, method: "cash", provider: "manual", amountVnd: 150000, status: "confirmed", bankReference: null, receivedAt: time,
  codSettlementId: null, note: null, voidReason: null, createdBy: uuid(101), createdAt: time, confirmedBy: uuid(101), confirmedAt: time
};
export function returnData(overrides: Partial<OrderSchemas["ReturnSummary"]> = {}): OrderSchemas["ReturnDetail"] {
  return {
    return: { id: returnId, code: "DT-001", orderId, reason: "defective", status: "approved", resolution: "refund",
      requestedAt: time, resolvedAt: null, rowVersion: "r1", ...overrides },
    decidedAt: null, decidedBy: null, decisionNote: null, description: "Hàng lỗi", goodsReceived: false, evidence: [],
    lines: [{ orderLineId: lineId, quantity: 1, restockable: true }], shipments: []
  };
}
export const paymentIds = [uuid(30), uuid(31), uuid(32), uuid(33)];
const awaitingCod = paymentIds.map((id, index) => ({
  paymentId: id, orderId: uuid(index + 20), orderCode: "COD-" + (index + 1), amountVnd: 100000,
  carrierName: index === 3 ? "Hãng B" : "Hãng A", trackingCode: "TRACK", deliveredAt: time, createdAt: time
}));
type Call = { path: string; method: string; search: string; body: Record<string, unknown>; key?: string; mode?: string; csrf?: string };

export async function setup(page: Page, options: {
  permissions?: string[]; roles?: string[]; order?: Partial<Order>; returnDetail?: OrderSchemas["ReturnDetail"];
  createFailure?: "lost" | "rejected"; createRefusals?: { status: number; problem: unknown }[]; extraProducts?: unknown[]; settleFailure?: boolean; returnFailure?: boolean; refundFailure?: boolean; shipmentConflict?: Partial<Shipment>; delayShipmentEvent?: boolean;
  editConflicts?: Order["lines"][];
  codItems?: typeof awaitingCod; codRemoveOnConflict?: string;
} = {}) {
  let order = orderData(options.order);
  let detail = options.returnDetail;
  let codItems = options.codItems ?? awaitingCod;
  const calls: Call[] = [];
  const auth: Auth = {
    passwordChangeRequired: false, totpRequired: false,
    user: { id: uuid(101), email: "orders-fixture@example.invalid", displayName: "Nhân viên kiểm thử", isActive: true, mustChangePassword: false,
      totpEnabled: true, rowVersion: "u1", roles: options.roles ?? ["sales"], permissions: options.permissions ?? sales }
  };
  const attempts = (path: string, method: string) => calls.filter(call => call.path === path && call.method === method);
  function recordShipmentEvent(body: Call["body"]) {
    const current = order.shipments[0];
    const status = body.status as Shipment["status"];
    order = { ...order, status: status === "failed" ? "delivery_failed" : order.status,
      shipments: [{ ...current, status, events: [...current.events, {
        id: uuid(4000 + current.events.length), status, note: typeof body.note === "string" ? body.note : null,
        occurredAt: String(body.occurredAt), createdBy: auth.user.id, source: "manual"
      }] }] };
    if (detail && current.purpose === "replacement") {
      detail = { ...detail, shipments: [{ id: shipmentId, status }] };
    }
  }

  await page.context().route("**/api/v1/**", async route => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    const body = (request.postDataJSON() ?? {}) as Record<string, unknown>;
    const headers = await request.allHeaders();
    calls.push({ path, method, search: url.search, body, key: headers["idempotency-key"], mode: headers["idempotency-mode"], csrf: headers["x-csrf-token"] });
    const ok = (json: unknown = {}, status = 200, headers?: Record<string, string>) => route.fulfill({ status, json, headers });
    const failure = (status: number, code: string) => ok({ code }, status);
    const first = () => attempts(path, method).length === 1;
    const created = () => ok({ id: nextId, code: "DH-002", totalVnd: 145000 }, 201, { Location: root + "/orders/" + nextId });
    if (path === root + "/auth/me") return ok(auth);
    if (path === root + "/auth/csrf") return ok({ token: "test-csrf", actorId: auth.user.id });
    if (path === root + "/dashboard" && method === "GET") {
      const perms = new Set(auth.user.permissions);
      const hasFinance = perms.has("finance.read");
      const hasPayments = perms.has("orders.read") || perms.has("payments.write");
      return ok({
        generatedAtUtc: time,
        vietnamDate: "2026-11-20",
        orders: perms.has("orders.read") ? { pendingConfirmationOrders: 1, confirmedOrders: 0, awaitingBankTransferOrders: 0, needsRefundOrders: 0 } : null,
        payments: hasPayments ? { unsettledCodCount: codItems.length, unsettledCodAmountVnd: hasFinance ? codItems.length * 100000 : null, awaitingBankTransferAmountVnd: hasFinance ? 0 : null } : null,
        inventory: perms.has("inventory.read") && perms.has("inventory.write") ? { lowStockCount: 0, inventoryMismatchCount: 0 } : null,
        customerCare: perms.has("customers.read") ? { followUpsDueTodayCount: 0 } : null,
        monthlyRevenue: hasFinance ? { month: "2026-11", fromDateVn: "2026-11-01", toDateVn: "2026-11-30", deliveredOrdersCount: 0, grossMerchandiseVnd: 0, shippingFeeVnd: 0, refundsVnd: 0, netRevenueVnd: 0 } : null,
        operations: perms.has("staff.manage") ? { deadOutboxCount: 0 } : null
      }, 200, { "Cache-Control": "no-store" });
    }
    if (path === "/api/v1/store/provinces") return ok({ items: [{ code: "01", name: "Hà Nội", sortOrder: 1 }] });
    if (path === "/api/v1/store/provinces/01/wards") return ok({ provinceCode: "01", items: [{ code: "00001", name: "Phúc Xá", provinceCode: "01", sortOrder: 1 }] });
    if (path === root + "/customers/search" && method === "POST") return ok({
      items: [{ id: customerId, code: "KH-001", fullName: name, contactStatus: "active", phoneE164: phone }], totalItems: 1, page: 1, pageSize: 10
    });
    if (path === root + "/products") return ok({ items: [{
      id: uuid(4), name: "Trà sen", status: "active", variants: [{ id: variantId, name: "100 g", sku: "TRA-01", status: "active", priceVnd: 150000 }]
    }, ...(options.extraProducts ?? [])], page: 1, pageSize: 10, totalItems: 1 });
    if ((path === root + "/orders" && method === "GET") || path === root + "/orders/search") {
      const pageNo = Number(body.page ?? url.searchParams.get("page") ?? 1);
      return ok({ items: [{ ...order, itemCount: order.lines.length, ...(pageNo === 1 ? {} : { code: "DH-002", id: nextId }) }],
        page: pageNo, pageSize: 20, totalItems: 21 });
    }
    if (path === root + "/orders" && method === "POST") {
      if (first() && options.createFailure === "lost") return route.abort();
      if (first() && options.createFailure === "rejected") return failure(422, "discount_requires_owner");
      const refusal = options.createRefusals?.[attempts(path, method).length - 1];
      if (refusal) return ok(refusal.problem, refusal.status);
      return created();
    }
    if (path === root + "/orders/" + nextId) return ok(orderData({ id: nextId, code: "DH-002" }));
    if (path === root + "/orders/" + orderId && method === "GET") return ok(order);
    if (path === root + "/orders/" + orderId && method === "PATCH") {
      const index = attempts(path, method).length - 1;
      if (options.editConflicts ? index < options.editConflicts.length : index === 0) {
        order = { ...order, rowVersion: "v" + (index + 2), receiverName: "Người nhận đã cập nhật",
          lines: options.editConflicts?.[index] ?? order.lines };
        return failure(409, "concurrency_conflict");
      }
      order = { ...order, rowVersion: "saved", internalNote: String(body.internalNote ?? "") };
      return ok(order);
    }
    if (path.endsWith("/confirm")) { order = { ...order, status: "confirmed", rowVersion: "v4" }; return ok(order); }
    if (path.endsWith("/cancel")) { order = { ...order, status: "cancelled", rowVersion: "v5" }; return ok(order); }
    if (path.endsWith("/extend-payment")) {
      if (body.rowVersion !== order.rowVersion) return failure(409, "concurrency_conflict");
      const hours = Number(body.hours);
      const baseMs = Math.max(order.paymentDueAt ? Date.parse(order.paymentDueAt) : Date.parse(time), Date.parse(time));
      const nextDue = new Date(baseMs + hours * 60 * 60 * 1000).toISOString();
      order = {
        ...order,
        paymentDueAt: nextDue,
        isExpiring: false,
        rowVersion: "v-ext-" + attempts(path, method).length,
        history: [...order.history, {
          id: uuid(5000 + order.history.length),
          fromStatus: "pending",
          toStatus: "pending",
          actorType: "staff",
          actorId: auth.user.id,
          reason: `Gia hạn thanh toán +${hours} giờ: ${String(body.reason)}`,
          occurredAt: time
        }]
      };
      return ok(order);
    }
    if (path.endsWith("/reorder")) return first() ? route.abort() : created();
    if (path.endsWith("/audit")) return ok({
      items: [{ id: uuid(88), occurredAt: time, actorType: "staff", actorId: uuid(101), action: "update",
        changes: [{ field: "status", before: "pending", after: "confirmed" }] }], page: 1, pageSize: 20, totalItems: 1
    });
    if (path.endsWith("/packing-slip")) return route.fulfill({ contentType: "text/html", body: "<h1>Phiếu đóng gói · COD 150.000 ₫</h1>" });
    if (path === root + "/orders/" + orderId + "/payments") {
      if (first()) return route.abort();
      order = { ...order, payments: [payment], paidVnd: 150000, netPaidVnd: 150000, paymentStatus: "paid", remainingToPayVnd: 0 };
      return ok();
    }
    if (path.endsWith("/void")) {
      order = { ...order, payments: [{ ...payment, status: "voided" }], paymentStatus: "unpaid", paidVnd: 0, netPaidVnd: 0 };
      return ok();
    }
    if (path.endsWith("/refunds")) {
      if (options.refundFailure && first()) return route.abort();
      order = { ...order, refundedVnd: Number(body.amountVnd), paymentStatus: "partially_refunded" };
      if (body.kind === "return" && detail) detail = { ...detail, return: { ...detail.return, status: "resolved" } };
      return ok();
    }
    if (path.endsWith("/orders/" + orderId + "/shipments")) {
      order = { ...order, shipments: [shipment], status: "shipping" };
      return ok(shipment, 201);
    }
    if (path.endsWith("/shipments/" + shipmentId) && method === "PATCH") {
      if (options.shipmentConflict && first()) {
        order = { ...order, shipments: [{ ...order.shipments[0], ...options.shipmentConflict, rowVersion: "s2" }] };
        return failure(409, "concurrency_conflict");
      }
      order = { ...order, shipments: [{ ...order.shipments[0], ...body, rowVersion: "s3" }] };
      return ok(order.shipments[0]);
    }
    if (path.endsWith("/events")) {
      if (first() && options.delayShipmentEvent) return route.abort();
      recordShipmentEvent(body);
      return ok(order.shipments[0]);
    }
    if (path === root + "/media/upload-intents") return ok({
      uploadId: uuid(67), putUrl: "https://fixture.r2.cloudflarestorage.com/put-test", expiresAt: "2099-01-01T00:00:00Z", headers: {}
    });
    if (path.endsWith("/complete")) return ok({ id: evidenceId, purpose: "evidence" });
    if (path === root + "/returns" && method === "GET") return ok({ items: detail ? [detail.return] : [], page: 1, pageSize: 20, totalItems: detail ? 1 : 0 });
    if (path === root + "/returns" && method === "POST") {
      if (first() && options.returnFailure) return route.abort();
      detail = { ...returnData({ status: "requested", resolution: null }), description: String(body.description),
        evidence: [{ url: "https://fixture.r2.cloudflarestorage.com/get-test", id: evidenceId, byteSize: evidencePng.length, mimeType: "image/png", expiresAt: "2099-01-01T00:00:00Z" }] };
      return ok(detail.return, 201, { Location: root + "/returns/" + detail.return.id });
    }
    if (path === root + "/returns/" + returnId && method === "GET") return detail ? ok(detail) : failure(404, "not_found");
    if (path.endsWith("/approve") && detail) {
      const lines = body.lines as OrderSchemas["ApproveReturnRequest"]["lines"];
      detail = { ...detail, return: { ...detail.return, status: "approved", resolution: String(body.resolution), rowVersion: "r2" },
        lines: detail.lines.map(line => ({ ...line, restockable: lines.find(change => change.orderLineId === line.orderLineId)?.restockable ?? line.restockable })) };
      return ok(detail.return);
    }
    if (path.endsWith("/reject") && detail) { detail = { ...detail, return: { ...detail.return, status: "rejected" } }; return ok(detail.return); }
    if (path.endsWith("/receive-goods") && detail) { detail = { ...detail, goodsReceived: true }; return ok(detail.return); }
    if (path.endsWith("/resolve") && detail) { detail = { ...detail, return: { ...detail.return, status: "resolved" } }; return ok(detail.return); }
    if (path === root + "/returns/" + returnId + "/shipments" && detail) {
      detail = { ...detail, shipments: [{ id: shipmentId, status: "created" }] };
      order = { ...order, shipments: [{ ...shipment, purpose: "replacement", returnRequestId: returnId, codAmountVnd: 0 }] };
      return ok({ shipment: order.shipments[0], rowVersion: "r3" }, 201);
    }
    if (path === root + "/payments/awaiting") {
      const page = Number(url.searchParams.get("page") ?? 1);
      const pageSize = Number(url.searchParams.get("pageSize") ?? 20);
      const carrier = url.searchParams.get("carrier");
      const available = carrier ? codItems.filter(item => item.carrierName === carrier) : codItems;
      return ok({ type: url.searchParams.get("type"), codItems: available.slice((page - 1) * pageSize, page * pageSize),
        page, pageSize, totalItems: available.length, totalAmountVnd: available.length * 100000, bankTransferItems: [] });
    }
    if (path === root + "/cod-settlements") {
      if (first() && options.settleFailure) return route.abort();
      if (first() && options.codRemoveOnConflict) {
        codItems = codItems.filter(item => item.paymentId !== options.codRemoveOnConflict);
        return failure(409, "cod_payment_not_eligible");
      }
      return ok({ settlementId: uuid(100), settledAt: time, createdAt: time, grossCodVnd: 300000, feeVnd: 15000, netReceivedVnd: 285000,
        settledPaymentCount: 3, affectedOrderCount: 3, payments: awaitingCod.slice(0, 3).map(item => ({ ...item, paymentStatus: "confirmed" })) }, 201);
    }
    return failure(404, "not_found");
  });
  return { calls, attempts, commitLostShipmentEvent() {
    recordShipmentEvent(attempts(root + "/shipments/" + shipmentId + "/events", "POST")[0].body);
  } };
}
