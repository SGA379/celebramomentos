import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { requireAdmin } from "@/lib/server/auth";
import { handleApiError, jsonError } from "@/lib/server/http";
import { prisma } from "@/lib/server/prisma";
import { itemCustomization } from "@/lib/server/orders";
import { MAX_STORED_ZOOM } from "@/lib/photo-frame";
import { podAutoSubmit, podMode, webhookSecret } from "@/lib/pod/config";
import { attachDesignPages, attachPrintFile, cancelFulfillment, confirmDraft, orderPaymentState, placePrintPhoto, prepareFulfillments, unpreparedOrdersWhere, readArtwork, readIssues, refreshReadiness, recordManualSubmission, resendFulfillment, resetPrintFile, strandedInTest, submitFulfillment, syncFulfillment, syncStaleFulfillments, takeOverFulfillment } from "@/lib/pod/fulfillment";
import { podAdapter } from "@/lib/pod/providers";
import { checkGelatoApi } from "@/lib/pod/providers/gelato";
import { checkPrintfulApi } from "@/lib/pod/providers/printful";
import { itemShipping, latestEvent, readTracking } from "@/lib/pod/tracking";
import { registerWebhook, webhookSetupState } from "@/lib/pod/webhooks";
import { POD_PROVIDERS } from "@/lib/products";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const STATUSES = ["NEEDS_ATTENTION", "READY", "SUBMITTING", "SUBMITTED", "IN_PRODUCTION", "SHIPPED", "DELIVERED", "CANCELLED", "FAILED"] as const;

const actionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("submit"), id: z.string().cuid(), allowWarnings: z.boolean().optional() }),
  z.object({ action: z.literal("sync"), id: z.string().cuid() }),
  z.object({ action: z.literal("recheck"), id: z.string().cuid() }),
  z.object({ action: z.literal("confirm"), id: z.string().cuid() }),
  z.object({ action: z.literal("cancel"), id: z.string().cuid() }),
  z.object({ action: z.literal("resend"), id: z.string().cuid() }),
  z.object({ action: z.literal("take_over"), id: z.string().cuid() }),
  // An order the admin placed by hand in the print shop's dashboard (lib/pod/fulfillment.ts recordManualSubmission).
  z.object({ action: z.literal("record_manual"), id: z.string().cuid(), providerOrderId: z.string().trim().min(3).max(120), submittedAt: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:\d{2})?)?$/, "Give the date as YYYY-MM-DD"), note: z.string().trim().max(500).optional() }),
  z.object({ action: z.literal("prepare"), orderId: z.string().cuid() }),
  z.object({ action: z.literal("register_webhook"), provider: z.literal("PRINTFUL") }),
  z.object({ action: z.literal("attach"), itemId: z.string().cuid(), unit: z.number().int().min(0).max(50), area: z.string().trim().min(1).max(40), url: z.string().trim().url().max(2000).refine((value) => value.startsWith("https://"), "The print file must be an https:// URL") }),
  z.object({ action: z.literal("reset"), itemId: z.string().cuid(), unit: z.number().int().min(0).max(50), area: z.string().trim().min(1).max(40) }),
  // A phone case photo placed again by an admin (lib/pod/fulfillment.ts placePrintPhoto).
  z.object({ action: z.literal("place"), itemId: z.string().cuid(), unit: z.number().int().min(0).max(50), area: z.string().trim().min(1).max(40), photo: z.string().trim().url().max(2000).startsWith("https://"), placement: z.object({ fit: z.enum(["contain", "cover"]), zoom: z.number().min(1).max(MAX_STORED_ZOOM), x: z.number().min(0).max(1), y: z.number().min(0).max(1), background: z.enum(["blur", "plain"]) }) }),
  z.object({ action: z.literal("design"), itemId: z.string().cuid(), pages: z.array(z.object({ side: z.enum(["front", "inside-left", "inside-right", "back"]), url: z.string().trim().url().max(2000).startsWith("https://") })).length(4) }),
]);

