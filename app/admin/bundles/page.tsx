"use client";

import { ChangeEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AdminPageHeader, AdminShell } from "@/components/admin";
import { AdminModal } from "@/components/admin-ui";
import { LoadingButton } from "@/components/loading-button";
import { BrandLoader } from "@/components/loading";
import { StatusBadge, Toast } from "@/components/site";
import { BundleForm, BundleStatusValue, blankBundleForm, centsToEuros, formFromBundle, formToPayload, packPreview } from "@/lib/bundle-form";
import { DEFAULT_CARD_SIZE } from "@/lib/data";
import { PRODUCT_KIND_INFO, type ProductKind } from "@/lib/products";
import { usePublicSettings } from "@/lib/public-settings";
import { uploadErrorMessage, uploadFile } from "@/lib/upload-client";
import { uploadProblem } from "@/lib/upload-rules";
import type { BundleView } from "@/lib/server/bundles";

type CatalogVariant = { id: string; name: string; priceCents: number };
type CatalogProduct = { id: string; name: string; kind: ProductKind; active: boolean; basePriceCents: number; variants: CatalogVariant[] };

const euros = (cents: number) => new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR" }).format(cents / 100);
const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : "");
const inputClass = "w-full rounded-xl border border-[#e4e7ee] bg-white px-3.5 py-2.5 text-sm outline-none transition focus:border-[#182443]";

async function api(path: string, init?: RequestInit) {
  const response = await fetch(path, { cache: "no-store", ...init, headers: init?.body ? { "Content-Type": "application/json" } : undefined });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof body.error === "string" ? body.error : "Something went wrong. Please try again");
  return body;
}

// The status shown to the admin: what a customer can actually do right now.
function statusOf(bundle: BundleView): { label: string; tone: "green" | "amber" | "slate" | "rose" } {
  if (bundle.status === "ARCHIVED") return { label: "Archived", tone: "slate" };
  if (bundle.status === "DRAFT") return { label: "Draft", tone: "slate" };
  const now = Date.now();
  if (bundle.startsAt && new Date(bundle.startsAt).getTime() > now) return { label: "Scheduled", tone: "amber" };
  if (bundle.endsAt && new Date(bundle.endsAt).getTime() < now) return { label: "Expired", tone: "slate" };
  if (!bundle.onSale) return { label: "Unavailable", tone: "rose" };
  return { label: "Active", tone: "green" };
}

// Every product the packs can include, cards with their template included.
async function loadCatalog(): Promise<CatalogProduct[]> {
  const products: CatalogProduct[] = [];
  for (let page = 1; page <= 20; page += 1) {
    const body = await api(`/api/admin/products?limit=100&page=${page}`);
    for (const product of body.products as (CatalogProduct & { variants?: CatalogVariant[] })[]) {
      products.push({ id: product.id, name: product.name, kind: product.kind, active: product.active, basePriceCents: product.basePriceCents, variants: product.kind === "POSTCARD" ? [] : (product.variants || []).map((variant) => ({ id: variant.id, name: variant.name, priceCents: variant.priceCents })) });
    }
    if (page >= (body.pagination?.pages || 1)) break;
  }
  return products;
}

