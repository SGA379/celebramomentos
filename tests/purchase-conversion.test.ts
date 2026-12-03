// @vitest-environment jsdom
// The Google Ads / GA4 purchase event (lib/purchase-conversion.ts): sent once per order, only for live payments,
// only with consent and GTM loaded, and with only the order number, value and currency.
import { beforeEach, describe, expect, it } from "vitest";
import { saveConsent } from "@/lib/consent";
import { trackPurchaseConversionOnce } from "@/lib/purchase-conversion";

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
