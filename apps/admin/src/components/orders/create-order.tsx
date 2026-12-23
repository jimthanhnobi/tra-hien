"use client";

import { useCallback, useId, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { UserCheck } from "lucide-react";
import type { Auth } from "../../lib/api";
import { cn } from "../../lib/cn";
import {
  customersRootKey,
  type CustomerSummary
} from "../../lib/customers-api";
import { inventoryKey } from "../../lib/inventory-api";
import {
  ordersKey,
  type OrderSchemas,
  type OrdersApi
} from "../../lib/orders-api";
import {
  invalidField,
  label,
  optionalInteger,
  paymentMethods,
  readText,
  salesChannels,
  vietnamNow,
  vietnamTime,
  vnd
} from "../../lib/orders-forms";
import { useAdmin } from "../providers";
import {
  Badge,
  Button,
  CheckboxField,
  CopyableText,
  PageHeader,
  SectionAnchorBar,
  SectionCard,
  SectionCardBody,
  SectionCardHeader,
  useToast,
  type SectionAnchorItem
} from "../ui/index";
import { useProductNavigationGuard } from "../products/product-navigation";
import { CustomerLookup } from "./customer-lookup";
import {
  LinesEditor,
  ShippingFields,
  discountInputs,
  linePayload,
  orderEstimate,
  shippingFields,
  type DraftLine
} from "./order-editor";
import {
  DateTimeField,
  Field,
  Note,
  PersistentOrderForm,
  SelectField,
  mapToSelectOptions
} from "./order-ui";

const adminChannels = Object.fromEntries(
  Object.entries(salesChannels).filter(([channel]) => channel !== "web")
);
const CHANNEL_OPTIONS = mapToSelectOptions(adminChannels);
const PAYMENT_METHOD_OPTIONS = [
  { value: "cod", label: paymentMethods.cod },
  { value: "bank_transfer", label: paymentMethods.bank_transfer }
] as const;

// Filled from the start, or only used to look something up: neither is work that leaving would lose.
const UNTYPED_FIELDS = new Set(["salesChannel", "paymentMethod", "order-customer-search", "order-product-search"]);

export function CreateOrder({
  api,
  user
}: {
  api: OrdersApi;
  user: Auth["user"];
}) {
  const router = useRouter();
  const toast = useToast();
  const { queries } = useAdmin();
  const backfillId = useId();
  const confirmNowId = useId();
  const callConfirmedId = useId();

  const [activeAnchor, setActiveAnchor] = useState("create-customer");
  const [choice, setChoice] = useState<CustomerSummary>();
  const [customerMode, setCustomerMode] = useState<"search" | "new">(
    user.permissions.includes("customers.read") ? "search" : "new"
  );
  const canFindCustomer = user.permissions.includes("customers.read");
  const [newName, setNewName] = useState("");
  const [newPhone, setNewPhone] = useState("");
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [discount, setDiscount] = useState("");
  const [fee, setFee] = useState("");
  const [method, setMethod] =
    useState<OrderSchemas["CreateAdminOrderRequest"]["paymentMethod"]>("cod");
  const [confirmNow, setConfirmNow] = useState(false);
  const [callConfirmed, setCallConfirmed] = useState(false);
  const [backfill, setBackfill] = useState(false);
  const isOwner = user.roles.includes("owner");
  const estimate = orderEstimate(lines, discount, fee);
  const [typed, setTyped] = useState(false);
  const [locked, setLocked] = useState(false);
  // While a request is being sent or checked, the attempt itself is kept and the check needs other pages.
  useProductNavigationGuard(!locked && (typed || Boolean(choice) || lines.length > 0), false);

  const anchorItems = useMemo<SectionAnchorItem[]>(
    () => [
      { id: "create-customer", label: "Khách hàng" },
      { id: "create-lines", label: "Sản phẩm", count: lines.length },
      { id: "create-shipping", label: "Giao nhận" },
      { id: "create-pricing", label: "Giá & thanh toán" },
      { id: "create-confirm", label: "Xác nhận đơn" }
    ],
    [lines.length]
  );

  const scrollToSection = useCallback((id: string) => {
    setActiveAnchor(id);
    if (typeof document !== "undefined") {
      document
        .getElementById(id)
        ?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, []);

  const recipient =
    customerMode === "search" && choice
      ? { name: choice.fullName, phone: choice.phoneE164 ?? "" }
      : customerMode === "new" && newName && newPhone
        ? { name: newName, phone: newPhone }
        : undefined;

  return (
    <div className="min-w-0 space-y-4">
      <PageHeader
        backHref="/orders"
        backLabel="Về danh sách đơn"
        title="Tạo đơn hàng"
        description="Tạo đơn thủ công, chọn khách hàng, sản phẩm, địa chỉ giao nhận và xác nhận giá bán."
      />

      <SectionAnchorBar
        items={anchorItems}
        activeId={activeAnchor}
        onSelect={scrollToSection}
        ariaLabel="Các bước tạo đơn hàng"
      />

      <PersistentOrderForm<OrderSchemas["AdminOrderCreatedView"]>
        scope={user.id + ":create-order"}
        reconcileHref="/orders"
        onReconcile={() => api.list({ page: 1, pageSize: 20 }, "")}
        submit="Tạo đơn"
        silentToast
        onLock={setLocked}
        onInputChange={data =>
          setTyped(
            [...data].some(
              ([name, value]) =>
                typeof value === "string" && value.trim() !== "" && !UNTYPED_FIELDS.has(name)
            )
          )
        }
        submitFullWidth
        onSaved={created => {
          void queries.invalidateQueries({ queryKey: ordersKey });
          void queries.invalidateQueries({ queryKey: customersRootKey });
          void queries.invalidateQueries({ queryKey: inventoryKey });
          toast.success(
            "Đã tạo đơn " + created.code,
            "Tổng giá trị " + vnd(created.totalVnd)
          );
          router.push("/orders/" + created.id);
        }}
        prepare={data => {
          if (!lines.length) {
            throw invalidField("lines", "Thêm ít nhất một sản phẩm.");
          }
          if (customerMode === "search" && !choice) {
            throw invalidField(
              "customerId",
              "Chọn khách hàng hoặc tạo khách mới."
            );
          }
          const body: OrderSchemas["CreateAdminOrderRequest"] = {
            ...(customerMode === "new"
              ? {
                  newCustomer: {
                    fullName: newName.trim(),
                    phone: newPhone.trim()
                  }
                }
              : { customerId: choice!.id }),
            salesChannel: readText(
              data,
              "salesChannel"
            ) as OrderSchemas["CreateAdminOrderRequest"]["salesChannel"],
            paymentMethod: method,
            confirmNow: !backfill && confirmNow,
            ...(confirmNow && !backfill && method === "cod"
              ? {
                  callConfirmed,
                  callNote: readText(data, "callNote") || undefined
                }
              : {}),
            ...(backfill
              ? {
                  isBackfilled: true,
                  deliveredAt: vietnamTime(readText(data, "deliveredAt"))
                }
              : {}),
            lines: linePayload(lines),
            shipping: shippingFields(data),
            shippingFeeVnd: optionalInteger(data, "shippingFeeVnd"),
            ...discountInputs(data),
            internalNote: readText(data, "internalNote") || undefined
          };
          const key = crypto.randomUUID();
          return dispatch => api.create(body, key, dispatch);
        }}
        renderLayout={({ submitControl, statusBlocks, blocked }) => (
          <div className="grid min-w-0 grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
            <fieldset
              disabled={blocked}
              className="min-w-0 space-y-5 border-0 p-0"
            >
              <SectionCard id="create-customer" className="scroll-mt-28">
                <SectionCardHeader>
                  <h2 className="text-[15px] font-semibold text-[var(--fg)]">
                    Khách hàng
                  </h2>
                  <div
                    role="group"
                    aria-label="Chọn cách thêm khách"
                    className="inline-flex items-center gap-1 rounded-[9px] bg-[var(--accent)] p-1"
                  >
                    <button
                      type="button"
                      aria-pressed={customerMode === "search"}
                      disabled={!canFindCustomer}
                      onClick={() => setCustomerMode("search")}
                      className={cn(
                        "inline-flex h-7 items-center rounded-[7px] px-2.5 text-[12.5px] transition-colors disabled:cursor-not-allowed disabled:opacity-50",
                        customerMode === "search"
                          ? "bg-[var(--bg)] font-medium text-[var(--fg)] shadow-[var(--shadow-xs)]"
                          : "text-[var(--muted)] hover:text-[var(--fg)]"
                      )}
                    >
                      Khách hiện có
                    </button>
                    <button
                      type="button"
                      aria-pressed={customerMode === "new"}
                      onClick={() => setCustomerMode("new")}
                      className={cn(
                        "inline-flex h-7 items-center rounded-[7px] px-2.5 text-[12.5px] transition-colors",
                        customerMode === "new"
                          ? "bg-[var(--bg)] font-medium text-[var(--fg)] shadow-[var(--shadow-xs)]"
                          : "text-[var(--muted)] hover:text-[var(--fg)]"
                      )}
                    >
                      Khách mới
                    </button>
                  </div>
                </SectionCardHeader>
                <SectionCardBody>
                  {customerMode === "new" ? (
                    <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                      <Field
                        label="Họ tên khách mới"
                        name="newCustomerName"
                        required
                        maxLength={200}
                        value={newName}
                        onChange={event => setNewName(event.target.value)}
                      />
                      <Field
                        label="Số điện thoại khách mới"
                        name="newCustomerPhone"
                        type="tel"
                        required
                        maxLength={24}
                        value={newPhone}
                        onChange={event => setNewPhone(event.target.value)}
                      />
                    </div>
                  ) : choice ? (
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius)] border border-[var(--primary-border)] bg-[var(--primary-soft)]/50 px-3.5 py-2.5">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <UserCheck
                          size={16}
                          aria-hidden="true"
                          className="shrink-0 text-[var(--primary)]"
                        />
                        <div className="min-w-0 space-y-0.5">
                          <CopyableText
                            variant="inline-hover"
                            value={choice.fullName}
                            label="tên khách hàng"
                            textClassName="font-semibold text-[var(--fg)] text-[13.5px]"
                          />
                          <div>
                            <CopyableText
                              variant="code-badge"
                              size="xs"
                              value={choice.phoneE164 ?? choice.code}
                              label="SĐT/mã khách"
                            />
                          </div>
                        </div>
                      </div>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setChoice(undefined)}
                      >
                        Đổi khách
                      </Button>
                    </div>
                  ) : (
                    <CustomerLookup
                      label="Tìm khách theo số điện thoại hoặc tên"
                      name="order-customer-search"
                      select={setChoice}
                    />
                  )}
                </SectionCardBody>
              </SectionCard>

              <SectionCard id="create-lines" className="scroll-mt-28">
                <SectionCardHeader>
                  <div className="flex items-center gap-2">
                    <h2 className="text-[15px] font-semibold text-[var(--fg)]">
                      Sản phẩm
                    </h2>
                    <Badge tone={lines.length > 0 ? "primary" : "neu"}>
                      {lines.length} dòng
                    </Badge>
                  </div>
                </SectionCardHeader>
                <SectionCardBody>
                  <LinesEditor
                    api={api}
                    lines={lines}
                    onChange={setLines}
                    catalog={user.permissions.includes("catalog.read")}
                    override={user.permissions.includes("orders.override_price")}
                  />
                </SectionCardBody>
              </SectionCard>

              <SectionCard id="create-shipping" className="scroll-mt-28">
                <SectionCardHeader>
                  <h2 className="text-[15px] font-semibold text-[var(--fg)]">
                    Giao nhận
                  </h2>
                </SectionCardHeader>
                <SectionCardBody>
                  <ShippingFields recipient={recipient} />
                </SectionCardBody>
              </SectionCard>

              <SectionCard id="create-pricing" className="scroll-mt-28">
                <SectionCardHeader>
                  <h2 className="text-[15px] font-semibold text-[var(--fg)]">
                    Giá và thanh toán
                  </h2>
                </SectionCardHeader>
                <SectionCardBody>
                  <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                    <SelectField
                      label="Kênh bán"
                      name="salesChannel"
                      defaultValue="phone"
                      options={CHANNEL_OPTIONS}
                      searchable={false}
                    />
                    <SelectField
                      label="Phương thức thanh toán"
                      name="paymentMethod"
                      value={method}
                      onValueChange={val => setMethod(val as typeof method)}
                      options={PAYMENT_METHOD_OPTIONS}
                      searchable={false}
                    />
                    <Field
                      label="Giảm giá (₫)"
                      name="discountVnd"
                      type="number"
                      min={0}
                      step={1}
                      value={discount}
                      onChange={event => setDiscount(event.target.value)}
                    />
                    <Field
                      label="Lý do giảm giá"
                      name="discountNote"
                      required={Number(discount) > 0}
                      maxLength={500}
                    />
                    <Field
                      label="Phí giao hàng (₫)"
                      name="shippingFeeVnd"
                      type="number"
                      min={0}
                      step={1}
                      value={fee}
                      hint="Để trống để áp dụng phí theo cấu hình."
                      onChange={event => setFee(event.target.value)}
                      fieldClassName="sm:col-span-2"
                    />
                  </div>
                </SectionCardBody>
              </SectionCard>

              <SectionCard id="create-confirm" className="scroll-mt-28">
                <SectionCardHeader>
                  <h2 className="text-[15px] font-semibold text-[var(--fg)]">
                    Xác nhận đơn
                  </h2>
                </SectionCardHeader>
                <SectionCardBody className="space-y-4">
                  <Note name="internalNote" label="Ghi chú nội bộ" />

                  {isOwner && (
                    <CheckboxField
                      id={backfillId}
                      label="Nhập đơn lịch sử đã giao"
                      description="Dành cho chủ shop khi nhập lại đơn đã giao trước đây theo giờ Việt Nam."
                      checked={backfill}
                      onChange={setBackfill}
                    />
                  )}

                  {backfill ? (
                    <DateTimeField
                      label="Đã giao lúc (giờ Việt Nam)"
                      name="deliveredAt"
                      max={vietnamNow()}
                      required
                      clearable={false}
                    />
                  ) : (
                    <CheckboxField
                      id={confirmNowId}
                      label="Xác nhận đơn ngay"
                      description="Đưa đơn sang trạng thái Đã xác nhận ngay sau khi tạo."
                      checked={confirmNow}
                      onChange={setConfirmNow}
                    />
                  )}

                  {!backfill && confirmNow && method === "cod" && (
                    <div className="space-y-3 rounded-[var(--radius)] border border-[var(--border-soft)] bg-[var(--canvas)] p-3.5">
                      <CheckboxField
                        id={callConfirmedId}
                        label="Đã gọi xác nhận với khách"
                        checked={callConfirmed}
                        onChange={setCallConfirmed}
                      />
                      <Field
                        label="Ghi chú cuộc gọi"
                        name="callNote"
                        maxLength={500}
                      />
                    </div>
                  )}
                </SectionCardBody>
              </SectionCard>
            </fieldset>

            <aside className="min-w-0 space-y-4 xl:sticky xl:top-[calc(var(--topbar-height)+56px)]">
              <SectionCard>
                <SectionCardHeader>
                  <h2 className="text-[14.5px] font-semibold text-[var(--fg)]">
                    Tóm tắt đơn hàng
                  </h2>
                  <Badge tone="neu">{label(paymentMethods, method)}</Badge>
                </SectionCardHeader>
                <SectionCardBody className="space-y-4">
                  <dl className="space-y-2.5 text-[13px]">
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-[var(--muted)]">Khách hàng</dt>
                      <dd className="max-w-[180px] truncate font-medium text-[var(--fg)]">
                        {customerMode === "search"
                          ? (choice?.fullName ?? "Chưa chọn")
                          : newName.trim() || "Khách mới"}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-[var(--muted)]">Số dòng sản phẩm</dt>
                      <dd className="font-medium tabular-nums text-[var(--fg)]">
                        {lines.length}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-2 border-t border-[var(--border-soft)] pt-2.5">
                      <dt className="text-[var(--muted)]">Tiền hàng tạm tính</dt>
                      <dd className="font-medium tabular-nums text-[var(--fg)]">
                        {vnd(estimate?.subtotal)}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <dt className="font-semibold text-[var(--fg)]">
                        {fee === ""
                          ? "Tạm tính trước phí giao hàng"
                          : "Tổng tạm tính"}
                      </dt>
                      <dd className="text-[16px] font-bold tabular-nums text-[var(--primary-ink)]">
                        {vnd(estimate?.total)}
                      </dd>
                    </div>
                  </dl>

                  <p className="text-[12px] leading-relaxed text-[var(--muted)]">
                    Hệ thống xác nhận giá bán, giảm giá, tồn kho và phí giao hàng
                    khi lưu.
                  </p>

                  {submitControl}
                </SectionCardBody>
              </SectionCard>

              {statusBlocks}
            </aside>
          </div>
        )}
      />
    </div>
  );
}
