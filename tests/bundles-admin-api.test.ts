// Bundle offers in the admin (create, edit, activate / deactivate, archive, delete) and on the storefront (only
// packs on sale are shown). The database is a small in-memory stand-in with the same shapes the code reads.
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Variant = { id: string; name: string; priceCents: number; active: boolean };
type Product = { id: string; name: string; kind: string; active: boolean; basePriceCents: number; variants: Variant[]; imageUrl?: string; metadata?: Record<string, unknown> };

const state = vi.hoisted(() => ({
  products: [] as any[],
  bundles: [] as any[],
  audit: [] as any[],
  revalidated: [] as string[],
  role: "ADMIN" as string | null,
  // Card templates that are switched on, and the stored card size prices.
  templates: [] as string[],
  sizePrices: null as null | Record<string, number>,
  inPack: null as null | { bundle: { name: string } },
  counter: 0,
}));

vi.mock("next/cache", () => ({ revalidatePath: (path: string) => { state.revalidated.push(path); } }));
vi.mock("@/lib/server/auth", () => ({
  requireAdmin: async (roles: string[]) => {
    if (!state.role) return { error: Response.json({ error: "Unauthorized" }, { status: 401 }), admin: null };
    return roles.includes(state.role) ? { error: null, admin: { id: "admin-1", role: state.role } } : { error: Response.json({ error: "Forbidden" }, { status: 403 }), admin: null };
  },
}));
vi.mock("@/lib/server/prisma", () => {
  const expand = (row: any) => ({
    ...row,
    items: [...row.items].sort((a, b) => a.sortOrder - b.sortOrder).map((item: any) => {
      const product = state.products.find((candidate: any) => candidate.id === item.productId);
      return {
        ...item,
        product: { id: product.id, name: product.name, kind: product.kind, active: product.active, basePriceCents: product.basePriceCents, metadata: product.metadata ?? null, images: product.imageUrl ? [{ alt: product.name, asset: { url: product.imageUrl } }] : [], variants: product.variants.filter((variant: any) => variant.active).map((variant: any) => ({ id: variant.id })) },
        variant: item.variantId ? product.variants.find((variant: any) => variant.id === item.variantId) ?? null : null,
      };
    }),
  });
  const matches = (row: any, where: any = {}) => (!where.status || row.status === where.status) && (!where.id?.in || where.id.in.includes(row.id)) && (!where.OR || where.OR.some((clause: any) => (clause.slug && row.slug === clause.slug) || (clause.id && row.id === clause.id)));
  const itemsFrom = (items: any) => (items?.create ?? []).map((item: any) => ({ id: `item${++state.counter}`, ...item }));
  const bundle = {
    findMany: async ({ where }: any = {}) => state.bundles.filter((row) => matches(row, where)).map(expand),
    findFirst: async ({ where }: any) => { const row = state.bundles.find((candidate) => matches(candidate, where)); return row ? expand(row) : null; },
    findUnique: async ({ where }: any) => state.bundles.find((row) => (where.id ? row.id === where.id : row.slug === where.slug)) ?? null,
    create: async ({ data }: any) => {
      const { items, ...rest } = data;
      const row = { id: `bundle${++state.counter}`, createdAt: new Date("2026-12-14T09:00:00Z"), updatedAt: new Date(), ...rest, items: itemsFrom(items).map((item: any) => ({ ...item })) };
      state.bundles.push(row);
      return expand(row);
    },
    update: async ({ where, data }: any) => {
      const row = state.bundles.find((candidate) => candidate.id === where.id);
      const { items, ...rest } = data;
      Object.assign(row, rest);
      if (items) row.items = [...row.items, ...itemsFrom(items)];
      return expand(row);
    },
    delete: async ({ where }: any) => { state.bundles = state.bundles.filter((row) => row.id !== where.id); return {}; },
  };
  const db = {
    bundle,
    bundleItem: {
      findMany: async ({ where }: any) => (state.bundles.find((candidate) => candidate.id === where.bundleId)?.items ?? []).map((item: any) => ({ ...item })),
      deleteMany: async ({ where }: any) => { const row = state.bundles.find((candidate) => candidate.id === where.bundleId); if (row) row.items = row.items.filter((item: any) => where.id?.notIn?.includes(item.id)); return {}; },
      update: async ({ where, data }: any) => { for (const row of state.bundles) { const item = row.items.find((candidate: any) => candidate.id === where.id); if (item) Object.assign(item, data); } return {}; },
      findFirst: async () => state.inPack,
    },
    product: {
      findMany: async ({ where }: any) => state.products.filter((product: any) => where.id.in.includes(product.id)).map((product: any) => ({ ...product, variants: product.variants.filter((variant: any) => variant.active) })),
      findUnique: async ({ where }: any) => state.products.find((product: any) => product.id === where.id) ?? null,
      delete: async () => ({}),
    },
    productImage: { deleteMany: async () => ({}) },
    postcardTemplate: { findMany: async ({ where }: any) => where.slug.in.filter((slug: string) => state.templates.includes(slug)).map((slug: string) => ({ slug })) },
    siteSetting: { findUnique: async () => (state.sizePrices ? { value: JSON.stringify(state.sizePrices) } : null) },
    auditLog: { create: async ({ data }: any) => { state.audit.push(data); return data; } },
  };
  return { prisma: { ...db, $transaction: async (work: any) => (typeof work === "function" ? work(db) : Promise.all(work)) } };
});

