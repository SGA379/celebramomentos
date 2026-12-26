// Print-on-demand fulfilment: turns a paid order into one PodFulfillment per print
// shop, sends it, and keeps its status and tracking in sync. Server only.
//
// Safety rules enforced here:
// - Fulfilments are created only for orders whose payment the server verified (order
//   PAID+ with a SUCCEEDED payment); nothing coming from the browser is trusted.
// - (orderId, provider) is unique and the READY/FAILED → SUBMITTING update is
//   conditional, so an order is never sent twice even if several triggers race.
// - A submission whose outcome is unknown is first looked up at the shop by reference
//   (Prodigi idempotencyKey, Printful external_id, Printeers customIdentifier, Gelato search).
// - Failures never lose the order: it stays FAILED with the error and is retried.
import { Prisma, type OrderItem, type PodFulfillment, type PodProvider } from "@prisma/client";
import { waitUntil } from "@vercel/functions";
import { normalizeCrop, normalizeMugCrops, type ImageCrop } from "@/lib/crop";
import { normalizePhotoFrame, normalizePlacement, placePhoto, sameShape, type PhotoFrame, type PhotoPlacement } from "@/lib/photo-frame";
import { CALENDAR_COVER_INDEX, MAX_SELECTION_PHOTOS, POD_PROVIDERS, podProviderFor, variantAttributes } from "@/lib/products";
import { storedImageSize } from "@/lib/server/image-size";
import { prisma } from "@/lib/server/prisma";
import { CARD_SIZES } from "@/lib/data";
import type { CardDesignSide } from "@/lib/store";
import { STORED_STATUS, printStage } from "@/lib/order-progress";
import { podProviderLabel } from "@/lib/products";
import { checkPhotoResolution, checkPrintFileSize, isCloudinaryUrl, mugFileUrl, printFileUrl, type PhotoFit, type PrintSpec } from "./artwork";
import { mapOrderItem, wallArtPosterPaper } from "./catalog";
import { podAutoSubmit, podEnvironmentProblem, podMode } from "./config";
import { paymentEnvironmentFor, recordedPaymentEnvironment } from "@/lib/server/payment-environment";
import { PodApiError, redact } from "./http";
import { checkCalendarFile, pdfDeliverable, renderCalendarFile, renderCompositeFile, renderPrintFile, uploadedFiles, type UploadedFile } from "./print-files";
import { boxPixels, calendarLayout, CALENDAR_PDF_VERSION, monthName, type CalendarLanguage } from "./calendar-pdf";
import { podAdapter } from "./providers";
import { isDryRunOrder } from "./provider-guard";
import { mergeEvents, mergeManual, mergeTracking, readTracking, resolveItems, trackingDates, withStatusChange, type ManualSubmission, type TrackingInfo } from "./tracking";
import { GELATO_GONE_STATUS } from "./providers/gelato";
import type { PodFulfillmentStatus, PodIssue, PodMode, ProviderOrderState, Recipient, SubmissionLine } from "./types";

const PAID_ORDER = ["PAID", "PROCESSING", "SHIPPED", "DELIVERED"] as const;
const SHORT: Partial<Record<PodProvider, string>> = { PRODIGI: "PRD", GELATO: "GEL", PRINTFUL: "PF", PRINTEERS: "PRT" };
const MAX_AUTO_ATTEMPTS = 6;
// Orders paid before print-on-demand went live were handled by hand; never send them automatically.
export const POD_ENABLED_SINCE = new Date("2026-11-01T00:00:00Z");

// One print file slot of an order item (stored in OrderItem.podArtwork).
// - url / source: the file sent to the shop. "design" = rendered by the site from the
//   customer's design at the required size; "admin" = attached by an admin;
//   "customer" = link to the customer's photo (older orders, or rendering failed).
// - width / height / format: what the shop requires; verified: the file's real pixel size.
// - original: the customer's original upload; references: the customer's card pages.
export type DesignReference = { label: string; side?: string; url: string; width?: number; height?: number };
// kind: how the file is made — "photo" / "pages" / "calendar" automatically by the site, "admin" attached by
// hand (only products with no automatic file). Missing on slots saved before it existed.
// signature: what a generated file was made from besides the photo in `original` (calendar: year, language, size,
// photos; mug: both photos and their framing; phone case: where the photo was placed), to reuse it.
// adjusted (phone cases): the photo and placement an admin made the attached file from (placePrintPhoto), to open it
// again. The customer's own photo and design stay as they were ordered.
// file (calendar PDFs): the generated file's size and MD5 (checked against what is delivered) and the photo
// resolution and JPEG quality it was saved with.
export type ArtworkSlot = { unit: number; productRef: string | null; area: string; url: string | null; source: "design" | "customer" | "admin" | null; kind?: "photo" | "pages" | "admin" | "calendar"; description?: string; width?: number; height?: number; format?: "jpg" | "png" | "pdf"; fit?: PhotoFit; original?: string | null; verified?: { width: number; height: number } | null; references?: DesignReference[]; signature?: string; adjusted?: { photo: string; placement: PhotoPlacement }; pages?: number; file?: { bytes: number; md5: string; dpi: number; quality: number; maxBytes: number } };

const asObject = (value: unknown) => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const asString = (value: unknown) => (typeof value === "string" ? value : null);
export const readArtwork = (value: Prisma.JsonValue | null) => (Array.isArray(value) ? (value as unknown as ArtworkSlot[]) : []);
export const readIssues = (value: Prisma.JsonValue | null) => (Array.isArray(value) ? (value as unknown as PodIssue[]) : []);

function backoff(attempts: number) {
  return new Date(Date.now() + Math.min(5 * 60_000 * 2 ** Math.max(0, attempts - 1), 24 * 3_600_000));
}

export function logPod(message: string, details: Record<string, unknown>) {
  console.error(`[pod] ${message}`, redact(details));
}

// ── Live / test separation ───────────────────────────────────────────────────
// Local development (test payments, POD_ORDER_MODE=draft) and production (live payments, live) share one
// database. Rules, so a test order can never become a real, paid print order (and a live one is never touched
// from a test environment):
// - every print order keeps the mode it was created in (fulfillment.mode); it is only sent, resent or
//   confirmed by a site running in that same mode, and sending never changes it. The one exception is an
//   admin of the live site taking over a test (draft) print order of a live payment (takeOverFulfillment);
// - new print orders are only created for an order paid in the site's own payment environment
//   (Payment.raw.environment, recorded from Stripe's livemode / the PayPal API used; see
//   lib/server/payment-environment.ts). Unknown counts as not paid;
// - payments recorded before the environment was stored (2026-11-28) are accepted only for print orders that
//   already exist in the site's mode (they were created by the environment that took the payment);
// - the cron and the background syncs only look at print orders of the site's mode.

// How an order's payment relates to an environment: "verified" (a succeeded payment recorded in it),
// "legacy" (succeeded, recorded before environments were stored), "other" (only payments of the other
// environment) or "unpaid".
export type OrderPaymentState = "verified" | "legacy" | "other" | "unpaid";
export function orderPaymentState(order: { status: string; payments: { status: string; raw: Prisma.JsonValue | null }[] } | null, mode: PodMode): OrderPaymentState {
  if (!order || !(PAID_ORDER as readonly string[]).includes(order.status)) return "unpaid";
  const succeeded = order.payments.filter((payment) => payment.status === "SUCCEEDED");
  if (!succeeded.length) return "unpaid";
  const environments = succeeded.map((payment) => recordedPaymentEnvironment(payment.raw));
  if (environments.includes(paymentEnvironmentFor(mode))) return "verified";
  if (environments.some((environment) => environment !== null)) return "other";
  return "legacy";
}

async function paymentState(orderId: string, mode: PodMode) {
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: { status: true, payments: { where: { status: "SUCCEEDED" }, select: { status: true, raw: true } } } });
  return orderPaymentState(order, mode);
}

// Why a print order may not be sent (or resent) by this site, or null. `mode` is the print order's own mode.
async function sendRefusal(orderId: string, mode: PodMode): Promise<string | null> {
  const site = podMode();
  if (mode !== site) return `This is a ${mode === "live" ? "live" : "test (draft)"} print order and this site runs in ${site === "live" ? "live" : "test (draft)"} mode: it can only be sent from a ${mode === "live" ? "live" : "test"} environment`;
  const state = await paymentState(orderId, mode);
  if (state === "unpaid") return "The order payment is not verified";
  if (state === "other") return `The order was paid in the ${site === "live" ? "test" : "live"} payment environment: it is never sent as a ${site === "live" ? "live" : "test"} print order`;
  return null;
}

// ── Preparing an order ───────────────────────────────────────────────────────

type ItemPlan = { item: OrderItem; provider: PodProvider; productRef: string | null; artwork: ArtworkSlot[]; issues: PodIssue[] };

