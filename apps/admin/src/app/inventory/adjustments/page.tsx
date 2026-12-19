import { AdminScreen } from "../../../components/admin-screen";
import { inventoryQrTarget } from "../../../lib/inventory-qr";

export default async function Page({ searchParams }: {
  searchParams: Promise<{ productId?: string | string[]; variantId?: string | string[] }>;
}) {
  const { productId, variantId } = await searchParams;
  const target = inventoryQrTarget(productId, variantId);
  return <AdminScreen path="/inventory" inventoryPage="adjustments" inventoryQr={target}
    invalidInventoryQr={!target && (productId !== undefined || variantId !== undefined)} />;
}
