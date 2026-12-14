// Promotional packs: the price rules (lib/bundles.ts), the admin form's money and dates (lib/bundle-form.ts), and how
// a pack's product is carried by a cart line (validation and the cart's fingerprint).
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/server/prisma", () => ({ prisma: {} }));

import { bundleIsOnSale, bundleSavings, bundleSlug, priceBundles, type BundleDefinition, type BundleLine } from "@/lib/bundles";
import { blankBundleForm, centsToEuros, eurosToCents, formFromBundle, formToPayload, isoToLocal, localToIso, packPreview } from "@/lib/bundle-form";
import { cartLineFingerprint } from "@/lib/server/cart";
import { cartLineSchema } from "@/lib/server/validation";
import { defaultCardCustomization, type CartItem } from "@/lib/store";

const B = "cm00000000000000000bundle1";
const I_MUG = "cm0000000000000000000item1";
const I_ART = "cm0000000000000000000item2";
const I_MAG = "cm0000000000000000000item3";
const MUG = "cm0000000000000000000mug01"; const MUG_V = "cm00000000000000000mugvar01";
const ART = "cm0000000000000000000art01"; const ART_V = "cm00000000000000000artvar01";
const MAG = "cm0000000000000000000mag01";

// Special Gift Bundle: 1 mug (15,00) + 1 wall art (25,00) + 2 magnets (8,00 each) = 56,00, sold for 45,00.
const pack: BundleDefinition = { id: B, name: "Special Gift Bundle", priceCents: 4500, items: [
  { id: I_MUG, productId: MUG, variantId: MUG_V, quantity: 1 },
  { id: I_ART, productId: ART, variantId: ART_V, quantity: 1 },
  { id: I_MAG, productId: MAG, variantId: null, quantity: 2 },
] };
const available = new Map([[B, pack]]);
const line = (id: string, itemId: string, productId: string, variantId: string | null, quantity: number, unitPriceCents: number, instance = "pack-aaaaaa"): BundleLine => ({ id, quantity, productId, variantId, unitPriceCents, bundle: { id: B, itemId, instance } });
const full = (instance = "pack-aaaaaa") => [line("l1", I_MUG, MUG, MUG_V, 1, 1500, instance), line("l2", I_ART, ART, ART_V, 1, 2500, instance), line("l3", I_MAG, MAG, null, 2, 800, instance)];

describe("pack price", () => {
  it("a complete pack costs the pack price: the saving is the difference to the products on their own", () => {
    const { groups, savingsCents } = priceBundles(full(), available);
    expect(groups).toEqual([expect.objectContaining({ bundleId: B, name: "Special Gift Bundle", complete: true, issue: null, regularCents: 5600, bundleCents: 4500, savingsCents: 1100, lineIds: ["l1", "l2", "l3"] })]);
    expect(savingsCents).toBe(1100);
  });

  it("the price comes from the lines the server priced, not from the pack's own figures", () => {
    // The products got cheaper: 5200 on their own against a pack price of 4500.
    expect(priceBundles([line("l1", I_MUG, MUG, MUG_V, 1, 1200), line("l2", I_ART, ART, ART_V, 1, 2000), line("l3", I_MAG, MAG, null, 2, 1000)], available).savingsCents).toBe(5200 - 4500);
  });

  it("a pack never costs more than its products: a pack priced above them gives no saving", () => {
    const cheap = [line("l1", I_MUG, MUG, MUG_V, 1, 500), line("l2", I_ART, ART, ART_V, 1, 500), line("l3", I_MAG, MAG, null, 2, 500)];
    expect(priceBundles(cheap, available)).toMatchObject({ savingsCents: 0, groups: [{ complete: true, regularCents: 2000, bundleCents: 2000 }] });
  });

  it("two copies of the pack are priced one by one", () => {
    const { groups, savingsCents } = priceBundles([...full("pack-aaaaaa"), ...full("pack-bbbbbb").map((item) => ({ ...item, id: `${item.id}b` }))], available);
    expect(groups.map((group) => [group.instance, group.complete, group.savingsCents])).toEqual([["pack-aaaaaa", true, 1100], ["pack-bbbbbb", true, 1100]]);
    expect(savingsCents).toBe(2200);
  });

  it("lines outside any pack are left alone", () => {
    const result = priceBundles([...full(), { id: "solo", quantity: 3, productId: MUG, variantId: MUG_V, unitPriceCents: 1500, bundle: null }], available);
    expect(result.groups).toHaveLength(1);
    expect(result.groups[0].lineIds).not.toContain("solo");
  });
});

