// @vitest-environment jsdom
// The Google Ads / GA4 purchase event (lib/purchase-conversion.ts): sent once per order, only for live payments,
// only with consent and GTM loaded, and with only the order number, value and currency.
import { beforeEach, describe, expect, it } from "vitest";
import { saveConsent } from "@/lib/consent";
import { trackPurchaseConversionOnce } from "@/lib/purchase-conversion";
import { cleanPurchaseItems, purchaseItems } from "@/lib/purchase-items";

const order = { orderNumber: "CM-1795608595999", value: 37.79, currency: "EUR", livePayment: true };
const loadGtm = () => { const script = document.createElement("script"); script.id = "gtm-script"; document.head.appendChild(script); };
const purchases = () => (window.dataLayer || []).filter((entry) => (entry as { event?: string }).event === "purchase");

beforeEach(() => {
  window.localStorage.clear();
  document.getElementById("gtm-script")?.remove();
  window.dataLayer = [];
});

describe("Google Ads purchase conversion", () => {
  it("pushes one GA4-format purchase event with the order's number, value and ISO currency", () => {
    saveConsent("granted"); loadGtm();
    expect(trackPurchaseConversionOnce(order)).toBe(true);
    expect(window.dataLayer).toEqual([{ ecommerce: null }, { event: "purchase", ecommerce: { transaction_id: "CM-1795608595999", value: 37.79, currency: "EUR" } }]);
  });

  it("is sent once per order: refreshes, navigation and repeated confirmations do not send it again", () => {
    saveConsent("granted"); loadGtm();
    expect(trackPurchaseConversionOnce(order)).toBe(true);
    expect(trackPurchaseConversionOnce(order)).toBe(false);
    expect(trackPurchaseConversionOnce({ ...order, value: 99 })).toBe(false);
    expect(purchases()).toHaveLength(1);
    // Another order is its own conversion.
    expect(trackPurchaseConversionOnce({ ...order, orderNumber: "CM-2" })).toBe(true);
    expect(purchases()).toHaveLength(2);
  });

  it("never sends a test-mode / sandbox payment", () => {
    saveConsent("granted"); loadGtm();
    expect(trackPurchaseConversionOnce({ ...order, livePayment: false })).toBe(false);
    expect(trackPurchaseConversionOnce({ ...order, livePayment: undefined as unknown as boolean })).toBe(false);
    expect(window.dataLayer).toEqual([]);
  });

  it("sends nothing without marketing consent or before GTM has loaded", () => {
    loadGtm();
    expect(trackPurchaseConversionOnce(order)).toBe(false);
    saveConsent("denied");
    expect(trackPurchaseConversionOnce(order)).toBe(false);
    document.getElementById("gtm-script")?.remove();
    saveConsent("granted");
    expect(trackPurchaseConversionOnce(order)).toBe(false);
    expect(window.dataLayer).toEqual([]);
    // Not marked as sent: once GTM is loaded with consent, the order can still be reported.
    loadGtm();
    expect(trackPurchaseConversionOnce(order)).toBe(true);
  });

  it("refuses an order without a number, a positive amount or a valid currency", () => {
    saveConsent("granted"); loadGtm();
    expect(trackPurchaseConversionOnce({ ...order, orderNumber: "" })).toBe(false);
    expect(trackPurchaseConversionOnce({ ...order, value: Number.NaN })).toBe(false);
    expect(trackPurchaseConversionOnce({ ...order, value: 0 })).toBe(false);
    expect(trackPurchaseConversionOnce({ ...order, value: -5 })).toBe(false);
    expect(trackPurchaseConversionOnce({ ...order, currency: "" })).toBe(false);
    expect(trackPurchaseConversionOnce({ ...order, currency: "euro" })).toBe(false);
    expect(window.dataLayer).toEqual([]);
  });

  it("normalises the currency code and rounds the value to the cent", () => {
    saveConsent("granted"); loadGtm();
    trackPurchaseConversionOnce({ ...order, currency: "eur", value: 32.989999 });
    expect(purchases()[0]).toEqual({ event: "purchase", ecommerce: { transaction_id: order.orderNumber, value: 32.99, currency: "EUR" } });
  });
});