export default function AdminBundlesPage() {
  const [bundles, setBundles] = useState<BundleView[] | null>(null);
  const [catalog, setCatalog] = useState<CatalogProduct[]>([]);
  const [loadError, setLoadError] = useState("");
  const [editing, setEditing] = useState<{ bundle: BundleView | null } | null>(null);
  const [toast, setToast] = useState("");

  const load = useCallback(async () => {
    try {
      const [list, products] = await Promise.all([api("/api/admin/bundles"), loadCatalog()]);
      setBundles(list.bundles);
      setCatalog(products);
      setLoadError("");
    } catch (reason) {
      setLoadError(reason instanceof Error ? reason.message : "Unable to load the packs");
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  // Changes only the status of a pack (switch on / off, archive, restore): the same save as the editor.
  const setStatus = async (bundle: BundleView, status: BundleStatusValue, message: string) => {
    const form = { ...formFromBundle({ ...bundle, status: bundle.status as BundleStatusValue }), status };
    const result = formToPayload(form);
    if (!result.ok) { setToast(result.error); return; }
    await api(`/api/admin/bundles/${bundle.id}`, { method: "PUT", body: JSON.stringify(result.payload) });
    setToast(message);
    await load();
  };
  const remove = async (bundle: BundleView) => {
    if (!window.confirm(`Delete the pack “${bundle.name}”? Orders already placed are not affected.`)) return;
    await api(`/api/admin/bundles/${bundle.id}`, { method: "DELETE" });
    setToast("Pack deleted");
    await load();
  };

  const groups = useMemo(() => ({
    current: (bundles || []).filter((bundle) => bundle.status !== "ARCHIVED"),
    archived: (bundles || []).filter((bundle) => bundle.status === "ARCHIVED"),
  }), [bundles]);
  const [view, setView] = useState<"current" | "archived">("current");
  const rows = groups[view];

  return <AdminShell>
    <AdminPageHeader eyebrow="PROMOTIONS" title="Bundle offers" body="Sell several products together at one special price. Each product is still made and shipped by its own print shop; the saving is applied in the cart when the customer has added every product of the pack." action={<button type="button" onClick={() => setEditing({ bundle: null })} className="rounded-full bg-[#182443] px-5 py-2.5 text-xs font-black text-white hover:bg-[#233461]">Create bundle</button>} />

    <div className="mt-6 flex gap-2">
      {(["current", "archived"] as const).map((tab) => <button key={tab} type="button" onClick={() => setView(tab)} aria-pressed={view === tab} className={`rounded-full px-4 py-2 text-xs font-black ${view === tab ? "bg-[#182443] text-white" : "border border-[#e4e7ee] bg-white text-[#59627b]"}`}>{tab === "current" ? `Bundles (${groups.current.length})` : `Archived (${groups.archived.length})`}</button>)}
    </div>

    <section className="mt-4 overflow-hidden rounded-2xl border border-[#e4e7ee] bg-white">
      {loadError ? <div role="alert" className="p-12 text-center"><p className="font-black text-[#c94758]">{loadError}</p><button type="button" onClick={() => void load()} className="mt-3 rounded-full border border-[#dfd3cc] px-4 py-2 text-xs font-black">Retry</button></div>
        : !bundles ? <BrandLoader compact label="Loading bundles…" />
        : rows.length === 0 ? <p className="p-12 text-center text-sm font-black text-[#737b90]">{view === "current" ? "No bundles yet. Create the first one." : "No archived bundles."}</p>
        : <ul className="divide-y divide-[#eef0f4]">{rows.map((bundle) => {
          const status = statusOf(bundle);
          return <li key={bundle.id} className="flex flex-col gap-4 p-5 lg:flex-row lg:items-center">
            <div className="flex min-w-0 flex-1 items-center gap-4">
              <div className="h-16 w-16 shrink-0 overflow-hidden rounded-xl bg-[#f4eee9]">
                {(bundle.imageUrl || bundle.items.find((item) => item.image)?.image)
                  // eslint-disable-next-line @next/next/no-img-element
                  ? <img src={bundle.imageUrl || bundle.items.find((item) => item.image)?.image || ""} alt="" className="h-full w-full object-cover" /> : null}
              </div>
              <div className="min-w-0">
                <p className="flex flex-wrap items-center gap-2 font-black"><span className="truncate">{bundle.name}</span><StatusBadge tone={status.tone}>{status.label}</StatusBadge></p>
                <p className="mt-1 text-xs leading-5 text-[#737b90]">{bundle.items.map((item) => `${item.quantity} × ${item.name}${item.variantName ? ` (${item.variantName})` : ""}`).join(" · ")}</p>
                {(bundle.startsAt || bundle.endsAt) && <p className="mt-0.5 text-[11px] font-bold text-[#896816]">{bundle.startsAt ? `from ${day(bundle.startsAt)}` : ""}{bundle.startsAt && bundle.endsAt ? " " : ""}{bundle.endsAt ? `until ${day(bundle.endsAt)}` : ""}</p>}
                {bundle.status === "ACTIVE" && !bundle.items.every((item) => item.available) && <p role="alert" className="mt-0.5 text-[11px] font-bold text-[#c94758]">A product or size of this pack is switched off, so the pack is not on sale.</p>}
              </div>
            </div>
            <div className="shrink-0 text-sm lg:w-44 lg:text-right">
              <p className="text-xs text-[#9297a4] line-through">{bundle.savingsCents > 0 ? euros(bundle.regularCents) : ""}</p>
              <p className="font-black">{euros(bundle.priceCents)}</p>
              <p className="text-xs font-black text-[#24714b]">{bundle.savingsCents > 0 ? `Saves ${euros(bundle.savingsCents)} (${bundle.savingsPercent}%)` : "No saving"}</p>
            </div>
            <div className="flex shrink-0 flex-wrap gap-2">
              <button type="button" onClick={() => setEditing({ bundle })} className="rounded-full border border-[#dfd3cc] px-3.5 py-1.5 text-xs font-black text-[#182443] hover:border-[#182443]">Edit</button>
              {bundle.status === "ARCHIVED"
                ? <LoadingButton onClick={() => setStatus(bundle, "DRAFT", "Pack restored as a draft")} loadingLabel="Restoring…" className="rounded-full border border-[#dfd3cc] px-3.5 py-1.5 text-xs font-black text-[#182443] disabled:opacity-60">Restore</LoadingButton>
                : <>
                  <LoadingButton onClick={() => setStatus(bundle, bundle.status === "ACTIVE" ? "DRAFT" : "ACTIVE", bundle.status === "ACTIVE" ? "Pack deactivated" : "Pack activated: it is now on the storefront")} loadingLabel="Saving…" errorMessage="Unable to change the pack. Check its products and try again." className="rounded-full border border-[#dfd3cc] px-3.5 py-1.5 text-xs font-black text-[#182443] disabled:opacity-60">{bundle.status === "ACTIVE" ? "Deactivate" : "Activate"}</LoadingButton>
                  <LoadingButton onClick={() => setStatus(bundle, "ARCHIVED", "Pack archived")} loadingLabel="Archiving…" className="rounded-full border border-[#dfd3cc] px-3.5 py-1.5 text-xs font-black text-[#59627b] disabled:opacity-60">Archive</LoadingButton>
                </>}
              <LoadingButton onClick={() => remove(bundle)} loadingLabel="Deleting…" className="rounded-full border border-[#f3c6c2] px-3.5 py-1.5 text-xs font-black text-[#c94758] hover:bg-[#fff0e8] disabled:opacity-60">Delete</LoadingButton>
            </div>
          </li>;
        })}</ul>}
    </section>

    {editing && <BundleEditor bundle={editing.bundle} catalog={catalog} onClose={() => setEditing(null)} onSaved={async (message) => { setEditing(null); setToast(message); await load(); }} />}
    {toast && <Toast message={toast} onClose={() => setToast("")} />}
  </AdminShell>;
}

function BundleEditor({ bundle, catalog, onClose, onSaved }: { bundle: BundleView | null; catalog: CatalogProduct[]; onClose: () => void; onSaved: (message: string) => Promise<void> }) {
  const [form, setForm] = useState<BundleForm>(() => (bundle ? formFromBundle({ ...bundle, status: bundle.status as BundleStatusValue }) : blankBundleForm()));
  const [error, setError] = useState("");
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const set = <K extends keyof BundleForm>(key: K, value: BundleForm[K]) => setForm((current) => ({ ...current, [key]: value }));
  const byId = useMemo(() => new Map(catalog.map((product) => [product.id, product])), [catalog]);
  // A card is counted in the standard size, which the pack includes (the server counts it the same way).
  const { settings } = usePublicSettings();
  const withoutSizeCents = (product: CatalogProduct) => product.basePriceCents + (product.kind === "POSTCARD" ? settings.cardSizePrices[DEFAULT_CARD_SIZE] : 0);
  const setItem = (index: number, patch: Partial<BundleForm["items"][number]>) => setForm((current) => ({ ...current, items: current.items.map((item, position) => (position === index ? { ...item, ...patch } : item)) }));

  // What the chosen products cost on their own (sizes with their own price).
  const regularCents = form.items.reduce((sum, item) => {
    const product = byId.get(item.productId);
    if (!product) return sum;
    const variant = product.variants.find((candidate) => candidate.id === item.variantId);
    const quantity = Math.max(0, Math.floor(Number(item.quantity)) || 0);
    return sum + (variant ? variant.priceCents : product.variants.length ? 0 : withoutSizeCents(product)) * quantity;
  }, 0);
  const preview = packPreview(regularCents, form);

  const onImage = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const problem = uploadProblem(file, "BANNER");
    if (problem) { setError(`Unable to use this file: ${problem}`); return; }
    setUploading(true);
    setError("");
    try {
      set("imageUrl", (await uploadFile(file, { kind: "BANNER" })).url || "");
    } catch (reason) {
      setError(`Unable to upload the image: ${uploadErrorMessage(reason, "try again")}`);
    } finally {
      setUploading(false);
    }
  };

  const save = async () => {
    setError("");
    const result = formToPayload(form);
    if (!result.ok) { setError(result.error); return; }
    try {
      await api(bundle ? `/api/admin/bundles/${bundle.id}` : "/api/admin/bundles", { method: bundle ? "PUT" : "POST", body: JSON.stringify(result.payload) });
      await onSaved(bundle ? "Pack saved" : form.status === "ACTIVE" ? "Pack created and activated: it is now on the storefront" : "Pack created");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to save the pack");
    }
  };

  const kinds = Array.from(new Set(catalog.map((product) => product.kind)));
  return <AdminModal eyebrow={bundle ? "EDIT BUNDLE" : "NEW BUNDLE"} title={bundle ? bundle.name : "Create bundle"} onClose={onClose}>
    <div className="space-y-5">
      <label className="block text-xs font-black">Name<input value={form.name} onChange={(event) => set("name", event.target.value)} maxLength={120} placeholder="Special Gift Bundle" className={`${inputClass} mt-1.5 text-sm font-normal`} /></label>
      <label className="block text-xs font-black">Description<textarea value={form.description} onChange={(event) => set("description", event.target.value)} maxLength={2000} rows={3} placeholder="What makes this pack a great gift" className={`${inputClass} mt-1.5 font-normal`} /></label>

      <div>
        <p className="text-xs font-black">Promotional image</p>
        <div className="mt-1.5 flex items-center gap-4">
          <div className="h-20 w-28 shrink-0 overflow-hidden rounded-xl bg-[#f4eee9]">
            {form.imageUrl
              // eslint-disable-next-line @next/next/no-img-element
              ? <img src={form.imageUrl} alt="" className="h-full w-full object-cover" /> : null}
          </div>
          <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(event) => void onImage(event)} />
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={uploading} onClick={() => fileRef.current?.click()} className="rounded-full border border-[#dfd3cc] px-4 py-2 text-xs font-black text-[#182443] hover:border-[#182443] disabled:cursor-wait disabled:opacity-60">{uploading ? "Uploading…" : form.imageUrl ? "Change image" : "Upload image"}</button>
            {form.imageUrl && <button type="button" onClick={() => set("imageUrl", "")} className="rounded-full px-3 py-2 text-xs font-black text-[#c94758]">Remove</button>}
          </div>
        </div>
        <p className="mt-1.5 text-[11px] text-[#9297a4]">Without one, the first product’s picture is shown. JPG, PNG or WebP, 4:3 works best.</p>
      </div>

      <div>
        <p className="text-xs font-black">Products in the pack</p>
        <ul className="mt-2 space-y-2">
          {form.items.map((item, index) => {
            const product = byId.get(item.productId);
            return <li key={index} className="grid gap-2 rounded-xl border border-[#eef0f4] bg-[#fafbfc] p-3 sm:grid-cols-[1.6fr_1.2fr_80px_auto] sm:items-center">
              <select aria-label={`Product ${index + 1}`} value={item.productId} onChange={(event) => { const next = byId.get(event.target.value); setItem(index, { productId: event.target.value, variantId: next?.variants.length === 1 ? next.variants[0].id : "" }); }} className={inputClass}>
                <option value="">Choose a product…</option>
                {kinds.map((kind) => <optgroup key={kind} label={PRODUCT_KIND_INFO[kind].admin}>{catalog.filter((candidate) => candidate.kind === kind).map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.name}{candidate.active ? "" : " (switched off)"}</option>)}</optgroup>)}
              </select>
              {product?.variants.length
                ? <select aria-label={`Size of product ${index + 1}`} value={item.variantId} onChange={(event) => setItem(index, { variantId: event.target.value })} className={inputClass}><option value="">Choose a size…</option>{product.variants.map((variant) => <option key={variant.id} value={variant.id}>{variant.name} · {euros(variant.priceCents)}</option>)}</select>
                : <span className="px-1 text-xs text-[#9297a4]">{!product ? "—" : product.kind === "POSTCARD" ? `${euros(withoutSizeCents(product))} · the customer picks the size` : `${euros(product.basePriceCents)} · no sizes`}</span>}
              <input aria-label={`Quantity of product ${index + 1}`} type="number" min={1} max={20} value={item.quantity} onChange={(event) => setItem(index, { quantity: event.target.value })} className={inputClass} />
              <button type="button" onClick={() => setForm((current) => ({ ...current, items: current.items.filter((_, position) => position !== index) }))} disabled={form.items.length === 1} className="justify-self-end rounded-full px-3 py-2 text-xs font-black text-[#c94758] disabled:opacity-30">Remove</button>
            </li>;
          })}
        </ul>
        <button type="button" onClick={() => setForm((current) => ({ ...current, items: [...current.items, { productId: "", variantId: "", quantity: "1" }] }))} disabled={form.items.length >= 12} className="mt-2 rounded-full border border-[#dfd3cc] px-4 py-2 text-xs font-black text-[#182443] hover:border-[#182443] disabled:opacity-40">+ Add product</button>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block text-xs font-black">Bundle price (€)<input inputMode="decimal" value={form.price} onChange={(event) => set("price", event.target.value)} placeholder="39,90" className={`${inputClass} mt-1.5 text-sm font-normal`} /></label>
        <div className="rounded-xl bg-[#fafbfc] p-3 text-xs">
          <p className="flex justify-between"><span className="text-[#737b90]">Regular combined price</span><b data-testid="regular-price">{euros(regularCents)}</b></p>
          <p className="mt-1 flex justify-between"><span className="text-[#737b90]">Customer saves</span><b data-testid="savings" className={preview.valid ? "text-[#24714b]" : "text-[#9297a4]"}>{preview.valid ? `${euros(preview.savingsCents)} (${preview.percent}%)` : "—"}</b></p>
          {preview.priceCents !== null && regularCents > 0 && !preview.valid && <p role="alert" className="mt-1.5 font-bold text-[#c94758]">The pack price must be lower than the regular price.</p>}
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <label className="block text-xs font-black">Availability<select value={form.status} onChange={(event) => set("status", event.target.value as BundleStatusValue)} className={`${inputClass} mt-1.5 text-sm font-normal`}><option value="DRAFT">Draft (not on sale)</option><option value="ACTIVE">Active (on sale)</option><option value="ARCHIVED">Archived</option></select></label>
        <label className="block text-xs font-black">Starts<input type="datetime-local" value={form.startsAt} onChange={(event) => set("startsAt", event.target.value)} className={`${inputClass} mt-1.5 text-sm font-normal`} /></label>
        <label className="block text-xs font-black">Ends<input type="datetime-local" value={form.endsAt} onChange={(event) => set("endsAt", event.target.value)} className={`${inputClass} mt-1.5 text-sm font-normal`} /></label>
      </div>
      <p className="-mt-2 text-[11px] text-[#9297a4]">Start and end are optional. An active pack is only on sale between them.</p>

      {error && <p role="alert" className="rounded-xl bg-[#fff0e8] px-4 py-3 text-sm font-bold text-[#c94758]">{error}</p>}
      <div className="flex justify-end gap-3 border-t border-[#eef0f4] pt-4">
        <button type="button" onClick={onClose} className="rounded-full border border-[#dfd3cc] px-5 py-2.5 text-xs font-black text-[#182443]">Cancel</button>
        <LoadingButton onClick={save} loadingLabel="Saving…" disabled={uploading} errorMessage="Unable to save the pack. Try again." className="rounded-full bg-[#182443] px-6 py-2.5 text-xs font-black text-white hover:bg-[#233461] disabled:opacity-60">{bundle ? "Save changes" : "Create bundle"}</LoadingButton>
      </div>
    </div>
  </AdminModal>;
}
