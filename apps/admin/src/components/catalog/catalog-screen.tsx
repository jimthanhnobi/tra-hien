"use client";

import {
  CATALOG_HUB_DESCRIPTION,
  CATALOG_HUB_TABS,
  CATALOG_HUB_TITLE
} from "./catalog-layout";
import { ReferencePanel } from "./reference-panel";
import { TaxonomyPanel } from "./taxonomy-panel";

export const catalogSections = [
  { key: "product-types", title: "Loại sản phẩm" },
  { key: "categories", title: "Danh mục" },
  { key: "collections", title: "Bộ sưu tập" },
  { key: "materials", title: "Chất liệu" },
  { key: "artisans", title: "Nghệ nhân" }
] as const;

export type CatalogSection = (typeof catalogSections)[number]["key"];

export function CatalogScreen({
  section = "product-types",
  permissions
}: {
  section?: CatalogSection;
  permissions: string[];
}) {
  const title = catalogSections.find((item) => item.key === section)?.title ?? "Loại sản phẩm";

  if (section === "product-types") {
    return (
      <div className="min-w-0">
        <ReferencePanel
          permissions={permissions}
          hubTitle={CATALOG_HUB_TITLE}
          hubDescription={CATALOG_HUB_DESCRIPTION}
          hubTabs={CATALOG_HUB_TABS}
        />
      </div>
    );
  }

  return (
    <div className="min-w-0">
      <TaxonomyPanel
        key={section}
        resource={section}
        title={title}
        hubTitle={CATALOG_HUB_TITLE}
        hubDescription={CATALOG_HUB_DESCRIPTION}
        hubTabs={CATALOG_HUB_TABS}
        permissions={permissions}
      />
    </div>
  );
}