describe("purchase event items", () => {
  const items = [
    { item_id: "prod_card", item_name: "Tarjeta Tradicional", price: 12.9, quantity: 2 },
    { item_id: "prod_mug", item_name: "Taza 11 oz", price: 11.99, quantity: 1 },
  ];

  it("adds the order's items and leaves transaction_id, value and currency unchanged", () => {
    saveConsent("granted"); loadGtm();
    expect(trackPurchaseConversionOnce({ ...order, items })).toBe(true);
    expect(window.dataLayer).toEqual([{ ecommerce: null }, { event: "purchase", ecommerce: { transaction_id: "CM-1795608595999", value: 37.79, currency: "EUR", items } }]);
  });

  it("drops malformed lines but still sends the purchase; with no valid line, the event has no items", () => {
    saveConsent("granted"); loadGtm();
    const malformed = [{ item_id: "", item_name: "x", price: 1, quantity: 1 }, { item_id: "a", item_name: "A", price: Number.NaN, quantity: 1 }, { item_id: "b", item_name: "B", price: 2, quantity: 0 }, { item_id: "c", item_name: "C", price: -1, quantity: 1 }];
    expect(trackPurchaseConversionOnce({ ...order, items: [...malformed, items[1]] })).toBe(true);
    expect(purchases()[0]).toEqual({ event: "purchase", ecommerce: { transaction_id: order.orderNumber, value: 37.79, currency: "EUR", items: [items[1]] } });
    expect(trackPurchaseConversionOnce({ ...order, orderNumber: "CM-2", items: malformed })).toBe(true);
    expect(purchases()[1]).toEqual({ event: "purchase", ecommerce: { transaction_id: "CM-2", value: 37.79, currency: "EUR" } });
  });

  it("items change none of the rules: test payments, missing consent and repeats still send nothing", () => {
    saveConsent("granted"); loadGtm();
    expect(trackPurchaseConversionOnce({ ...order, items, livePayment: false })).toBe(false);
    saveConsent("denied");
    expect(trackPurchaseConversionOnce({ ...order, items })).toBe(false);
    saveConsent("granted");
    expect(trackPurchaseConversionOnce({ ...order, items })).toBe(true);
    expect(trackPurchaseConversionOnce({ ...order, items })).toBe(false);
    expect(purchases()).toHaveLength(1);
  });
});

describe("items from the order's stored lines", () => {
  it("uses the stored unit price and quantity, and the line's product as item_id", () => {
    expect(purchaseItems([
      { productId: "prod_mug", variantId: "var_11oz", templateId: null, name: "Taza 11 oz", quantity: 2, unitPriceCents: 1199 },
      { productId: null, templateId: "tpl_classic", variantId: null, name: "Tarjeta Tradicional", quantity: 1, unitPriceCents: 1290 },
      { name: "Imanes", quantity: 1, unitPriceCents: 999 },
    ])).toEqual([
      { item_id: "prod_mug", item_name: "Taza 11 oz", price: 11.99, quantity: 2 },
      { item_id: "tpl_classic", item_name: "Tarjeta Tradicional", price: 12.9, quantity: 1 },
      { item_id: "Imanes", item_name: "Imanes", price: 9.99, quantity: 1 },
    ]);
  });

  it("reads items from a JSON response safely", () => {
    expect(cleanPurchaseItems(undefined)).toEqual([]);
    expect(cleanPurchaseItems("items")).toEqual([]);
    expect(cleanPurchaseItems([null, { item_id: "p", item_name: "P", price: 11.9899, quantity: 3 }])).toEqual([{ item_id: "p", item_name: "P", price: 11.99, quantity: 3 }]);
  });
});
