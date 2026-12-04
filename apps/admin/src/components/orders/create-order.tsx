"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { Auth } from "../../lib/api";
import { customersRootKey, type CustomerSummary } from "../../lib/customers-api";
import { type OrdersApi, type OrderSchemas, ordersKey } from "../../lib/orders-api";
import { invalidField, optionalInteger, paymentMethods, readText, salesChannels, vietnamNow, vietnamTime, vnd } from "../../lib/orders-forms";
import { inventoryKey } from "../../lib/inventory-api";
import { CustomerLookup } from "./customer-lookup";
import { useAdmin } from "../providers";
import { discountInputs, LinesEditor, linePayload, orderEstimate, ShippingFields, shippingFields, type DraftLine } from "./order-editor";
import { Field, Note, Options, PersistentOrderForm, SelectField } from "./order-ui";

const adminChannels = Object.fromEntries(Object.entries(salesChannels).filter(([channel]) => channel !== "web"));

export function CreateOrder({ api, user }: { api: OrdersApi; user: Auth["user"] }) {
  const router = useRouter();
  const { queries, setNotice } = useAdmin();
  const [choice, setChoice] = useState<CustomerSummary>();
  const [customerMode, setCustomerMode] = useState<"search" | "new">(user.permissions.includes("customers.read") ? "search" : "new");
  const canFindCustomer = user.permissions.includes("customers.read");
  const [newName, setNewName] = useState("");
  const [newPhone, setNewPhone] = useState("");
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [discount, setDiscount] = useState("");
  const [fee, setFee] = useState("");
  const [method, setMethod] = useState<OrderSchemas["CreateAdminOrderRequest"]["paymentMethod"]>("cod");
  const [confirmNow, setConfirmNow] = useState(false);
  const [backfill, setBackfill] = useState(false);
  const isOwner = user.roles.includes("owner");
  const estimate = orderEstimate(lines, discount, fee);

  return <div className="orders-workspace order-create">
    <Link href="/orders">Về danh sách đơn</Link>
    <h1>Tạo đơn hàng</h1>
    <section className="panel order-panel">
      <PersistentOrderForm<OrderSchemas["AdminOrderCreatedView"]> scope={user.id + ":create-order"} reconcileHref="/orders" onReconcile={() => api.list({ page: 1, pageSize: 20 }, "")} submit="Tạo đơn" onSaved={created => {
        void queries.invalidateQueries({ queryKey: ordersKey });
        void queries.invalidateQueries({ queryKey: customersRootKey });
        void queries.invalidateQueries({ queryKey: inventoryKey });
        setNotice("Đã tạo đơn " + created.code + " · " + vnd(created.totalVnd));
        router.push("/orders/" + created.id);
      }} prepare={data => {
        if (!lines.length) throw invalidField("lines", "Thêm ít nhất một sản phẩm.");
        if (customerMode === "search" && !choice) throw invalidField("customerId", "Chọn khách hàng hoặc tạo khách mới.");
        const body: OrderSchemas["CreateAdminOrderRequest"] = {
          ...(customerMode === "new" ? { newCustomer: { fullName: newName.trim(), phone: newPhone.trim() } } : { customerId: choice!.id }),
          salesChannel: readText(data, "salesChannel") as OrderSchemas["CreateAdminOrderRequest"]["salesChannel"],
          paymentMethod: method,
          confirmNow: !backfill && confirmNow,
          ...(confirmNow && !backfill && method === "cod" ? { callConfirmed: data.has("callConfirmed"), callNote: readText(data, "callNote") || undefined } : {}),
          ...(backfill ? { isBackfilled: true, deliveredAt: vietnamTime(readText(data, "deliveredAt")) } : {}),
          lines: linePayload(lines),
          shipping: shippingFields(data),
          shippingFeeVnd: optionalInteger(data, "shippingFeeVnd"),
          ...discountInputs(data),
          internalNote: readText(data, "internalNote") || undefined
        };
        const key = crypto.randomUUID();
        return dispatch => api.create(body, key, dispatch);
      }}>
        <section className="order-form-section">
          <h2>Khách hàng</h2>
          <div className="order-actions" role="group" aria-label="Chọn cách thêm khách">
            <button type="button" className="button secondary" aria-pressed={customerMode === "search"}
              disabled={!canFindCustomer} onClick={() => setCustomerMode("search")}>Khách hiện có</button>
            <button type="button" className="button secondary" aria-pressed={customerMode === "new"} onClick={() => setCustomerMode("new")}>Khách mới</button>
          </div>
          {customerMode === "new" ? <div className="order-grid">
            <Field label="Họ tên khách mới" name="newCustomerName" required maxLength={200} value={newName} onChange={event => setNewName(event.target.value)} />
            <Field label="Số điện thoại khách mới" name="newCustomerPhone" type="tel" required maxLength={24} value={newPhone}
              onChange={event => setNewPhone(event.target.value)} />
          </div> : choice ? <p>{choice.fullName} · {choice.phoneE164 ?? choice.code}
            {" "}<button type="button" className="button secondary" onClick={() => setChoice(undefined)}>Đổi khách</button>
          </p> : <CustomerLookup label="Tìm khách theo số điện thoại hoặc tên" name="order-customer-search" select={setChoice} />}
        </section>
        <LinesEditor api={api} lines={lines} onChange={setLines} catalog={user.permissions.includes("catalog.read")} override={user.permissions.includes("orders.override_price")} />
        <ShippingFields recipient={customerMode === "search" && choice ? { name: choice.fullName, phone: choice.phoneE164 ?? "" }
          : customerMode === "new" && newName && newPhone ? { name: newName, phone: newPhone } : undefined} />
        <section className="order-form-section">
          <h2>Giá và thanh toán</h2>
          <div className="order-grid">
            <SelectField label="Kênh bán" name="salesChannel" defaultValue="phone"><Options labels={adminChannels} /></SelectField>
            <SelectField label="Phương thức thanh toán" name="paymentMethod" value={method}
              onChange={event => setMethod(event.target.value as typeof method)}>
              <option value="cod">{paymentMethods.cod}</option><option value="bank_transfer">{paymentMethods.bank_transfer}</option>
            </SelectField>
            <Field label="Giảm giá (₫)" name="discountVnd" type="number" min={0} step={1} value={discount}
              onChange={event => setDiscount(event.target.value)} />
            <Field label="Lý do giảm giá" name="discountNote" required={Number(discount) > 0} maxLength={500} />
            <Field label="Phí giao hàng (₫)" name="shippingFeeVnd" type="number" min={0} step={1} value={fee}
              hint="Để trống để áp dụng phí theo cấu hình." onChange={event => setFee(event.target.value)} />
          </div>
          <dl className="order-totals">
            <div><dt>Tiền hàng tạm tính</dt><dd>{vnd(estimate?.subtotal)}</dd></div>
            <div><dt>{fee === "" ? "Tạm tính trước phí giao hàng" : "Tổng tạm tính"}</dt><dd>{vnd(estimate?.total)}</dd></div>
          </dl>
          <p className="hint">Hệ thống xác nhận giá bán, giảm giá, tồn kho và phí giao hàng khi lưu.</p>
        </section>
        <section className="order-form-section">
          <h2>Xác nhận đơn</h2>
          <Note name="internalNote" label="Ghi chú nội bộ" />
          {isOwner && <label className="order-check"><input type="checkbox" checked={backfill}
            onChange={event => setBackfill(event.target.checked)} /> Nhập đơn lịch sử đã giao</label>}
          {backfill ? <Field label="Đã giao lúc (giờ Việt Nam)" name="deliveredAt" type="datetime-local" max={vietnamNow()} required />
            : <label className="order-check"><input type="checkbox" checked={confirmNow}
              onChange={event => setConfirmNow(event.target.checked)} /> Xác nhận đơn ngay</label>}
          {!backfill && confirmNow && method === "cod" && <div className="order-grid">
            <label className="order-check"><input type="checkbox" name="callConfirmed" /> Đã gọi xác nhận với khách</label>
            <Field label="Ghi chú cuộc gọi" name="callNote" maxLength={500} />
          </div>}
        </section>
      </PersistentOrderForm>
    </section>
  </div>;
}
