// @vitest-environment jsdom
// The storefront side of a pack: the card and home section, the pack's page where each product is customised
// (progress, links into the studios with the size fixed, completion), and the studio's pack mode.
import { createElement as h } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Provider } from "react-redux";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: any) => h("a", { href, ...rest }, children) }));
vi.mock("next/navigation", () => ({ usePathname: () => "/bundles/special-gift-bundle", useRouter: () => ({ push: () => undefined }), useSearchParams: () => new URLSearchParams() }));
vi.mock("@/components/site", async (original) => ({ ...(await original<typeof import("@/components/site")>()), SiteHeader: () => null, SiteFooter: () => null }));

import { BundleBuilder, BundleCard, BundlesSection } from "@/components/bundles";
import { useBundleMode, bundleVariantFromUrl, type BundleMode } from "@/lib/bundle-mode";
import { localizeBundle } from "@/lib/bundle-translations";
import { defaultCardCustomization, resetCart, saveCartItem, setLanguage, store, type CatalogSelection } from "@/lib/store";
import type { BundleView } from "@/lib/server/bundles";

const B = "cm00000000000000000bundle1";
const [I_MUG, I_ART, I_MAG] = ["cm0000000000000000000item1", "cm0000000000000000000item2", "cm0000000000000000000item3"];
const [MUG, MUG_V, ART, ART_V, MAG] = ["cm0000000000000000000mug01", "cm00000000000000000mugvar01", "cm0000000000000000000art01", "cm00000000000000000artvar01", "cm0000000000000000000mag01"];

const view = (overrides: Partial<BundleView> = {}): BundleView => ({
  id: B, slug: "special-gift-bundle", name: "Special Gift Bundle", description: "Un regalo completo", imageUrl: "https://img.test/pack.jpg", priceCents: 4500, status: "ACTIVE", startsAt: null, endsAt: null, createdAt: "2026-12-01T00:00:00.000Z",
  regularCents: 5600, savingsCents: 1100, savingsPercent: 20, onSale: true,
  items: [
    { id: I_MUG, productId: MUG, variantId: MUG_V, quantity: 1, name: "Taza", kind: "MUG", path: "/mugs", template: null, variantName: "11 oz", image: "https://img.test/mug.jpg", imageAlt: null, unitPriceCents: 1500, available: true },
    { id: I_ART, productId: ART, variantId: ART_V, quantity: 1, name: "Arte de pared", kind: "WALL_ART", path: "/wall-art", template: null, variantName: "20 x 25 cm", image: null, imageAlt: null, unitPriceCents: 2500, available: true },
    { id: I_MAG, productId: MAG, variantId: null, quantity: 2, name: "Imanes", kind: "MAGNET", path: "/magnets", template: null, variantName: null, image: null, imageAlt: null, unitPriceCents: 800, available: true },
  ],
  ...overrides,
});

let host: HTMLDivElement; let root: Root;
beforeEach(() => { host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host); store.dispatch(resetCart()); store.dispatch(setLanguage("es")); window.history.replaceState(null, "", "/bundles/special-gift-bundle"); });
afterEach(() => { act(() => root.unmount()); host.remove(); vi.restoreAllMocks(); });

const render = (node: Parameters<Root["render"]>[0]) => act(() => root.render(h(Provider, { store, children: node })));
const addLine = (itemId: string, instance: string, product: Partial<CatalogSelection> = {}) => act(() => { store.dispatch(saveCartItem({ id: `line-${itemId}-${instance}`, quantity: 1, bundle: { id: B, itemId, instance, name: "Special Gift Bundle" }, card: defaultCardCustomization(), product: { kind: "CATALOG", productKind: "MUG", productId: MUG, variantId: MUG_V, options: {}, photos: [], name: "x", detail: "", image: null, priceCents: 1, ...product } })); });
const links = () => Array.from(host.querySelectorAll("a")).map((anchor) => anchor.getAttribute("href") || "");

