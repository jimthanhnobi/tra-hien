import type { components, paths } from "@teapremium/api-client";
import { AdminApi, ApiError } from "./api";
import type { OrderDispatch } from "./order-attempts";
import type { Product, ProductQuery } from "./products-api";

export type OrderSchemas = components["schemas"];
export type Order = OrderSchemas["AdminOrderDetailView"];
export type OrderListItem = OrderSchemas["AdminOrderListItemView"];
export type Shipment = OrderSchemas["ShipmentDetailView"];
type GeneratedOrderQuery = NonNullable<paths["/api/v1/admin/orders"]["get"]["parameters"]["query"]>;
export type OrderQuery = Omit<GeneratedOrderQuery, "page" | "pageSize"> & { page?: number; pageSize?: number };
type AwaitingQuery = NonNullable<paths["/api/v1/admin/payments/awaiting"]["get"]["parameters"]["query"]>;

export const ordersKey = ["orders"] as const;

function required<T>(data: T | undefined): T {
  if (data === undefined) throw new ApiError(502, {});
  return data;
}

const idempotent = (key: string, mode: OrderDispatch["mode"]) => ({
  "Idempotency-Key": key,
  ...(mode && { "Idempotency-Mode": mode })
});
// This request-local middleware runs after AdminApi obtains the actor-bound CSRF.
const guardWrite = (beforeDispatch: () => void) => [{ onRequest: beforeDispatch }];
// The generated return routes require this header. AdminApi replaces the
// placeholder with a fresh token before sending the request.
const csrf = { "X-CSRF-TOKEN": "" };

export class OrdersApi {
  private readonly client;
  constructor(admin: AdminApi, readonly actorId: string) {
    this.client = admin.forActor(actorId);
  }

  async list(query: OrderQuery, term: string, signal?: AbortSignal) {
    if (term) {
      const body = { ...query, q: term } satisfies OrderSchemas["SearchAdminOrdersRequest"];
      return required((await this.client.POST("/api/v1/admin/orders/search", { body, signal })).data);
    }
    return required((await this.client.GET("/api/v1/admin/orders", { params: { query }, signal })).data);
  }

  async get(id: string, signal?: AbortSignal) {
    return required((await this.client.GET("/api/v1/admin/orders/{id}", { params: { path: { id } }, signal })).data);
  }

  async products(query: ProductQuery, signal?: AbortSignal): Promise<Product[]> {
    return required((await this.client.GET("/api/v1/admin/products", { params: { query }, signal })).data).items;
  }

  async create(body: OrderSchemas["CreateAdminOrderRequest"], key: string, dispatch: OrderDispatch) {
    return required((await this.client.POST("/api/v1/admin/orders", { params: { header: idempotent(key, dispatch.mode) }, body, middleware: guardWrite(dispatch.beforeDispatch) })).data);
  }

  async patch(id: string, body: OrderSchemas["PatchAdminOrderRequest"]) {
    return required((await this.client.PATCH("/api/v1/admin/orders/{id}", { params: { path: { id } }, body })).data);
  }

  async confirm(id: string, body: OrderSchemas["ConfirmAdminOrderRequest"]) {
    return required((await this.client.POST("/api/v1/admin/orders/{id}/confirm", { params: { path: { id } }, body })).data);
  }

  async cancel(id: string, body: OrderSchemas["CancelAdminOrderRequest"]) {
    return required((await this.client.POST("/api/v1/admin/orders/{id}/cancel", { params: { path: { id } }, body })).data);
  }

  async extendPayment(id: string, body: OrderSchemas["ExtendOrderPaymentRequest"]) {
    return required((await this.client.POST("/api/v1/admin/orders/{id}/extend-payment", { params: { path: { id } }, body })).data);
  }

  async createReviewLink(orderLineId: string) {
    return required((await this.client.POST("/api/v1/admin/order-lines/{id}/review-link", {
      params: { path: { id: orderLineId } }
    })).data);
  }

  async reorder(id: string, body: OrderSchemas["ReorderAdminOrderRequest"], key: string, dispatch: OrderDispatch) {
    const { data, response } = await this.client.POST("/api/v1/admin/orders/{id}/reorder", {
      params: { path: { id }, header: idempotent(key, dispatch.mode) }, body, middleware: guardWrite(dispatch.beforeDispatch)
    });
    const created = required(data);
    if (response.status !== 201 || response.headers.get("Location") !== "/api/v1/admin/orders/" + created.id) {
      throw new ApiError(502, {});
    }
    return created;
  }

  async audit(id: string, page: number, signal?: AbortSignal) {
    return required((await this.client.GET("/api/v1/admin/audit", {
      params: { query: { entityType: "sales.orders", entityId: id, page, pageSize: 20 } }, signal
    })).data);
  }

  async recordPayment(id: string, body: OrderSchemas["RecordOrderPaymentRequest"], key: string, dispatch: OrderDispatch) {
    return required((await this.client.POST("/api/v1/admin/orders/{id}/payments", {
      params: { path: { id }, header: idempotent(key, dispatch.mode) }, body, middleware: guardWrite(dispatch.beforeDispatch)
    })).data);
  }

  async voidPayment(id: string, body: OrderSchemas["VoidPaymentRequest"]) {
    return required((await this.client.POST("/api/v1/admin/payments/{id}/void", { params: { path: { id } }, body })).data);
  }