// `fixedProvider`: an item that already has a print order keeps that order's shop when it is
// planned again (an item kept from a print shop that is no longer used is not re-routed).
export async function planItem(item: OrderItem, previous: ArtworkSlot[], fixedProvider?: PodProvider): Promise<ItemPlan> {
  const personalization = asObject(item.personalization);
  const product = asObject(personalization.product);
  const isCatalog = product.kind === "CATALOG";
  const kind = isCatalog ? String(product.productKind || "") : "POSTCARD";
  const declared = isCatalog ? product.provider : personalization.provider;
  const provider: PodProvider = fixedProvider ?? podProviderFor(kind, declared);
  const variant = item.variantId ? await prisma.productVariant.findUnique({ where: { id: item.variantId }, select: { name: true, attributes: true } }) : null;
  const podSku = asString(product.sku) || (variant ? variantAttributes(variant.attributes).podSku : null);
  const photos = (Array.isArray(product.photos) ? product.photos : []).map((photo) => (typeof photo === "string" && /^https:\/\//.test(photo) ? photo : null));
  const options = Object.fromEntries(Object.entries(asObject(product.options)).filter(([, value]) => typeof value === "string")) as Record<string, string>;
  // Phone cases: how the customer placed the photo. Cases designed before it could be shown whole have only a crop.
  const caseFrame = kind === "PHONE_CASE" && Array.isArray(product.photoFrames) && product.photoFrames[0] ? normalizePhotoFrame(asObject(product.photoFrames[0]) as Partial<PhotoFrame>) : null;
  const mapping = mapOrderItem({
    kind,
    provider,
    productName: asString(product.name) || item.name,
    variantName: variant?.name || null,
    podSku,
    options,
    photoCount: photos.filter(Boolean).length,
    cardSize: asString(personalization.cardSize),
    cardSku: asString(personalization.sku),
    printeers: printeersSelection(product.printeers, caseFrame),
    crop: kind === "MUG" ? normalizeCrop(product.crop as Partial<ImageCrop>) : null,
    mugCrops: kind === "MUG" && product.mugCrops ? normalizeMugCrops(product.mugCrops as { front?: Partial<ImageCrop>; back?: Partial<ImageCrop> }, product.crop as Partial<ImageCrop>) : null,
    // Planned again (e.g. resent): a poster keeps the paper it was first sent with.
    posterPaper: kind === "WALL_ART" ? wallArtPosterPaper(item.podProductRef) : undefined,
  });
  const issues = [...mapping.issues];
  const artwork: ArtworkSlot[] = [];
  const card = asObject(personalization.card);
  const designPanels = (Array.isArray(asObject(card.design).panels) ? asObject(card.design).panels as unknown[] : []).map(asObject);
  // Real pixel sizes of the customer's uploads, attached files and card pages, from our upload records.
  const files = await uploadedFiles([...photos, ...previous.map((slot) => slot.url), ...designPanels.map((panel) => asString(panel.url))]);
  const sizeOf = (url: string | null | undefined) => { const file = url ? files.get(url) : undefined; return file && file.width && file.height && file.mimeType !== "application/pdf" ? { width: file.width, height: file.height } : null; };
  // Files an admin uploaded before their size was recorded are measured now: without a size they could never be sent.
  const attachedSize = async (url: string) => sizeOf(url) ?? (isCloudinaryUrl(url) && !/\.pdf($|\?)/i.test(url) ? await storedImageSize(url).catch(() => null) : null);
  // Pages an admin rendered later are kept; otherwise the ones saved at checkout are used.
  const savedPages = previous.find((slot) => slot.references?.length)?.references;
  const cardPages = kind === "POSTCARD" ? savedPages ?? cardDesignPages(designPanels, asString(card.size), files, issues) : [];

  await Promise.all(mapping.units.map(async (unit, unitIndex) => {
    const prefix = unit.label ? `${unit.label}: ` : "";
    for (const spec of unit.specs as PrintSpec[]) {
      const before = previous.find((slot) => slot.unit === unitIndex && slot.area === spec.area);
      const attached = before?.source === "admin" && before.url ? before : null;
      const required = spec.kind === "photo" ? (spec.width ? { width: spec.width, height: spec.height } : {}) : spec.kind !== "calendar" && spec.width && spec.height ? { width: spec.width, height: spec.height } : {};
      if (spec.kind === "mug") {
        if (attached) {
          const verified = await attachedSize(attached.url!);
          artwork.push({ kind: "photo", ...attached, productRef: unit.productRef, area: spec.area, width: spec.width, height: spec.height, format: spec.format, original: null, verified });
          const problem = checkPrintFileSize({ width: spec.width, height: spec.height }, verified, `${prefix}Attached mug print file`);
          if (problem) issues.push(problem);
          continue;
        }
        const front = photos[spec.photoIndex];
        const back = photos[spec.backPhotoIndex];
        // Kept in `signature`: slots saved before 26 December 2026 have it in `original` and hold a file whose back
        // photo was not cropped (lib/pod/artwork.ts layerOver), so a file not sent yet is made again.
        const signature = `${front || ""}|${back || ""}|${JSON.stringify(spec.crop)}|${JSON.stringify(spec.backCrop)}`;
        if (!front || !back) {
          issues.push({ code: "missing_photos", severity: "blocker", message: `${prefix}Both front and back mug photos are required` });
          artwork.push({ kind: "photo", unit: unitIndex, productRef: unit.productRef, area: spec.area, url: null, source: null, width: spec.width, height: spec.height, format: spec.format, signature });
          continue;
        }
        const frontSize = sizeOf(front);
        const backSize = sizeOf(back);
        const halfSpec = { area: spec.area, kind: "photo" as const, photoIndex: 0, fit: "fill" as const, width: Math.floor(spec.width / 2), height: spec.height, format: spec.format, crop: spec.crop };
        const backHalfSpec = { ...halfSpec, crop: spec.backCrop };
        const frontWarning = checkPhotoResolution(halfSpec, frontSize, { accepted: product.qualityAccepted === true });
        const backWarning = checkPhotoResolution(backHalfSpec, backSize, { accepted: product.qualityAccepted === true });
        if (frontWarning) issues.push({ ...frontWarning, message: `${prefix}Front photo: ${frontWarning.message}` });
        if (backWarning) issues.push({ ...backWarning, message: `${prefix}Back photo: ${backWarning.message}` });
        const reusable = before?.source === "design" && before.url && before.verified && before.signature === signature && before.width === spec.width && before.height === spec.height && before.format === spec.format ? { url: before.url, ...before.verified } : null;
        let stored = reusable;
        let failure: string | null = null;
        if (!stored) {
          if (!isCloudinaryUrl(front) || !isCloudinaryUrl(back) || !files.has(front) || !files.has(back)) failure = "the front and back photos are not uploads from this shop";
          else {
            const url = mugFileUrl(front, back, spec, frontSize, backSize);
            if (!url) failure = "the front and back photos could not be composed";
            else stored = await renderPrintFile({ orderId: item.orderId, itemId: item.id, unit: unitIndex, area: spec.area, sourceUrl: front, sourceUrl2: back, sourceSize: frontSize, sourceSize2: backSize, spec, composedUrl: url }).catch((reason) => { failure = reason instanceof Error ? reason.message : "unknown error"; return null; });
          }
        }
        if (stored) {
          const verified = { width: stored.width, height: stored.height };
          artwork.push({ kind: "photo", unit: unitIndex, productRef: unit.productRef, area: spec.area, url: stored.url, source: "design", width: spec.width, height: spec.height, format: spec.format, signature, verified });
          const problem = checkPrintFileSize({ width: spec.width, height: spec.height }, verified, `${prefix}Mug print file`);
          if (problem) issues.push(problem);
          continue;
        }
        logPod("mug print file not rendered", { itemId: item.id, unit: unitIndex, area: spec.area, failure });
        artwork.push({ kind: "photo", unit: unitIndex, productRef: unit.productRef, area: spec.area, url: mugFileUrl(front, back, spec, frontSize, backSize), source: "customer", width: spec.width, height: spec.height, format: spec.format, signature, verified: null });
        issues.push({ code: "print_file_unverified", severity: "warning", message: `${prefix}The front/back mug print file could not be saved (${failure}); retry it before sending` });
        continue;
      }
      if (spec.kind === "pages") {
        // Greeting cards: the print file is composed automatically from the 4 pages the customer's
        // browser rendered at checkout (the customer's real design), in the SKU's page order and at its
        // exact print size. A file composed earlier from the same pages at the same size is reused,
        // so retries never create it again.
        const required = { width: spec.width, height: spec.height };
        const bySide = new Map(cardPages.map((page) => [page.side, page]));
        const ordered = spec.pages.map((side) => bySide.get(side) ?? null);
        const references = cardPages;
        const missing = spec.pages.filter((_, index) => !ordered[index]);
        if (missing.length) {
          artwork.push({ kind: "pages", unit: unitIndex, productRef: unit.productRef, area: spec.area, url: null, source: null, description: spec.description, ...required, format: spec.format, ...(references.length ? { references } : {}) });
          issues.push({ code: "design_missing", severity: "blocker", message: `${prefix}The customer's card pages were not saved at checkout (missing: ${missing.join(", ")}). Create them once with “Create card pages from saved design”; the print file is then made and sent automatically` });
          continue;
        }
        const pageUrls = ordered.map((page) => page!.url);
        const signature = pageUrls.join(" ");
        const reusable = before?.source === "design" && before.url && before.verified && before.original === signature && before.width === spec.width && before.height === spec.height ? { url: before.url, ...before.verified } : null;
        let failure: string | null = null;
        const stored = reusable ?? await renderCompositeFile({ orderId: item.orderId, itemId: item.id, unit: unitIndex, pageUrls, spec }).catch((reason) => { failure = reason instanceof Error ? reason.message : "unknown error"; return null; });
        if (!stored) {
          logPod("card print file not composed", { itemId: item.id, failure });
          artwork.push({ kind: "pages", unit: unitIndex, productRef: unit.productRef, area: spec.area, url: null, source: null, description: spec.description, ...required, format: spec.format, references });
          issues.push({ code: "print_file_render_failed", severity: "blocker", message: `${prefix}The card print file could not be made yet (${failure}); it is retried automatically` });
          continue;
        }
        const verified = { width: stored.width, height: stored.height };
        artwork.push({ kind: "pages", unit: unitIndex, productRef: unit.productRef, area: spec.area, url: stored.url, source: "design", description: spec.description, ...required, format: spec.format, original: signature, verified, references });
        // Never sent unless it is exactly the size the print shop requires.
        const problem = checkPrintFileSize(required, verified, `${prefix}Card print file`);
        if (problem) issues.push(problem);
        continue;
      }
      if (spec.kind === "calendar") {
        // Wall calendars: the 14-page PDF is made from the customer's month photos (only uploads from this
        // site). It is made once and reused while the photos, year, language and size stay the same. A file
        // an admin attached instead is kept.
        if (attached) {
          artwork.push({ kind: "calendar", unit: unitIndex, productRef: unit.productRef, area: spec.area, url: attached.url, source: "admin", description: spec.description, format: "pdf", verified: null });
          const reachable = await pdfDeliverable(attached.url!);
          if (!reachable.ok) { issues.push({ code: "print_file_unreachable", severity: "blocker", message: `${prefix}The print shop could not download the attached calendar file: ${reachable.reason}` }); continue; }
          // Held to the same page count, size, bleed and fonts as a generated file, before it can be sent.
          const { refused, notes } = await checkCalendarFile(attached.url!, { width: spec.widthMm, height: spec.heightMm });
          if (refused.length) issues.push({ code: "print_file_invalid", severity: "blocker", message: `${prefix}The attached calendar file would be refused by the print shop: ${refused.slice(0, 3).join(" · ")}` });
          if (notes.length) issues.push({ code: "print_file_notes", severity: "info", message: `${prefix}Attached calendar file: ${notes.slice(0, 3).join(" · ")}` });
          continue;
        }
        const monthPhotos = Array.from({ length: 12 }, (_, month) => { const url = photos[month]; return url && isCloudinaryUrl(url) && files.has(url) ? url : null; });
        // The customer's own front cover (photos[CALENDAR_COVER_INDEX]); without it the cover uses the first month photo.
        const coverUrl = photos[CALENDAR_COVER_INDEX];
        const cover = coverUrl && isCloudinaryUrl(coverUrl) && files.has(coverUrl) ? coverUrl : null;
        // How the customer placed each photo (same order as the photos, cover last). Calendars designed before
        // photos could be placed have none: every photo is then shown whole.
        const savedFrames = Array.isArray(product.photoFrames) ? product.photoFrames : [];
        const frames = Array.from({ length: MAX_SELECTION_PHOTOS }, (_, index) => (savedFrames[index] && typeof savedFrames[index] === "object" ? normalizePhotoFrame(savedFrames[index] as Partial<PhotoFrame>) : null));
        const placed = frames.flatMap((frame, index) => (frame ? [`${index}:${frame.fit},${frame.zoom},${frame.x},${frame.y},${frame.background}`] : []));
        // The studio shows next year's calendar (CalendarStudio); the order's date stands for the day it was designed.
        const year = item.createdAt.getFullYear() + 1;
        const language = await calendarLanguage(item.orderId);
        // The generator version is part of the signature: a PDF made by an older generator (e.g. the ones Gelato's
        // preflight could not process) is made again instead of being reused.
        const signature = [year, language, `${spec.widthMm}x${spec.heightMm}`, ...monthPhotos.map((url) => url || "-"), ...(cover ? [`cover:${cover}`] : []), ...(placed.length ? [`frames:${placed.join(";")}`] : []), `pdf:v${CALENDAR_PDF_VERSION}`].join("|");
        const pageMm = { width: spec.widthMm, height: spec.heightMm };
        const base = { kind: "calendar" as const, unit: unitIndex, productRef: unit.productRef, area: spec.area, description: spec.description, format: "pdf" as const };
        if (!monthPhotos.some(Boolean)) {
          artwork.push({ ...base, url: null, source: null });
          issues.push({ code: "missing_photos", severity: "blocker", message: `${prefix}The calendar has no photo that was uploaded to this site` });
          continue;
        }
        const reusable = before?.kind === "calendar" && before.source === "design" && before.url && before.signature === signature ? before : null;
        let failure: string | null = null;
        const made = reusable ? null : await renderCalendarFile({ orderId: item.orderId, itemId: item.id, unit: unitIndex, area: spec.area, photos: monthPhotos, cover, placements: frames, sizes: Object.fromEntries([...monthPhotos, cover].flatMap((photo) => (photo ? [[photo, sizeOf(photo)]] : []))), year, language, pageMm }).catch((reason) => { failure = reason instanceof Error ? reason.message : "unknown error"; return null; });
        const url = reusable?.url ?? made?.url ?? null;
        // Kept on the slot so every later check verifies the stored file and the note below survives reuse.
        const file = made ? { bytes: made.bytes, md5: made.md5, dpi: made.dpi, quality: made.quality, maxBytes: made.maxBytes } : reusable?.file ?? null;
        if (!url) {
          logPod("calendar print file not made", { itemId: item.id, failure });
          artwork.push({ ...base, url: null, source: null });
          issues.push({ code: "print_file_render_failed", severity: "blocker", message: `${prefix}The calendar PDF could not be made yet (${failure}); it is retried automatically` });
          continue;
        }
        artwork.push({ ...base, url, source: "design", signature, pages: 14, verified: null, ...(file ? { file } : {}) });
        // Never send a link the print shop cannot open, nor a stored file that is not the one made and checked.
        const reachable = await pdfDeliverable(url, file);
        if (!reachable.ok) issues.push({ code: "print_file_unreachable", severity: "blocker", message: `${prefix}The calendar PDF was made, but the print shop could not download it${reachable.corrupt ? " intact" : ""}: ${reachable.reason}` });
        // Photos are stepped down only to fit the file storage's upload limit; the admin is told, never silently.
        if (file && (file.dpi < 300 || file.quality < 75)) issues.push({ code: "calendar_photos_reduced", severity: "info", message: `${prefix}To stay within the ${Math.round(file.maxBytes / 1_048_576)} MB upload limit of the file storage, the calendar photos were saved at ${file.dpi} dpi, JPEG quality ${file.quality} (within Gelato's 150–300 dpi). A larger storage plan avoids this` });
        // A calendar is sold with a photo for every month: one that is missing here was lost on the way (the
        // upload record is gone, or the link is not from this site), so the order waits for an admin.
        const empty = monthPhotos.map((photo, month) => (photo ? null : monthName(language, month))).filter(Boolean);
        if (empty.length) issues.push({ code: "calendar_months_without_photo", severity: "warning", message: `${prefix}${12 - empty.length} of 12 months have a photo; ${empty.join(", ")} would get a page with the month name instead. Check with the customer before sending` });
        const layout = calendarLayout(pageMm);
        const slots = [...(cover ? [{ name: "cover", photo: cover, box: boxPixels(layout.cover), frame: frames[CALENDAR_COVER_INDEX] }] : []), ...monthPhotos.flatMap((photo, month) => (photo ? [{ name: monthName(language, month), photo, box: boxPixels(layout.month), frame: frames[month] }] : []))];
        // The preview was made for a photo and a frame of another shape than the print file: what the customer
        // approved cannot be repeated exactly, so a person looks at the file first.
        const changed = slots.filter(({ photo, box, frame }) => { const size = sizeOf(photo); return frame && ((size && frame.photo && !sameShape(size, frame.photo)) || (frame.frame && !sameShape(box, frame.frame))); }).map(({ name }) => name);
        if (changed.length) issues.push({ code: "calendar_preview_differs", severity: "warning", message: `${prefix}The photo or its frame is not the shape the customer's preview had: ${changed.join(", ")}. Open the calendar PDF and check these pages before sending` });
        // A note only (the calendar is still sent): photos enlarged below 150 dpi at the size they are printed.
        const low = slots.filter(({ photo, box, frame }) => { const size = sizeOf(photo); return size && placePhoto(size, box, frame).scale > 2; }).map(({ name }) => name);
        if (low.length) issues.push({ code: "low_resolution", severity: "info", message: `${prefix}Photos below 150 dpi on the calendar page: ${low.join(", ")}` });
        continue;
      }
      if (spec.kind === "admin") {
        // A file an admin attached earlier is kept when the item is planned again; the
        // card pages the customer designed are kept beside it for reference.
        const references = cardPages;
        const verified = attached ? await attachedSize(attached.url!) : null;
        artwork.push({ kind: "admin", unit: unitIndex, productRef: unit.productRef, area: spec.area, url: attached?.url || null, source: attached ? "admin" : null, description: spec.description, ...required, verified, ...(references.length ? { references } : {}) });
        if (!attached) issues.push({ code: "print_file_required", severity: "blocker", message: `${prefix}Print file needed: ${spec.description}` });
        else { const problem = checkPrintFileSize(required, verified, `${prefix}Attached print file`); if (problem) issues.push(problem); }
        continue;
      }
      const source = photos[spec.photoIndex];
      const fit = { fit: spec.fit, ...required };
      if (attached) {
        const verified = await attachedSize(attached.url!);
        artwork.push({ kind: "photo", ...attached, productRef: unit.productRef, ...required, format: spec.format, fit: spec.fit, original: source, verified });
        const problem = checkPrintFileSize(fit, verified, `${prefix}Attached print file`);
        if (problem) issues.push(problem);
        continue;
      }
      if (!source) {
        issues.push({ code: "missing_photos", severity: "blocker", message: `${prefix}Photo ${spec.photoIndex + 1} is missing` });
        artwork.push({ kind: "photo", unit: unitIndex, productRef: unit.productRef, area: spec.area, url: null, source: null, ...required, format: spec.format, fit: spec.fit });
        continue;
      }
      const warning = checkPhotoResolution(spec, sizeOf(source), { accepted: product.qualityAccepted === true });
      if (warning) issues.push({ ...warning, message: `${prefix}${warning.message}` });
      // The preview was made for a photo or a print area of another shape: what the customer approved cannot be
      // repeated exactly, so a person looks at the file first (the same rule as calendars).
      const photoPixels = sizeOf(source);
      if (spec.placement && caseFrame && ((photoPixels && caseFrame.photo && !sameShape(photoPixels, caseFrame.photo)) || (caseFrame.frame && !sameShape(spec, caseFrame.frame)))) issues.push({ code: "case_preview_differs", severity: "warning", message: `${prefix}The photo or the print area is not the shape the customer's preview had. Open the print file and check it before sending` });
      // The final file is rendered once and reused while the photo, its placement and the required size stay the same.
      const signature = spec.placement ? placementSignature(spec.placement) : undefined;
      const signed = signature ? { signature } : {};
      const reusable = before?.source === "design" && before.url && before.verified && before.original === source && before.signature === signature && before.width === required.width && before.height === required.height && before.format === spec.format ? { url: before.url, ...before.verified } : null;
      let stored = reusable;
      let failure: string | null = null;
      if (!stored) {
        if (!isCloudinaryUrl(source) || !files.has(source)) failure = "the photo is not an upload from this shop";
        else stored = await renderPrintFile({ orderId: item.orderId, itemId: item.id, unit: unitIndex, area: spec.area, sourceUrl: source, sourceSize: sizeOf(source), spec }).catch((reason) => { failure = reason instanceof Error ? reason.message : "unknown error"; return null; });
      }
      if (stored) {
        const verified = { width: stored.width, height: stored.height };
        artwork.push({ kind: "photo", unit: unitIndex, productRef: unit.productRef, area: spec.area, url: stored.url, source: "design", ...required, format: spec.format, fit: spec.fit, original: source, ...signed, verified });
        const problem = checkPrintFileSize(fit, verified, `${prefix}Print file`);
        if (problem) issues.push(problem);
        continue;
      }
      // Never silently send an unchecked file: the order waits until it is rendered or an admin checks it.
      logPod("print file not rendered", { itemId: item.id, unit: unitIndex, area: spec.area, failure });
      artwork.push({ kind: "photo", unit: unitIndex, productRef: unit.productRef, area: spec.area, url: printFileUrl(source, spec, sizeOf(source)), source: "customer", ...required, format: spec.format, fit: spec.fit, original: source, ...signed, verified: null });
      issues.push({ code: "print_file_unverified", severity: "warning", message: `${prefix}The final print file could not be saved (${failure}); a link to the customer's photo is used instead. Press “Check again” to retry, or open it before sending` });
    }
  }));
  artwork.sort((a, b) => a.unit - b.unit);
  const refs = Array.from(new Set(mapping.units.map((unit) => unit.productRef).filter(Boolean)));
  return { item, provider, productRef: refs.join(", ") || null, artwork, issues };
}

// Calendar language: Portuguese for orders shipped to Portugal, Spanish otherwise.
async function calendarLanguage(orderId: string): Promise<CalendarLanguage> {
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: { shippingAddress: true } }).catch(() => null);
  return asString(asObject(order?.shippingAddress).country)?.toUpperCase() === "PT" ? "pt" : "es";
}

