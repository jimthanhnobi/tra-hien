import { AdminScreen } from "../../components/admin-screen";
import { navigation } from "../../lib/navigation";
import { parseInventoryQrReturn } from "../../lib/inventory-qr";
import { notFound } from "next/navigation";

const authPaths = ["/login", "/change-password", "/totp-setup"];

export default async function Section({ params, searchParams }: {
  params: Promise<{ section: string }>;
  searchParams: Promise<{ returnTo?: string | string[] }>;
}) {
  const { section } = await params;
  const path = `/${section}`;
  if (![...navigation.map(item => item.path), ...authPaths, "/403"].includes(path)) notFound();
  const inventoryQr = authPaths.includes(path) ? parseInventoryQrReturn((await searchParams).returnTo) : undefined;
  return <AdminScreen path={path} inventoryQr={inventoryQr} />;
}
