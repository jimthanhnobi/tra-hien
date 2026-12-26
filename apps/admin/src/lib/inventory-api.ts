import type { components, paths } from "@teapremium/api-client";
import type { QueryClient } from "@tanstack/react-query";
import { AdminApi, ApiError } from "./api";
import { xlsxFileName } from "./download";
import { isUuid } from "./inventory-forms";

type Schemas = components["schemas"];
export type StockRow = Schemas["InventoryStockView"];
export type StockPage = Schemas["CatalogPageOfInventoryStockView"];
export type StockSummary = Schemas["InventorySummaryView"];
export type MovementRow = Schemas["InventoryMovementView"];
export type MovementPage = Schemas["CatalogPageOfInventoryMovementView"];
export type AlertsView = Schemas["InventoryAlertsView"];
export type LowStockItem = Schemas["LowStockAlertItem"];
export type MismatchItem = Schemas["InventoryMismatchItem"];
export type OpeningResult = Schemas["OpeningResult"];
export type ReceiptSummary = Schemas["ReceiptSummary"];
export type ReceiptView = Schemas["ReceiptView"];
export type ReceiptLineView = Schemas["ReceiptLineView"];
export type ReceiptPosted = Schemas["ReceiptPosted"];
export type CreateReceiptRequest = Schemas["CreateReceiptRequest"];
export type EditReceiptRequest = Schemas["EditReceiptRequest"];
export type AdjustmentView = Schemas["AdjustmentView"];
export type AdjustmentRequest = Schemas["InventoryAdjustmentRequest"];
export type CostCorrectionView = Schemas["CostCorrectionView"];
export type CostCorrectionPreview = Schemas["CostCorrectionPreview"];
export type CostCorrectionRequest = Schemas["CostCorrectionRequest"];
export type PurchaseHistoryItem = Schemas["PurchaseHistoryItem"];
export type PurchaseHistoryPage = Schemas["CatalogPageOfPurchaseHistoryItem"];
export type LatestExchangeRate = Schemas["LatestExchangeRate"];
export type StockReport = Schemas["StockReportView"];
export type StockReportItem = Schemas["StockReportItem"];
export type StockFigures = Schemas["StockFigures"];
export type StockReportStep = Schemas["StockReportStep"];
export type StockDiscrepancy = Schemas["StockDiscrepancy"];
export type StocktakeSummary = Schemas["StocktakeSummary"];
export type StocktakeView = Schemas["StocktakeView"];
export type StocktakeLineView = Schemas["StocktakeLineView"];
export type ProductTypeView = Schemas["ProductTypeView"];

export type VariantLookupItem = Schemas["VariantLookupItem"];
export type VariantLookupLine = Schemas["VariantLookupLine"];

export type StockQuery = NonNullable<paths["/api/v1/admin/inventory"]["get"]["parameters"]["query"]>;
export type StockSummaryQuery = NonNullable<paths["/api/v1/admin/inventory/summary"]["get"]["parameters"]["query"]>;
export type MovementQuery = NonNullable<paths["/api/v1/admin/inventory/{variantId}/movements"]["get"]["parameters"]["query"]>;
export type ReceiptListQuery = NonNullable<paths["/api/v1/admin/receipts"]["get"]["parameters"]["query"]>;
export type StockReportQuery = NonNullable<paths["/api/v1/admin/inventory/report"]["get"]["parameters"]["query"]>;
export type StockReportFilters = NonNullable<paths["/api/v1/admin/inventory/report/export"]["get"]["parameters"]["query"]>;
export type StocktakeListQuery = NonNullable<paths["/api/v1/admin/stocktakes"]["get"]["parameters"]["query"]>;