const PAGE_LABEL: Record<CardDesignSide, string> = { front: "Front", "inside-left": "Inside left", "inside-right": "Inside right", back: "Back" };

// The card pages rendered at checkout, kept only if they are uploads from this site at
// the card's page size.
function cardDesignPages(panels: Record<string, unknown>[], size: string | null, files: Map<string, UploadedFile>, issues: PodIssue[]): DesignReference[] {
  const page = (CARD_SIZES.find((item) => item.id === size) || CARD_SIZES[0]).panel;
  const pages: DesignReference[] = [];
  for (const panel of panels) {
    const url = asString(panel.url);
    const side = asString(panel.side) as CardDesignSide | null;
    const file = url ? files.get(url) : undefined;
    if (!url || !side || !PAGE_LABEL[side] || !file || file.kind !== "CUSTOMER_UPLOAD") continue;
    if (file.width !== page.width || file.height !== page.height) issues.push({ code: "design_page_size", severity: "warning", message: `Card page "${PAGE_LABEL[side]}" is ${file.width} × ${file.height} px instead of ${page.width} × ${page.height} px` });
    pages.push({ label: PAGE_LABEL[side], side, url, width: file.width, height: file.height });
  }
  // Missing pages are reported by the print file that needs them (planItem).
  return pages;
}

const placementSignature = ({ fit, zoom, x, y, background }: PhotoPlacement) => `placed:${fit},${zoom},${x},${y},${background}`;

// The Printeers part of a phone case selection, as validated by the server at checkout.
function printeersSelection(value: unknown, placement: PhotoPlacement | null) {
  const data = asObject(value);
  const reference = asString(data.productReference);
  if (!reference) return null;
  const mm = asObject(data.printMm);
  const crop = asObject(data.crop);
  return {
    productReference: reference,
    printMm: typeof mm.width === "number" && typeof mm.height === "number" ? { width: mm.width, height: mm.height } : null,
    crop: Object.keys(crop).length ? normalizeCrop(crop as Partial<ImageCrop>) : null,
    placement: placement ? normalizePlacement(placement) : null,
  };
}

// Notes ("info") never hold a print order; blockers and warnings do.
const holds = (issues: PodIssue[]) => issues.filter((issue) => issue.severity !== "info");

function statusFor(issues: PodIssue[], configurationProblem: string | null): PodFulfillmentStatus {
  return holds(issues).length || configurationProblem ? "NEEDS_ATTENTION" : "READY";
}

