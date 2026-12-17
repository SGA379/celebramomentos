// @vitest-environment jsdom
// Shopping without an account: no page or checkout step needs a login, and a guest's basket — with the photos,
// the two sides of a mug, a promotional pack's marker and the quantities — survives a refresh and moving between pages.
import { readFileSync, readdirSync, statSync } from "fs";
import { join } from "path";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { middleware } from "@/middleware";
import { persistCart, readPersistedCartAsync } from "@/lib/mock-store";
import { defaultCardCustomization, hydrateCart, markCartHydrated, removeCartItem, resetCart, saveCartItem, setCartItemQuantity, store, type CartItemDraft, type CatalogSelection } from "@/lib/store";

const ROOT = join(__dirname, "..");

describe("nothing in shopping needs a login", () => {
  // The middleware (middleware.ts) only gates the admin area and the signed-in customer's own cart and orders.
  const visit = (path: string) => middleware(new NextRequest(`http://localhost${path}`));
  const isBlocked = (response: Response) => response.status === 401 || response.status === 403 || response.headers.has("location");

  it.each([
    "/", "/templates", "/mugs", "/calendars", "/magnets", "/phone-cases", "/wall-art", "/customize", "/cart", "/checkout", "/checkout/paypal/return", "/checkout/success",
    "/bundles", "/bundles/special-gift-bundle", "/unsubscribe", "/contact",
    "/api/catalog/quote", "/api/products", "/api/bundles", "/api/uploads", "/api/checkout/session", "/api/checkout/guest", "/api/checkout/confirm",
    "/api/checkout/paypal/order", "/api/checkout/paypal/capture", "/api/checkout/paypal/cancel", "/api/marketing/unsubscribe",
  ])("%s opens for a visitor who is not signed in", async (path) => {
    expect(isBlocked(await visit(path))).toBe(false);
  });

  it("only the admin area and the signed-in customer's own cart and orders are protected", async () => {
    expect((await visit("/admin/orders")).headers.get("location")).toContain("/admin/login");
    expect((await visit("/api/admin/customers")).status).toBe(401);
    expect((await visit("/api/admin/bundles")).status).toBe(401);
    expect((await visit("/api/cart")).status).toBe(401);
    expect((await visit("/api/orders")).status).toBe(401);
  });

  it("the sign-in popup is gone from the code: no shopping action asks for an account first", () => {
    const sources: string[] = [];
    const walk = (dir: string) => { for (const name of readdirSync(dir)) { const path = join(dir, name); if (statSync(path).isDirectory()) walk(path); else if (/\.(tsx?|ts)$/.test(name)) sources.push(path); } };
    for (const folder of ["app", "components", "lib"]) walk(join(ROOT, folder));
    const text = sources.map((path) => readFileSync(path, "utf8")).join("\n");
    expect(text).not.toContain("AuthRequiredModal");
    expect(text).not.toContain("Guarda tu diseño");
    // Nothing saves a design "for after login" any more (the file that defines it is only kept to restore one
    // saved in a browser by an older version of the shop).
    const callers = sources.filter((path) => !path.endsWith("lib/pending-cart.ts")).map((path) => readFileSync(path, "utf8")).join("\n");
    expect(callers).not.toMatch(/savePendingCartItem\(/);
  });
});

describe("a guest's basket survives a refresh", () => {
  const FRONT = "data:image/jpeg;base64,/9j/FRONT";
  const BACK = "data:image/jpeg;base64,/9j/BACK";
  const crop = { zoom: 1.4, x: 0.3, y: 0.6 };
  const mugSelection = (): CatalogSelection => ({ kind: "CATALOG", productKind: "MUG", productId: "cm0000000000000000000mug01", variantId: "cm00000000000000000mugvar01", options: { color: "Negro" }, photos: [FRONT, BACK], name: "Taza", detail: "11 oz", image: null, preview: "data:image/jpeg;base64,/9j/PREVIEW", priceCents: 1500, crop, mugCrops: { front: crop, back: { zoom: 1, x: 0.5, y: 0.5 } } });
  const magnetSelection = (): CatalogSelection => ({ kind: "CATALOG", productKind: "MAGNET", productId: "cm0000000000000000000mag01", variantId: null, options: {}, photos: [FRONT], name: "Imanes", detail: "", image: null, priceCents: 800 });
  const draft = (product: CatalogSelection, extra: Partial<CartItemDraft> = {}): CartItemDraft => ({ product, card: defaultCardCustomization(), ...extra });
  // The page is reloaded: the basket is read back from this device and loaded into a fresh store.
  const reload = async () => {
    const saved = await readPersistedCartAsync();
    store.dispatch(resetCart());
    store.dispatch(saved ? hydrateCart(saved) : markCartHydrated());
    return store.getState().cart;
  };

  beforeEach(() => { window.localStorage.clear(); store.dispatch(resetCart()); });

  it("keeps every product, its quantity, both images of a mug and its framing", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    store.dispatch(saveCartItem(draft(mugSelection(), { id: "cart-item-mug", quantity: 2 })));
    store.dispatch(saveCartItem(draft(magnetSelection(), { id: "cart-item-mag" })));
    store.dispatch(setCartItemQuantity({ id: "cart-item-mag", quantity: 3 }));
    persistCart(store.getState().cart);

    const cart = await reload();
    expect(cart.hydrated).toBe(true);
    expect(cart.cartOwnerId).toBeNull(); // a guest basket, nothing tied to an account
    expect(cart.items.map((item) => [item.id, item.quantity])).toEqual([["cart-item-mug", 2], ["cart-item-mag", 3]]);
    expect(cart.items[0].product).toMatchObject({ productKind: "MUG", photos: [FRONT, BACK], mugCrops: { front: crop, back: { zoom: 1, x: 0.5, y: 0.5 } }, options: { color: "Negro" }, preview: "data:image/jpeg;base64,/9j/PREVIEW" });
    // Nothing was sent to the server: adding to the basket needs no account and no network.
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it("keeps the promotional pack a product was added for", async () => {
    const bundle = { id: "cm00000000000000000bundle1", itemId: "cm0000000000000000000item1", instance: "pack-aaaaaa", name: "Special Gift Bundle" };
    store.dispatch(saveCartItem(draft(mugSelection(), { id: "cart-item-mug", bundle })));
    persistCart(store.getState().cart);
    expect((await reload()).items[0].bundle).toEqual(bundle);
  });

  it("keeps edits and removals, and a basket that was emptied stays empty", async () => {
    store.dispatch(saveCartItem(draft(mugSelection(), { id: "a" })));
    store.dispatch(saveCartItem(draft(magnetSelection(), { id: "b" })));
    store.dispatch(saveCartItem({ ...draft({ ...magnetSelection(), photos: [BACK] }, { id: "b", quantity: 4 }) }));
    store.dispatch(removeCartItem("a"));
    persistCart(store.getState().cart);
    const cart = await reload();
    expect(cart.items.map((item) => [item.id, item.quantity])).toEqual([["b", 4]]);
    expect(cart.items[0].product?.photos).toEqual([BACK]);
    store.dispatch(removeCartItem("b"));
    persistCart(store.getState().cart);
    expect((await reload()).items).toEqual([]);
  });

  it("a device with nothing saved starts with an empty basket, ready to use", async () => {
    const cart = await reload();
    expect(cart).toMatchObject({ items: [], hydrated: true, cartOwnerId: null });
  });
});
