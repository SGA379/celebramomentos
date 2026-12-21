// The production site (Vercel Production) uses production configuration only: it never reads a sandbox / test
// credential, never sends a request to a test environment and never falls back to one. A missing or wrong setting
// fails with a clear error instead (shown in the admin and holding the order), never silently.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isTestEndpoint, podRequest } from "@/lib/pod/http";
import { liveEndpointProblem, podEnvironmentProblem, podMode, printeersConfig, prodigiConfig } from "@/lib/pod/config";
import { checkGelatoApi, gelatoAdapter } from "@/lib/pod/providers/gelato";
import { checkPrintfulApi, printfulAdapter } from "@/lib/pod/providers/printful";
import { prodigiAdapter } from "@/lib/pod/providers/prodigi";
import { printeersAdapter } from "@/lib/pod/providers/printeers";
import { assertStripeConfigured, stripe } from "@/lib/server/stripe";
import { stripeEnvironmentAccepted } from "@/lib/server/payment-environment";
import { assertPayPalConfigured } from "@/lib/server/paypal";

const saved = { ...process.env };
const production = (extra: Record<string, string> = {}) => Object.assign(process.env, { VERCEL_ENV: "production", POD_ORDER_MODE: "live", ...extra });
const local = (extra: Record<string, string> = {}) => { delete process.env.VERCEL_ENV; Object.assign(process.env, { POD_ORDER_MODE: "draft", ...extra }); };

beforeEach(() => {
  for (const name of Object.keys(process.env)) if (/^(PRODIGI|PRINTEERS|GELATO|PRINTFUL|STRIPE|PAYPAL|POD_|VERCEL)/.test(name)) delete process.env[name];
  Object.assign(process.env, {
    PRODIGI_API_KEY: "live-prodigi-key", PRODIGI_SANDBOX_API_KEY: "test_sandbox-key",
    PRINTEERS_V1_API_KEY: "live-prt-key", PRINTEERS_V1_PARTNER_CODE: "LIVECODE", PRINTEERS_V1_TEST_API_KEY: "test-prt-key", PRINTEERS_V1_TEST_PARTNER_CODE: "TESTCODE",
    PRINTEERS_TEST_API_KEY: "Secret_Key_test", PRINTEERS_TEST_WEBHOOK_SECRET: "whsec_test", PRINTEERS_TEST_STORE_REFERENCE: "Store_test", PRINTEERS_TEST_BRAND_REFERENCE: "Brand_test",
    GELATO_API_KEY: "gelato-key", PRINTFUL_PRIVATE_TOKEN: "printful-token",
  });
});
afterEach(() => { process.env = { ...saved }; vi.restoreAllMocks(); });

describe("which addresses count as a test environment", () => {
  it("sandboxes, test environments, local servers and plain http; never the production APIs", () => {
    for (const url of ["https://api.sandbox.prodigi.com/v4.0", "https://api.test-printeers.com", "https://api.test-printeers.com/v2", "http://api.printful.com", "https://localhost:4010", "http://127.0.0.1:9000", "https://api-m.sandbox.paypal.com", "not a url"]) expect(isTestEndpoint(url), url).toBe(true);
    for (const url of ["https://api.prodigi.com/v4.0", "https://api.printeers.com", "https://api.printeers.com/v2", "https://order.gelatoapis.com", "https://api.printful.com"]) expect(isTestEndpoint(url), url).toBe(false);
  });
});

