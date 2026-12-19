"use client";

import {
  createContext,
  useContext,
  useMemo,
  useRef,
  type ReactNode
} from "react";
import { usePathname } from "next/navigation";
import { Plus } from "lucide-react";
import { StatusPage } from "../shell/status-page";
import { useWorkspaceAuth } from "../shell/workspace-auth";
import {
  Button,
  PageHeader,
  SegmentedTabs,
  type SegmentedTabItem
} from "../ui/index";

export const CATALOG_HUB_TABS: readonly SegmentedTabItem[] = [
  { value: "categories", label: "Cây danh mục (≤3 cấp)", href: "/catalog/categories" },
  { value: "product-types", label: "Loại SP & Thuộc tính", href: "/catalog/product-types" },
  { value: "materials", label: "Chất liệu", href: "/catalog/materials" },
  { value: "artisans", label: "Nghệ nhân", href: "/catalog/artisans" },
  { value: "collections", label: "Bộ sưu tập", href: "/catalog/collections" }
];

export const CATALOG_HUB_TITLE = "Danh mục, Thuộc tính, Chất liệu & Nghệ nhân";
export const CATALOG_HUB_DESCRIPTION =
  "Quản lý tập trung cây danh mục 3 cấp, khung thuộc tính EAV, chất liệu trà cụ, nghệ nhân và bộ sưu tập.";

type CatalogHubTabKey =
  | "categories"
  | "product-types"
  | "materials"
  | "artisans"
  | "collections";

const CATALOG_HUB_ADD_LABELS: Readonly<Record<CatalogHubTabKey, string>> = {
  categories: "Thêm danh mục",
  "product-types": "Thêm loại sản phẩm",
  materials: "Thêm chất liệu",
  artisans: "Thêm nghệ nhân",
  collections: "Thêm bộ sưu tập"
};

function resolveCatalogHubTab(pathname: string): CatalogHubTabKey | null {
  if (pathname === "/catalog" || pathname === "/catalog/product-types") {
    return "product-types";
  }
  if (pathname === "/catalog/categories") return "categories";
  if (pathname === "/catalog/materials") return "materials";
  if (pathname === "/catalog/artisans") return "artisans";
  if (pathname === "/catalog/collections") return "collections";
  return null;
}

export interface CatalogHubLayoutContextValue {
  registerCreateHandler: (handler: (() => void) | null) => () => void;
}

const CatalogHubContext = createContext<CatalogHubLayoutContextValue | null>(null);

export function useCatalogHubLayout(): CatalogHubLayoutContextValue | null {
  return useContext(CatalogHubContext);
}

export function CatalogModuleLayout({ children }: { children: ReactNode }) {
  const auth = useWorkspaceAuth();
  const rawPathname = usePathname() || "/catalog";
  const normalized =
    rawPathname.length > 1 && rawPathname.endsWith("/")
      ? rawPathname.slice(0, -1)
      : rawPathname;

  const createHandlerRef = useRef<(() => void) | null>(null);
  const contextValue = useMemo<CatalogHubLayoutContextValue>(
    () => ({
      registerCreateHandler: (handler) => {
        createHandlerRef.current = handler;
        return () => {
          if (createHandlerRef.current === handler) {
            createHandlerRef.current = null;
          }
        };
      }
    }),
    []
  );

  if (!auth.user.permissions.includes("catalog.read")) {
    return <StatusPage status={403} embedded />;
  }

  if (
    normalized === "/catalog/products" ||
    normalized.startsWith("/catalog/products/")
  ) {
    return <>{children}</>;
  }

  const activeTab = resolveCatalogHubTab(normalized);
  if (!activeTab) {
    return <>{children}</>;
  }

  const writable = auth.user.permissions.includes("catalog.write");
  const addLabel = CATALOG_HUB_ADD_LABELS[activeTab];

  return (
    <div className="min-w-0 space-y-4">
      <PageHeader
        title={CATALOG_HUB_TITLE}
        description={CATALOG_HUB_DESCRIPTION}
        actions={
          writable ? (
            <Button
              variant="primary"
              size="md"
              onClick={() => createHandlerRef.current?.()}
            >
              <Plus size={15} aria-hidden="true" />
              <span>{addLabel}</span>
            </Button>
          ) : undefined
        }
      />

      <SegmentedTabs
        items={CATALOG_HUB_TABS}
        value={activeTab}
        ariaLabel={CATALOG_HUB_TITLE}
      />

      <CatalogHubContext.Provider value={contextValue}>
        {children}
      </CatalogHubContext.Provider>
    </div>
  );
}