export const inventoryKey = ["inventory"] as const;
export const inventoryStockKey = [...inventoryKey, "stock"] as const;
export const inventoryAlertsKey = [...inventoryKey, "alerts"] as const;
export const inventoryProductTypesKey = [...inventoryKey, "product-types"] as const;
export const inventoryMovementsKey = (variantId: string) => [...inventoryKey, "movements", variantId] as const;
export const inventoryCostCorrectionsKey = (variantId: string) => [...inventoryKey, "cost-corrections", variantId] as const;
export const inventoryPurchasesKey = (variantId: string) => [...inventoryKey, "purchases", variantId] as const;
export const inventoryReportKey = [...inventoryKey, "report"] as const;
export const inventoryReceiptsKey = [...inventoryKey, "receipts"] as const;
export const inventoryLatestRateKey = [...inventoryReceiptsKey, "latest-rate"] as const;
export const inventoryReceiptKey = (id: string) => [...inventoryReceiptsKey, "detail", id] as const;
export const inventoryStocktakesKey = [...inventoryKey, "stocktakes"] as const;
export const inventoryStocktakeKey = (id: string) => [...inventoryStocktakesKey, "detail", id] as const;

export const variantLabelRootKey = [...inventoryKey, "variant-label"] as const;
export const variantLabelKey = (variantId: string) => [...variantLabelRootKey, variantId.toLowerCase()] as const;
export const variantLabelCache = {
  staleTime: 60_000,
  gcTime: 300_000,
  refetchOnWindowFocus: false,
  refetchOnReconnect: false
} as const;

// Bounded read of the stock list when it is already narrowed to one product (product editor).
export const MAX_VARIANT_HYDRATE_PAGES = 5;
export const VARIANT_HYDRATE_PAGE_SIZE = 100;

/** The most lines one lookup takes, and the longest line. */
export const MAX_LOOKUP_LINES = 500;
export const MAX_LOOKUP_LINE_LENGTH = 1000;

export interface VariantLabel {
  variantId: string;
  productId: string;
  sku: string;
  productName: string;
  variantName: string | null;
}

/** What a document or ledger line shows of its goods. */
export type VariantNames = Pick<VariantLabel, "sku" | "productName" | "variantName">;

export function toVariantLabel(row: Pick<StockRow, "variantId" | "productId" | "sku" | "productName" | "variantName">): VariantLabel {
  return {
    variantId: row.variantId,
    productId: row.productId,
    sku: row.sku,
    productName: row.productName,
    variantName: row.variantName ?? null
  };
}

export function cacheVariantLabels(queries: QueryClient, items: readonly (VariantNames & { variantId: string })[]) {
  if (!items.length) return;
  queries.setQueryDefaults(variantLabelRootKey, variantLabelCache);
  for (const item of items) {
    if (item.variantId) {
      queries.setQueryData(variantLabelKey(item.variantId), item);
    }
  }
}

/** Names sent by the server with each receipt or stocktake line, by lower-case variant id. */
export function lineVariantNames(
  lines: readonly { variantId: string; sku?: string | null; productName?: string | null; variantName?: string | null }[]
): Record<string, VariantNames> {
  const result: Record<string, VariantNames> = {};
  for (const line of lines) {
    if (line.sku && line.productName) {
      result[line.variantId.toLowerCase()] = {
        sku: line.sku,
        productName: line.productName,
        variantName: line.variantName ?? null
      };
    }
  }
  return result;
}

function required<T>(data: T | undefined): T {
  if (data === undefined) throw new ApiError(502, {});
  return data;
}

function assertUuid(id: string) {
  if (!isUuid(id)) throw new ApiError(400, { code: "validation_failed" });
}

// All paths and request/response contracts are strictly typed against @teapremium/api-client.
export class InventoryApi {
  constructor(private readonly admin: AdminApi) {}

  async listStock(query: StockQuery, signal?: AbortSignal): Promise<StockPage> {
    return required((await this.admin.client.GET("/api/v1/admin/inventory", { params: { query }, signal })).data);
  }

  /**
   * Finds the variant meant by each line: SKU, product name, or the address in a QR label. Answers keep the order of
   * `lines`. Only `matched` is certain; for `choose` the staff member picks from `suggestions`.
   */
  async lookup(lines: readonly string[], signal?: AbortSignal): Promise<VariantLookupLine[]> {
    return required((await this.admin.client.POST("/api/v1/admin/inventory/lookup", { body: { lines: [...lines] }, signal })).data).lines;
  }