describe("a pack on the storefront", () => {
  it("the card shows the name, what is included, both prices and the saving, and opens the pack", () => {
    render(h(BundleCard, { bundle: view() }));
    expect(host.textContent).toContain("Special Gift Bundle");
    expect(host.textContent).toContain("1 × Taza · 1 × Arte de pared · 2 × Imanes");
    expect(host.textContent).toContain("56,00 €");
    expect(host.textContent).toContain("45,00 €");
    expect(host.textContent).toContain("Ahorras 20%");
    expect(host.querySelector("a")!.getAttribute("href")).toBe("/bundles/special-gift-bundle");
    expect(host.querySelector("img")!.getAttribute("src")).toBe("https://img.test/pack.jpg");
  });

  it("without a promotional image the first product's picture is used; without a saving no badge is shown", () => {
    render(h(BundleCard, { bundle: view({ imageUrl: null, savingsCents: 0, savingsPercent: 0 }) }));
    expect(host.querySelector("img")!.getAttribute("src")).toBe("https://img.test/mug.jpg");
    expect(host.textContent).not.toContain("Ahorras");
  });

  it("the home section is not drawn without packs, and shows at most three with a link to all", () => {
    render(h(BundlesSection, { bundles: [] }));
    expect(host.innerHTML).toBe("");
    render(h(BundlesSection, { bundles: [view({ id: "a1", slug: "a1", name: "One" }), view({ id: "a2", slug: "a2", name: "Two" }), view({ id: "a3", slug: "a3", name: "Three" }), view({ id: "a4", slug: "a4", name: "Four" })] }));
    expect(host.textContent).toContain("Combina y ahorra");
    expect(host.textContent).toContain("Three");
    expect(host.textContent).not.toContain("Four");
    expect(links()).toContain("/bundles");
  });
});

