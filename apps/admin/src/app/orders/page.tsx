import { AdminScreen } from "../../components/admin-screen";
import { parseOrdersDeepLink } from "../../lib/dashboard-api";

export default async function OrdersPage({
  searchParams
}: {
  searchParams: Promise<{ status?: string; flag?: string }>;
}) {
  const { status, flag } = parseOrdersDeepLink(await searchParams);
  return (
    <AdminScreen
      path="/orders"
      ordersPage={status || flag ? { kind: "list", initialStatus: status, initialFlag: flag } : "list"}
    />
  );
}
