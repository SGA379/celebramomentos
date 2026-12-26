// @vitest-environment jsdom
// The Pinterest tag (components/pinterest-tag.tsx): nothing before consent, nothing in admin, no personal data.
import { createElement as h } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const at = vi.hoisted(() => ({ path: "/" }));
vi.mock("next/navigation", () => ({ usePathname: () => at.path, useSearchParams: () => new URLSearchParams() }));

import { PinterestTag } from "@/components/pinterest-tag";
import { readConsent, saveConsent } from "@/lib/consent";
import { trackPinterestAddToCart, trackPinterestCheckoutOnce } from "@/lib/pinterest";

let host: HTMLDivElement; let root: Root;
const render = () => act(() => root.render(h(PinterestTag, { tagId: "2613215820486" })));
const scripts = () => document.querySelectorAll('script[src="https://s.pinimg.com/ct/core.js"]');
const calls = () => window.pintrk?.queue ?? [];

beforeEach(() => {
  window.localStorage.clear(); window.pintrk = undefined; at.path = "/";
  scripts().forEach((script) => script.remove());
  host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

describe("Pinterest tag", () => {
  it("loads nothing before consent, or after a refusal", () => {
    render();
    act(() => saveConsent("denied"));
    expect(scripts()).toHaveLength(0);
    expect(window.pintrk).toBeUndefined();
  });

  it("loads once after consent and counts each page once, without any personal data", () => {
    render();
    act(() => saveConsent("granted"));
    expect(scripts()).toHaveLength(1);
    expect(calls()).toEqual([["load", "2613215820486"], ["page"]]);
    at.path = "/mugs"; render(); render();
    expect(scripts()).toHaveLength(1);
    expect(calls()).toEqual([["load", "2613215820486"], ["page"], ["page"]]);
  });

  it("stops counting when consent is withdrawn", () => {
    render();
    act(() => saveConsent("granted"));
    act(() => saveConsent("denied"));
    at.path = "/mugs"; render();
    expect(calls()).toHaveLength(2);
  });

  it("never runs in the admin area", () => {
    at.path = "/admin/orders";
    render();
    act(() => saveConsent("granted"));
    expect(scripts()).toHaveLength(0);
  });
});

describe("Pinterest events", () => {
  const item = (quantity: number) => ({ item_id: "p1", item_name: "Taza", price: 12, quantity });
  const order = { orderNumber: "CM-1", value: 29.999, livePayment: true, items: [item(2), item(1)] };
  const tracked = () => calls().filter(([kind]) => kind === "track");
  const load = () => { render(); act(() => saveConsent("granted")); };

  it("sends nothing before consent, after a refusal, or after consent is withdrawn", () => {
    const spy = vi.fn(); window.pintrk = spy;
    expect(trackPinterestAddToCart(10)).toBe(false);
    saveConsent("denied");
    expect(trackPinterestAddToCart(10)).toBe(false);
    expect(trackPinterestCheckoutOnce(order)).toBe(false);
    expect(spy).not.toHaveBeenCalled();
    expect(window.localStorage.getItem("celebra-pinterest-purchases-v1")).toBeNull();
  });

  it("sends addtocart with value, currency and quantity", () => {
    load();
    expect(trackPinterestAddToCart(8.899999)).toBe(true);
    expect(tracked()).toEqual([["track", "addtocart", { value: 8.9, currency: "EUR", order_quantity: 1 }]]);
  });

  it("sends checkout once per order, with the total, the units bought and the order number", () => {
    load();
    expect(trackPinterestCheckoutOnce(order)).toBe(true);
    expect(trackPinterestCheckoutOnce(order)).toBe(false);
    expect(tracked()).toEqual([["track", "checkout", { value: 30, currency: "EUR", order_quantity: 3, order_id: "CM-1", event_id: "purchase-CM-1" }]]);
  });

  it("never counts a test payment or an order without a number or amount", () => {
    load();
    for (const bad of [{ ...order, livePayment: false }, { ...order, orderNumber: "" }, { ...order, value: Number.NaN }, { ...order, value: 0 }]) expect(trackPinterestCheckoutOnce(bad)).toBe(false);
    expect(tracked()).toEqual([]);
  });

  it("sends nothing from an admin page", () => {
    load();
    window.history.pushState(null, "", "/admin/orders");
    expect(trackPinterestAddToCart(10)).toBe(false);
    expect(trackPinterestCheckoutOnce(order)).toBe(false);
    window.history.pushState(null, "", "/");
  });

  it("asks again anyone who accepted before Pinterest was in the banner", () => {
    window.localStorage.setItem("celebra-cookie-consent-v1", JSON.stringify({ marketing: true }));
    expect(readConsent()).toBeNull();
    render();
    expect(scripts()).toHaveLength(0);
  });
});
