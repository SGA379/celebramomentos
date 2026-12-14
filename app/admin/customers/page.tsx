"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AdminPageHeader, AdminShell } from "@/components/admin";
import { AdminModal, clickableRow, stopRowClick } from "@/components/admin-ui";
import { BrandLoader } from "@/components/loading";
import { StatusBadge, Toast } from "@/components/site";
import { LoadingButton } from "@/components/loading-button";

type Customer = {
  email: string; name: string; type: "GUEST" | "REGISTERED"; customerId: string | null;
  orders: number; spentCents: number; lastOrderAt: string | null; joinedAt: string | null;
  consent: "SUBSCRIBED" | "UNSUBSCRIBED" | null; consentedAt: string | null; unsubscribedAt: string | null;
};
type Summary = { total: number; guests: number; registered: number; subscribed: number };
type Page = { customers: Customer[]; total: number; page: number; pages: number; pageSize: number; summary: Summary };
type PersonOrder = { id: string; number: string; status: string; totalCents: number; createdAt: string; items: string[] };

const initials = (name: string, email: string) => (name || email).trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase() || "").join("") || "?";
const day = (value: string | null) => (value && !Number.isNaN(Date.parse(value)) ? new Date(value).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : "—");
const euros = (cents: number) => new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR" }).format(cents / 100);
const consentLabel = { SUBSCRIBED: "Subscribed", UNSUBSCRIBED: "Unsubscribed" } as const;

const selectClass = "rounded-full border border-[#e4e7ee] bg-white px-4 py-2.5 text-xs font-bold outline-none transition focus:border-[#182443]";