  async stockSummary(query: StockSummaryQuery, signal?: AbortSignal): Promise<StockSummary> {
    return required((await this.admin.client.GET("/api/v1/admin/inventory/summary", { params: { query }, signal })).data);
  }

  async listProductTypes(signal?: AbortSignal): Promise<ProductTypeView[]> {
    const items: ProductTypeView[] = [];
    for (let page = 1; ; page++) {
      const batch = required((await this.admin.client.GET("/api/v1/admin/product-types", {
        params: { query: { page, pageSize: 100 } },
        signal
      })).data);
      items.push(...batch.items);
      if (items.length >= Number(batch.totalItems) || batch.items.length === 0) return items;
    }
  }

  async alerts(limit = 50, signal?: AbortSignal): Promise<AlertsView> {
    return required((await this.admin.client.GET("/api/v1/admin/inventory/alerts", {
      params: { query: { limit } },
      signal
    })).data);
  }

  async listMovements(variantId: string, query: MovementQuery, signal?: AbortSignal): Promise<MovementPage> {
    assertUuid(variantId);
    return required((await this.admin.client.GET("/api/v1/admin/inventory/{variantId}/movements", {
      params: { path: { variantId }, query },
      signal
    })).data);
  }

  async openingImport(file: File, options: { dryRun: boolean; previewToken?: string }): Promise<OpeningResult> {
    return required((await this.admin.client.POST("/api/v1/admin/inventory/opening-import", {
      params: {
        query: { dryRun: options.dryRun },
        header: options.previewToken ? { "X-Inventory-Preview-Token": options.previewToken } : undefined
      },
      body: { file: file.name },
      bodySerializer: () => {
        const form = new FormData();
        form.append("file", file, file.name);
        return form;
      }
    })).data);
  }

  async listReceipts(query: ReceiptListQuery, signal?: AbortSignal) {
    return required((await this.admin.client.GET("/api/v1/admin/receipts", { params: { query }, signal })).data);
  }

  async getReceipt(id: string, signal?: AbortSignal): Promise<ReceiptView> {
    assertUuid(id);
    return required((await this.admin.client.GET("/api/v1/admin/receipts/{id}", {
      params: { path: { id } },
      signal
    })).data);
  }

  /** The rate of the last yuan receipt, not counting the one being edited. */
  async latestExchangeRate(exceptReceiptId?: string, signal?: AbortSignal): Promise<LatestExchangeRate> {
    return required((await this.admin.client.GET("/api/v1/admin/receipts/latest-exchange-rate", {
      params: { query: { exceptReceiptId } },
      signal
    })).data);
  }

  async createReceipt(body: CreateReceiptRequest): Promise<ReceiptView> {
    return required((await this.admin.client.POST("/api/v1/admin/receipts", { body })).data);
  }

  async editReceipt(id: string, body: EditReceiptRequest): Promise<ReceiptView> {
    assertUuid(id);
    return required((await this.admin.client.PATCH("/api/v1/admin/receipts/{id}", {
      params: { path: { id } },
      body
    })).data);
  }

  async postReceipt(id: string, rowVersion: string, idempotencyKey: string): Promise<ReceiptPosted> {
    assertUuid(id);
    return required((await this.admin.client.POST("/api/v1/admin/receipts/{id}/post", {
      params: { path: { id }, header: { "Idempotency-Key": idempotencyKey } },
      body: { rowVersion }
    })).data);
  }

  async cancelReceipt(id: string, rowVersion: string): Promise<ReceiptView> {
    assertUuid(id);
    return required((await this.admin.client.POST("/api/v1/admin/receipts/{id}/cancel", {
      params: { path: { id } },
      body: { rowVersion }
    })).data);
  }

  async createAdjustment(body: AdjustmentRequest, idempotencyKey: string): Promise<AdjustmentView> {
    assertUuid(body.variantId);
    return required((await this.admin.client.POST("/api/v1/admin/inventory/adjustments", {
      params: { header: { "Idempotency-Key": idempotencyKey } },
      body
    })).data);
  }

