"use client";

import { ChangeEvent, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useDispatch, useSelector } from "react-redux";
import { Icon } from "@/components/icons";
import { LoadingButton, holdWhileNavigating } from "@/components/loading-button";
import { PageIntro, SiteFooter, SiteHeader } from "@/components/site";
import { MAGNET_SAMPLE_PHOTOS } from "@/lib/data";
import { captureStudioPreview } from "@/lib/capture-preview";
import { caseWindow, drawCasePreview } from "@/lib/case-preview";
import { PackBanner } from "@/components/pack-banner";
import { bundleVariantFromUrl, useBundleMode } from "@/lib/bundle-mode";
import { trackPixel } from "@/lib/meta-pixel";
import { trackPinterestAddToCart } from "@/lib/pinterest";
import { CROP_LIMITS, DEFAULT_CROP, cropRect, mmToPx, normalizeCrop, normalizeMugCrops, type ImageCrop, type MugCrops } from "@/lib/crop";
import { studioPhotoTarget, unavailableCombination } from "@/lib/pod/catalog";
import { minimumPhotoSize, photoEnlargement, photoQuality, type PhotoQuality } from "@/lib/print-quality";
import { CALENDAR_COVER_INDEX, CALENDAR_PHOTOS, MAX_PRODUCT_PHOTOS, MAX_SELECTION_PHOTOS, podProviderFor, productPrintFile, requiredPhotoCount, type CatalogProduct, type PrintFile, type StudioProductKind } from "@/lib/products";
import { MAX_UPLOAD_MB, UPLOAD_ACCEPT, UPLOAD_FORMATS, photoGuide, prepareUpload, type PhotoGuide } from "@/lib/image-guide";
import { RootState, defaultCardCustomization, saveCartItem, type CatalogSelection, type ProductSelection } from "@/lib/store";
import { CalendarPhotoControls, CalendarPhotoFrame } from "@/components/calendar-photo-frame";
import { DEFAULT_PLACEMENT, normalizePlacement, placementFromCrop, placePhoto, startingPlacement, viewZoom, type PhotoPlacement } from "@/lib/photo-frame";
import { webImage } from "@/lib/web-image";
import { PosterHanger, hangerColorFrom, orientationFrom } from "@/components/poster-hanger";
import { PublishedProducts, catalogImage, catalogImageAlt, useCatalogProducts } from "@/components/published-products";

// Every studio sells the products created in admin → Products for its category:
// sizes, prices and options come from the database; the studio adds the photo
// upload and a live preview for that kind of product.

const formatCents = (cents: number) => (cents / 100).toFixed(2).replace(".", ",") + " €";

// Reads the chosen photo (photos over MAX_UPLOAD_MB are optimised in the browser so the upload at checkout
// always fits; see lib/image-guide.ts).
function readPhoto(event: ChangeEvent<HTMLInputElement>, onRead: (value: string) => void, onError: (failed: boolean) => void) {
  const file = event.target.files?.[0];
  // Allow choosing the same file again after replacing it.
  event.target.value = "";
  if (!file) return;
  onError(false);
  if (!/^image\/(jpeg|png)$/.test(file.type)) { onError(true); return; }
  prepareUpload(file).then(onRead, () => onError(true));
}

function UploadButton({ photo, onPhoto, es, label }: { photo: string | null; onPhoto: (value: string) => void; es: boolean; label?: string }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [failed, setFailed] = useState(false);
  return <>
    <button type="button" onClick={() => inputRef.current?.click()} className="focus-ring mt-3 flex w-full items-center gap-3 rounded-2xl border border-dashed border-[#e7a59c] bg-white p-3 text-left transition hover:bg-[#fff0e8]"><span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#fff0e8] text-[#ee5264]"><Icon name="plus" size={18} /></span><span><span className="block text-sm font-black">{label || (photo ? (es ? "Cambiar fotografía" : "Alterar fotografia") : (es ? "Subir una fotografía" : "Carregar uma fotografia"))}</span><span className="mt-0.5 block text-xs text-[#7c8191]">{es ? "JPG o PNG" : "JPG ou PNG"} · {es ? "la vista previa se actualiza aquí" : "a pré-visualização atualiza aqui"}</span></span></button>
    <input ref={inputRef} type="file" accept={UPLOAD_ACCEPT} className="hidden" onChange={(event) => readPhoto(event, onPhoto, setFailed)} />
    {failed && <p role="alert" className="mt-2 rounded-lg bg-[#fff0e8] px-2.5 py-1.5 text-[11px] font-bold text-[#c94758]">{es ? "No hemos podido abrir esta foto. Sube una imagen JPG o PNG." : "Não conseguimos abrir esta foto. Carrega uma imagem JPG ou PNG."}</p>}
  </>;
}

