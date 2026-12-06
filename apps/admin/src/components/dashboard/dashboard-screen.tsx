"use client";

import { useMemo } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowUpRight,
  ChartNoAxesCombined,
  Clock,
  CreditCard,
  FileText,
  HeartHandshake,
  LayoutDashboard,
  Megaphone,
  Package,
  RefreshCw,
  SearchCheck,
  Settings,
  ShieldCheck,
  ShoppingBag,
  UserRoundCog,
  Users,
  Warehouse
} from "lucide-react";
import type { Auth } from "../../lib/api";
import {
  DASHBOARD_GC_TIME_MS,
  DASHBOARD_STALE_TIME_MS,
  DashboardApi,
  dashboardKey,
  formatCount,
  formatUpdatedTime,
  formatVietnamDate,
  formatVietnamMonth,
  formatVnd,
  hasAnyDashboardSection,
  type DashboardView
} from "../../lib/dashboard-api";
import { visibleNavigation } from "../../lib/navigation";
import { productRoute } from "../../lib/products-api";
import { useAdmin } from "../providers";
import { FormError } from "../ui";

const workspaceIcons = {
  home: LayoutDashboard,
  package: Package,
  warehouse: Warehouse,
  orders: ShoppingBag,
  users: Users,
  megaphone: Megaphone,
  file: FileText,
  search: SearchCheck,
  chart: ChartNoAxesCombined,
  settings: Settings,
  staff: UserRoundCog
};

function workspaceDescription(path: string): string {
  switch (path) {
    case "/catalog":
      return "Quản lý sản phẩm và danh mục";
    case "/inventory":
      return "Tồn kho, sổ kho, phiếu nhập và kiểm kê";
    case "/orders":
      return "Tạo đơn, giao hàng và đối soát";
    case "/customers":
      return "Danh sách khách, hồ sơ 360°, hẹn chăm sóc và import";
    case "/content":
      return "Bài viết, trang, tác giả và chuyển hướng";
    case "/seo":
      return "SEO Audit, điểm SEO và xử lý lỗi 404";
    case "/finance":
      return "Báo cáo lãi lỗ, kênh, dòng tiền, chi phí và xuất Excel";
    default:
      return "Chưa triển khai";
  }
}