import { GET as adminList, POST as adminCreate } from "@/app/api/admin/bundles/route";
import { DELETE as adminDelete, PUT as adminUpdate } from "@/app/api/admin/bundles/[id]/route";
import { GET as publicList } from "@/app/api/bundles/route";
import { GET as publicOne } from "@/app/api/bundles/[key]/route";
import { DELETE as deleteProduct } from "@/app/api/admin/products/route";
import { getPublicBundle, getPublicBundles } from "@/lib/server/bundles";

const MUG = "cm0000000000000000000mug01"; const MUG_V = "cm00000000000000000mugvar01"; const MUG_V2 = "cm00000000000000000mugvar02";
const ART = "cm0000000000000000000art01"; const ART_V = "cm00000000000000000artvar01";
const MAG = "cm0000000000000000000mag01";
const CAL = "cm0000000000000000000cal01"; const CAL_V = "cm00000000000000000calvar01";
const CARD = "cm0000000000000000000crd01";

const product = (overrides: Partial<Product> & { id: string }): Product => ({ name: overrides.id, kind: "MUG", active: true, basePriceCents: 0, variants: [], ...overrides });
const seed = () => {
  state.products = [
    product({ id: MUG, name: "Taza", kind: "MUG", basePriceCents: 1999, imageUrl: "https://img.test/mug.jpg", variants: [{ id: MUG_V, name: "11 oz", priceCents: 1500, active: true }, { id: MUG_V2, name: "15 oz", priceCents: 1800, active: true }] }),
    product({ id: ART, name: "Arte de pared pequeño", kind: "WALL_ART", variants: [{ id: ART_V, name: "20 x 25 cm", priceCents: 2500, active: true }] }),
    product({ id: MAG, name: "Imanes", kind: "MAGNET", basePriceCents: 800 }),
    product({ id: CAL, name: "Calendario", kind: "CALENDAR", variants: [{ id: CAL_V, name: "A4", priceCents: 2200, active: true }] }),
    product({ id: CARD, name: "Tarjeta", kind: "POSTCARD", basePriceCents: 500, metadata: { provider: "PRODIGI", templateSlug: "template-2" } }),
  ];
};

const payload = (overrides: Record<string, unknown> = {}) => ({
  name: "Special Gift Bundle", description: "Un regalo completo", imageUrl: "https://res.cloudinary.com/demo/image/upload/pack.jpg", priceCents: 4500, status: "DRAFT",
  items: [{ productId: MUG, variantId: MUG_V, quantity: 1 }, { productId: ART, variantId: ART_V, quantity: 1 }, { productId: MAG, variantId: null, quantity: 2 }],
  ...overrides,
});
const send = (route: (request: NextRequest, context: any) => Promise<Response>, method: string, body?: unknown, id = "") => route(new NextRequest(`http://localhost/api/admin/bundles/${id}`, { method, ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}) }), { params: { id } });
const create = (body: unknown) => send(adminCreate as never, "POST", body);
const message = async (response: Response) => (await response.json()).error as string;

