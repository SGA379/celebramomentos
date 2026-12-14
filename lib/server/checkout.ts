import { randomUUID } from "crypto";
import { Prisma } from "@prisma/client";
import type { z } from "zod";
import { describeProductSelection } from "@/lib/cart";
import { DELIVERY_METHOD, cardSizeText } from "@/lib/data";
import { shippingSurcharges, surchargeTotalCents } from "@/lib/shipping-surcharge";
import type { CartItem, ProductSelection } from "@/lib/store";
import { cartItemFromInput, toCartItem } from "./cart";
import { deliveryCents, ensureCatalog, resolveCartLine } from "./catalog";
import { evaluateDiscount, normalizeDiscountCode } from "./discounts";
import { CatalogError } from "./errors";
import { recordMarketingConsent } from "./marketing";
import { priceCartBundles } from "./bundles";
import { itemProvider } from "./orders";
import { prisma } from "./prisma";
import { customerCheckoutSchema, guestCheckoutSchema } from "./validation";
import { siteUrl } from "./site-url";

type CheckoutInput = z.infer<typeof customerCheckoutSchema>;

export type CheckoutLine = { name: string; quantity: number; unitPriceCents: number };

// Cards are printed by Prodigi (stored as the order item's `provider`).
const CARD_PROVIDER = "PRODIGI";

// The print shop a priced cart line will be sent to: the rule fulfillment uses (lib/server/orders.ts
// itemProvider, the same as lib/pod/fulfillment.ts planItem) applied to what the order item stores.
export function checkoutLineProvider(resolved: { product: ProductSelection | null }) {
  return itemProvider({ personalization: resolved.product ? { product: resolved.product } : { card: { printed: true }, provider: CARD_PROVIDER } });
}

// The checkout request of a signed-in customer (their stored cart) or of a guest (the cart lines in the
// request). A signed-in customer always uses their account, even if this browser also has a guest session.
export function parseCheckoutRequest(body: unknown, buyer: { customer: { id: string } | null }) {
  if (buyer.customer) return { customerId: buyer.customer.id as string | null, input: customerCheckoutSchema.parse(body) as CheckoutInput, guestItems: undefined as CartItem[] | undefined };
  const input = guestCheckoutSchema.parse(body);
  return { customerId: null as string | null, input: input as CheckoutInput, guestItems: input.items.map(cartItemFromInput) };
}