describe("a pack that is not complete or not as defined gets no saving", () => {
  const none = (lines: BundleLine[]) => priceBundles(lines, available);

  it("a product still to be added", () => {
    expect(none(full().slice(0, 2))).toMatchObject({ savingsCents: 0, groups: [{ complete: false, issue: "missing", bundleCents: 4000, regularCents: 4000 }] });
    expect(none([full()[0]]).groups[0]).toMatchObject({ complete: false, issue: "missing" });
  });

  it("a different product, size or quantity than the pack defines", () => {
    expect(none(full().map((item) => (item.id === "l2" ? { ...item, productId: MUG } : item))).groups[0]).toMatchObject({ complete: false, issue: "mismatch" });
    expect(none(full().map((item) => (item.id === "l1" ? { ...item, variantId: "cm0000000000000000000other" } : item))).groups[0]).toMatchObject({ complete: false, issue: "mismatch" });
    expect(none(full().map((item) => (item.id === "l1" ? { ...item, variantId: null } : item))).groups[0]).toMatchObject({ complete: false, issue: "mismatch" });
    expect(none(full().map((item) => (item.id === "l3" ? { ...item, quantity: 1 } : item))).groups[0]).toMatchObject({ complete: false, issue: "mismatch" });
    expect(none(full().map((item) => (item.id === "l3" ? { ...item, quantity: 5 } : item))).savingsCents).toBe(0);
  });

  it("the same product twice for one place in the pack, or an extra line", () => {
    expect(none([...full(), line("dup", I_MUG, MUG, MUG_V, 1, 1500)]).groups[0]).toMatchObject({ complete: false, issue: "mismatch" });
    expect(none([...full(), line("odd", "cm00000000000000000unknown1", MUG, MUG_V, 1, 1500)]).groups[0]).toMatchObject({ complete: false, issue: "mismatch" });
  });

  it("a pack that is switched off, expired or deleted: its lines are charged as they are", () => {
    expect(priceBundles(full(), new Map()).groups[0]).toMatchObject({ complete: false, issue: "unavailable", savingsCents: 0, regularCents: 5600 });
    expect(priceBundles(full(), new Map()).savingsCents).toBe(0);
  });

  it("one finished copy does not complete another: each copy needs all of its own products", () => {
    const second = full("pack-bbbbbb").slice(0, 2).map((item) => ({ ...item, id: `${item.id}b` }));
    const { groups, savingsCents } = priceBundles([...full("pack-aaaaaa"), ...second], available);
    expect(groups.map((group) => [group.instance, group.complete])).toEqual([["pack-aaaaaa", true], ["pack-bbbbbb", false]]);
    expect(savingsCents).toBe(1100);
  });
});

