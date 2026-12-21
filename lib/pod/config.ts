import { siteUrl } from "../server/site-url";
import { hostOf, isTestEndpoint } from "./http";
import type { PodMode } from "./types";

// All provider credentials are server-only environment variables (never NEXT_PUBLIC_).
const env = (name: string) => {
  const value = process.env[name]?.trim();
  return value && !/replace|changeme/i.test(value) ? value : null;
};

// The live site (Vercel Production). Test / sandbox print-shop settings are never read there.
export const isProductionDeployment = () => process.env.VERCEL_ENV === "production";

// On the production site every print-shop address must be that shop's production https API. A setting that points
// to a sandbox, a test environment or a local server is a configuration error (shown in the admin and holding the
// order), never something used quietly. Elsewhere (local, preview) any address may be used for testing.
export function liveEndpointProblem(setting: string, url: string) {
  if (!isProductionDeployment() || !isTestEndpoint(url)) return null;
  return `${setting} points to a test, sandbox or non-https address (${hostOf(url)}); the production site only uses the print shop's production API`;
}

// Why a print shop's test environment ("the Prodigi sandbox", "the Printeers test environment") may not be used
// here, or null.
export const sandboxRefusal = (environment: string) => (isProductionDeployment() ? `The production site never uses ${environment}: only live print orders are sent from it` : null);

// Production must never silently select the sandbox. If POD_ORDER_MODE is missing or
// invalid on Vercel production, use live provider URLs but report a configuration
// problem below so no order can be submitted until the setting is explicit.
export function podMode(): PodMode {
  const configured = process.env.POD_ORDER_MODE?.trim().toLowerCase();
  if (process.env.VERCEL_ENV === "production") return "live";
  return configured === "live" ? "live" : "draft";
}

export function podEnvironmentProblem() {
  const configured = process.env.POD_ORDER_MODE?.trim().toLowerCase();
  if (process.env.VERCEL_ENV === "production") {
    return configured === "live" ? null : "POD_ORDER_MODE=live is required in Vercel Production; print submissions are blocked until it is set explicitly";
  }
  if (configured && configured !== "draft" && configured !== "live") return "POD_ORDER_MODE must be draft locally or live in Vercel Production";
  return configured === "live" ? "Local development cannot use POD_ORDER_MODE=live; use draft/test mode" : null;
}

// Paid orders are sent automatically unless POD_AUTO_SUBMIT=false (then an admin sends them).
export function podAutoSubmit() {
  return process.env.POD_AUTO_SUBMIT?.trim().toLowerCase() !== "false";
}

// Public base URL for the webhook URLs given to print shops (see lib/server/site-url.ts).
export function appUrl() {
  return siteUrl();
}

// Shared secret appended to the webhook URLs we register with each shop.
export function webhookSecret() {
  const value = env("POD_WEBHOOK_SECRET");
  return value && value.length >= 24 ? value : null;
}

// The address a shop sends its notifications to. With POD_WEBHOOK_SECRET it carries ?token=… (checked, and
// such calls are never throttled); without it the plain address is used, which the handler accepts only as a
// throttled hint (see lib/pod/webhooks.ts). Shops that are set up in their dashboard (Gelato, Prodigi) may use
// the plain address.
export function webhookUrl(provider: "prodigi" | "gelato" | "printful" | "printeers") {
  const secret = webhookSecret();
  return `${appUrl()}/api/webhooks/${provider}${secret ? `?token=${encodeURIComponent(secret)}` : ""}`;
}

export const prodigiConfig = (mode: PodMode) => ({
  // The live key is rejected by the sandbox, so draft mode needs its own sandbox key. The production site never
  // reads the sandbox key (no fallback to the sandbox there).
  apiKey: mode === "live" ? env("PRODIGI_API_KEY") : isProductionDeployment() ? null : env("PRODIGI_SANDBOX_API_KEY"),
  baseUrl: (mode === "live" ? env("PRODIGI_BASE_URL") || "https://api.prodigi.com/v4.0" : env("PRODIGI_SANDBOX_BASE_URL") || "https://api.sandbox.prodigi.com/v4.0").replace(/\/+$/, ""),
});

export const gelatoConfig = () => ({
  apiKey: env("GELATO_API_KEY"),
  baseUrl: (env("GELATO_BASE_URL") || "https://order.gelatoapis.com").replace(/\/+$/, ""),
});