describe("a pack's page", () => {
  it("lists each product with its size and quantity, the prices and the saving", () => {
    window.history.replaceState(null, "", "/bundles/special-gift-bundle?instance=pack-aaaaaa");
    render(h(BundleBuilder, { bundle: view() }));
    const rows = Array.from(host.querySelectorAll("[data-testid^=pack-item-]")).map((row) => row.textContent || "");
    expect(rows).toHaveLength(3);
    expect(rows[0]).toContain("Taza");
    expect(rows[0]).toContain("11 oz");
    expect(rows[2]).toContain("2 × Imanes");
    expect(rows[2]).toContain("16,00 €");
    expect(host.textContent).toContain("Precio por separado");
    expect(host.textContent).toContain("45,00 €");
    expect(host.textContent).toContain("20%");
    expect(host.textContent).toContain("0 de 3 productos personalizados");
  });

  it("opens each product in its studio with the product and size fixed and the copy of the pack it belongs to", () => {
    window.history.replaceState(null, "", "/bundles/special-gift-bundle?instance=pack-aaaaaa");
    render(h(BundleBuilder, { bundle: view() }));
    const hrefs = links().filter((href) => href.includes("bundle="));
    expect(hrefs).toEqual([
      `/mugs?product=${MUG}&variant=${MUG_V}&bundle=${B}&component=${I_MUG}&instance=pack-aaaaaa`,
      `/wall-art?product=${ART}&variant=${ART_V}&bundle=${B}&component=${I_ART}&instance=pack-aaaaaa`,
      `/magnets?product=${MAG}&bundle=${B}&component=${I_MAG}&instance=pack-aaaaaa`,
    ]);
  });

  it("opens a card in the card editor on the pack's template", () => {
    window.history.replaceState(null, "", "/bundles/special-gift-bundle?instance=pack-aaaaaa");
    const I_CARD = "cm0000000000000000000item4"; const CARD = "cm0000000000000000000crd01";
    render(h(BundleBuilder, { bundle: view({ items: [{ id: I_CARD, productId: CARD, variantId: null, quantity: 1, name: "Tarjeta collage", kind: "POSTCARD", path: "/customize", template: "template-2", variantName: null, image: null, imageAlt: null, unitPriceCents: 890, available: true }] }) }));
    expect(links().filter((href) => href.includes("bundle="))).toEqual([`/customize?product=${CARD}&template=template-2&bundle=${B}&component=${I_CARD}&instance=pack-aaaaaa`]);
  });

  it("starts a new copy of the pack in the address when it has none, and keeps it", () => {
    render(h(BundleBuilder, { bundle: view() }));
    const instance = new URLSearchParams(window.location.search).get("instance");
    expect(instance).toMatch(/^pack-[a-z0-9]{6,}$/);
    expect(links().some((href) => href.includes(`instance=${instance}`))).toBe(true);
  });

  it("marks the products already customised, and only for this copy of the pack", () => {
    window.history.replaceState(null, "", "/bundles/special-gift-bundle?instance=pack-aaaaaa");
    render(h(BundleBuilder, { bundle: view() }));
    addLine(I_MUG, "pack-aaaaaa");
    addLine(I_ART, "pack-bbbbbb", { productKind: "WALL_ART", productId: ART, variantId: ART_V }); // another copy: does not count
    expect(host.textContent).toContain("1 de 3 productos personalizados");
    const rows = Array.from(host.querySelectorAll("[data-testid^=pack-item-]"));
    expect(rows[0].textContent).toContain("Añadido");
    expect(rows[1].textContent).not.toContain("Añadido");
    // An added product is edited in its studio (keeping its place in the pack), not added a second time.
    expect(links().some((href) => href.includes(`component=${I_MUG}`) && href.includes("edit=line-"))).toBe(true);
  });

  it("when every product is in, the pack is complete: the cart is next, and another pack can be started", () => {
    window.history.replaceState(null, "", "/bundles/special-gift-bundle?instance=pack-aaaaaa");
    render(h(BundleBuilder, { bundle: view() }));
    addLine(I_MUG, "pack-aaaaaa"); addLine(I_ART, "pack-aaaaaa"); addLine(I_MAG, "pack-aaaaaa");
    expect(host.textContent).toContain("¡Pack completo!");
    expect(links()).toContain("/cart");
    const another = Array.from(host.querySelectorAll("button")).find((button) => button.textContent === "Comprar otro pack")!;
    act(() => another.click());
    expect(new URLSearchParams(window.location.search).get("instance")).not.toBe("pack-aaaaaa");
    expect(host.textContent).toContain("0 de 3 productos personalizados");
  });

  it("shows when the offer ends", () => {
    window.history.replaceState(null, "", "/bundles/special-gift-bundle?instance=pack-aaaaaa");
    render(h(BundleBuilder, { bundle: view({ endsAt: "2026-12-30T12:00:00.000Z" }) }));
    expect(host.textContent).toMatch(/Oferta válida hasta el 30 de diciembre de 2026/);
  });
});

