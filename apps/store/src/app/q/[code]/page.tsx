import type { Metadata } from "next";
import { notFound } from "next/navigation";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Chưa tìm thấy sản phẩm của tem này",
  robots: { index: false, follow: false }
};

/** The proxy sends every label that works on its way, so only unknown ones arrive here. */
export default function UnknownProductQrPage(): never {
  notFound();
}