// Creates the order's fulfilments (one per shop). Safe to call any number of times:
// existing fulfilments are kept and only items without one are added.
export async function prepareFulfillments(orderId: string) {
  // Only for an order paid in this site's payment environment (never a test payment on a live site).
  const state = await paymentState(orderId, podMode());
  if (state !== "verified") {
    if (state !== "unpaid") logPod("print orders not created: the payment is not from this environment", { orderId, payment: state, mode: podMode() });
    return [];
  }
  const order = await prisma.order.findUniqueOrThrow({ where: { id: orderId }, include: { items: true, fulfillments: true } });
  const pending = order.items.filter((item) => !item.podFulfillmentId);
  if (!pending.length) return order.fulfillments;
  const plans = await Promise.all(pending.map((item) => planItem(item, readArtwork(item.podArtwork))));
  const mode = podMode();
  await Promise.all(Array.from(new Set(plans.map((plan) => plan.provider))).map(async (provider) => {
    const group = plans.filter((plan) => plan.provider === provider);
    const problem = podEnvironmentProblem() ?? podAdapter(provider).configurationProblem(mode);
    let fulfillment = order.fulfillments.find((item) => item.provider === provider);
    if (!fulfillment) {
      try {
        fulfillment = await prisma.podFulfillment.create({ data: { orderId, provider, mode, reference: `${order.number}-${SHORT[provider] ?? "POD"}`, status: statusFor(group.flatMap((plan) => plan.issues), problem), lastError: problem, shippingMethod: asString(asObject(order.items[0]?.personalization).delivery) || "standard" } });
      } catch (reason) {
        // Another trigger created it at the same moment.
        if (!(reason instanceof Prisma.PrismaClientKnownRequestError && reason.code === "P2002")) throw reason;
        fulfillment = await prisma.podFulfillment.findUniqueOrThrow({ where: { orderId_provider: { orderId, provider } } });
      }
    }
    const fulfillmentId = fulfillment.id;
    await Promise.all(group.map((plan) => prisma.orderItem.updateMany({ where: { id: plan.item.id, podFulfillmentId: null }, data: { podFulfillmentId: fulfillmentId, podProvider: provider, podProductRef: plan.productRef, podArtwork: plan.artwork as unknown as Prisma.InputJsonValue, podIssues: plan.issues as unknown as Prisma.InputJsonValue } })));
    await refreshReadiness(fulfillmentId);
  }));
  return prisma.podFulfillment.findMany({ where: { orderId } });
}

// Re-checks a fulfilment that has not been sent yet (after an admin attached a file,
// changed a mapping or added credentials) and moves it between NEEDS_ATTENTION and READY.
export async function refreshReadiness(fulfillmentId: string, { replan = false } = {}) {
  const fulfillment = await prisma.podFulfillment.findUnique({ where: { id: fulfillmentId }, include: { items: true } });
  if (!fulfillment || !["NEEDS_ATTENTION", "READY", "FAILED"].includes(fulfillment.status)) return fulfillment;
  // A print order of the other environment (shared database) is left exactly as it is.
  if (fulfillment.mode !== podMode()) return fulfillment;
  if (replan) {
    for (const item of fulfillment.items) {
      const plan = await planItem(item, readArtwork(item.podArtwork), fulfillment.provider);
      await prisma.orderItem.update({ where: { id: item.id }, data: { podProductRef: plan.productRef, podArtwork: plan.artwork as unknown as Prisma.InputJsonValue, podIssues: plan.issues as unknown as Prisma.InputJsonValue } });
    }
  }
  // The shop already has an order for it (one it failed or cancelled): it stays FAILED, with the shop's
  // reason, until an admin resends it as a new order (resendFulfillment) or cancels it.
  if (fulfillment.providerOrderId) return prisma.podFulfillment.findUnique({ where: { id: fulfillmentId }, include: { items: true } });
  const items = replan ? await prisma.orderItem.findMany({ where: { podFulfillmentId: fulfillmentId } }) : fulfillment.items;
  const problem = podEnvironmentProblem() ?? podAdapter(fulfillment.provider).configurationProblem(podMode());
  const issues = items.flatMap((item) => readIssues(item.podIssues));
  const held = holds(issues);
  if (fulfillment.status === "FAILED" && !held.length && !problem) return fulfillment;
  return prisma.podFulfillment.update({ where: { id: fulfillmentId }, data: { status: statusFor(issues, problem), lastError: problem ?? (held.length ? held.map((issue) => issue.message).join(" · ").slice(0, 900) : null) } });
}

// ── Sending ──────────────────────────────────────────────────────────────────

function recipientOf(order: { email: string; shippingAddress: Prisma.JsonValue }): Recipient {
  const address = asObject(order.shippingAddress);
  return {
    name: asString(address.recipient) || asString(address.name) || "",
    email: order.email,
    phone: asString(address.phone),
    address1: asString(address.address) || "",
    address2: null,
    city: asString(address.city) || "",
    postalCode: asString(address.postalCode) || "",
    countryCode: (asString(address.country) || "ES").toUpperCase(),
    state: null,
  };
}

// Last check before anything is sent: every print file must exist and, when the shop gives an exact
// pixel size, be exactly that size (as measured when the file was stored). Pure, for tests.
export function artworkProblems(slots: ArtworkSlot[]) {
  const problems: string[] = [];
  for (const slot of slots) {
    const label = `Print file ${slot.unit + 1} (${slot.area})`;
    if (!slot.url) { problems.push(`${label} is missing`); continue; }
    if (!slot.width || !slot.height || slot.fit === "original" || slot.fit === "aspect") continue;
    if (!slot.verified) { if (slot.source !== "customer") problems.push(`${label}: its pixel size was not verified`); continue; }
    if (slot.verified.width !== slot.width || slot.verified.height !== slot.height) problems.push(`${label} is ${slot.verified.width} × ${slot.verified.height} px; ${slot.width} × ${slot.height} px is required`);
  }
  return problems;
}

function linesOf(items: OrderItem[]): SubmissionLine[] {
  return items.flatMap((item) => {
    const slots = readArtwork(item.podArtwork);
    const units = Array.from(new Set(slots.map((slot) => slot.unit))).sort((a, b) => a - b);
    return units.map((unit) => {
      const unitSlots = slots.filter((slot) => slot.unit === unit);
      return {
        itemId: units.length > 1 ? `${item.id}-${unit + 1}` : item.id,
        productRef: unitSlots[0]?.productRef || "",
        quantity: item.quantity,
        name: item.name.slice(0, 120),
        files: unitSlots.filter((slot) => slot.url).map((slot) => ({ area: slot.area, url: slot.url!, source: slot.source || "customer" })),
        ...(unitSlots.some((slot) => slot.kind === "calendar") ? { pageCount: unitSlots.find((slot) => slot.pages)?.pages ?? 14 } : {}),
      };
    });
  });
}

// A print order the shop cancelled by itself (Gelato cancels an order whose file it could not process; a
// draft deleted in the shop's dashboard reads as cancelled too) was never produced. Recording it as
// CANCELLED would let the customer's order look shipped once its other print orders ship (cancelled print
// orders are ignored by printStage), so it is recorded as FAILED with the reason, for an admin to resend or
// cancel. Pure, for tests.
export function unexpectedCancellation(currentStatus: PodFulfillmentStatus, state: ProviderOrderState, label: string, cancelledHere: boolean): ProviderOrderState | null {
  if (cancelledHere || state.status !== "CANCELLED" || !["SUBMITTING", "SUBMITTED", "IN_PRODUCTION", "FAILED"].includes(currentStatus)) return null;
  const reason = state.problem ? ` ${state.problem}` : "";
  return { ...state, status: "FAILED", problem: `${label} cancelled this order on its side (${state.providerStatus}); it was not produced.${reason} Fix the cause and use “Resend as new order”, or cancel it here if the customer no longer wants it.`.slice(0, 900) };
}

async function saveState(fulfillmentId: string, incoming: ProviderOrderState, extra: Prisma.PodFulfillmentUpdateInput = {}, { cancelledHere = false } = {}) {
  const current = await prisma.podFulfillment.findUniqueOrThrow({ where: { id: fulfillmentId }, include: { items: { select: { id: true, podProductRef: true } } } });
  const state = unexpectedCancellation(current.status, incoming, podProviderLabel(current.provider), cancelledHere) ?? incoming;
  // Never move backwards (e.g. a late "in production" push after "shipped").
  const rank: Record<string, number> = { SUBMITTED: 1, IN_PRODUCTION: 2, SHIPPED: 3, DELIVERED: 4 };
  const status = rank[current.status] && rank[state.status] && rank[state.status] < rank[current.status] ? current.status : state.status;
  // Shipments are merged into what is stored (several shipments, events kept once each) and the status
  // change, if any, is added to the history.
  const stored = readTracking(current.tracking);
  const merged = state.tracking ? mergeTracking(stored, resolveItems(state.tracking, current.items)) : stored;
  const tracking = withStatusChange(merged, current.providerStatus, state.providerStatus, podProviderLabel(current.provider));
  const dates = trackingDates(tracking);
  const changed = JSON.stringify(tracking) !== JSON.stringify(stored);
  const updated = await prisma.podFulfillment.update({
    where: { id: fulfillmentId },
    data: {
      ...extra,
      status,
      providerOrderId: state.providerOrderId || current.providerOrderId,
      providerStatus: state.providerStatus,
      carrier: state.carrier ?? current.carrier,
      trackingNumber: state.trackingNumber ?? current.trackingNumber,
      trackingUrl: state.trackingUrl ?? current.trackingUrl,
      lastSyncedAt: new Date(),
      ...(changed ? { tracking: tracking as unknown as Prisma.InputJsonValue } : {}),
      // What the print shop says is wrong with the order (or that it is fine again).
      ...(state.problem !== undefined ? { lastError: state.problem } : {}),
      // The shop's own dispatch / delivery dates when it gives them; otherwise when we first saw the status.
      ...((status === "SHIPPED" || status === "DELIVERED") && !current.shippedAt ? { shippedAt: dates.shippedAt ? new Date(dates.shippedAt) : new Date() } : {}),
      ...(status === "DELIVERED" && !current.deliveredAt ? { deliveredAt: dates.deliveredAt ? new Date(dates.deliveredAt) : new Date() } : {}),
      ...(state.raw !== undefined ? { lastResponse: redact(state.raw) as Prisma.InputJsonValue } : {}),
    },
  });
  await syncOrderStatus(updated.orderId);
  return updated;
}

export type SubmitResult = { ok: boolean; status: PodFulfillmentStatus; message?: string };

