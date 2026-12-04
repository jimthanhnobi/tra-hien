"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import { DataTable } from "../data-table";
import { CustomerLookup } from "./customer-lookup";
import type { Auth } from "../../lib/api";
import { OrdersApi, ordersKey, type OrderQuery, type OrderListItem } from "../../lib/orders-api";
import { dateTime, label, orderStatuses, paymentStatuses, salesChannels, shipmentStatuses, vnd } from "../../lib/orders-forms";
import { isUuid } from "../../lib/inventory-forms";
import { useAdmin } from "../providers";
import { Field, OrderLoad, Options, Pages, SelectField, Status } from "./order-ui";
import { CreateOrder } from "./create-order";
import { OrderDetail } from "./order-detail";
import { Settlements } from "./settlements";

export type OrdersPage =
  | "list"
  | { kind: "list"; initialStatus?: OrderQuery["status"]; initialFlag?: OrderQuery["flag"] }
  | "new"
  | "settlements"
  | { kind: "settlements"; initialType?: "cod" | "bank_transfer" }
  | { id: string };

export function OrdersScreen({ page, user }: { page: OrdersPage; user: Auth["user"] }) {
  const { api } = useAdmin();
  const orders = useMemo(() => new OrdersApi(api, user.id), [api, user.id]);
  if (page === "new") return user.permissions.includes("orders.write")
    ? <CreateOrder api={orders} user={user} /> : <Denied />;
  if (page === "settlements" || (typeof page === "object" && "kind" in page && page.kind === "settlements")) {
    const initialType = typeof page === "object" && "kind" in page ? page.initialType : undefined;
    return user.permissions.includes("payments.write")
      ? <Settlements key={initialType ?? "cod"} api={orders} initialType={initialType} /> : <Denied />;
  }
  if (typeof page === "object" && "id" in page) return isUuid(page.id) ? <OrderDetail key={page.id} id={page.id} api={orders} user={user} />
    : <section className="panel"><h1>Không tìm thấy đơn hàng</h1><Link href="/orders">Về danh sách đơn</Link></section>;
  const initialStatus = typeof page === "object" && "kind" in page ? page.initialStatus : undefined;
  const initialFlag = typeof page === "object" && "kind" in page ? page.initialFlag : undefined;
  return <OrdersList key={`${initialStatus ?? ""}|${initialFlag ?? ""}`} api={orders} user={user} initialStatus={initialStatus} initialFlag={initialFlag} />;
}

function Denied() {
  return <section className="panel"><h1>Không có quyền truy cập</h1><Link href="/orders">Về danh sách đơn</Link></section>;
}

const sorts = {
  "placedAt:desc": "Đặt gần đây", "placedAt:asc": "Đặt lâu nhất",
  "totalVnd:desc": "Tổng tiền giảm dần", "totalVnd:asc": "Tổng tiền tăng dần",
  "deliveredAt:desc": "Giao gần đây", "deliveredAt:asc": "Giao lâu nhất"
} satisfies Record<NonNullable<OrderQuery["sort"]>, string>;
const flags = { needs_refund: "Cần hoàn tiền", overpaid: "Thu thừa", expiring: "Sắp hết hạn" };
const filterPaymentStatuses = { unpaid: paymentStatuses.unpaid, partially_paid: paymentStatuses.partially_paid, paid: paymentStatuses.paid,
  partially_refunded: paymentStatuses.partially_refunded, refunded: paymentStatuses.refunded };