  async listPurchases(variantId: string, query: { page: number; pageSize: number }, signal?: AbortSignal): Promise<PurchaseHistoryPage> {
    assertUuid(variantId);
    return required((await this.admin.client.GET("/api/v1/admin/inventory/{variantId}/purchase-prices", {
      params: { path: { variantId }, query },
      signal
    })).data);
  }

  async stockReport(query: StockReportQuery, signal?: AbortSignal): Promise<StockReport> {
    return required((await this.admin.client.GET("/api/v1/admin/inventory/report", { params: { query }, signal })).data);
  }

  async stockDiscrepancies(query: StockReportFilters & { page: number; pageSize: number }, signal?: AbortSignal) {
    return required((await this.admin.client.GET("/api/v1/admin/inventory/report/discrepancies", { params: { query }, signal })).data);
  }

  async exportStockReport(query: StockReportFilters): Promise<{ blob: Blob; fileName: string }> {
    const { data, response } = await this.admin.client.GET("/api/v1/admin/inventory/report/export", {
      params: { query },
      parseAs: "blob"
    });
    if (!(data instanceof Blob)) throw new ApiError(502, {});
    return { blob: data, fileName: xlsxFileName(response.headers.get("content-disposition"), "bao-cao-kho.xlsx") };
  }

  async listCostCorrections(variantId: string, signal?: AbortSignal): Promise<CostCorrectionView[]> {
    assertUuid(variantId);
    return required((await this.admin.client.GET("/api/v1/admin/inventory/{variantId}/cost-corrections", {
      params: { path: { variantId } },
      signal
    })).data);
  }

  async previewCostCorrection(body: Schemas["CostCorrectionPreviewRequest"]): Promise<CostCorrectionPreview> {
    assertUuid(body.movementId);
    return required((await this.admin.client.POST("/api/v1/admin/inventory/cost-corrections/preview", { body })).data);
  }

  async correctCost(body: CostCorrectionRequest, idempotencyKey: string) {
    assertUuid(body.movementId);
    return required((await this.admin.client.POST("/api/v1/admin/inventory/cost-corrections", {
      params: { header: { "Idempotency-Key": idempotencyKey } },
      body
    })).data);
  }

  async listStocktakes(query: StocktakeListQuery, signal?: AbortSignal) {
    return required((await this.admin.client.GET("/api/v1/admin/stocktakes", { params: { query }, signal })).data);
  }

  async createStocktake(note: string | null): Promise<StocktakeView> {
    return required((await this.admin.client.POST("/api/v1/admin/stocktakes", { body: { note } })).data);
  }

  async getStocktake(id: string, signal?: AbortSignal): Promise<StocktakeView> {
    assertUuid(id);
    return required((await this.admin.client.GET("/api/v1/admin/stocktakes/{id}", {
      params: { path: { id } },
      signal
    })).data);
  }

  async countStocktakeLine(id: string, variantId: string, rowVersion: string, countedQty: number): Promise<StocktakeView> {
    assertUuid(id);
    assertUuid(variantId);
    return required((await this.admin.client.PUT("/api/v1/admin/stocktakes/{id}/lines/{variantId}", {
      params: { path: { id, variantId } },
      body: { rowVersion, countedQty }
    })).data);
  }

  async submitStocktake(id: string, rowVersion: string): Promise<StocktakeView> {
    assertUuid(id);
    return required((await this.admin.client.POST("/api/v1/admin/stocktakes/{id}/submit", {
      params: { path: { id } },
      body: { rowVersion }
    })).data);
  }

  async approveStocktake(id: string, rowVersion: string): Promise<StocktakeView> {
    assertUuid(id);
    return required((await this.admin.client.POST("/api/v1/admin/stocktakes/{id}/approve", {
      params: { path: { id } },
      body: { rowVersion }
    })).data);
  }

  async cancelStocktake(id: string, rowVersion: string): Promise<StocktakeView> {
    assertUuid(id);
    return required((await this.admin.client.POST("/api/v1/admin/stocktakes/{id}/cancel", {
      params: { path: { id } },
      body: { rowVersion }
    })).data);
  }
}
