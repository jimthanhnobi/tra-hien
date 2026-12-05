import type { components, paths } from "./generated/schema";

type Assert<T extends true> = T;

type LookupReq = paths["/api/v1/store/orders/lookup"]["post"]["requestBody"]["content"]["application/json"];
type LookupRes = paths["/api/v1/store/orders/lookup"]["post"]["responses"][200]["content"]["application/json"];
type CancelReq = paths["/api/v1/store/orders/lookup/cancel"]["post"]["requestBody"]["content"]["application/json"];
type CancelRes = paths["/api/v1/store/orders/lookup/cancel"]["post"]["responses"][200]["content"]["application/json"];
type ShippingView = components["schemas"]["StoreOrderLookupShippingView"];
type LineView = components["schemas"]["StoreOrderLookupLineView"];
type ShipmentView = components["schemas"]["StoreOrderLookupShipmentView"];

export type StoreOrderLookupContractAssertions = [
  Assert<{ code: string; phone: string } extends LookupReq ? true : false>,
  Assert<{ code: string; phone: string; reason?: string | null } extends CancelReq ? true : false>,
  Assert<LookupRes extends components["schemas"]["StoreOrderLookupView"] ? true : false>,
  Assert<CancelRes extends components["schemas"]["StoreOrderLookupView"] ? true : false>,
  Assert<"addressLine" extends keyof ShippingView ? false : true>,
  Assert<"street" extends keyof ShippingView ? false : true>,
  Assert<"contactEmail" extends keyof LookupRes ? false : true>,
  Assert<"internalNote" extends keyof LookupRes ? false : true>,
  Assert<"unitCostVnd" extends keyof LineView ? false : true>,
  Assert<"shippingCostVnd" extends keyof ShipmentView ? false : true>,
  Assert<"returnCostVnd" extends keyof ShipmentView ? false : true>,
  Assert<"note" extends keyof ShipmentView ? false : true>,
  Assert<"pending" | "confirmed" | "shipping" | "delivered" | "delivery_failed" | "cancelled" extends LookupRes["status"] ? true : false>,
  Assert<"cod" | "bank_transfer" extends LookupRes["paymentMethod"] ? true : false>,
  Assert<429 extends keyof paths["/api/v1/store/orders/lookup"]["post"]["responses"] ? true : false>,
  Assert<409 extends keyof paths["/api/v1/store/orders/lookup/cancel"]["post"]["responses"] ? true : false>
];