function OrdersList({ api, user, initialStatus, initialFlag }: {
  api: OrdersApi; user: Auth["user"]; initialStatus?: OrderQuery["status"]; initialFlag?: OrderQuery["flag"];
}) {
  const [query, setQuery] = useState<OrderQuery>({ page: 1, pageSize: 20, status: initialStatus, flag: initialFlag });
  const [customerLabel, setCustomerLabel] = useState("");
  const [draft, setDraft] = useState("");
  const [term, setTerm] = useState("");
  const list = useQuery({ queryKey: [...ordersKey, "list", query, term], queryFn: ({ signal }) => api.list(query, term, signal) });
  const filter = <K extends keyof OrderQuery>(key: K, value: OrderQuery[K]) => setQuery(previous => ({ ...previous, [key]: value, page: 1 }));
  const columns = useMemo<ColumnDef<OrderListItem>[]>(() => [
    { id: "code", header: "Đơn hàng", cell: ({ row: { original: item } }) => <OrderLink item={item} /> },
    { id: "customer", header: "Khách hàng", cell: ({ row: { original: item } }) => <>{item.contactName}<div>{label(salesChannels, item.salesChannel)}</div></> },
    { id: "status", header: "Trạng thái", cell: ({ row: { original: item } }) => <OrderStates item={item} /> },
    { id: "total", header: "Tổng tiền", cell: ({ row: { original: item } }) => vnd(item.totalVnd) },
    { id: "shipment", header: "Vận đơn", cell: ({ row: { original: item } }) => <ShipmentPeek api={api} id={item.id} /> }
  ], [api]);
  const from = query.from ?? "";
  const to = query.to ?? "";
  return <div className="orders-workspace">
    <header className="order-heading"><h1>Đơn hàng</h1><div className="order-actions">
      {user.permissions.includes("payments.write") && <Link className="button secondary" href="/orders/settlements">Chờ thanh toán và đối soát</Link>}
      {user.permissions.includes("orders.write") && <Link className="button" href="/orders/new">Tạo đơn hàng</Link>}
    </div></header>
    <section className="panel order-panel" aria-label="Lọc đơn hàng">
      <div className="order-actions" role="group" aria-label="Lọc nhanh trạng thái">
        <button className="button secondary" aria-pressed={!query.status} onClick={() => filter("status", undefined)}>Tất cả</button>
        {(Object.keys(orderStatuses) as (keyof typeof orderStatuses)[]).map(status =>
          <button key={status} className="button secondary" aria-pressed={query.status === status}
            onClick={() => filter("status", status)}>{orderStatuses[status]}</button>)}
      </div>
      <form className="order-search" onSubmit={event => {
        event.preventDefault(); setTerm(draft.trim()); filter("page", 1);
      }}>
        <Field label="Tìm đơn theo mã, tên hoặc số điện thoại" name="order-search" type="search" autoComplete="off"
          maxLength={160} value={draft} onChange={event => setDraft(event.target.value)} />
        <button className="button">Tìm đơn</button>
        {term && <button type="button" className="button secondary" onClick={() => { setDraft(""); setTerm(""); filter("page", 1); }}>Xóa từ khóa</button>}
      </form>
      {query.flag && (
        <div className="order-actions" role="status" aria-live="polite">
          <span className="order-status danger">Đang lọc: {flags[query.flag]}</span>
          <button type="button" className="button secondary" onClick={() => filter("flag", undefined)}>Bỏ lọc cần xử lý</button>
        </div>
      )}
      <details className="order-disclosure" open={Boolean(initialFlag)}><summary>Bộ lọc và sắp xếp</summary>
        <div className="order-grid">
          <SelectField label="Thanh toán" value={query.paymentStatus ?? ""} onChange={event => filter("paymentStatus", (event.target.value || undefined) as OrderQuery["paymentStatus"])}>
            <option value="">Tất cả</option><Options labels={filterPaymentStatuses} />
          </SelectField>
          <SelectField label="Kênh bán" value={query.channel ?? ""} onChange={event => filter("channel", (event.target.value || undefined) as OrderQuery["channel"])}>
            <option value="">Tất cả</option><Options labels={salesChannels} />
          </SelectField>
          <SelectField label="Nguồn đơn" value={query.origin ?? ""} onChange={event => filter("origin", (event.target.value || undefined) as OrderQuery["origin"])}>
            <option value="">Tất cả</option><option value="admin">Quản trị</option><option value="web">Website</option>
          </SelectField>
          <SelectField label="Cần xử lý" value={query.flag ?? ""} onChange={event => filter("flag", (event.target.value || undefined) as OrderQuery["flag"])}>
            <option value="">Tất cả</option><Options labels={flags} />
          </SelectField>
          <Field label="Từ ngày" name="orders-from" type="date" max={to || undefined} value={from}
            onChange={event => filter("from", event.target.value || undefined)} />
          <Field label="Đến ngày" name="orders-to" type="date" min={from || undefined} value={to}
            onChange={event => filter("to", event.target.value || undefined)} />
          <SelectField label="Sắp xếp" value={query.sort ?? "placedAt:desc"} onChange={event => filter("sort", event.target.value as OrderQuery["sort"])}>
            <Options labels={sorts} />
          </SelectField>
        </div>
        {user.permissions.includes("customers.read") && <div className="order-form-section">
          {query.customerId ? <div className="order-actions"><span>Khách hàng {customerLabel}</span>
            <button className="button secondary" onClick={() => { filter("customerId", undefined); setCustomerLabel(""); }}>Bỏ lọc khách hàng</button>
          </div> : <CustomerLookup label="Tìm khách để lọc đơn" name="order-filter-customer" select={customer => {
            filter("customerId", customer.id); setCustomerLabel(customer.fullName);
          }} />}
        </div>}
      </details>
    </section>
    <section className="panel order-panel" aria-label="Danh sách đơn">
      <div className="order-desktop-table"><DataTable data={list.data?.items ?? []} columns={columns}
        getRowId={item => item.id} caption="Danh sách đơn hàng" totalItems={list.data?.totalItems ?? 0}
        pagination={{ pageIndex: (query.page ?? 1) - 1, pageSize: query.pageSize ?? 20 }}
        onPaginationChange={change => setQuery(current => {
          const currentPage = { pageIndex: (current.page ?? 1) - 1, pageSize: current.pageSize ?? 20 };
          const next = typeof change === "function" ? change(currentPage) : change;
          return { ...current, page: next.pageIndex + 1, pageSize: next.pageSize };
        })}
        loading={list.isPending} error={list.error} onRetry={() => void list.refetch()} /></div>
      <div className="order-mobile-list"><OrderLoad pending={list.isPending} error={list.error} retry={() => void list.refetch()}>
      {list.data && (list.data.items.length === 0 ? <p>Không có đơn hàng phù hợp.</p>
        : <ul className="order-list" aria-label="Kết quả tìm đơn">
          {list.data.items.map(item => <li key={item.id} className="order-list-row">
            <OrderLink item={item} />
            <div><strong>{item.contactName}</strong><div>{label(salesChannels, item.salesChannel)}</div></div>
            <OrderStates item={item} />
            <div><strong>{vnd(item.totalVnd)}</strong><div>{item.itemCount} dòng hàng</div></div>
            <ShipmentPeek api={api} id={item.id} />
          </li>)}
        </ul>)}
      {list.data && <Pages page={list.data.page} size={list.data.pageSize} total={list.data.totalItems}
        change={page => setQuery(previous => ({ ...previous, page }))} />}
      </OrderLoad></div>
    </section>
  </div>;
}

