"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AdminPageHeader, AdminShell } from "@/components/admin";
import { Spinner, StatusBadge, Toast } from "@/components/site";
import { LoadingButton } from "@/components/loading-button";
import { blankDiscountForm, changeDiscountType, describeDiscount, discountPreview, discountStatus, discountToForm, euros, expiryLabel, usageCount, validateDiscountForm, type AdminDiscount, type DiscountForm, type DiscountFormErrors, type DiscountKind } from "@/lib/discount-form";

type Notice = { message: string; tone: "success" | "error" };

async function api(path: string, init?: RequestInit) {
  const response = await fetch(path, { cache: "no-store", ...init, headers: init?.body ? { "Content-Type": "application/json" } : undefined });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(body.error || "Something went wrong. Please try again"), { status: response.status });
  return body;
}
const messageFrom = (reason: unknown) => (reason instanceof Error && reason.message !== "Failed to fetch" ? reason.message : "Unable to reach the server. Check your connection and try again");
const statusTone = (status: string) => (status === "Active" ? "green" : "slate");

export default function AdminDiscountsPage() {
  const [discounts, setDiscounts] = useState<AdminDiscount[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [view, setView] = useState<"current" | "deleted">("current");
  // null: closed. { discount: null }: creating. Otherwise editing that code.
  const [editing, setEditing] = useState<{ discount: AdminDiscount | null } | null>(null);
  const [deleting, setDeleting] = useState<AdminDiscount | null>(null);
  const [toast, setToast] = useState<Notice | null>(null);

  const load = useCallback(async () => {
    try {
      setDiscounts((await api("/api/admin/discounts")).discounts || []);
      setLoadError("");
    } catch (reason) {
      setLoadError(messageFrom(reason));
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const closeToast = useCallback(() => setToast(null), []);
  // The list changes at once, then is read again from the server.
  const replace = (next: AdminDiscount) => setDiscounts((list) => (list?.some((item) => item.id === next.id) ? list.map((item) => (item.id === next.id ? next : item)) : [next, ...(list || [])]));

  const change = async (discount: AdminDiscount, query: string, body: Record<string, unknown>, success: string) => {
    try {
      replace((await api(`/api/admin/discounts?id=${discount.id}${query}`, { method: "PATCH", body: JSON.stringify(body) })).discount);
      setToast({ message: success, tone: "success" });
    } catch (reason) {
      setToast({ message: messageFrom(reason), tone: "error" });
    }
    await load();
  };

  const current = (discounts || []).filter((discount) => !discount.archivedAt);
  const deleted = (discounts || []).filter((discount) => discount.archivedAt);
  const rows = view === "current" ? current : deleted;

  const actions = (discount: AdminDiscount) => discount.archivedAt
    ? <LoadingButton onClick={() => change(discount, "&action=restore", {}, `${discount.code} restored. It stays disabled until you enable it`)} loadingLabel="Restoring…" className="rounded-full border border-[#dfd3cc] px-3.5 py-1.5 text-xs font-black text-[#182443] hover:border-[#182443]">Restore</LoadingButton>
    : <>
      <button type="button" onClick={() => setEditing({ discount })} aria-label={`Edit ${discount.code}`} className="rounded-full border border-[#dfd3cc] px-3.5 py-1.5 text-xs font-black text-[#182443] hover:border-[#182443]">Edit</button>
      <LoadingButton onClick={() => change(discount, "", { active: !discount.active }, discount.active ? `${discount.code} disabled: customers can no longer use it` : `${discount.code} enabled`)} loadingLabel={discount.active ? "Disabling…" : "Enabling…"} className="rounded-full border border-[#dfd3cc] px-3.5 py-1.5 text-xs font-black text-[#59627b] hover:border-[#182443]">{discount.active ? "Disable" : "Enable"}</LoadingButton>
      <button type="button" onClick={() => setDeleting(discount)} aria-label={`Delete ${discount.code}`} className="rounded-full border border-[#f3c6c2] px-3.5 py-1.5 text-xs font-black text-[#c94758] hover:bg-[#fff0e8]">Delete</button>
    </>;
  const status = (discount: AdminDiscount) => (discount.archivedAt ? <StatusBadge tone="rose">Deleted</StatusBadge> : <StatusBadge tone={statusTone(discountStatus(discount))}>{discountStatus(discount)}</StatusBadge>);
  const value = (discount: AdminDiscount) => <><span className="block font-black">{describeDiscount(discount)}</span><span className="block text-[10px] font-black uppercase tracking-[.12em] text-[#9297a4]">{discount.percentage ? "Percentage" : "Fixed amount"}</span></>;
  const uses = (discount: AdminDiscount) => `${discount.usedCount} / ${discount.maxUses ?? "∞"}`;

  return <AdminShell>
    <AdminPageHeader eyebrow="PROMOTIONS" title="Discount codes" body="Only the codes listed here can be used at checkout. The server checks each code (active, not expired, minimum order, usage limit) and calculates the discount." action={<button type="button" onClick={() => setEditing({ discount: null })} className="rounded-full bg-[#ee5264] px-4 py-3 text-xs font-black text-white">+ Create code</button>} />

    <div className="mt-8 flex flex-wrap gap-2" role="tablist" aria-label="Discount code lists">
      {([["current", "Codes", current.length], ["deleted", "Deleted codes", deleted.length]] as const).map(([id, label, count]) => <button key={id} type="button" role="tab" aria-selected={view === id} onClick={() => setView(id)} className={`rounded-full border px-4 py-2 text-xs font-black ${view === id ? "border-[#182443] bg-[#182443] text-white" : "border-[#e4e7ee] bg-white text-[#59627b]"}`}>{label} {discounts ? count : ""}</button>)}
    </div>
    {view === "deleted" && <p className="mt-3 text-xs text-[#737b90]">Codes you deleted that past orders had used. Customers cannot use them; they are kept so those orders stay complete.</p>}

    <section className="mt-4 overflow-hidden rounded-2xl border border-[#e4e7ee] bg-white">
      {loadError ? <div role="alert" className="flex flex-col items-start gap-3 p-6 text-sm font-bold text-[#c94758] sm:flex-row sm:items-center sm:justify-between"><span>{loadError}</span><button type="button" onClick={() => void load()} className="rounded-full border border-[#dfd3cc] px-4 py-2 text-xs font-black text-[#182443]">Retry</button></div>
        : !discounts ? <p className="flex items-center justify-center gap-2 p-10 text-sm font-black text-[#737b90]"><Spinner size={16} /> Loading discount codes…</p>
        : !rows.length ? <p className="p-10 text-center text-sm font-black text-[#737b90]">{view === "current" ? "No discount codes yet. Create the first one." : "No deleted codes."}</p>
        : <>
          <div className="hidden overflow-x-auto md:block"><table className="w-full text-left">
            <thead><tr className="border-b border-[#e4e7ee] bg-[#fafbfc] text-[10px] uppercase tracking-[.14em] text-[#9297a4]"><th className="px-5 py-3">Code</th><th className="px-4 py-3">Discount</th><th className="px-4 py-3">Min. order</th><th className="px-4 py-3">Expires</th><th className="px-4 py-3">Used / limit</th><th className="px-4 py-3">Status</th><th className="px-5 py-3 text-right">Actions</th></tr></thead>
            <tbody>{rows.map((discount) => <tr key={discount.id} className="border-b border-[#eef0f4] text-sm last:border-0">
              <td className="break-all px-5 py-4 font-black">{discount.code}</td><td className="whitespace-nowrap px-4 py-4">{value(discount)}</td><td className="whitespace-nowrap px-4 py-4 text-[#737b90]">{discount.minOrderCents ? euros(discount.minOrderCents) : "—"}</td><td className="whitespace-nowrap px-4 py-4 text-[#737b90]">{expiryLabel(discount.expiresAt)}</td><td className="whitespace-nowrap px-4 py-4">{uses(discount)}</td><td className="px-4 py-4">{status(discount)}</td>
              <td className="px-5 py-4"><div className="flex flex-wrap items-center justify-end gap-2">{actions(discount)}</div></td>
            </tr>)}</tbody>
          </table></div>
          <ul className="divide-y divide-[#eef0f4] md:hidden">{rows.map((discount) => <li key={discount.id} className="p-4">
            <div className="flex items-start justify-between gap-3"><p className="break-all text-sm font-black">{discount.code}</p>{status(discount)}</div>
            <div className="mt-2 text-sm">{value(discount)}</div>
            <dl className="mt-3 grid grid-cols-3 gap-2 text-xs">{[["Min. order", discount.minOrderCents ? euros(discount.minOrderCents) : "—"], ["Expires", expiryLabel(discount.expiresAt)], ["Used / limit", uses(discount)]].map(([term, text]) => <div key={term}><dt className="font-black text-[#9297a4]">{term}</dt><dd className="mt-0.5">{text}</dd></div>)}</dl>
            <div className="mt-4 flex flex-wrap gap-2">{actions(discount)}</div>
          </li>)}</ul>
        </>}
    </section>

    {editing && <DiscountDrawer key={editing.discount?.id ?? "new"} discount={editing.discount} onClose={() => setEditing(null)} onSaved={(saved) => { const created = !editing.discount; replace(saved); setEditing(null); setView("current"); setToast({ message: created ? `${saved.code} created` : `${saved.code} saved`, tone: "success" }); void load(); }} />}
    {deleting && <DeleteDialog discount={deleting} onClose={() => setDeleting(null)} onGone={() => { setDeleting(null); setToast({ message: `${deleting.code} was already deleted`, tone: "error" }); void load(); }} onDeleted={(result) => {
      setDiscounts((list) => (list || []).flatMap((item) => (item.id !== deleting.id ? [item] : result === "archived" ? [{ ...item, active: false, archivedAt: new Date().toISOString() }] : [])));
      setDeleting(null);
      setToast({ message: result === "archived" ? `${deleting.code} deleted. Past orders used it, so it is kept under “Deleted codes”` : `${deleting.code} deleted`, tone: "success" });
      void load();
    }} />}
    {toast && <Toast message={toast.message} tone={toast.tone} onClose={closeToast} />}
  </AdminShell>;
}

// Escape closes a dialog unless it is saving.
function useEscape(onClose: () => void, disabled: boolean) {
  useEffect(() => {
    const listener = (event: KeyboardEvent) => { if (event.key === "Escape" && !disabled) onClose(); };
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, [onClose, disabled]);
}

function DiscountDrawer({ discount, onClose, onSaved }: { discount: AdminDiscount | null; onClose: () => void; onSaved: (saved: AdminDiscount) => void }) {
  const [form, setForm] = useState<DiscountForm>(() => (discount ? discountToForm(discount) : blankDiscountForm()));
  const [errors, setErrors] = useState<DiscountFormErrors>({});
  const [problem, setProblem] = useState("");
  const [saving, setSaving] = useState(false);
  const lock = useRef(false);
  useEscape(onClose, saving);
  const set = <Key extends keyof DiscountForm>(key: Key, next: DiscountForm[Key]) => { setForm((state) => ({ ...state, [key]: next })); setErrors((state) => ({ ...state, [key]: undefined })); setProblem(""); };

  const chooseType = (kind: DiscountKind) => { setForm((state) => changeDiscountType(state, kind)); setErrors((state) => ({ ...state, value: undefined })); setProblem(""); };

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (lock.current) return;
    const result = validateDiscountForm(form, discount);
    setErrors(result.errors);
    if (!result.payload) return;
    lock.current = true;
    setSaving(true);
    try {
      const body = await api(discount ? `/api/admin/discounts?id=${discount.id}` : "/api/admin/discounts", { method: discount ? "PATCH" : "POST", body: JSON.stringify(result.payload) });
      onSaved(body.discount);
    } catch (reason) {
      setProblem(messageFrom(reason));
    } finally {
      lock.current = false;
      setSaving(false);
    }
  };

  const field = (key: keyof DiscountFormErrors) => ({ "aria-invalid": Boolean(errors[key]), "aria-describedby": errors[key] ? `discount-${key}-error` : undefined });
  const error = (key: keyof DiscountFormErrors) => errors[key] && <span id={`discount-${key}-error`} role="alert" className="mt-1.5 block text-xs font-bold text-[#c94758]">{errors[key]}</span>;
  const preview = discountPreview(form);
  const used = discount ? usageCount(discount) : 0;

  return <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-labelledby="discount-form-title">
    <button type="button" className="absolute inset-0 bg-[#182443]/25" onClick={() => { if (!saving) onClose(); }} aria-label="Close" />
    <form onSubmit={save} noValidate className="absolute bottom-0 right-0 top-0 w-full max-w-[430px] overflow-y-auto bg-white p-6 shadow-2xl sm:p-8">
      <button type="button" onClick={onClose} disabled={saving} className="float-right text-xs font-black text-[#737b90] disabled:opacity-50">Close</button>
      <p className="pt-8 text-[10px] font-black tracking-widest text-[#ee5264]">{discount ? "EDIT PROMOTION" : "NEW PROMOTION"}</p>
      <h2 id="discount-form-title" className="mt-2 break-all text-2xl font-black">{discount ? `Edit ${discount.code}` : "Create discount"}</h2>
      {used > 0 && <p className="mt-3 rounded-xl bg-[#fff4d7] p-3 text-xs font-bold text-[#896816]">Used by {used} {used === 1 ? "order" : "orders"}. Changes apply to new orders only; past orders keep the discount they received.</p>}

      <label className="mt-6 block text-sm font-black">Code<input autoFocus value={form.code} onChange={(event) => set("code", event.target.value)} autoCapitalize="characters" autoComplete="off" maxLength={40} className="field uppercase" {...field("code")} />{error("code")}</label>

      <fieldset className="mt-4"><legend className="text-sm font-black">Type</legend>
        <div className="mt-2 grid grid-cols-2 gap-2">{([["percentage", "Percentage (%)"], ["fixed", "Fixed amount (€)"]] as [DiscountKind, string][]).map(([kind, label]) => <label key={kind} className={`flex cursor-pointer items-center justify-center gap-2 rounded-xl border px-3 py-3 text-xs font-black ${form.type === kind ? "border-[#182443] bg-[#182443] text-white" : "border-[#e4e7ee] text-[#59627b]"}`}><input type="radio" name="discount-type" value={kind} checked={form.type === kind} onChange={() => chooseType(kind)} className="sr-only" />{label}</label>)}</div>
      </fieldset>

      <label className="mt-4 block text-sm font-black">{form.type === "percentage" ? "Percentage off" : "Amount off"}
        <span className="relative block"><input value={form.value} onChange={(event) => set("value", event.target.value)} inputMode={form.type === "percentage" ? "numeric" : "decimal"} placeholder={form.type === "percentage" ? "10" : "10.00"} autoComplete="off" className="field pr-10" {...field("value")} /><span aria-hidden="true" className="pointer-events-none absolute right-4 top-1/2 mt-1 -translate-y-1/2 text-sm font-black text-[#737b90]">{form.type === "percentage" ? "%" : "€"}</span></span>
        {error("value")}
      </label>
      {preview && <p aria-live="polite" className="mt-2 rounded-xl bg-[#e8f5ed] p-3 text-xs font-bold text-[#24714b]">{preview}</p>}
      <p className="mt-2 text-[11px] leading-5 text-[#9297a4]">A percentage applies to products and delivery. A fixed amount applies to products only.</p>

      <label className="mt-4 block text-sm font-black">Expiration date (optional)<input type="date" value={form.expires} onChange={(event) => set("expires", event.target.value)} className="field" {...field("expires")} />{error("expires")}</label>
      <label className="mt-4 block text-sm font-black">Usage limit (optional)<input value={form.maxUses} onChange={(event) => set("maxUses", event.target.value)} inputMode="numeric" placeholder="Unlimited" className="field" {...field("maxUses")} />{error("maxUses")}{discount && <span className="mt-1 block text-[11px] font-bold text-[#9297a4]">Paid uses so far: {discount.usedCount}</span>}</label>
      <label className="mt-4 block text-sm font-black">Minimum order in € (optional)<input value={form.minOrder} onChange={(event) => set("minOrder", event.target.value)} inputMode="decimal" placeholder="None" className="field" {...field("minOrder")} />{error("minOrder")}</label>
      <label className="mt-5 flex items-center gap-3 text-sm font-black"><input type="checkbox" checked={form.active} onChange={(event) => set("active", event.target.checked)} className="h-4 w-4 accent-[#ee5264]" />Active (customers can use it)</label>

      {problem && <p role="alert" className="mt-5 rounded-xl bg-[#fff0e8] p-3 text-xs font-bold text-[#c94758]">{problem}</p>}
      <LoadingButton type="submit" loading={saving} loadingLabel={discount ? "Saving…" : "Creating…"} className="mt-6 w-full rounded-full bg-[#ee5264] px-5 py-3.5 text-sm font-black text-white">{discount ? "Save changes" : "Create code"}</LoadingButton>
    </form>
  </div>;
}

function DeleteDialog({ discount, onClose, onDeleted, onGone }: { discount: AdminDiscount; onClose: () => void; onDeleted: (result: "deleted" | "archived") => void; onGone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const lock = useRef(false);
  useEscape(onClose, busy);
  const used = usageCount(discount);

  const confirm = async () => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setProblem("");
    try {
      onDeleted((await api(`/api/admin/discounts?id=${discount.id}`, { method: "DELETE" })).result);
    } catch (reason) {
      if ((reason as { status?: number }).status === 404) onGone();
      else setProblem(messageFrom(reason));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };

  return <div className="fixed inset-0 z-[60] flex items-center justify-center p-4" role="alertdialog" aria-modal="true" aria-labelledby="discount-delete-title" aria-describedby="discount-delete-text">
    <button type="button" className="absolute inset-0 bg-[#182443]/40" onClick={() => { if (!busy) onClose(); }} aria-label="Close" />
    <div className="relative max-h-full w-full max-w-[420px] overflow-y-auto rounded-3xl bg-white p-6 shadow-2xl sm:p-7">
      <h2 id="discount-delete-title" className="break-all text-xl font-black">Delete {discount.code}?</h2>
      <p className="mt-2 text-sm font-bold text-[#59627b]">{describeDiscount(discount)} · used by {used} {used === 1 ? "order" : "orders"}</p>
      <p id="discount-delete-text" className="mt-4 text-sm leading-6 text-[#737b90]">{used > 0
        ? "Past orders used this code, so it will be disabled and moved to “Deleted codes”. Those orders keep their discount and totals."
        : "No order has used this code. It will be permanently deleted. This cannot be undone."}</p>
      {problem && <p role="alert" className="mt-4 rounded-xl bg-[#fff0e8] p-3 text-xs font-bold text-[#c94758]">{problem}</p>}
      <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <button type="button" autoFocus onClick={onClose} disabled={busy} className="rounded-full border border-[#dfd3cc] px-5 py-3 text-sm font-black text-[#182443] disabled:opacity-50">Cancel</button>
        <LoadingButton onClick={confirm} loading={busy} loadingLabel="Deleting…" className="rounded-full bg-[#c94758] px-5 py-3 text-sm font-black text-white">Delete {discount.code}</LoadingButton>
      </div>
    </div>
  </div>;
}
