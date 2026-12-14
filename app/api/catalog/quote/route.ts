import { NextResponse } from "next/server";
import { z } from "zod";
import { describeProductSelection } from "@/lib/cart";
import { DELIVERY_METHOD } from "@/lib/data";
import { getCustomerSession } from "@/lib/server/auth";
import { shippingSurcharges, surchargeTotalCents } from "@/lib/shipping-surcharge";
import { ensureCatalog, deliveryCents, resolveCartLine } from "@/lib/server/catalog";
import { priceCartBundles } from "@/lib/server/bundles";
import { checkoutLineProvider } from "@/lib/server/checkout";
import { DISCOUNT_MESSAGES, clientKey, discountAttemptsBlocked, evaluateDiscount, normalizeDiscountCode, publicVerdict, recordDiscountFailure } from "@/lib/server/discounts";
import { CatalogError } from "@/lib/server/errors";
import { handleApiError } from "@/lib/server/http";
import { prisma } from "@/lib/server/prisma";
import { cartLineSchema } from "@/lib/server/validation";
import type { BundleRef } from "@/lib/bundles";
import type { CartItem } from "@/lib/store";

export const dynamic = "force-dynamic";

// A line that was priced, with what the server needs to know about it besides what the page is shown.
type PricedLine = { id: string; unitPriceCents: number; name?: string; detail?: string; internal: { provider: string | null; quantity: number; productId: string | null; variantId: string | null; bundle: BundleRef | null } };

const bodySchema = z.object({
  items: z.array(z.unknown()).max(50),
  discountCode: z.string().max(60).optional().nullable(),
  // The delivery address typed so far on the checkout page, for the islands' extra charge.
  destination: z.object({ country: z.enum(["ES", "PT"]), postalCode: z.string().max(20) }).optional().nullable(),
});

// Prices cart lines from the database without saving anything, so the cart and
// checkout show the same prices the payment will use. Each line is checked on
// its own so one unavailable product does not hide the others.
// With `discountCode` it also returns the server's verdict on the code (see
// lib/server/discounts.ts): the amount the page shows is never calculated in the browser.
// It also returns the promotional packs found in the cart (`bundles`, with `bundleSavingsCents`).
// With `destination` it also returns the islands' extra delivery charges (`surcharges`, once per print shop
// shipment: lib/shipping-surcharge.ts), worked out exactly as the order will be.
export async function POST(request: Request) {
  try {
    const { items, discountCode, destination } = bodySchema.parse(await request.json());
    await ensureCatalog();
    const lines = await Promise.all(items.map(async (raw, index) => {
      const id = raw && typeof raw === "object" && typeof (raw as { id?: unknown }).id === "string" ? (raw as { id: string }).id : String(index);
      const parsed = cartLineSchema.safeParse(raw);
      if (!parsed.success) return { id, error: "Este producto ya no está disponible. Elimínalo de tu cesta para continuar." };
      try {
        const resolved = await resolveCartLine({ ...parsed.data, id, product: parsed.data.product ?? null } as CartItem);
        const described = resolved.product ? describeProductSelection(resolved.product) : null;
        return {
          id, unitPriceCents: resolved.unitPriceCents, name: described?.name ?? resolved.productName ?? undefined, detail: described?.detail,
          // Used below to work out delivery charges and packs; never sent back to the browser.
          internal: { provider: checkoutLineProvider(resolved), quantity: parsed.data.quantity, productId: resolved.product?.productId ?? null, variantId: resolved.product?.variantId ?? null, bundle: parsed.data.bundle ?? null },
        };
      } catch (reason) {
        if (reason instanceof CatalogError) return { id, error: reason.message };
        throw reason;
      }
    }));
    // Unavailable lines are not paid for, so they add no shipment and no pack.
    const priced = lines.filter((line): line is PricedLine => "internal" in line);
    // The print shops' names stay on the server.
    const surcharges = (destination ? shippingSurcharges(priced.map((line) => line.internal.provider), destination) : []).map(({ region, amountCents, label }) => ({ region, amountCents, label }));
    const publicLines = lines.map((line) => { const { internal, ...rest } = line as typeof line & { internal?: unknown }; void internal; return rest; });
    // Promotional packs: the saving of every pack whose products are all in the cart (lib/bundles.ts), the same
    // calculation as the order. The page shows these amounts; it never works out a saving itself.
    const pricing = await priceCartBundles(priced.map((line) => ({ id: line.id, quantity: line.internal.quantity, productId: line.internal.productId, variantId: line.internal.variantId, unitPriceCents: line.unitPriceCents, bundle: line.internal.bundle })));
    const bundles = pricing.groups.map((group) => ({ id: group.bundleId, name: group.name, instance: group.instance, complete: group.complete, issue: group.issue, regularCents: group.regularCents, bundleCents: group.bundleCents, savingsCents: group.savingsCents, lineIds: group.lineIds }));
    const base = { lines: publicLines, surcharges, bundles, bundleSavingsCents: pricing.savingsCents };
    const code = normalizeDiscountCode(discountCode);
    if (!code) return NextResponse.json(base);
    const key = clientKey(request);
    if (discountAttemptsBlocked(key)) return NextResponse.json({ ...base, discount: publicVerdict({ ok: false, code, reason: "rate_limited", message: DISCOUNT_MESSAGES.rate_limited }) });
    // The code is checked against what is actually paid for the products (after the packs) plus delivery.
    const payableCents = priced.reduce((sum, line) => sum + line.unitPriceCents * line.internal.quantity, 0) - pricing.savingsCents;
    const shippingCents = priced.length ? await deliveryCents(DELIVERY_METHOD, payableCents) + surchargeTotalCents(surcharges) : 0;
    const customer = await getCustomerSession().catch(() => null);
    const verdict = await evaluateDiscount(prisma, code, { subtotalCents: payableCents, shippingCents, customerId: customer?.id });
    if (!verdict.ok && verdict.reason === "not_found") recordDiscountFailure(key);
    return NextResponse.json({ ...base, discount: publicVerdict(verdict) });
  } catch (reason) {
    return handleApiError(reason);
  }
}