describe("when a pack is on sale", () => {
  const now = new Date("2026-12-14T12:00:00Z");
  it("only an active pack, inside its dates", () => {
    expect(bundleIsOnSale({ status: "ACTIVE", startsAt: null, endsAt: null }, now)).toBe(true);
    expect(bundleIsOnSale({ status: "DRAFT", startsAt: null, endsAt: null }, now)).toBe(false);
    expect(bundleIsOnSale({ status: "ARCHIVED", startsAt: null, endsAt: null }, now)).toBe(false);
    expect(bundleIsOnSale({ status: "ACTIVE", startsAt: "2026-12-20T00:00:00Z", endsAt: null }, now)).toBe(false); // not yet
    expect(bundleIsOnSale({ status: "ACTIVE", startsAt: null, endsAt: "2026-12-01T00:00:00Z" }, now)).toBe(false); // over
    expect(bundleIsOnSale({ status: "ACTIVE", startsAt: new Date("2026-12-01T00:00:00Z"), endsAt: new Date("2026-12-31T00:00:00Z") }, now)).toBe(true);
  });

  it("the saving figures", () => {
    expect(bundleSavings(5600, 4500)).toEqual({ bundleCents: 4500, savingsCents: 1100, percent: 20 });
    expect(bundleSavings(1000, 1500)).toEqual({ bundleCents: 1000, savingsCents: 0, percent: 0 });
    expect(bundleSavings(0, 1500)).toEqual({ bundleCents: 0, savingsCents: 0, percent: 0 });
  });

  it("a pack's address from its name", () => {
    expect(bundleSlug("Special Gift Bundle")).toBe("special-gift-bundle");
    expect(bundleSlug("  ¡Pack Mamá & Papá! 2026 ")).toBe("pack-mama-papa-2026");
    expect(bundleSlug("!!!")).toBe("pack");
  });
});

describe("the admin form", () => {
  it("reads euros the way people type them", () => {
    expect(eurosToCents("39,90")).toBe(3990);
    expect(eurosToCents("39.9")).toBe(3990);
    expect(eurosToCents(" 40 € ")).toBe(4000);
    expect(eurosToCents("0,05")).toBe(5);
    for (const bad of ["", "abc", "-5", "1,234", "1.2.3", "€"]) expect(eurosToCents(bad)).toBeNull();
    expect(centsToEuros(3990)).toBe("39,90");
    expect(centsToEuros(eurosToCents("12,5")!)).toBe("12,50");
  });

  it("converts dates between the form and the server", () => {
    const iso = localToIso("2026-12-24T10:30")!;
    expect(new Date(iso).getHours()).toBe(10); // the admin's own clock time
    expect(isoToLocal(iso)).toBe("2026-12-24T10:30");
    expect(localToIso("")).toBeNull();
    expect(localToIso("not a date")).toBeNull();
    expect(isoToLocal(null)).toBe("");
  });

  const valid = () => ({ ...blankBundleForm(), name: " Special Gift Bundle ", price: "45,00", items: [{ productId: MUG, variantId: MUG_V, quantity: "1" }, { productId: MAG, variantId: "", quantity: "2" }] });

  it("builds what the server expects", () => {
    const result = formToPayload({ ...valid(), description: "  A gift  ", status: "ACTIVE", startsAt: "2026-12-01T00:00", endsAt: "2026-12-31T23:59" });
    expect(result).toMatchObject({ ok: true, payload: { name: "Special Gift Bundle", description: "A gift", imageUrl: null, priceCents: 4500, status: "ACTIVE", items: [{ productId: MUG, variantId: MUG_V, quantity: 1 }, { productId: MAG, variantId: null, quantity: 2 }] } });
    expect(result.ok && result.payload.startsAt && result.payload.endsAt && result.payload.endsAt > result.payload.startsAt).toBe(true);
  });

  it("says what to fix", () => {
    const error = (patch: object) => { const result = formToPayload({ ...valid(), ...patch }); return result.ok ? null : result.error; };
    expect(error({ name: " " })).toMatch(/name/);
    expect(error({ price: "" })).toMatch(/price/);
    expect(error({ price: "0,50" })).toMatch(/at least 1,00/);
    expect(error({ items: [] })).toMatch(/at least one product/);
    expect(error({ items: [{ productId: "", variantId: "", quantity: "1" }] })).toMatch(/Choose a product for line 1/);
    expect(error({ items: [{ productId: MUG, variantId: "", quantity: "0" }] })).toMatch(/quantity of line 1/);
    expect(error({ items: [{ productId: MUG, variantId: "", quantity: "1.5" }] })).toMatch(/quantity of line 1/);
    expect(error({ startsAt: "2026-12-31T00:00", endsAt: "2026-12-01T00:00" })).toMatch(/end date must be after/);
  });

  it("shows the regular price, the saving and whether the price is a real offer", () => {
    expect(packPreview(5600, { price: "45,00" })).toMatchObject({ savingsCents: 1100, percent: 20, valid: true });
    expect(packPreview(5600, { price: "56,00" }).valid).toBe(false);
    expect(packPreview(5600, { price: "70" })).toMatchObject({ savingsCents: 0, valid: false });
    expect(packPreview(5600, { price: "abc" })).toMatchObject({ priceCents: null, valid: false });
  });

  it("loads a saved pack back into the form", () => {
    const form = formFromBundle({ name: "Pack", description: null, imageUrl: null, priceCents: 3990, status: "DRAFT", startsAt: null, endsAt: null, items: [{ productId: MUG, variantId: null, quantity: 2 }] });
    expect(form).toMatchObject({ price: "39,90", description: "", items: [{ productId: MUG, variantId: "", quantity: "2" }] });
  });
});