beforeEach(() => { Object.assign(state, { bundles: [], audit: [], revalidated: [], role: "ADMIN", inPack: null, counter: 0, templates: ["template-3", "template-2", "template-magazine"], sizePrices: null }); seed(); });

describe("creating a bundle", () => {
  it("saves the pack with its products, sizes and quantities and shows the regular price and the saving", async () => {
    const response = await create(payload());
    expect(response.status).toBe(201);
    const { bundle } = await response.json();
    expect(bundle).toMatchObject({ name: "Special Gift Bundle", slug: "special-gift-bundle", status: "DRAFT", priceCents: 4500, regularCents: 1500 + 2500 + 2 * 800, savingsCents: 1100, savingsPercent: 20, onSale: false });
    expect(bundle.items.map((item: any) => [item.name, item.variantName, item.quantity, item.unitPriceCents])).toEqual([["Taza", "11 oz", 1, 1500], ["Arte de pared pequeño", "20 x 25 cm", 1, 2500], ["Imanes", null, 2, 800]]);
    expect(state.audit.at(-1)).toMatchObject({ action: "CREATE", entity: "Bundle", metadata: { name: "Special Gift Bundle", priceCents: 4500 } });
    expect(state.revalidated).toEqual(expect.arrayContaining(["/", "/bundles", "/bundles/special-gift-bundle"]));
  });

  it("gives each pack its own address", async () => {
    await create(payload());
    const second = await (await create(payload())).json();
    expect(second.bundle.slug).toBe("special-gift-bundle-2");
  });

  it("can include the calendar, the mug, wall art and magnets together, as in the example", async () => {
    const response = await create(payload({ name: "Pack completo", priceCents: 5000, items: [{ productId: MUG, variantId: MUG_V, quantity: 1 }, { productId: ART, variantId: ART_V, quantity: 1 }, { productId: CAL, variantId: CAL_V, quantity: 1 }] }));
    expect(response.status).toBe(201);
    expect((await response.json()).bundle.regularCents).toBe(1500 + 2500 + 2200);
  });

  it("can include a card with its template, counted in the standard size, next to other products", async () => {
    state.sizePrices = { "5x7": 100, A5: 250 };
    const response = await create(payload({ name: "Taza y tarjeta", priceCents: 1800, status: "ACTIVE", items: [{ productId: CARD, variantId: null, quantity: 1 }, { productId: MUG, variantId: MUG_V, quantity: 1 }] }));
    expect(response.status).toBe(201);
    const { bundle } = await response.json();
    expect(bundle).toMatchObject({ regularCents: 500 + 100 + 1500, savingsCents: 300, onSale: true });
    // Customised in the card editor, opened on the template the card product stands for.
    expect(bundle.items[0]).toMatchObject({ name: "Tarjeta", kind: "POSTCARD", path: "/customize", template: "template-2", unitPriceCents: 600, available: true });
    expect(bundle.items[1]).toMatchObject({ path: "/mugs", template: null });
    expect(await getPublicBundles()).toHaveLength(1);
    // The card is counted in the same way when the price is checked.
    expect((await create(payload({ priceCents: 2100, items: [{ productId: CARD, variantId: null, quantity: 1 }, { productId: MUG, variantId: MUG_V, quantity: 1 }] }))).status).toBe(400);
  });

  it("a card whose template is switched off cannot be put on sale in a pack, and takes a pack off sale", async () => {
    const card = { priceCents: 1800, items: [{ productId: CARD, variantId: null, quantity: 1 }, { productId: MUG, variantId: MUG_V, quantity: 1 }] };
    await create(payload({ ...card, status: "ACTIVE" }));
    state.templates = ["template-3"];
    const refused = await create(payload({ ...card, name: "Another", status: "ACTIVE" }));
    expect(refused.status).toBe(400);
    expect(await message(refused)).toMatch(/card template of “Tarjeta” is switched off/);
    expect((await create(payload({ ...card, name: "Another", status: "DRAFT" }))).status).toBe(201);
    expect(await getPublicBundles()).toHaveLength(0);
  });

  it.each([
    ["a price that is not lower than the products", { priceCents: 5600 }, /lower than the regular price/],
    ["a price above the products", { priceCents: 9000 }, /lower than the regular price/],
    ["a price under 1 €", { priceCents: 50 }, /at least 1,00/],
    ["no products", { items: [] }, /at least one product/],
    ["a product with sizes but no size chosen", { items: [{ productId: MUG, variantId: null, quantity: 1 }] }, /Choose a size/],
    ["a size that is not the product's", { items: [{ productId: MUG, variantId: ART_V, quantity: 1 }] }, /Choose a size/],
    ["a size for a product that has none", { items: [{ productId: MAG, variantId: MUG_V, quantity: 1 }] }, /has no sizes/],
    ["a product that does not exist", { items: [{ productId: "cm0000000000000000000gone1", variantId: null, quantity: 1 }] }, /no longer exists/],
    ["a size for a card (the customer picks it)", { items: [{ productId: CARD, variantId: MUG_V, quantity: 1 }] }, /the customer picks the card size/],
    ["the same product and size twice", { items: [{ productId: MUG, variantId: MUG_V, quantity: 1 }, { productId: MUG, variantId: MUG_V, quantity: 1 }] }, /listed twice/],
    ["an end date before the start", { startsAt: "2026-12-20T10:00:00.000Z", endsAt: "2026-12-10T10:00:00.000Z" }, /end date must be after/],
  ])("refuses %s", async (_label, patch, expected) => {
    const response = await create(payload(patch));
    expect(response.status).toBe(400);
    expect(await message(response)).toMatch(expected);
    expect(state.bundles).toHaveLength(0);
  });

  it("refuses a short name, a quantity out of range and an image that is not https", async () => {
    for (const patch of [{ name: "x" }, { items: [{ productId: MAG, variantId: null, quantity: 0 }] }, { items: [{ productId: MAG, variantId: null, quantity: 21 }] }, { imageUrl: "http://insecure.test/a.jpg" }, { imageUrl: "javascript:alert(1)" }, { status: "LIVE" }]) {
      expect((await create(payload(patch))).status).toBe(400);
    }
    expect(state.bundles).toHaveLength(0);
  });

  it("will not activate a pack that includes a product that is switched off", async () => {
    state.products.find((item: any) => item.id === MAG).active = false;
    const response = await create(payload({ status: "ACTIVE" }));
    expect(response.status).toBe(400);
    expect(await message(response)).toMatch(/switched off/);
    expect((await create(payload({ status: "DRAFT" }))).status).toBe(201); // a draft may still be prepared
  });

  it("is for owners and admins; editors can look but not change, and nobody signed out can do anything", async () => {
    state.role = "EDITOR";
    expect((await create(payload())).status).toBe(403);
    expect((await (adminList as never as () => Promise<Response>)()).status).toBe(200);
    state.role = null;
    expect((await create(payload())).status).toBe(401);
    expect((await (adminList as never as () => Promise<Response>)()).status).toBe(401);
    expect(state.bundles).toHaveLength(0);
  });
});