function OrderLink({ item }: { item: OrderListItem }) {
  return <div><Link href={"/orders/" + item.id}><strong>{item.code}</strong></Link><div>{dateTime(item.placedAt)}</div></div>;
}

function OrderStates({ item }: { item: OrderListItem }) {
  return <div className="order-states"><Status value={item.status} labels={orderStatuses} /><Status value={item.paymentStatus} labels={paymentStatuses} /></div>;
}

function ShipmentPeek({ api, id }: { api: OrdersApi; id: string }) {
  const [open, setOpen] = useState(false);
  // The list DTO has no shipment status. Read details only on demand.
  const detail = useQuery({
    queryKey: [...ordersKey, "detail", id], queryFn: ({ signal }) => api.get(id, signal),
    enabled: open, staleTime: 20_000, gcTime: 30_000, refetchOnWindowFocus: true
  });
  return <details className="order-disclosure" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Vận đơn</summary>
    {open && <OrderLoad pending={detail.isPending} error={detail.error} retry={() => void detail.refetch()}>
      {detail.data?.shipments.length ? <ul>
        {detail.data.shipments.map(shipment => <li key={shipment.id}>{shipment.carrierName} · {label(shipmentStatuses, shipment.status)}</li>)}
      </ul> : <p>Chưa có vận đơn.</p>}
    </OrderLoad>}
  </details>;
}