// Sends one fulfilment to its shop. `allowWarnings` lets an admin send an order held
// only for warnings (e.g. a low resolution photo) after checking it.
export async function submitFulfillment(fulfillmentId: string, { allowWarnings = false } = {}): Promise<SubmitResult> {
  const fulfillment = await prisma.podFulfillment.findUnique({ where: { id: fulfillmentId }, include: { items: true, order: true } });
  if (!fulfillment) return { ok: false, status: "FAILED", message: "Print order not found" };
  // Placed by hand at the shop: never sent from here (an automatic retry would make a second order).
  const byHand = sentByHandRefusal(fulfillment);
  if (byHand) {
    if (fulfillment.nextAttemptAt) await prisma.podFulfillment.update({ where: { id: fulfillmentId }, data: { nextAttemptAt: null } });
    return { ok: false, status: fulfillment.status, message: byHand };
  }
  const ownMode: PodMode = fulfillment.mode === "live" ? "live" : "draft";
  const refusal = await sendRefusal(fulfillment.orderId, ownMode);
  if (refusal) return { ok: false, status: fulfillment.status, message: refusal };
  const issues = fulfillment.items.flatMap((item) => readIssues(item.podIssues));
  const blockers = issues.filter((issue) => issue.severity === "blocker");
  const allowed: PodFulfillmentStatus[] = ["READY", "FAILED", ...(allowWarnings && !blockers.length ? (["NEEDS_ATTENTION"] as PodFulfillmentStatus[]) : [])];
  if (!allowed.includes(fulfillment.status)) return { ok: false, status: fulfillment.status, message: blockers.length ? blockers.map((issue) => issue.message).join(" · ") : fulfillment.lastError || `Print order is already ${fulfillment.status.toLowerCase().replace("_", " ")}` };
  // The shop already has an order under this reference that it failed: sending again would only find that
  // same failed order (or, at a shop without a reference lookup, create a duplicate). It is resent as a new
  // order on purpose instead (resendFulfillment).
  if (fulfillment.providerOrderId) return { ok: false, status: fulfillment.status, message: `${podProviderLabel(fulfillment.provider)} already has order ${fulfillment.providerOrderId} for this print order (${fulfillment.providerStatus || fulfillment.status.toLowerCase()}). Fix the cause, then use “Resend as new order”.` };
  const mode = ownMode;
  const adapter = podAdapter(fulfillment.provider);
  const problem = podEnvironmentProblem() ?? adapter.configurationProblem(mode);
  if (problem) {
    await prisma.podFulfillment.update({ where: { id: fulfillmentId }, data: { status: "NEEDS_ATTENTION", lastError: problem } });
    return { ok: false, status: "NEEDS_ATTENTION", message: problem };
  }
  if (blockers.length) return { ok: false, status: fulfillment.status, message: blockers.map((issue) => issue.message).join(" · ") };
  const sizeProblems = artworkProblems(fulfillment.items.flatMap((item) => readArtwork(item.podArtwork)));
  if (sizeProblems.length) {
    const message = sizeProblems.join(" · ").slice(0, 900);
    await prisma.podFulfillment.update({ where: { id: fulfillmentId }, data: { status: "NEEDS_ATTENTION", lastError: message } });
    return { ok: false, status: "NEEDS_ATTENTION", message };
  }

  // The lock: only one caller can move it to SUBMITTING, and only while it still has the mode checked above.
  // The mode is never changed here: a print order keeps the mode it was created in.
  const locked = await prisma.podFulfillment.updateMany({ where: { id: fulfillmentId, status: { in: allowed }, mode: fulfillment.mode }, data: { status: "SUBMITTING", attempts: { increment: 1 }, lastError: null, nextAttemptAt: null } });
  if (locked.count !== 1) return { ok: false, status: "SUBMITTING", message: "This print order is already being sent" };
  const attempts = fulfillment.attempts + 1;
  try {
    // A previous attempt may have reached the shop before failing on our side.
    const existing = attempts > 1 ? await adapter.findByReference(fulfillment.reference, mode) : null;
    const state = existing || await adapter.submit({ reference: fulfillment.reference, orderNumber: fulfillment.order.number, mode, recipient: recipientOf(fulfillment.order), lines: linesOf(fulfillment.items), shipping: fulfillment.shippingMethod === "express" ? "express" : "standard" });
    const saved = await saveState(fulfillmentId, state, { submittedAt: new Date(), lastError: null });
    return { ok: true, status: saved.status };
  } catch (reason) {
    const retryable = reason instanceof PodApiError ? reason.retryable : false;
    const message = reason instanceof Error ? reason.message : "Unknown error";
    logPod("submission failed", { fulfillmentId, provider: fulfillment.provider, attempts, retryable, message });
    await prisma.podFulfillment.update({
      where: { id: fulfillmentId },
      data: { status: "FAILED", lastError: message.slice(0, 900), lastResponse: reason instanceof PodApiError ? (redact(reason.body) as Prisma.InputJsonValue) ?? Prisma.JsonNull : Prisma.JsonNull, nextAttemptAt: retryable && attempts < MAX_AUTO_ATTEMPTS ? backoff(attempts) : null },
    });
    return { ok: false, status: "FAILED", message };
  }
}

// Turns a draft (Gelato, Printful) into a real production order. Only in live mode.
export async function confirmDraft(fulfillmentId: string): Promise<SubmitResult> {
  const fulfillment = await prisma.podFulfillment.findUnique({ where: { id: fulfillmentId } });
  if (!fulfillment?.providerOrderId || fulfillment.mode !== "draft" || fulfillment.status !== "SUBMITTED") return { ok: false, status: fulfillment?.status ?? "FAILED", message: "Only a sent draft can be confirmed" };
  const byHand = sentByHandRefusal(fulfillment);
  if (byHand) return { ok: false, status: fulfillment.status, message: byHand };
  if (podMode() !== "live") return { ok: false, status: fulfillment.status, message: "Set POD_ORDER_MODE=live before confirming drafts for production" };
  // A draft becomes a real, paid print order: only for an order whose payment is recorded as live. Drafts made
  // for test payments (and older payments without a recorded environment) are never confirmed.
  if ((await paymentState(fulfillment.orderId, "live")) !== "verified") return { ok: false, status: fulfillment.status, message: "Only a draft of an order paid with a live payment can be confirmed; this one was paid in test mode (or before payment environments were recorded)" };
  const adapter = podAdapter(fulfillment.provider);
  if (!adapter.confirmDraft) return { ok: false, status: fulfillment.status, message: `${fulfillment.provider} has no drafts to confirm` };
  const state = await adapter.confirmDraft(fulfillment.providerOrderId);
  const saved = await saveState(fulfillmentId, state, { mode: "live" });
  return { ok: true, status: saved.status };
}

// Whether the shop's previous order can no longer be produced (or charged). Gelato cancels the payment of an
// order it failed (financialStatus "canceled"), so such an order is dead even though it reads "failed".
function previousOrderDead(provider: PodProvider, state: ProviderOrderState) {
  if (state.status === "CANCELLED") return true;
  const raw = asObject(state.raw);
  return provider === "GELATO" && state.status === "FAILED" && String(raw.financialStatus || "").toLowerCase() === "canceled";
}

// Sends a print order again as a NEW order at the shop after the shop failed or cancelled the previous one
// (e.g. a print file its preflight refused). Only on an admin's request. Safety:
// - the customer's payment is only read: never charged again, never refunded;
// - the previous order is read from the shop first and must be dead there (cancelled, or a Gelato order it
//   failed and stopped charging); one the shop only marks failed is cancelled there first. So two orders for
//   the same items never exist;
// - only in the mode it was first sent in (a test-paid order is never resent as a real one);
// - claimed atomically on (status, previous shop order id): two clicks resend it once;
// - the new order gets a new reference (…-R2, -R3…) and its print files are made again (planItem).
export async function resendFulfillment(fulfillmentId: string): Promise<SubmitResult> {
  const fulfillment = await prisma.podFulfillment.findUnique({ where: { id: fulfillmentId } });
  if (!fulfillment) return { ok: false, status: "FAILED", message: "Print order not found" };
  const byHand = sentByHandRefusal(fulfillment);
  if (byHand) return { ok: false, status: fulfillment.status, message: byHand };
  const label = podProviderLabel(fulfillment.provider);
  const previousId = fulfillment.providerOrderId;
  if (!previousId) return { ok: false, status: fulfillment.status, message: "The print shop never accepted this print order: use “Retry now” instead" };
  if (!["FAILED", "CANCELLED"].includes(fulfillment.status) || fulfillment.shippedAt) return { ok: false, status: fulfillment.status, message: "Only a print order the print shop failed or cancelled, and that never shipped, can be resent" };
  const mode: PodMode = fulfillment.mode === "live" ? "live" : "draft";
  const refusal = await sendRefusal(fulfillment.orderId, mode);
  if (refusal) return { ok: false, status: fulfillment.status, message: refusal };
  const adapter = podAdapter(fulfillment.provider);
  const problem = podEnvironmentProblem() ?? adapter.configurationProblem(mode);
  if (problem) return { ok: false, status: fulfillment.status, message: problem };

  let previous: ProviderOrderState | null;
  try {
    previous = await adapter.fetchStatus(previousId, mode);
    if (previous && !previousOrderDead(fulfillment.provider, previous) && previous.status === "FAILED") previous = await adapter.cancel(previousId, mode);
  } catch (reason) {
    const message = reason instanceof Error ? reason.message : "unknown error";
    logPod("resend check failed", { fulfillmentId, provider: fulfillment.provider, message });
    return { ok: false, status: fulfillment.status, message: `${label} order ${previousId} could not be checked or cancelled (${message}); nothing was resent` };
  }
  if (!previous) return { ok: false, status: fulfillment.status, message: `${label} gives no status for order ${previousId}; nothing was resent` };
  if (!previousOrderDead(fulfillment.provider, previous)) return { ok: false, status: fulfillment.status, message: `${label} order ${previousId} is “${previous.providerStatus}”, not cancelled: it may still be produced, so nothing was resent. Refresh its status, or cancel it first` };

  const base = fulfillment.reference.replace(/-R\d+$/, "");
  const round = Number(fulfillment.reference.match(/-R(\d+)$/)?.[1] ?? 1);
  const reference = `${base}-R${round + 1}`;
  // The order we know of is dead, but someone may have made a replacement by hand in the shop's dashboard.
  if (mode === "live" && adapter.openOrders) {
    try {
      const used = [base, ...Array.from({ length: round }, (_, index) => `${base}-R${index + 2}`)];
      const other = (await adapter.openOrders(used, mode)).find((order) => order.providerOrderId !== previousId);
      if (other) return { ok: false, status: fulfillment.status, message: `${label} already has another order for these items: ${other.providerOrderId} (${other.providerStatus}). Nothing was resent, so the customer does not get it twice. Use that order, or cancel (or delete) it in the ${label} dashboard first` };
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : "unknown error";
      logPod("resend duplicate check failed", { fulfillmentId, provider: fulfillment.provider, message });
      return { ok: false, status: fulfillment.status, message: `${label} could not be asked whether it already has another order for these items (${message}); nothing was resent` };
    }
  }
  const note = `Resent as ${reference}: ${label} order ${previousId} (${previous.providerStatus}) was not produced`;
  const before = readTracking(fulfillment.tracking);
  const tracking: TrackingInfo = { shipments: [], estimatedDelivery: null, expectedDispatch: null, history: [...(before.history || []), { at: new Date().toISOString(), description: note, location: null }].slice(-50), ...(before.manual?.length ? { manual: before.manual } : {}) };
  try {
    const claimed = await prisma.podFulfillment.updateMany({
      where: { id: fulfillmentId, status: fulfillment.status, providerOrderId: previousId },
      data: { status: "NEEDS_ATTENTION", reference, providerOrderId: null, providerStatus: null, carrier: null, trackingNumber: null, trackingUrl: null, attempts: 0, nextAttemptAt: null, submittedAt: null, lastSyncedAt: null, lastError: note, lastResponse: Prisma.JsonNull, tracking: tracking as unknown as Prisma.InputJsonValue },
    });
    if (claimed.count !== 1) return { ok: false, status: fulfillment.status, message: "Its state changed meanwhile; refresh and try again" };
  } catch (reason) {
    if (reason instanceof Prisma.PrismaClientKnownRequestError && reason.code === "P2002") return { ok: false, status: fulfillment.status, message: `Reference ${reference} is already used; refresh and try again` };
    throw reason;
  }
  logPod("resending print order", { fulfillmentId, provider: fulfillment.provider, previousId, previousStatus: previous.providerStatus, reference });
  // Print files are made again (a calendar PDF from an older generator is replaced) and checked.
  const ready = await refreshReadiness(fulfillmentId, { replan: true });
  if (ready?.status !== "READY") return { ok: false, status: ready?.status ?? "NEEDS_ATTENTION", message: `Ready to resend as ${reference}, but held: ${ready?.lastError || "check the print files"}` };
  return submitFulfillment(fulfillmentId);
}

// Shops whose test mode is a separate test environment: an order there can never become a real one.
const SEPARATE_TEST_ENVIRONMENT: PodProvider[] = ["PRODIGI", "PRINTEERS"];

// Whether a print order is stuck: a customer paid it live, but it was made (or last sent) by a test
// environment, so the live site may not send, resend, refresh or cancel it.
export function strandedInTest(fulfillment: { mode: string; status: PodFulfillmentStatus; providerOrderId: string | null; shippedAt: Date | null }, payment: OrderPaymentState) {
  if (fulfillment.mode !== "draft" || podMode() !== "live" || payment !== "verified" || fulfillment.shippedAt) return false;
  return NOT_SENT.includes(fulfillment.status) || (fulfillment.status === "SUBMITTED" && isDryRunOrder(fulfillment.providerOrderId));
}

export type PrintProblem = { order: string; provider: PodProvider; message: string };

