"use client";

import { useId, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Search, UserCheck, X } from "lucide-react";
import { CustomersApi, type CustomerSummary } from "../../lib/customers-api";
import { ordersKey } from "../../lib/orders-api";
import { useAdmin } from "../providers";
import { FormField, Input } from "../ui/index";
import { useDebouncedTerm } from "./order-editor";
import { OrderLoad } from "./order-ui";

export function CustomerLookup({
  label,
  name,
  select
}: {
  label: string;
  name: string;
  select: (item: CustomerSummary) => void;
}) {
  const id = useId();
  const { api } = useAdmin();
  const customers = useMemo(() => new CustomersApi(api), [api]);
  const [input, setInput] = useState("");
  const term = useDebouncedTerm(input);
  const searching = term === input.trim() && term.length > 0;

  const matches = useQuery({
    queryKey: [...ordersKey, "customer-search", term],
    enabled: searching,
    staleTime: 15_000,
    refetchOnWindowFocus: false,
    queryFn: ({ signal }) =>
      customers.searchCustomers({ q: term, page: 1, pageSize: 10 }, signal)
  });

  const available =
    matches.data?.items.filter(item => item.contactStatus !== "erased") ?? [];

  return (
    <div className="min-w-0 space-y-2">
      <FormField id={id} label={label}>
        <Input
          id={id}
          name={name}
          type="search"
          autoComplete="off"
          maxLength={160}
          placeholder="Nhập tên hoặc số điện thoại khách hàng…"
          value={input}
          leadingIcon={<Search size={14} aria-hidden="true" />}
          trailingAddon={
            input ? (
              <button
                type="button"
                aria-label="Xóa từ khóa tìm khách"
                onClick={() => setInput("")}
                className="inline-flex h-5 w-5 items-center justify-center rounded-full text-[var(--muted)] hover:bg-[var(--accent)] hover:text-[var(--fg)]"
              >
                <X size={13} aria-hidden="true" />
              </button>
            ) : undefined
          }
          onChange={event => setInput(event.target.value)}
          onKeyDown={event => {
            if (event.key === "Enter") event.preventDefault();
          }}
        />
      </FormField>

      {searching && (
        <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--canvas)] p-2">
          <OrderLoad
            pending={matches.isPending}
            error={matches.error}
            retry={() => void matches.refetch()}
            loadingLabel="Đang tìm khách hàng…"
          >
            {available.length > 0 ? (
              <ul className="max-h-56 space-y-1 overflow-y-auto" role="list">
                {available.map(item => (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => {
                        select(item);
                        setInput("");
                      }}
                      className="flex w-full min-w-0 items-center justify-between gap-2 rounded-[var(--radius-sm)] border border-transparent bg-[var(--bg)] px-3 py-2 text-left text-[13px] transition-colors hover:border-[var(--primary-border)] hover:bg-[var(--primary-soft)]/60"
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <UserCheck
                          size={14}
                          aria-hidden="true"
                          className="shrink-0 text-[var(--primary)]"
                        />
                        <span className="truncate font-medium text-[var(--fg)]">
                          {item.fullName} · {item.phoneE164 ?? item.code}
                        </span>
                      </span>
                      <span className="shrink-0 text-[11.5px] font-medium text-[var(--primary)]">
                        Chọn
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="px-2 py-3 text-center text-[12.5px] text-[var(--muted)]">
                Không tìm thấy khách hàng phù hợp.
              </p>
            )}
          </OrderLoad>
        </div>
      )}
    </div>
  );
}
