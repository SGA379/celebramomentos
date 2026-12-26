import type { Prisma } from "@prisma/client";
import { CARD_SIZES, DEFAULT_CARD_SIZE, SHARE_DISCOUNT_CODE, templates } from "@/lib/data";
import { normalizeCrop, normalizeMugCrops } from "@/lib/crop";
import { normalizePhotoFrame } from "@/lib/photo-frame";
import { PodApiError } from "@/lib/pod/http";
import { unavailableCombination } from "@/lib/pod/catalog";
import { linkedProductgroup, phoneModel, printeersCatalogReady } from "@/lib/pod/printeers/catalog";
import { CALENDAR_PHOTOS, MAX_PRODUCT_PHOTOS, MAX_SELECTION_PHOTOS, PRODUCT_KIND_INFO, podProviderFor, requiredPhotoCount, variantAttributes, type CatalogProduct } from "@/lib/products";
import { getDeliveryPriceCents } from "@/lib/shipping";
import type { CartItem, CatalogSelection, ProductSelection } from "@/lib/store";
import { prisma } from "./prisma";
import { CatalogError } from "./errors";
import { getCardSizePrices, getDeliveryRates } from "./settings";

export async function ensureCatalog() {
  await Promise.all(templates.map((template) => prisma.postcardTemplate.upsert({
    where: { slug: template.id },
    update: {},
    create: { slug: template.id, name: template.name, type: template.magazineStyle ? "magazine" : template.longText ? "traditional" : "collage", description: template.description, imageCount: template.imageCount, priceCents: Math.round(template.price * 100), active: true },
  })));
  await prisma.shippingMethod.upsert({
    where: { slug: "standard" },
    update: {},
    create: { slug: "standard", name: "Entrega normal", priceCents: 500, freeFromCents: 3500, active: true },
  });
  await prisma.shippingMethod.upsert({
    where: { slug: "express" },
    update: {},
    create: { slug: "express", name: "Entrega express", priceCents: 800, freeFromCents: 3500, active: true },
  });
  await seedDiscountCodes();
}

// The starter codes are created once, on a new shop. Afterwards the admin owns them: one that was renamed or
// deleted in Admin → Discount codes is never created again.
const DISCOUNT_SEED_KEY = "discount_codes_seeded";
// HOLA10, and the reusable coupon for customers who share their creation (checked by hand, no usage cap).
const STARTER_DISCOUNTS = ["HOLA10", SHARE_DISCOUNT_CODE];

export async function seedDiscountCodes() {
  if (await prisma.siteSetting.findUnique({ where: { key: DISCOUNT_SEED_KEY }, select: { id: true } })) return;
  for (const code of STARTER_DISCOUNTS) await prisma.discount.upsert({ where: { code }, update: {}, create: { code, percentage: 10, active: true }, select: { id: true } });
  await prisma.siteSetting.upsert({ where: { key: DISCOUNT_SEED_KEY }, update: {}, create: { key: DISCOUNT_SEED_KEY, value: new Date().toISOString(), isSecret: true } });
}

const UNAVAILABLE_PRODUCT = "Este producto ya no está disponible. Elimínalo de tu cesta para continuar.";

function optionChoices(config: Prisma.JsonValue | null) {
  const choices = config && typeof config === "object" && !Array.isArray(config) ? (config as { choices?: unknown }).choices : null;
  return Array.isArray(choices) ? choices.filter((choice): choice is string => typeof choice === "string") : [];
}

