// Promotional packs on the server: what the admin may save, what the shop shows, and the packs the cart
// pricing may use. The rules of the price itself are in lib/bundles.ts.
import { revalidatePath } from "next/cache";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { MAX_BUNDLE_ITEMS, bundleIsOnSale, bundleSavings, bundleSlug, priceBundles, type BundleDefinition, type BundleLine } from "@/lib/bundles";
import { PRODUCT_KIND_INFO, isProductKind } from "@/lib/products";
import { CatalogError } from "./errors";
import { prisma } from "./prisma";

type Db = Prisma.TransactionClient | typeof prisma;

// Packs are made of the products customised in a studio. Cards are sold through the card editor, not a studio.
export const BUNDLE_PRODUCT_KINDS = ["WALL_ART", "MAGNET", "PHONE_CASE", "MUG", "CALENDAR"] as const;

const itemsInclude = {
  orderBy: { sortOrder: "asc" },
  include: {
    product: { select: { id: true, name: true, kind: true, active: true, basePriceCents: true, images: { take: 1, orderBy: { sortOrder: "asc" }, select: { alt: true, asset: { select: { url: true } } } }, variants: { where: { active: true }, select: { id: true } } } },
    variant: { select: { id: true, name: true, priceCents: true, active: true } },
  },
} satisfies Prisma.Bundle$itemsArgs;
export const bundleInclude = { items: itemsInclude } satisfies Prisma.BundleInclude;
type BundleRow = Prisma.BundleGetPayload<{ include: typeof bundleInclude }>;

const dateInput = z.string().datetime({ offset: true }).nullable().optional();

