// Promotional packs ("bundles"): several products sold together at one special price.
//
// A pack is only a price rule. Each of its products is an ordinary cart line (own size, customization,
// photos and print shop) that carries a reference to the pack it was added for: { id, itemId, instance }.
// `instance` tells two copies of the same pack in one cart apart. The server prices the cart (never the
// browser): a pack's saving is given only when ONE instance has EVERY product of the pack, exactly as the pack
// defines it (same product, same size, same quantity). Anything else is charged at the normal prices.
//
// The saving is taken off the order as a discount (Order.discountCents), so payments, delivery, island
// charges and print orders see the same lines they always did.

export type BundleRef = { id: string; itemId: string; instance: string; name?: string | null };

// A pack as stored: the products it includes and its selling price.
export type BundleDefinition = {
  id: string;
  name: string;
  priceCents: number;
  items: { id: string; productId: string; variantId: string | null; quantity: number }[];
};

// A cart line as the pricing sees it (the price is the server's, from the database).
export type BundleLine = {
  id: string;
  quantity: number;
  productId: string | null;
  variantId: string | null;
  unitPriceCents: number;
  // What each unit costs above the version the pack includes (a card in a dearer size than the standard one).
  // It is paid on top of the pack price, so the saving stays the one the pack promises.
  extraUnitCents?: number;
  bundle?: BundleRef | null;
};

export type BundleIssue = "unavailable" | "missing" | "mismatch";

export type BundleGroup = {
  bundleId: string;
  name: string;
  instance: string;
  lineIds: string[];
  // The products at their normal prices, and what the pack charges for them.
  regularCents: number;
  bundleCents: number;
  savingsCents: number;
  // Complete: every product is there as the pack defines it (the saving applies). Otherwise `issue` says why not.
  complete: boolean;
  issue: BundleIssue | null;
};

export type BundlePricing = { groups: BundleGroup[]; savingsCents: number };

export const MAX_BUNDLE_ITEMS = 12;

// Whether a pack is on sale at `now`: switched on and inside its dates (when it has any).
export function bundleIsOnSale(bundle: { status: string; startsAt: Date | string | null; endsAt: Date | string | null }, now: Date = new Date()) {
  if (bundle.status !== "ACTIVE") return false;
  const time = now.getTime();
  if (bundle.startsAt && new Date(bundle.startsAt).getTime() > time) return false;
  if (bundle.endsAt && new Date(bundle.endsAt).getTime() < time) return false;
  return true;
}

// What a pack's products cost on their own, and the saving of buying the pack. The saving is never negative:
// a pack priced above its products simply gives no saving.
export function bundleSavings(regularCents: number, priceCents: number) {
  const bundleCents = Math.min(Math.max(0, priceCents), regularCents);
  const savingsCents = regularCents - bundleCents;
  return { bundleCents, savingsCents, percent: regularCents > 0 ? Math.round((savingsCents / regularCents) * 100) : 0 };
}

const sameVariant = (a: string | null | undefined, b: string | null | undefined) => (a ?? null) === (b ?? null);

// Prices the packs in a cart. `available` holds the packs that are on sale right now, by id; a line that
// refers to a pack that is not there (switched off, expired, deleted) is just an ordinary line.
export function priceBundles(lines: BundleLine[], available: Map<string, BundleDefinition>): BundlePricing {
  const groups = new Map<string, BundleLine[]>();
  for (const line of lines) {
    if (!line.bundle) continue;
    const key = `${line.bundle.id}\u0000${line.bundle.instance}`;
    groups.set(key, [...(groups.get(key) || []), line]);
  }

  const result: BundleGroup[] = [];
  for (const members of groups.values()) {
    const ref = members[0].bundle!;
    const definition = available.get(ref.id);
    const regularCents = members.reduce((sum, line) => sum + line.unitPriceCents * line.quantity, 0);
    const base = { bundleId: ref.id, name: definition?.name ?? ref.name ?? "", instance: ref.instance, lineIds: members.map((line) => line.id), regularCents };
    if (!definition) { result.push({ ...base, bundleCents: regularCents, savingsCents: 0, complete: false, issue: "unavailable" }); continue; }

    // Every product of the pack must be in this instance exactly once, as the pack defines it, and nothing else.
    const knownItems = new Set(definition.items.map((item) => item.id));
    const strangers = members.some((line) => !knownItems.has(line.bundle!.itemId));
    let missing = false;
    let wrong = false;
    for (const item of definition.items) {
      const found = members.filter((line) => line.bundle?.itemId === item.id);
      if (found.length === 0) missing = true;
      else if (found.length > 1 || found[0].productId !== item.productId || !sameVariant(found[0].variantId, item.variantId) || found[0].quantity !== item.quantity) wrong = true;
    }
    if (strangers || wrong || missing) { result.push({ ...base, bundleCents: regularCents, savingsCents: 0, complete: false, issue: strangers || wrong ? "mismatch" : "missing" }); continue; }

    const extraCents = members.reduce((sum, line) => sum + (line.extraUnitCents ?? 0) * line.quantity, 0);
    const { bundleCents, savingsCents } = bundleSavings(regularCents, definition.priceCents + extraCents);
    result.push({ ...base, bundleCents, savingsCents, complete: true, issue: null });
  }

  return { groups: result, savingsCents: result.reduce((sum, group) => sum + group.savingsCents, 0) };
}

// "Special Gift Bundle" → "special-gift-bundle" (the pack's address).
export function bundleSlug(name: string) {
  const slug = name.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
  return slug || "pack";
}