export const printfulConfig = () => ({
  token: env("PRINTFUL_PRIVATE_TOKEN"),
  storeId: env("PRINTFUL_STORE_ID"),
  baseUrl: (env("PRINTFUL_BASE_URL") || "https://api.printful.com").replace(/\/+$/, ""),
});

// Printeers (phone cases), API v1: https://api-docs.printeers.com/reference/v1 (legacy; Printeers
// announced on 2026-05-08 that V1 is retired one year after that date).
// Draft mode uses the Printeers TEST environment, where orders are never produced or
// invoiced; live mode uses production. A V1 credential is a partner code (the store code,
// e.g. "TESTCODE") plus an API key, sent as X-IPP-PARTNERCODE / X-IPP-APIKEY. Test and
// production credentials are different, so each mode has its own pair.
// V1 paths have no version prefix (https://api.test-printeers.com/stock, checked 2026-11-07).
export const PRINTEERS_SHIPPING_LEVELS = ["normal", "tracked", "premium"] as const;
export type PrinteersShippingLevel = (typeof PRINTEERS_SHIPPING_LEVELS)[number];
// Older names ("basic", "express") still work in PRINTEERS_SHIPPING_LEVEL.
const SHIPPING_LEVEL_ALIASES: Record<string, PrinteersShippingLevel> = { basic: "normal", express: "premium" };

export const printeersConfig = (mode: PodMode) => {
  const live = mode === "live";
  // The production site never reads the Printeers TEST credentials (no fallback to the test environment there).
  const credential = (name: string) => (!live && isProductionDeployment() ? null : env(name));
  const level = (env("PRINTEERS_SHIPPING_LEVEL") || "").toLowerCase();
  const resolved = SHIPPING_LEVEL_ALIASES[level] || level;
  return {
    environment: live ? "production" : "test",
    apiKey: credential(live ? "PRINTEERS_V1_API_KEY" : "PRINTEERS_V1_TEST_API_KEY"),
    partnerCode: credential(live ? "PRINTEERS_V1_PARTNER_CODE" : "PRINTEERS_V1_TEST_PARTNER_CODE"),
    baseUrl: (env(live ? "PRINTEERS_BASE_URL" : "PRINTEERS_TEST_BASE_URL") || (live ? "https://api.printeers.com" : "https://api.test-printeers.com")).replace(/\/+$/, ""),
    // Minimal dropship level; "normal" has no tracking, so "tracked" is the default.
    shippingLevel: ((PRINTEERS_SHIPPING_LEVELS as readonly string[]).includes(resolved) ? resolved : "tracked") as PrinteersShippingLevel,
    brandReference: credential(live ? "PRINTEERS_BRAND_REFERENCE" : "PRINTEERS_TEST_BRAND_REFERENCE"),
    // Signing secret ("whsec_…", Standard Webhooks) of the Printeers webhook endpoint (Dashboard → Settings).
    webhookSecret: credential(live ? "PRINTEERS_WEBHOOK_SECRET" : "PRINTEERS_TEST_WEBHOOK_SECRET"),
    // API v2: one secret key ("Secret_Key_…", sent as X-Printeers-Secret-Key) per environment. Used only when
    // PRINTEERS_API_VERSION=v2 (see printeersApiVersion); otherwise the v1 pair.
    secretKey: credential(live ? "PRINTEERS_API_KEY" : "PRINTEERS_TEST_API_KEY"),
    // The store orders are placed in (Store_…); looked up from the key when not set.
    storeReference: credential(live ? "PRINTEERS_STORE_REFERENCE" : "PRINTEERS_TEST_STORE_REFERENCE"),
    v2BaseUrl: (env(live ? "PRINTEERS_V2_BASE_URL" : "PRINTEERS_TEST_V2_BASE_URL") || (live ? "https://api.printeers.com/v2" : "https://api.test-printeers.com/v2")).replace(/\/+$/, ""),
  };
};

// Which Printeers API an environment uses. v1 unless API v2 is switched on explicitly
// (PRINTEERS_API_VERSION=v2) AND that environment has its v2 secret key: a v2 key alone never switches
// anything, so test mode keeps using v1 and its test server until v2 is deliberately enabled.
export const printeersV2Enabled = () => (env("PRINTEERS_API_VERSION") || "").toLowerCase() === "v2";
export const printeersApiVersion = (mode: PodMode): "v1" | "v2" => (printeersV2Enabled() && printeersConfig(mode).secretKey ? "v2" : "v1");
