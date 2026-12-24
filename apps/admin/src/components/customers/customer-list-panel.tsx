"use client";

import { useCallback, useMemo, useState } from "react";
import Link from "next/link";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { ColumnDef, PaginationState } from "@tanstack/react-table";
import { functionalUpdate, type Updater } from "@tanstack/react-table";
import {
  ExternalLink,
  Filter,
  RotateCcw,
  UserRound,
  X
} from "lucide-react";
import {
  CustomersApi,
  customerTagsKey,
  customersListKey,
  type CustomerSummary
} from "../../lib/customers-api";
import {
  buildSafeZaloUrl,
  contactStatusLabels,
  customerGroupLabels,
  customerGroups,
  customerSortLabels,
  customerSortOptions,
  formatInt,
  formatPhoneDisplay,
  formatVnDate,
  formatVnd,
  nextVnDate,
  parseMinLtvVnd,
  toLocalPhone,
  validateDeliveredDateRange,
  type CustomerContactStatus,
  type CustomerGroup,
  type CustomerPermissions,
  type CustomerSort
} from "../../lib/customers-forms";
import { customersAddress, useAddressDraft, useExistingPage, useListAddress, useSearchSettling } from "../../lib/list-address";
import { keepListWarm } from "../../lib/query-cache";
import { useAdmin } from "../providers";
import {
  Alert,
  Badge,
  Button,
  CopyableText,
  DataTable,
  DatePicker,
  FormErrorBanner,
  FormField,
  Input,
  Popover,
  RowContextMenuButton,
  Select,
  buttonClassName,
  paginationParams,
  type RowContextMenuItem,
  type SelectOption
} from "../ui/index";
import { ContactStatusBadge, CustomerGroupBadge, TagChip } from "./customer-badges";

const CUSTOMER_COLUMN_LABELS: Readonly<Record<string, string>> = {
  customer: "Khách hàng",
  contact: "Liên hệ",
  metrics: "Chi tiêu & Đơn",
  activity: "Hoạt động gần nhất",
  actions: "Thao tác"
};

const GROUP_OPTIONS: readonly SelectOption[] = [
  { value: "", label: "Tất cả nhóm" },
  ...customerGroups.map((g) => ({ value: g, label: customerGroupLabels[g] }))
];

const CONTACT_STATUS_OPTIONS: readonly SelectOption[] = [
  { value: "", label: "Tất cả trạng thái" },
  { value: "active", label: contactStatusLabels.active },
  { value: "do_not_contact", label: contactStatusLabels.do_not_contact },
  { value: "erased", label: contactStatusLabels.erased }
];

const SORT_OPTIONS: readonly SelectOption[] = customerSortOptions.map((opt) => ({
  value: opt,
  label: customerSortLabels[opt]
}));

const DEFAULT_PAGE_SIZE = 20;