export default function AdminCustomersPage() {
  const [data, setData] = useState<Page | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [type, setType] = useState("all");
  const [consent, setConsent] = useState("all");
  const [page, setPage] = useState(1);
  // The ticked rows (by email), kept while moving between pages.
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<Customer | null>(null);
  const [toast, setToast] = useState("");

  // The search box is applied half a second after typing stops.
  useEffect(() => { const timer = setTimeout(() => { setQuery(search.trim()); setPage(1); }, 400); return () => clearTimeout(timer); }, [search]);

  const request = useRef(0);
  const load = useCallback(async () => {
    const id = ++request.current;
    setLoading(true);
    setLoadFailed(false);
    try {
      const params = new URLSearchParams({ page: String(page), pageSize: "25" });
      if (query) params.set("search", query);
      if (type !== "all") params.set("type", type);
      if (consent !== "all") params.set("consent", consent);
      const response = await fetch(`/api/admin/customers?${params}`, { cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Unable to load customers");
      if (id === request.current) setData(body);
    } catch (reason) {
      if (id === request.current) { setLoadFailed(true); setToast(reason instanceof Error ? reason.message : "Unable to load customers"); }
    } finally {
      if (id === request.current) setLoading(false);
    }
  }, [page, query, type, consent]);
  useEffect(() => { void load(); }, [load]);

  const rows = useMemo(() => data?.customers ?? [], [data]);
  const eligibleOnPage = useMemo(() => rows.filter((row) => row.consent === "SUBSCRIBED"), [rows]);
  const allTicked = eligibleOnPage.length > 0 && eligibleOnPage.every((row) => selected.has(row.email));
  const toggle = (email: string) => setSelected((current) => { const next = new Set(current); if (next.has(email)) next.delete(email); else next.add(email); return next; });
  const toggleAll = () => setSelected((current) => { const next = new Set(current); for (const row of eligibleOnPage) { if (allTicked) next.delete(row.email); else next.add(row.email); } return next; });

  // Downloads the CSV of eligible (subscribed) customers: the ticked ones, or every eligible match of the filters.
  const exportCsv = async (onlySelected: boolean) => {
    const response = await fetch("/api/admin/customers/export", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...(onlySelected ? { emails: Array.from(selected) } : { search: query || undefined, type: type === "all" ? undefined : type }) }) });
    if (!response.ok) { const body = await response.json().catch(() => ({})); throw new Error(body.error || "Unable to export"); }
    const count = response.headers.get("X-Exported-Count") || "0";
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement("a");
    link.href = url;
    link.download = `marketing-contacts-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    setToast(`${count} subscribed ${count === "1" ? "contact" : "contacts"} exported`);
  };

  const remove = async (customer: Customer) => {
    if (!customer.customerId || !window.confirm(`Delete customer ${customer.name || customer.email}?`)) return;
    const response = await fetch(`/api/admin/customers?id=${customer.customerId}`, { method: "DELETE" });
    if (!response.ok) { const body = await response.json().catch(() => ({})); setToast(body.error || "Unable to delete customer"); return; }
    setToast("Customer deleted");
    await load();
  };

  const filtering = Boolean(query || type !== "all" || consent !== "all");
  const summary = data?.summary;

  return <AdminShell>
    <AdminPageHeader eyebrow="RELATIONSHIPS" title="Customers" body="Everyone who has bought, with or without an account. Promotional emails go only to customers who agreed to them." action={<input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search name or email" aria-label="Search customers" className="w-full rounded-full border border-[#e4e7ee] bg-white px-4 py-2.5 text-xs outline-none transition focus:border-[#182443] md:w-64" />} />

    {summary && <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
      {([["All customers", summary.total], ["Guests", summary.guests], ["Registered", summary.registered], ["Subscribed to offers", summary.subscribed]] as const).map(([label, value]) => <div key={label} className="rounded-2xl border border-[#e4e7ee] bg-white px-4 py-3"><p className="text-[10px] font-black uppercase tracking-[.14em] text-[#9297a4]">{label}</p><p className="mt-1 text-xl font-black">{value}</p></div>)}
    </div>}

    <section className="mt-6 overflow-hidden rounded-2xl border border-[#e4e7ee] bg-white">
      <div className="flex flex-col gap-3 border-b border-[#e4e7ee] p-5 lg:flex-row lg:items-center lg:justify-between">
        <div className="text-sm font-black">{data && !loadFailed ? `${data.total} ${data.total === 1 ? "customer" : "customers"}${filtering ? " match" : ""}` : "Customers"}</div>
        <div className="flex flex-wrap items-center gap-2">
          <select aria-label="Customer type" value={type} onChange={(event) => { setType(event.target.value); setPage(1); }} className={selectClass}><option value="all">All types</option><option value="guest">Guests</option><option value="registered">Registered</option></select>
          <select aria-label="Marketing consent" value={consent} onChange={(event) => { setConsent(event.target.value); setPage(1); }} className={selectClass}><option value="all">Any consent</option><option value="subscribed">Subscribed</option><option value="unsubscribed">Unsubscribed</option><option value="none">No consent</option></select>
          <LoadingButton onClick={() => exportCsv(true)} disabled={selected.size === 0} loadingLabel="Exporting…" errorMessage="Unable to export the CSV. Try again." className="rounded-full border border-[#dfd3cc] px-4 py-2.5 text-xs font-black text-[#182443] transition hover:border-[#182443] disabled:cursor-not-allowed disabled:opacity-40">Export selected ({selected.size})</LoadingButton>
          <LoadingButton onClick={() => exportCsv(false)} loadingLabel="Exporting…" errorMessage="Unable to export the CSV. Try again." className="rounded-full bg-[#182443] px-4 py-2.5 text-xs font-black text-white transition hover:bg-[#233461] disabled:opacity-60">Export all subscribed</LoadingButton>
        </div>
      </div>
      <p className="border-b border-[#eef0f4] bg-[#fafbfc] px-5 py-2.5 text-[11px] font-bold text-[#737b90]">Only customers who ticked “I want promotional emails” can be selected or exported. Each exported row includes that person’s own unsubscribe link.</p>

      {loading && !data ? <BrandLoader compact label="Loading customers…" />
        : loadFailed && !data ? <div role="alert" className="p-12 text-center"><p className="font-black text-[#c94758]">Unable to load customers</p><button type="button" onClick={() => void load()} className="mt-3 rounded-full border border-[#dfd3cc] px-4 py-2 text-xs font-black">Retry</button></div>
        : rows.length === 0 ? <p className="p-12 text-center text-sm font-black text-[#737b90]">{filtering ? "No customers match these filters" : "No customers yet"}</p>
        : <div className={`overflow-x-auto transition-opacity ${loading ? "opacity-60" : ""}`}><table className="w-full min-w-[960px] text-left">
          <thead><tr className="border-b border-[#e4e7ee] bg-[#fafbfc] text-[10px] uppercase tracking-[.14em] text-[#9297a4]">
            <th className="w-10 px-5 py-3"><input type="checkbox" aria-label="Select all subscribed customers on this page" checked={allTicked} disabled={eligibleOnPage.length === 0} onChange={toggleAll} className="h-4 w-4 accent-[#ee5264] disabled:opacity-30" /></th>
            <th className="px-3 py-3">Customer</th><th className="px-3 py-3">Type</th><th className="px-3 py-3">Orders</th><th className="px-3 py-3">Total spent</th><th className="px-3 py-3">Last order</th><th className="px-3 py-3">Marketing</th><th className="px-5 py-3 text-right">Actions</th>
          </tr></thead>
          <tbody>{rows.map((customer) => <tr key={customer.email} {...clickableRow(() => setOpen(customer))} className="cursor-pointer border-b border-[#eef0f4] text-sm transition hover:bg-[#fafbfc]">
            <td className="px-5 py-4" {...stopRowClick}><input type="checkbox" aria-label={`Select ${customer.email}`} checked={selected.has(customer.email)} disabled={customer.consent !== "SUBSCRIBED"} onChange={() => toggle(customer.email)} className="h-4 w-4 accent-[#ee5264] disabled:opacity-30" /></td>
            <td className="px-3 py-4"><div className="flex items-center gap-3">
              <span aria-hidden="true" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#182443] text-xs font-black text-[#f6c667]">{initials(customer.name, customer.email)}</span>
              <span className="min-w-0"><span className="block truncate font-black">{customer.name || "—"}</span><span className="block truncate text-xs text-[#737b90]">{customer.email}</span></span>
            </div></td>
            <td className="whitespace-nowrap px-3 py-4"><StatusBadge tone={customer.type === "GUEST" ? "amber" : "green"}>{customer.type === "GUEST" ? "Guest" : "Registered"}</StatusBadge></td>
            <td className="px-3 py-4"><span className={`inline-flex min-w-[2rem] justify-center rounded-full px-2.5 py-1 text-xs font-black ${customer.orders > 0 ? "bg-[#fff0e8] text-[#c94758]" : "bg-[#eef0f4] text-[#9297a4]"}`}>{customer.orders}</span></td>
            <td className="whitespace-nowrap px-3 py-4 text-xs font-black">{euros(customer.spentCents)}</td>
            <td className="whitespace-nowrap px-3 py-4 text-xs text-[#59627b]">{day(customer.lastOrderAt)}</td>
            <td className="whitespace-nowrap px-3 py-4">{customer.consent ? <StatusBadge tone={customer.consent === "SUBSCRIBED" ? "green" : "slate"}>{consentLabel[customer.consent]}</StatusBadge> : <StatusBadge tone="slate">No consent</StatusBadge>}</td>
            <td className="px-5 py-4" {...stopRowClick}><div className="flex justify-end gap-2">
              <button type="button" onClick={() => setOpen(customer)} className="whitespace-nowrap rounded-full border border-[#dfd3cc] px-3.5 py-1.5 text-xs font-black text-[#182443] transition hover:border-[#182443]">Orders</button>
              {customer.customerId && <LoadingButton onClick={() => remove(customer)} loadingLabel="Deleting…" className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-[#f3c6c2] px-3.5 py-1.5 text-xs font-black text-[#c94758] transition hover:bg-[#fff0e8] disabled:cursor-wait disabled:opacity-60">Delete</LoadingButton>}
            </div></td>
          </tr>)}</tbody>
        </table></div>}

      {data && data.pages > 1 && <div className="flex items-center justify-between gap-3 border-t border-[#e4e7ee] px-5 py-3 text-xs font-bold text-[#59627b]">
        <span>Page {data.page} of {data.pages}</span>
        <span className="flex gap-2">
          <button type="button" disabled={data.page <= 1 || loading} onClick={() => setPage(data.page - 1)} className="rounded-full border border-[#dfd3cc] px-4 py-2 font-black text-[#182443] disabled:opacity-40">Previous</button>
          <button type="button" disabled={data.page >= data.pages || loading} onClick={() => setPage(data.page + 1)} className="rounded-full border border-[#dfd3cc] px-4 py-2 font-black text-[#182443] disabled:opacity-40">Next</button>
        </span>
      </div>}
    </section>
    {open && <CustomerOrders customer={open} onClose={() => setOpen(null)} />}
    {toast && <Toast message={toast} onClose={() => setToast("")} />}
  </AdminShell>;
}

function CustomerOrders({ customer, onClose }: { customer: Customer; onClose: () => void }) {
  const [orders, setOrders] = useState<PersonOrder[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    fetch(`/api/admin/customers/orders?email=${encodeURIComponent(customer.email)}`, { cache: "no-store" })
      .then(async (response) => { const body = await response.json(); if (!response.ok) throw new Error(); if (active) setOrders(body.orders); })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [customer.email]);

  return <AdminModal eyebrow={customer.type === "GUEST" ? "GUEST CUSTOMER" : "REGISTERED CUSTOMER"} title={customer.name || customer.email} subtitle={customer.name ? customer.email : undefined} onClose={onClose}>
    <dl className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
      <div className="rounded-xl bg-[#fafbfc] p-3"><dt className="font-black uppercase tracking-[.12em] text-[#9297a4]">Orders</dt><dd className="mt-1 text-base font-black">{customer.orders}</dd></div>
      <div className="rounded-xl bg-[#fafbfc] p-3"><dt className="font-black uppercase tracking-[.12em] text-[#9297a4]">Total spent</dt><dd className="mt-1 text-base font-black">{euros(customer.spentCents)}</dd></div>
      <div className="rounded-xl bg-[#fafbfc] p-3"><dt className="font-black uppercase tracking-[.12em] text-[#9297a4]">Last order</dt><dd className="mt-1 text-base font-black">{day(customer.lastOrderAt)}</dd></div>
      <div className="rounded-xl bg-[#fafbfc] p-3"><dt className="font-black uppercase tracking-[.12em] text-[#9297a4]">Marketing</dt><dd className="mt-1 text-base font-black">{customer.consent ? consentLabel[customer.consent] : "No consent"}</dd><dd className="mt-0.5 text-[10px] text-[#737b90]">{customer.consent === "SUBSCRIBED" ? `since ${day(customer.consentedAt)}` : customer.consent === "UNSUBSCRIBED" ? `since ${day(customer.unsubscribedAt)}` : "never agreed"}</dd></div>
    </dl>
    <h3 className="mt-6 text-sm font-black">Order history</h3>
    {failed ? <p role="alert" className="mt-3 text-sm font-bold text-[#c94758]">Unable to load the orders.</p>
      : !orders ? <BrandLoader compact label="Loading orders…" />
      : orders.length === 0 ? <p className="mt-3 text-sm text-[#737b90]">No orders yet.</p>
      : <ul className="mt-3 divide-y divide-[#eef0f4] rounded-2xl border border-[#e4e7ee]">{orders.map((order) => <li key={order.id} className="flex flex-col gap-1 px-4 py-3 text-sm sm:flex-row sm:items-start sm:justify-between">
          <span className="min-w-0"><span className="block font-black">{order.number}</span><span className="block text-xs text-[#737b90]">{order.items.join(" · ")}</span></span>
          <span className="shrink-0 text-xs sm:text-right"><span className="block font-black">{euros(order.totalCents)}</span><span className="block text-[#737b90]">{order.status} · {day(order.createdAt)}</span></span>
        </li>)}</ul>}
  </AdminModal>;
}