// Creates a PENDING order (with one PENDING payment for the given provider) from
// the customer's server-side cart, or, for a guest checkout (customerId null), from the cart lines sent
// with the request (already validated by guestCheckoutSchema). Either way every line is re-priced from the
// database, so edited prices apply and deleted/inactive products cannot be bought.
export async function createPendingOrder({ customerId, guestItems, input, idempotencyKey, provider }: { customerId: string | null; guestItems?: CartItem[]; input: CheckoutInput; idempotencyKey: string; provider: "stripe" | "paypal" }) {
  await ensureCatalog();
  // A guest has no stored cart lines: their lines exist only in this order (no cartLineIds to clear later).
  const cartLines = customerId
    ? (await prisma.cartLine.findMany({ where: { customerId, ...(input.cartLineIds?.length ? { id: { in: input.cartLineIds } } : {}) }, orderBy: { createdAt: "asc" } })).map((line) => ({ line: { id: line.id, quantity: line.quantity }, item: toCartItem(line) }))
    : (guestItems || []).map((item) => ({ line: { id: item.id, quantity: Math.max(1, Math.min(99, item.quantity)) }, item }));
  if (!cartLines.length) throw new CatalogError("Tu cesta está vacía. Añade un producto antes de pagar.", 400);
  const priced = await Promise.all(cartLines.map(async ({ line, item }) => ({ line, item, resolved: await resolveCartLine(item) })));
  const subtotalCents = priced.reduce((sum, { line, resolved }) => sum + resolved.unitPriceCents * line.quantity, 0);
  // Promotional packs: when every product of a pack is in the order, the pack's price replaces the products'
  // own prices. The lines keep their normal prices (each is still its own print order); the saving is taken
  // off the order like a discount, and the delivery rate follows what is actually paid for the products.
  const bundlePricing = await priceCartBundles(priced.map(({ line, item, resolved }) => ({ id: line.id, quantity: line.quantity, productId: resolved.product?.productId ?? null, variantId: resolved.product?.variantId ?? null, unitPriceCents: resolved.unitPriceCents, bundle: item.bundle ?? null })));
  const bundleSavingsCents = bundlePricing.savingsCents;
  const packGroups = bundlePricing.groups.filter((group) => group.complete);
  const packOf = new Map(packGroups.flatMap((group) => group.lineIds.map((id) => [id, group] as const)));
  const payableSubtotalCents = subtotalCents - bundleSavingsCents;
  // A single delivery option: whatever an old cart line says, new orders use (and pay for) it.
  const deliveryMethod = DELIVERY_METHOD;
  // Delivery = the delivery rate (free from the set amount) + the islands' extra charge, once per print
  // shop shipment (lib/shipping-surcharge.ts), from the shops of the lines priced above and the address.
  const baseShippingCents = await deliveryCents(deliveryMethod, payableSubtotalCents);
  const surcharges = shippingSurcharges(priced.map(({ resolved }) => checkoutLineProvider(resolved)), input);
  const shippingCents = baseShippingCents + surchargeTotalCents(surcharges);
  const requestedCode = normalizeDiscountCode(input.discountCode);
  const templateSlugs = priced.map(({ resolved }) => resolved.templateSlug).filter((slug): slug is string => Boolean(slug));
  const templates = await prisma.postcardTemplate.findMany({ where: { slug: { in: templateSlugs } } });
  const templateBySlug = Object.fromEntries(templates.map((template) => [template.slug, template]));
  const packName = (row: (typeof priced)[number]) => packOf.get(row.line.id)?.name;
  const lineName = (row: (typeof priced)[number]) => {
    const name = baseLineName(row);
    const pack = packName(row);
    return pack ? `Pack «${pack}» · ${name}` : name;
  };
  const baseLineName = (row: (typeof priced)[number]) => {
    const { resolved } = row;
    if (resolved.product) { const described = describeProductSelection(resolved.product); return `${described.name} · ${described.detail}`; }
    const name = resolved.productName || (resolved.templateSlug && templateBySlug[resolved.templateSlug]?.name) || "Producto personalizado";
    return `${name} · ${cardSizeText(row.item.card.size)}`;
  };
  const shippingAddress = { name: input.name.trim(), phone: input.phone.trim(), recipient: input.recipient.trim(), address: input.address.trim(), city: input.city.trim(), postalCode: input.postalCode.trim(), country: input.country, billingAddress: input.billingAddress?.trim() };
  // The discount is decided here, from the database, at the moment the order is written (inside a
  // transaction, so a code with a usage limit cannot be used past it by simultaneous checkouts).
  // An unknown, disabled, expired or used-up code stops the checkout with a clear message: it is
  // never silently dropped, and nothing the browser sends can set an amount.
  // What an order line keeps of the pack it was bought in (shown to the admin and in the order).
  const packMark = (row: (typeof priced)[number]) => {
    const group = packOf.get(row.line.id);
    return group && row.item.bundle ? { bundle: { id: group.bundleId, name: group.name, instance: group.instance, itemId: row.item.bundle.itemId, savingsCents: group.savingsCents } } : {};
  };
  const place = async (db: Prisma.TransactionClient | typeof prisma) => {
    const verdict = requestedCode ? await evaluateDiscount(db, requestedCode, { subtotalCents: payableSubtotalCents, shippingCents, customerId }) : null;
    if (verdict && !verdict.ok) throw new CatalogError(verdict.message, 400);
    const discount = verdict?.ok ? verdict.discount : null;
    // The pack saving and the code's discount are both taken off; order.discountCents is their sum.
    const codeDiscountCents = verdict?.ok ? verdict.discountCents : 0;
    const discountCents = bundleSavingsCents + codeDiscountCents;
    const totalCents = Math.max(0, subtotalCents + shippingCents - discountCents);
    const order = await db.order.create({
    data: {
      number: `CM-${Date.now()}-${randomUUID().slice(0, 8).toUpperCase()}`,
      checkoutIdempotencyKey: idempotencyKey,
      customerId,
      email: input.email.trim().toLowerCase(),
      subtotalCents,
      shippingCents,
      discountCents,
      totalCents,
      ...(customerId ? { cartLineIds: priced.map(({ line }) => line.id) as Prisma.InputJsonValue } : {}),
      shippingAddress,
      items: { create: priced.map((row) => {
        const { line, item, resolved } = row;
        const productLink = resolved.productId ? { productId: resolved.productId } : {};
        if (resolved.product) {
          const variantLink = resolved.product.kind === "CATALOG" && resolved.product.variantId ? { variantId: resolved.product.variantId } : {};
          return { ...productLink, ...variantLink, name: lineName(row), quantity: line.quantity, unitPriceCents: resolved.unitPriceCents, personalization: { product: resolved.product, delivery: deliveryMethod, ...packMark(row) } as Prisma.InputJsonValue };
        }
        const template = resolved.templateSlug ? templateBySlug[resolved.templateSlug] : null;
        return { ...productLink, ...(template ? { templateId: template.id } : {}), name: lineName(row), quantity: line.quantity, unitPriceCents: resolved.unitPriceCents, personalization: { templateSlug: item.card.templateId, card: item.card, cardSize: item.card.size, provider: CARD_PROVIDER, sku: resolved.cardSizeSku, delivery: deliveryMethod } as Prisma.InputJsonValue };
      }) },
      payments: { create: { amountCents: totalCents, currency: "eur", provider } },
      ...(discount ? { discountUsages: { create: { discountId: discount.id } } } : {}),
    },
    include: { payments: true },
    });
    return { order, discountCents, totalCents, discountCode: discount?.code ?? null };
  };
  let placed: Awaited<ReturnType<typeof place>>;
  try {
    placed = requestedCode ? await prisma.$transaction(place, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }) : await place(prisma);
  } catch (reason) {
    // Two checkouts raced for the same limited code and the database kept only one.
    if (reason instanceof Prisma.PrismaClientKnownRequestError && reason.code === "P2034") throw new CatalogError("No hemos podido aplicar el código de descuento. Inténtalo de nuevo.", 409);
    throw reason;
  }
  const { order, discountCents, totalCents, discountCode } = placed;
  // Only a customer who ticked the box is put on the marketing list; the order itself never depends on it.
  if (input.marketingConsent === true) {
    await recordMarketingConsent({ email: input.email, name: input.name, source: "checkout", orderNumber: order.number }).catch((reason) => {
      console.error("[marketing] could not record the consent from checkout", reason instanceof Error ? reason.message.slice(0, 200) : "unknown");
    });
  }
  const lines: CheckoutLine[] = priced.map((row) => ({ name: lineName(row), quantity: row.line.quantity, unitPriceCents: row.resolved.unitPriceCents }));
  return { order, lines, subtotalCents, baseShippingCents, surcharges, shippingCents, discountCents, bundleSavingsCents, bundleNames: Array.from(new Set(packGroups.map((group) => group.name))), discountCode, totalCents, deliveryMethod };
}

export async function markOrderFailed(orderId: string, status: "FAILED" | "CANCELLED", detail: string) {
  await prisma.$transaction([
    prisma.order.updateMany({ where: { id: orderId, status: "PENDING" }, data: { status: "CANCELLED" } }),
    prisma.payment.updateMany({ where: { orderId, status: "PENDING" }, data: { status, raw: { error: detail } } }),
  ]);
}

// Base URL for Stripe / PayPal return and cancel URLs (see lib/server/site-url.ts).
export function checkoutOrigin(requestOrigin: string) {
  return siteUrl(requestOrigin);
}
