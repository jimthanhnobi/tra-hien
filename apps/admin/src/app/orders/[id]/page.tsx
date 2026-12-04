import { AdminScreen } from "../../../components/admin-screen";

export default async function OrderPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <AdminScreen path="/orders" ordersPage={{ id }} />;
}
