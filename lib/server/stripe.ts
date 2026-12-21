import Stripe from "stripe";

// A missing or wrong-environment Stripe key. A configuration error, not a payment or signature problem.
const configurationError = (message: string) => Object.assign(new Error(message), { name: "StripeConfigurationError" });

// The configured secret key, checked: production (Vercel Production) only takes a live key, everything else only
// a test key. Throws a clear error otherwise. Returns the key.
export function assertStripeConfigured() {
  const key = process.env.STRIPE_SECRET_KEY?.trim() || "";
  if (!key || key.includes("replace") || !/^(sk|rk)_/.test(key)) throw configurationError("Stripe is not configured");
  if (process.env.VERCEL_ENV === "production" && !/^(sk|rk)_live_/.test(key)) throw configurationError("A live Stripe secret key is required in Vercel Production");
  if (process.env.VERCEL_ENV !== "production" && /^(sk|rk)_live_/.test(key)) throw configurationError("Local development cannot use a live Stripe secret key");
  return key;
}

let client: { key: string; stripe: Stripe } | null = null;

function configuredClient() {
  const key = assertStripeConfigured();
  if (!client || client.key !== key) client = { key, stripe: new Stripe(key) };
  return client.stripe;
}

// The Stripe client. It is created on first use from the checked key above: there is no placeholder or test-key
// fallback, so a missing key (or a test key on the production site) fails with a clear error before any request,
// including in the webhook and on the success page.
export const stripe = new Proxy({} as Stripe, { get: (_target, property) => Reflect.get(configuredClient(), property) });