describe("the production site never sends a print-shop request to a test environment", () => {
  it("refuses it before anything leaves the server, and does not retry it", async () => {
    production();
    const fetchImpl = vi.fn(async () => new Response("{}"));
    for (const url of ["https://api.sandbox.prodigi.com/v4.0/orders", "https://api.test-printeers.com/orders", "http://api.printful.com/orders"]) {
      await expect(podRequest("PRODIGI", url, { fetchImpl })).rejects.toMatchObject({ retryable: false, message: expect.stringContaining("never sends requests to a test, sandbox or non-https address") });
    }
    expect(fetchImpl).not.toHaveBeenCalled();
    await podRequest("PRODIGI", "https://api.prodigi.com/v4.0/orders", { fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("local development and previews may still use the sandboxes", async () => {
    local();
    const fetchImpl = vi.fn(async () => new Response("{}"));
    await podRequest("PRODIGI", "https://api.sandbox.prodigi.com/v4.0/orders", { fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});

describe("sandbox / test credentials are never read on the production site", () => {
  it("Prodigi: no sandbox key, and the sandbox is refused with a clear reason", () => {
    production();
    expect(prodigiConfig("draft").apiKey).toBeNull();
    expect(prodigiAdapter().configurationProblem("draft")).toMatch(/production site never uses the Prodigi sandbox/);
    expect(prodigiConfig("live").apiKey).toBe("live-prodigi-key");
    expect(prodigiAdapter().configurationProblem("live")).toBeNull();
    local();
    expect(prodigiConfig("draft").apiKey).toBe("test_sandbox-key");
    expect(prodigiAdapter().configurationProblem("draft")).toBeNull();
  });

  it("Printeers: none of the test environment's keys, codes, stores or secrets", () => {
    production();
    const test = printeersConfig("draft");
    expect([test.apiKey, test.partnerCode, test.secretKey, test.webhookSecret, test.storeReference, test.brandReference]).toEqual([null, null, null, null, null, null]);
    expect(printeersAdapter().configurationProblem("draft")).toMatch(/production site never uses the Printeers test environment/);
    expect(printeersConfig("live")).toMatchObject({ apiKey: "live-prt-key", partnerCode: "LIVECODE", environment: "production" });
    expect(printeersAdapter().configurationProblem("live")).toBeNull();
    local();
    expect(printeersConfig("draft")).toMatchObject({ apiKey: "test-prt-key", partnerCode: "TESTCODE", secretKey: "Secret_Key_test", webhookSecret: "whsec_test" });
  });

  it("a missing live key is an error: there is no fallback to the sandbox key", () => {
    production();
    delete process.env.PRODIGI_API_KEY;
    delete process.env.PRINTEERS_V1_API_KEY;
    expect(prodigiConfig("live").apiKey).toBeNull();
    expect(prodigiAdapter().configurationProblem("live")).toBe("PRODIGI_API_KEY is not set");
    expect(printeersAdapter().configurationProblem("live")).toMatch(/PRINTEERS_V1_API_KEY is not set \(Printeers production environment/);
  });

  it("the site always runs live in production, and blocks sending until POD_ORDER_MODE=live is set explicitly", () => {
    production();
    delete process.env.POD_ORDER_MODE;
    expect(podMode()).toBe("live");
    expect(podEnvironmentProblem()).toMatch(/POD_ORDER_MODE=live is required/);
    process.env.POD_ORDER_MODE = "draft";
    expect(podMode()).toBe("live");
    expect(podEnvironmentProblem()).toMatch(/POD_ORDER_MODE=live is required/);
  });
});

describe("a print-shop address setting that points to a test environment is a configuration error in production", () => {
  it("Prodigi, Printeers v1 and v2, Gelato and Printful", () => {
    production({ PRODIGI_BASE_URL: "https://api.sandbox.prodigi.com/v4.0", PRINTEERS_BASE_URL: "https://api.test-printeers.com", GELATO_BASE_URL: "http://localhost:4010", PRINTFUL_BASE_URL: "http://api.printful.com" });
    expect(prodigiAdapter().configurationProblem("live")).toMatch(/^PRODIGI_BASE_URL points to a test, sandbox or non-https address \(api\.sandbox\.prodigi\.com\)/);
    expect(printeersAdapter().configurationProblem("live")).toMatch(/^PRINTEERS_BASE_URL points to a test/);
    expect(gelatoAdapter().configurationProblem("live")).toMatch(/^GELATO_BASE_URL points to a test/);
    expect(printfulAdapter().configurationProblem("live")).toMatch(/^PRINTFUL_BASE_URL points to a test/);
    Object.assign(process.env, { PRINTEERS_API_VERSION: "v2", PRINTEERS_API_KEY: "Secret_Key_live", PRINTEERS_V2_BASE_URL: "https://api.test-printeers.com/v2" });
    expect(printeersAdapter().configurationProblem("live")).toMatch(/^PRINTEERS_V2_BASE_URL points to a test/);
  });

  it("the production addresses (set or default) are accepted, and only production enforces this", () => {
    production({ PRODIGI_BASE_URL: "https://api.prodigi.com/v4.0/" });
    for (const adapter of [prodigiAdapter(), printeersAdapter(), gelatoAdapter(), printfulAdapter()]) expect(adapter.configurationProblem("live"), adapter.provider).toBeNull();
    expect(liveEndpointProblem("X", "https://api.sandbox.prodigi.com")).toMatch(/X points to a test/);
    local();
    expect(liveEndpointProblem("X", "https://api.sandbox.prodigi.com")).toBeNull();
  });

  it("the admin's API check reports a test address instead of calling it", async () => {
    production({ GELATO_BASE_URL: "https://api.sandbox.gelato.test", PRINTFUL_BASE_URL: "https://localhost:9999" });
    const fetchImpl = vi.fn(async () => new Response("{}"));
    expect(await checkGelatoApi(fetchImpl)).toMatchObject({ state: "unavailable", detail: expect.stringContaining("Refused") });
    expect(await checkPrintfulApi(fetchImpl)).toMatchObject({ state: "unavailable", detail: expect.stringContaining("Refused") });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe("payments: production only takes live payments", () => {
  it("Stripe: the client exists only for a checked key; a test key in production fails clearly, there is no placeholder key", () => {
    production({ STRIPE_SECRET_KEY: "sk_test_abc" });
    expect(() => stripe.checkout).toThrow("A live Stripe secret key is required in Vercel Production");
    delete process.env.STRIPE_SECRET_KEY;
    expect(() => stripe.webhooks).toThrow("Stripe is not configured");
    expect(() => assertStripeConfigured()).toThrow(expect.objectContaining({ name: "StripeConfigurationError" }));
    process.env.STRIPE_SECRET_KEY = "sk_live_abc";
    expect(assertStripeConfigured()).toBe("sk_live_abc");
    expect(stripe.checkout.sessions).toBeDefined();
    local({ STRIPE_SECRET_KEY: "sk_live_abc" });
    expect(() => stripe.checkout).toThrow("Local development cannot use a live Stripe secret key");
  });

  it("Stripe: a test-mode event or session is never accepted on the production site", () => {
    production();
    expect([true, false, undefined, null].map(stripeEnvironmentAccepted)).toEqual([true, false, false, false]);
    local();
    expect([true, false, undefined].map(stripeEnvironmentAccepted)).toEqual([true, true, true]);
  });

  it("PayPal: production needs PAYPAL_MODE=live (an unset mode is not taken as the sandbox there)", () => {
    production({ PAYPAL_CLIENT_ID: "client-id", PAYPAL_CLIENT_SECRET: "client-secret" });
    expect(() => assertPayPalConfigured()).toThrow("PAYPAL_MODE=live is required in Vercel Production");
    process.env.PAYPAL_MODE = "sandbox";
    expect(() => assertPayPalConfigured()).toThrow("PAYPAL_MODE=live is required in Vercel Production");
    process.env.PAYPAL_MODE = "live";
    expect(() => assertPayPalConfigured()).not.toThrow();
  });
});