describe("editing, activating and removing a bundle", () => {
  const make = async (overrides: Record<string, unknown> = {}) => (await (await create(payload(overrides))).json()).bundle;

  it("changes the details, the price and the products, and keeps the address", async () => {
    const bundle = await make();
    const response = await send(adminUpdate as never, "PUT", payload({ name: "Renamed", description: null, imageUrl: null, priceCents: 4000, items: [{ productId: MUG, variantId: MUG_V2, quantity: 2 }, { productId: CAL, variantId: CAL_V, quantity: 1 }] }), bundle.id);
    expect(response.status).toBe(200);
    const { bundle: saved } = await response.json();
    expect(saved).toMatchObject({ name: "Renamed", slug: "special-gift-bundle", priceCents: 4000, description: null, imageUrl: null, regularCents: 2 * 1800 + 2200 });
    expect(saved.items.map((item: any) => [item.name, item.variantName, item.quantity])).toEqual([["Taza", "15 oz", 2], ["Calendario", "A4", 1]]);
    expect(state.bundles).toHaveLength(1);
    expect(state.audit.at(-1)).toMatchObject({ action: "UPDATE", entity: "Bundle", entityId: bundle.id });
  });

  it("a product that stays in the pack keeps its id, so a basket in progress keeps the pack price; removed ones go, new ones are added", async () => {
    const bundle = await make();
    const before = Object.fromEntries(bundle.items.map((item: any) => [item.productId, item.id]));
    // Price and quantity of the magnets change, the art is taken out, a calendar is added.
    const { bundle: saved } = await (await send(adminUpdate as never, "PUT", payload({ priceCents: 4000, items: [{ productId: MAG, variantId: null, quantity: 3 }, { productId: MUG, variantId: MUG_V, quantity: 1 }, { productId: CAL, variantId: CAL_V, quantity: 1 }] }), bundle.id)).json();
    const after = Object.fromEntries(saved.items.map((item: any) => [item.productId, item.id]));
    expect(after[MUG]).toBe(before[MUG]);
    expect(after[MAG]).toBe(before[MAG]);
    expect(after[ART]).toBeUndefined();
    expect(after[CAL]).toBeDefined();
    expect(Object.values(before)).not.toContain(after[CAL]);
    expect(saved.items.map((item: any) => [item.name, item.quantity])).toEqual([["Imanes", 3], ["Taza", 1], ["Calendario", 1]]);
  });

  it("an invalid edit changes nothing", async () => {
    const bundle = await make();
    const response = await send(adminUpdate as never, "PUT", payload({ priceCents: 99999 }), bundle.id);
    expect(response.status).toBe(400);
    expect(state.bundles[0].priceCents).toBe(4500);
  });

  it("activating puts it on the storefront and deactivating takes it off again", async () => {
    const bundle = await make();
    expect(await getPublicBundles()).toEqual([]);
    await send(adminUpdate as never, "PUT", payload({ status: "ACTIVE" }), bundle.id);
    expect((await getPublicBundles()).map((item) => item.name)).toEqual(["Special Gift Bundle"]);
    await send(adminUpdate as never, "PUT", payload({ status: "DRAFT" }), bundle.id);
    expect(await getPublicBundles()).toEqual([]);
    await send(adminUpdate as never, "PUT", payload({ status: "ARCHIVED" }), bundle.id);
    expect(await getPublicBundles()).toEqual([]);
    expect(state.bundles).toHaveLength(1); // archived, not deleted
  });

  it("deleting removes it; an unknown pack is a 404", async () => {
    const bundle = await make();
    expect((await send(adminDelete as never, "DELETE", undefined, bundle.id)).status).toBe(200);
    expect(state.bundles).toHaveLength(0);
    expect(state.audit.at(-1)).toMatchObject({ action: "DELETE", entity: "Bundle", metadata: { name: "Special Gift Bundle" } });
    expect((await send(adminDelete as never, "DELETE", undefined, bundle.id)).status).toBe(404);
    expect((await send(adminUpdate as never, "PUT", payload(), "cm0000000000000000000gone1")).status).toBe(404);
  });

  it("editing and deleting need an owner or admin", async () => {
    const bundle = await make();
    state.role = "EDITOR";
    expect((await send(adminUpdate as never, "PUT", payload({ name: "Hacked" }), bundle.id)).status).toBe(403);
    expect((await send(adminDelete as never, "DELETE", undefined, bundle.id)).status).toBe(403);
    expect(state.bundles[0].name).toBe("Special Gift Bundle");
  });

  it("the admin list shows every pack with its status, newest first", async () => {
    await make();
    await make({ name: "Second pack", status: "ACTIVE" });
    const { bundles } = await (await (adminList as never as () => Promise<Response>)()).json();
    expect(bundles.map((item: any) => [item.name, item.status, item.onSale])).toEqual([["Special Gift Bundle", "DRAFT", false], ["Second pack", "ACTIVE", true]]);
  });
});

