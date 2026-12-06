"use client";

import { ChangeEvent, useCallback, useEffect, useRef, useState } from "react";
import { AdminPageHeader, AdminShell } from "@/components/admin";
import { AdminModal, ProviderBadges, Thumb, clickableRow, stopRowClick } from "@/components/admin-ui";
import { Icon } from "@/components/icons";
import { BrandLoader } from "@/components/loading";
import { Price, Spinner, StatusBadge, Toast } from "@/components/site";
import { uploadErrorMessage, uploadFile } from "@/lib/upload-client";
import { uploadProblem } from "@/lib/upload-rules";
import { APPROVED_PHONE_CASES, type ApprovedPhoneCase } from "@/lib/pod/printeers/approved";
import { CARD_TEMPLATE_SLUGS, DEFAULT_CARD_TEMPLATE, DEFAULT_POD_PROVIDER, MAX_PRODUCT_PHOTOS, POD_PROVIDERS, POD_PROVIDER_LABELS, PRICE_IN_TEXT, PRODUCT_KIND_INFO, PRODUCT_KINDS, isPodProvider, productPrintFile, variantAttributes, type CardTemplateSlug, type PodProvider, type ProductKind } from "@/lib/products";

type ImageUpload = { state: "uploading" | "done" | "error"; message?: string };

type ApiProduct = {
  id: string; slug: string; name: string; kind: ProductKind; description: string | null; basePriceCents: number; active: boolean; featured: boolean;
  metadata: { templateSlug?: CardTemplateSlug; photoCount?: number; provider?: string; printFile?: unknown; printeers?: { test?: string | null; live?: string | null } | null } | null;
  images?: { asset?: { url?: string | null } }[];
  variants: { id: string; name: string; priceCents: number; attributes?: unknown }[];
  options: { id: string; name: string; required: boolean; config: { choices?: string[] } | null }[];
};
type VariantDraft = { id?: string; name: string; price: string; photoCount: string; podSku: string; provider: PodProvider | "" };
type OptionDraft = { name: string; choices: string; required: boolean };
type Draft = { name: string; kind: ProductKind; description: string; price: string; featured: boolean; active: boolean; image?: string; templateSlug: CardTemplateSlug; photoCount: number; provider: PodProvider; printWidth: string; printHeight: string; transparentPng: boolean; variants: VariantDraft[]; options: OptionDraft[]; printeers: { test: string; live: string } };

// The six storefront categories.
const KIND_ORDER: ProductKind[] = ["POSTCARD", "WALL_ART", "MAGNET", "PHONE_CASE", "MUG", "CALENDAR"];
const TEMPLATE_NAMES: Record<CardTemplateSlug, string> = { "template-3": "Tradicional", "template-2": "Collage", "template-magazine": "Magazine" };
// Calendars default to one photo per month.
const defaultPhotoCount = (kind: ProductKind) => (kind === "CALENDAR" ? 12 : 1);
const emptyDraft = (kind: ProductKind): Draft => ({ name: "", kind, description: "", price: "", featured: false, active: true, templateSlug: DEFAULT_CARD_TEMPLATE, photoCount: defaultPhotoCount(kind), provider: DEFAULT_POD_PROVIDER[kind], printWidth: "", printHeight: "", transparentPng: false, variants: [], options: [], printeers: { test: "", live: "" } });
// Magnets are sold in packs, everything else in sizes (or case types).
const variantLabel = (kind: ProductKind) => (kind === "MAGNET" ? { title: "Packs & prices", add: "+ Add pack", placeholder: "e.g. 3 imanes" } : { title: "Sizes & prices", add: "+ Add size", placeholder: "e.g. 30 × 40 cm" });
const validPixels = (value: string) => Number.isInteger(Number(value)) && Number(value) >= 1 && Number(value) <= 20000;
const toCents = (value: string) => Math.round(Number(value.replace(",", ".")) * 100);
const validPrice = (value: string) => value.trim() !== "" && Number.isFinite(Number(value.replace(",", "."))) && Number(value.replace(",", ".")) >= 0;
const slugify = (value: string) => value.trim().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80) || "product";

// The print shops this product's orders go to: each size's own print shop, else the product's. Phone cases
// are always made by Printeers. Empty when none is set (shown as "Not Assigned").
function productProviders(product: ApiProduct): PodProvider[] {
  if (product.kind === "PHONE_CASE") return ["PRINTEERS"];
  const own = isPodProvider(product.metadata?.provider) ? product.metadata.provider : null;
  const used = product.variants.length ? product.variants.map((variant) => variantAttributes(variant.attributes).provider || own) : [own];
  return Array.from(new Set(used.filter((provider): provider is PodProvider => Boolean(provider))));
}


function priceLabel(product: ApiProduct) {
  if (!product.variants.length) return <Price value={product.basePriceCents / 100} />;
  const prices = product.variants.map((variant) => variant.priceCents);
  const min = Math.min(...prices);
  return min === Math.max(...prices) ? <Price value={min / 100} /> : <span>From <Price value={min / 100} /></span>;
}