// The card design saved with a card item, so the admin page can render its pages again.
function savedCard(personalization: Prisma.JsonValue | null) {
  const value = personalization && typeof personalization === "object" && !Array.isArray(personalization) ? (personalization as Record<string, Prisma.JsonValue>).card : null;
  return value && typeof value === "object" && !Array.isArray(value) ? value : null;
}

// The customer's uploaded photos of a catalog item, in order (empty places stay null so
// a calendar's month numbers are kept), and the kind of product.
function savedPhotos(personalization: Prisma.JsonValue | null) {
  const product = personalization && typeof personalization === "object" && !Array.isArray(personalization) ? (personalization as Record<string, Prisma.JsonValue>).product : null;
  if (!product || typeof product !== "object" || Array.isArray(product)) return { kind: null, photos: [] as (string | null)[] };
  const photos = Array.isArray(product.photos) ? product.photos.map((photo) => (typeof photo === "string" && photo.startsWith("https://") ? photo : null)) : [];
  return { kind: typeof product.productKind === "string" ? product.productKind : null, photos };
}

// Print orders for the admin dashboard, with the setup state of each shop (never the credentials).
export async function GET(request: NextRequest) {
  const { error } = await requireAdmin(["OWNER", "ADMIN", "EDITOR"]);
  if (error) return error;
  const params = request.nextUrl.searchParams;
  const provider = params.get("provider");
  const status = params.get("status");
  const search = params.get("q")?.trim();
  const where: Prisma.PodFulfillmentWhereInput = {
    ...(provider && (POD_PROVIDERS as readonly string[]).includes(provider) ? { provider: provider as (typeof POD_PROVIDERS)[number] } : {}),
    ...(status && (STATUSES as readonly string[]).includes(status) ? { status: status as (typeof STATUSES)[number] } : {}),
    ...(search ? { OR: [{ reference: { contains: search, mode: "insensitive" } }, { providerOrderId: { contains: search } }, { order: { email: { contains: search, mode: "insensitive" } } }, { order: { number: { contains: search, mode: "insensitive" } } }] } : {}),
  };
  try {
    // Statuses come from the print shops: anything not read for a few minutes is refreshed first.
    await syncStaleFulfillments();
    const [fulfillments, counts, unprepared] = await Promise.all([
      prisma.podFulfillment.findMany({ where, include: { order: { select: { id: true, number: true, email: true, status: true, totalCents: true, createdAt: true, shippingAddress: true, payments: { where: { status: "SUCCEEDED" }, select: { status: true, raw: true } } } }, items: { select: { id: true, name: true, quantity: true, podProductRef: true, podArtwork: true, podIssues: true, personalization: true } } }, orderBy: { createdAt: "desc" }, take: 100 }),
      prisma.podFulfillment.groupBy({ by: ["status"], _count: { _all: true }, orderBy: { status: "asc" } }),
      // Only orders paid in this site's payment environment can get print orders (lib/pod/fulfillment.ts).
      prisma.order.findMany({ where: unpreparedOrdersWhere(podMode()), select: { id: true, number: true, email: true, createdAt: true, totalCents: true }, orderBy: { createdAt: "desc" }, take: 50 }),
    ]);
    const mode = podMode();
    return NextResponse.json({
      config: {
        mode,
        autoSubmit: podAutoSubmit(),
        webhooks: Boolean(webhookSecret()),
        cron: Boolean(process.env.CRON_SECRET && process.env.CRON_SECRET.trim().length >= 16),
        webhookSetup: await webhookSetupState(),
        apiHealth: Object.fromEntries(await Promise.all([["GELATO", checkGelatoApi()], ["PRINTFUL", checkPrintfulApi()]].map(async ([name, check]) => [name, await check]))),
        providers: Object.fromEntries(POD_PROVIDERS.map((name) => [name, podAdapter(name).configurationProblem(mode)])),
        // Something other than this live site writing test print orders or payments to this database (read only).
      },
      counts: Object.fromEntries(counts.map((row) => [row.status, row._count._all])),
      unprepared,
      fulfillments: fulfillments.map(({ lastResponse: _lastResponse, order: { payments, ...order }, ...item }) => {
        const tracking = readTracking(item.tracking);
        const shipping = new Map(itemShipping(tracking, item.items.map((line) => line.id)).map((entry) => [entry.itemId, entry]));
        return {
          ...item,
          order,
          stranded: strandedInTest(item, orderPaymentState({ status: order.status, payments }, "live")),
          tracking,
          latestEvent: latestEvent(tracking),
          items: item.items.map(({ personalization, ...line }) => { const design = itemCustomization(personalization); return { ...line, shipping: shipping.get(line.id) ?? null, podArtwork: readArtwork(line.podArtwork), podIssues: readIssues(line.podIssues), card: savedCard(personalization), ...savedPhotos(personalization), preview: design.preview, detail: design.detail, options: design.options }; }),
        };
      }),
    });
  } catch (reason) {
    return handleApiError(reason);
  }
}