describe("packs in Portuguese", () => {
  const spanish = (overrides: Partial<BundleView> = {}) => {
    const base = view();
    return view({
      name: "Pack de 2 Tazas Personalizadas con Foto | ❤️ Dos Sonrisas, Mil Recuerdos",
      description: "Un texto que nadie ha traducido",
      items: [
        { ...base.items[0], name: "Tazas de cerámica personalizadas", variantName: "11 oz (325 mL)", imageAlt: "Taza de cerámica personalizada con foto" },
        { ...base.items[2], name: "Imanes con tus fotos", variantName: "3 imanes" },
      ],
      ...overrides,
    });
  };

  it("the home section follows the language it is given, and switches back", () => {
    render(h(BundlesSection, { bundles: [spanish()], language: "pt" }));
    for (const text of ["Combina e poupa", "Pack de 2 Canecas Personalizadas com Foto", "1 × Canecas de cerâmica personalizadas · 2 × Ímanes com as tuas fotos", "Poupas 20%", "56,00 €", "45,00 €"]) expect(host.textContent).toContain(text);
    expect(host.querySelector("img")!.getAttribute("alt")).toContain("Canecas");
    expect(links()).toEqual(["/bundles/special-gift-bundle"]);
    render(h(BundlesSection, { bundles: [spanish()], language: "es" }));
    for (const text of ["Combina y ahorra", "Pack de 2 Tazas Personalizadas con Foto", "1 × Tazas de cerámica personalizadas · 2 × Imanes con tus fotos", "Ahorras 20%"]) expect(host.textContent).toContain(text);
  });

  it("the pack's page follows the site's language, with the same links into the studios", () => {
    window.history.replaceState(null, "", "/bundles/special-gift-bundle?instance=pack-aaaaaa");
    render(h(BundleBuilder, { bundle: spanish() }));
    const before = links().filter((href) => href.includes("bundle="));
    act(() => { store.dispatch(setLanguage("pt")); });
    for (const text of ["Canecas de cerâmica personalizadas", "3 ímanes", "Preço em separado", "0 de 2 produtos personalizados"]) expect(host.textContent).toContain(text);
    expect(links().filter((href) => href.includes("bundle="))).toEqual(before);
  });

  it("changes only the texts, ignores spacing, and keeps a text that has no translation", () => {
    const bundle = spanish({ name: " Pack de 2 Tazas Personalizadas con Foto |  ❤️ Dos Sonrisas,\r\nMil Recuerdos" });
    const pt = localizeBundle(bundle, false);
    expect(pt.name).toBe("Pack de 2 Canecas Personalizadas com Foto | ❤️ Dois Sorrisos, Mil Recordações");
    expect(pt.description).toBe("Un texto que nadie ha traducido");
    const withoutTexts = (value: BundleView) => ({ ...value, name: "", description: "", items: value.items.map((item) => ({ ...item, name: "", variantName: "", imageAlt: "" })) });
    expect(withoutTexts(pt)).toEqual(withoutTexts(bundle));
    expect(localizeBundle(bundle, true)).toBe(bundle);
  });
});

describe("the product studio inside a pack", () => {
  const Probe = ({ out }: { out: { mode: BundleMode | null } }) => { out.mode = useBundleMode(); return null; };
  const open = async (search: string, response: unknown = { ok: true, bundle: view() }) => {
    window.history.replaceState(null, "", `/mugs${search}`);
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async () => (response === "fail" ? Promise.reject(new Error("offline")) : new Response(JSON.stringify(response), { status: (response as any).ok === false ? 404 : 200 })));
    const out = { mode: null as BundleMode | null };
    await act(async () => { render(h(Probe, { out })); await Promise.resolve(); await Promise.resolve(); });
    await act(async () => { await Promise.resolve(); });
    return { out, fetchMock };
  };

  it("knows which product of which pack it is customising", async () => {
    const { out, fetchMock } = await open(`?product=${MUG}&variant=${MUG_V}&bundle=${B}&component=${I_ART}&instance=pack-aaaaaa`);
    expect(out.mode).toMatchObject({ instance: "pack-aaaaaa", step: 2, total: 3 });
    expect(out.mode?.item.name).toBe("Arte de pared");
    expect(String(fetchMock.mock.calls[0][0])).toBe(`/api/bundles/${B}`);
  });

  it("is an ordinary studio when it was not opened from a pack, or the link is not right", async () => {
    expect((await open(`?product=${MUG}`)).out.mode).toBeNull();
    expect((await open(`?bundle=${B}&component=${I_MUG}&instance=a b`)).out.mode).toBeNull(); // not a valid copy id
    expect((await open(`?bundle=${B}&component=cm0000000000000000000other&instance=pack-aaaaaa`)).out.mode).toBeNull(); // not a product of this pack
    expect((await open(`?bundle=cm0000000000000000000gone1&component=${I_MUG}&instance=pack-cccccc`, { ok: false })).out.mode).toBeNull(); // pack off or gone
    expect((await open(`?bundle=${B}&component=${I_MUG}&instance=pack-dddddd`, "fail")).out.mode).toBeNull(); // offline
  });

  it("fixes the size only inside a pack", () => {
    window.history.replaceState(null, "", `/mugs?product=${MUG}&variant=${MUG_V}`);
    expect(bundleVariantFromUrl()).toBeNull();
    window.history.replaceState(null, "", `/mugs?product=${MUG}&variant=${MUG_V}&bundle=${B}`);
    expect(bundleVariantFromUrl()).toBe(MUG_V);
  });
});