export default function AdminProductsPage() {
  const [products, setProducts] = useState<ApiProduct[]>([]);
  const [counts, setCounts] = useState<Partial<Record<ProductKind, number>>>({});
  const [filter, setFilter] = useState<ProductKind | "ALL">("ALL");
  const [draft, setDraft] = useState<Draft>(emptyDraft("POSTCARD"));
  const [editingId, setEditingId] = useState<string | null>(null);
  const [panelOpen, setPanelOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [actionId, setActionId] = useState<string | null>(null);
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imageUpload, setImageUpload] = useState<ImageUpload | null>(null);
  const [savingLabel, setSavingLabel] = useState("Saving…");
  const [toast, setToast] = useState("");
  // The product whose details are open (read from the list, so it shows the latest after a change).
  const [viewingId, setViewingId] = useState<string | null>(null);
  const viewing = products.find((product) => product.id === viewingId) || null;

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      const response = await fetch(`/api/admin/products?limit=100${filter === "ALL" ? "" : `&kind=${filter}`}`, { cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Unable to load products");
      setProducts(body.products || []);
      setCounts(body.counts || {});
    } catch (reason) {
      setLoadError(reason instanceof Error ? reason.message : "Unable to load products");
    } finally {
      setLoading(false);
    }
  }, [filter]);
  useEffect(() => { void load(); }, [load]);

  const openNew = () => { setDraft(emptyDraft(filter === "ALL" ? "POSTCARD" : filter)); setEditingId(null); setImageFile(null); imageRef.current = null; setImageUpload(null); setPanelOpen(true); };
  const openEdit = (product: ApiProduct) => {
    setDraft({
      name: product.name, kind: product.kind, description: product.description || "", price: (product.basePriceCents / 100).toFixed(2), featured: product.featured, active: product.active,
      image: product.images?.[0]?.asset?.url || undefined,
      templateSlug: product.metadata?.templateSlug || DEFAULT_CARD_TEMPLATE,
      photoCount: product.metadata?.photoCount || 1,
      provider: isPodProvider(product.metadata?.provider) ? product.metadata.provider : DEFAULT_POD_PROVIDER[product.kind],
      ...(() => { const printFile = productPrintFile(product.metadata); return { printWidth: printFile ? String(printFile.width) : "", printHeight: printFile ? String(printFile.height) : "", transparentPng: Boolean(printFile?.transparentPng) }; })(),
      variants: product.variants.map((variant) => { const attributes = variantAttributes(variant.attributes); return { id: variant.id, name: variant.name, price: (variant.priceCents / 100).toFixed(2), photoCount: attributes.photoCount ? String(attributes.photoCount) : "", podSku: attributes.podSku || "", provider: attributes.provider || "" }; }),
      options: product.options.map((option) => ({ name: option.name, choices: (option.config?.choices || []).join(", "), required: option.required })),
      printeers: { test: product.metadata?.printeers?.test || "", live: product.metadata?.printeers?.live || "" },
    });
    setEditingId(product.id); setImageFile(null); imageRef.current = null; setImageUpload(null); setPanelOpen(true);
  };
  // The image starts uploading as soon as it is chosen (straight to Cloudinary, retried if the connection drops);
  // Save waits for that same upload instead of sending the file again.
  const imageRef = useRef<File | null>(null);
  const startImageUpload = (file: File) => {
    const problem = uploadProblem(file, "PRODUCT_IMAGE");
    if (problem) { setImageUpload({ state: "error", message: problem }); return false; }
    imageRef.current = file;
    setImageFile(file);
    setImageUpload({ state: "uploading" });
    const current = () => imageRef.current === file;
    uploadFile(file, { kind: "PRODUCT_IMAGE", onStatus: (status) => { if (status.retrying && current()) setImageUpload({ state: "uploading", message: `Connection problem, retrying (${status.attempt}/${status.attempts})…` }); } })
      .then(() => { if (current()) setImageUpload({ state: "done" }); })
      .catch((reason) => { if (current()) setImageUpload({ state: "error", message: uploadErrorMessage(reason) }); });
    return true;
  };

  const validate = () => {
    if (draft.name.trim().length < 2) return "Add a product name (at least 2 characters)";
    if (!validPrice(draft.price)) return "Add a valid base price";
    if (draft.kind !== "POSTCARD") {
      if (draft.variants.some((variant) => !variant.name.trim() || !validPrice(variant.price))) return "Every size needs a name and a valid price";
      if (draft.variants.some((variant) => variant.photoCount.trim() && !(Number.isInteger(Number(variant.photoCount)) && Number(variant.photoCount) >= 1 && Number(variant.photoCount) <= MAX_PRODUCT_PHOTOS))) return `Photos per size must be a whole number from 1 to ${MAX_PRODUCT_PHOTOS}`;
      if (new Set(draft.variants.map((variant) => variant.name.trim().toLowerCase())).size !== draft.variants.length) return "Each size needs a different name";
      if (draft.options.some((option) => !option.name.trim() || !option.choices.split(",").some((choice) => choice.trim()))) return "Every option needs a name and at least one choice";
      if (draft.options.some((option) => PRICE_IN_TEXT.test(option.choices))) return `Option choices are never charged. Remove the prices from the choices and add each pack or size with its price under "${variantLabel(draft.kind).title}".`;
      if ((draft.printWidth.trim() || draft.printHeight.trim()) && !(validPixels(draft.printWidth) && validPixels(draft.printHeight))) return "Print file width and height must both be whole numbers of pixels";
    }
    return null;
  };

  const save = async () => {
    const problem = validate();
    if (problem) { setToast(problem); return; }
    setSaving(true);
    try {
      // Upload first: if the image fails nothing is saved, so the form can simply be saved again.
      let imageAssetId: string | undefined;
      if (imageFile) {
        setSavingLabel("Uploading image…");
        try {
          imageAssetId = (await uploadFile(imageFile, { kind: "PRODUCT_IMAGE", onStatus: (status) => status.retrying && setSavingLabel(`Retrying upload (${status.attempt}/${status.attempts})…`) })).id;
        } catch (reason) {
          setImageUpload({ state: "error", message: uploadErrorMessage(reason) });
          setToast(`The image was not uploaded, so nothing was saved: ${uploadErrorMessage(reason)}`);
          return;
        }
      }
      setSavingLabel("Saving…");
      const isCard = draft.kind === "POSTCARD";
      const payload = {
        name: draft.name.trim(),
        kind: draft.kind,
        description: draft.description.trim() || null,
        basePriceCents: toCents(draft.price),
        featured: draft.featured,
        active: draft.active,
        metadata: isCard ? { templateSlug: draft.templateSlug, provider: draft.provider } : { photoCount: draft.photoCount, provider: draft.kind === "PHONE_CASE" ? "PRINTEERS" : draft.provider, ...(draft.kind === "PHONE_CASE" ? { printeers: { test: draft.printeers.test || null, live: draft.printeers.live || null } } : {}), printFile: draft.printWidth.trim() && draft.printHeight.trim() ? { width: Number(draft.printWidth), height: Number(draft.printHeight), ...(draft.transparentPng ? { transparentPng: true } : {}) } : null },
        variants: isCard ? [] : draft.variants.map((variant) => ({ ...(variant.id ? { id: variant.id } : {}), name: variant.name.trim(), priceCents: toCents(variant.price), photoCount: variant.photoCount.trim() ? Math.round(Number(variant.photoCount)) : null, podSku: variant.podSku.trim() || null, provider: variant.provider || null })),
        options: isCard ? [] : draft.options.map((option) => ({ name: option.name.trim(), choices: option.choices.split(",").map((choice) => choice.trim()).filter(Boolean), required: option.required })),
        ...(imageAssetId ? { imageAssetId } : {}),
      };
      const response = await fetch(editingId ? `/api/admin/products?id=${encodeURIComponent(editingId)}` : "/api/admin/products", { method: editingId ? "PATCH" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(editingId ? payload : { ...payload, slug: `${slugify(draft.name)}-${Date.now()}` }) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Unable to save product");

      setImageFile(null);
      imageRef.current = null;
      setImageUpload(null);
      await load();
      setPanelOpen(false);
      setToast(editingId ? "Product updated — the storefront now shows the changes" : `Product published in ${PRODUCT_KIND_INFO[draft.kind].admin}`);
    } catch (reason) {
      setToast(reason instanceof Error ? reason.message : "Unable to save product");
    } finally { setSaving(false); }
  };
  const remove = async (product: ApiProduct) => { if (!window.confirm(`Delete ${product.name} permanently? It will disappear from the storefront and can no longer be bought.`)) return; setActionId(product.id); try { const response = await fetch(`/api/admin/products?id=${encodeURIComponent(product.id)}`, { method: "DELETE" }); if (!response.ok) { const body = await response.json(); setToast(body.error || "Unable to delete product"); return; } await load(); setToast("Product deleted from the catalog and database"); } catch (reason) { setToast(reason instanceof Error ? reason.message : "Unable to delete product"); } finally { setActionId(null); } };

  const total = PRODUCT_KINDS.reduce((sum, kind) => sum + (counts[kind] || 0), 0);
  const tabs: [ProductKind | "ALL", string, number][] = [["ALL", "All", total], ...KIND_ORDER.map((kind) => [kind, PRODUCT_KIND_INFO[kind].admin, counts[kind] || 0] as [ProductKind, string, number])];

  return <AdminShell><AdminPageHeader eyebrow="CATALOG" title="Products" body="Manage the products shown in each storefront category. Changes are saved to the database and appear on the website straight away." action={<button onClick={openNew} className="rounded-full bg-[#ee5264] px-4 py-3 text-xs font-black text-white">+ Add product</button>} />
    <div className="mt-6 flex gap-2 overflow-x-auto pb-1">{tabs.map(([value, label, count]) => <button key={value} type="button" onClick={() => setFilter(value)} aria-pressed={filter === value} className={`shrink-0 rounded-full border px-3.5 py-2 text-xs font-black transition ${filter === value ? "border-[#182443] bg-[#182443] text-white" : "border-[#e4e7ee] bg-white text-[#59627b] hover:border-[#182443]"}`}>{label} <span className={filter === value ? "text-white/60" : "text-[#9297a4]"}>{count}</span></button>)}</div>
    <section className="mt-4 overflow-hidden rounded-2xl border border-[#e4e7ee] bg-white"><div className="border-b border-[#e4e7ee] p-5 text-sm font-black">{loading && products.length === 0 ? "Loading products…" : `${products.length} products`}{loading && products.length > 0 && <span className="ml-3 text-[11px] font-bold text-[#9297a4]">Updating…</span>}</div>
      {loadError ? <div role="alert" className="flex flex-col items-start gap-3 p-6 text-sm font-bold text-[#c94758] sm:flex-row sm:items-center sm:justify-between"><span>{loadError}</span><button type="button" onClick={() => void load()} className="rounded-full border border-[#dfd3cc] px-4 py-2 text-xs font-black text-[#182443]">Retry</button></div>
        : loading && products.length === 0 ? <BrandLoader label="Loading products…" />
        : products.length === 0 ? <div className="p-10 text-center"><p className="text-sm font-black">No products in {filter === "ALL" ? "the catalog" : PRODUCT_KIND_INFO[filter].admin} yet</p><p className="mt-1 text-xs text-[#737b90]">Products you add here appear on {filter === "ALL" ? "their category page" : PRODUCT_KIND_INFO[filter].path}.</p><button type="button" onClick={openNew} className="mt-4 rounded-full bg-[#182443] px-4 py-2.5 text-xs font-black text-white">+ Add product</button></div>
        : <div className="overflow-x-auto"><table className="w-full min-w-[880px] text-left"><thead><tr className="border-b border-[#e4e7ee] bg-[#fafbfc] text-[10px] uppercase tracking-[.14em] text-[#9297a4]"><th className="px-5 py-3">Product</th><th className="px-5 py-3">Category</th><th className="px-5 py-3">Price</th><th className="px-5 py-3">Status</th><th className="px-5 py-3">Provider</th><th className="px-5 py-3 text-right">Actions</th></tr></thead><tbody>{products.map((product) => { const busy = actionId === product.id; const image = product.images?.[0]?.asset?.url; return <tr key={product.id} {...clickableRow(() => setViewingId(product.id))} className="cursor-pointer border-b border-[#eef0f4] text-sm outline-none transition hover:bg-[#fafbfc] focus-visible:bg-[#fff6f2]"><td className="px-5 py-4"><div className="flex items-center gap-3">{image ? <img src={image} alt="" className="h-10 w-10 rounded-lg object-cover" /> : <span className="h-10 w-10 rounded-lg bg-[#f4eee9]" />}<span><span className="block font-black">{product.name}{product.featured && <span className="ml-2 text-[10px] font-black text-[#ee5264]">★ Featured</span>}</span><span className="block text-[11px] text-[#9297a4]">{product.kind === "POSTCARD" ? `Template: ${TEMPLATE_NAMES[product.metadata?.templateSlug || DEFAULT_CARD_TEMPLATE]}` : [product.variants.length ? `${product.variants.length} sizes` : null, product.options.length ? `${product.options.length} options` : null, `${product.metadata?.photoCount || 1} photo${(product.metadata?.photoCount || 1) > 1 ? "s" : ""}`].filter(Boolean).join(" · ")}</span></span></div></td><td className="px-5 py-4 text-[#737b90]">{PRODUCT_KIND_INFO[product.kind].admin}</td><td className="px-5 py-4 font-black">{priceLabel(product)}</td><td className="whitespace-nowrap px-5 py-4"><StatusBadge tone={product.active ? "green" : "slate"}>{product.active ? "Active" : "Inactive"}</StatusBadge></td><td className="px-5 py-4"><ProviderBadges providers={productProviders(product)} /></td><td className="px-5 py-4" {...stopRowClick}><div className="flex items-center justify-end gap-2 whitespace-nowrap"><button type="button" disabled={busy} onClick={() => openEdit(product)} className="inline-flex items-center gap-1.5 rounded-full border border-[#dfd3cc] px-3.5 py-1.5 text-xs font-black text-[#182443] transition hover:border-[#182443] disabled:opacity-50"><Icon name="edit" size={13} /> Edit</button><button type="button" disabled={busy} onClick={() => void remove(product)} className="inline-flex items-center gap-1.5 rounded-full border border-[#f3c6c2] px-3.5 py-1.5 text-xs font-black text-[#c94758] transition hover:bg-[#fff0e8] disabled:cursor-wait disabled:opacity-50">{busy ? <Spinner size={13} /> : null}Delete</button></div></td></tr>; })}</tbody></table></div>}
    </section>
    {viewing && <AdminModal eyebrow={`PRODUCT · ${PRODUCT_KIND_INFO[viewing.kind].admin.toUpperCase()}`} title={viewing.name} subtitle={<>{viewing.slug}</>} onClose={() => setViewingId(null)}>
      <ProductDetails product={viewing} busy={actionId === viewing.id} onEdit={() => { setViewingId(null); openEdit(viewing); }} onDelete={() => void remove(viewing)} />
    </AdminModal>}
    {panelOpen && <ProductPanel draft={draft} editing={Boolean(editingId)} saving={saving} savingLabel={savingLabel} imageUpload={imageUpload} onChange={setDraft} onImageFile={startImageUpload} onRetryImage={() => imageFile && startImageUpload(imageFile)} onClose={() => setPanelOpen(false)} onSave={() => void save()} />}{toast && <Toast message={toast} onClose={() => setToast("")} />}</AdminShell>;
}

// Everything about a product in one view: images, prices and sizes, the customer's options and where its
// orders are printed (print shop, SKUs, Printeers product groups, print file size). Read only; Edit opens
// the editor.
function ProductDetails({ product, busy, onEdit, onDelete }: { product: ApiProduct; busy: boolean; onEdit: () => void; onDelete: () => void }) {
  const images = (product.images || []).map((image) => image.asset?.url).filter((url): url is string => Boolean(url));
  const printFile = productPrintFile(product.metadata);
  const declared = isPodProvider(product.metadata?.provider) ? product.metadata.provider : null;
  const isCard = product.kind === "POSTCARD";
  const photoCount = product.metadata?.photoCount || 1;
  const term = (label: string, value: React.ReactNode) => <><dt className="font-black text-[#9297a4]">{label}</dt><dd className="min-w-0 break-words">{value}</dd></>;
  return <div className="text-xs">
    <div className="grid gap-5 sm:grid-cols-[240px_1fr]">
      <div>
        {images.length ? <Thumb url={images[0]} size="lg" label="Main image" /> : <span className="flex h-56 items-center justify-center rounded-lg border border-dashed border-[#e4e7ee] font-bold text-[#9297a4]">No image</span>}
        {images.length > 1 && <div className="mt-2 grid grid-cols-3 gap-2">{images.slice(1).map((url, index) => <Thumb key={url} url={url} size="sm" label={`Image ${index + 2}`} />)}</div>}
      </div>
      <div className="min-w-0">
        <dl className="grid grid-cols-[120px_1fr] gap-x-3 gap-y-2">
          {term("Status", <span className="inline-flex flex-wrap items-center gap-2"><StatusBadge tone={product.active ? "green" : "slate"}>{product.active ? "Active" : "Inactive"}</StatusBadge>{product.featured && <span className="text-[10px] font-black text-[#ee5264]">★ Featured</span>}</span>)}
          {term("Category", PRODUCT_KIND_INFO[product.kind].admin)}
          {term("Price", <span className="font-black">{priceLabel(product)}</span>)}
          {term("Provider", <ProviderBadges providers={productProviders(product)} />)}
          {isCard ? term("Card template", TEMPLATE_NAMES[product.metadata?.templateSlug || DEFAULT_CARD_TEMPLATE]) : term("Customer photos", `${photoCount} photo${photoCount > 1 ? "s" : ""}${product.variants.some((variant) => variantAttributes(variant.attributes).photoCount) ? " (some sizes differ)" : ""}`)}
        </dl>
        {product.description && <p className="mt-4 whitespace-pre-line leading-5 text-[#59627b]">{product.description}</p>}
        <div className="mt-5 flex flex-wrap gap-2">
          <button type="button" disabled={busy} onClick={onEdit} className="inline-flex items-center gap-1.5 rounded-full border border-[#dfd3cc] px-3.5 py-1.5 text-xs font-black text-[#182443] transition hover:border-[#182443] disabled:opacity-50"><Icon name="edit" size={13} /> Edit</button>
          <button type="button" disabled={busy} onClick={onDelete} className="inline-flex items-center gap-1.5 rounded-full border border-[#f3c6c2] px-3.5 py-1.5 text-xs font-black text-[#c94758] transition hover:bg-[#fff0e8] disabled:opacity-50">Delete</button>
        </div>
      </div>
    </div>

    <h3 className="mt-7 text-sm font-black">Print shop mapping</h3>
    <dl className="mt-3 grid grid-cols-[150px_1fr] gap-x-3 gap-y-2 rounded-xl border border-[#e4e7ee] p-3">
      {term("Product print shop", product.kind === "PHONE_CASE" ? <ProviderBadges providers={["PRINTEERS"]} /> : declared ? <ProviderBadges providers={[declared]} /> : <span><ProviderBadges providers={[]} /> <span className="text-[#9297a4]">orders use the category default ({POD_PROVIDER_LABELS[DEFAULT_POD_PROVIDER[product.kind]]})</span></span>)}
      {!isCard && term("Print file", printFile ? `${printFile.width} × ${printFile.height} px${printFile.transparentPng ? " · PNG with transparent background" : ""}` : <span className="text-[#9297a4]">not set (the print shop&apos;s size is used)</span>)}
      {product.kind === "PHONE_CASE" && term("Printeers group", <span className="break-all">Test: <code>{product.metadata?.printeers?.test || "not linked"}</code><br />Live: <code>{product.metadata?.printeers?.live || "not linked"}</code></span>)}
    </dl>

    {!isCard && <>
      <h3 className="mt-7 text-sm font-black">{variantLabel(product.kind).title} ({product.variants.length})</h3>
      {product.variants.length ? <div className="mt-3 overflow-x-auto rounded-xl border border-[#e4e7ee]"><table className="w-full min-w-[520px] text-left">
        <thead><tr className="border-b border-[#e4e7ee] bg-[#fafbfc] text-[10px] uppercase tracking-[.12em] text-[#9297a4]"><th className="px-3 py-2">Name</th><th className="px-3 py-2">Price</th><th className="px-3 py-2">Photos</th><th className="px-3 py-2">Print shop SKU</th><th className="px-3 py-2">Print shop</th></tr></thead>
        <tbody>{product.variants.map((variant) => { const attributes = variantAttributes(variant.attributes); return <tr key={variant.id} className="border-b border-[#eef0f4] last:border-0">
          <td className="px-3 py-2 font-black">{variant.name}</td>
          <td className="px-3 py-2"><Price value={variant.priceCents / 100} /></td>
          <td className="px-3 py-2">{attributes.photoCount || photoCount}</td>
          <td className="break-all px-3 py-2">{attributes.podSku || <span className="text-[#9297a4]">mapped automatically</span>}</td>
          <td className="px-3 py-2"><ProviderBadges providers={[product.kind === "PHONE_CASE" ? "PRINTEERS" : attributes.provider || declared]} /></td>
        </tr>; })}</tbody>
      </table></div> : <p className="mt-2 text-[#9297a4]">No sizes: the base price is used.</p>}

      <h3 className="mt-7 text-sm font-black">Customization options ({product.options.length})</h3>
      {product.options.length ? <div className="mt-3 space-y-2">{product.options.map((option) => { const choices = option.config?.choices || []; return <div key={option.id} className="rounded-xl border border-[#e4e7ee] p-3">
        <p className="font-black">{option.name} <span className="font-bold text-[#9297a4]">· {option.required ? "required" : "optional"} · {choices.length} choices</span></p>
        <p className="mt-2 flex flex-wrap gap-1.5">{choices.slice(0, 40).map((choice) => <span key={choice} className="rounded-full bg-[#f4eee9] px-2.5 py-1 text-[10px] font-bold text-[#59627b]">{choice}</span>)}{choices.length > 40 && <span className="px-1 py-1 text-[10px] font-bold text-[#9297a4]">+{choices.length - 40} more</span>}</p>
      </div>; })}</div> : <p className="mt-2 text-[#9297a4]">None besides the product&apos;s own studio options.</p>}
    </>}
  </div>;
}

function ProductPanel({ draft, editing, saving, savingLabel, imageUpload, onChange, onImageFile, onRetryImage, onClose, onSave }: { draft: Draft; editing: boolean; saving: boolean; savingLabel: string; imageUpload: ImageUpload | null; onChange: (draft: Draft) => void; onImageFile: (file: File) => boolean; onRetryImage: () => void; onClose: () => void; onSave: () => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const choose = (event: ChangeEvent<HTMLInputElement>) => { const file = event.target.files?.[0]; event.target.value = ""; if (!file || !onImageFile(file)) return; const reader = new FileReader(); reader.onload = () => onChange({ ...draft, image: String(reader.result) }); reader.readAsDataURL(file); };
  const isCard = draft.kind === "POSTCARD";
  const setVariant = (index: number, changes: Partial<VariantDraft>) => onChange({ ...draft, variants: draft.variants.map((variant, current) => current === index ? { ...variant, ...changes } : variant) });
  const setOption = (index: number, changes: Partial<OptionDraft>) => onChange({ ...draft, options: draft.options.map((option, current) => current === index ? { ...option, ...changes } : option) });
  return <div className="fixed inset-0 z-50"><button className="absolute inset-0 bg-[#182443]/25" onClick={onClose} aria-label="Close" /><section className="absolute bottom-0 right-0 top-0 w-full max-w-[460px] overflow-y-auto bg-white p-6 shadow-2xl sm:p-8"><button type="button" onClick={onClose} className="float-right text-xs font-black text-[#737b90]">Close</button><p className="pt-8 text-[10px] font-black tracking-widest text-[#ee5264]">DATABASE CATALOG</p><h2 className="mt-2 text-2xl font-black">{editing ? "Edit product" : "Add product"}</h2>
    <label className="mt-8 block text-sm font-black">Category<select value={draft.kind} onChange={(event) => { const kind = event.target.value as ProductKind; onChange({ ...draft, kind, provider: DEFAULT_POD_PROVIDER[kind], ...(editing ? {} : { photoCount: defaultPhotoCount(kind) }) }); }} className="field">{KIND_ORDER.map((kind) => <option key={kind} value={kind}>{PRODUCT_KIND_INFO[kind].admin}</option>)}</select><span className="mt-1 block text-[11px] font-bold text-[#9297a4]">Shown on {PRODUCT_KIND_INFO[draft.kind].path}</span></label>
    {draft.kind === "PHONE_CASE" ? <PrinteersLink value={draft.printeers} price={draft.price} onChange={(printeers) => onChange({ ...draft, provider: "PRINTEERS", printeers })} />
      : <label className="mt-4 block text-sm font-black">Print shop (POD)<select value={draft.provider} onChange={(event) => onChange({ ...draft, provider: event.target.value as PodProvider })} className="field">{POD_PROVIDERS.filter((provider) => provider !== "PRINTEERS").map((provider) => <option key={provider} value={provider}>{POD_PROVIDER_LABELS[provider]}</option>)}</select><span className="mt-1 block text-[11px] font-bold text-[#9297a4]">Saved on every order line so you know where to send it.</span></label>}
    <label className="mt-4 block text-sm font-black">Product name<input value={draft.name} onChange={(event) => onChange({ ...draft, name: event.target.value })} className="field" autoFocus /></label>
    <label className="mt-4 block text-sm font-black">Description<textarea value={draft.description} onChange={(event) => onChange({ ...draft, description: event.target.value })} className="field resize-none" rows={3} /></label>
    <label className="mt-4 block text-sm font-black">{!isCard && draft.variants.length ? "Base price (€) · used only without sizes" : "Price (€)"}<input value={draft.price} onChange={(event) => onChange({ ...draft, price: event.target.value })} type="number" min="0" step="0.01" className="field" /></label>
    {isCard ? <label className="mt-4 block text-sm font-black">Card template<select value={draft.templateSlug} onChange={(event) => onChange({ ...draft, templateSlug: event.target.value as CardTemplateSlug })} className="field">{CARD_TEMPLATE_SLUGS.map((slug) => <option key={slug} value={slug}>{TEMPLATE_NAMES[slug]}</option>)}</select><span className="mt-1 block text-[11px] font-bold text-[#9297a4]">Tradicional, Collage and Magazine are available for Cards only. Customers choose the card size (5 × 7&quot; or A5); size prices are set in Settings.</span></label> : <>
      <label className="mt-4 block text-sm font-black">Customer photos required<input value={draft.photoCount} onChange={(event) => onChange({ ...draft, photoCount: Math.min(MAX_PRODUCT_PHOTOS, Math.max(1, Math.round(Number(event.target.value) || 1))) })} type="number" min="1" max={MAX_PRODUCT_PHOTOS} className="field" /></label>
      <div className="mt-4 rounded-2xl border border-[#e4e7ee] p-4"><p className="text-sm font-black">Print file for customer photos</p><p className="mt-1 text-[11px] text-[#9297a4]">Optional. The print shop&apos;s recommended file size (300 dpi). Customers see it next to the upload button and get a warning if their photo is smaller.</p><div className="mt-3 grid grid-cols-[1fr_auto_1fr_auto] items-center gap-2"><input value={draft.printWidth} onChange={(event) => onChange({ ...draft, printWidth: event.target.value })} type="number" min="1" placeholder="Width" className="field !mt-0" aria-label="Print file width in pixels" /><span className="text-xs font-black text-[#9297a4]">×</span><input value={draft.printHeight} onChange={(event) => onChange({ ...draft, printHeight: event.target.value })} type="number" min="1" placeholder="Height" className="field !mt-0" aria-label="Print file height in pixels" /><span className="text-xs font-black text-[#9297a4]">px</span></div><label className="mt-2 flex items-center gap-2 text-xs font-bold"><input type="checkbox" checked={draft.transparentPng} onChange={(event) => onChange({ ...draft, transparentPng: event.target.checked })} className="accent-[#ee5264]" /> Recommend PNG with transparent background (clear cases)</label></div>
      <div className="mt-5 rounded-2xl border border-[#e4e7ee] p-4"><div className="flex items-center justify-between"><p className="text-sm font-black">{variantLabel(draft.kind).title}</p><button type="button" onClick={() => onChange({ ...draft, variants: [...draft.variants, { name: "", price: draft.price, photoCount: "", podSku: "", provider: "" }] })} className="text-xs font-black text-[#ee5264]">{variantLabel(draft.kind).add}</button></div><p className="mt-1 text-[11px] text-[#9297a4]">Optional. Each size (or pack / case type) has its own price; customers must pick one. &ldquo;Photos&rdquo; overrides the photo count for that size, e.g. 3 for a pack of 3 magnets. Put prices here, never in option choices.</p>{draft.variants.map((variant, index) => <div key={variant.id || index} className="mt-3 rounded-xl bg-[#fafbfc] p-3"><div className="grid grid-cols-[1fr_88px_auto] items-center gap-2"><input value={variant.name} onChange={(event) => setVariant(index, { name: event.target.value })} placeholder={variantLabel(draft.kind).placeholder} className="field !mt-0" aria-label="Size name" /><input value={variant.price} onChange={(event) => setVariant(index, { price: event.target.value })} type="number" min="0" step="0.01" placeholder="€" className="field !mt-0" aria-label="Size price" /><button type="button" onClick={() => onChange({ ...draft, variants: draft.variants.filter((_, current) => current !== index) })} className="text-xs font-black text-[#c94758]" aria-label="Remove size">✕</button></div><div className="mt-2 grid grid-cols-[72px_1fr_1fr] gap-2"><input value={variant.photoCount} onChange={(event) => setVariant(index, { photoCount: event.target.value })} type="number" min="1" max={MAX_PRODUCT_PHOTOS} placeholder="Photos" className="field !mt-0" aria-label="Photos for this size" /><input value={variant.podSku} onChange={(event) => setVariant(index, { podSku: event.target.value })} placeholder="Print shop SKU" className="field !mt-0" aria-label="Print shop SKU" /><select value={variant.provider} onChange={(event) => setVariant(index, { provider: event.target.value as PodProvider | "" })} className="field !mt-0" aria-label="Print shop for this size"><option value="">Same print shop</option>{POD_PROVIDERS.map((provider) => <option key={provider} value={provider}>{POD_PROVIDER_LABELS[provider]}</option>)}</select></div></div>)}</div>
      <div className="mt-4 rounded-2xl border border-[#e4e7ee] p-4"><div className="flex items-center justify-between"><p className="text-sm font-black">Customization options</p><button type="button" onClick={() => onChange({ ...draft, options: [...draft.options, { name: "", choices: "", required: true }] })} className="text-xs font-black text-[#ee5264]">+ Add option</button></div><p className="mt-1 text-[11px] text-[#9297a4]">Optional, e.g. Color: White, Black. Shown next to the product&apos;s own studio options.</p>{draft.options.map((option, index) => <div key={index} className="mt-3 rounded-xl bg-[#fafbfc] p-3"><div className="flex items-center gap-2"><input value={option.name} onChange={(event) => setOption(index, { name: event.target.value })} placeholder="Option name" className="field !mt-0" aria-label="Option name" /><button type="button" onClick={() => onChange({ ...draft, options: draft.options.filter((_, current) => current !== index) })} className="text-xs font-black text-[#c94758]" aria-label="Remove option">✕</button></div><textarea value={option.choices} onChange={(event) => setOption(index, { choices: event.target.value })} placeholder="Choices, separated by commas" rows={option.choices.length > 120 ? 4 : 1} className="field mt-2 resize-y" aria-label="Option choices" /><span className="mt-1 block text-[11px] font-bold text-[#9297a4]">{option.choices.split(",").filter((choice) => choice.trim()).length} choices</span><label className="mt-2 flex items-center gap-2 text-xs font-bold"><input type="checkbox" checked={option.required} onChange={(event) => setOption(index, { required: event.target.checked })} className="accent-[#ee5264]" /> Required</label></div>)}</div>
    </>}
    <button type="button" onClick={() => fileRef.current?.click()} className="mt-4 flex w-full items-center gap-3 rounded-2xl border border-dashed border-[#e7a59c] p-3 text-left"><span className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-[#fff0e8] text-[#ee5264]">{draft.image ? <img src={draft.image} alt="" className="h-full w-full object-cover" /> : "＋"}</span><span><span className="block text-sm font-black">{draft.image ? "Change image" : "Upload image"}</span><span className="block text-xs text-[#7c8191]">JPG, PNG or WebP · max 10 MB</span></span></button><input ref={fileRef} onChange={choose} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" />
    {imageUpload && <p role={imageUpload.state === "error" ? "alert" : "status"} className={`mt-2 flex flex-wrap items-center gap-2 text-xs font-bold ${imageUpload.state === "error" ? "text-[#c94758]" : imageUpload.state === "done" ? "text-[#24714b]" : "text-[#737b90]"}`}>{imageUpload.state === "uploading" && <Spinner size={12} />}{imageUpload.state === "uploading" ? imageUpload.message || "Uploading image…" : imageUpload.state === "done" ? "✓ Image uploaded — click Save to use it" : imageUpload.message}{imageUpload.state === "error" && draft.image && <button type="button" onClick={onRetryImage} className="rounded-full border border-[#f3c6c2] bg-white px-2.5 py-1 text-[11px] font-black text-[#c94758]">Retry upload</button>}</p>}
    <div className="mt-4 flex flex-wrap gap-5 text-sm font-black"><label className="flex items-center gap-2"><input type="checkbox" checked={draft.active} onChange={(event) => onChange({ ...draft, active: event.target.checked })} className="accent-[#ee5264]" /> Visible on the storefront</label><label className="flex items-center gap-2"><input type="checkbox" checked={draft.featured} onChange={(event) => onChange({ ...draft, featured: event.target.checked })} className="accent-[#ee5264]" /> Featured</label></div>
    <button type="button" disabled={saving} onClick={onSave} className="mt-7 flex w-full items-center justify-center gap-2 rounded-full bg-[#ee5264] px-5 py-3.5 text-sm font-black text-white disabled:cursor-wait disabled:opacity-60">{saving ? <><Spinner size={15} />{savingLabel}</> : "Save"}</button></section></div>;
}

type PrinteersGroup = { reference: string; name: string; private: boolean; price: number | null; suggestedRetailPrice: number | null; approved: ApprovedPhoneCase | null };
type PrinteersSetup = { environment: "test" | "live"; problem: string | null; connected: boolean; productgroups: PrinteersGroup[] };
type PrinteersModel = { reference: string; name: string; backorder: boolean };
const euros = (cents: number | null) => (cents === null ? "—" : `${(cents / 100).toFixed(2).replace(".", ",")} €`);

// Phone cases are made by Printeers. The product is linked to one Printeers product group
// (e.g. Soft TPU cases) per environment; customers then pick their phone model from that
// group's live product list. References differ between the test and live environments.
// The three client-approved case types are listed first; any other group gets a warning.
function PrinteersLink({ value, price, onChange }: { value: { test: string; live: string }; price: string; onChange: (value: { test: string; live: string }) => void }) {
  const [setup, setSetup] = useState<PrinteersSetup | null>(null);
  const [failed, setFailed] = useState("");
  useEffect(() => {
    let active = true;
    fetch("/api/admin/printeers", { cache: "no-store" }).then((response) => response.json()).then((body) => { if (active) setSetup(body); }).catch(() => { if (active) setFailed("Printeers could not be reached"); });
    return () => { active = false; };
  }, []);
  const env = setup?.environment || "test";
  const current = value[env];
  const other = env === "test" ? value.live : value.test;
  const chosen = setup?.productgroups.find((group) => group.reference === current);
  const approved = setup?.productgroups.filter((group) => group.approved) || [];
  const others = setup?.productgroups.filter((group) => !group.approved) || [];
  const selling = validPrice(price) ? toCents(price) : null;
  const margin = selling !== null && chosen?.price != null ? selling - chosen.price : null;
  return <div className="mt-4 rounded-2xl border border-[#e4e7ee] p-4">
    <p className="text-sm font-black">Print shop (POD): Printeers</p>
    <p className="mt-1 text-[11px] leading-4 text-[#9297a4]">Phone cases are always sent to Printeers. Link this product to a Printeers product group; customers then choose their phone model from that group. Environment in use: <b>{env === "live" ? "production" : "test"}</b>.</p>
    {!setup && !failed && <p className="mt-3 text-[11px] font-bold text-[#737b90]">Loading Printeers product groups…</p>}
    {(failed || setup?.problem) && <p className="mt-3 rounded-lg bg-[#fff6e0] px-2.5 py-1.5 text-[11px] font-bold text-[#8a5a00]">{failed || setup?.problem}. Until it is linked and connected, this product keeps using its own &quot;Modelo&quot; list.</p>}
    {setup?.connected && <label className="mt-3 block text-xs font-black">Printeers product group ({env === "live" ? "production" : "test"})
      <select value={current} onChange={(event) => onChange({ ...value, [env]: event.target.value })} className="field">
        <option value="">Not linked</option>
        <optgroup label="Approved case types">{approved.map((group) => <option key={group.reference} value={group.reference} title={APPROVED_PHONE_CASES[group.approved!]}>✓ {group.name}</option>)}</optgroup>
        <optgroup label="Other Printeers groups (not approved)">{others.map((group) => <option key={group.reference} value={group.reference}>{group.name}{group.private ? " (private)" : ""}</option>)}</optgroup>
        {current && !chosen && <option value={current}>{current} (not found)</option>}
      </select>
    </label>}
    {chosen && !chosen.approved && <p className="mt-2 rounded-lg bg-[#fff6e0] px-2.5 py-1.5 text-[11px] font-bold text-[#8a5a00]">Not one of the approved case types ({Object.values(APPROVED_PHONE_CASES).join("; ")}). Check this is the case you want to sell.</p>}
    {chosen && <div className="mt-2 grid grid-cols-3 gap-2 rounded-xl bg-[#fafbfc] p-2.5 text-[11px]">
      <span><span className="block text-[#9297a4]">Printeers cost</span><b>{euros(chosen.price)}</b></span>
      <span><span className="block text-[#9297a4]">Your price</span><b>{euros(selling)}</b></span>
      <span><span className="block text-[#9297a4]">Margin</span><b className={margin !== null && margin <= 0 ? "text-[#c94758]" : ""}>{margin === null ? "—" : `${euros(margin)}${selling ? ` · ${Math.round((margin / selling) * 100)}%` : ""}`}</b></span>
      <span className="col-span-3 text-[10px] leading-4 text-[#9297a4]">Printeers cost is the lowest model price (VAT excl.; suggested retail {euros(chosen.suggestedRetailPrice)}). Margin = your price − cost, before VAT, shipping and payment fees. Change your price in the Price field.</span>
    </div>}
    {current && setup?.connected && <PrinteersModels group={current} />}
    {other && <p className="mt-2 text-[11px] text-[#9297a4]">{env === "live" ? "Test" : "Production"} environment: linked to <code>{other}</code>.</p>}
  </div>;
}

// The phone models customers can choose for the linked group (from Printeers; read only).
function PrinteersModels({ group }: { group: string }) {
  const [models, setModels] = useState<PrinteersModel[] | null>(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  useEffect(() => {
    let active = true;
    setModels(null); setError("");
    fetch(`/api/admin/printeers?group=${encodeURIComponent(group)}`, { cache: "no-store" }).then(async (response) => {
      const body = await response.json();
      if (!active) return;
      if (!response.ok) setError(body.error || "Printeers could not be reached"); else setModels(body.models);
    }).catch(() => { if (active) setError("Printeers could not be reached"); });
    return () => { active = false; };
  }, [group]);
  if (error) return <p className="mt-2 text-[11px] font-bold text-[#c94758]">Phone models: {error}</p>;
  if (!models) return <p className="mt-2 text-[11px] font-bold text-[#737b90]">Loading phone models…</p>;
  const term = search.trim().toLowerCase();
  const shown = term ? models.filter((model) => model.name.toLowerCase().includes(term)) : models;
  const backorders = models.filter((model) => model.backorder).length;
  return <div className="mt-2 rounded-xl border border-[#e4e7ee] p-2.5 text-[11px]">
    <button type="button" onClick={() => setOpen(!open)} className="flex w-full items-center justify-between font-black"><span>{models.length} phone models available{backorders ? ` · ${backorders} on backorder` : ""}</span><span className="text-[#ee5264]">{open ? "Hide" : "Show"}</span></button>
    {open && <>
      <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search model" className="field !mt-2 !py-1.5 text-xs" aria-label="Search phone model" />
      <ul className="mt-2 max-h-56 overflow-y-auto">{shown.map((model) => <li key={model.reference} className="flex justify-between gap-2 border-b border-[#eef0f4] py-1 last:border-0"><span>{model.name}{model.backorder && <span className="ml-1 text-[#b07400]">· backorder</span>}</span><code className="text-[#9297a4]">{model.reference}</code></li>)}</ul>
      <p className="mt-2 text-[10px] leading-4 text-[#9297a4]">The list comes from Printeers and updates automatically: models that Printeers stops selling disappear from the shop. Backorder models can be ordered but may ship a few days later.</p>
    </>}
  </div>;
}
