// Admin → Bundle offers: turning what is typed in the form into what the server accepts, and back.
import { MAX_BUNDLE_ITEMS, bundleSavings } from "./bundles";

export type BundleStatusValue = "DRAFT" | "ACTIVE" | "ARCHIVED";
export type BundleFormItem = { productId: string; variantId: string; quantity: string };
export type BundleForm = {
  name: string;
  description: string;
  imageUrl: string;
  // Euros as typed: "29,90".
  price: string;
  status: BundleStatusValue;
  // <input type="datetime-local"> values (the admin's own time zone).
  startsAt: string;
  endsAt: string;
  items: BundleFormItem[];
};

export const blankBundleForm = (): BundleForm => ({ name: "", description: "", imageUrl: "", price: "", status: "DRAFT", startsAt: "", endsAt: "", items: [{ productId: "", variantId: "", quantity: "1" }] });

// "29,90", "29.90", "29" → cents; anything else (negative, text, a third decimal) → null.
export function eurosToCents(text: string): number | null {
  const clean = text.trim().replace(/\s/g, "").replace(/€$/, "").replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) return null;
  return Math.round(Number(clean) * 100);
}
export const centsToEuros = (cents: number) => (cents / 100).toFixed(2).replace(".", ",");

const pad = (value: number) => String(value).padStart(2, "0");
// A datetime-local value is a wall-clock time in the browser's zone; the server stores a moment (UTC).
export function localToIso(value: string): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}
export function isoToLocal(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export type PackFormSource = {
  name: string; description: string | null; imageUrl: string | null; priceCents: number; status: BundleStatusValue; startsAt: string | null; endsAt: string | null;
  items: { productId: string; variantId: string | null; quantity: number }[];
};
export const formFromBundle = (bundle: PackFormSource): BundleForm => ({
  name: bundle.name,
  description: bundle.description || "",
  imageUrl: bundle.imageUrl || "",
  price: centsToEuros(bundle.priceCents),
  status: bundle.status,
  startsAt: isoToLocal(bundle.startsAt),
  endsAt: isoToLocal(bundle.endsAt),
  items: bundle.items.map((item) => ({ productId: item.productId, variantId: item.variantId || "", quantity: String(item.quantity) })),
});

export type BundlePayload = {
  name: string; description: string | null; imageUrl: string | null; priceCents: number; status: BundleStatusValue;
  startsAt: string | null; endsAt: string | null; items: { productId: string; variantId: string | null; quantity: number }[];
};

// The request the server expects, or the first thing the admin must fix (the server checks everything again).
export function formToPayload(form: BundleForm): { ok: true; payload: BundlePayload } | { ok: false; error: string } {
  const name = form.name.trim();
  if (name.length < 2) return { ok: false, error: "Give the pack a name." };
  const priceCents = eurosToCents(form.price);
  if (priceCents === null || priceCents < 100) return { ok: false, error: "Enter the pack price in euros, for example 29,90 (at least 1,00)." };
  if (!form.items.length) return { ok: false, error: "Add at least one product." };
  if (form.items.length > MAX_BUNDLE_ITEMS) return { ok: false, error: `A pack can include up to ${MAX_BUNDLE_ITEMS} products.` };
  const items: BundlePayload["items"] = [];
  for (const [index, item] of form.items.entries()) {
    if (!item.productId) return { ok: false, error: `Choose a product for line ${index + 1}.` };
    const quantity = Number(item.quantity);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 20) return { ok: false, error: `The quantity of line ${index + 1} must be a whole number from 1 to 20.` };
    items.push({ productId: item.productId, variantId: item.variantId || null, quantity });
  }
  const startsAt = localToIso(form.startsAt);
  const endsAt = localToIso(form.endsAt);
  if (form.startsAt && !startsAt) return { ok: false, error: "The start date is not valid." };
  if (form.endsAt && !endsAt) return { ok: false, error: "The end date is not valid." };
  if (startsAt && endsAt && new Date(endsAt) <= new Date(startsAt)) return { ok: false, error: "The end date must be after the start date." };
  return { ok: true, payload: { name, description: form.description.trim() || null, imageUrl: form.imageUrl.trim() || null, priceCents, status: form.status, startsAt, endsAt, items } };
}

// The figures shown while the admin fills the form: what the products cost on their own and the saving.
export function packPreview(regularCents: number, form: Pick<BundleForm, "price">) {
  const priceCents = eurosToCents(form.price);
  if (priceCents === null) return { regularCents, priceCents: null, savingsCents: 0, percent: 0, valid: false };
  const { savingsCents, percent } = bundleSavings(regularCents, priceCents);
  return { regularCents, priceCents, savingsCents, percent, valid: priceCents < regularCents };
}
