import type { components, paths } from "@teapremium/api-client";
import { AdminApi, ApiError } from "./api";
import { xlsxFileName } from "./download";
import { parseContentDispositionFilename } from "./finance-utils";

type Schemas = components["schemas"];
export type PnlReportView = Schemas["PnlReportView"];
export type ChannelReportView = Schemas["ChannelReportView"];
export type CashflowReportView = Schemas["CashflowReportView"];
export type ProductReportView = Schemas["ProductReportView"];
export type SlowStockReportView = Schemas["SlowStockReportView"];
export type CustomerReportView = Schemas["CustomerReportView"];
export type ExpensePage = Schemas["ExpensePage"];
export type ExpenseView = Schemas["ExpenseView"];
export type CreateExpenseRequest = Schemas["CreateExpenseRequest"];
export type PatchExpenseRequest = Schemas["PatchExpenseRequest"];
export type CopyFixedExpensesRequest = Schemas["CopyFixedExpensesRequest"];
export type CopyFixedExpensesResult = Schemas["CopyFixedExpensesResult"];

// Query keys MUST NOT start with "auth" so AdminRuntime.clearOtherQueries() automatically purges finance data on logout/401/permission change.
export const financeQueryKeys = {
  root: ["finance"] as const,
  pnl: (from: string, to: string, includeBackfilled: boolean) =>
    ["finance", "pnl", from, to, includeBackfilled] as const,
  channels: (from: string, to: string, by: "sales_channel" | "acquisition_source", includeBackfilled: boolean) =>
    ["finance", "channels", from, to, by, includeBackfilled] as const,
  cashflow: (from: string, to: string) =>
    ["finance", "cashflow", from, to] as const,
  products: (
    from: string,
    to: string,
    groupBy: "product" | "type" | "material" | "artisan",
    sortBy: "revenue" | "quantity" | "profit",
    includeBackfilled: boolean,
    page: number,
    pageSize: number
  ) => ["finance", "products", from, to, groupBy, sortBy, includeBackfilled, page, pageSize] as const,
  slowStock: (days: number, page: number, pageSize: number) =>
    ["finance", "slow-stock", days, page, pageSize] as const,
  customers: (from: string, to: string, includeBackfilled: boolean) =>
    ["finance", "customers", from, to, includeBackfilled] as const,
  expenses: (
    from: string,
    to: string,
    category: string,
    channel: string,
    page: number,
    pageSize: number
  ) => ["finance", "expenses", from, to, category, channel, page, pageSize] as const
};

function required<T>(data: T | undefined): T {
  if (data === undefined) throw new ApiError(502, {});
  return data;
}

export class FinanceApi {
  private readonly client;

  constructor(admin: AdminApi, readonly actorId: string) {
    this.client = admin.forActor(actorId);
  }

  async getPnl(
    query: { from: string; to: string; includeBackfilled?: boolean },
    signal?: AbortSignal
  ): Promise<PnlReportView> {
    const { data } = await this.client.GET("/api/v1/admin/reports/pnl", {
      params: { query },
      signal
    });
    return required(data);
  }

  async getChannels(
    query: {
      from: string;
      to: string;
      by: "sales_channel" | "acquisition_source";
      includeBackfilled?: boolean;
    },
    signal?: AbortSignal
  ): Promise<ChannelReportView> {
    const { data } = await this.client.GET("/api/v1/admin/reports/channels", {
      params: { query },
      signal
    });
    return required(data);
  }

  async getCashflow(
    query: { from: string; to: string },
    signal?: AbortSignal
  ): Promise<CashflowReportView> {
    const { data } = await this.client.GET("/api/v1/admin/reports/cashflow", {
      params: { query },
      signal
    });
    return required(data);
  }

