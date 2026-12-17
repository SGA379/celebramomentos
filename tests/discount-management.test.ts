// Percentage and fixed discounts are different things everywhere: the amount the server takes off, what the
// admin form sends, and what an edit pre-fills.
import { describe, expect, it } from "vitest";
import { discountAmountCents } from "@/lib/discount-amount";
import { blankDiscountForm, changeDiscountType, describeDiscount, discountPreview, discountStatus, discountToForm, expiryLabel, usageCount, validateDiscountForm, type AdminDiscount } from "@/lib/discount-form";
import { DISCOUNT_PRICING_FIELDS, evaluateDiscount } from "@/lib/server/discounts";

const stored = { id: "d1", code: "WELCOME", percentage: 10 as number | null, amountCents: null as number | null, minOrderCents: null as number | null, maxUses: null as number | null, usedCount: 0, active: true, expiresAt: null as Date | null };
const db = (patch: Partial<typeof stored> | null, liveUses = 0, seen: unknown[] = []) => ({
  discount: { findUnique: async (args: { where: { code: string }; select?: unknown }) => { seen.push(args.select); return patch && args.where.code === "WELCOME" ? { ...stored, ...patch } : null; } },
  discountUsage: { count: async () => liveUses },
}) as never;
// A €100 order (delivery is free above €35).
const hundred = { subtotalCents: 10_000, shippingCents: 0 };
const check = (patch: Partial<typeof stored> | null, order = hundred, code = "welcome", uses = 0) => evaluateDiscount(db(patch, uses), code, order);

describe("what a code takes off", () => {
  it.each([
    ["10 % of €100", { percentage: 10, amountCents: null }, 1000],
    ["20 % of €100", { percentage: 20, amountCents: null }, 2000],
    ["a fixed €10 on €100", { percentage: null, amountCents: 1000 }, 1000],
  ])("%s", async (_name, value, off) => {
    const verdict = await check(value);
    expect(verdict).toMatchObject({ ok: true, discountCents: off });
    expect(hundred.subtotalCents - off).toBe(verdict.ok ? 10_000 - verdict.discountCents : NaN);
  });

  it("a percentage follows the order amount; a fixed amount does not", () => {
    expect(discountAmountCents({ percentage: 10, amountCents: null }, 2500, 500)).toBe(300);
    expect(discountAmountCents({ percentage: 10, amountCents: null }, 25_000, 0)).toBe(2500);
    expect(discountAmountCents({ percentage: null, amountCents: 1000 }, 25_000, 0)).toBe(1000);
  });

  it("rounds to the nearest cent", () => {
    expect(discountAmountCents({ percentage: 50, amountCents: null }, 11_495, 0)).toBe(5748); // 57.475 €
    expect(discountAmountCents({ percentage: 10, amountCents: null }, 7894, 0)).toBe(789); // 7.894 €
    expect(discountAmountCents({ percentage: 15, amountCents: null }, 3389, 500)).toBe(583); // 5.8335 €
  });

  it("never exceeds what is eligible", () => {
    expect(discountAmountCents({ percentage: null, amountCents: 50_000 }, 2000, 500)).toBe(2000);
    expect(discountAmountCents({ percentage: 100, amountCents: null }, 2000, 500)).toBe(2500);
  });
});

describe("codes that cannot be used", () => {
  it("invalid, inactive, expired, over the usage limit", async () => {
    expect(await check({}, hundred, "NOPE")).toMatchObject({ ok: false, reason: "not_found" });
    expect(await check({ active: false })).toMatchObject({ ok: false, reason: "not_found" });
    expect(await check({ expiresAt: new Date(Date.now() - 1000) })).toMatchObject({ ok: false, reason: "expired" });
    expect(await check({ maxUses: 1, usedCount: 1 })).toMatchObject({ ok: false, reason: "exhausted" });
    expect(await check({ maxUses: 2 }, hundred, "welcome", 2)).toMatchObject({ ok: false, reason: "exhausted" });
  });

  it("checkout reads only the pricing columns, so it does not depend on admin-only ones", async () => {
    const seen: unknown[] = [];
    await evaluateDiscount(db({}, 0, seen), "WELCOME", hundred);
    expect(seen[0]).toBe(DISCOUNT_PRICING_FIELDS);
    expect(Object.keys(DISCOUNT_PRICING_FIELDS)).not.toContain("archivedAt");
  });
});

const saved: AdminDiscount = { id: "d1", code: "WELCOME", percentage: null, amountCents: 1000, minOrderCents: 2550, maxUses: 1, usedCount: 0, active: false, expiresAt: "2027-04-30T23:59:59.000Z", archivedAt: null, _count: { usages: 0 } };
const form = (patch: Partial<ReturnType<typeof blankDiscountForm>>) => ({ ...blankDiscountForm(), code: "welcome", value: "10", ...patch });