async function resolveCatalogSelection(selection: CatalogSelection): Promise<CatalogSelection> {
  const product = await prisma.product.findFirst({
    where: { id: selection.productId, active: true, kind: selection.productKind },
    include: { variants: { where: { active: true } }, options: true, images: { include: { asset: true }, orderBy: { sortOrder: "asc" }, take: 1 } },
  });
  if (!product) throw new CatalogError(UNAVAILABLE_PRODUCT);
  let priceCents = product.basePriceCents;
  let variantName: string | null = null;
  let variant: { photoCount: number | null; podSku: string | null; provider: string | null } | null = null;
  if (product.variants.length) {
    const chosen = product.variants.find((item) => item.id === selection.variantId);
    if (!chosen) throw new CatalogError("Elige un tamaño disponible para este producto.", 400);
    priceCents = chosen.priceCents;
    variantName = chosen.name;
    variant = variantAttributes(chosen.attributes);
  } else if (selection.variantId) {
    throw new CatalogError("El tamaño elegido ya no está disponible.", 400);
  }
  // Phone cases linked to Printeers: the phone model is a Printeers product of the linked
  // group, checked live (it must exist, belong to that group and be orderable); the admin
  // "Modelo" list is not used for them.
  const printeers = await resolvePrinteersModel(selection, product.metadata);
  const isModelOption = (option: { key: string; name: string }) => MODEL_OPTION.test(option.key) || MODEL_OPTION.test(option.name);

  // Admin-defined options must use one of their configured choices; the studio's
  // own customisation fields (phone model, finish, colour…) are recorded as given.
  const options: Record<string, string> = {};
  const adminKeys = new Set(product.options.map((option) => option.key));
  for (const option of product.options) {
    if (printeers && isModelOption(option)) { options[option.key] = printeers.name; continue; }
    const value = selection.options[option.key]?.trim();
    if (!value) {
      if (option.required) throw new CatalogError(`Elige una opción para "${option.name}".`, 400);
      continue;
    }
    if (!optionChoices(option.config).includes(value)) throw new CatalogError(`La opción "${option.name}" ya no está disponible.`, 400);
    options[option.key] = value;
  }
  for (const [key, value] of Object.entries(selection.options)) {
    if (!adminKeys.has(key) && value.trim()) options[key] = value.trim();
  }
  if (printeers && !product.options.some(isModelOption)) options.modelo = printeers.name;
  // A calendar keeps its optional front cover after the 12 months (photos[12]); other products have up to 12.
  const calendar = selection.productKind === "CALENDAR";
  const photos = selection.photos.slice(0, calendar ? MAX_SELECTION_PHOTOS : MAX_PRODUCT_PHOTOS);
  const metadata = product.metadata as CatalogProduct["metadata"];
  // Never take payment for a combination the print shop cannot make.
  const unavailable = unavailableCombination({ kind: selection.productKind, provider: podProviderFor(selection.productKind, variant?.provider || metadata?.provider), productName: product.name, variantName, podSku: variant?.podSku || null, options, photoCount: Math.max(1, photos.filter(Boolean).length), cardSize: null, cardSku: null });
  if (unavailable) throw new CatalogError(unavailable.reason === "orientation" ? `Este tamaño solo está disponible en ${unavailable.available.toLowerCase()}. Cambia la orientación o elige otro tamaño.` : "Este tamaño no está disponible ahora mismo. Elige otro tamaño.", 400);
  const requiredPhotos = requiredPhotoCount({ metadata, kind: selection.productKind }, variant);
  // Calendars: every month needs its own photo (the cover does not count as a month).
  if ((calendar ? photos.slice(0, CALENDAR_PHOTOS) : photos).filter(Boolean).length < requiredPhotos) throw new CatalogError(requiredPhotos === 1 ? "Sube tu fotografía para este producto." : `Sube ${requiredPhotos} fotografías para este producto.`, 400);
  // A mug designed with the two-sided studio (it carries the framing of each side) is printed from two
  // independent images, so both must be there; a one-image mug is only an older cart line (no framing).
  if (selection.productKind === "MUG" && selection.mugCrops && !(photos[0] && photos[1])) throw new CatalogError("Sube una imagen para la parte frontal de la taza y otra para la trasera.", 400);
  // Only calendars and phone cases have placed photos. The key is left out otherwise, so every other cart line keeps
  // the fingerprint it was saved with (lib/server/cart.ts), and so does a phone case designed with a crop only.
  const { photoFrames, ...chosenSelection } = selection;
  return {
    ...chosenSelection,
    ...((calendar || (printeers && photoFrames?.[0])) && photoFrames ? { photoFrames: photos.map((photo, index) => (photo && photoFrames[index] ? normalizePhotoFrame(photoFrames[index]) : null)) } : {}),
    options,
    photos,
    priceCents,
    name: product.name,
    detail: [variantName, ...Object.values(options)].filter(Boolean).join(" · ") || PRODUCT_KIND_INFO[selection.productKind].es,
    image: product.images[0]?.asset.url || null,
    provider: podProviderFor(selection.productKind, variant?.provider || metadata?.provider),
    sku: variant?.podSku || null,
    crop: selection.productKind === "MUG" ? normalizeCrop(selection.crop) : null,
    mugCrops: selection.productKind === "MUG" && selection.mugCrops ? normalizeMugCrops(selection.mugCrops, selection.crop) : null,
    // Only what the server checked is kept; anything else the browser sent is dropped.
    printeers: printeers ? { productReference: printeers.reference, crop: normalizeCrop(selection.printeers?.crop), printMm: printeers.printMm } : null,
  };
}