export async function POST(request: NextRequest) {
  const { error, admin } = await requireAdmin(["OWNER", "ADMIN"]);
  if (error) return error;
  try {
    const input = actionSchema.parse(await request.json());
    let result: unknown;
    switch (input.action) {
      case "submit": result = await submitFulfillment(input.id, { allowWarnings: input.allowWarnings }); break;
      case "sync": result = await syncFulfillment(input.id); break;
      case "recheck": result = await refreshReadiness(input.id, { replan: true }); break;
      case "confirm": result = await confirmDraft(input.id); break;
      case "cancel": result = await cancelFulfillment(input.id); break;
      case "resend": result = await resendFulfillment(input.id); break;
      case "take_over": result = await takeOverFulfillment(input.id); break;
      // A date without a time is taken as noon UTC of that day, so it reads as the same day everywhere.
      case "record_manual": result = await recordManualSubmission(input.id, { providerOrderId: input.providerOrderId, submittedAt: new Date(input.submittedAt.length === 10 ? `${input.submittedAt}T12:00:00Z` : input.submittedAt), dateOnly: input.submittedAt.length === 10, note: input.note || null }, { id: admin!.id.startsWith("local") ? null : admin!.id, email: admin!.email ?? null, name: admin!.name ?? null }); break;
      case "prepare": result = await prepareFulfillments(input.orderId); break;
      case "register_webhook": result = await registerWebhook(input.provider); break;
      case "attach": result = await attachPrintFile(input.itemId, { unit: input.unit, area: input.area, url: input.url }); break;
      case "place": result = await placePrintPhoto(input.itemId, { unit: input.unit, area: input.area, photo: input.photo, placement: input.placement }); break;
      case "reset": result = await resetPrintFile(input.itemId, { unit: input.unit, area: input.area }); break;
      case "design": result = await attachDesignPages(input.itemId, input.pages); break;
    }
    const entityId = "id" in input ? input.id : "orderId" in input ? input.orderId : "itemId" in input ? input.itemId : input.provider;
    await prisma.auditLog.create({ data: { adminUserId: admin!.id.startsWith("local") ? null : admin!.id, action: `POD_${input.action.toUpperCase()}`, entity: "PodFulfillment", entityId, metadata: input.action === "record_manual" ? { action: input.action, providerOrderId: input.providerOrderId, submittedAt: input.submittedAt, note: input.note || null, adminEmail: admin!.email ?? null, result: result as Prisma.InputJsonValue } : input.action === "place" ? { action: input.action, unit: input.unit, area: input.area, photo: input.photo, placement: input.placement } : { action: input.action } } });
    const failed = result && typeof result === "object" && "ok" in result && (result as { ok: boolean }).ok === false;
    return NextResponse.json({ result }, { status: failed ? 409 : 200 });
  } catch (reason) {
    if (reason instanceof Error && !(reason instanceof z.ZodError) && !("code" in reason)) return jsonError(reason.message, 400);
    return handleApiError(reason);
  }
}