// Paid orders that will not be printed unless someone acts: the print order failed and is not being retried, is
// held for attention, or is stranded. Shown on the admin dashboard, because nothing else reports them.
export async function printProblems(): Promise<PrintProblem[]> {
  const mode = podMode();
  const rows = await prisma.podFulfillment.findMany({
    where: { order: { status: { in: [...PAID_ORDER] } }, OR: [{ mode, status: "FAILED", nextAttemptAt: null }, { mode, status: "NEEDS_ATTENTION" }, ...(mode === "live" ? [{ mode: "draft", shippedAt: null, status: { in: [...NOT_SENT, "SUBMITTED" as const] } }] : [])] },
    select: { provider: true, mode: true, status: true, lastError: true, providerOrderId: true, shippedAt: true, order: { select: { number: true, status: true, payments: { where: { status: "SUCCEEDED" }, select: { status: true, raw: true } } } } },
    orderBy: { createdAt: "desc" },
    take: 200,
  });
  return rows
    .filter((row) => row.mode === mode || strandedInTest(row, orderPaymentState(row.order, "live")))
    .map((row) => ({ order: row.order.number, provider: row.provider, message: (row.mode === mode ? row.lastError || "Held for attention" : "Paid, but not sent: a test environment holds this print order").slice(0, 200) }));
}

// Another environment writing to the live database. The live site never creates, sends or refreshes a test (draft)
// print order, and never records a succeeded payment that is not live (lib/server/paypal.ts, stripeEnvironmentAccepted).
// So any of these in the last `days` days means something else (an old deployment, a preview, a local server) uses
// the production database, and can hold paid orders as test drafts (as it did on 14 December 2026). Read only; live
// site only.
export type OtherEnvironmentActivity = { testPrintOrders: number; testPayments: number; lastSeenAt: string; days: number };
export async function otherEnvironmentActivity(days = 14): Promise<OtherEnvironmentActivity | null> {
  if (podMode() !== "live") return null;
  const since = new Date(Date.now() - days * 86_400_000);
  const [drafts, payments] = await Promise.all([
    prisma.podFulfillment.findMany({ where: { mode: "draft", OR: [{ createdAt: { gte: since } }, { submittedAt: { gte: since } }, { lastSyncedAt: { gte: since } }] }, select: { createdAt: true, submittedAt: true, lastSyncedAt: true }, take: 500 }),
    prisma.payment.findMany({ where: { status: "SUCCEEDED", updatedAt: { gte: since } }, select: { updatedAt: true, raw: true }, take: 500 }),
  ]);
  const notLive = payments.filter((payment) => recordedPaymentEnvironment(payment.raw) !== "live");
  const seen = [...drafts.flatMap((row) => [row.createdAt, row.submittedAt, row.lastSyncedAt]), ...notLive.map((payment) => payment.updatedAt)]
    .filter((at): at is Date => at instanceof Date && at >= since)
    .map((at) => at.getTime());
  if (!seen.length) return null;
  return { testPrintOrders: drafts.length, testPayments: notLive.length, lastSeenAt: new Date(Math.max(...seen)).toISOString(), days };
}

// An admin of the live site takes over a stranded print order. Nothing is sent here: the print order becomes
// a live one that stays FAILED, without an automatic retry, until the admin sends it (“Retry now”, which looks
// the reference up at the shop first) or resends it. Only for a payment recorded as live, and only when the
// test environment's order can no longer be produced.
export async function takeOverFulfillment(fulfillmentId: string): Promise<SubmitResult> {
  const fulfillment = await prisma.podFulfillment.findUnique({ where: { id: fulfillmentId } });
  if (!fulfillment) return { ok: false, status: "FAILED", message: "Print order not found" };
  if (podMode() !== "live") return { ok: false, status: fulfillment.status, message: "Only the live site can take over a print order" };
  if (fulfillment.mode !== "draft") return { ok: false, status: fulfillment.status, message: "This is already a live print order" };
  const byHand = sentByHandRefusal(fulfillment);
  if (byHand) return { ok: false, status: fulfillment.status, message: byHand };
  if ((await paymentState(fulfillment.orderId, "live")) !== "verified") return { ok: false, status: fulfillment.status, message: "Only a print order whose payment is recorded as live can be taken over; this one was paid in test mode (or before payment environments were recorded)" };
  if (!strandedInTest(fulfillment, "verified")) return { ok: false, status: fulfillment.status, message: `A print order that is ${fulfillment.status.toLowerCase().replace("_", " ")} cannot be taken over` };
  const label = podProviderLabel(fulfillment.provider);
  const previousId = fulfillment.providerOrderId;
  const neverReal = !previousId || isDryRunOrder(previousId) || SEPARATE_TEST_ENVIRONMENT.includes(fulfillment.provider);
  let providerStatus = fulfillment.providerStatus;
  if (!neverReal) {
    let previous: ProviderOrderState | null;
    try {
      previous = await podAdapter(fulfillment.provider).fetchStatus(previousId, "live");
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : "unknown error";
      logPod("take-over check failed", { fulfillmentId, provider: fulfillment.provider, message });
      return { ok: false, status: fulfillment.status, message: `${label} order ${previousId} could not be checked (${message}); nothing was changed` };
    }
    if (!previous || !previousOrderDead(fulfillment.provider, previous)) return { ok: false, status: fulfillment.status, message: `${label} order ${previousId} is “${previous?.providerStatus ?? "unknown"}” and may still be produced; nothing was changed. Cancel (or delete) it in the ${label} dashboard first` };
    providerStatus = previous.providerStatus;
  }
  const next = neverReal ? "It was never sent as a real order: check it, then use “Retry now”." : `${label} did not produce order ${previousId} (${providerStatus}): check the print files, then use “Resend as new order”.`;
  const before = readTracking(fulfillment.tracking);
  const tracking = { ...before, history: [...(before.history || []), { at: new Date().toISOString(), description: `Taken over by the live site from a test environment${previousId ? ` (${label} order ${previousId}, ${providerStatus || "no status"})` : ""}`, location: null }].slice(-50) };
  const claimed = await prisma.podFulfillment.updateMany({
    where: { id: fulfillmentId, mode: "draft", status: fulfillment.status, providerOrderId: previousId },
    data: {
      mode: "live",
      status: "FAILED",
      nextAttemptAt: null,
      lastError: `Taken over from a test environment. ${next}`,
      tracking: tracking as unknown as Prisma.InputJsonValue,
      // Counted as tried, so the first real send looks for an order with this reference before making one.
      attempts: Math.max(1, fulfillment.attempts),
      ...(neverReal ? { providerOrderId: null, providerStatus: null, submittedAt: null } : { providerStatus }),
    },
  });
  if (claimed.count !== 1) return { ok: false, status: fulfillment.status, message: "Its state changed meanwhile; refresh and try again" };
  logPod("print order taken over by the live site", { fulfillmentId, provider: fulfillment.provider, previousId });
  return { ok: true, status: "FAILED", message: next };
}

// ── Orders placed by hand ────────────────────────────────────────────────────

// The orders an admin placed by hand at the print shop for this print order (oldest first).
export const handPlaced = (fulfillment: { tracking: Prisma.JsonValue | null }) => readTracking(fulfillment.tracking).manual ?? [];

// Why this site must not send a print order to the shop itself: an admin placed it there by hand.
export function sentByHandRefusal(fulfillment: { provider: PodProvider; tracking: Prisma.JsonValue | null }): string | null {
  const last = handPlaced(fulfillment).pop();
  if (!last) return null;
  const label = podProviderLabel(fulfillment.provider);
  return `This print order was placed by hand at ${label} (order ${last.providerOrderId}, ${last.submittedAt.slice(0, 10)}${last.recordedBy.email ? `, recorded by ${last.recordedBy.email}` : ""}). This site never sends it again: make any further order in the ${label} dashboard and record it here.`;
}

// Order ids as the shops show them: Gelato uses UUIDs.
const PROVIDER_ORDER_ID: Partial<Record<PodProvider, RegExp>> = { GELATO: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i };
const ANY_ORDER_ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{2,119}$/;
// Not produced yet: a hand-placed order is this print order's own order from then on.
const HAND_PLACEABLE: PodFulfillmentStatus[] = ["NEEDS_ATTENTION", "READY", "FAILED", "CANCELLED"];

// dateOnly: the admin gave a calendar day (the form's date field), not a moment: it is checked as a whole day.
export type ManualSubmissionInput = { providerOrderId: string; submittedAt: Date; dateOnly?: boolean; note?: string | null };
export type RecordedBy = ManualSubmission["recordedBy"];