describe("a pack's product in the cart", () => {
  const card = defaultCardCustomization();
  const mugItem = (bundle?: unknown) => ({ id: "cart-item-1", quantity: 1, productId: null, card, ...(bundle !== undefined ? { bundle } : {}), product: { kind: "CATALOG", productKind: "MUG", productId: MUG, variantId: MUG_V, options: { color: "Negro" }, photos: ["https://res.cloudinary.com/demo/image/upload/a.jpg", "https://res.cloudinary.com/demo/image/upload/b.jpg"], name: "Taza", detail: "", image: null, priceCents: 1500, mugCrops: { front: { zoom: 1, x: 0.5, y: 0.5 }, back: { zoom: 1, x: 0.5, y: 0.5 } } } });
  const ref = { id: B, itemId: I_MUG, instance: "pack-aaaaaa", name: "Special Gift Bundle" };

  it("accepts the pack reference and nothing else of it", () => {
    expect(cartLineSchema.parse(mugItem({ ...ref, price: 1 })).bundle).toEqual(ref);
    expect(cartLineSchema.parse(mugItem()).bundle).toBeUndefined();
    expect(cartLineSchema.parse(mugItem(null)).bundle).toBeNull();
  });

  it("refuses a malformed reference", () => {
    for (const bad of [{ ...ref, id: "x" }, { ...ref, itemId: "x" }, { ...ref, instance: "a b" }, { ...ref, instance: "short" }, { ...ref, instance: "x".repeat(41) }]) expect(() => cartLineSchema.parse(mugItem(bad))).toThrow();
  });

  const resolved = { unitPriceCents: 1500, productId: MUG, templateSlug: null, product: mugItem().product as never, productPriceCents: null, productName: null, cardSizeSku: null };
  const withBundle = (bundle: CartItem["bundle"]) => ({ ...(mugItem() as unknown as CartItem), bundle });

  it("a pack's line is a different line from the same product bought alone, and each copy of the pack is its own", () => {
    const alone = cartLineFingerprint(withBundle(undefined), resolved);
    const first = cartLineFingerprint(withBundle(ref), resolved);
    const second = cartLineFingerprint(withBundle({ ...ref, instance: "pack-bbbbbb" }), resolved);
    expect(new Set([alone, first, second]).size).toBe(3);
  });

  it("lines outside a pack keep exactly the fingerprint they always had, and the pack's display name does not change it", () => {
    expect(cartLineFingerprint(withBundle(null), resolved)).toBe(cartLineFingerprint(withBundle(undefined), resolved));
    expect(cartLineFingerprint(withBundle(ref), resolved)).toBe(cartLineFingerprint(withBundle({ ...ref, name: "Renamed" }), resolved));
  });
});
