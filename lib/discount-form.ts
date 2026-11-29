// The admin discount code form: what a code looks like in the list and in the form, validation with a message
// per field, and the request sent to /api/admin/discounts. Pure (used by the admin page and its tests); the
// server validates everything again (lib/server/validation.ts).
import { discountAmountCents } from "./discount-amount";

export type DiscountKind = "percentage" | "fixed";
export type AdminDiscount = {
  id: string; code: string; percentage: number | null; amountCents: number | null; minOrderCents: number | null;
  maxUses: number | null; usedCount: number; active: boolean; expiresAt: string | null; archivedAt: string | null;
  _count: { usages: number };
};
export type DiscountForm = { code: string; type: DiscountKind; value: string; minOrder: string; maxUses: string; expires: string; active: boolean };
export type DiscountFormErrors = Partial<Record<"code" | "value" | "minOrder" | "maxUses" | "expires", string>>;

export const blankDiscountForm = (): DiscountForm => ({ code: "", type: "percentage", value: "", minOrder: "", maxUses: "", expires: "", active: true });

export const euros = (cents: number) => `${(cents / 100).toFixed(2)} €`;
export const describeDiscount = (discount: { percentage: number | null; amountCents: number | null }) => (discount.percentage ? `${discount.percentage}% off` : `${euros(discount.amountCents || 0)} off`);
// Expiry dates are stored as the end of the chosen day in UTC, so they are shown in UTC too.
export const expiryLabel = (expiresAt: string | null) => (expiresAt ? new Date(expiresAt).toLocaleDateString("es-ES", { timeZone: "UTC" }) : "Never");
// How often orders used it (including unfinished and cancelled orders, which keep their record).
export const usageCount = (discount: AdminDiscount) => Math.max(discount.usedCount, discount._count?.usages ?? 0);

export function discountStatus(discount: AdminDiscount, now = new Date()) {
  if (!discount.active) return "Disabled";
  if (discount.expiresAt && new Date(discount.expiresAt) <= now) return "Expired";
  if (discount.maxUses && discount.usedCount >= discount.maxUses) return "Used up";
  return "Active";
}

export function discountToForm(discount: AdminDiscount): DiscountForm {
  return {
    code: discount.code,
    type: discount.percentage ? "percentage" : "fixed",
    value: discount.percentage ? String(discount.percentage) : ((discount.amountCents || 0) / 100).toFixed(2),
    minOrder: discount.minOrderCents ? (discount.minOrderCents / 100).toFixed(2) : "",
    maxUses: discount.maxUses ? String(discount.maxUses) : "",
    expires: discount.expiresAt ? discount.expiresAt.slice(0, 10) : "",
    active: discount.active,
  };
}

// Changing the type keeps what was typed; a whole amount such as "10.00" becomes the percentage "10".
export const changeDiscountType = (form: DiscountForm, type: DiscountKind): DiscountForm => ({ ...form, type, value: type === "percentage" ? form.value.trim().replace(/[.,]0{1,2}$/, "") : form.value });

// "10", "10.5" or "10,50" → cents; null for anything else (including more than 2 decimals).
function toCents(text: string) {
  const match = text.trim().replace(",", ".").match(/^(\d{1,6})(?:\.(\d{1,2}))?$/);
  return match ? Number(match[1]) * 100 + Number((match[2] || "").padEnd(2, "0")) : null;
}

export function validateDiscountForm(form: DiscountForm, existing: AdminDiscount | null, today = new Date().toISOString().slice(0, 10)) {
  const errors: DiscountFormErrors = {};
  const code = form.code.trim().toUpperCase();
  if (code.length < 3 || code.length > 40) errors.code = "Use between 3 and 40 characters";
  else if (!/^[A-Z0-9_-]+$/.test(code)) errors.code = "Use only letters, numbers, - and _ (no spaces)";

  let percentage: number | null = null;
  let amountCents: number | null = null;
  const value = form.value.trim().replace(/\s*(%|€)$/, "");
  if (!value) errors.value = "Enter the discount value";
  else if (form.type === "percentage") {
    if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > 100) errors.value = "Enter a whole percentage from 1 to 100";
    else percentage = Number(value);
  } else {
    const cents = toCents(value);
    if (!cents) errors.value = "Enter an amount above 0 €, with at most 2 decimals";
    else amountCents = cents;
  }

  let minOrderCents: number | null = null;
  if (form.minOrder.trim()) {
    const cents = toCents(form.minOrder);
    if (cents === null) errors.minOrder = "Enter an amount in €, with at most 2 decimals";
    else minOrderCents = cents || null;
  }
  let maxUses: number | null = null;
  if (form.maxUses.trim()) {
    if (!/^\d+$/.test(form.maxUses.trim()) || Number(form.maxUses) < 1 || Number(form.maxUses) > 1_000_000) errors.maxUses = "Enter a whole number of 1 or more, or leave it empty";
    else maxUses = Number(form.maxUses);
  }
  const expiryChanged = form.expires !== (existing?.expiresAt?.slice(0, 10) ?? "");
  if (expiryChanged && form.expires && (!/^\d{4}-\d{2}-\d{2}$/.test(form.expires) || form.expires < today)) errors.expires = "Choose today or a later date (to stop a code now, disable it)";

  if (Object.keys(errors).length) return { errors, payload: null };
  return {
    errors,
    payload: {
      code,
      // Exactly one of the two: choosing a kind clears the other.
      percentage,
      amountCents,
      minOrderCents,
      maxUses,
      active: form.active,
      // An unchanged expiry date is not sent, so its stored time stays as it is.
      ...(!existing || expiryChanged ? { expiresAt: form.expires ? `${form.expires}T23:59:59.000Z` : null } : {}),
    },
  };
}

// What the code would take off an example order, shown while typing so the two kinds cannot be confused.
export function discountPreview(form: DiscountForm, exampleCents = 10_000) {
  const { payload, errors } = validateDiscountForm({ ...form, code: "PREVIEW", minOrder: "", maxUses: "", expires: "" }, null);
  if (!payload || errors.value) return null;
  const off = discountAmountCents(payload, exampleCents, 0);
  return `${payload.percentage ? `${payload.percentage}% of the order` : `A fixed ${euros(payload.amountCents || 0)}`}: on a ${euros(exampleCents)} order the customer saves ${euros(off)} and pays ${euros(exampleCents - off)}.`;
}