  async refund(id: string, body: OrderSchemas["CreateOrderRefundRequest"], key: string, dispatch: OrderDispatch) {
    return required((await this.client.POST("/api/v1/admin/orders/{id}/refunds", {
      params: { path: { id }, header: idempotent(key, dispatch.mode) }, body, middleware: guardWrite(dispatch.beforeDispatch)
    })).data);
  }

  async awaiting(query: AwaitingQuery, signal?: AbortSignal) {
    return required((await this.client.GET("/api/v1/admin/payments/awaiting", { params: { query }, signal })).data);
  }

  async settle(body: OrderSchemas["CreateCodSettlementRequest"], key: string, dispatch: OrderDispatch) {
    return required((await this.client.POST("/api/v1/admin/cod-settlements", { params: { header: idempotent(key, dispatch.mode) }, body, middleware: guardWrite(dispatch.beforeDispatch) })).data);
  }

  async createShipment(id: string, body: OrderSchemas["CreateOrderShipmentRequest"]) {
    return required((await this.client.POST("/api/v1/admin/orders/{id}/shipments", { params: { path: { id } }, body })).data);
  }

  async patchShipment(id: string, body: OrderSchemas["PatchShipmentRequest"]) {
    return required((await this.client.PATCH("/api/v1/admin/shipments/{id}", { params: { path: { id } }, body })).data);
  }

  async shipmentEvent(id: string, body: OrderSchemas["RecordShipmentEventRequest"], beforeDispatch: () => void) {
    return required((await this.client.POST("/api/v1/admin/shipments/{id}/events", { params: { path: { id } }, body, middleware: guardWrite(beforeDispatch) })).data);
  }

  async returns(orderId: string, page: number, signal?: AbortSignal) {
    return required((await this.client.GET("/api/v1/admin/returns", {
      params: { query: { orderId, page, pageSize: 20 } }, signal
    })).data);
  }

  async getReturn(id: string, signal?: AbortSignal) {
    return required((await this.client.GET("/api/v1/admin/returns/{id}", { params: { path: { id } }, signal })).data);
  }

  async createReturn(body: OrderSchemas["CreateReturnRequest"], key: string, dispatch: OrderDispatch) {
    const { data, response } = await this.client.POST("/api/v1/admin/returns", {
      params: { header: { ...csrf, ...idempotent(key, dispatch.mode) } }, body, middleware: guardWrite(dispatch.beforeDispatch)
    });
    const created = required(data);
    if (response.status !== 201 || response.headers.get("Location") !== "/api/v1/admin/returns/" + created.id) {
      throw new ApiError(502, {});
    }
    return created;
  }

  async approveReturn(id: string, body: OrderSchemas["ApproveReturnRequest"]) {
    return required((await this.client.POST("/api/v1/admin/returns/{id}/approve", {
      params: { path: { id }, header: csrf }, body
    })).data);
  }

  async rejectReturn(id: string, body: OrderSchemas["RejectReturnRequest"]) {
    return required((await this.client.POST("/api/v1/admin/returns/{id}/reject", {
      params: { path: { id }, header: csrf }, body
    })).data);
  }

  async finishReturn(id: string, action: "receive-goods" | "resolve", rowVersion: string) {
    return required((await this.client.POST(action === "resolve"
      ? "/api/v1/admin/returns/{id}/resolve" : "/api/v1/admin/returns/{id}/receive-goods", {
      params: { path: { id }, header: csrf }, body: { rowVersion }
    })).data);
  }

  async createReplacement(id: string, body: OrderSchemas["CreateReplacementShipmentRequest"]) {
    return required((await this.client.POST("/api/v1/admin/returns/{id}/shipments", {
      params: { path: { id }, header: csrf }, body
    })).data);
  }

  async uploadEvidence(file: File, send = fetch) {
    const photo = /^image\/(jpeg|png|webp|avif)$/.test(file.type);
    const video = /^video\/(mp4|quicktime)$/.test(file.type);
    if ((!photo && !video) || file.size < 1 || file.size > (photo ? 15 : 50) * 1024 * 1024) {
      throw new ApiError(400, { code: "evidence_file_invalid" });
    }
    const intent = required((await this.client.POST("/api/v1/admin/media/upload-intents", {
      body: { fileName: file.name, mimeType: file.type, byteSize: file.size, purpose: "evidence" }
    })).data);
    const url = privateAssetUrl(intent.putUrl, intent.expiresAt);
    if (!url) throw new ApiError(422, { code: "evidence_upload_expired" });
    const headers = new Headers(intent.headers);
    headers.delete("Authorization");
    headers.delete("X-CSRF-TOKEN");
    headers.delete("Cookie");
    try {
      const response = await send(url, {
        method: "PUT", headers, body: file, credentials: "omit", redirect: "error", referrerPolicy: "no-referrer",
        signal: AbortSignal.timeout(Math.min(Date.parse(intent.expiresAt) - Date.now(), 90_000))
      });
      if (!response.ok) throw new Error();
    } catch {
      throw new ApiError(503, { code: "evidence_upload_failed" });
    }
    const asset = required((await this.client.POST("/api/v1/admin/media/upload-intents/{id}/complete", {
      params: { path: { id: intent.uploadId } }
    })).data);
    if (asset.purpose !== "evidence") throw new ApiError(502, {});
    return asset.id;
  }
}

export function privateAssetUrl(value: string, expiresAt: string) {
  if (!URL.canParse(value) || !(Date.parse(expiresAt) > Date.now())) return null;
  const url = new URL(value);
  return url.protocol === "https:" && !url.username && !url.password ? url : null;
}
