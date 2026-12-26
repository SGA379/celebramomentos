import { z } from "zod";
import { CARD_SIZE_IDS } from "@/lib/data";
import { MAX_STORED_ZOOM } from "@/lib/photo-frame";
import { CARD_TEMPLATE_SLUGS, MAX_PRODUCT_PHOTOS, MAX_SELECTION_PHOTOS, POD_PROVIDERS, PRODUCT_KINDS } from "@/lib/products";

export const adminLoginSchema = z.object({ email: z.string().email(), password: z.string().min(8).max(200) });
export const adminPasswordChangeSchema = z.object({
  action: z.literal("change-password"),
  currentPassword: z.string().min(1).max(200),
  newPassword: z.string().min(12).max(200),
  confirmPassword: z.string().min(12).max(200),
}).refine((value) => value.newPassword === value.confirmPassword, { path: ["confirmPassword"], message: "Passwords do not match" });
export const adminProfileUpdateSchema = z.object({
  action: z.literal("update-profile"),
  currentPassword: z.string().min(1).max(200),
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(160),
});
export const customerRegisterSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.string().email().max(160),
  password: z.string().min(6).max(200),
});
export const customerLoginSchema = z.object({
  email: z.string().email().max(160),
  password: z.string().min(6).max(200),
});
export const passwordResetRequestSchema = z.object({ email: z.string().trim().email().max(160) });
export const passwordResetSchema = z.object({ token: z.string().min(20).max(2000), password: z.string().min(6).max(200) });
export const customerProfileSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  email: z.string().email().max(160).optional(),
  phone: z.string().min(7).max(40).optional().nullable(),
  password: z.string().min(6).max(200).optional(),
  currentPassword: z.string().min(1).max(200).optional(),
});
const pixelSizeSchema = z.object({ width: z.number().positive().max(100_000), height: z.number().positive().max(100_000) });
// How a photo sits in its calendar frame (lib/photo-frame.ts PhotoFrame).
const photoFrameSchema = z.object({
  fit: z.enum(["contain", "cover"]),
  zoom: z.number().min(1).max(MAX_STORED_ZOOM),
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  // What fills the frame around the photo; missing (older carts) means the default, "blur".
  background: z.enum(["blur", "plain"]).optional(),
  photo: pixelSizeSchema.nullable().default(null),
  frame: pixelSizeSchema.nullable().default(null),
});
export const cartLineSchema = z.object({
  id: z.string().min(1).max(80).optional(),
  quantity: z.number().int().min(1).max(99).default(1),
  // The promotional pack this line was added for (lib/bundles.ts). Only a reference: the server checks it against
  // the pack's definition and decides the saving.
  bundle: z.object({
    id: z.string().cuid(),
    itemId: z.string().cuid(),
    instance: z.string().regex(/^[A-Za-z0-9_-]{6,40}$/),
    name: z.string().max(120).nullable().optional(),
  }).nullable().optional(),
  productId: z.string().cuid().optional().nullable(),
  // Admin-created catalog products. Name, detail and price are display snapshots that the server recomputes.
  // Unknown keys (e.g. the retired sticker/envelope/packaging extras) are stripped by zod.
  product: z.object({
      kind: z.literal("CATALOG"),
      productKind: z.enum(["WALL_ART", "MAGNET", "PHONE_CASE", "MUG", "CALENDAR"]),
      productId: z.string().cuid(),
      variantId: z.string().cuid().nullable(),
      options: z.record(z.string().max(40), z.string().max(160)).refine((value) => Object.keys(value).length <= 20, "Too many options"),
      // Up to 12 photos, plus the calendar front cover (photos[12]).
      photos: z.array(z.string().nullable()).max(MAX_SELECTION_PHOTOS),
      name: z.string().max(200),
      detail: z.string().max(400),
      image: z.string().max(2000).nullable(),
      // Picture of the finished design for the cart and order pages (display only, never print artwork).
      // By the time a cart line reaches the server it has been uploaded, so only https URLs are kept.
      preview: z.string().max(2000).regex(/^https:\/\//).nullable().optional(),
      crop: z.object({ zoom: z.number().min(1).max(4), x: z.number().min(0).max(1), y: z.number().min(0).max(1) }).nullable().optional(),
      mugCrops: z.object({
        front: z.object({ zoom: z.number().min(1).max(4), x: z.number().min(0).max(1), y: z.number().min(0).max(1) }),
        back: z.object({ zoom: z.number().min(1).max(4), x: z.number().min(0).max(1), y: z.number().min(0).max(1) }),
      }).nullable().optional(),
      // Calendars and phone cases: position and zoom of each photo, in the order of `photos` (lib/photo-frame.ts).
      photoFrames: z.array(photoFrameSchema.nullable()).max(MAX_SELECTION_PHOTOS).optional(),
      priceCents: z.number().int().nonnegative(),
      // Phone cases: the Printeers phone model and photo framing (checked again on the server).
      printeers: z.object({
        productReference: z.string().regex(/^[A-Za-z0-9_-]{3,80}$/),
        crop: z.object({ zoom: z.number().min(1).max(4), x: z.number().min(0).max(1), y: z.number().min(0).max(1) }),
      }).nullable().optional(),
      // Confirmed in the studio: "I understand my photo may print less sharp".
      qualityAccepted: z.boolean().optional(),
  }).optional().nullable(),
  productPriceCents: z.number().int().nonnegative().optional().nullable(),
  productName: z.string().max(200).optional().nullable(),
  card: z.object({
    categoryId: z.string(),
    templateId: z.string().min(1).max(100),
    frameId: z.string().nullable(),
    message: z.string().max(4000),
    frontHeadline: z.string().max(4000),
    frontSubheadline: z.string().max(4000),
    insideLeftText: z.string().max(8000),
    insideRightText: z.string().max(8000),
    backText: z.string().max(4000),
    emoji: z.string().max(32),
    emojiTone: z.string(),
    emojiSize: z.number(),
    emojiPosition: z.record(z.unknown()),
    emojiElements: z.array(z.unknown()),
    photoDataUrl: z.string().nullable(),
    photoDataUrls: z.array(z.string().nullable()),
    photoZoom: z.number(),
    photoPosition: z.string(),
    size: z.enum(CARD_SIZE_IDS),
    delivery: z.enum(["standard", "express"]),
    recipientMode: z.enum(["recipient", "customer"]),
    magazineDate: z.string().optional(),
    magazineCategory: z.string().optional(),
    magazineBadge: z.string().optional(),
    magazineHeadlineTag: z.string().optional(),
    magazineFooter: z.string().optional(),
    frontTextScale: z.number().min(0.5).max(2.5).optional(),
    frontTextAlign: z.enum(["left", "center", "right"]).optional(),
    frontTextPosition: z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1), w: z.number().min(20).max(100) }).nullable().optional(),
    // Card pages rendered in the browser at checkout. Only references to uploads; the
    // server checks each one against its own upload records before using it.
    design: z.object({
      panels: z.array(z.object({ side: z.enum(["front", "inside-left", "inside-right", "back"]), url: z.string().url().max(2000).startsWith("https://"), width: z.number().int().positive().max(20000), height: z.number().int().positive().max(20000) })).max(4),
    }).optional(),
  }),
});
export const cartSyncSchema = z.object({ items: z.array(cartLineSchema).max(100) });
export const cartQuantitySchema = z.object({ id: z.string().min(1), quantity: z.number().int().min(1).max(99) });
export const contactSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.string().email().max(160),
  subject: z.string().trim().min(3).max(200),
  message: z.string().trim().min(10).max(600),
});
// Contact, delivery and payment details given at checkout (signed-in and guest). Values are trimmed first,
// so a field of spaces counts as empty.
const checkoutDetails = {
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(160),
  phone: z.string().trim().min(7).max(40),
  recipient: z.string().trim().min(2).max(120),
  address: z.string().trim().min(5).max(300),
  city: z.string().trim().min(2).max(120),
  postalCode: z.string().trim().min(4).max(20),
  country: z.enum(["ES", "PT"]),
  billingAddress: z.string().trim().max(300).optional(),
  payment: z.enum(["card", "paypal"]),
  discountCode: z.string().max(40).optional(),
  // The customer ticked "I want promotional emails" (an optional box, unticked by default). Kept apart from
  // the order: lib/server/marketing.ts. Absent or false means no consent is recorded.
  marketingConsent: z.boolean().optional(),
};
export const customerCheckoutSchema = z.object({
  ...checkoutDetails,
  cartLineIds: z.array(z.string().cuid()).max(100).optional(),
});
// A guest has no server-side cart: the lines come with the request, validated like every cart line, and the
// server prices each one again from the database (lib/server/checkout.ts). Nothing the browser sends sets a price.
export const guestCheckoutSchema = z.object({
  ...checkoutDetails,
  items: z.array(cartLineSchema).min(1).max(50),
});
export const adminMessageReplySchema = z.object({ text: z.string().trim().min(1).max(2000) });
export const productVariantSchema = z.object({
  id: z.string().cuid().optional(),
  name: z.string().trim().min(1).max(80),
  priceCents: z.number().int().nonnegative(),
  // Photos the customer uploads for this size (e.g. 3 for a pack of 3 magnets).
  photoCount: z.number().int().min(1).max(MAX_PRODUCT_PHOTOS).nullable().optional(),
  // Print shop SKU and provider for fulfilment.
  podSku: z.string().trim().max(120).nullable().optional(),
  provider: z.enum(POD_PROVIDERS).nullable().optional(),
});
export const productOptionSchema = z.object({
  name: z.string().trim().min(1).max(60),
  // Long lists such as phone models (used by phone case products not linked to Printeers yet) run past 100 choices.
  choices: z.array(z.string().trim().min(1).max(80)).min(1).max(200),
  required: z.boolean().optional(),
});
export const productSchema = z.object({
  slug: z.string().min(2).max(100).regex(/^[a-z0-9-]+$/),
  name: z.string().trim().min(2).max(160),
  description: z.string().max(5000).optional().nullable(),
  kind: z.enum(PRODUCT_KINDS),
  basePriceCents: z.number().int().nonnegative(),
  categoryId: z.string().cuid().optional().nullable(),
  active: z.boolean().optional(),
  featured: z.boolean().optional(),
  imageAssetId: z.string().cuid().nullable().optional(),
  metadata: z.object({
    // Cards only: which of the three Card templates the product opens in.
    templateSlug: z.enum(CARD_TEMPLATE_SLUGS).optional(),
    // Non-card products: how many customer photos the product needs.
    photoCount: z.number().int().min(1).max(MAX_PRODUCT_PHOTOS).optional(),
    // Print shop that fulfils the product (Prodigi, Printful, Gelato, Printeers).
    provider: z.enum(POD_PROVIDERS).optional(),
    // Phone cases: the Printeers product group per environment (references differ between them).
    printeers: z.object({ test: z.string().regex(/^[A-Za-z0-9_-]{3,80}$/).nullable().optional(), live: z.string().regex(/^[A-Za-z0-9_-]{3,80}$/).nullable().optional() }).strict().nullable().optional(),
    // Non-card products: the print shop's recommended file for customer photos.
    printFile: z.object({
      width: z.number().int().min(1).max(20000),
      height: z.number().int().min(1).max(20000),
      transparentPng: z.boolean().optional(),
    }).strict().nullable().optional(),
  }).strict().optional().nullable(),
  variants: z.array(productVariantSchema).max(30).optional(),
  options: z.array(productOptionSchema).max(10).optional(),
});
export const templateSchema = z.object({
  slug: z.string().min(2).max(100).regex(/^[a-z0-9-]+$/),
  name: z.string().trim().min(2).max(160),
  type: z.string().min(2).max(40),
  description: z.string().max(5000).nullable().optional(),
  imageCount: z.number().int().min(0).max(20),
  priceCents: z.number().int().nonnegative(),
  active: z.boolean().optional(),
  metadata: z.record(z.unknown()).nullable().optional(),
});
// Cover image of a template: an asset already uploaded through /api/uploads.
export const templateImageSchema = z.object({ templateId: z.string().cuid(), assetId: z.string().cuid(), alt: z.string().trim().max(300).nullable().optional() });
export const settingSchema = z.object({ key: z.string().trim().min(1).max(120), value: z.string().max(5000), isSecret: z.boolean().optional() });
// Admin discount codes. A code is either a percentage or a fixed amount, never both.
const discountFields = {
  code: z.string().trim().min(3, "The code needs at least 3 characters").max(40, "The code can have at most 40 characters").regex(/^[a-zA-Z0-9_-]+$/, "Use only letters, numbers, - and _ in the code (no spaces)"),
  percentage: z.number().int("A percentage must be a whole number").min(1, "A percentage must be at least 1").max(100, "A percentage cannot be more than 100").nullable().optional(),
  amountCents: z.number().int("Use at most 2 decimals").positive("A fixed amount must be more than 0").max(10_000_000, "The amount is too large").nullable().optional(),
  minOrderCents: z.number().int().nonnegative("The minimum order cannot be negative").max(10_000_000).nullable().optional(),
  maxUses: z.number().int("The usage limit must be a whole number").positive("The usage limit must be at least 1").max(1_000_000).nullable().optional(),
  expiresAt: z.string().datetime("The expiry date is not valid").nullable().optional(),
  active: z.boolean().optional(),
};
export const discountSchema = z.object(discountFields).strict().refine((data) => Boolean(data.percentage) !== Boolean(data.amountCents), { message: "Choose a percentage or a fixed amount" });
export const discountUpdateSchema = z.object({ ...discountFields, code: discountFields.code.optional() }).strict().refine((data) => !(data.percentage && data.amountCents), { message: "Choose a percentage or a fixed amount, not both" });
export const checkoutSchema = z.object({
  email: z.string().email(),
  currency: z.string().length(3).default("eur"),
  shippingAddress: z.object({ name: z.string().min(2), phone: z.string().min(7), address: z.string().min(5), city: z.string().min(2), postalCode: z.string().min(4), country: z.enum(["ES", "PT"]) }),
  items: z.array(z.object({ productId: z.string().cuid().optional(), variantId: z.string().cuid().optional(), templateId: z.string().cuid().optional(), quantity: z.number().int().min(1).max(99), personalization: z.record(z.unknown()).optional() })).min(1),
  shippingMethodId: z.string().cuid().optional(),
  discountCode: z.string().max(40).optional(),
});
// PDFs are accepted only as admin print files (PRINT_FILE), checked in /api/uploads.
export const uploadSchema = z.object({ fileName: z.string().min(1).max(255), mimeType: z.enum(["image/jpeg", "image/png", "image/webp", "application/pdf"]), sizeBytes: z.number().int().positive().max(10 * 1024 * 1024), kind: z.enum(["PRODUCT_IMAGE", "TEMPLATE_IMAGE", "CUSTOMER_UPLOAD", "BANNER", "OTHER", "PRINT_FILE"]) });
const deliveryRateSchema = z.object({ priceCents: z.number().int().min(0).max(100_000), freeFromCents: z.number().int().min(0).max(10_000_000).nullable() });
export const deliveryRatesSchema = z.object({ standard: deliveryRateSchema, express: deliveryRateSchema });
