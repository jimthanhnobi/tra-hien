import { AdminScreen } from "../../../components/admin-screen";
import { parseSettlementDeepLink } from "../../../lib/dashboard-api";

export default async function SettlementsPage({
  searchParams
}: {
  searchParams: Promise<{ type?: string }>;
}) {
  const initialType = parseSettlementDeepLink(await searchParams);
  return <AdminScreen path="/orders" ordersPage={{ kind: "settlements", initialType }} />;
}