// What the admin sends to create or change a pack.
export const bundleInputSchema = z.object({
  name: z.string().trim().min(2, "Give the pack a name").max(120),
  description: z.string().trim().max(2000).nullable().optional(),
  // A picture uploaded through the admin uploader (https only).
  imageUrl: z.string().trim().url().max(2000).regex(/^https:\/\//, "The image must be an https link").nullable().optional(),
  priceCents: z.number().int("Enter the price in cents").min(100, "The pack price must be at least 1,00 €").max(10_000_000),
  status: z.enum(["DRAFT", "ACTIVE", "ARCHIVED"]),
  startsAt: dateInput,
  endsAt: dateInput,
  items: z.array(z.object({
    productId: z.string().cuid(),
    variantId: z.string().cuid().nullable().optional(),
    quantity: z.number().int().min(1).max(20),
  })).min(1, "Add at least one product").max(MAX_BUNDLE_ITEMS),
});
export type BundleInput = z.infer<typeof bundleInputSchema>;

// The admin's request, or a CatalogError saying the first thing to fix (instead of a bare "validation failed").
export function parseBundleInput(body: unknown): BundleInput {
  const result = bundleInputSchema.safeParse(body);
  if (result.success) return result.data;
  const issue = result.error.issues[0];
  throw new CatalogError(issue?.message && issue.message !== "Required" ? issue.message : `Check the pack: “${issue?.path.join(".") || "form"}” is not valid.`, 400);
}

// A pack as the shop and the admin show it.
export function toBundleView(bundle: BundleRow, now: Date = new Date()) {
  const items = bundle.items.map((item) => {
    const unitPriceCents = item.variant ? item.variant.priceCents : item.product.basePriceCents;
    const needsSize = item.product.variants.length > 0;
    // Still sellable: the product is on sale and, when it has sizes, the pack's size still exists.
    const available = item.product.active && (!needsSize || Boolean(item.variant?.active));
    return {
      id: item.id,
      productId: item.productId,
      variantId: item.variantId,
      quantity: item.quantity,
      name: item.product.name,
      kind: item.product.kind,
      path: isProductKind(item.product.kind) ? PRODUCT_KIND_INFO[item.product.kind].path : "/",
      variantName: item.variant?.name ?? null,
      image: item.product.images[0]?.asset.url ?? null,
      imageAlt: item.product.images[0]?.alt ?? null,
      unitPriceCents,
      available,
    };
  });
  const regularCents = items.reduce((sum, item) => sum + item.unitPriceCents * item.quantity, 0);
  const { savingsCents, percent } = bundleSavings(regularCents, bundle.priceCents);
  const allAvailable = items.length > 0 && items.every((item) => item.available);
  return {
    id: bundle.id,
    slug: bundle.slug,
    name: bundle.name,
    description: bundle.description,
    imageUrl: bundle.imageUrl,
    priceCents: bundle.priceCents,
    status: bundle.status,
    startsAt: bundle.startsAt?.toISOString() ?? null,
    endsAt: bundle.endsAt?.toISOString() ?? null,
    createdAt: bundle.createdAt.toISOString(),
    items,
    regularCents,
    savingsCents,
    savingsPercent: percent,
    // On sale now: switched on, inside its dates, every product still sellable.
    onSale: bundleIsOnSale(bundle, now) && allAvailable,
  };
}
export type BundleView = ReturnType<typeof toBundleView>;

// Packs the shop shows: on sale now and complete.
export async function getPublicBundles(now: Date = new Date(), db: Db = prisma): Promise<BundleView[]> {
  const rows = await db.bundle.findMany({ where: { status: "ACTIVE" }, include: bundleInclude, orderBy: { createdAt: "desc" } });
  return rows.map((row) => toBundleView(row, now)).filter((bundle) => bundle.onSale);
}

// One pack for its page (by address) or for a studio (by id): only when it is on sale.
export async function getPublicBundle(key: string, now: Date = new Date(), db: Db = prisma): Promise<BundleView | null> {
  const row = await db.bundle.findFirst({ where: { status: "ACTIVE", OR: [{ slug: key }, { id: key }] }, include: bundleInclude });
  const view = row ? toBundleView(row, now) : null;
  return view?.onSale ? view : null;
}

// The packs the cart pricing may use: on sale right now, by id. A pack whose product or size is no longer
// sellable is left out, so its lines are charged at the normal prices.
export async function loadBundlesOnSale(ids: string[], now: Date = new Date(), db: Db = prisma): Promise<Map<string, BundleDefinition>> {
  const unique = Array.from(new Set(ids));
  if (!unique.length) return new Map();
  const rows = await db.bundle.findMany({ where: { id: { in: unique }, status: "ACTIVE" }, include: bundleInclude });
  const definitions = new Map<string, BundleDefinition>();
  for (const row of rows) {
    const view = toBundleView(row, now);
    if (!view.onSale) continue;
    definitions.set(row.id, { id: row.id, name: row.name, priceCents: row.priceCents, items: row.items.map((item) => ({ id: item.id, productId: item.productId, variantId: item.variantId, quantity: item.quantity })) });
  }
  return definitions;
}

// The packs in a cart, priced from the database: the saving of every pack whose products are all there.
// Used by the quote shown at checkout and by the order, so both always agree.
export async function priceCartBundles(lines: BundleLine[], now: Date = new Date(), db: Db = prisma) {
  const available = await loadBundlesOnSale(lines.flatMap((line) => (line.bundle ? [line.bundle.id] : [])), now, db);
  return priceBundles(lines, available);
}

// Checks a pack the admin is saving against the catalogue, and returns the items ready to store. Throws a
// CatalogError (shown to the admin) for anything that could not be sold properly.
export async function checkBundleInput(input: BundleInput, db: Db = prisma) {
  const startsAt = input.startsAt ? new Date(input.startsAt) : null;
  const endsAt = input.endsAt ? new Date(input.endsAt) : null;
  if (startsAt && endsAt && endsAt <= startsAt) throw new CatalogError("The end date must be after the start date.", 400);

  const seen = new Set<string>();
  for (const item of input.items) {
    const key = `${item.productId}:${item.variantId ?? ""}`;
    if (seen.has(key)) throw new CatalogError("The same product and size is listed twice. Raise its quantity instead.", 400);
    seen.add(key);
  }

  const products = await db.product.findMany({
    where: { id: { in: input.items.map((item) => item.productId) } },
    select: { id: true, name: true, kind: true, active: true, basePriceCents: true, variants: { where: { active: true }, select: { id: true, name: true, priceCents: true } } },
  });
  const byId = new Map(products.map((product) => [product.id, product]));
  let regularCents = 0;
  const items = input.items.map((item, index) => {
    const product = byId.get(item.productId);
    if (!product) throw new CatalogError("One of the products no longer exists.", 400);
    if (!(BUNDLE_PRODUCT_KINDS as readonly string[]).includes(product.kind)) throw new CatalogError(`“${product.name}” is a card; packs can include mugs, wall art, calendars, magnets and phone cases.`, 400);
    if (input.status === "ACTIVE" && !product.active) throw new CatalogError(`“${product.name}” is switched off. Switch it on, or take it out of the pack, before activating the pack.`, 400);
    let unitCents = product.basePriceCents;
    let variantId: string | null = null;
    if (product.variants.length) {
      const variant = product.variants.find((candidate) => candidate.id === item.variantId);
      if (!variant) throw new CatalogError(`Choose a size for “${product.name}”.`, 400);
      variantId = variant.id;
      unitCents = variant.priceCents;
    } else if (item.variantId) {
      throw new CatalogError(`“${product.name}” has no sizes.`, 400);
    }
    regularCents += unitCents * item.quantity;
    return { productId: product.id, variantId, quantity: item.quantity, sortOrder: index };
  });
  if (input.priceCents >= regularCents) throw new CatalogError(`The pack price must be lower than the regular price of its products (${(regularCents / 100).toFixed(2).replace(".", ",")} €).`, 400);
  return { items, startsAt, endsAt, regularCents };
}

// A free address for a new pack: "special-gift-bundle", then "-2", "-3"…
export async function uniqueBundleSlug(name: string, db: Db = prisma) {
  const base = bundleSlug(name);
  for (let attempt = 1; attempt < 50; attempt += 1) {
    const slug = attempt === 1 ? base : `${base}-${attempt}`;
    if (!(await db.bundle.findUnique({ where: { slug }, select: { id: true } }))) return slug;
  }
  return `${base}-${Date.now().toString(36)}`;
}

// Where a pack shows on the storefront: its own page, the list and the home page.
export function revalidateBundlePages(slug?: string) {
  revalidatePath("/");
  revalidatePath("/bundles");
  if (slug) revalidatePath(`/bundles/${slug}`);
}
