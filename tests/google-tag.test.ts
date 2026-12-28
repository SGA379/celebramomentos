// @vitest-environment jsdom
// Google Tag Manager and the Google Ads tag (components/google-tag-manager.tsx): nothing before consent, nothing in
// admin, each loaded once, and no page view of ours for Google Ads (its tag reports navigations by itself).
import { createElement as h } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const at = vi.hoisted(() => ({ path: "/" }));
vi.mock("next/navigation", () => ({ usePathname: () => at.path, useSearchParams: () => new URLSearchParams() }));

import { GoogleTagManager } from "@/components/google-tag-manager";
import { saveConsent } from "@/lib/consent";

const ADS = "AW-18621347097";
let host: HTMLDivElement; let root: Root;
const render = () => act(() => root.render(h(GoogleTagManager, { containerId: "GTM-TEST1", measurementId: "G-TEST123", adsId: ADS })));
const scripts = () => [...document.querySelectorAll<HTMLScriptElement>('script[src*="googletagmanager.com"]')];
// gtag commands are pushed as an `arguments` object.
const commands = (name: string) => (window.dataLayer ?? []).map((entry) => Array.from(entry as ArrayLike<unknown>)).filter(([first]) => first === name);
const adsLoaded = () => document.getElementById("google-ads-tag")!.dispatchEvent(new Event("load"));

beforeEach(() => {
  window.localStorage.clear(); window.dataLayer = undefined; at.path = "/"; scripts().forEach((script) => script.remove());
  host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

describe("Google tags", () => {
  it("load nothing before consent, after a refusal, or in the admin area", () => {
    render();
    act(() => saveConsent("denied"));
    at.path = "/admin/orders"; render();
    act(() => saveConsent("granted"));
    expect(scripts()).toEqual([]);
    expect(commands("config")).toEqual([]);
  });

  it("load once each after consent, and set up only the Ads account, after consent was reported", () => {
    render();
    act(() => saveConsent("granted"));
    expect(scripts().map((script) => script.src)).toEqual(["https://www.googletagmanager.com/gtm.js?id=GTM-TEST1", `https://www.googletagmanager.com/gtag/js?id=${ADS}`]);
    expect(commands("config")).toEqual([]);
    adsLoaded();
    expect(commands("config")).toEqual([["config", ADS]]);
    expect(commands("consent").map(([, kind]) => kind)).toEqual(["default", "update"]);
  });

  it("a later page loads and configures nothing again, and sends no page view to the Ads account", () => {
    render();
    act(() => saveConsent("granted")); adsLoaded();
    at.path = "/mugs"; render(); render();
    expect(scripts()).toHaveLength(2);
    expect(commands("config")).toHaveLength(1);
    expect(commands("event")).toEqual([]);
    expect((window.dataLayer ?? []).filter((entry) => (entry as { event?: string }).event === "page_view")).toHaveLength(1);
  });
});
