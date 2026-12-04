"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CustomersApi, type CustomerSummary } from "../../lib/customers-api";
import { ordersKey } from "../../lib/orders-api";
import { useAdmin } from "../providers";
import { useDebouncedTerm } from "./order-editor";
import { Field, OrderLoad } from "./order-ui";

export function CustomerLookup({ label, name, select }: { label: string; name: string; select: (item: CustomerSummary) => void }) {
  const { api } = useAdmin();
  const customers = useMemo(() => new CustomersApi(api), [api]);
  const [input, setInput] = useState("");
  const term = useDebouncedTerm(input);
  const searching = term === input.trim() && term.length > 0;
  const matches = useQuery({
    queryKey: [...ordersKey, "customer-search", term], enabled: searching,
    queryFn: ({ signal }) => customers.searchCustomers({ q: term, page: 1, pageSize: 10 }, signal)
  });
  const available = matches.data?.items.filter(item => item.contactStatus !== "erased") ?? [];
  return <>
    <Field label={label} name={name} autoComplete="off" type="search" maxLength={160} value={input}
      onChange={event => setInput(event.target.value)} onKeyDown={event => { if (event.key === "Enter") event.preventDefault(); }} />
    {searching && <OrderLoad pending={matches.isPending} error={matches.error} retry={() => void matches.refetch()}>
      {available.length ? <ul className="order-choice-list">{available.map(item => <li key={item.id}>
        <button type="button" className="button secondary" onClick={() => { select(item); setInput(""); }}>
          {item.fullName} · {item.phoneE164 ?? item.code}
        </button>
      </li>)}</ul> : <p>Không tìm thấy khách hàng phù hợp.</p>}
    </OrderLoad>}
  </>;
}