describe("what the storefront shows", () => {
  const now = new Date("2026-12-14T12:00:00Z");
  const make = async (overrides: Record<string, unknown>) => (await (await create(payload({ status: "ACTIVE", ...overrides }))).json()).bundle;

  it("only packs that are on sale: active, inside their dates, with every product still sold", async () => {
    await make({ name: "Live" });
    await make({ name: "Not yet", startsAt: "2026-12-20T00:00:00.000Z", endsAt: null });
    await make({ name: "Over", startsAt: null, endsAt: "2026-12-01T00:00:00.000Z" });
    await make({ name: "In its dates", startsAt: "2026-12-01T00:00:00.000Z", endsAt: "2026-12-31T00:00:00.000Z" });
    await make({ name: "Draft", status: "DRAFT" });
    await make({ name: "Archived", status: "ARCHIVED" });
    expect((await getPublicBundles(now)).map((item) => item.name).sort()).toEqual(["In its dates", "Live"]);
  });

  it("a pack whose product is switched off, or whose size was removed, is not on sale", async () => {
    await make({ name: "Needs the 11 oz", priceCents: 1200, items: [{ productId: MUG, variantId: MUG_V, quantity: 1 }] });
    await make({ name: "Needs the 15 oz", priceCents: 1500, items: [{ productId: MUG, variantId: MUG_V2, quantity: 1 }] });
    await make({ name: "Needs magnets", priceCents: 2000, items: [{ productId: MAG, variantId: null, quantity: 3 }] });
    expect((await getPublicBundles(now)).map((item) => item.name).sort()).toEqual(["Needs magnets", "Needs the 11 oz", "Needs the 15 oz"]);
    state.products.find((item: any) => item.id === MAG).active = false;
    expect((await getPublicBundles(now)).map((item) => item.name).sort()).toEqual(["Needs the 11 oz", "Needs the 15 oz"]);
    state.products.find((item: any) => item.id === MUG).variants.find((variant: any) => variant.id === MUG_V2).active = false;
    expect((await getPublicBundles(now)).map((item) => item.name)).toEqual(["Needs the 11 oz"]);
    state.products.find((item: any) => item.id === MUG).active = false;
    expect(await getPublicBundles(now)).toEqual([]);
  });

  it("shows what is included, the regular price, the bundle price and the saving", async () => {
    await make({});
    const [view] = await getPublicBundles(now);
    expect(view).toMatchObject({ name: "Special Gift Bundle", priceCents: 4500, regularCents: 5600, savingsCents: 1100, savingsPercent: 20, imageUrl: "https://res.cloudinary.com/demo/image/upload/pack.jpg" });
    expect(view.items.map((item) => [item.quantity, item.name, item.path])).toEqual([[1, "Taza", "/mugs"], [1, "Arte de pared pequeño", "/wall-art"], [2, "Imanes", "/magnets"]]);
  });

  it("is found by address or by id; a pack that is off is not found", async () => {
    const bundle = await make({});
    expect((await getPublicBundle("special-gift-bundle", now))?.id).toBe(bundle.id);
    expect((await getPublicBundle(bundle.id, now))?.slug).toBe("special-gift-bundle");
    expect(await getPublicBundle("nope", now)).toBeNull();
    await send(adminUpdate as never, "PUT", payload({ status: "DRAFT" }), bundle.id);
    expect(await getPublicBundle("special-gift-bundle", now)).toBeNull();
  });

  it("the public API serves them without signing in, and answers 404 for a pack that is off", async () => {
    state.role = null;
    const bundle = await (async () => { state.role = "ADMIN"; const created = await make({}); state.role = null; return created; })();
    const list = await (publicList as never as () => Promise<Response>)();
    expect(list.status).toBe(200);
    expect((await list.json()).bundles.map((item: any) => item.name)).toEqual(["Special Gift Bundle"]);
    const one = await publicOne(new NextRequest("http://localhost/api/bundles/x"), { params: { key: bundle.slug } });
    expect((await one.json()).bundle.items).toHaveLength(3);
    expect((await publicOne(new NextRequest("http://localhost/api/bundles/x"), { params: { key: "missing" } })).status).toBe(404);
  });
});

describe("products that are part of a pack", () => {
  it("cannot be deleted until they are taken out of the pack", async () => {
    state.inPack = { bundle: { name: "Special Gift Bundle" } };
    const response = await deleteProduct(new NextRequest(`http://localhost/api/admin/products?id=${MUG}`, { method: "DELETE" }));
    expect(response.status).toBe(409);
    expect(await message(response)).toMatch(/part of the pack “Special Gift Bundle”.*Remove it from the pack/);
  });

  it("a product that is in no pack is deleted as before", async () => {
    state.inPack = null;
    const response = await deleteProduct(new NextRequest(`http://localhost/api/admin/products?id=${MUG}`, { method: "DELETE" }));
    expect(response.status).toBe(200);
  });
});