export function CustomerListPanel({ perms }: { perms: CustomerPermissions }) {
  const { api: admin } = useAdmin();
  const api = useMemo(() => new CustomersApi(admin), [admin]);

  // SECURITY: search term stays strictly in memory + POST /api/v1/admin/customers/search JSON body,
  // never pushed to URL query strings and never placed inside TanStack Query cache keys.
  const [search, setSearch] = useState("");
  const [term, setTerm] = useState({ text: "", revision: 0 });
  // Only the filters and the page number go to the address; none of them identifies a customer.
  const [address, changeAddress] = useListAddress(customersAddress);
  const group = (address.group ?? "") as CustomerGroup | "";
  const contactStatus = (address.contactStatus ?? "") as CustomerContactStatus | "";
  const tagId = address.tag ?? "";
  const { text: minLtvInput, type: typeMinLtv, settle: settleMinLtv } = useAddressDraft(address.minLtv ?? "");
  const lastDeliveredAfter = address.deliveredFrom ?? "";
  const lastDeliveredBefore = address.deliveredTo ?? "";
  const sort = (address.sort ?? "createdAt:desc") as CustomerSort;
  const [moreFiltersOpen, setMoreFiltersOpen] = useState(false);
  const pagination = useMemo<PaginationState>(
    () => ({
      pageIndex: Number(address.page ?? 1) - 1,
      pageSize: Number(address.pageSize ?? DEFAULT_PAGE_SIZE)
    }),
    [address.page, address.pageSize]
  );
  const setPagination = useCallback(
    (updater: Updater<PaginationState>) =>
      changeAddress((current) => {
        const next = functionalUpdate(updater, {
          pageIndex: Number(current.page ?? 1) - 1,
          pageSize: Number(current.pageSize ?? DEFAULT_PAGE_SIZE)
        });
        return {
          ...current,
          page: String(next.pageIndex + 1),
          pageSize: next.pageSize === DEFAULT_PAGE_SIZE ? undefined : String(next.pageSize)
        };
      }),
    [changeAddress]
  );
  const setMinLtvInput = useCallback(
    (text: string) => {
      typeMinLtv(text);
      let amount: number | undefined;
      try {
        amount = parseMinLtvVnd(text);
      } catch {
        return; // The box shows what is wrong; the list waits for a usable amount.
      }
      const value = amount === undefined ? "" : String(amount);
      settleMinLtv(value);
      changeAddress({ minLtv: value || undefined });
    },
    [typeMinLtv, settleMinLtv, changeAddress]
  );

  const trimmedSearch = search.trim();
  const searchPending = trimmedSearch !== term.text;
  const applySearch = useCallback(
    (text: string) => {
      setTerm((previous) => ({ text, revision: previous.revision + 1 }));
      changeAddress({});
    },
    [changeAddress]
  );
  useSearchSettling(trimmedSearch, searchPending, applySearch);

  // GAP-P202-02 = B (`IMPLEMENTED_BUT_NOT_CONFIRMED` per ADR-P2-01):
  // `GET /api/v1/admin/tags` requires `customers.write`. Never fire it for `customers.read`-only users.
  const tagsQuery = useQuery({
    queryKey: customerTagsKey,
    queryFn: ({ signal }) => api.listTags(signal),
    enabled: perms.canManageTags,
    ...keepListWarm,
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false
  });

  const tagOptions = useMemo<SelectOption[]>(() => {
    const items = tagsQuery.data ?? [];
    return [
      { value: "", label: "Tất cả nhãn" },
      ...items.map((tag) => ({ value: tag.id, label: tag.name }))
    ];
  }, [tagsQuery.data]);

  const minLtvCheck = useMemo(() => {
    try {
      return { value: parseMinLtvVnd(minLtvInput), error: null as string | null };
    } catch (error) {
      return {
        value: undefined,
        error: error instanceof Error ? error.message : "Chi tiêu tối thiểu không hợp lệ."
      };
    }
  }, [minLtvInput]);

  const dateRangeError = useMemo(
    () => validateDeliveredDateRange(lastDeliveredAfter, lastDeliveredBefore),
    [lastDeliveredAfter, lastDeliveredBefore]
  );

  const hasFilterError = Boolean(minLtvCheck.error || dateRangeError);
  const effectiveTag = perms.canManageTags && tagId ? tagId : undefined;
  // Backend filters half-open `[lastDeliveredAfter, lastDeliveredBefore)` at VN 00:00:00+07:00;
  // convert inclusive UI end date `D` -> `D+1`.
  const effectiveLastDeliveredBefore =
    !dateRangeError && lastDeliveredBefore.trim()
      ? nextVnDate(lastDeliveredBefore)
      : undefined;

  const queryParams = useMemo(
    () => ({
      ...paginationParams(pagination),
      group: group || undefined,
      contactStatus: contactStatus || undefined,
      tag: effectiveTag,
      minLtv: minLtvCheck.value,
      lastDeliveredAfter: lastDeliveredAfter.trim() || undefined,
      lastDeliveredBefore: effectiveLastDeliveredBefore,
      sort
    }),
    [
      pagination,
      group,
      contactStatus,
      effectiveTag,
      minLtvCheck.value,
      lastDeliveredAfter,
      effectiveLastDeliveredBefore,
      sort
    ]
  );

  const customersQuery = useQuery({
    // Keep the actual search term out of cache keys and use the revision to partition results.
    queryKey: [...customersListKey, queryParams, term.revision],
    queryFn: ({ signal }) =>
      term.text
        ? api.searchCustomers({ ...queryParams, q: term.text }, signal)
        : api.listCustomers(queryParams, signal),
    enabled: !hasFilterError,
    placeholderData: keepPreviousData,
    ...keepListWarm,
    staleTime: 15_000,
    refetchOnWindowFocus: false
  });

  useExistingPage(
    pagination,
    customersQuery.data && !customersQuery.isPlaceholderData
      ? Number(customersQuery.data.totalItems ?? 0)
      : undefined,
    changeAddress
  );

  const advancedFilterCount = useMemo(() => {
    let count = 0;
    if (effectiveTag) count += 1;
    if (minLtvInput.trim()) count += 1;
    if (lastDeliveredAfter.trim() || lastDeliveredBefore.trim()) count += 1;
    if (sort !== "createdAt:desc") count += 1;
    return count;
  }, [effectiveTag, minLtvInput, lastDeliveredAfter, lastDeliveredBefore, sort]);

  const hasActiveFilters = Boolean(
    trimmedSearch || group || contactStatus || advancedFilterCount > 0
  );

  const resetFilters = useCallback(() => {
    setSearch("");
    setTerm((previous) => ({ text: "", revision: previous.revision + 1 }));
    typeMinLtv("");
    settleMinLtv("");
    changeAddress((current) => ({ pageSize: current.pageSize }));
  }, [typeMinLtv, settleMinLtv, changeAddress]);

  const getRowContextMenu = useCallback((item: CustomerSummary) => {
    const localPhone = toLocalPhone(item.phoneE164);
    const zaloUrl = buildSafeZaloUrl(item.phoneE164);
    const items: RowContextMenuItem[] = [
      {
        id: "copy-name",
        label: "Sao chép tên khách hàng",
        copyValue: item.fullName,
        copyLabel: "tên khách hàng"
      },
      {
        id: "copy-code",
        label: "Sao chép mã khách hàng",
        hint: item.code,
        copyValue: item.code,
        copyLabel: "mã khách hàng"
      },
      ...(localPhone
        ? [
            {
              id: "copy-phone",
              label: "Sao chép số điện thoại",
              hint: formatPhoneDisplay(item.phoneE164),
              copyValue: localPhone,
              copyLabel: "số điện thoại"
            }
          ]
        : []),
      ...(item.zaloName
        ? [
            {
              id: "copy-zalo",
              label: "Sao chép tên Zalo",
              hint: item.zaloName,
              copyValue: item.zaloName,
              copyLabel: "tên Zalo"
            }
          ]
        : []),
      ...(item.email
        ? [
            {
              id: "copy-email",
              label: "Sao chép email",
              hint: item.email,
              copyValue: item.email,
              copyLabel: "email"
            }
          ]
        : []),
      {
        id: "open-profile",
        label: "Mở hồ sơ 360°",
        href: `/customers/${item.id}`,
        icon: <UserRound size={14} aria-hidden="true" />,
        dividerBefore: true
      },
      ...(zaloUrl
        ? [
            {
              id: "open-zalo",
              label: "Mở Zalo khách hàng",
              icon: <ExternalLink size={14} aria-hidden="true" />,
              onSelect: () => {
                window.open(zaloUrl, "_blank", "noopener,noreferrer");
              }
            }
          ]
        : [])
    ];
    return {
      title: `${item.code} · ${item.fullName}`,
      items
    };
  }, []);

  const columns = useMemo<ColumnDef<CustomerSummary>[]>(
    () => [
      {
        id: "customer",
        header: "Khách hàng",
        cell: ({ row: { original: item } }) => (
          <div className="min-w-[200px] max-w-[320px] space-y-1.5 py-0.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <CopyableText
                variant="inline-hover"
                value={item.fullName}
                label="tên khách hàng"
                displayText={
                  <Link
                    href={`/customers/${item.id}`}
                    className="font-semibold text-[var(--fg)] transition-colors hover:text-[var(--primary-hover)] hover:underline"
                  >
                    {item.fullName}
                  </Link>
                }
              />
              <CopyableText
                variant="code-badge"
                size="xs"
                value={item.code}
                label="mã khách hàng"
              />
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <CustomerGroupBadge group={item.customerGroup} isVip={item.isVip} />
              <ContactStatusBadge status={item.contactStatus} />
            </div>
            {item.tags.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {item.tags.map((tag) => (
                  <TagChip key={tag.id} tag={tag} />
                ))}
              </div>
            )}
          </div>
        )
      },
      {
        id: "contact",
        header: "Liên hệ",
        cell: ({ row: { original: item } }) => {
          const localPhone = toLocalPhone(item.phoneE164);
          return (
            <div className="flex min-w-[160px] max-w-[240px] flex-col items-start gap-1">
              {localPhone ? (
                <CopyableText
                  variant="code-badge"
                  size="xs"
                  tone="primary"
                  value={localPhone}
                  displayText={formatPhoneDisplay(item.phoneE164)}
                  label="số điện thoại"
                />
              ) : (
                <span className="text-xs text-[var(--muted)]">Chưa có SĐT</span>
              )}
              {item.zaloName && (
                <CopyableText
                  variant="inline-hover"
                  size="xs"
                  value={item.zaloName}
                  label="tên Zalo"
                  displayText={
                    <span className="text-xs text-[var(--fg-2)]">
                      Zalo: <strong className="font-medium text-[var(--fg)]">{item.zaloName}</strong>
                    </span>
                  }
                />
              )}
              {item.email && (
                <CopyableText
                  variant="code-badge"
                  size="xs"
                  value={item.email}
                  label="email"
                />
              )}
            </div>
          );
        }
      },
      {
        id: "metrics",
        header: "Chi tiêu & Đơn",
        meta: { align: "right" as const },
        cell: ({ row: { original: item } }) => (
          <div className="flex flex-col items-end gap-0.5 tabular-nums">
            <strong className="text-[13.5px] font-semibold text-[var(--fg)]">
              {formatVnd(item.lifetimeValueVnd)}
            </strong>
            <span className="text-xs text-[var(--muted)]">
              {formatInt(item.deliveredOrdersCount)} đơn đã giao
            </span>
          </div>
        )
      },
      {
        id: "activity",
        header: "Hoạt động gần nhất",
        cell: ({ row: { original: item } }) => (
          <div className="flex flex-col gap-0.5 text-xs text-[var(--fg-2)] tabular-nums">
            <span>
              <span className="text-[var(--muted)]">Mua gần nhất: </span>
              {formatVnDate(item.lastDeliveredAt)}
            </span>
            <span>
              <span className="text-[var(--muted)]">Liên hệ: </span>
              {formatVnDate(item.lastContactedAt)}
            </span>
          </div>
        )
      },
      {
        id: "actions",
        header: "Thao tác",
        enableHiding: false,
        meta: { align: "right" as const },
        cell: ({ row: { original: item } }) => (
          <div className="flex items-center justify-end gap-1.5">
            <Link
              className={buttonClassName({ variant: "outline", size: "sm" })}
              href={`/customers/${item.id}`}
              aria-label={`Hồ sơ 360° — ${item.fullName}`}
            >
              Hồ sơ 360°
            </Link>
          </div>
        )
      }
    ],
    []
  );

  const selectedTagName = useMemo(() => {
    if (!effectiveTag) return null;
    return tagsQuery.data?.find((t) => t.id === effectiveTag)?.name ?? null;
  }, [effectiveTag, tagsQuery.data]);

  const toolbarFilters = (
    <>
      <div className="w-[144px] shrink-0">
        <Select
          size="sm"
          searchable={false}
          ariaLabel="Nhóm khách"
          value={group}
          options={GROUP_OPTIONS}
          onValueChange={(next) => {
            changeAddress({ group: next || undefined });
          }}
        />
      </div>

      <div className="w-[172px] shrink-0">
        <Select
          size="sm"
          searchable={false}
          ariaLabel="Trạng thái liên hệ"
          value={contactStatus}
          options={CONTACT_STATUS_OPTIONS}
          onValueChange={(next) => {
            changeAddress({ contactStatus: next || undefined });
          }}
        />
      </div>

      <Popover
        open={moreFiltersOpen}
        onOpenChange={setMoreFiltersOpen}
        align="start"
        ariaLabel="Bộ lọc nâng cao khách hàng"
        className="w-[min(360px,calc(100vw-32px))] p-4"
        trigger={
          <Button variant="outline" size="sm" aria-expanded={moreFiltersOpen}>
            <Filter size={13} aria-hidden="true" />
            <span>Lọc thêm</span>
            {advancedFilterCount > 0 && (
              <Badge tone="primary" className="px-1.5 py-0 text-[10.5px]">
                {advancedFilterCount}
              </Badge>
            )}
          </Button>
        }
      >
        <div className="space-y-3.5">
          <div className="flex items-center justify-between gap-2 border-b border-[var(--border-soft)] pb-2">
            <span className="text-[13px] font-semibold text-[var(--fg)]">
              Bộ lọc nâng cao
            </span>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="text-xs font-medium text-[var(--primary)] hover:underline"
              >
                Xóa tất cả
              </button>
            )}
          </div>

          {perms.canManageTags && (
            <FormField id="filter-customer-tag" label="Nhãn khách hàng">
              <Select
                id="filter-customer-tag"
                size="sm"
                searchable="auto"
                ariaLabel="Nhãn khách hàng"
                value={tagId}
                options={tagOptions}
                onValueChange={(next) => {
                  changeAddress({ tag: next || undefined });
                }}
              />
            </FormField>
          )}

          <FormField
            id="filter-min-ltv"
            label="Chi tiêu tối thiểu (VND)"
            error={minLtvCheck.error ?? undefined}
          >
            <Input
              id="filter-min-ltv"
              size="sm"
              type="text"
              inputMode="numeric"
              invalid={Boolean(minLtvCheck.error)}
              value={minLtvInput}
              onChange={(event) => {
                setMinLtvInput(event.target.value);
              }}
              placeholder="VD: 1000000"
            />
          </FormField>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <FormField id="filter-delivered-after" label="Mua giao từ ngày">
              <DatePicker
                id="filter-delivered-after"
                size="sm"
                clearable
                max={lastDeliveredBefore || undefined}
                placeholder="Từ ngày"
                ariaLabel="Mua giao từ ngày"
                invalid={Boolean(dateRangeError)}
                value={lastDeliveredAfter}
                onValueChange={(next) => {
                  changeAddress({ deliveredFrom: next || undefined });
                }}
              />
            </FormField>

            <FormField id="filter-delivered-before" label="Mua giao đến ngày">
              <DatePicker
                id="filter-delivered-before"
                size="sm"
                clearable
                min={lastDeliveredAfter || undefined}
                align="end"
                placeholder="Đến ngày"
                ariaLabel="Mua giao đến ngày"
                invalid={Boolean(dateRangeError)}
                value={lastDeliveredBefore}
                onValueChange={(next) => {
                  changeAddress({ deliveredTo: next || undefined });
                }}
              />
            </FormField>
          </div>
          {dateRangeError && (
            <p role="alert" className="text-xs font-medium text-[var(--bad-fg)]">
              {dateRangeError}
            </p>
          )}

          <FormField id="filter-customer-sort" label="Sắp xếp">
            <Select
              id="filter-customer-sort"
              size="sm"
              searchable={false}
              ariaLabel="Sắp xếp"
              value={sort}
              options={SORT_OPTIONS}
              onValueChange={(next) => {
                changeAddress({ sort: next === "createdAt:desc" ? undefined : next });
              }}
            />
          </FormField>

          <div className="flex items-center justify-end gap-2 border-t border-[var(--border-soft)] pt-2.5">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setMoreFiltersOpen(false)}
            >
              Đóng
            </Button>
          </div>
        </div>
      </Popover>

      {hasActiveFilters && (
        <Button variant="ghost" size="sm" onClick={resetFilters}>
          <RotateCcw size={13} aria-hidden="true" />
          <span>Xóa lọc</span>
        </Button>
      )}
    </>
  );

  return (
    <section className="min-w-0 space-y-3" aria-label="Danh sách khách hàng">
      {(minLtvCheck.error || dateRangeError) && (
        <Alert tone="bad" role="alert" title="Bộ lọc chưa hợp lệ">
          {minLtvCheck.error && <p>{minLtvCheck.error}</p>}
          {dateRangeError && <p>{dateRangeError}</p>}
        </Alert>
      )}

      {perms.canManageTags && tagsQuery.isError && (
        <FormErrorBanner
          error={tagsQuery.error}
          onReload={() => void tagsQuery.refetch()}
          reloadLabel="Tải lại nhãn"
        />
      )}

      {hasActiveFilters && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-[var(--muted)]">
          <span>Đang lọc:</span>
          {group && (
            <Badge tone="primary" className="gap-1">
              <span>Nhóm: {customerGroupLabels[group]}</span>
              <button
                type="button"
                aria-label="Bỏ lọc nhóm khách"
                onClick={() => {
                  changeAddress({ group: undefined });
                }}
                className="rounded hover:bg-[var(--primary)]/15"
              >
                <X size={11} aria-hidden="true" />
              </button>
            </Badge>
          )}
          {contactStatus && (
            <Badge tone="primary" className="gap-1">
              <span>Trạng thái: {contactStatusLabels[contactStatus]}</span>
              <button
                type="button"
                aria-label="Bỏ lọc trạng thái liên hệ"
                onClick={() => {
                  changeAddress({ contactStatus: undefined });
                }}
                className="rounded hover:bg-[var(--primary)]/15"
              >
                <X size={11} aria-hidden="true" />
              </button>
            </Badge>
          )}
          {selectedTagName && (
            <Badge tone="primary" className="gap-1">
              <span>Nhãn: {selectedTagName}</span>
              <button
                type="button"
                aria-label="Bỏ lọc nhãn"
                onClick={() => {
                  changeAddress({ tag: undefined });
                }}
                className="rounded hover:bg-[var(--primary)]/15"
              >
                <X size={11} aria-hidden="true" />
              </button>
            </Badge>
          )}
          {minLtvInput.trim() && !minLtvCheck.error && (
            <Badge tone="primary" className="gap-1">
              <span>LTV ≥ {formatVnd(minLtvCheck.value ?? 0)}</span>
              <button
                type="button"
                aria-label="Bỏ lọc chi tiêu tối thiểu"
                onClick={() => {
                  setMinLtvInput("");
                }}
                className="rounded hover:bg-[var(--primary)]/15"
              >
                <X size={11} aria-hidden="true" />
              </button>
            </Badge>
          )}
          {(lastDeliveredAfter || lastDeliveredBefore) && !dateRangeError && (
            <Badge tone="primary" className="gap-1">
              <span>
                Mua giao: {lastDeliveredAfter || "…"} → {lastDeliveredBefore || "…"}
              </span>
              <button
                type="button"
                aria-label="Bỏ lọc ngày mua"
                onClick={() => {
                  changeAddress({ deliveredFrom: undefined, deliveredTo: undefined });
                }}
                className="rounded hover:bg-[var(--primary)]/15"
              >
                <X size={11} aria-hidden="true" />
              </button>
            </Badge>
          )}
          {sort !== "createdAt:desc" && (
            <Badge tone="neu">Sắp xếp: {customerSortLabels[sort]}</Badge>
          )}
        </div>
      )}

      <DataTable<CustomerSummary>
        caption="Danh sách khách hàng Trà Tâm Giao"
        data={customersQuery.data?.items ?? []}
        columns={columns}
        totalItems={Number(customersQuery.data?.totalItems ?? 0)}
        pagination={pagination}
        onPaginationChange={setPagination}
        loading={!hasFilterError && (searchPending || customersQuery.isPending)}
        fetching={!hasFilterError && customersQuery.isFetching && !customersQuery.isPending}
        searchLoading={searchPending || (customersQuery.isFetching && Boolean(term.text))}
        error={customersQuery.error}
        onRetry={() => void customersQuery.refetch()}
        onRefresh={() => void customersQuery.refetch()}
        getRowId={(row) => row.id}
        showRowNumbers={true}
        enableColumnVisibility={true}
        columnLabels={CUSTOMER_COLUMN_LABELS}
        searchValue={search}
        onSearchChange={setSearch}
        searchPlaceholder="Tên không dấu, Zalo, mã KH hoặc 3–10 số cuối SĐT…"
        searchLabel="Tìm kiếm khách hàng"
        toolbarFilters={toolbarFilters}
        getRowContextMenu={getRowContextMenu}
        itemUnitLabel="khách hàng"
        emptyMessage={
          hasActiveFilters
            ? "Không tìm thấy khách hàng nào khớp điều kiện lọc hiện tại."
            : "Chưa có khách hàng nào trong hệ thống."
        }
        renderMobileCard={(item, meta) => {
          const localPhone = toLocalPhone(item.phoneE164);
          return (
            <div className="min-w-0 space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <CopyableText
                      variant="inline-hover"
                      value={item.fullName}
                      label="tên khách hàng"
                      displayText={
                        <Link
                          href={`/customers/${item.id}`}
                          className="text-[14px] font-semibold text-[var(--fg)] hover:text-[var(--primary-hover)]"
                        >
                          {item.fullName}
                        </Link>
                      }
                    />
                    <CopyableText
                      variant="code-badge"
                      size="xs"
                      value={item.code}
                      label="mã khách hàng"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <CustomerGroupBadge group={item.customerGroup} isVip={item.isVip} />
                    <ContactStatusBadge status={item.contactStatus} />
                  </div>
                </div>

                {meta.openContextMenu && (
                  <RowContextMenuButton
                    ariaLabel={`Sao chép & thao tác cho ${item.fullName}`}
                    onOpen={meta.openContextMenu}
                  />
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                {localPhone ? (
                  <CopyableText
                    variant="code-badge"
                    size="xs"
                    tone="primary"
                    value={localPhone}
                    displayText={formatPhoneDisplay(item.phoneE164)}
                    label="số điện thoại"
                  />
                ) : (
                  <span className="text-[var(--muted)]">Chưa có SĐT</span>
                )}
                {item.zaloName && (
                  <CopyableText
                    variant="inline-hover"
                    size="xs"
                    value={item.zaloName}
                    label="tên Zalo"
                    displayText={<span>Zalo: {item.zaloName}</span>}
                  />
                )}
              </div>

              {item.tags.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {item.tags.map((tag) => (
                    <TagChip key={tag.id} tag={tag} />
                  ))}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-soft)] pt-2">
                <div className="min-w-0 text-xs tabular-nums">
                  <strong className="font-semibold text-[var(--fg)]">
                    {formatVnd(item.lifetimeValueVnd)}
                  </strong>
                  <span className="text-[var(--muted)]">
                    {" · "}
                    {formatInt(item.deliveredOrdersCount)} đơn · Mua gần nhất:{" "}
                    {formatVnDate(item.lastDeliveredAt)}
                  </span>
                </div>
                <Link
                  href={`/customers/${item.id}`}
                  className={buttonClassName({ variant: "outline", size: "sm" })}
                >
                  Hồ sơ 360°
                </Link>
              </div>
            </div>
          );
        }}
      />
    </section>
  );
}