// Pixel sizes of the customer's photos (data URLs or links), measured in the browser.
function usePhotoSizes(photos: (string | null)[]) {
  const key = photos.join("|");
  const [sizes, setSizes] = useState<Record<string, { width: number; height: number }>>({});
  useEffect(() => {
    let active = true;
    for (const photo of photos) {
      if (!photo || sizes[photo]) continue;
      const image = new Image();
      image.onload = () => { if (active) setSizes((current) => ({ ...current, [photo]: { width: image.naturalWidth, height: image.naturalHeight } })); };
      image.src = photo;
    }
    return () => { active = false; };
  // `key` stands for the photos; `sizes` is only read to skip photos already measured.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return sizes;
}

// The worst photo for its print file: "too_small" (cannot be ordered) or "low" (can be ordered once the
// customer confirms they accept a less sharp print), with the size that prints sharp; null when every
// photo is good enough or its size is not known yet.
// placementAt: calendars and phone cases, where a photo has a frame (in print pixels) and its placement in it.
type PlacedSlot = { frame: { width: number; height: number }; placement: PhotoPlacement };
function photoCheck(photos: (string | null)[], sizes: Record<string, { width: number; height: number }>, printFile: (PrintFile & { fit?: "cover" | "contain" }) | null, zoom = 1, placementAt?: (index: number) => PlacedSlot): { level: Extract<PhotoQuality, "low" | "too_small">; index: number; size: { width: number; height: number }; minimum: { width: number; height: number } } | null {
  if (!printFile && !placementAt) return null;
  let worst: ReturnType<typeof photoCheck> = null;
  for (const [index, photo] of photos.entries()) {
    const size = photo ? sizes[photo] : null;
    if (!size) continue;
    const slot = placementAt?.(index);
    const enlargement = slot ? placePhoto(size, slot.frame, slot.placement).scale : printFile ? photoEnlargement(size, printFile, zoom) : 0;
    const level = photoQuality(enlargement);
    // For a placed photo: this same photo, placed the same way, with enough pixels to print sharp.
    const minimum = slot ? minimumPhotoSize({ width: size.width * enlargement, height: size.height * enlargement }) : minimumPhotoSize(printFile!);
    if (level === "too_small" || (level === "low" && !worst)) worst = { level, index, size, minimum };
    if (worst?.level === "too_small") break;
  }
  return worst;
}

// The print shop's recommended file for the product (set in admin → Products),
// with a warning when the uploaded photo is smaller than recommended.
// Every upload field shows the recommended size (from the print shop specification), the accepted formats
// and the file size limit. printFile without `dpi` (admin-set files, phone case print areas) is 300 dpi.
function PrintFileNote({ printFile, photo, es }: { printFile: (PrintFile & { dpi?: number | null; fit?: "contain" }) | null; photo: string | null; es: boolean }) {
  const [measured, setMeasured] = useState<{ src: string; width: number; height: number } | null>(null);
  useEffect(() => {
    if (!photo || !printFile) return;
    let active = true;
    const image = new Image();
    image.onload = () => { if (active) setMeasured({ src: photo, width: image.naturalWidth, height: image.naturalHeight }); };
    image.src = photo;
    return () => { active = false; };
  }, [photo, printFile]);
  const formats = <p className="text-[#9297a4]">{es ? `Formatos: ${UPLOAD_FORMATS} · hasta ${MAX_UPLOAD_MB} MB (las fotos más grandes se optimizan automáticamente).` : `Formatos: ${UPLOAD_FORMATS} · até ${MAX_UPLOAD_MB} MB (as fotos maiores são otimizadas automaticamente).`}</p>;
  if (!printFile) return <div className="mt-2 text-[11px] leading-5">{formats}</div>;
  const { width, height, transparentPng } = printFile;
  const dpi = printFile.dpi === undefined ? 300 : printFile.dpi;
  const orientation = width === height ? "" : width < height ? (es ? ", en vertical" : ", na vertical") : (es ? ", en horizontal" : ", na horizontal");
  const size = measured && measured.src === photo ? measured : null;
  // Smaller than the file it is cut into (as it is: photos are never rotated).
  const tooSmall = size && photoEnlargement(size, printFile) > 1;
  const level = size ? photoQuality(photoEnlargement(size, printFile)) : "good";
  const minimum = minimumPhotoSize(printFile);
  return <div className="mt-2 space-y-1.5 text-[11px] leading-5">
    <p className="text-[#737b90]"><span className="font-black text-[#182443]">{es ? "Tamaño recomendado:" : "Tamanho recomendado:"}</span> {width} × {height} px{dpi ? ` (${dpi} ppp)` : ""}{orientation}.{transparentPng ? (es ? " Usa PNG con fondo transparente si quieres que la funda se vea a través del diseño." : " Usa PNG com fundo transparente se quiseres que a capa se veja através do design.") : ""}</p>
    {formats}
    {size && level === "too_small" ? <p role="alert" className="rounded-lg bg-[#fff0e8] px-2.5 py-1.5 font-bold text-[#c94758]">{es ? `Tu foto mide ${size.width} × ${size.height} px: es demasiado pequeña para imprimirla en este tamaño. Sube una foto más grande (recomendado: al menos ${minimum.width} × ${minimum.height} px).` : `A tua foto tem ${size.width} × ${size.height} px: é demasiado pequena para imprimir neste tamanho. Carrega uma foto maior (recomendado: pelo menos ${minimum.width} × ${minimum.height} px).`}</p>
      : size && level === "low" ? <p role="status" className="rounded-lg bg-[#fff6e0] px-2.5 py-1.5 font-bold text-[#8a5a00]">{es ? `Tu foto mide ${size.width} × ${size.height} px, menos de lo recomendado (${minimum.width} × ${minimum.height} px): se puede imprimir, pero se verá menos nítida. Para el mejor resultado, sube una foto más grande.` : `A tua foto tem ${size.width} × ${size.height} px, menos do que o recomendado (${minimum.width} × ${minimum.height} px): pode ser impressa, mas ficará menos nítida. Para o melhor resultado, carrega uma foto maior.`}</p>
      : tooSmall && <p role="status" className="rounded-lg bg-[#fff6e0] px-2.5 py-1.5 font-bold text-[#8a5a00]">{es ? `Tu foto mide ${size.width} × ${size.height} px, algo menos de lo recomendado: puede verse un poco menos nítida.` : `A tua foto tem ${size.width} × ${size.height} px, um pouco menos do que o recomendado: pode ficar ligeiramente menos nítida.`}</p>}
  </div>;
}

// Long model lists read better grouped by brand ("iPhone", "Samsung", "Google Pixel").
function choiceGroups(choices: string[]) {
  const groups = new Map<string, string[]>();
  for (const choice of choices) {
    const brand = /^google pixel/i.test(choice) ? "Google Pixel" : choice.split(" ")[0];
    groups.set(brand, [...(groups.get(brand) || []), choice]);
  }
  return groups.size > 1 && groups.size <= 12 && Array.from(groups.values()).every((items) => items.length > 1) ? Array.from(groups.entries()) : null;
}

// Adds a studio product to the cart (or replaces the line being edited via ?edit=<id>).
function useStudioCart(kind: StudioProductKind) {
  const router = useRouter();
  const dispatch = useDispatch();
  const items = useSelector((state: RootState) => state.cart.items);
  const delivery = useSelector((state: RootState) => state.cart.card.delivery);
  const [editId, setEditId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  // Opened from a promotional pack: the product is added for that pack (lib/bundles.ts).
  const pack = useBundleMode();

  useEffect(() => { setEditId(new URLSearchParams(window.location.search).get("edit")); }, []);
  const editingItem = editId ? items.find((item) => item.id === editId && item.product?.productKind === kind) : undefined;

  const addLock = useRef(false);
  // draw: a studio that draws the picture of its design itself (phone cases); the page is captured otherwise.
  const addToCart = async (product: ProductSelection, draw?: () => Promise<string | null>) => {
    // A ref, not state: a second click in the same moment must not start a second add.
    if (addLock.current) return;
    addLock.current = true;
    setAdding(true);
    try {
      // The studio's own picture of the finished design, kept with the item for the cart and order pages.
      const preview = (await draw?.()) ?? await captureStudioPreview();
      // A pack's product keeps its pack and the quantity the pack defines; editing keeps the pack it was in.
      const bundle = pack ? { id: pack.bundle.id, itemId: pack.item.id, instance: pack.instance, name: pack.bundle.name } : editingItem?.bundle ?? null;
      const draft = { id: editingItem?.id, quantity: pack ? pack.item.quantity : editingItem?.quantity, bundle, product: { ...product, preview }, card: { ...defaultCardCustomization(), delivery } };
      // No account needed: a guest's cart is kept in this browser and merged into their account if they sign
      // in later (components/cart-synchronizer.tsx); they can also pay as a guest (app/checkout/page.tsx).
      if (!editingItem) trackPinterestAddToCart(product.priceCents / 100);
      if (!editingItem) trackPixel("AddToCart", { content_ids: [product.productId], content_name: product.name, content_type: "product", currency: "EUR", value: product.priceCents / 100, contents: [{ id: product.productId, quantity: 1 }] });
      dispatch(saveCartItem(draft));
      // A pack's product goes back to its pack, to customise the next one.
      router.push(bundle ? `/bundles/${pack?.bundle.slug ?? bundle.id}?instance=${encodeURIComponent(bundle.instance)}` : "/cart");
      // Stay busy (button disabled) while the cart page loads; restored if it never does.
      await holdWhileNavigating();
    } finally {
      addLock.current = false;
      setAdding(false);
    }
  };

  return { editing: editingItem?.product ?? undefined, addToCart, adding };
}

// Short required lists start on their first choice; long ones (phone models)
// must be picked by the customer so nobody orders the wrong model by accident.
const optionDefaults = (product: CatalogProduct) => Object.fromEntries(product.options.map((option) => { const choices = option.config?.choices || []; return [option.key, option.required && choices.length <= 8 ? choices[0] || "" : ""]; }));

// Database products of one category. ?product=<id> selects one, otherwise the
// first (featured first) product is shown.
function useStudioCatalog(kind: StudioProductKind) {
  const catalog = useCatalogProducts(kind);
  const [requestedId, setRequestedId] = useState<string | null>(null);
  // Customising a product of a promotional pack: the pack fixes the size.
  const [lockedVariantId, setLockedVariantId] = useState<string | null>(null);
  const [config, setConfig] = useState<{ productId: string | null; variantId: string | null; options: Record<string, string> }>({ productId: null, variantId: null, options: {} });

  useEffect(() => { setRequestedId(new URLSearchParams(window.location.search).get("product")); setLockedVariantId(bundleVariantFromUrl()); }, []);

  const requested = requestedId ? catalog.products.find((product) => product.id === requestedId) || null : null;
  const unavailable = Boolean(requestedId && !catalog.loading && !catalog.error && !requested);
  const selected = requested || catalog.products[0] || null;

  useEffect(() => {
    if (!selected || config.productId === selected.id) return;
    setConfig({ productId: selected.id, variantId: selected.variants[0]?.id ?? null, options: optionDefaults(selected) });
  }, [selected, config.productId]);

  // The pack's size, once the product is known (a size that no longer exists is ignored: the server refuses it).
  useEffect(() => {
    if (lockedVariantId && selected?.variants.some((item) => item.id === lockedVariantId) && config.productId === selected.id && config.variantId !== lockedVariantId) setConfig((value) => ({ ...value, variantId: lockedVariantId }));
  }, [lockedVariantId, selected, config.productId, config.variantId]);

  const select = (product: CatalogProduct) => {
    setRequestedId(product.id);
    const url = new URL(window.location.href);
    url.searchParams.set("product", product.id);
    url.searchParams.delete("edit");
    window.history.replaceState(null, "", url.pathname + url.search);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const applyEdit = (selection: CatalogSelection) => {
    setRequestedId(selection.productId);
    setConfig({ productId: selection.productId, variantId: selection.variantId, options: selection.options });
  };

  // One ViewContent per product shown (not per size change).
  const viewed = useRef<string | null>(null);
  useEffect(() => {
    if (!selected || viewed.current === selected.id) return;
    viewed.current = selected.id;
    const prices = selected.variants.length ? selected.variants.map((item) => item.priceCents) : [selected.basePriceCents];
    trackPixel("ViewContent", { content_ids: [selected.id], content_name: selected.name, content_type: "product", currency: "EUR", value: Math.min(...prices) / 100 });
  }, [selected]);

  // Sizes the print shop really makes (checked with the same mapping the server uses): a size it never makes
  // is not offered at all, and one it makes in a single orientation switches the orientation by itself.
  // Mugs and phone cases are checked against their own colour / model lists instead.
  const checksSizes = Boolean(selected && selected.kind !== "MUG" && selected.kind !== "PHONE_CASE");
  const combination = (variantName: string | null, options: Record<string, string>) => selected ? unavailableCombination({ kind: selected.kind, provider: podProviderFor(selected.kind, selected.metadata?.provider), productName: selected.name, variantName, podSku: null, options, photoCount: 1, cardSize: null, cardSku: null }) : null;
  // While customising a pack's product only the pack's size is offered.
  const lockedAvailable = Boolean(lockedVariantId && selected?.variants.some((item) => item.id === lockedVariantId));
  const variants = selected ? selected.variants.filter((item) => (!lockedAvailable || item.id === lockedVariantId) && (!checksSizes || combination(item.name, config.options)?.reason !== "size")) : [];

  useEffect(() => {
    if (!selected || config.productId !== selected.id || !checksSizes) return;
    const current = selected.variants.find((item) => item.id === config.variantId) || null;
    // A size that cannot be made at all (e.g. one left in admin by mistake): move to the first one that can.
    if (current && !variants.some((item) => item.id === current.id) && variants[0]) { setConfig((value) => ({ ...value, variantId: variants[0].id })); return; }
    const problem = combination(current?.name ?? null, config.options);
    if (problem?.reason !== "orientation") return;
    const option = selected.options.find((item) => /orienta/i.test(item.key) || /orienta/i.test(item.name));
    const choice = option?.config?.choices?.find((value) => value.toLowerCase() === problem.available.toLowerCase());
    if (option && choice) setConfig((value) => ({ ...value, options: { ...value.options, [option.key]: choice } }));
  // `combination` and `variants` are derived from the values listed.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, config, checksSizes]);

  const ready = Boolean(selected && config.productId === selected.id);
  const variant = selected?.variants.find((item) => item.id === config.variantId) || null;
  const priceCents = selected ? variant?.priceCents ?? (selected.variants.length ? null : selected.basePriceCents) : null;
  const options = selected ? Object.fromEntries(selected.options.map((option) => [option.key, config.options[option.key] || ""])) : {};
  const missingOption = selected?.options.find((option) => option.required && !options[option.key]) || null;
  // Value of the admin option whose name matches, e.g. "Marco" or "Modelo".
  const optionValue = (pattern: RegExp) => {
    const option = selected?.options.find((item) => pattern.test(item.name) || pattern.test(item.key));
    return option ? options[option.key] || null : null;
  };
  const hasOption = (pattern: RegExp) => Boolean(selected?.options.some((item) => pattern.test(item.name) || pattern.test(item.key)));

  const toSelection = (photos: (string | null)[], studioOptions: Record<string, string>, extra: Partial<CatalogSelection> = {}): CatalogSelection | null => {
    if (!selected || priceCents === null) return null;
    const chosen = Object.fromEntries(Object.entries({ ...studioOptions, ...options }).filter(([, value]) => value));
    return { ...extra, kind: "CATALOG", productKind: kind, productId: selected.id, variantId: variant?.id ?? null, options: chosen, photos, name: selected.name, detail: [variant?.name, ...Object.values(chosen)].filter(Boolean).join(" · "), image: selected.images[0]?.asset.url || null, priceCents };
  };

  return {
    catalog,
    selected,
    unavailable,
    ready,
    variant,
    priceCents,
    options,
    missingOption,
    optionValue,
    hasOption,
    // The sizes offered: only those the print shop makes.
    variants,
    // Size that exists in one orientation only: shown next to the orientation choice.
    orientationNote: (() => {
      const key = selected?.options.find((item) => /orienta/i.test(item.key) || /orienta/i.test(item.name))?.key;
      if (!checksSizes || !variant || !key) return null;
      const onlyIn = (orientation: string) => combination(variant.name, { ...config.options, [key]: orientation === "Vertical" ? "Horizontal" : "Vertical" })?.reason === "orientation";
      return onlyIn("Vertical") ? "Vertical" : onlyIn("Horizontal") ? "Horizontal" : null;
    })(),
    photoCount: selected ? requiredPhotoCount(selected, variant) : 1,
    printFile: selected ? productPrintFile(selected.metadata) : null,
    // Recommended photo size for the chosen size and options, from the print shop specification
    // (lib/image-guide.ts). Calendars: "cover" or "month". Shown when admin set no print file.
    // studioOptions: the studio's own choices (e.g. the mug colour), as sent with the order.
    guide: (slot: "photo" | "cover" | "month" = "photo", studioOptions: Record<string, string> = {}): PhotoGuide | null => selected ? photoGuide({ kind: selected.kind, provider: podProviderFor(selected.kind, selected.metadata?.provider), productName: selected.name, variantName: variant?.name ?? null, podSku: null, options: Object.fromEntries(Object.entries({ ...studioOptions, ...options }).filter(([, value]) => value)), photoCount: 1, cardSize: null, cardSku: null }, slot) : null,
    image: selected?.images[0]?.asset.url || null,
    select,
    applyEdit,
    setVariant: (variantId: string) => setConfig((current) => ({ ...current, variantId })),
    setOption: (key: string, value: string) => setConfig((current) => ({ ...current, options: { ...current.options, [key]: value } })),
    toSelection,
  };
}

type StudioCatalog = ReturnType<typeof useStudioCatalog>;

// Selected database product: its details, sizes and admin-defined options,
// plus the loading / empty / error states of the category.
type VariantName = (variant: CatalogProduct["variants"][number]) => string;

type OptionFilter = (option: CatalogProduct["options"][number]) => boolean;

function CatalogControls({ studio, es, sizeLabel, variantName, hideOption }: { studio: StudioCatalog; es: boolean; sizeLabel?: string; variantName?: VariantName; hideOption?: OptionFilter }) {
  const { selected, catalog } = studio;
  if (catalog.loading && !selected) return <div className="mt-6 space-y-3" aria-label={es ? "Cargando producto" : "A carregar produto"}><div className="h-20 animate-pulse rounded-2xl bg-[#f6ece6]" /><div className="h-14 animate-pulse rounded-2xl bg-[#f6ece6]" /><div className="h-14 animate-pulse rounded-2xl bg-[#f6ece6]" /></div>;
  if (catalog.error && !selected) return <div role="alert" className="mt-6 rounded-2xl border border-[#f3c6c2] bg-[#fff0e8] p-4 text-sm font-bold text-[#c94758]">{catalog.error}<button type="button" onClick={catalog.reload} className="mt-3 block rounded-full bg-white px-4 py-2 text-xs font-black text-[#182443] shadow-sm">{es ? "Reintentar" : "Tentar novamente"}</button></div>;
  if (!selected) return <div className="mt-6 rounded-2xl border border-dashed border-[#e7cfc6] bg-[#fffaf5] p-5 text-center"><p className="text-sm font-black text-[#182443]">{es ? "Muy pronto disponible" : "Disponível muito em breve"}</p><p className="mt-1 text-xs leading-5 text-[#737b90]">{es ? "Estamos preparando este producto. Vuelve pronto o escríbenos si quieres un encargo especial." : "Estamos a preparar este produto. Volta em breve ou escreve-nos para uma encomenda especial."}</p></div>;
  const description = selected.kind === "WALL_ART"
  ? selected.description?.replace(/\.?\s+Características:/, ".\n\nCaracterísticas:")
    : selected.description;
  return <div className="mt-6 space-y-6">
    {studio.unavailable && <p role="status" className="rounded-xl border border-[#f3c6c2] bg-[#fff0e8] px-3 py-2.5 text-xs font-bold text-[#c94758]">{es ? "El producto que buscabas ya no está disponible. Te mostramos otro de la misma categoría." : "O produto que procuravas já não está disponível. Mostramos-te outro da mesma categoria."}</p>}
    <div className="flex gap-3 rounded-2xl border border-[#e8d5cc] bg-[#fff6f0] p-3">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={catalogImage(selected)} alt={catalogImageAlt(selected, es)} className="h-16 w-16 shrink-0 rounded-xl object-cover" />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-black text-[#182443]">{selected.name}</p>
        {description && <p className={`mt-1 text-xs leading-5 text-[#6c584c] ${selected.kind === "WALL_ART" ? "whitespace-pre-line" : ""}`}>{description}</p>}
        {catalog.products.length > 1 && <a href="#catalog" className="mt-1.5 inline-block text-[11px] font-black text-[#182443] underline underline-offset-2 hover:text-[#ee5264]">{es ? "Ver otros productos" : "Ver outros produtos"}</a>}
      </div>
    </div>
    {studio.variants.length > 0 && <fieldset>
      <legend className="text-sm font-black">{sizeLabel || (es ? "Tamaño" : "Tamanho")}</legend>
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
        {studio.variants.map((variant) => <button key={variant.id} type="button" onClick={() => studio.setVariant(variant.id)} aria-pressed={studio.variant?.id === variant.id} className={`focus-ring rounded-xl border p-3 text-left transition ${studio.variant?.id === variant.id ? "border-[#ee5264] bg-[#fff0e8]" : "border-[#dfd3cc] hover:border-[#ee5264]"}`}><span className="block text-sm font-black text-[#182443]">{variantName ? variantName(variant) : variant.name}</span><span className="mt-1 block text-xs font-black text-[#ee5264]">{formatCents(variant.priceCents)}</span></button>)}
      </div>
    </fieldset>}
    {selected.options.filter((option) => !hideOption?.(option)).map((option) => {
      const choices = option.config?.choices || [];
      const value = studio.options[option.key] || "";
      const legend = <>{option.name}{option.required ? "" : <span className="font-bold text-[#9297a4]"> · {es ? "opcional" : "opcional"}</span>}</>;
      // Long lists (e.g. phone models) use a dropdown.
      if (choices.length > 8) {
        const groups = choiceGroups(choices);
        const list = (items: string[]) => items.map((choice) => <option key={choice} value={choice}>{choice}</option>);
        return <label key={option.id} className="block text-sm font-black">{legend}<select value={value} onChange={(event) => studio.setOption(option.key, event.target.value)} className="focus-ring mt-2 w-full rounded-xl border border-[#dfd3cc] bg-white p-3 text-sm font-bold text-[#182443]"><option value="" disabled={option.required}>{option.required ? (es ? "Elige una opción…" : "Escolhe uma opção…") : (es ? "Sin elegir" : "Sem escolha")}</option>{groups ? groups.map(([label, items]) => <optgroup key={label} label={label}>{list(items)}</optgroup>) : list(choices)}</select></label>;
      }
      const onlyOne = /orienta/i.test(option.key) || /orienta/i.test(option.name) ? studio.orientationNote : null;
      return <fieldset key={option.id}>
        <legend className="text-sm font-black">{legend}</legend>
        {onlyOne && <p className="mt-1 text-[11px] font-bold text-[#8a5a00]">{es ? `Este tamaño solo se fabrica en ${onlyOne.toLowerCase()}.` : `Este tamanho só é fabricado na ${onlyOne.toLowerCase()}.`}</p>}
        <div className="mt-3 flex flex-wrap gap-2">
          {choices.map((choice) => <button key={choice} type="button" onClick={() => studio.setOption(option.key, value === choice && !option.required ? "" : choice)} aria-pressed={value === choice} className={`focus-ring rounded-xl border px-3 py-2 text-xs font-black transition ${value === choice ? "border-[#ee5264] bg-[#fff0e8] text-[#ee5264]" : "border-[#dfd3cc] hover:border-[#ee5264]"}`}>{choice}</button>)}
        </div>
      </fieldset>;
    })}
  </div>;
}

type StudioAction = { label: string; busy: boolean; disabled?: boolean; hint?: string; onClick: (more?: Partial<CatalogSelection>) => unknown; photos: (string | null)[]; printFile: PrintFile | null; placementAt?: (index: number) => PlacedSlot; zoom?: number; options: Record<string, string> };

// Add-to-cart action for the selected product.
function catalogAction(studio: StudioCatalog, cart: ReturnType<typeof useStudioCart>, es: boolean, photos: (string | null)[], studioOptions: Record<string, string>, extra: { selection?: Partial<CatalogSelection>; hint?: string; printFile?: PrintFile | null; placementAt?: (index: number) => PlacedSlot; zoom?: number; draw?: () => Promise<string | null> } = {}): StudioAction | undefined {
  if (!studio.selected) return undefined;
  // Only the required slots count (a calendar's optional cover, photos[12], is not one of its 12 months).
  const missingPhotos = Math.max(0, studio.photoCount - photos.slice(0, studio.photoCount).filter(Boolean).length);
  const hint = !studio.ready ? undefined
    : missingPhotos ? (missingPhotos === 1 ? (es ? "Sube 1 fotografía más para continuar." : "Carrega mais 1 fotografia para continuar.") : (es ? `Sube ${missingPhotos} fotografías más para continuar.` : `Carrega mais ${missingPhotos} fotografias para continuar.`))
    : extra.hint ? extra.hint
    : studio.missingOption ? (es ? `Elige una opción de "${studio.missingOption.name}".` : `Escolhe uma opção de "${studio.missingOption.name}".`)
    : undefined;
  return {
    label: cart.editing ? (es ? "Guardar cambios" : "Guardar alterações") : (es ? "Añadir a la cesta" : "Adicionar ao carrinho"),
    busy: cart.adding,
    disabled: !studio.ready || studio.priceCents === null || Boolean(hint),
    hint,
    // `more`: what StudioShell adds (the customer's photo-quality confirmation).
    onClick: (more = {}) => { const selection = studio.toSelection(photos, studioOptions, { ...extra.selection, ...more }); return selection ? cart.addToCart(selection, extra.draw) : undefined; },
    // Checked in StudioShell: a photo too small for its print file cannot be ordered, and a small one
    // only after the customer confirms.
    photos,
    printFile: extra.printFile !== undefined ? extra.printFile : studio.printFile,
    placementAt: extra.placementAt,
    zoom: extra.zoom,
    // Every option the order will carry (the studio's own, e.g. the mug colour, and the admin's), as
    // toSelection sends them: the size and quality checks must see the same product the server makes.
    options: Object.fromEntries(Object.entries({ ...studioOptions, ...studio.options }).filter(([, value]) => value)),
  };
}

// Price chip while the product is loading or selected.
function catalogPriceChip(studio: StudioCatalog, es: boolean) {
  if (studio.catalog.loading && !studio.selected) return <span className="inline-block h-3 w-12 animate-pulse rounded-full bg-[#f3d5d2] align-middle" aria-label={es ? "Cargando precio" : "A carregar preço"} />;
  return studio.priceCents === null ? "—" : <span className={studio.selected?.kind === "WALL_ART" ? "whitespace-nowrap" : ""}>{formatCents(studio.priceCents)}</span>;
}

function StudioShell({
  eyebrow,
  title,
  body,
  detail,
  controls,
  preview,
  es,
  studio,
  catalogTitle,
  optionsTitle,
  action: givenAction,
  sizeLabel,
  variantName,
  hideOption,
  internalLinks,
}: {
  eyebrow: string;
  title: string;
  body: string;
  detail?: string;
  controls: React.ReactNode;
  preview: React.ReactNode;
  es: boolean;
  studio: StudioCatalog;
  catalogTitle: string;
  optionsTitle?: string;
  action?: StudioAction;
  sizeLabel?: string;
  variantName?: VariantName;
  hideOption?: OptionFilter;
  internalLinks?: React.ReactNode;
}) {
  const pack = useBundleMode();
  // Same rule as the print-file check on the server (lib/print-quality.ts): a photo far too small cannot be
  // ordered; a small one can, once the customer confirms they accept a less sharp print — the order is
  // then sent to the print shop automatically.
  const photoSizes = usePhotoSizes(givenAction?.photos || []);
  // Products without a recommended file set in admin (posters, magnets) use the size the print shop's
  // mapping gives for the chosen size and orientation: the same one the server checks.
  const target = givenAction && !givenAction.printFile && studio.selected
    ? studioPhotoTarget({ kind: studio.selected.kind, provider: podProviderFor(studio.selected.kind, studio.selected.metadata?.provider), productName: studio.selected.name, variantName: studio.variant?.name ?? null, podSku: null, options: givenAction.options, photoCount: Math.max(1, studio.photoCount), cardSize: null, cardSku: null })
    : null;
  const check = givenAction ? photoCheck(givenAction.photos, photoSizes, givenAction.printFile || target, givenAction.zoom, givenAction.placementAt) : null;
  // A size/option combination the print shop cannot make cannot be added (the server refuses it as well).
  const unavailable = givenAction && studio.selected ? unavailableCombination({ kind: studio.selected.kind, provider: podProviderFor(studio.selected.kind, studio.selected.metadata?.provider), productName: studio.selected.name, variantName: studio.variant?.name ?? null, podSku: null, options: givenAction.options, photoCount: Math.max(1, studio.photoCount), cardSize: null, cardSku: null }) : null;
  const unavailableHint = !unavailable ? null : unavailable.reason === "orientation"
    ? (es ? `Este tamaño solo está disponible en ${unavailable.available.toLowerCase()}. Cambia la orientación o elige otro tamaño.` : `Este tamanho só está disponível na ${unavailable.available === "Vertical" ? "vertical" : "horizontal"}. Muda a orientação ou escolhe outro tamanho.`)
    : (es ? "Este tamaño no está disponible ahora mismo. Elige otro tamaño." : "Este tamanho não está disponível neste momento. Escolhe outro tamanho.");
  const checkedSlot = check && givenAction?.placementAt?.(check.index);
  const zoomed = checkedSlot ? viewZoom(check.size, checkedSlot.frame, checkedSlot.placement) > 1 : Boolean(givenAction?.zoom && givenAction.zoom > 1);
  const whichPhoto = (index: number) => (studio.selected?.kind === "CALENDAR" ? (index === CALENDAR_COVER_INDEX ? (es ? "La foto de la portada" : "A foto da capa") : (es ? `La foto de ${MONTHS.es[index]}` : `A foto de ${MONTHS.pt[index]}`)) : givenAction && givenAction.photos.length > 1 ? (es ? `La foto ${index + 1}` : `A foto ${index + 1}`) : (es ? "Tu foto" : "A tua foto"));
  // A small photo never stops the order: the print file is always made at the exact size the print shop
  // needs (lib/pod/fulfillment.ts). The customer is only told it may print less sharp, and the order is
  // sent automatically with a note for the admin.
  const action: StudioAction | undefined = !givenAction ? undefined
    : unavailableHint ? { ...givenAction, disabled: true, hint: unavailableHint }
    : check ? { ...givenAction, onClick: () => givenAction.onClick({ qualityAccepted: true }) }
    : givenAction;
  const qualityConfirm = check && !givenAction?.hint && !unavailableHint ? <p role="status" className={`mb-4 rounded-2xl border p-3.5 text-xs leading-5 ${check.level === "too_small" ? "border-[#f3c6c2] bg-[#fff0e8] text-[#a23a49]" : "border-[#f1d9a8] bg-[#fff8ea] text-[#6b4a00]"}`}>
    <b>{es ? `${whichPhoto(check.index)} tiene poca resolución (${check.size.width} × ${check.size.height} px)` : `${whichPhoto(check.index)} tem pouca resolução (${check.size.width} × ${check.size.height} px)`}{check.level === "too_small" ? (es ? " y puede imprimirse pixelada." : " e pode ficar pixelizada.") : (es ? ": se imprimirá algo menos nítida que en la vista previa." : ": ficará um pouco menos nítida do que na pré-visualização.")}</b> {es ? `Puedes continuar igualmente. Para el mejor resultado, sube una foto de al menos ${check.minimum.width} × ${check.minimum.height} px${zoomed ? " o reduce el zoom" : ""}.` : `Podes continuar na mesma. Para o melhor resultado, carrega uma foto de pelo menos ${check.minimum.width} × ${check.minimum.height} px${zoomed ? " ou reduz o zoom" : ""}.`}
  </p> : null;
  return <><SiteHeader /><main className="bg-[#fffaf5] py-12 md:py-20"><div className="container">{pack && <PackBanner pack={pack} es={es} />}<PageIntro eyebrow={eyebrow} title={title} body={body} detail={detail} /> 
    {internalLinks && (
  <div className="mt-4 text-center text-sm leading-6 text-[#68718a]">
    {internalLinks}
  </div>
)}
    <div className="mt-10 grid gap-7 lg:grid-cols-[.78fr_1.22fr] lg:items-start"><section className="order-2 rounded-[24px] border border-[#eadfd8] bg-white p-5 sm:p-7 lg:order-1">
      <div className="flex items-center justify-between border-b border-[#eadfd8] pb-5"><div><p className="text-[10px] font-black uppercase tracking-[.16em] text-[#ee5264]">{es ? "TUS OPCIONES" : "AS TUAS OPÇÕES"}</p>
        <h2 className="mt-1 text-lg font-black">{optionsTitle ?? (es ? "Hazlo a tu manera" : "Faz à tua maneira")}</h2></div><span className="rounded-full bg-[#fff0e8] px-3 py-1.5 text-xs font-black text-[#ee5264]">{catalogPriceChip(studio, es)}</span></div><CatalogControls studio={studio} es={es} sizeLabel={sizeLabel} variantName={variantName} hideOption={hideOption} />{studio.selected && controls}<div className="mt-7 border-t border-[#eadfd8] pt-5">{action ? <>{qualityConfirm}<LoadingButton onClick={() => action.onClick()} loading={action.busy} disabled={action.disabled} loadingLabel={action.label} errorMessage={es ? "No se pudo añadir el producto a la cesta. Inténtalo de nuevo." : "Não foi possível adicionar o produto ao carrinho. Tenta novamente."} className="focus-ring flex w-full items-center justify-center gap-2 rounded-full bg-[#ee5264] px-5 py-3.5 text-sm font-black text-white transition hover:bg-[#d83d54] disabled:cursor-not-allowed disabled:opacity-60">{action.label} <Icon name="arrow" size={16} /></LoadingButton>{action.hint && <p className="mt-3 text-center text-[11px] font-bold text-[#9297a4]">{action.hint}</p>}</> : <button type="button" disabled className="flex w-full cursor-not-allowed items-center justify-center gap-2 rounded-full bg-[#ee5264] px-5 py-3.5 text-sm font-black text-white opacity-50">{es ? "Añadir a la cesta" : "Adicionar ao carrinho"}</button>}</div></section><section className="order-1 rounded-[26px] bg-[#f5ece5] p-4 sm:p-8 lg:sticky lg:top-28 lg:order-2"><div className="mb-5 flex items-center justify-between"><span className="text-[10px] uppercase tracking-[.18em] text-[#7b7180]">{es ? "VISTA PREVIA" : "PRÉ-VISUALIZAÇÃO"}</span><span className="flex items-center gap-1.5 text-[11px] font-bold text-[#59627b]"><Icon name="check" size={13} /> {es ? "Se actualiza al instante" : "Atualiza de imediato"}</span></div><div data-studio-preview>{preview}</div></section></div><div className="mt-8 text-center"><Link href="/#categories" className="text-xs font-black text-[#737b90] underline underline-offset-4 hover:text-[#ee5264]">← {es ? "Volver a todos los productos" : "Voltar a todos os produtos"}</Link></div></div></main>{!pack && studio.catalog.products.length > 1 && <PublishedProducts catalog={studio.catalog} title={catalogTitle} es={es} selectedId={studio.selected?.id} onSelect={(product) => studio.select(product)} />}<SiteFooter /></>;
}

// Restores a cart line opened with ?edit=<id>.
function useCatalogEdit(editing: ProductSelection | undefined, studio: StudioCatalog, apply: (selection: CatalogSelection) => void) {
  const applied = useRef(false);
  useEffect(() => {
    if (!editing || applied.current) return;
    applied.current = true;
    studio.applyEdit(editing);
    apply(editing);
  }, [editing, studio, apply]);
}

// One photo slot per required photo, with a picker for the slot being edited.
// whole: the thumbnails show the whole photo instead of its middle.
// order: the slots in display order (default 0 … count − 1); optional: slots that need no photo (not counted).
function PhotoSlots({ photos, count, required = false, active, onActive, onPhoto, es, slotLabel, sample, aspect = "aspect-square", printFile = null, order, optional, whole = false }: { photos: (string | null)[]; count: number; required?: boolean; active: number; onActive: (index: number) => void; onPhoto: (value: string) => void; es: boolean; slotLabel: (index: number) => string; sample?: (index: number) => string; aspect?: string; printFile?: (PrintFile & { dpi?: number | null; fit?: "contain" }) | null; order?: number[]; optional?: (index: number) => boolean; whole?: boolean }) {
  const slots = order || Array.from({ length: count }, (_, index) => index);
  const counted = slots.filter((index) => !optional?.(index));
  const filled = counted.filter((index) => photos[index]).length;
  return <div>
    <p className="text-sm font-black">{slots.length === 1 ? (es ? "Tu fotografía" : "A tua fotografia") : (es ? `Tus fotografías (${filled}/${counted.length})` : `As tuas fotografias (${filled}/${counted.length})`)}{required && <span className="ml-1 text-[#ee5264]" aria-hidden="true">*</span>}</p>
    {required && counted.length > 1 && (() => { const missing = counted.length - filled; return <p role="status" className={`mt-1 text-[11px] font-bold ${missing ? "text-[#c94758]" : "text-[#24714b]"}`}>{missing ? (es ? `Obligatorio: sube las ${counted.length} fotografías (faltan ${missing}).` : `Obrigatório: carrega as ${counted.length} fotografias (faltam ${missing}).`) : (es ? "¡Todas las fotografías están subidas!" : "Todas as fotografias estão carregadas!")}</p>; })()}
    {slots.length > 1 && <div className="mt-3 grid grid-cols-4 gap-2 sm:grid-cols-6">
      {slots.map((index) => <button key={index} type="button" onClick={() => onActive(index)} aria-pressed={active === index} aria-label={slotLabel(index)} className={`focus-ring relative overflow-hidden rounded-lg border-2 bg-[#f4eee9] ${aspect} ${active === index ? "border-[#ee5264]" : required && !optional?.(index) && !photos[index] ? "border-dashed border-[#e7a59c]" : "border-transparent"}`}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {(photos[index] || sample) && <img src={photos[index] || sample?.(index)} alt="" className={`h-full w-full ${whole ? "object-contain" : "object-cover"} ${photos[index] ? "" : "opacity-40"}`} />}
        <span className={`absolute inset-x-0 bottom-0 py-0.5 text-center text-[8px] font-black text-white ${optional?.(index) ? "bg-[#ee5264]/90" : "bg-[#182443]/75"}`}>{slotLabel(index)}</span>
      </button>)}
    </div>}
    <UploadButton photo={photos[active] || null} onPhoto={onPhoto} es={es} label={slots.length > 1 ? `${photos[active] ? (es ? "Cambiar" : "Alterar") : (es ? "Subir" : "Carregar")} · ${slotLabel(active)}` : undefined} />
    <PrintFileNote printFile={printFile} photo={photos[active] || null} es={es} />
  </div>;
}

// ── Calendars (Gelato): one photo per month ──────────────────────────────────

const MONTHS = {
  es: ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"],
  pt: ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"],
};

export function CalendarStudio() {
  const es = useSelector((state: RootState) => state.language.language) === "es";
  const studio = useStudioCatalog("CALENDAR");
  const cart = useStudioCart("CALENDAR");
  // The 12 months (January = 0) and, after them, the optional front cover (photos[CALENDAR_COVER_INDEX]):
  // saved in that order so January stays at index 0 for every calendar. The editor starts on the cover.
  const [photos, setPhotos] = useState<(string | null)[]>(Array(MAX_SELECTION_PHOTOS).fill(null));
  const [slot, setSlot] = useState(CALENDAR_COVER_INDEX);
  // Position and zoom of each photo in its frame, in the same order. The print file uses the same placement.
  const [placements, setPlacements] = useState<PhotoPlacement[]>(() => Array(MAX_SELECTION_PHOTOS).fill(DEFAULT_PLACEMENT));
  const place = (index: number, placement: PhotoPlacement) => setPlacements((current) => current.map((item, position) => (position === index ? placement : item)));
  useCatalogEdit(cart.editing, studio, useCallback((selection: CatalogSelection) => {
    setPhotos(Array.from({ length: MAX_SELECTION_PHOTOS }, (_, index) => selection.photos[index] || null));
    setPlacements(Array.from({ length: MAX_SELECTION_PHOTOS }, (_, index) => normalizePlacement(selection.photoFrames?.[index])));
  }, []));
  const sizes = usePhotoSizes(photos);
  const monthNames = es ? MONTHS.es : MONTHS.pt;
  const coverLabel = es ? "Portada" : "Capa";
  const onCover = slot === CALENDAR_COVER_INDEX;
  const month = onCover ? 0 : slot;
  const year = new Date().getFullYear() + 1;
  // Monday-first grid for the month being edited.
  const offset = (new Date(year, month, 1).getDay() + 6) % 7;
  const days = new Date(year, month + 1, 0).getDate();
  const variantName = studio.variant?.name || "";
  const shape = /40/.test(variantName) ? "w-[46%]" : /A4/i.test(variantName) ? "w-[82%]" : "w-full";
  // Exact photo sizes of the calendar PDF for the chosen size (cover box and month box at 300 dpi);
  // a print file set in admin wins, as for every product.
  const coverGuide = studio.guide("cover");
  const monthGuide = studio.guide("month");
  const printFileAt = (index: number) => studio.printFile ?? (index === CALENDAR_COVER_INDEX ? coverGuide : monthGuide);
  // The frames themselves always have the shape the calendar PDF gives them (the fallbacks are its A4 shapes).
  const coverFrame = { width: coverGuide?.width ?? 2183, height: coverGuide?.height ?? 2315 };
  const monthFrame = { width: monthGuide?.width ?? 2183, height: monthGuide?.height ?? 1323 };
  const placementAt = (index: number) => ({ frame: index === CALENDAR_COVER_INDEX ? coverFrame : monthFrame, placement: placements[index] });
  const photoFrames = photos.map((photo, index) => (photo ? { ...placements[index], photo: sizes[photo] ?? null, frame: placementAt(index).frame } : null));
  const coverPhoto = photos[CALENDAR_COVER_INDEX];
  const order = [CALENDAR_COVER_INDEX, ...Array.from({ length: CALENDAR_PHOTOS }, (_, index) => index)];
  const slotFile = printFileAt(slot);
  const controls = <div className="mt-6 space-y-6">
    <PhotoSlots photos={photos} count={CALENDAR_PHOTOS} required order={order} optional={(index) => index === CALENDAR_COVER_INDEX} active={slot} onActive={setSlot} onPhoto={(value) => { setPhotos((current) => current.map((photo, index) => (index === slot ? value : photo))); place(slot, DEFAULT_PLACEMENT); }} es={es} slotLabel={(index) => (index === CALENDAR_COVER_INDEX ? coverLabel : monthNames[index].slice(0, 3))} aspect="aspect-[4/3]" whole printFile={slotFile ? { ...slotFile, fit: "contain" } : null} />
    <p className="text-[11px] leading-5 text-[#9297a4]">{es ? "Empieza por la portada (opcional: si no subes una, usaremos la foto de enero) y después elige cada mes y sube su fotografía." : "Começa pela capa (opcional: se não carregares uma, usamos a foto de janeiro) e depois escolhe cada mês e carrega a fotografia."}</p>
  </div>;
  const binding = <div className="flex h-5 items-center justify-center gap-3 bg-[#182443]">{Array.from({ length: 13 }).map((_, index) => <span key={index} className="h-2.5 w-1 rounded-full bg-white/70" />)}</div>;
  // What a page shows: the customer's photo in its frame (movable), January's whole photo on a cover without its
  // own, or the product picture before there is a photo.
  const framed = (index: number, alt: string) => {
    const own = photos[index];
    const shown = own || (index === CALENDAR_COVER_INDEX ? photos[0] : null);
    const { frame, placement } = placementAt(index);
    if (!shown) return <div style={{ aspectRatio: `${frame.width} / ${frame.height}` }} className="w-full overflow-hidden">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={studio.image || "/images/calendar-product.png"} alt={alt} className="h-full w-full object-cover opacity-50" />
    </div>;
    return <CalendarPhotoFrame key={index} src={shown} photo={sizes[shown] ?? null} frame={frame} placement={own ? placement : DEFAULT_PLACEMENT} onChange={own ? (next) => place(index, next) : undefined} alt={alt} help={es ? "Arrastra la foto para colocarla. Con el teclado: flechas para moverla, + y − para el zoom." : "Arrasta a foto para a colocares. Com o teclado: setas para a mover, + e − para o zoom."} />;
  };
  const page = onCover
    ? <div className={`mx-auto overflow-hidden rounded-[16px] bg-white shadow-2xl shadow-[#8a564c]/15 transition-all ${shape}`}>{binding}
      <div className="p-4 sm:p-6">
        {framed(CALENDAR_COVER_INDEX, es ? "Vista previa de la portada" : "Pré-visualização da capa")}
        <p className="serif mt-4 text-center text-4xl font-bold text-[#182443] sm:text-5xl">{year}</p>
        <p className="mt-1 text-center text-[10px] font-black uppercase tracking-[.2em] text-[#ee5264]">{es ? "Calendario" : "Calendário"}</p>
        {!coverPhoto && <p className="mt-3 text-center text-[11px] font-bold text-[#9297a4]">{photos[0] ? (es ? "Sin portada propia: se usará la foto de enero." : "Sem capa própria: será usada a foto de janeiro.") : (es ? "Sube la foto de la portada." : "Carrega a foto da capa.")}</p>}
      </div></div>
    : <div className={`mx-auto overflow-hidden rounded-[16px] bg-white shadow-2xl shadow-[#8a564c]/15 transition-all ${shape}`}>{binding}
      {/* White margins around the photo, as on the printed page. */}
      <div className="p-4 sm:p-6">{framed(month, es ? `Vista previa de ${monthNames[month]}` : `Pré-visualização de ${monthNames[month]}`)}<div className="mt-4 flex items-end justify-between border-b border-[#182443] pb-3"><h3 className="serif text-2xl font-bold uppercase sm:text-3xl">{monthNames[month]}</h3><span className="text-[10px] font-black">{year}</span></div><div className="mt-3 grid grid-cols-7 gap-px bg-[#eadfd8]">{Array.from({ length: 42 }).map((_, index) => { const day = index - offset + 1; return <span key={index} className="flex aspect-square items-start justify-end bg-white p-1 text-[7px] text-[#59627b]">{day >= 1 && day <= days ? day : ""}</span>; })}</div></div></div>;
  const slotPhoto = photos[slot];
  const slotSize = slotPhoto ? sizes[slotPhoto] : null;
  const preview = <div className="mx-auto max-w-[560px]">
    {slotSize && <CalendarPhotoControls photo={slotSize} {...placementAt(slot)} onChange={(next) => place(slot, next)} es={es} />}
    {page}
    <div className="mt-4 flex flex-wrap justify-center gap-1.5">{order.map((index) => { const name = index === CALENDAR_COVER_INDEX ? coverLabel : monthNames[index].slice(0, 3); return <button key={index} type="button" onClick={() => setSlot(index)} aria-pressed={slot === index} className={`rounded-full px-2.5 py-1 text-[9px] font-black uppercase ${slot === index ? "bg-[#182443] text-white" : photos[index] ? "bg-[#e8f5ed] text-[#24714b]" : "bg-white text-[#9297a4]"}`}>{name}{photos[index] ? " ✓" : ""}</button>; })}</div></div>;
  return <StudioShell eyebrow={es ? "CALENDARIOS PERSONALIZADOS" : "CALENDÁRIOS PERSONALIZADOS"} title={es ? "Haz tu propio calendario familiar personalizado" : "Um ano cheio dos teus"} body={es ? "Haz tu propio calendario: elige el tamaño, añade una portada y una fotografía para cada mes del año." : "Escolhe o tamanho, adiciona uma capa e uma fotografia para cada mês do ano."} detail={es ? "Crea un calendario familiar personalizado con una fotografía para cada mes y una portada a tu elección, en tamaño A4 o A3." : undefined} controls={controls} preview={preview} es={es} studio={studio} catalogTitle={es ? "Calendarios disponibles" : "Calendários disponíveis"} action={catalogAction(studio, cart, es, photos, {}, { placementAt, selection: { photoFrames } })}
   
internalLinks={
  <p>
    {es ? (
      <>
        Descubre también nuestros{" "}
        <Link href="/magnets" className="font-bold text-[#ee5264] underline underline-offset-4">
          imanes de fotos para nevera
        </Link>
        {" "}y nuestras{" "}
        <Link href="/templates" className="font-bold text-[#ee5264] underline underline-offset-4">
          tarjetas de cumpleaños personalizadas
        </Link>
        .
      </>
    ) : (
      <>
        Descobre também os nossos{" "}
        <Link href="/magnets" className="font-bold text-[#ee5264] underline underline-offset-4">
          ímanes de fotos para frigorífico
        </Link>
        {" "}e os nossos{" "}
        <Link href="/templates" className="font-bold text-[#ee5264] underline underline-offset-4">
          cartões de aniversário personalizados
        </Link>
        .
      </>
    )}
  </p>
}
        
           
           />;
}

// ── Wall Art (Gelato poster with hanger) ─────────────────────────────────────

const FRAME_OPTION = /marco|frame|colgador|hanger|moldura/i;
const ORIENTATION_OPTION = /orienta/i;

export function WallArtStudio() {
  const es = useSelector((state: RootState) => state.language.language) === "es";
  const studio = useStudioCatalog("WALL_ART");
  const cart = useStudioCart("WALL_ART");
  const [photo, setPhoto] = useState<string | null>(null);
  useCatalogEdit(cart.editing, studio, useCallback((selection: CatalogSelection) => setPhoto(selection.photos[0] || null), []));
  const orientation = orientationFrom(studio.optionValue(ORIENTATION_OPTION));
  const controls = <div className="mt-6 space-y-6"><PhotoSlots photos={[photo]} count={1} active={0} onActive={() => undefined} onPhoto={setPhoto} es={es} slotLabel={() => ""} printFile={studio.printFile ?? studio.guide()} /></div>;
  const preview = (
    <div className="relative flex aspect-[4/3] items-center justify-center overflow-hidden rounded-[20px] bg-[#ece6dc] p-6">
      <PosterHanger photo={photo} alt={studio.selected?.name || (es ? "Póster con colgador" : "Poster com suporte")} color={hangerColorFrom(studio.optionValue(FRAME_OPTION))} orientation={orientation} className={`transition-all duration-300 ${orientation === "horizontal" ? "h-[78%]" : "h-[94%]"}`} />
      {studio.variant && <span className="absolute bottom-3 left-1/2 z-20 -translate-x-1/2 rounded-full bg-white/90 px-3 py-1 text-[11px] font-black text-[#182443] shadow-sm">{studio.variant.name}</span>}
    </div>
  );
  return <StudioShell eyebrow={es ? "ARTE DE PARED PERSONALIZADO" : "ARTE DE PAREDE PERSONALIZADA"} title={es ? "Arte de pared personalizado: tu póster con foto" : "As tuas memórias transformadas em arte"} body={es ? "Póster de papel mate clásico con colgador de madera. Elige el tamaño, el colgador y la orientación, y sube tu foto." : "Poster em papel mate clássico com suporte de madeira. Escolhe o tamanho, o suporte e a orientação, e carrega a tua foto."} controls={controls} preview={preview} es={es} studio={studio} catalogTitle={es ? "Más arte de pared" : "Mais arte de parede"} optionsTitle={es ? "Hazlo a tu manera: tu póster personalizado con foto" : undefined} action={catalogAction(studio, cart, es, [photo], {})} />;
}

// ── Magnets (Prodigi, rectangular 7.6 × 5.1 cm) ──────────────────────────────

export function MagnetsStudio() {
  const es = useSelector((state: RootState) => state.language.language) === "es";
  const studio = useStudioCatalog("MAGNET");
  const cart = useStudioCart("MAGNET");
  const [photos, setPhotos] = useState<(string | null)[]>(Array(MAX_PRODUCT_PHOTOS).fill(null));
  const [active, setActive] = useState(0);
  useCatalogEdit(cart.editing, studio, useCallback((selection: CatalogSelection) => setPhotos(Array.from({ length: MAX_PRODUCT_PHOTOS }, (_, index) => selection.photos[index] || null)), []));
  // The chosen pack sets the number of magnets (one photo each).
  const count = studio.photoCount;
  useEffect(() => { setActive((current) => Math.min(current, count - 1)); }, [count]);
  const sample = (index: number) => MAGNET_SAMPLE_PHOTOS[index % MAGNET_SAMPLE_PHOTOS.length];
  const controls = <div className="mt-6 space-y-6">
    <PhotoSlots photos={photos} count={count} required active={active} onActive={setActive} onPhoto={(value) => setPhotos((current) => current.map((photo, index) => (index === active ? value : photo)))} es={es} slotLabel={(index) => `${index + 1}`} sample={sample} aspect="aspect-[3/2]" printFile={studio.printFile ?? studio.guide()} />
    {count > 1 && <p className="text-[11px] leading-5 text-[#9297a4]">{es ? "Cada imán lleva su propia fotografía. Las fotos atenuadas son ejemplos." : "Cada íman leva a sua própria fotografia. As fotografias esbatidas são exemplos."}</p>}
  </div>;
  const columns = count <= 1 ? "grid-cols-1 max-w-[360px]" : count <= 4 ? "grid-cols-2 max-w-[520px]" : count <= 9 ? "grid-cols-3" : "grid-cols-4";
  const preview = (
    <div className="rounded-[20px] bg-[#fdfaf5] p-5 shadow-inner sm:p-8">
      <div className={`mx-auto grid gap-3 sm:gap-4 ${columns}`}>
        {Array.from({ length: count }).map((_, index) => (
          <div key={index} className="aspect-[3/2] overflow-hidden rounded-md border-[4px] border-white bg-white shadow-lg">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={photos[index] || sample(index)} alt={es ? `Vista previa del imán ${index + 1}` : `Pré-visualização do íman ${index + 1}`} className={`h-full w-full object-cover ${photos[index] ? "" : "opacity-60"}`} />
          </div>
        ))}
      </div>
      <p className="mt-5 text-center text-[11px] font-black text-[#737b90]">{es ? "Imán rectangular · 7,6 × 5,1 cm" : "Íman retangular · 7,6 × 5,1 cm"}</p>
    </div>
  );
  return <StudioShell eyebrow={es ? "IMANES PERSONALIZADOS" : "ÍMANES PERSONALIZADOS"} title={es ? "Imanes de fotos personalizados para la nevera" : "Memórias sempre à vista"} body={es ? "Imanes de fotos para nevera de 7,6 × 5,1 cm. Elige cuántos quieres y sube una foto para cada uno." : "Ímanes retangulares de 7,6 × 5,1 cm. Escolhe quantos queres e carrega uma foto para cada um."} detail={es ? "Crea imanes de fotos para nevera con tus mejores recuerdos y elige cuántos quieres: 1, 3, 5 o 10 imanes." : undefined} controls={controls} preview={preview} es={es} studio={studio} catalogTitle={es ? "Más imanes" : "Mais ímanes"} sizeLabel={es ? "Cantidad de imanes" : "Quantidade de ímanes"} variantName={(variant) => (variant.photoCount ? `${variant.photoCount} ${variant.photoCount === 1 ? (es ? "imán" : "íman") : (es ? "imanes" : "ímanes")}` : variant.name)}
action={catalogAction(studio, cart, es, photos.slice(0, count), {})}
internalLinks={
  <p>
    {es ? (
      <>
        Descubre también nuestra{" "}
        <Link href="/phone-cases" className="font-bold text-[#ee5264] underline underline-offset-4">
          carcasa personalizada con foto
        </Link>
        {" "}y{" "}
        <Link href="/mugs" className="font-bold text-[#ee5264] underline underline-offset-4">
          comprar tazas personalizadas online
        </Link>
        .
      </>
    ) : (
      <>
        Descobre também a nossa{" "}
        <Link href="/phone-cases" className="font-bold text-[#ee5264] underline underline-offset-4">
          capa de telemóvel personalizada com foto
        </Link>
        {" "}e podes{" "}
        <Link href="/mugs" className="font-bold text-[#ee5264] underline underline-offset-4">
          comprar canecas personalizadas online
        </Link>
        .
      </>
    )}
  </p>
}
/>;

}

// ── Phone cases (Printeers) ──────────────────────────────────────

const MODEL_OPTION = /modelo|model|móvil|movil|telem/i;

// Stylised outline of the chosen phone, so the preview visibly follows the
// model: size class (compact / regular / large) and camera by brand and range.
function phoneShape(model: string) {
  const name = model.toLowerCase().trim();
  const brand = /samsung|galaxy/.test(name) ? "samsung" : /pixel/.test(name) ? "pixel" : "iphone";
  const size: keyof typeof PHONE_SIZE = /max|plus|ultra|\bxl\b|note/.test(name) ? "large" : /mini|\bse\b|\d+e$|iphone (5s?|6s?|7|8)$/.test(name) ? "compact" : "regular";
  const lenses = brand === "samsung" ? (/ultra/.test(name) ? 4 : 3)
    : brand === "pixel" ? (/pro|\bxl\b/.test(name) ? 3 : 2)
    : /pro/.test(name) ? 3
    : /\bair\b|\bse\b|\bxr\b|\d+e$|iphone (5s?|6s?|7|8)$|iphone 6s? plus/.test(name) ? 1
    : 2;
  return { brand, size, lenses };
}

const PHONE_SIZE = { compact: "h-[400px] w-[196px]", regular: "h-[445px] w-[220px]", large: "h-[478px] w-[242px]" } as const;
const lens = "rounded-full bg-black shadow-inner ring-2 ring-white/30";

function CameraModule({ brand, lenses }: ReturnType<typeof phoneShape>) {
  if (brand === "samsung") return <div className="absolute left-4 top-5 z-20 flex flex-col gap-2.5">{Array.from({ length: lenses }).map((_, index) => <div key={index} className="h-6 w-6 rounded-full border-2 border-[#182443] bg-black shadow-md ring-2 ring-white/30" />)}</div>;
  if (brand === "pixel") return <div className="absolute inset-x-2 top-6 z-20 flex h-8 items-center gap-3 rounded-full border border-black/40 bg-[#1e232e] px-4 shadow-lg">{Array.from({ length: lenses }).map((_, index) => <div key={index} className="h-4 w-4 rounded-full bg-black ring-1 ring-white/40" />)}<div className="ml-auto h-2 w-2 rounded-full bg-white/70" /></div>;
  if (lenses === 1) return <div className="absolute left-4 top-4 z-20 flex h-11 w-11 items-center justify-center rounded-[14px] border-4 border-[#182443] bg-[#222b43] shadow-lg"><span className={`h-5 w-5 ${lens}`} /></div>;
  return <div className="absolute left-3.5 top-4 z-20 h-[72px] w-[72px] rounded-[22px] border-4 border-[#182443] bg-[#222b43] shadow-lg">
    <span className={`absolute left-2 top-2 h-5 w-5 ${lens}`} />
    {lenses === 3 ? <><span className={`absolute bottom-2 left-2 h-5 w-5 ${lens}`} /><span className={`absolute right-2 top-1/2 h-5 w-5 -translate-y-1/2 ${lens}`} /></> : <span className={`absolute bottom-2 right-2 h-5 w-5 ${lens}`} />}
    <span className="absolute right-2.5 top-2.5 h-2 w-2 rounded-full bg-white/60" />
  </div>;
}

// Printeers phone models of a phone case product (Soft TPU, Wallet, Hard case…), loaded
// from this site's API, which reads them live from Printeers. "admin" means the product is
// not linked to Printeers yet, so its own "Modelo" list is used as before.
type PhoneModelOption = { reference: string; name: string; available: boolean; backorder?: boolean };
type PhoneModelDetail = { reference: string; name: string; available: boolean; backorder?: boolean; printMm: { width: number; height: number } | null; layers: { top: boolean; mask: boolean; bottom: boolean; mockup: boolean; maskWidthPx: number; maskHeightPx: number; maskOffsetXPx: number; maskOffsetYPx: number; maskCanvas?: boolean } | null };
type ModelsState = { status: "loading" | "admin" | "ready" | "error"; models: PhoneModelOption[]; error?: string };

function usePrinteersModels(productId: string | null, reloadKey: number): ModelsState {
  const [state, setState] = useState<ModelsState>({ status: "loading", models: [] });
  useEffect(() => {
    if (!productId) return;
    let active = true;
    setState({ status: "loading", models: [] });
    fetch(`/api/phone-cases/models?productId=${encodeURIComponent(productId)}`, { cache: "no-store" })
      .then(async (response) => ({ ok: response.ok, body: await response.json().catch(() => ({})) }))
      .then(({ ok, body }) => {
        if (!active) return;
        if (!ok) setState({ status: "error", models: [], error: body.error });
        else if (body.source === "printeers") setState({ status: "ready", models: body.models || [] });
        else setState({ status: "admin", models: [] });
      })
      .catch(() => { if (active) setState({ status: "error", models: [] }); });
    return () => { active = false; };
  }, [productId, reloadKey]);
  return state;
}

function usePrinteersModel(productId: string | null, reference: string) {
  const [state, setState] = useState<{ key: string; model: PhoneModelDetail | null; error: string | null }>({ key: "", model: null, error: null });
  const key = productId && reference ? `${productId}:${reference}` : "";
  useEffect(() => {
    if (!key) return;
    let active = true;
    fetch(`/api/phone-cases/models?productId=${encodeURIComponent(productId!)}&model=${encodeURIComponent(reference)}`, { cache: "no-store" })
      .then(async (response) => ({ ok: response.ok, body: await response.json().catch(() => ({})) }))
      .then(({ ok, body }) => { if (active) setState({ key, model: ok ? body.model : null, error: ok ? null : body.error || "error" }); })
      .catch(() => { if (active) setState({ key, model: null, error: "error" }); });
    return () => { active = false; };
  }, [key, productId, reference]);
  return state.key === key ? { model: state.model, error: state.error, loading: false } : { model: null, error: null, loading: Boolean(key) };
}

// A photo framed by `crop` inside a box of the print area's shape, exactly as the print
// file is cut (lib/crop.ts). With onCrop the photo can be dragged to reposition it.
function CroppedPhoto({ src, aspect, crop, onCrop, alt, className = "", dimmed = false }: { src: string; aspect: number; crop: ImageCrop; onCrop?: (crop: ImageCrop) => void; alt: string; className?: string; dimmed?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const [natural, setNatural] = useState<{ src: string; width: number; height: number } | null>(null);
  const [boxAspect, setBoxAspect] = useState<number | null>(null);
  const size = natural?.src === src ? natural : null;
  useEffect(() => {
    if (!box.current || typeof ResizeObserver === "undefined") return;
    const update = () => {
      const element = box.current;
      if (!element) return;
      const { width, height } = element.getBoundingClientRect();
      if (width > 0 && height > 0) setBoxAspect((current) => current && Math.abs(current - width / height) < 0.001 ? current : width / height);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(box.current);
    return () => observer.disconnect();
  }, []);
  // The mug preview is a perspective view whose visible window is taller than the
  // flat Printful half-wrap. Measure the visible box so the image stays proportional
  // while still using the provider's aspect as the first-render fallback.
  const rect = size ? cropRect(size, boxAspect || aspect, crop) : null;
  const drag = useRef<{ x: number; y: number; crop: ImageCrop } | null>(null);
  const move = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!drag.current || !size || !rect || !box.current || !onCrop) return;
    const bounds = box.current.getBoundingClientRect();
    // Room the photo can move in, in screen pixels (the photo is shown larger than the box).
    const slackX = bounds.width * (size.width / rect.width) - bounds.width;
    const slackY = bounds.height * (size.height / rect.height) - bounds.height;
    const next = normalizeCrop({ zoom: drag.current.crop.zoom, x: slackX > 0.5 ? drag.current.crop.x - (event.clientX - drag.current.x) / slackX : drag.current.crop.x, y: slackY > 0.5 ? drag.current.crop.y - (event.clientY - drag.current.y) / slackY : drag.current.crop.y });
    onCrop(next);
  };
  const style: React.CSSProperties = rect && size
    ? { position: "absolute", maxWidth: "none", width: `${(size.width / rect.width) * 100}%`, height: `${(size.height / rect.height) * 100}%`, left: `${(-rect.left / rect.width) * 100}%`, top: `${(-rect.top / rect.height) * 100}%` }
    : { width: "100%", height: "100%", objectFit: "cover" };
  return <div
    ref={box}
    className={`relative overflow-hidden ${onCrop ? "cursor-grab touch-none active:cursor-grabbing" : ""} ${className}`}
    onPointerDown={(event) => { if (!onCrop) return; drag.current = { x: event.clientX, y: event.clientY, crop }; event.currentTarget.setPointerCapture(event.pointerId); }}
    onPointerMove={move}
    onPointerUp={() => { drag.current = null; }}
    onPointerCancel={() => { drag.current = null; }}
  >
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img src={src} alt={alt} draggable={false} onLoad={(event) => setNatural({ src, width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })} className={`select-none ${dimmed ? "opacity-60" : ""}`} style={style} />
  </div>;
}

// Mockup from the Printeers product layers: base image, the photo seen through the print
// mask at the mask's place, then the top layer (camera cut-out, edges). Calls onFail when
// the layers cannot be used, so the studio falls back to its drawn phone.
// frame: the print area in print pixels; the photo sits in it exactly as in the print file.
const caseLayer = (productId: string, reference: string, layer: string) => `/api/phone-cases/layer?productId=${encodeURIComponent(productId)}&model=${encodeURIComponent(reference)}&layer=${layer}`;
type CasePhoto = { src: string; photo: { width: number; height: number } | null; frame: { width: number; height: number }; placement: PhotoPlacement; onChange: (placement: PhotoPlacement) => void; alt: string; help: string };

function PrinteersCasePreview({ productId, model, onFail, ...photo }: CasePhoto & { productId: string; model: PhoneModelDetail; onFail: () => void }) {
  const layers = model.layers!;
  const src = (layer: string) => caseLayer(productId, model.reference, layer);
  const [canvas, setCanvas] = useState<{ width: number; height: number } | null>(null);
  const percent = (value: number, total: number) => `${(value / total) * 100}%`;
  const mask = layers.mask ? `url("${src("mask")}")` : undefined;
  // Only the case itself is shown, as large as fits, without the empty space around it on the mockup.
  const view = canvas ? caseWindow(layers, canvas) : null;
  const photoBox = <CalendarPhotoFrame product="case" {...photo} />;
  return <div className={`relative w-full overflow-hidden rounded-[18px] bg-white ${(view ? view.width / view.height : photo.frame.width / photo.frame.height) < 0.8 ? "max-w-[272px]" : "max-w-[430px]"}`} style={{ aspectRatio: view ? `${view.width} / ${view.height}` : `${photo.frame.width} / ${photo.frame.height}` }}>
    <div className="absolute" style={canvas && view ? { width: percent(canvas.width, view.width), height: percent(canvas.height, view.height), left: percent(-view.x, view.width), top: percent(-view.y, view.height) } : { inset: 0, opacity: 0 }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src(layers.bottom ? "bottom" : "mockup")} alt="" aria-hidden="true" className="block h-full w-full max-w-none select-none" draggable={false} onLoad={(event) => setCanvas({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })} onError={onFail} />
      {/* Printeers API v1: the mask is a full-canvas image (same size as the other layers) and the print
          area sits at the offset inside it, so the mask goes on a full-canvas box that holds the photo. */}
      {canvas && layers.maskCanvas && <div className="absolute inset-0" style={{ WebkitMaskImage: mask, maskImage: mask, WebkitMaskSize: "100% 100%", maskSize: "100% 100%" }}>
        <div className="absolute" style={{ left: percent(layers.maskOffsetXPx, canvas.width), top: percent(layers.maskOffsetYPx, canvas.height), width: percent(layers.maskWidthPx, canvas.width), height: percent(layers.maskHeightPx, canvas.height) }}>{photoBox}</div>
      </div>}
      {canvas && !layers.maskCanvas && <div className="absolute" style={{ left: percent(layers.maskOffsetXPx, canvas.width), top: percent(layers.maskOffsetYPx, canvas.height), width: percent(layers.maskWidthPx, canvas.width), height: percent(layers.maskHeightPx, canvas.height), WebkitMaskImage: mask, maskImage: mask, WebkitMaskSize: "100% 100%", maskSize: "100% 100%" }}>{photoBox}</div>}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {canvas && layers.top && <img src={src("top")} alt="" aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full max-w-none select-none" draggable={false} onError={onFail} />}
    </div>
  </div>;
}

// The print area drawn before a phone model is chosen: a usual phone, only to show the photo in.
const USUAL_CASE = { width: mmToPx(70), height: mmToPx(147) };

export function PhoneCaseStudio() {
  const es = useSelector((state: RootState) => state.language.language) === "es";
  const studio = useStudioCatalog("PHONE_CASE");
  const cart = useStudioCart("PHONE_CASE");
  const [photo, setPhoto] = useState<string | null>(null);
  const [modelRef, setModelRef] = useState("");
  // Where the customer put the photo; null until they move it, zoom it or choose how it fits: it then has the
  // placement that suits its shape and the model's print area (startingPlacement).
  const [placed, setPlaced] = useState<PhotoPlacement | null>(null);
  const [reload, setReload] = useState(0);
  const [layersFailed, setLayersFailed] = useState(false);
  const productId = studio.selected?.id || null;
  const restoring = useRef<string | null>(null);
  useCatalogEdit(cart.editing, studio, useCallback((selection: CatalogSelection) => {
    setPhoto(selection.photos[0] || null);
    restoring.current = selection.printeers?.productReference || null;
    setModelRef(selection.printeers?.productReference || "");
    // Cases designed before the photo could be shown whole have a crop: shown and printed as they were.
    setPlaced(selection.photoFrames?.[0] ? normalizePlacement(selection.photoFrames[0]) : selection.printeers?.crop ? placementFromCrop(selection.printeers.crop) : null);
  }, []));
  // Another case type has other models: start again unless a cart line is being restored.
  const lastProduct = useRef<string | null>(null);
  useEffect(() => {
    if (!productId || lastProduct.current === productId) return;
    if (lastProduct.current !== null && !restoring.current) { setModelRef(""); setPlaced(null); }
    lastProduct.current = productId;
    restoring.current = null;
  }, [productId]);

  const catalog = usePrinteersModels(productId, reload);
  const printeers = catalog.status === "ready";
  const { model: detail, error: modelError, loading: modelLoading } = usePrinteersModel(printeers ? productId : null, modelRef);
  useEffect(() => { setLayersFailed(false); }, [modelRef]);
  const modelOption = studio.selected?.options.find((option) => MODEL_OPTION.test(option.name) || MODEL_OPTION.test(option.key)) || null;
  const chooseModel = (reference: string) => {
    setModelRef(reference);
    setPlaced(null);
    const name = catalog.models.find((item) => item.reference === reference)?.name || "";
    // The model is also kept as the product's "Modelo" option, which shows it in the cart.
    if (modelOption) studio.setOption(modelOption.key, name);
  };
  const modelName = printeers ? catalog.models.find((item) => item.reference === modelRef)?.name || detail?.name || "" : studio.optionValue(MODEL_OPTION) || "";
  const caseName = studio.variant?.name || "";
  // The case type (from its name) sets the drawn preview's style.
  const caseType = `${caseName} ${studio.selected?.name || ""}`;
  const style = /clear|transparent/i.test(caseType) ? "clear" : /tough|rígida|rigida|resistente|hard/i.test(caseType) ? "tough" : "snap";
  const magsafe = /magsafe/i.test(caseType);
  const shape = phoneShape(modelName);
  const printFile = printeers ? (detail?.printMm ? { width: mmToPx(detail.printMm.width), height: mmToPx(detail.printMm.height) } : null) : studio.printFile;
  const size = usePhotoSizes([photo])[photo || ""] ?? null;
  // The print area of the model, exactly as the print file has it (lib/pod/catalog.ts mapPrinteers).
  const frame = printeers && detail?.printMm ? printFile : null;
  const placement = placed ?? (size ? startingPlacement(size, frame ?? USUAL_CASE) : DEFAULT_PLACEMENT);
  const layers = printeers && detail?.layers && (detail.layers.bottom || detail.layers.mockup) && !layersFailed ? detail.layers : null;
  const alt = es ? "Vista previa de la funda" : "Pré-visualização da capa";
  // Grouped by brand (the first word), keeping brands that have a single model.
  const groups = (() => {
    const byBrand = new Map<string, string[]>();
    for (const item of catalog.models) { const brand = item.name.split(" ")[0]; byBrand.set(brand, [...(byBrand.get(brand) || []), item.name]); }
    return byBrand.size > 1 ? Array.from(byBrand.entries()) : null;
  })();
  const byName = new Map(catalog.models.map((item) => [item.name, item]));
  const modelSelect = (items: string[]) => items.map((name) => { const item = byName.get(name)!; return <option key={item.reference} value={item.reference} disabled={!item.available}>{name}{item.available ? "" : es ? " · agotado" : " · esgotado"}</option>; });

  // Phone models always come from Printeers. A case type that is not linked to Printeers yet (admin →
  // Products) cannot be ordered: its order could never be sent to production.
  const notLinked = catalog.status === "admin";
  const hint = !printeers ? (catalog.status === "loading" ? (es ? "Cargando los modelos de móvil…" : "A carregar os modelos de telemóvel…") : catalog.status === "error" ? (es ? "No se pueden cargar los modelos ahora." : "Não é possível carregar os modelos agora.") : notLinked ? (es ? "Esta funda no está disponible ahora mismo. Elige otro tipo de funda." : "Esta capa não está disponível neste momento. Escolhe outro tipo de capa.") : undefined)
    : !modelRef ? (es ? "Elige tu modelo de móvil." : "Escolhe o teu modelo de telemóvel.")
    : modelLoading ? (es ? "Cargando el modelo…" : "A carregar o modelo…")
    : modelError || !detail ? (es ? "Este modelo ya no está disponible. Elige otro." : "Este modelo já não está disponível. Escolhe outro.")
    : !detail.available ? (es ? "Este modelo está agotado ahora mismo." : "Este modelo está esgotado neste momento.")
    : !detail.printMm ? (es ? "Este modelo no se puede personalizar ahora mismo." : "Este modelo não pode ser personalizado agora.")
    // Never ordered without a placement: the print would not be what the customer sees.
    : photo && !size ? (es ? "Preparando tu foto…" : "A preparar a tua foto…")
    : undefined;

  const controls = <div className="mt-6 space-y-6">
    {notLinked && <p role="status" className="rounded-2xl border border-[#f3c6c2] bg-[#fff0e8] p-4 text-sm font-bold text-[#c94758]">{es ? "Esta funda no está disponible ahora mismo. Elige otro tipo de funda en «Más fundas»." : "Esta capa não está disponível neste momento. Escolhe outro tipo de capa em «Mais capas»."}</p>}
    {catalog.status === "loading" && <div className="h-14 animate-pulse rounded-2xl bg-[#f6ece6]" aria-label={es ? "Cargando modelos" : "A carregar modelos"} />}
    {catalog.status === "error" && <div role="alert" className="rounded-2xl border border-[#f3c6c2] bg-[#fff0e8] p-4 text-sm font-bold text-[#c94758]">{catalog.error || (es ? "No se pueden cargar los modelos de móvil ahora." : "Não é possível carregar os modelos de telemóvel agora.")}<button type="button" onClick={() => setReload((value) => value + 1)} className="mt-3 block rounded-full bg-white px-4 py-2 text-xs font-black text-[#182443] shadow-sm">{es ? "Reintentar" : "Tentar novamente"}</button></div>}
    {printeers && <label className="block text-sm font-black">{es ? "Modelo de móvil" : "Modelo de telemóvel"}
      <select value={modelRef} onChange={(event) => chooseModel(event.target.value)} className="focus-ring mt-2 w-full rounded-xl border border-[#dfd3cc] bg-white p-3 text-sm font-bold text-[#182443]">
        <option value="" disabled>{catalog.models.length ? (es ? "Elige tu modelo…" : "Escolhe o teu modelo…") : (es ? "No hay modelos disponibles" : "Não há modelos disponíveis")}</option>
        {groups ? groups.map(([label, items]) => <optgroup key={label} label={label}>{modelSelect(items)}</optgroup>) : modelSelect(catalog.models.map((item) => item.name))}
      </select>
      {detail?.backorder && detail.reference === modelRef && <span role="status" className="mt-2 block rounded-lg bg-[#f4f6fb] px-2.5 py-1.5 text-[11px] font-bold leading-5 text-[#59627b]">{es ? "Este modelo se fabrica bajo pedido: puede tardar unos días más en enviarse." : "Este modelo é fabricado por encomenda: pode demorar mais alguns dias a ser enviado."}</span>}
    </label>}
    <PhotoSlots photos={[photo]} count={1} active={0} onActive={() => undefined} onPhoto={(value) => { setPhoto(value); setPlaced(null); }} es={es} slotLabel={() => ""} printFile={printFile && { ...printFile, fit: "contain" }} />
    {printeers && !modelRef && <p className="-mt-3 text-[11px] font-bold text-[#9297a4]">{es ? "Elige el modelo de tu móvil para ver el tamaño de foto recomendado: cada funda tiene su propia zona de impresión." : "Escolhe o modelo do teu telemóvel para ver o tamanho de fotografia recomendado: cada capa tem a sua própria área de impressão."}</p>}
  </div>;

  const drawnPhone = (content: React.ReactNode, sized = true) => <div className={`relative ${sized ? PHONE_SIZE[shape.size] : "w-[230px]"} overflow-hidden rounded-[42px] border-[9px] shadow-2xl transition-all ${style === "clear" ? "border-white/80 bg-white/30" : style === "tough" ? "border-[#10192e] bg-[#10192e] ring-2 ring-black/20" : "border-[#2b354f] bg-[#2b354f]"}`} style={sized || !frame ? undefined : { aspectRatio: `${frame.width} / ${frame.height}` }}>
    {content}
    {magsafe && <div className="pointer-events-none absolute left-1/2 top-1/2 z-10 h-28 w-28 -translate-x-1/2 -translate-y-1/2 rounded-full border-[5px] border-white/75 shadow-[0_0_0_1px_rgba(0,0,0,.08)]" aria-hidden="true" />}
    <CameraModule {...shape} />
  </div>;
  const sample = studio.image || webImage("/images/romantic-couple.png");
  const help = es ? "Arrastra la foto para colocarla. Con el teclado: flechas para moverla, + y − para el zoom." : "Arrasta a foto para a colocares. Com o teclado: setas para a mover, + e − para o zoom.";
  const casePhoto = photo && frame ? { src: photo, photo: size, frame, placement, onChange: setPlaced, alt, help } : null;
  const preview = (
    <div className="flex min-h-[560px] flex-col items-center justify-center gap-5 rounded-[22px] bg-gradient-to-br from-[#f7dacf] to-[#f4eadf] p-4 sm:p-8">
      {/* Next to the photo, so what the zoom does is always in sight (also on a phone). */}
      {frame && size && <div className="-mb-4 w-full max-w-[430px]"><CalendarPhotoControls product="case" photo={size} frame={frame} placement={placement} onChange={setPlaced} es={es} /></div>}
      {casePhoto && detail && productId && layers
        ? <PrinteersCasePreview key={detail.reference} productId={productId} model={detail} {...casePhoto} onFail={() => setLayersFailed(true)} />
        : casePhoto
          // No usable Printeers layers: the drawn phone, at the exact print shape.
          ? drawnPhone(<div className={`absolute inset-0 ${style === "clear" ? "opacity-85" : ""}`}><CalendarPhotoFrame product="case" {...casePhoto} /></div>, false)
          : photo
            // No phone model yet: the photo as it will first be placed.
            ? drawnPhone(<div className={`absolute inset-0 ${style === "clear" ? "opacity-85" : ""}`}><CalendarPhotoFrame product="case" src={photo} photo={size} frame={USUAL_CASE} placement={placement} alt={alt} /></div>)
            // eslint-disable-next-line @next/next/no-img-element
            : drawnPhone(<img src={sample} alt={alt} className="h-full w-full object-cover opacity-60" />)}
      <p className={`rounded-full px-4 py-2 text-sm font-black shadow-sm ${modelName ? "bg-white text-[#182443]" : "bg-white/60 text-[#9297a4]"}`}>{modelName ? [modelName, caseName].filter(Boolean).join(" · ") : (es ? "Elige tu modelo de móvil" : "Escolhe o teu modelo de telemóvel")}</p>
    </div>
  );
  const layerUrl = (layer: string) => caseLayer(productId || "", modelRef, layer);
  const draw = async () => photo && frame ? drawCasePreview({ photo, frame, placement, mockup: layers ? { base: layerUrl(layers.bottom ? "bottom" : "mockup"), mask: layers.mask ? layerUrl("mask") : null, top: layers.top ? layerUrl("top") : null, maskCanvas: Boolean(layers.maskCanvas), area: layers } : null }) : null;
  const action = catalogAction(studio, cart, es, [photo], {}, { hint, printFile, draw, ...(frame ? { placementAt: () => ({ frame, placement }) } : {}), selection: frame && size && modelRef ? { photoFrames: [{ ...placement, photo: size, frame: { width: frame.width, height: frame.height } }], printeers: { productReference: modelRef, crop: DEFAULT_CROP } } : {} });
  return <StudioShell eyebrow={es ? "FUNDAS DE MÓVIL PERSONALIZADAS" : "CAPAS DE TELEMÓVEL PERSONALIZADAS"} title={es ? "Diseña tu funda de móvil con tu foto" : "A tua capa à medida para o teu telemóvel"} body={es ? "Diseña tu funda de móvil o carcasa personalizada con foto: elige el tipo de funda y tu modelo, y sube tu fotografía." : "Escolhe o tipo de capa e o teu modelo de telemóvel, e carrega a tua fotografia."} detail={es ? "Elige entre funda rígida, funda transparente flexible o funda cartera, y crea tu carcasa personalizada con foto para tu modelo de móvil." : undefined} controls={controls} preview={preview} es={es} studio={studio} catalogTitle={es ? "Más fundas" : "Mais capas"} sizeLabel={es ? "Tipo de funda" : "Tipo de capa"} hideOption={(option) => MODEL_OPTION.test(option.name) || MODEL_OPTION.test(option.key)} action={action} />;
}

// ── Mugs (Printful ceramic mug with coloured handle and inside) ──────────────

// Printful colours per size, as listed in PRODUCTS.pdf. Used unless the admin
// product defines its own "Color" option.
const MUG_COLORS = {
  black: { es: "Negro", pt: "Preto", hex: "#1c1c1e" },
  navy: { es: "Azul marino", pt: "Azul-marinho", hex: "#1f2a5a" },
  red: { es: "Rojo", pt: "Vermelho", hex: "#d7262f" },
  orange: { es: "Naranja", pt: "Laranja", hex: "#f2682a" },
  blue: { es: "Azul", pt: "Azul", hex: "#2a9fd8" },
  pink: { es: "Rosa", pt: "Rosa", hex: "#f4b6c6" },
  yellow: { es: "Amarillo", pt: "Amarelo", hex: "#f8d23b" },
} as const;
type MugColor = keyof typeof MUG_COLORS;
const MUG_COLORS_BY_SIZE: Record<"11" | "15", MugColor[]> = { "11": ["black", "red", "orange", "blue", "pink", "yellow"], "15": ["black", "navy", "red", "blue", "pink"] };
const COLOR_OPTION = /^colou?r$|^cor$/i;

function mugHex(name: string | null) {
  const text = (name || "").toLowerCase();
  const match = (Object.values(MUG_COLORS) as { es: string; pt: string; hex: string }[]).find((color) => text === color.es.toLowerCase() || text === color.pt.toLowerCase());
  if (match) return match.hex;
  if (/marino|navy/.test(text)) return MUG_COLORS.navy.hex;
  if (/negr|black|pret/.test(text)) return MUG_COLORS.black.hex;
  if (/roj|red|verm/.test(text)) return MUG_COLORS.red.hex;
  if (/naranj|orange|laranj/.test(text)) return MUG_COLORS.orange.hex;
  if (/azul|blue/.test(text)) return MUG_COLORS.blue.hex;
  if (/ros|pink/.test(text)) return MUG_COLORS.pink.hex;
  if (/amarill|yellow|amarel/.test(text)) return MUG_COLORS.yellow.hex;
  return "#f3f4f6";
}

type MugViewSide = "front" | "back";

// Both angles show the same complete framed artwork. The handle changes sides,
// while the image composition stays identical to the customer's reference.
function MugWrapView({ side, photo, crop, onCrop, accent, windowAspect, size, label, alt }: { side: MugViewSide; photo: string | null; crop: ImageCrop; onCrop: (crop: ImageCrop) => void; accent: string; windowAspect: number; size: "11" | "15"; label: string; alt: string }) {
  const tall = size === "15";
  const handleClass = side === "front" ? "-left-10 rounded-l-[42px] border-r-0" : "-right-10 rounded-r-[42px] border-l-0";
  return <div className="flex min-w-0 flex-1 flex-col items-center">
    <div className="relative h-[285px] w-[224px] sm:h-[310px] sm:w-[242px]">
      <div className={`absolute top-[58px] z-0 h-[148px] w-[62px] border-[15px] shadow-[0_10px_18px_rgba(64,42,38,.14)] ${tall ? "h-[166px]" : ""} ${handleClass}`} style={{ borderColor: accent }} aria-hidden="true" />
      <div className="absolute inset-x-[3%] top-0 z-10 h-full overflow-hidden rounded-[32px_32px_25px_25px] border border-white/80 bg-gradient-to-r from-[#d8d9dc] via-white to-[#d2d3d6] shadow-[0_20px_28px_rgba(93,62,52,.22)]">
        <div className="pointer-events-none absolute inset-x-[4%] top-[-7px] z-30 h-9 rounded-[50%] border-[7px] border-white bg-gradient-to-b from-[#777b82] via-[#eef0f2] to-[#c5c7ca] shadow-[inset_0_2px_4px_rgba(0,0,0,.3)]" />
        <div className="absolute inset-x-[7%] top-[35px] bottom-[24px] overflow-hidden rounded-[18px] border border-white/70 bg-white shadow-[inset_10px_0_17px_rgba(0,0,0,.16),inset_-10px_0_17px_rgba(255,255,255,.72)]">
          {photo ? <CroppedPhoto src={photo} aspect={windowAspect} crop={crop} onCrop={onCrop} alt={alt} className="absolute inset-0 h-full w-full" /> : <div className="flex h-full w-full items-center justify-center border-2 border-dashed border-[#e7cfc6] bg-[#faf8f5] text-center text-xs font-black text-[#b19a8e]">{alt}</div>}
          <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(90deg,rgba(0,0,0,.28),rgba(255,255,255,.08)_22%,rgba(255,255,255,.18)_50%,rgba(0,0,0,.22))] mix-blend-multiply" />
          <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_50%_25%,rgba(255,255,255,.3),transparent_58%)]" />
        </div>
        <div className="pointer-events-none absolute inset-x-[7%] bottom-[13px] h-5 rounded-[50%] bg-gradient-to-b from-transparent via-white/70 to-white/90" />
        <div className="pointer-events-none absolute inset-y-0 left-0 w-8 bg-gradient-to-r from-white/55 to-transparent" />
        <div className="pointer-events-none absolute inset-y-0 right-0 w-8 bg-gradient-to-l from-black/10 to-transparent" />
        <div className="pointer-events-none absolute inset-x-[5%] bottom-[-5px] h-8 rounded-[50%] bg-gradient-to-t from-[#a7a9ad] via-white to-transparent opacity-80" />
      </div>
    </div>
    <span className="mt-4 rounded-full bg-white/90 px-5 py-2 text-xs font-black text-[#182443] shadow-md">{label}</span>
  </div>;
}

export function MugStudio() {
  const es = useSelector((state: RootState) => state.language.language) === "es";
  const studio = useStudioCatalog("MUG");
  const cart = useStudioCart("MUG");
  const [photos, setPhotos] = useState<[string | null, string | null]>([null, null]);
  const [mugCrops, setMugCrops] = useState<MugCrops>({ front: DEFAULT_CROP, back: DEFAULT_CROP });
  const [color, setColor] = useState<MugColor>("black");
  const sizeName = studio.variant?.name || "";
  const size = /15/.test(sizeName) ? "15" : "11";
  const available = /15/.test(sizeName) ? MUG_COLORS_BY_SIZE["15"] : /11/.test(sizeName) ? MUG_COLORS_BY_SIZE["11"] : (Object.keys(MUG_COLORS) as MugColor[]);
  const adminColors = studio.hasOption(COLOR_OPTION);
  useCatalogEdit(cart.editing, studio, useCallback((selection: CatalogSelection) => {
    setPhotos([selection.photos[0] || null, selection.photos[1] || null]);
    setMugCrops(selection.mugCrops ? normalizeMugCrops(selection.mugCrops, selection.crop) : normalizeMugCrops(null, selection.crop));
    const saved = (Object.keys(MUG_COLORS) as MugColor[]).find((key) => MUG_COLORS[key].es === selection.options.color);
    if (saved) setColor(saved);
  }, []));
  // Keep the colour valid for the chosen size (e.g. yellow only exists in 11 oz).
  useEffect(() => { if (!available.includes(color)) setColor(available[0]); }, [available, color]);
  const colorName = adminColors ? studio.optionValue(COLOR_OPTION) : MUG_COLORS[color][es ? "es" : "pt"];
  const accent = adminColors ? mugHex(studio.optionValue(COLOR_OPTION)) : MUG_COLORS[color].hex;
  const printFile = studio.printFile ?? studio.guide("photo", { color: colorName || "" });
  const wrapWidth = printFile?.width || 2700;
  const wrapHeight = printFile?.height || (size === "15" ? 1140 : 1050);
  const wrapAspect = wrapWidth / wrapHeight;
  const windowAspect = wrapAspect / 2;
  const facePrintFile = { width: Math.floor(wrapWidth / 2), height: wrapHeight };
  const changePhoto = (side: 0 | 1, value: string) => { setPhotos((current) => { const next: [string | null, string | null] = [...current]; next[side] = value; return next; }); setMugCrops((current) => ({ ...current, [side === 0 ? "front" : "back"]: DEFAULT_CROP })); };
  const changeCrop = (side: "front" | "back", value: ImageCrop) => setMugCrops((current) => ({ ...current, [side]: value }));
  const backHint = photos[0] && !photos[1] ? (es ? "Sube una imagen diferente para la parte trasera." : "Carrega uma imagem diferente para a parte traseira.") : undefined;
  const controls = (
    <div className="mt-6 space-y-6">
      {!adminColors && <fieldset>
        <legend className="text-sm font-black">{es ? "Color del asa y el interior" : "Cor da asa e do interior"}</legend>
        <div className="mt-3 flex flex-wrap gap-2">
          {available.map((key) => <button key={key} type="button" onClick={() => setColor(key)} aria-pressed={color === key} className={`focus-ring flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-black transition ${color === key ? "border-[#ee5264] bg-[#fff0e8] text-[#ee5264]" : "border-[#dfd3cc] hover:border-[#ee5264]"}`}><span className="h-4 w-4 shrink-0 rounded-full border border-black/10 shadow-sm" style={{ backgroundColor: MUG_COLORS[key].hex }} />{MUG_COLORS[key][es ? "es" : "pt"]}</button>)}
        </div>
      </fieldset>}
      <div>
        <p className="text-sm font-black">{es ? "Imágenes de la taza" : "Imagens da caneca"}</p>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <div className="rounded-2xl border border-[#eadfd8] bg-[#fffaf5] p-3"><p className="text-xs font-black text-[#182443]">{es ? "Parte frontal" : "Parte frontal"}</p><UploadButton photo={photos[0]} onPhoto={(value) => changePhoto(0, value)} es={es} label={photos[0] ? (es ? "Cambiar imagen frontal" : "Alterar imagem frontal") : (es ? "Subir imagen frontal" : "Carregar imagem frontal")} /><PrintFileNote printFile={facePrintFile} photo={photos[0]} es={es} /></div>
          <div className="rounded-2xl border border-[#eadfd8] bg-[#fffaf5] p-3"><p className="text-xs font-black text-[#182443]">{es ? "Parte trasera" : "Parte traseira"}</p><UploadButton photo={photos[1]} onPhoto={(value) => changePhoto(1, value)} es={es} label={photos[1] ? (es ? "Cambiar imagen trasera" : "Alterar imagem traseira") : (es ? "Subir imagen trasera" : "Carregar imagem traseira")} /><PrintFileNote printFile={facePrintFile} photo={photos[1]} es={es} /></div>
        </div>
        {(photos[0] || photos[1]) && <div className="mt-4 rounded-2xl border border-[#eadfd8] bg-white p-3.5"><p className="text-[11px] font-black text-[#59627b]">{es ? "Escala y posición" : "Tamanho e posição"}</p><div className="mt-3 grid gap-3 sm:grid-cols-2">{(["front", "back"] as const).map((side) => <label key={side} className="text-[11px] font-black text-[#182443]">{side === "front" ? (es ? "Frontal" : "Frontal") : (es ? "Trasera" : "Traseira")} · {Math.round(mugCrops[side].zoom * 100)}%<input aria-label={side === "front" ? "Front image zoom" : "Back image zoom"} type="range" min={CROP_LIMITS.minZoom} max={CROP_LIMITS.maxZoom} step="0.05" value={mugCrops[side].zoom} onChange={(event) => changeCrop(side, normalizeCrop({ ...mugCrops[side], zoom: Number(event.target.value) }))} className="mt-2 w-full accent-[#ee5264]" /></label>)}</div><p className="mt-2 text-[11px] leading-5 text-[#737b90]">{es ? "Arrastra cada imagen en su propia vista para cambiar su posición." : "Arrasta cada imagem na sua própria vista para mudar a posição."}</p></div>}
      </div>
    </div>
  );
  const preview = (
    <div className="flex min-h-[500px] flex-col items-center justify-center rounded-[22px] bg-gradient-to-b from-[#fbf5f0] to-[#f4ebe3] p-5 sm:p-8">
      <div className="grid w-full max-w-[760px] grid-cols-1 gap-8 sm:grid-cols-2 sm:gap-5">
        <MugWrapView side="front" photo={photos[0]} crop={mugCrops.front} onCrop={(value) => changeCrop("front", value)} accent={accent} windowAspect={windowAspect} size={size} label={es ? "Vista frontal" : "Vista frontal"} alt={es ? "Sube la imagen frontal" : "Carrega a imagem frontal"} />
        <MugWrapView side="back" photo={photos[1]} crop={mugCrops.back} onCrop={(value) => changeCrop("back", value)} accent={accent} windowAspect={windowAspect} size={size} label={es ? "Vista trasera" : "Vista traseira"} alt={es ? "Sube la imagen trasera" : "Carrega a imagem traseira"} />
      </div>
      <p className="mt-7 text-center text-xs font-bold text-[#737b90]">{es ? "Taza de cerámica · Una imagen independiente en cada lado" : "Caneca de cerâmica · Uma imagem independente em cada lado"}</p>
    </div>
  );
  return <StudioShell eyebrow={es ? "TAZAS PERSONALIZADAS" : "CANECAS PERSONALIZADAS"} title={es ? "Tazas personalizadas con tus fotos" : "Começa cada manhã com as tuas melhores memórias"} body={es ? "Compra online tazas personalizadas de cerámica con asa e interior de color. Elige el tamaño y el color, y añade una imagen frontal y otra trasera." : "Caneca de cerâmica com asa e interior de cor. Escolhe o tamanho e a cor, e adiciona uma imagem frontal e outra traseira."} detail={es ? "Compra tazas personalizadas online: elige el tamaño, el color del asa y del interior, y añade una imagen en la parte frontal y otra en la trasera." : undefined} controls={controls} preview={preview} es={es} studio={studio} catalogTitle={es ? "Más tazas" : "Mais canecas"} action={catalogAction(studio, cart, es, photos, adminColors ? {} : { color: MUG_COLORS[color].es }, { printFile: facePrintFile, zoom: Math.max(mugCrops.front.zoom, mugCrops.back.zoom), hint: backHint, selection: { crop: mugCrops.front, mugCrops } })}
           
internalLinks={
  <p>
    {es ? (
      <>
        También puedes{" "}
        <Link href="/calendars" className="font-bold text-[#ee5264] underline underline-offset-4">
          hacer tu propio calendario
        </Link>
        {" "}o crear una{" "}
        <Link href="/templates" className="font-bold text-[#ee5264] underline underline-offset-4">
          tarjeta de cumpleaños para amiga
        </Link>
        .
      </>
    ) : (
      <>
        Também podes{" "}
        <Link href="/calendars" className="font-bold text-[#ee5264] underline underline-offset-4">
          criar o teu próprio calendário
        </Link>
        {" "}ou criar um{" "}
        <Link href="/templates" className="font-bold text-[#ee5264] underline underline-offset-4">
          cartão de aniversário para uma amiga
        </Link>
        .
      </>
    )}
  </p>
}

           />;
}