describe("the admin form", () => {
  it("sends a percentage as a percentage and a fixed amount as cents, never both", () => {
    expect(validateDiscountForm(form({ type: "percentage" }), null).payload).toMatchObject({ code: "WELCOME", percentage: 10, amountCents: null });
    expect(validateDiscountForm(form({ type: "fixed" }), null).payload).toMatchObject({ percentage: null, amountCents: 1000 });
    expect(validateDiscountForm(form({ type: "fixed", value: "9,99" }), null).payload).toMatchObject({ amountCents: 999 });
    expect(validateDiscountForm(form({ type: "fixed", value: "19.9 €" }), null).payload).toMatchObject({ amountCents: 1990 });
    expect(validateDiscountForm(form({ type: "percentage", value: "10 %" }), null).payload).toMatchObject({ percentage: 10 });
  });

  it("explains invalid values beside their field", () => {
    expect(validateDiscountForm(form({ code: "a b" }), null).errors.code).toMatch(/letters, numbers/);
    for (const value of ["", "0", "101", "12.5", "-3", "abc"]) expect(validateDiscountForm(form({ type: "percentage", value }), null).errors.value, value).toBeTruthy();
    for (const value of ["", "0", "1.005", "-1", "ten"]) expect(validateDiscountForm(form({ type: "fixed", value }), null).errors.value, value).toBeTruthy();
    expect(validateDiscountForm(form({ maxUses: "1.5" }), null).errors.maxUses).toBeTruthy();
    expect(validateDiscountForm(form({ maxUses: "0" }), null).errors.maxUses).toBeTruthy();
    expect(validateDiscountForm(form({ minOrder: "-1" }), null).errors.minOrder).toBeTruthy();
    expect(validateDiscountForm(form({ expires: "2026-01-01" }), null, "2026-11-29").errors.expires).toMatch(/today or a later date/);
    expect(validateDiscountForm(form({ expires: "2026-11-29" }), null, "2026-11-29").errors).toEqual({});
  });

  it("pre-fills an edit with the stored values", () => {
    expect(discountToForm(saved)).toEqual({ code: "WELCOME", type: "fixed", value: "10.00", minOrder: "25.50", maxUses: "1", expires: "2027-04-30", active: false });
  });

  it("saving an unchanged edit changes nothing; the stored expiry time is left alone", () => {
    const payload = validateDiscountForm(discountToForm(saved), saved).payload!;
    expect(payload).toEqual({ code: "WELCOME", percentage: null, amountCents: 1000, minOrderCents: 2550, maxUses: 1, active: false });
    expect(validateDiscountForm({ ...discountToForm(saved), expires: "" }, saved).payload).toMatchObject({ expiresAt: null });
    // A code that has already expired can still be edited without changing its date.
    const expired = { ...saved, expiresAt: "2026-01-01T23:59:59.000Z" };
    expect(validateDiscountForm(discountToForm(expired), expired, "2026-11-29").errors).toEqual({});
  });

  it("switching WELCOME from fixed to 10 % clears the amount", () => {
    expect(validateDiscountForm({ ...discountToForm(saved), type: "percentage", value: "10" }, saved).payload).toMatchObject({ percentage: 10, amountCents: null });
  });

  it("keeps the typed value when the type changes, turning 10.00 into 10 %", () => {
    const switched = changeDiscountType(discountToForm(saved), "percentage");
    expect(switched).toMatchObject({ type: "percentage", value: "10" });
    expect(validateDiscountForm(switched, saved).payload).toMatchObject({ percentage: 10, amountCents: null });
    expect(changeDiscountType(form({ type: "fixed", value: "12.50" }), "percentage").value).toBe("12.50"); // not whole: refused on save
    expect(changeDiscountType(form({ value: "100" }), "percentage").value).toBe("100");
    expect(changeDiscountType(form({ value: "10" }), "fixed")).toMatchObject({ type: "fixed", value: "10" });
  });

  it("previews each kind so they cannot be confused", () => {
    expect(discountPreview(form({ type: "percentage" }))).toBe("10% of the order: on a 100.00 € order the customer saves 10.00 € and pays 90.00 €.");
    expect(discountPreview(form({ type: "fixed" }))).toBe("A fixed 10.00 €: on a 100.00 € order the customer saves 10.00 € and pays 90.00 €.");
    expect(discountPreview(form({ type: "fixed", value: "25" }))).toContain("saves 25.00 € and pays 75.00 €");
    expect(discountPreview(form({ value: "" }))).toBeNull();
  });

  it("describes codes in the list", () => {
    expect(describeDiscount(saved)).toBe("10.00 € off");
    expect(describeDiscount({ percentage: 10, amountCents: null })).toBe("10% off");
    expect(expiryLabel(saved.expiresAt)).toBe("30/4/2027");
    expect(discountStatus(saved)).toBe("Disabled");
    expect(discountStatus({ ...saved, active: true, usedCount: 1 })).toBe("Used up");
    expect(discountStatus({ ...saved, active: true, expiresAt: "2020-01-01T00:00:00.000Z" })).toBe("Expired");
    expect(usageCount({ ...saved, usedCount: 1, _count: { usages: 3 } })).toBe(3);
  });
});