// Records an order an admin placed by hand in the print shop's dashboard (e.g. with a corrected print file).
// Nothing is sent to the shop, nothing is cancelled and the payment is never touched; the shop is only asked
// (read only) whether the order exists. From then on this site never sends, resends or confirms this print
// order (sentByHandRefusal), so an automatic retry can never make a second order.
// - Not produced yet (waiting, held, failed, cancelled, or a test environment's draft): the print order follows
//   the hand-placed order from now on (live, status and tracking from the shop). Its previous shop order is
//   kept in the record and the history.
// - Produced or being produced (sent, in production, shipped, delivered): recorded as a replacement beside it;
//   the print order, its shop order, its dates and its history stay as they are.
// Only on the live site, for an order paid with a live payment.
export async function recordManualSubmission(fulfillmentId: string, input: ManualSubmissionInput, by: RecordedBy): Promise<SubmitResult & { kind?: ManualSubmission["kind"] }> {
  const fulfillment = await prisma.podFulfillment.findUnique({ where: { id: fulfillmentId }, include: { order: { select: { createdAt: true, number: true } } } });
  if (!fulfillment) return { ok: false, status: "FAILED", message: "Print order not found" };
  const refuse = (message: string) => ({ ok: false, status: fulfillment.status, message });
  const label = podProviderLabel(fulfillment.provider);
  if (podMode() !== "live") return refuse("Orders placed by hand are recorded on the live site only");
  const providerOrderId = input.providerOrderId.trim();
  if (!(PROVIDER_ORDER_ID[fulfillment.provider] ?? ANY_ORDER_ID).test(providerOrderId)) return refuse(fulfillment.provider === "GELATO" ? "That is not a Gelato order id (it looks like 1a2b3c4d-1a2b-1a2b-1a2b-1a2b3c4d5e6f): copy it from the order's page in the Gelato dashboard" : `That does not look like a ${label} order id`);
  const submittedAt = input.submittedAt;
  if (Number.isNaN(submittedAt.getTime())) return refuse("Give the date the order was placed");
  // A day is compared as a day, wherever the admin is: today is never "in the future" (up to UTC+14), and the day
  // the customer ordered is never "before the order" (down to UTC−12), whatever the hour.
  const day = (at: number) => new Date(at).toISOString().slice(0, 10);
  const future = input.dateOnly ? day(submittedAt.getTime()) > day(Date.now() + 14 * 3_600_000) : submittedAt.getTime() > Date.now() + 10 * 60_000;
  const early = input.dateOnly ? day(submittedAt.getTime()) < day(fulfillment.order.createdAt.getTime() - 12 * 3_600_000) : submittedAt.getTime() < fulfillment.order.createdAt.getTime() - 60_000;
  if (future) return refuse("The date the order was placed cannot be in the future");
  if (early) return refuse(`The date the order was placed is before the customer's order ${fulfillment.order.number}`);
  if (fulfillment.status === "SUBMITTING") return refuse("It is being sent right now; try again in a minute");
  if ((await paymentState(fulfillment.orderId, "live")) !== "verified") return refuse("Only a print order of a customer's order paid with a live payment can be recorded");
  const recorded = handPlaced(fulfillment);
  if (providerOrderId === fulfillment.providerOrderId || recorded.some((entry) => entry.providerOrderId === providerOrderId)) return refuse(`${label} order ${providerOrderId} is already recorded for this print order`);
  // One shop order belongs to one print order: a second record of it would follow the same order twice.
  const elsewhere = await prisma.podFulfillment.findFirst({ where: { id: { not: fulfillmentId }, OR: [{ providerOrderId }, { tracking: { path: ["manual"], array_contains: [{ providerOrderId }] } }] }, select: { order: { select: { number: true } } } });
  if (elsewhere) return refuse(`${label} order ${providerOrderId} is already recorded for order ${elsewhere.order.number}`);

  // Read only: does the shop know this order, and in which state is it? A shop that cannot be asked right now
  // does not stop the record (shown as "not checked").
  let providerStatus: string | null = null;
  const adapter = podAdapter(fulfillment.provider);
  if (!podEnvironmentProblem() && !adapter.configurationProblem("live")) {
    try {
      const state = await adapter.fetchStatus(providerOrderId, "live");
      if (!state || (fulfillment.provider === "GELATO" && state.providerStatus === GELATO_GONE_STATUS)) return refuse(`${label} has no order ${providerOrderId}: check the id in the ${label} dashboard`);
      providerStatus = state.providerStatus || null;
    } catch (reason) {
      if (reason instanceof PodApiError && reason.status === 404) return refuse(`${label} has no order ${providerOrderId}: check the id in the ${label} dashboard`);
      logPod("hand-placed order not checked", { fulfillmentId, provider: fulfillment.provider, message: reason instanceof Error ? reason.message : "unknown error" });
    }
  }

  const produced = !HAND_PLACEABLE.includes(fulfillment.status) || Boolean(fulfillment.shippedAt);
  // A test environment's draft that never became a real order is not produced either (strandedInTest).
  const kind: ManualSubmission["kind"] = produced && !(fulfillment.mode === "draft" && strandedInTest(fulfillment, "verified")) ? "replacement" : "order";
  const now = new Date();
  const entry: ManualSubmission = { providerOrderId, kind, submittedAt: submittedAt.toISOString(), recordedAt: now.toISOString(), recordedBy: by, replaces: fulfillment.providerOrderId, providerStatus, note: input.note?.trim().slice(0, 500) || null };
  const who = by.email ? ` (recorded by ${by.email})` : "";
  const description = kind === "order"
    ? `Placed by hand at ${label} as order ${providerOrderId}${who}${fulfillment.providerOrderId ? `; replaces ${label} order ${fulfillment.providerOrderId} (${fulfillment.providerStatus || fulfillment.status.toLowerCase()})` : ""}`
    : `Replacement placed by hand at ${label} as order ${providerOrderId}${who}; this print order still follows ${label} order ${fulfillment.providerOrderId ?? "—"}`;
  const before = readTracking(fulfillment.tracking);
  const tracking: TrackingInfo = { ...before, history: mergeEvents(before.history || [], [{ at: entry.recordedAt, description: description.slice(0, 300), location: null }]).slice(-50), manual: mergeManual(before.manual, [entry]) };
  // Claimed on the state read above: a sync, a send or another record meanwhile makes this one refuse.
  const claimed = await prisma.podFulfillment.updateMany({
    where: { id: fulfillmentId, status: fulfillment.status, mode: fulfillment.mode, providerOrderId: fulfillment.providerOrderId, updatedAt: fulfillment.updatedAt },
    data: kind === "order"
      ? { mode: "live", status: "SUBMITTED", providerOrderId, providerStatus, submittedAt, nextAttemptAt: null, lastError: null, lastSyncedAt: null, lastResponse: Prisma.JsonNull, carrier: null, trackingNumber: null, trackingUrl: null, tracking: tracking as unknown as Prisma.InputJsonValue }
      : { nextAttemptAt: null, tracking: tracking as unknown as Prisma.InputJsonValue },
  });
  if (claimed.count !== 1) return refuse("Its state changed meanwhile; refresh and try again");
  logPod("hand-placed order recorded", { fulfillmentId, provider: fulfillment.provider, providerOrderId, kind, replaces: fulfillment.providerOrderId });
  if (kind === "order") await syncOrderStatus(fulfillment.orderId);
  return { ok: true, status: kind === "order" ? "SUBMITTED" : fulfillment.status, kind, message: kind === "order" ? `Recorded: this print order now follows ${label} order ${providerOrderId}` : `Recorded as a replacement; this print order still follows ${label} order ${fulfillment.providerOrderId ?? "—"}` };
}

// Cancels a print order. One not sent yet is simply marked cancelled (it is never sent); one sent is
// cancelled at the print shop first, which only works before production starts. Shipped orders and one being
// sent right now are refused. Never touches the payment: refunds are done in Stripe / PayPal.
export async function cancelFulfillment(fulfillmentId: string): Promise<SubmitResult> {
  const fulfillment = await prisma.podFulfillment.findUnique({ where: { id: fulfillmentId } });
  if (!fulfillment) return { ok: false, status: "FAILED", message: "Print order not found" };
  if (fulfillment.status === "CANCELLED") return { ok: true, status: "CANCELLED" };
  // A test environment never cancels a live print order (the shops' test drafts and live orders share one
  // account), and a live site leaves test print orders to the test environment.
  if (fulfillment.mode !== podMode()) return { ok: false, status: fulfillment.status, message: `This is a ${fulfillment.mode === "live" ? "live" : "test (draft)"} print order; it can only be cancelled from a ${fulfillment.mode === "live" ? "live" : "test"} environment` };
  // Same rule as sending: an environment that is not set up for its mode never cancels anything. A Vercel Preview
  // deployment gets the production variables (POD_ORDER_MODE=live and the live keys); without this it could cancel
  // a real Prodigi or Printeers order, whose APIs have no separate guard (lib/pod/provider-guard.ts covers Gelato
  // and Printful).
  const environmentProblem = podEnvironmentProblem();
  if (environmentProblem) return { ok: false, status: fulfillment.status, message: `This environment cannot cancel print orders: ${environmentProblem}` };
  if (fulfillment.status === "SUBMITTING") return { ok: false, status: fulfillment.status, message: "It is being sent right now; try again in a minute" };
  if (fulfillment.status === "SHIPPED" || fulfillment.status === "DELIVERED") return { ok: false, status: fulfillment.status, message: "It has already shipped and can no longer be cancelled" };
  if (!fulfillment.providerOrderId) {
    // Claimed atomically, so a send that starts at the same moment cannot slip through.
    const claimed = await prisma.podFulfillment.updateMany({ where: { id: fulfillmentId, status: { in: ["NEEDS_ATTENTION", "READY", "FAILED"] }, providerOrderId: null }, data: { status: "CANCELLED", nextAttemptAt: null, lastError: "Cancelled before it was sent to the print shop" } });
    return claimed.count === 1 ? { ok: true, status: "CANCELLED" } : { ok: false, status: fulfillment.status, message: "Its state changed meanwhile; refresh and try again" };
  }
  try {
    const adapter = podAdapter(fulfillment.provider);
    const mode = fulfillment.mode === "live" ? "live" : "draft";
    // An order the shop already failed and stopped (e.g. Gelato after a refused file) is only closed here.
    const current = fulfillment.status === "FAILED" ? await adapter.fetchStatus(fulfillment.providerOrderId, mode) : null;
    const state = current && previousOrderDead(fulfillment.provider, current) ? { ...current, status: "CANCELLED" as const } : await adapter.cancel(fulfillment.providerOrderId, mode);
    const saved = await saveState(fulfillmentId, { ...state, problem: null }, { nextAttemptAt: null }, { cancelledHere: true });
    return { ok: saved.status === "CANCELLED", status: saved.status, ...(saved.status === "CANCELLED" ? {} : { message: "The print shop did not cancel it" }) };
  } catch (reason) {
    const message = reason instanceof Error ? reason.message : "Unknown error";
    logPod("cancel failed", { fulfillmentId, provider: fulfillment.provider, message });
    return { ok: false, status: fulfillment.status, message };
  }
}

// Reads the latest status and tracking from the shop.
export async function syncFulfillment(fulfillmentId: string): Promise<SubmitResult> {
  const fulfillment = await prisma.podFulfillment.findUnique({ where: { id: fulfillmentId } });
  if (!fulfillment?.providerOrderId) return { ok: false, status: fulfillment?.status ?? "FAILED", message: "Not sent to the print shop yet" };
  // Each environment only updates its own print orders (the database is shared with the other one).
  if (fulfillment.mode !== podMode()) return { ok: false, status: fulfillment.status, message: `This is a ${fulfillment.mode === "live" ? "live" : "test (draft)"} print order; it is only updated by a ${fulfillment.mode === "live" ? "live" : "test"} environment` };
  try {
    const state = await podAdapter(fulfillment.provider).fetchStatus(fulfillment.providerOrderId, fulfillment.mode === "live" ? "live" : "draft");
    if (!state) {
      await prisma.podFulfillment.update({ where: { id: fulfillmentId }, data: { lastSyncedAt: new Date() } });
      return { ok: false, status: fulfillment.status, message: `${fulfillment.provider} has no status endpoint` };
    }
    const saved = await saveState(fulfillmentId, state);
    return { ok: true, status: saved.status };
  } catch (reason) {
    const message = reason instanceof Error ? reason.message : "Unknown error";
    logPod("status sync failed", { fulfillmentId, provider: fulfillment.provider, message });
    return { ok: false, status: fulfillment.status, message };
  }
}

// Problems that mean the print file itself is missing or wrong.
const ARTWORK_BLOCKERS = ["missing_photos", "print_file_required", "print_file_invalid"];
const NOT_SENT: PodFulfillmentStatus[] = ["NEEDS_ATTENTION", "READY", "FAILED"];

// An order item whose print files can still change (its print order was not sent).
async function editableItem(itemId: string) {
  const item = await prisma.orderItem.findUniqueOrThrow({ where: { id: itemId } });
  if (!item.podFulfillmentId) throw new Error("This item has no print order");
  const fulfillment = await prisma.podFulfillment.findUniqueOrThrow({ where: { id: item.podFulfillmentId } });
  if (fulfillment.mode !== podMode()) throw new Error(`This is a ${fulfillment.mode === "live" ? "live" : "test (draft)"} print order; its files can only be changed from a ${fulfillment.mode === "live" ? "live" : "test"} environment`);
  if (!NOT_SENT.includes(fulfillment.status)) throw new Error("The print order was already sent; files can no longer change");
  return { item, fulfillmentId: item.podFulfillmentId };
}

async function saveSlots(itemId: string, fulfillmentId: string, slots: ArtworkSlot[]) {
  await prisma.orderItem.update({ where: { id: itemId }, data: { podArtwork: slots as unknown as Prisma.InputJsonValue } });
  // Planning again checks the file's size against the shop's requirement.
  return refreshReadiness(fulfillmentId, { replan: true });
}

// Attaches (or replaces) a print file on one slot of an order item.
export async function attachPrintFile(itemId: string, input: { unit: number; area: string; url: string }) {
  const { item, fulfillmentId } = await editableItem(itemId);
  const slots = readArtwork(item.podArtwork);
  const index = slots.findIndex((slot) => slot.unit === input.unit && slot.area === input.area);
  // Card print files are made from the customer's design automatically; they cannot be replaced by hand.
  if (index >= 0 && slots[index].kind === "pages") throw new Error("This print file is made automatically from the customer's design and cannot be replaced");
  const slot: ArtworkSlot = { ...(index >= 0 ? slots[index] : { unit: input.unit, productRef: item.podProductRef, area: input.area }), url: input.url, source: "admin", adjusted: undefined };
  const next = index >= 0 ? slots.map((current, position) => (position === index ? slot : current)) : [...slots, slot];
  return saveSlots(itemId, fulfillmentId, next);
}