  async getProducts(
    query: {
      from: string;
      to: string;
      groupBy: "product" | "type" | "material" | "artisan";
      sortBy: "revenue" | "quantity" | "profit";
      includeBackfilled?: boolean;
      page: number;
      pageSize: number;
    },
    signal?: AbortSignal
  ): Promise<ProductReportView> {
    const { data } = await this.client.GET("/api/v1/admin/reports/products", {
      params: { query },
      signal
    });
    return required(data);
  }

  async getSlowStock(
    query: { days: number; page: number; pageSize: number },
    signal?: AbortSignal
  ): Promise<SlowStockReportView> {
    const { data } = await this.client.GET("/api/v1/admin/reports/slow-stock", {
      params: { query },
      signal
    });
    return required(data);
  }

  async getCustomers(
    query: { from: string; to: string; includeBackfilled?: boolean },
    signal?: AbortSignal
  ): Promise<CustomerReportView> {
    const { data } = await this.client.GET("/api/v1/admin/reports/customers", {
      params: { query },
      signal
    });
    return required(data);
  }

  async listExpenses(
    query: {
      from: string;
      to: string;
      category?: string;
      channel?: string;
      page: number;
      pageSize: number;
    },
    signal?: AbortSignal
  ): Promise<ExpensePage> {
    const { data } = await this.client.GET("/api/v1/admin/expenses", {
      params: { query },
      signal
    });
    return required(data);
  }

  async getExpense(id: string, signal?: AbortSignal): Promise<ExpenseView> {
    const { data } = await this.client.GET("/api/v1/admin/expenses/{id}", {
      params: { path: { id } },
      signal
    });
    return required(data);
  }

  async createExpense(body: CreateExpenseRequest): Promise<ExpenseView> {
    const { data } = await this.client.POST("/api/v1/admin/expenses", {
      body,
      params: { header: { "X-CSRF-TOKEN": "" } }
    });
    return required(data);
  }

  async patchExpense(id: string, body: PatchExpenseRequest): Promise<ExpenseView> {
    const { data } = await this.client.PATCH("/api/v1/admin/expenses/{id}", {
      params: { path: { id }, header: { "X-CSRF-TOKEN": "" } },
      body
    });
    return required(data);
  }

  async deleteExpense(id: string, rowVersion: string): Promise<void> {
    await this.client.DELETE("/api/v1/admin/expenses/{id}", {
      params: { path: { id }, header: { "X-CSRF-TOKEN": "" } },
      body: { rowVersion }
    });
  }

  async copyFixedExpenses(
    body: CopyFixedExpensesRequest,
    idempotencyKey: string
  ): Promise<CopyFixedExpensesResult> {
    const { data } = await this.client.POST("/api/v1/admin/expenses/fixed/copy-from-month", {
      params: {
        header: {
          "Idempotency-Key": idempotencyKey,
          "X-CSRF-TOKEN": ""
        }
      },
      body
    });
    return required(data);
  }

  /** Every finance report of one period in one Excel file. */
  async downloadFinanceExport(
    query: NonNullable<paths["/api/v1/admin/reports/finance-export"]["get"]["parameters"]["query"]>
  ): Promise<{ blob: Blob; fileName: string }> {
    const { data, response } = await this.client.GET("/api/v1/admin/reports/finance-export", {
      params: { query },
      parseAs: "blob"
    });
    if (!(data instanceof Blob)) throw new ApiError(502, {});
    return { blob: data, fileName: xlsxFileName(response.headers.get("content-disposition"), "bao-cao-tai-chinh.xlsx") };
  }

  async downloadRevenueExport(
    query: { year: number; month?: number; includeBackfilled?: boolean },
    signal?: AbortSignal
  ): Promise<{ blob: Blob; fileName: string }> {
    const { data, response } = await this.client.GET("/api/v1/admin/reports/revenue-export", {
      params: { query },
      parseAs: "blob",
      signal
    });
    if (!(data instanceof Blob)) {
      throw new ApiError(502, {});
    }
    const fileName = parseContentDispositionFilename(
      response.headers.get("content-disposition"),
      query.year,
      query.month
    );
    return { blob: data, fileName };
  }
}