export function DashboardScreen({ auth }: { auth: Auth }) {
  const { api } = useAdmin();
  const dashboardApi = useMemo(() => new DashboardApi(api, auth.user.id), [api, auth.user.id]);
  const permissionsSignature = useMemo(() => [...auth.user.permissions].sort().join("|"), [auth.user.permissions]);
  const canWritePayments = auth.user.permissions.includes("payments.write");
  const workspaceItems = useMemo(
    () => visibleNavigation(auth.user.permissions).filter(item => item.path !== "/"),
    [auth.user.permissions]
  );

  const dashboard = useQuery<DashboardView>({
    queryKey: [...dashboardKey, auth.user.id, permissionsSignature],
    queryFn: ({ signal }) => dashboardApi.get(signal),
    staleTime: DASHBOARD_STALE_TIME_MS,
    gcTime: DASHBOARD_GC_TIME_MS,
    refetchOnWindowFocus: false
  });

  const data = dashboard.data;
  const hasSections = data ? hasAnyDashboardSection(data) : false;

  return (
    <div className="dashboard-workspace">
      <div className="dashboard-header">
        <div className="page-heading">
          <span className="eyebrow">MỘT NGÀY LÀM VIỆC AN TÂM</span>
          <h1>Chào {auth.user.displayName},</h1>
          <p>Theo dõi nhanh đơn hàng, tồn kho, chăm sóc khách và doanh thu theo quyền truy cập hiện tại.</p>
        </div>
        <div className="dashboard-refresh">
          {data && (
            <p className="dashboard-updated">
              Cập nhật lúc <time dateTime={data.generatedAtUtc}>{formatUpdatedTime(data.generatedAtUtc)}</time>
            </p>
          )}
          <button
            type="button"
            className="button secondary dashboard-refresh-button"
            onClick={() => { void dashboard.refetch(); }}
            disabled={dashboard.isFetching}
          >
            <RefreshCw size={16} aria-hidden="true" className={dashboard.isFetching ? "dashboard-spin" : undefined} />
            <span>{dashboard.isFetching ? "Đang làm mới…" : "Làm mới"}</span>
          </button>
        </div>
      </div>

      {dashboard.isPending && (
        <section className="panel dashboard-status" aria-live="polite" aria-label="Đang tải tổng quan">
          <p>Đang tải số liệu tổng quan…</p>
        </section>
      )}

      {dashboard.isError && (
        <section className="panel dashboard-status" aria-label="Lỗi tải tổng quan">
          <FormError error={dashboard.error} />
          <button type="button" className="button" onClick={() => { void dashboard.refetch(); }}>
            Thử lại
          </button>
        </section>
      )}

      {data && !hasSections && (
        <section className="panel dashboard-status" aria-label="Phạm vi tổng quan">
          <p>Không có chỉ số vận hành hiển thị theo quyền hiện tại. Bạn có thể truy cập các khu vực làm việc bên dưới.</p>
        </section>
      )}

      {data && (data.orders !== null || data.payments !== null) && (
        <section className="dashboard-section" aria-labelledby="dashboard-orders-heading">
          <div className="section-heading">
            <h2 id="dashboard-orders-heading">Đơn hàng và thanh toán</h2>
            <span>Ngày {formatVietnamDate(data.vietnamDate)} (giờ VN)</span>
          </div>
          <div className="dashboard-kpi-grid">
            {data.orders !== null && (
              <>
                <Link
                  href="/orders?status=pending"
                  className={`dashboard-kpi-card ${data.orders.pendingConfirmationOrders > 0 ? "is-highlight" : ""}`}
                >
                  <div className="dashboard-kpi-top">
                    <span className="dashboard-kpi-label">Đơn chờ xác nhận</span>
                    <ArrowUpRight size={17} aria-hidden="true" />
                  </div>
                  <strong className="dashboard-kpi-value">{formatCount(data.orders.pendingConfirmationOrders)}</strong>
                  <span className="dashboard-kpi-meta">Đơn COD hoặc đã thanh toán chờ xử lý</span>
                </Link>

                <Link href="/orders?status=confirmed" className="dashboard-kpi-card">
                  <div className="dashboard-kpi-top">
                    <span className="dashboard-kpi-label">Đơn chờ đóng gói / giao</span>
                    <ArrowUpRight size={17} aria-hidden="true" />
                  </div>
                  <strong className="dashboard-kpi-value">{formatCount(data.orders.confirmedOrders)}</strong>
                  <span className="dashboard-kpi-meta">Đã xác nhận, sẵn sàng tạo vận đơn</span>
                </Link>

                <Link
                  href={canWritePayments ? "/orders/settlements?type=bank_transfer" : "/orders?status=pending"}
                  className={`dashboard-kpi-card ${data.orders.awaitingBankTransferOrders > 0 ? "is-warning" : ""}`}
                >
                  <div className="dashboard-kpi-top">
                    <span className="dashboard-kpi-label">Đơn chờ chuyển khoản</span>
                    <Clock size={17} aria-hidden="true" />
                  </div>
                  <strong className="dashboard-kpi-value">{formatCount(data.orders.awaitingBankTransferOrders)}</strong>
                  <span className="dashboard-kpi-meta">
                    {data.payments?.awaitingBankTransferAmountVnd != null
                      ? `Còn chờ thu: ${formatVnd(data.payments.awaitingBankTransferAmountVnd)}`
                      : "Kiểm tra đối soát chuyển khoản"}
                  </span>
                </Link>

                <Link
                  href="/orders?flag=needs_refund"
                  className={`dashboard-kpi-card ${data.orders.needsRefundOrders > 0 ? "is-danger" : ""}`}
                >
                  <div className="dashboard-kpi-top">
                    <span className="dashboard-kpi-label">Đơn cần hoàn tiền</span>
                    <AlertTriangle size={17} aria-hidden="true" />
                  </div>
                  <strong className="dashboard-kpi-value">{formatCount(data.orders.needsRefundOrders)}</strong>
                  <span className="dashboard-kpi-meta">Đơn hủy, giao thất bại, thu thừa hoặc duyệt trả hàng</span>
                </Link>
              </>
            )}

            {data.payments !== null && (
              <Link
                href={canWritePayments ? "/orders/settlements?type=cod" : "/orders"}
                className={`dashboard-kpi-card ${data.payments.unsettledCodCount > 0 ? "is-warning" : ""}`}
              >
                <div className="dashboard-kpi-top">
                  <span className="dashboard-kpi-label">COD chờ đối soát</span>
                  <CreditCard size={17} aria-hidden="true" />
                </div>
                <strong className="dashboard-kpi-value">{formatCount(data.payments.unsettledCodCount)}</strong>
                <span className="dashboard-kpi-meta">
                  {data.payments.unsettledCodAmountVnd != null
                    ? `Tổng COD chờ về: ${formatVnd(data.payments.unsettledCodAmountVnd)}`
                    : "Khoản thu hộ đang chờ nhà vận chuyển đối soát"}
                </span>
              </Link>
            )}
          </div>
        </section>
      )}

      {data && data.monthlyRevenue !== null && (
        <section className="dashboard-section" aria-labelledby="dashboard-revenue-heading">
          <div className="section-heading">
            <h2 id="dashboard-revenue-heading">Doanh thu {formatVietnamMonth(data.monthlyRevenue.month)}</h2>
            <span>
              Từ {formatVietnamDate(data.monthlyRevenue.fromDateVn)} đến {formatVietnamDate(data.monthlyRevenue.toDateVn)} · Đơn đã giao (không gồm đơn lịch sử)
            </span>
          </div>
          <div className="panel dashboard-revenue-panel">
            <div className="dashboard-revenue-primary">
              <span className="dashboard-kpi-label">Doanh thu thuần (NR = R1 + S − RF)</span>
              <strong className={`dashboard-revenue-value ${data.monthlyRevenue.netRevenueVnd < 0 ? "is-negative" : ""}`}>
                {formatVnd(data.monthlyRevenue.netRevenueVnd)}
              </strong>
              <p className="dashboard-kpi-meta">
                Ghi nhận theo ngày giao thành công giờ Việt Nam (BR-FIN-01/02); không bao gồm giá vốn hoặc lãi ròng.
              </p>
            </div>
            <dl className="dashboard-revenue-breakdown">
              <div>
                <dt>Đơn đã giao</dt>
                <dd>{formatCount(data.monthlyRevenue.deliveredOrdersCount)}</dd>
              </div>
              <div>
                <dt>Doanh thu hàng (R1)</dt>
                <dd>{formatVnd(data.monthlyRevenue.grossMerchandiseVnd)}</dd>
              </div>
              <div>
                <dt>Phí vận chuyển (S)</dt>
                <dd>{formatVnd(data.monthlyRevenue.shippingFeeVnd)}</dd>
              </div>
              <div>
                <dt>Hoàn tiền thương mại (RF)</dt>
                <dd>{formatVnd(data.monthlyRevenue.refundsVnd)}</dd>
              </div>
            </dl>
          </div>
        </section>
      )}

      {data && (data.inventory !== null || data.customerCare !== null || data.operations !== null) && (
        <section className="dashboard-section" aria-labelledby="dashboard-alerts-heading">
          <div className="section-heading">
            <h2 id="dashboard-alerts-heading">Kho hàng, chăm sóc và vận hành</h2>
            <span>Cảnh báo cần theo dõi trong ngày</span>
          </div>
          <div className="dashboard-kpi-grid">
            {data.inventory !== null && (
              <>
                <Link
                  href="/inventory"
                  className={`dashboard-kpi-card ${data.inventory.lowStockCount > 0 ? "is-warning" : ""}`}
                >
                  <div className="dashboard-kpi-top">
                    <span className="dashboard-kpi-label">Biến thể tồn kho thấp</span>
                    <Warehouse size={17} aria-hidden="true" />
                  </div>
                  <strong className="dashboard-kpi-value">{formatCount(data.inventory.lowStockCount)}</strong>
                  <span className="dashboard-kpi-meta">Mở trang kho để xem chi tiết ngưỡng tồn thấp</span>
                </Link>

                <Link
                  href="/inventory"
                  className={`dashboard-kpi-card ${data.inventory.inventoryMismatchCount > 0 ? "is-danger" : ""}`}
                >
                  <div className="dashboard-kpi-top">
                    <span className="dashboard-kpi-label">Lệch đối soát kho</span>
                    <AlertTriangle size={17} aria-hidden="true" />
                  </div>
                  <strong className="dashboard-kpi-value">{formatCount(data.inventory.inventoryMismatchCount)}</strong>
                  <span className="dashboard-kpi-meta">
                    {data.inventory.inventoryMismatchCount > 0
                      ? "Cần kiểm tra lệch sổ kho / giữ hàng ngay"
                      : "Sổ kho khớp hoàn toàn với tồn thực tế"}
                  </span>
                </Link>
              </>
            )}

            {data.customerCare !== null && (
              <Link
                href="/customers/follow-ups"
                className={`dashboard-kpi-card ${data.customerCare.followUpsDueTodayCount > 0 ? "is-highlight" : ""}`}
              >
                <div className="dashboard-kpi-top">
                  <span className="dashboard-kpi-label">Hẹn chăm sóc hôm nay</span>
                  <HeartHandshake size={17} aria-hidden="true" />
                </div>
                <strong className="dashboard-kpi-value">{formatCount(data.customerCare.followUpsDueTodayCount)}</strong>
                <span className="dashboard-kpi-meta">Gồm lịch hẹn quá hạn và đến hạn trong ngày</span>
              </Link>
            )}

            {data.operations !== null && (
              <div
                className={`dashboard-kpi-card is-static ${data.operations.deadOutboxCount > 0 ? "is-danger" : ""}`}
                aria-label="Trạng thái outbox hệ thống"
              >
                <div className="dashboard-kpi-top">
                  <span className="dashboard-kpi-label">Sự cố hệ thống (Outbox dead)</span>
                  <AlertTriangle size={17} aria-hidden="true" />
                </div>
                <strong className="dashboard-kpi-value">{formatCount(data.operations.deadOutboxCount)}</strong>
                <span className="dashboard-kpi-meta">
                  {data.operations.deadOutboxCount > 0
                    ? "Có sự kiện dừng sau tối đa lần thử — cần kiểm tra kỹ thuật"
                    : "Hệ thống sự kiện vận hành bình thường"}
                </span>
              </div>
            )}
          </div>
        </section>
      )}

      <section className="dashboard-section" aria-labelledby="dashboard-workspaces-heading">
        <div className="section-heading">
          <h2 id="dashboard-workspaces-heading">Khu vực làm việc</h2>
          <span>{workspaceItems.length} khu vực được cấp quyền</span>
        </div>
        {workspaceItems.length ? (
          <div className="module-grid">
            {workspaceItems.map(item => {
              const Icon = workspaceIcons[item.icon];
              return (
                <Link
                  key={item.path}
                  href={item.path === "/catalog" ? productRoute : item.path}
                  className="module-card"
                >
                  <span className="module-icon">
                    <Icon size={23} />
                  </span>
                  <ArrowUpRight className="card-arrow" size={18} aria-hidden="true" />
                  <h3>{item.label}</h3>
                  <p>{workspaceDescription(item.path)}</p>
                </Link>
              );
            })}
          </div>
        ) : (
          <div className="empty-state">
            <ShieldCheck size={28} />
            <h3>Chưa có khu vực được cấp quyền</h3>
            <p>Liên hệ người quản lý để được hỗ trợ.</p>
          </div>
        )}
      </section>

      <p className="security-note">
        <ShieldCheck size={18} /> Quyền truy cập được kiểm tra bởi hệ thống. Hãy đăng xuất khi kết thúc ca làm việc.
      </p>
    </div>
  );
}