// Makes the print file of a phone case again from a photo an admin placed (the customer's own, or a corrected one they
// uploaded), at the exact size the print shop needs. Only while the print order was not sent, or was not produced. The
// customer's order, photo and design are not changed, and no stored file is overwritten: the new file is attached to
// the slot, and “Use customer's design” goes back.
export async function placePrintPhoto(itemId: string, input: { unit: number; area: string; photo: string; placement: PhotoPlacement }) {
  const { item, fulfillmentId } = await editableItem(itemId);
  const slots = readArtwork(item.podArtwork);
  const slot = slots.find((entry) => entry.unit === input.unit && entry.area === input.area);
  if (!slot || item.podProvider !== "PRINTEERS" || slot.fit !== "fill" || !slot.width || !slot.height) throw new Error("Only the photo of a phone case can be placed here");
  const file = (await uploadedFiles([input.photo])).get(input.photo);
  if (!file || !isCloudinaryUrl(input.photo) || !file.mimeType.startsWith("image/")) throw new Error("The photo must be an image uploaded to this shop");
  const placement = normalizePlacement(input.placement);
  const spec = { area: slot.area, kind: "photo" as const, photoIndex: 0, fit: "fill" as const, width: slot.width, height: slot.height, format: slot.format === "png" ? "png" as const : "jpg" as const, placement };
  const made = await renderPrintFile({ orderId: item.orderId, itemId, unit: slot.unit, area: slot.area, sourceUrl: input.photo, sourceSize: file.width && file.height ? file : null, spec });
  const problem = checkPrintFileSize({ fit: "fill", width: slot.width, height: slot.height }, made);
  if (problem) throw new Error(problem.message);
  const next: ArtworkSlot = { ...slot, url: made.url, source: "admin", verified: { width: made.width, height: made.height }, signature: undefined, adjusted: { photo: input.photo, placement } };
  return saveSlots(itemId, fulfillmentId, slots.map((entry) => (entry === slot ? next : entry)));
}

// Removes an admin's file so the print file is rendered again from the customer's design.
export async function resetPrintFile(itemId: string, input: { unit: number; area: string }) {
  const { item, fulfillmentId } = await editableItem(itemId);
  const next = readArtwork(item.podArtwork).map((slot) => (slot.unit === input.unit && slot.area === input.area && slot.source === "admin" ? { ...slot, url: null, source: null, verified: null, adjusted: undefined } : slot));
  return saveSlots(itemId, fulfillmentId, next);
}

// Saves card pages an admin rendered from the order's saved design (for orders whose
// pages were not saved at checkout). Only files uploaded to this site at the card's page size.
export async function attachDesignPages(itemId: string, pages: { side: CardDesignSide; url: string }[]) {
  const { item, fulfillmentId } = await editableItem(itemId);
  const card = asObject(asObject(item.personalization).card);
  const size = (CARD_SIZES.find((entry) => entry.id === asString(card.size)) || CARD_SIZES[0]).panel;
  const files = await uploadedFiles(pages.map((page) => page.url));
  const references = pages.map((page) => {
    const file = files.get(page.url);
    if (!file || file.width !== size.width || file.height !== size.height) throw new Error(`The ${PAGE_LABEL[page.side]} page must be an upload of ${size.width} × ${size.height} px`);
    return { label: PAGE_LABEL[page.side], side: page.side, url: page.url, width: file.width, height: file.height };
  });
  if (references.length !== 4) throw new Error("All 4 card pages are needed");
  return saveSlots(itemId, fulfillmentId, readArtwork(item.podArtwork).map((slot) => ({ ...slot, references })));
}

// ── Order status ─────────────────────────────────────────────────────────────

// Moves the order forward from the state of its print orders in the shop's current environment (real ones
// when live, test ones while testing; never the other kind). The customer sees the same progress.
export async function syncOrderStatus(orderId: string) {
  const order = await prisma.order.findUnique({ where: { id: orderId }, include: { fulfillments: true } });
  if (!order || !["PAID", "PROCESSING", "SHIPPED"].includes(order.status)) return;
  const mode = podMode();
  const next = STORED_STATUS[printStage(order.fulfillments.filter((item) => item.mode === mode))];
  const rank = { PAID: 0, PROCESSING: 1, SHIPPED: 2, DELIVERED: 3 } as const;
  if (next && rank[next] > rank[order.status as keyof typeof rank]) await prisma.order.update({ where: { id: orderId }, data: { status: next } });
}

// ── Triggers ─────────────────────────────────────────────────────────────────

// Called right after a payment is verified on the server (Stripe webhook / return,
// PayPal capture). Never throws: payment handling must not fail because of a print shop.
export async function handlePaidOrder(orderId: string) {
  try {
    const fulfillments = await prepareFulfillments(orderId);
    if (!podAutoSubmit()) return;
    // Different print shops are independent: send them in parallel (only print orders of this site's mode).
    await Promise.all(fulfillments.filter((item) => item.status === "READY" && item.mode === podMode()).map((item) => submitFulfillment(item.id)));
  } catch (reason) {
    logPod("handling a paid order failed", { orderId, message: reason instanceof Error ? reason.message : String(reason) });
  }
}

// For the payment routes: answers the payment provider straight away and lets the
// print shop work finish after the response (Vercel keeps the function alive with
// waitUntil; elsewhere the Node process simply continues). Anything not finished is
// picked up by the cron job.
export function handlePaidOrderInBackground(orderId: string) {
  const work = handlePaidOrder(orderId);
  waitUntil(work);
}

// Refreshes print orders whose status has not been read from the print shop for a while, so admin
// pages always show the latest status without anyone pressing a button (webhooks and the cron job
// do the same in the background). Bounded in number and time; a failed read changes nothing
// (syncFulfillment keeps the stored status and only records the error in the log).
// Print orders whose tracking is still worth reading: not delivered yet, and shipped less than
// TRACKING_WINDOW_DAYS ago (Prodigi and Printeers never report a delivery, so their shipped orders would
// otherwise be read for ever).
const TRACKING_WINDOW_DAYS = 45;
const trackable = (): Prisma.PodFulfillmentWhereInput => ({
  provider: { in: [...POD_PROVIDERS] },
  providerOrderId: { not: null },
  OR: [{ status: { in: ["SUBMITTED", "IN_PRODUCTION"] } }, { status: "SHIPPED", OR: [{ shippedAt: null }, { shippedAt: { gte: new Date(Date.now() - TRACKING_WINDOW_DAYS * 86_400_000) } }] }],
});

export async function syncStaleFulfillments({ maxAgeMs = 5 * 60_000, limit = 12, budgetMs = 6_000, orderIds }: { maxAgeMs?: number; limit?: number; budgetMs?: number; orderIds?: string[] } = {}) {
  const stale = await prisma.podFulfillment.findMany({
    where: { mode: podMode(), ...(orderIds ? { orderId: { in: orderIds } } : {}), AND: [trackable(), { OR: [{ lastSyncedAt: null }, { lastSyncedAt: { lt: new Date(Date.now() - maxAgeMs) } }] }] },
    orderBy: { lastSyncedAt: { sort: "asc", nulls: "first" } },
    take: limit,
    select: { id: true },
  });
  if (!stale.length) return 0;
  const work = Promise.all(stale.map((item) => syncFulfillment(item.id).catch(() => null)));
  await Promise.race([work, new Promise((resolve) => setTimeout(resolve, budgetMs))]);
  return stale.length;
}

// Periodic job (cron): prepares paid orders the payment hook missed, retries failed
// submissions, recovers interrupted ones and refreshes tracking.
// Paid orders of this site's payment environment that have no print orders yet (the cron prepares them; the
// admin page lists them).
export function unpreparedOrdersWhere(mode: PodMode): Prisma.OrderWhereInput {
  return { status: { in: [...PAID_ORDER] }, createdAt: { gte: POD_ENABLED_SINCE }, fulfillments: { none: {} }, payments: { some: { status: "SUCCEEDED", raw: { path: ["environment"], equals: paymentEnvironmentFor(mode) } } } };
}

export async function runPodMaintenance({ budgetMs = 45_000 } = {}) {
  const deadline = Date.now() + budgetMs;
  const report = { prepared: 0, rerendered: 0, submitted: 0, retried: 0, recovered: 0, synced: 0 };
  const left = () => Date.now() < deadline;
  // Every step below only concerns print orders of this site's mode (and orders paid in its environment).
  const mode = podMode();

  const unprepared = await prisma.order.findMany({ where: unpreparedOrdersWhere(mode), select: { id: true }, take: 20, orderBy: { createdAt: "asc" } });
  for (const order of unprepared) { if (!left()) break; await prepareFulfillments(order.id); report.prepared += 1; }

  const stale = await prisma.podFulfillment.findMany({ where: { mode, status: "SUBMITTING", updatedAt: { lt: new Date(Date.now() - 10 * 60_000) } }, take: 20 });
  for (const fulfillment of stale) {
    if (!left()) break;
    const found = await podAdapter(fulfillment.provider).findByReference(fulfillment.reference, fulfillment.mode === "live" ? "live" : "draft").catch(() => null);
    if (found) await saveState(fulfillment.id, found, { submittedAt: new Date() });
    else await prisma.podFulfillment.update({ where: { id: fulfillment.id }, data: { status: "FAILED", lastError: "The last submission was interrupted; it will be retried", nextAttemptAt: new Date() } });
    report.recovered += 1;
  }

  // Print files that could not be made (e.g. image storage briefly unavailable) are tried again, and
  // Prodigi card orders still waiting for a hand-made file (planned before card files were made
  // automatically) are planned again so their file is composed and they are sent.
  const unrendered = await prisma.podFulfillment.findMany({ where: { mode, status: "NEEDS_ATTENTION", updatedAt: { lt: new Date(Date.now() - 5 * 60_000) }, OR: [
    { items: { some: { podIssues: { array_contains: [{ code: "print_file_render_failed" }] } } } },
    // A calendar PDF the print shop could not download (e.g. Cloudinary blocking PDF delivery until the
    // setting is turned on) is checked again, so it goes out once the link works.
    { items: { some: { podIssues: { array_contains: [{ code: "print_file_unreachable" }] } } } },
    // Orders held for a small photo under the old rules: a small photo no longer holds an order.
    { items: { some: { podIssues: { array_contains: [{ code: "low_resolution", severity: "warning" }] } } } },
    // Calendar orders placed before calendar PDFs were made automatically: planned again so the PDF is made.
    { provider: "GELATO", items: { some: { podIssues: { array_contains: [{ code: "print_file_required" }] } } } },
    { provider: "PRODIGI", items: { some: { podIssues: { array_contains: [{ code: "print_file_required" }] } } } },
  ] }, select: { id: true }, take: 10 });
  for (const fulfillment of unrendered) { if (!left()) break; await refreshReadiness(fulfillment.id, { replan: true }); report.rerendered += 1; }

  const due: PodFulfillment[] = await prisma.podFulfillment.findMany({ where: { mode, OR: [{ status: "FAILED", nextAttemptAt: { lte: new Date() } }, ...(podAutoSubmit() ? [{ status: "READY" as const }] : [])] }, take: 20, orderBy: { updatedAt: "asc" } });
  for (const fulfillment of due) {
    if (!left()) break;
    const result = await submitFulfillment(fulfillment.id);
    if (fulfillment.status === "FAILED") report.retried += 1; else if (result.ok) report.submitted += 1;
  }

  const active = await prisma.podFulfillment.findMany({ where: { mode, AND: [trackable(), { OR: [{ lastSyncedAt: null }, { lastSyncedAt: { lt: new Date(Date.now() - 3 * 3_600_000) } }] }] }, take: 40, orderBy: { lastSyncedAt: { sort: "asc", nulls: "first" } } });
  for (const fulfillment of active) { if (!left()) break; if ((await syncFulfillment(fulfillment.id)).ok) report.synced += 1; }
  return report;
}

export type { PodMode };