const MODEL_OPTION = /modelo|model|móvil|movil|telem/i;

// The Printeers model of a phone case selection (checked against Printeers). A phone case that is
// not linked to Printeers, or has no valid model, is refused.
async function resolvePrinteersModel(selection: CatalogSelection, metadata: unknown) {
  if (selection.productKind !== "PHONE_CASE") return null;
  const group = linkedProductgroup(metadata);
  // Phone cases are made only by Printeers, from the exact Printeers model the customer picks. A case
  // type that is not linked to a Printeers product group (or Printeers not set up) cannot be sold:
  // its order could never be produced (this used to accept a typed model name and then block).
  if (!group || !printeersCatalogReady()) throw new CatalogError("Esta funda no está disponible ahora mismo. Elige otro tipo de funda.", 409);
  const reference = selection.printeers?.productReference;
  if (!reference) throw new CatalogError("Elige el modelo de tu móvil.", 400);
  try {
    const found = await phoneModel(group, reference);
    if (!found) throw new CatalogError("Este modelo de funda ya no está disponible. Elige otro modelo.", 400);
    if (!found.detail.available) throw new CatalogError(`La funda para ${found.detail.name} está agotada ahora mismo.`, 400);
    if (!found.detail.printMm) throw new CatalogError("Este modelo de funda no se puede personalizar ahora mismo.", 400);
    return found.detail;
  } catch (reason) {
    if (reason instanceof PodApiError) throw new CatalogError("No podemos comprobar la disponibilidad de la funda ahora mismo. Inténtalo de nuevo en unos minutos.", 503);
    throw reason;
  }
}

export type ResolvedCartLine = {
  unitPriceCents: number;
  productId: string | null;
  templateSlug: string | null;
  product: ProductSelection | null;
  productPriceCents: number | null;
  productName: string | null;
  // Cards: Prodigi SKU of the chosen card size.
  cardSizeSku: string | null;
  // Cards: what the chosen size costs above the standard one (a pack includes the standard size).
  cardSizeExtraCents?: number;
};

// Prices and validates a cart line from server-side data only; client snapshots are ignored.
export async function resolveCartLine(item: CartItem): Promise<ResolvedCartLine> {
  const selection = item.product;
  if (selection) {
    if (selection.kind !== "CATALOG") throw new CatalogError(UNAVAILABLE_PRODUCT);
    const product = await resolveCatalogSelection(selection);
    return { unitPriceCents: product.priceCents, productId: product.productId, templateSlug: null, product, productPriceCents: null, productName: null, cardSizeSku: null };
  }
  // Everything else is a Card: it must use an active Card template, a card
  // size from PRODUCTS.pdf, and an attached admin product must be an active Card product.
  const templateSlug = item.card?.templateId;
  const template = templateSlug ? await prisma.postcardTemplate.findFirst({ where: { slug: templateSlug, active: true }, select: { priceCents: true } }) : null;
  if (!templateSlug || !template) throw new CatalogError("Esta plantilla de tarjeta ya no está disponible.");
  const size = CARD_SIZES.find((option) => option.id === item.card.size);
  if (!size) throw new CatalogError("Elige un tamaño de tarjeta disponible.", 400);
  let baseCents = template.priceCents;
  let productName: string | null = null;
  if (item.productId) {
    const product = await prisma.product.findFirst({ where: { id: item.productId, active: true, kind: "POSTCARD" }, select: { basePriceCents: true, name: true } });
    if (!product) throw new CatalogError(UNAVAILABLE_PRODUCT);
    baseCents = product.basePriceCents;
    productName = product.name;
  }
  const sizePrices = await getCardSizePrices();
  const sizeCents = sizePrices[size.id];
  return {
    unitPriceCents: baseCents + sizeCents,
    productId: item.productId || null,
    templateSlug,
    product: null,
    productPriceCents: item.productId ? baseCents : null,
    productName,
    cardSizeSku: size.sku,
    cardSizeExtraCents: sizeCents - sizePrices[DEFAULT_CARD_SIZE],
  };
}

export async function deliveryCents(method: CartItem["card"]["delivery"], merchandiseCents: number) {
  return getDeliveryPriceCents(await getDeliveryRates(), method, merchandiseCents);
}
