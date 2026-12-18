"use client";

import type { ColumnDef, OnChangeFn, PaginationState } from "@tanstack/react-table";
import { DataTable as UiDataTable, paginationParams } from "./ui/data-table";

export { paginationParams };

// Backward-compatible adapter for legacy modules and existing unit tests (tests/table.test.tsx).
export function DataTable<T>({
  data,
  columns,
  totalItems,
  pagination,
  onPaginationChange,
  loading,
  error,
  onRetry,
  caption,
  getRowId
}: {
  data: T[];
  columns: ColumnDef<T>[];
  totalItems: number;
  pagination: PaginationState;
  onPaginationChange: OnChangeFn<PaginationState>;
  loading?: boolean;
  error?: unknown;
  onRetry?: () => void;
  caption: string;
  getRowId: (row: T) => string;
}) {
  return (
    <UiDataTable
      data={data}
      columns={columns}
      totalItems={totalItems}
      pagination={pagination}
      onPaginationChange={onPaginationChange}
      loading={loading}
      error={error}
      onRetry={onRetry}
      caption={caption}
      getRowId={getRowId}
      pageSizeControl="native"
    />
  );
}
