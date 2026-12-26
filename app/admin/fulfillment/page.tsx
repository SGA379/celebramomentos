"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AdminPageHeader, AdminShell } from "@/components/admin";
import { AdminCasePhoto } from "@/components/admin-case-photo";
import { OptionChips, Thumb } from "@/components/admin-ui";
import { cloudinaryFilePath } from "@/lib/cloudinary-file";
import { BrandLoader } from "@/components/loading";
import { Price, Spinner, StatusBadge, Toast } from "@/components/site";
import { podProviderLabel, POD_PROVIDER_LABELS, type PodProvider } from "@/lib/products";
import type { PhotoPlacement } from "@/lib/photo-frame";
import type { CardCustomization } from "@/lib/store";
import { uploadErrorMessage, uploadFile } from "@/lib/upload-client";
import { MAX_FILE_BYTES, uploadProblem, type UploadKind } from "@/lib/upload-rules";

type Issue = { code: string; severity: "blocker" | "warning" | "info"; message: string };
type Reference = { label: string; side?: string; url: string; width?: number; height?: number };
type Slot = { unit: number; productRef: string | null; area: string; url: string | null; source: "design" | "customer" | "admin" | null; kind?: "photo" | "pages" | "admin" | "calendar"; description?: string; width?: number; height?: number; format?: string; fit?: "fill" | "pad" | "aspect" | "original"; original?: string | null; verified?: { width: number; height: number } | null; references?: Reference[]; pages?: number; adjusted?: { photo: string; placement: PhotoPlacement } };
type Item = { id: string; name: string; quantity: number; podProductRef: string | null; podArtwork: Slot[]; podIssues: Issue[]; card: CardCustomization | null; kind: string | null; photos: (string | null)[]; preview: string | null; detail: string | null; options: { name: string; value: string }[]; shipping: { state: "pending" | "shipped" | "delivered"; shipmentIds: string[] } | null };
type TrackingEvent = { at: string | null; description: string; location: string | null };
type Shipment = { id: string; carrier: string | null; service: string | null; trackingNumber: string | null; trackingUrl: string | null; status: string; shippedAt: string | null; deliveredAt: string | null; estimatedDelivery: { from: string | null; to: string | null } | null; location: string | null; items: { itemId: string | null; sku?: string | null; quantity: number | null }[]; events: TrackingEvent[] };
// An order an admin placed by hand at the print shop (lib/pod/tracking.ts ManualSubmission).
type Manual = { providerOrderId: string; kind: "order" | "replacement"; submittedAt: string; recordedAt: string; recordedBy: { id: string | null; email: string | null; name: string | null }; replaces: string | null; providerStatus: string | null; note: string | null };
type Tracking = { shipments: Shipment[]; estimatedDelivery: { from: string | null; to: string | null } | null; expectedDispatch: string | null; history?: TrackingEvent[]; manual?: Manual[] };
type Fulfillment = {
  id: string; provider: string; status: string; mode: string; stranded: boolean; reference: string; providerOrderId: string | null; providerStatus: string | null;
  carrier: string | null; trackingNumber: string | null; trackingUrl: string | null; attempts: number; lastError: string | null; nextAttemptAt: string | null;
  submittedAt: string | null; shippedAt: string | null; deliveredAt: string | null; lastSyncedAt: string | null; createdAt: string;
  tracking: Tracking; latestEvent: (TrackingEvent & { shipmentId: string }) | null;
  order: { id: string; number: string; email: string; status: string; totalCents: number; createdAt: string; shippingAddress: Record<string, string> };
  items: Item[];
};
type ApiHealth = { state: "connected" | "not_configured" | "unavailable"; detail: string };
type Data = { config?: { apiHealth?: Partial<Record<PodProvider, ApiHealth>> }; counts: Record<string, number>; unprepared: { id: string; number: string; email: string; createdAt: string; totalCents: number }[]; fulfillments: Fulfillment[] };

const STATUS_LABEL: Record<string, string> = { NEEDS_ATTENTION: "Needs attention", READY: "Ready", SUBMITTING: "Sending", SUBMITTED: "Sent", IN_PRODUCTION: "In production", SHIPPED: "Shipped", DELIVERED: "Delivered", CANCELLED: "Cancelled", FAILED: "Failed" };
const STATUS_TONE: Record<string, "green" | "amber" | "rose" | "slate"> = { NEEDS_ATTENTION: "amber", READY: "slate", SUBMITTING: "slate", SUBMITTED: "green", IN_PRODUCTION: "green", SHIPPED: "green", DELIVERED: "green", CANCELLED: "rose", FAILED: "rose" };
const PROVIDERS = Object.keys(POD_PROVIDER_LABELS) as PodProvider[];
const date = (value: string | null) => (value ? new Date(value).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "—");
const day = (value: string | null) => (value ? new Date(value).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : null);
const dateRange = (range: { from: string | null; to: string | null } | null) => (range ? [day(range.from), day(range.to)].filter(Boolean).filter((value, index, list) => list.indexOf(value) === index).join(" – ") || null : null);
const SHIPMENT_LABEL: Record<string, string> = { pending: "Being prepared", shipped: "Shipped", in_transit: "In transit", delivered: "Delivered", returned: "Returned", cancelled: "Cancelled", unknown: "Unknown" };
const SHIPMENT_TONE: Record<string, "green" | "amber" | "rose" | "slate"> = { pending: "slate", shipped: "green", in_transit: "green", delivered: "green", returned: "rose", cancelled: "rose", unknown: "slate" };
// Downloads go through the admin API (lib/server/cloudinary.ts): the file exactly as stored, never a re-encoded copy.
const downloadHref = (itemId: string, url: string) => `/api/admin/pod/download?item=${encodeURIComponent(itemId)}&url=${encodeURIComponent(url)}`;
const photosZipHref = (itemId: string) => `/api/admin/pod/download?item=${encodeURIComponent(itemId)}&all=photos`;
// Delivery column: delivered date, else the shop's estimate.
const deliveryText = (item: Fulfillment) => (item.deliveredAt ? `Delivered ${day(item.deliveredAt)}` : dateRange(item.tracking.estimatedDelivery) ? `Est. ${dateRange(item.tracking.estimatedDelivery)}` : "—");

export default function AdminFulfillmentPage() {
  const [data, setData] = useState<Data | null>(null);
  const [loadError, setLoadError] = useState("");
  const [provider, setProvider] = useState<PodProvider | "">("");
  const [status, setStatus] = useState("");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [busy, setBusy] = useState("");
  const [toast, setToast] = useState("");

  const load = useCallback(async () => {
    setLoadError("");
    try {
      const params = new URLSearchParams({ ...(provider ? { provider } : {}), ...(status ? { status } : {}), ...(query.trim() ? { q: query.trim() } : {}) });
      const response = await fetch(`/api/admin/pod?${params}`, { cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Unable to load print orders");
      setData(body);
    } catch (reason) {
      setLoadError(reason instanceof Error ? reason.message : "Unable to load print orders");
    }
  }, [provider, status, query]);
  useEffect(() => { void load(); }, [load]);
  // Opened from an order (/admin/fulfillment?q=CM-…): show that order's print orders.
  useEffect(() => { const given = new URLSearchParams(window.location.search).get("q"); if (given) setQuery(given.slice(0, 120)); }, []);

  // True when it was done; a refusal is shown as a message.
  const act = async (label: string, payload: Record<string, unknown>, success: string) => {
    setBusy(label);
    try {
      const response = await fetch("/api/admin/pod", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      const body = await response.json();
      const message = body.result?.message || body.error;
      if (!response.ok) throw new Error(message || "The action failed");
      setToast(success);
      await load();
      return true;
    } catch (reason) {
      setToast(`Unable to complete: ${reason instanceof Error ? reason.message : "try again"}`);
      await load();
      return false;
    } finally {
      setBusy("");
    }
  };

  const selected = data?.fulfillments.find((item) => item.id === selectedId) || null;

  return <AdminShell><AdminPageHeader eyebrow="FULFILMENT" title="Print orders" body="Paid orders split by print shop (Prodigi, Gelato, Printful, Printeers): what was sent, its status and tracking, and anything that needs you." />


    {/* Print shops whose API rejects our credentials: their orders fail until the setting is fixed. */}
    {data?.config?.apiHealth && Object.entries(data.config.apiHealth).some(([, health]) => health && health.state !== "connected") && <section role="alert" className="mt-4 rounded-2xl border border-[#f3c6c2] bg-[#fff0e8] p-4 text-xs font-bold text-[#c94758]">
      {Object.entries(data.config.apiHealth).filter(([, health]) => health && health.state !== "connected").map(([name, health]) => <p key={name}>{POD_PROVIDER_LABELS[name as PodProvider]}: {health!.detail}</p>)}
    </section>}

    {data && data.unprepared.length > 0 && <section className="mt-4 rounded-2xl border border-[#e4e7ee] bg-white p-4">
      <p className="text-sm font-black">Paid orders without print orders ({data.unprepared.length})</p>
      <p className="mt-1 text-xs text-[#737b90]">Usually orders from before print-on-demand was set up. Create their print orders only if they were not already made by hand.</p>
      <div className="mt-3 flex flex-wrap gap-2">{data.unprepared.slice(0, 12).map((order) => <button key={order.id} type="button" disabled={Boolean(busy)} onClick={() => { if (window.confirm(`Create print orders for ${order.number}?`)) void act(`prepare-${order.id}`, { action: "prepare", orderId: order.id }, `Print orders created for ${order.number}`); }} className="rounded-full border border-[#dfd3cc] px-3 py-1.5 text-[11px] font-black disabled:opacity-50">{busy === `prepare-${order.id}` ? <Spinner size={12} /> : "+"} {order.number}</button>)}</div>
    </section>}

    <div className="mt-6 flex flex-wrap items-center gap-2">
      <select value={provider} onChange={(event) => setProvider(event.target.value as PodProvider | "")} className="rounded-full border border-[#e4e7ee] bg-white px-3 py-2 text-xs font-black" aria-label="Print shop"><option value="">All print shops</option>{PROVIDERS.map((name) => <option key={name} value={name}>{POD_PROVIDER_LABELS[name]}</option>)}</select>
      {["", ...Object.keys(STATUS_LABEL)].map((value) => <button key={value || "all"} type="button" onClick={() => setStatus(value)} aria-pressed={status === value} className={`rounded-full border px-3 py-2 text-xs font-black ${status === value ? "border-[#182443] bg-[#182443] text-white" : "border-[#e4e7ee] bg-white text-[#59627b]"}`}>{value ? STATUS_LABEL[value] : "All"}{value && data?.counts[value] ? ` ${data.counts[value]}` : ""}</button>)}
      <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Order number, email or shop id" className="ml-auto min-w-[220px] rounded-full border border-[#e4e7ee] bg-white px-4 py-2 text-xs" aria-label="Search" />
    </div>

    <section className="mt-4 overflow-hidden rounded-2xl border border-[#e4e7ee] bg-white">
      {loadError ? <div role="alert" className="flex items-center justify-between p-6 text-sm font-bold text-[#c94758]"><span>{loadError}</span><button type="button" onClick={() => void load()} className="rounded-full border border-[#dfd3cc] px-4 py-2 text-xs font-black text-[#182443]">Retry</button></div>
        : !data ? <BrandLoader label="Loading print orders…" />
        : !data.fulfillments.length ? <p className="p-10 text-center text-sm font-black text-[#737b90]">No print orders{provider || status || query ? " match these filters" : " yet — they appear here after a payment is verified"}.</p>
        : <div className="overflow-x-auto"><table className="w-full min-w-[1040px] text-left"><thead><tr className="border-b border-[#e4e7ee] bg-[#fafbfc] text-[10px] uppercase tracking-[.14em] text-[#9297a4]"><th className="px-5 py-3">Order</th><th className="px-5 py-3">Print shop</th><th className="px-5 py-3">Status</th><th className="px-5 py-3">Shop order</th><th className="px-5 py-3">Tracking</th><th className="px-5 py-3">Delivery</th><th className="px-5 py-3">Last problem</th></tr></thead>
          <tbody>{data.fulfillments.map((item) => <tr key={item.id} onClick={() => setSelectedId(item.id)} className="cursor-pointer border-b border-[#eef0f4] text-sm hover:bg-[#fafbfc]">
            <td className="px-5 py-4"><span className="block font-black">{item.order.number}</span><span className="block text-[11px] text-[#9297a4]">{item.order.email} · {date(item.order.createdAt)}</span></td>
            <td className="whitespace-nowrap px-5 py-4 font-bold">{podProviderLabel(item.provider)}{item.mode === "draft" && <span className="ml-2 rounded bg-[#fff6e0] px-1.5 py-0.5 text-[10px] font-black text-[#8a5a00]">DRAFT</span>}{item.stranded && <span className="ml-1 rounded bg-[#fff0e8] px-1.5 py-0.5 text-[10px] font-black text-[#c94758]">PAID, NOT SENT</span>}{item.tracking.manual?.length ? <span className="ml-1 rounded bg-[#e8f5ed] px-1.5 py-0.5 text-[10px] font-black text-[#24714b]" title={item.tracking.manual.map((entry) => `${entry.providerOrderId} · ${day(entry.submittedAt)}`).join("\n")}>{item.tracking.manual.some((entry) => entry.kind === "order") ? "SENT BY HAND" : "REPLACEMENT BY HAND"}</span> : null}</td>
            <td className="whitespace-nowrap px-5 py-4"><StatusBadge tone={STATUS_TONE[item.status]}>{STATUS_LABEL[item.status]}</StatusBadge></td>
            <td className="px-5 py-4 text-xs"><span className="block font-bold">{item.providerOrderId || "—"}</span><span className="text-[#9297a4]">{item.providerStatus || ""}</span></td>
            <td className="px-5 py-4 text-xs">{item.trackingUrl ? <a href={item.trackingUrl} target="_blank" rel="noreferrer" onClick={(event) => event.stopPropagation()} className="font-black text-[#ee5264] underline">{item.trackingNumber || "Track"}</a> : item.trackingNumber || "—"}
              {item.carrier && <span className="block text-[#9297a4]">{item.carrier}</span>}
              {item.tracking.shipments.length > 1 && <span className="block font-bold text-[#59627b]">{item.tracking.shipments.length} shipments</span>}
              {item.latestEvent && <span className="block max-w-[220px] truncate text-[#59627b]" title={item.latestEvent.description}>{day(item.latestEvent.at) ? `${day(item.latestEvent.at)}: ` : ""}{item.latestEvent.description}</span>}</td>
            <td className="whitespace-nowrap px-5 py-4 text-xs">{deliveryText(item)}<span className="block text-[#9297a4]">Synced {date(item.lastSyncedAt)}</span></td>
            <td className="max-w-[260px] truncate px-5 py-4 text-xs text-[#c94758]" title={item.lastError || ""}>{item.lastError || ""}</td>
          </tr>)}</tbody></table></div>}
    </section>
    {selected && <Detail item={selected} mode={selected.mode === "live" ? "live" : "draft"} busy={busy} onClose={() => setSelectedId(null)} act={act} onToast={setToast} />}
    {toast && <Toast message={toast} onClose={() => setToast("")} />}
  </AdminShell>;
}

function Detail({ item, mode, busy, onClose, act, onToast }: { item: Fulfillment; mode: "draft" | "live"; busy: string; onClose: () => void; act: (label: string, payload: Record<string, unknown>, success: string) => Promise<boolean>; onToast: (message: string) => void }) {
  const issues = item.items.flatMap((line) => line.podIssues);
  const onlyWarnings = issues.some((issue) => issue.severity === "warning") && issues.every((issue) => issue.severity !== "blocker");
  // A print order the shop already has (and failed or cancelled) is not sent again under the same reference:
  // it is resent as a new order after the cause is fixed.
  // A test (draft) print order is never sent from the live site; a stranded one is taken over first.
  // Placed by hand at the shop: this site never sends it again (lib/pod/fulfillment.ts sentByHandRefusal).
  const byHand = Boolean(item.tracking.manual?.length);
  const canSend = !byHand && !item.stranded && !item.providerOrderId && (item.status === "READY" || item.status === "FAILED" || (item.status === "NEEDS_ATTENTION" && onlyWarnings));
  const canResend = !byHand && !item.stranded && Boolean(item.providerOrderId) && ["FAILED", "CANCELLED"].includes(item.status) && !item.shippedAt;
  const address = item.order.shippingAddress || {};
  const button = (label: string, text: string, payload: Record<string, unknown>, success: string, tone = "bg-[#182443] text-white", confirm?: string) => <button type="button" disabled={Boolean(busy)} onClick={() => { if (confirm && !window.confirm(confirm)) return; void act(label, payload, success); }} className={`inline-flex items-center gap-2 rounded-full px-4 py-2.5 text-xs font-black disabled:opacity-50 ${tone}`}>{busy === label && <Spinner size={13} />}{text}</button>;

  return <div className="fixed inset-0 z-50"><button className="absolute inset-0 bg-[#182443]/25" onClick={onClose} aria-label="Close" />
    <section className="absolute bottom-0 right-0 top-0 w-full max-w-[560px] overflow-y-auto bg-white p-6 shadow-2xl sm:p-8">
      <button type="button" onClick={onClose} className="float-right text-xs font-black text-[#737b90]">Close</button>
      <p className="pt-8 text-[10px] font-black tracking-widest text-[#ee5264]">{podProviderLabel(item.provider).toUpperCase()} · {item.mode === "draft" ? "DRAFT" : "LIVE"}</p>
      <h2 className="mt-2 text-2xl font-black">{item.order.number}</h2>
      <div className="mt-3 flex flex-wrap items-center gap-2"><StatusBadge tone={STATUS_TONE[item.status]}>{STATUS_LABEL[item.status]}</StatusBadge><Price value={item.order.totalCents / 100} /><span className="text-xs text-[#737b90]">Order {item.order.status.toLowerCase()}</span></div>
      <dl className="mt-5 grid grid-cols-[130px_1fr] gap-x-3 gap-y-1.5 text-xs">
        <dt className="font-black text-[#9297a4]">Reference</dt><dd className="break-all">{item.reference}</dd>
        <dt className="font-black text-[#9297a4]">Shop order id</dt><dd className="break-all">{item.providerOrderId || "—"} {item.providerStatus && <span className="text-[#9297a4]">({item.providerStatus})</span>}</dd>
        <dt className="font-black text-[#9297a4]">Tracking</dt><dd>{item.trackingUrl ? <a href={item.trackingUrl} target="_blank" rel="noreferrer" className="font-black text-[#ee5264] underline">{item.trackingNumber || item.trackingUrl}</a> : item.trackingNumber || "—"}{item.carrier && ` · ${item.carrier}`}</dd>
        <dt className="font-black text-[#9297a4]">Shipped</dt><dd>{day(item.shippedAt) || "—"}</dd>
        <dt className="font-black text-[#9297a4]">Delivery</dt><dd>{item.deliveredAt ? `Delivered ${day(item.deliveredAt)}` : dateRange(item.tracking.estimatedDelivery) ? `Estimated ${dateRange(item.tracking.estimatedDelivery)}` : "No estimate from the print shop"}{item.tracking.expectedDispatch && !item.shippedAt ? ` · dispatch expected ${day(item.tracking.expectedDispatch)}` : ""}</dd>
        {item.latestEvent && <><dt className="font-black text-[#9297a4]">Latest event</dt><dd>{date(item.latestEvent.at)} · {item.latestEvent.description}{item.latestEvent.location ? ` (${item.latestEvent.location})` : ""}</dd></>}
        <dt className="font-black text-[#9297a4]">Ship to</dt><dd>{[address.recipient || address.name, address.address, `${address.postalCode || ""} ${address.city || ""}`.trim(), address.country].filter(Boolean).join(", ")}</dd>
        <dt className="font-black text-[#9297a4]">Attempts</dt><dd>{item.attempts}{item.nextAttemptAt && ` · next try ${date(item.nextAttemptAt)}`}</dd>
        <dt className="font-black text-[#9297a4]">Sent / synced</dt><dd>{date(item.submittedAt)} / {date(item.lastSyncedAt)}</dd>
      </dl>
      {item.lastError && <p role="alert" className="mt-4 rounded-xl bg-[#fff0e8] p-3 text-xs font-bold text-[#c94758]">{item.lastError}</p>}
      {item.stranded && <div className="mt-4 rounded-xl bg-[#fff6e0] p-3 text-xs text-[#8a5a00]"><p className="font-black">The customer paid for this order, but a test environment holds its print order.</p><p className="mt-1">The live site cannot send, resend or refresh it until you take it over. Taking it over sends nothing and does not touch the payment; it is refused if {podProviderLabel(item.provider)} could still produce the old order.</p></div>}

      <div className="mt-5 flex flex-wrap gap-2">
        {item.stranded && !byHand && button("take-over", "Take over on the live site", { action: "take_over", id: item.id }, "Taken over: check the print files, then send it", "bg-[#ee5264] text-white", `Move the print order of ${item.order.number} to the live site? Nothing is sent to ${podProviderLabel(item.provider)} yet.`)}
        {canSend && button("send", item.status === "FAILED" ? "Retry now" : onlyWarnings && item.status === "NEEDS_ATTENTION" ? "Send anyway" : "Send to print shop", { action: "submit", id: item.id, allowWarnings: onlyWarnings }, "Sent to the print shop", "bg-[#ee5264] text-white", mode === "live" ? "This creates a real, paid order at the print shop. Continue?" : undefined)}
        {canResend && button("resend", "Resend as new order", { action: "resend", id: item.id }, "Resent to the print shop as a new order", "bg-[#ee5264] text-white", `${podProviderLabel(item.provider)} did not produce order ${item.providerOrderId}. Make the print files again and send a NEW ${mode === "live" ? "real, paid " : "test "}order to ${podProviderLabel(item.provider)}? The previous order is checked first and must be cancelled there. The customer is not charged again.`)}
        {!item.stranded && ["NEEDS_ATTENTION", "READY", "FAILED"].includes(item.status) && !item.providerOrderId && button("recheck", "Check again", { action: "recheck", id: item.id }, "Checked again", "border border-[#dfd3cc] text-[#182443]")}
        {!item.stranded && item.providerOrderId && !["CANCELLED"].includes(item.status) && button("sync", "Refresh status & tracking", { action: "sync", id: item.id }, "Status and tracking refreshed from the print shop", "border border-[#dfd3cc] text-[#182443]")}
        {!item.stranded && ["NEEDS_ATTENTION", "READY", "FAILED", "SUBMITTED", "IN_PRODUCTION"].includes(item.status) && button("cancel", "Cancel print order", { action: "cancel", id: item.id }, "Print order cancelled", "border border-[#f3c6c2] text-[#c94758]", item.providerOrderId ? `Cancel this order at ${podProviderLabel(item.provider)}? It only works before production starts. The customer's payment is not refunded automatically.` : "Cancel this print order? It will never be sent to the print shop.")}
      </div>

      <HandPlaced item={item} busy={busy} act={act} />

      <Shipments tracking={item.tracking} items={item.items} />

      <h3 className="mt-7 text-sm font-black">Items</h3>
      {item.items.map((line) => <div key={line.id} className="mt-3 rounded-2xl border border-[#e4e7ee] p-4">
        <p className="text-sm font-black">{line.quantity} × {line.name}</p>
        <p className="mt-0.5 break-all text-[11px] text-[#9297a4]">Shop product: {line.podProductRef || "not mapped"}{line.shipping && item.tracking.shipments.length > 0 && <> · <span className="font-black text-[#182443]">{line.shipping.state === "delivered" ? "Delivered" : line.shipping.state === "shipped" ? "Shipped" : "Not shipped yet"}</span></>}</p>
        <CustomerDesign item={line} />
        {line.podIssues.map((issue, index) => <p key={index} className={`mt-2 rounded-lg px-2.5 py-1.5 text-[11px] font-bold ${issue.severity === "blocker" ? "bg-[#fff0e8] text-[#c94758]" : issue.severity === "warning" ? "bg-[#fff6e0] text-[#8a5a00]" : "bg-[#f3f4f6] text-[#59627b]"}`}>{issue.severity === "blocker" ? "Blocks sending: " : issue.severity === "warning" ? "Held — check: " : "Note (sent automatically): "}{issue.message}</p>)}
        {line.podArtwork.length > 0 && !line.podArtwork.some((slot) => slot.original || slot.references?.length) && <CustomerPhotos item={line} />}
        {line.podArtwork.map((slot, index) => <ArtworkSlot key={index} slot={slot} item={line} editable={!item.stranded && ["NEEDS_ATTENTION", "READY", "FAILED"].includes(item.status)} busy={busy} act={act} onToast={onToast} />)}
      </div>)}

      <p className="mt-6 rounded-xl bg-[#fafbfc] p-3 text-[11px] text-[#737b90]">The status and tracking come from the print shop automatically (its notifications, a scheduled check, and a refresh whenever this page is opened). They cannot be changed by hand.</p>
    </section></div>;
}

// Every shipment the print shop reported (partial shipments, several parcels), with its items and events,
// and the status changes our syncs saw.
function Shipments({ tracking, items }: { tracking: Tracking; items: Item[] }) {
  const name = (id: string | null, sku?: string | null) => items.find((line) => line.id === id)?.name || (sku ? `SKU ${sku}` : "Item");
  const history = tracking.history || [];
  return <>
    <h3 className="mt-7 text-sm font-black">Shipments{tracking.shipments.length > 0 && ` (${tracking.shipments.length})`}</h3>
    {!tracking.shipments.length && <p className="mt-2 text-xs text-[#737b90]">No shipment yet{tracking.expectedDispatch ? ` · the print shop expects to dispatch it on ${day(tracking.expectedDispatch)}` : ""}.</p>}
    {tracking.shipments.map((shipment) => <div key={shipment.id} className="mt-3 rounded-2xl border border-[#e4e7ee] p-4 text-xs">
      <div className="flex flex-wrap items-center gap-2"><StatusBadge tone={SHIPMENT_TONE[shipment.status] || "slate"}>{SHIPMENT_LABEL[shipment.status] || shipment.status}</StatusBadge><span className="font-black">{[shipment.carrier, shipment.service].filter(Boolean).join(" · ") || "Carrier not given"}</span></div>
      <dl className="mt-3 grid grid-cols-[110px_1fr] gap-x-3 gap-y-1">
        <dt className="font-black text-[#9297a4]">Tracking</dt><dd className="break-all">{shipment.trackingUrl ? <a href={shipment.trackingUrl} target="_blank" rel="noreferrer" className="font-black text-[#ee5264] underline">{shipment.trackingNumber || "Open tracking"}</a> : shipment.trackingNumber || "No tracking number"}</dd>
        <dt className="font-black text-[#9297a4]">Shipped</dt><dd>{date(shipment.shippedAt)}</dd>
        {(shipment.deliveredAt || shipment.estimatedDelivery) && <><dt className="font-black text-[#9297a4]">{shipment.deliveredAt ? "Delivered" : "Estimated"}</dt><dd>{shipment.deliveredAt ? date(shipment.deliveredAt) : dateRange(shipment.estimatedDelivery)}</dd></>}
        {shipment.location && <><dt className="font-black text-[#9297a4]">Location</dt><dd>{shipment.location}</dd></>}
        {shipment.items.length > 0 && <><dt className="font-black text-[#9297a4]">Contains</dt><dd>{shipment.items.map((line) => `${line.quantity ? `${line.quantity} × ` : ""}${name(line.itemId, line.sku)}`).join(", ")}</dd></>}
      </dl>
      {shipment.events.length > 0 && <ol className="mt-3 space-y-1.5 border-l-2 border-[#eef0f4] pl-3">{[...shipment.events].reverse().map((event, index) => <li key={index}><span className="font-black">{date(event.at)}</span> · {event.description}{event.location ? <span className="text-[#9297a4]"> ({event.location})</span> : null}</li>)}</ol>}
    </div>)}
    {history.length > 0 && <details className="mt-3 text-xs"><summary className="cursor-pointer font-black text-[#59627b]">Status history ({history.length})</summary><ol className="mt-2 space-y-1 border-l-2 border-[#eef0f4] pl-3">{[...history].reverse().map((event, index) => <li key={index}><span className="font-black">{date(event.at)}</span> · {event.description}</li>)}</ol><p className="mt-1 text-[11px] text-[#9297a4]">When this site saw each status (from notifications and status checks).</p></details>}
  </>;
}

// The customer's design as the product studio showed it (mug, case, magnets…) and the choices made, saved
// with the order. Reference only: the print shop gets the print files below.
function CustomerDesign({ item }: { item: Item }) {
  if (!item.preview && !item.options.length && !item.detail) return null;
  return <div className="mt-3 grid gap-3 rounded-xl bg-[#fafbfc] p-3 text-[11px] sm:grid-cols-[160px_1fr]">
    {item.preview ? <Thumb url={item.preview} label="Customer's design" detail="as shown in the studio — reference only" /> : <span className="flex h-36 items-center justify-center rounded-lg border border-dashed border-[#e4e7ee] text-center font-bold text-[#9297a4]">No design preview saved</span>}
    <div className="min-w-0">
      <p className="font-black">What the customer chose</p>
      {item.detail && <p className="mt-1 text-[#59627b]">{item.detail}</p>}
      <div className="mt-2"><OptionChips options={item.options} /></div>
    </div>
  </div>;
}

const SOURCE_LABEL: Record<string, string> = { design: "made from the customer's design", admin: "attached by admin", customer: "link to the customer's photo — not checked" };

function requiredSize(slot: Slot) {
  if (slot.fit === "original") return "the customer's photo as uploaded";
  if (slot.fit === "aspect" && slot.width && slot.height) return `any size in the shape ${slot.width / 10} × ${slot.height / 10} cm, full resolution`;
  if (slot.width && slot.height) return `${slot.width} × ${slot.height} px${slot.format ? ` ${slot.format.toUpperCase()}` : ""}`;
  return null;
}

function ArtworkSlot({ slot, item, editable, busy, act, onToast }: { slot: Slot; item: Item; editable: boolean; busy: string; act: (label: string, payload: Record<string, unknown>, success: string) => Promise<boolean>; onToast: (message: string) => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [url, setUrl] = useState("");
  const [uploading, setUploading] = useState(false);
  const [rendering, setRendering] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [placing, setPlacing] = useState(false);
  const label = `attach-${item.id}-${slot.unit}-${slot.area}`;
  const attach = (value: string) => act(label, { action: "attach", itemId: item.id, unit: slot.unit, area: slot.area, url: value }, "Print file attached");
  // Print files go straight to Cloudinary unchanged (no re-encoding), retried if the connection drops.
  const uploadBlob = async (file: Blob, name: string, kind: UploadKind) => (await uploadFile(file, { kind, fileName: name })).url;
  const upload = async (file: File) => {
    const problem = uploadProblem(file, "PRINT_FILE");
    if (problem) { onToast(`Unable to upload: ${problem}${file.size > MAX_FILE_BYTES ? " Bigger files need a link instead." : ""}`); return; }
    setUploading(true);
    try { await attach(await uploadBlob(file, file.name, "PRINT_FILE")); }
    catch (reason) { onToast(`Unable to upload: ${uploadErrorMessage(reason, "try again")}`); }
    finally { setUploading(false); }
  };
  // Renders the card pages again from the design saved with the order (same renderer as checkout).
  const renderPages = async () => {
    if (!item.card) return;
    setRendering(true);
    try {
      const { renderCardDesign } = await import("@/components/card-design-export");
      const panels = await renderCardDesign(item.card, "es");
      const pages = await Promise.all(panels.map(async (panel) => ({ side: panel.side, url: await uploadBlob(panel.blob, `design-${panel.side}.jpg`, "CUSTOMER_UPLOAD") })));
      await act(`design-${item.id}`, { action: "design", itemId: item.id, pages }, "Card pages rendered from the saved design");
    } catch (reason) {
      onToast(`Unable to render: ${reason instanceof Error ? reason.message : "try again"}`);
    } finally { setRendering(false); }
  };
  const size = requiredSize(slot);
  const calendar = slot.kind === "calendar";
  // Card and photo print files are made automatically from the customer's design; only products
  // with no automatic file take a file from the admin. Older slots have no kind.
  // A calendar PDF is made automatically too, but a corrected one can be attached (it must pass the same checks).
  const manual = slot.kind ? slot.kind === "admin" || calendar : !slot.fit && !slot.references?.length;
  // The photo of a phone case can be placed again, or replaced by a corrected one, until the order is sent.
  const placeable = editable && item.kind === "PHONE_CASE" && slot.kind === "photo" && slot.fit === "fill" && Boolean(slot.width && slot.height && (slot.adjusted?.photo || slot.original));
  const reset = () => { if (window.confirm("Remove the attached file and render the print file again from the customer's design?")) void act(`reset-${label}`, { action: "reset", itemId: item.id, unit: slot.unit, area: slot.area }, "Print file rendered from the customer's design"); };
  const checked = slot.verified ? `${slot.verified.width} × ${slot.verified.height} px${slot.width && slot.fit !== "aspect" && slot.verified.width === slot.width && slot.verified.height === slot.height ? " ✓" : ""}` : calendar ? undefined : slot.url ? "size not checked" : undefined;
  return <div className="mt-3 rounded-xl bg-[#fafbfc] p-3 text-[11px]">
    <p className="font-black">Print file{slot.unit ? ` ${slot.unit + 1}` : ""} · {slot.area}</p>
    {size && <p className="mt-0.5 text-[#737b90]">Required by the print shop: {size}</p>}
    {slot.description && <p className="mt-0.5 text-[#737b90]">{slot.description}</p>}
    <div className="mt-2 grid grid-cols-2 gap-3">
      {slot.url ? <Thumb url={slot.url} label="Final print artwork" detail={[SOURCE_LABEL[slot.source || "customer"], checked].filter(Boolean).join(" · ")} /> : <div><span className="flex h-36 items-center justify-center rounded-lg border border-dashed border-[#f3c6c2] bg-white text-center font-black text-[#c94758]">No print file yet</span><span className="mt-1 block font-black">Final print artwork</span></div>}
      {slot.original && <Thumb url={slot.original} label="Customer's original upload" detail="for reference only — not sent" />}
    </div>
    {/* The whole print file as the print shop gets it, and the files exactly as stored. */}
    {(slot.url || slot.original) && <div className="mt-2 flex flex-wrap gap-2">
      {calendar && slot.url && <button type="button" onClick={() => setPreviewing(true)} className="rounded-full bg-[#182443] px-3 py-1.5 font-black text-white">Preview all {slot.pages ?? 14} pages</button>}
      {slot.url && (stored(slot.url)
        ? <a href={downloadHref(item.id, slot.url)} className="rounded-full border border-[#dfd3cc] px-3 py-1.5 font-black">{calendar ? "Download print-ready PDF" : "Download print file"}</a>
        : <a href={slot.url} target="_blank" rel="noreferrer" className="rounded-full border border-[#dfd3cc] px-3 py-1.5 font-black">Open print file</a>)}
      {slot.original && stored(slot.original) && <a href={downloadHref(item.id, slot.original)} className="rounded-full border border-[#dfd3cc] px-3 py-1.5 font-black">Download customer&apos;s original</a>}
    </div>}
    {previewing && slot.url && <PdfPreview url={slot.url} title={`${item.name} · ${slot.pages ?? 14}-page print file`} download={stored(slot.url) ? downloadHref(item.id, slot.url) : null} onClose={() => setPreviewing(false)} />}
    {(slot.references?.length || item.card) && <div className="mt-3">
      <p className="font-black">Customer&apos;s final card design {slot.references?.length ? `(${slot.references.length} pages)` : ""}</p>
      {slot.references?.length ? <div className="mt-2 grid grid-cols-4 gap-2">{slot.references.map((page) => <Thumb key={page.url} url={page.url} label={page.label} detail={page.width ? `${page.width} × ${page.height}` : undefined} />)}</div>
        : <p className="mt-1 text-[#8a5a00]">Not saved at checkout.</p>}
      {/* Only needed when the customer's browser could not save the pages at checkout; the print file is then made and sent automatically. */}
      {editable && item.card && !slot.references?.length && <button type="button" disabled={rendering || Boolean(busy)} onClick={() => void renderPages()} className="mt-2 rounded-full border border-[#dfd3cc] px-3 py-1.5 font-black disabled:opacity-50">{rendering ? "Creating…" : "Create card pages from saved design"}</button>}
    </div>}
    {editable && manual && <div className="mt-3 flex flex-wrap items-center gap-2">
      <button type="button" disabled={uploading || Boolean(busy)} onClick={() => fileRef.current?.click()} className="rounded-full bg-[#182443] px-3 py-1.5 font-black text-white disabled:opacity-50">{uploading || busy === label ? "Saving…" : slot.url ? "Replace file" : "Upload file"}</button>
      <input ref={fileRef} type="file" accept={calendar ? "application/pdf" : "image/jpeg,image/png,application/pdf"} className="hidden" onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void upload(file); }} />
      <input value={url} onChange={(event) => setUrl(event.target.value)} placeholder="or paste an https:// link" className="min-w-[180px] flex-1 rounded-full border border-[#e4e7ee] px-3 py-1.5" aria-label="Print file link" />
      <button type="button" disabled={!url.trim() || Boolean(busy)} onClick={() => void attach(url.trim()).then(() => setUrl(""))} className="rounded-full border border-[#dfd3cc] px-3 py-1.5 font-black disabled:opacity-50">Use link</button>
      {slot.source === "admin" && (slot.original || calendar) && <button type="button" disabled={Boolean(busy)} onClick={reset} className="rounded-full border border-[#dfd3cc] px-3 py-1.5 font-black disabled:opacity-50">Use customer&apos;s design</button>}
    </div>}
    {placeable && !placing && <div className="mt-3 flex flex-wrap gap-2">
      <button type="button" disabled={Boolean(busy)} onClick={() => setPlacing(true)} className="rounded-full bg-[#182443] px-3 py-1.5 font-black text-white disabled:opacity-50">Adjust or replace the photo</button>
      {slot.source === "admin" && <button type="button" disabled={Boolean(busy)} onClick={reset} className="rounded-full border border-[#dfd3cc] px-3 py-1.5 font-black disabled:opacity-50">Use customer&apos;s design</button>}
    </div>}
    {placeable && placing && <AdminCasePhoto photo={slot.adjusted?.photo ?? slot.original!} placement={slot.adjusted?.placement ?? null} frame={{ width: slot.width!, height: slot.height! }} saving={busy === `place-${label}`} onClose={() => setPlacing(false)} onSave={(photo, placement) => void act(`place-${label}`, { action: "place", itemId: item.id, unit: slot.unit, area: slot.area, photo, placement }, "Print file made. Check it, then send or resend the order").then((done) => { if (done) setPlacing(false); })} />}
  </div>;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

// The customer's uploaded photos, for items whose print file is not made from one photo
// (calendars: one photo per month). Reference only: nothing here is sent to the print shop.
function CustomerPhotos({ item }: { item: Item }) {
  const photos = item.photos.map((url, index) => ({ url, index })).filter((photo): photo is { url: string; index: number } => Boolean(photo.url));
  const calendar = item.kind === "CALENDAR";
  // Calendars: photos[12] is the separate front cover (shown first); without it the cover uses January.
  const months = photos.filter((photo) => photo.index < 12).length;
  const cover = photos.some((photo) => photo.index === 12);
  const shown = calendar ? [...photos].sort((a, b) => (a.index === 12 ? -1 : b.index === 12 ? 1 : a.index - b.index)) : photos;
  return <div className="mt-3 rounded-xl bg-[#fafbfc] p-3 text-[11px]">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="font-black">Customer&apos;s uploaded photos {calendar ? `(${months} of 12 months${cover ? " + front cover" : "; no separate cover, January is used"})` : `(${photos.length})`}</p>
      {photos.some((photo) => stored(photo.url)) && <a href={photosZipHref(item.id)} className="rounded-full border border-[#dfd3cc] bg-white px-3 py-1.5 font-black">Download all originals (ZIP)</a>}
    </div>
    {photos.length ? <div className="mt-2 grid grid-cols-3 gap-2">{shown.map((photo) => <div key={photo.index} className="min-w-0">
      <Thumb url={photo.url} label={calendar ? (photo.index === 12 ? "Front cover" : MONTHS[photo.index] || `Month ${photo.index + 1}`) : `Photo ${photo.index + 1}`} detail="reference only — not sent" />
      {stored(photo.url) && <>
        <a href={downloadHref(item.id, photo.url)} className="mt-1 inline-block font-black text-[#ee5264] underline">Download original</a>
        <span className="block truncate text-[10px] text-[#737b90]" title={zipName(photo.url)}>In the ZIP: {zipName(photo.url)}</span>
      </>}
    </div>)}</div>
      : <p className="mt-1 font-bold text-[#c94758]">The customer did not upload any photo.</p>}
    {photos.some((photo) => stored(photo.url)) && <p className="mt-2 text-[#737b90]">The ZIP holds every photo exactly as uploaded, named by its upload id: the name under each photo above tells which month it is for.</p>}
    {calendar && months < 12 && months > 0 && <p className="mt-2 text-[#8a5a00]">Only {months} of the 12 months have a photo; the other months will be blank in the calendar unless you fill them.</p>}
  </div>;
}

// Files kept as they were stored in Cloudinary, without a transformation: the only ones the download route serves
// (the same rule, lib/cloudinary-file.ts). A print file Cloudinary renders from a photo (mugs, prints) is opened.
const stored = (url: string) => Boolean(cloudinaryFilePath(url));
// Today's date where the admin is (a UTC date can still be yesterday or already tomorrow).
const localToday = () => { const now = new Date(); return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`; };
// The name a photo has inside the "all originals" ZIP: Cloudinary names each file by the last part of its upload id
// and its format, which is the last part of its address (lib/server/cloudinary.ts cloudinaryArchiveUrl).
const zipName = (url: string) => decodeURIComponent(url.split(/[?#]/)[0].split("/").pop() || "");

// The whole print file in the browser's PDF viewer (all 14 pages of a calendar), as the print shop downloads it.
function PdfPreview({ url, title, download, onClose }: { url: string; title: string; download: string | null; onClose: () => void }) {
  useEffect(() => {
    const close = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [onClose]);
  return <div className="fixed inset-0 z-[60] flex items-center justify-center p-3 sm:p-6" role="dialog" aria-modal="true" aria-label={title}>
    <button type="button" className="absolute inset-0 bg-[#182443]/50" onClick={onClose} aria-label="Close preview" />
    <div className="relative flex h-full max-h-[94vh] w-full max-w-[1100px] flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
      <div className="flex flex-wrap items-center gap-2 border-b border-[#e4e7ee] px-4 py-3 text-xs">
        <p className="mr-auto font-black">{title}</p>
        <a href={url} target="_blank" rel="noreferrer" className="rounded-full border border-[#dfd3cc] px-3 py-1.5 font-black">Open in new tab</a>
        {download && <a href={download} className="rounded-full border border-[#dfd3cc] px-3 py-1.5 font-black">Download PDF</a>}
        <button type="button" onClick={onClose} className="rounded-full bg-[#182443] px-3 py-1.5 font-black text-white">Close</button>
      </div>
      <iframe src={url} title={title} className="h-[80vh] w-full flex-1 bg-[#f3f4f6]" />
      <p className="border-t border-[#e4e7ee] px-4 py-2 text-[11px] text-[#737b90]">Scroll through every page. If the pages do not show here (some phones show only the first page), use “Open in new tab”.</p>
    </div>
  </div>;
}

// Orders placed by hand in the print shop's dashboard (e.g. with a corrected calendar PDF), recorded so the site
// follows them and never sends this print order itself again. Nothing is sent or cancelled by recording one.
function HandPlaced({ item, busy, act }: { item: Fulfillment; busy: string; act: (label: string, payload: Record<string, unknown>, success: string) => Promise<boolean> }) {
  const label = podProviderLabel(item.provider);
  const records = item.tracking.manual || [];
  const [open, setOpen] = useState(false);
  const [orderId, setOrderId] = useState("");
  const [placedOn, setPlacedOn] = useState(localToday);
  const [note, setNote] = useState("");
  // Same rule as the server (recordManualSubmission): a print order not produced yet follows the new order.
  const followsNew = item.stranded || (["NEEDS_ATTENTION", "READY", "FAILED", "CANCELLED"].includes(item.status) && !item.shippedAt);
  const submit = () => {
    const id = orderId.trim();
    if (!id) return;
    const question = followsNew
      ? `Record ${label} order ${id}, placed by hand on ${placedOn}, as the order of ${item.order.number}? This print order will follow it from now on and will never be sent to ${label} by this site. Nothing is sent or cancelled.`
      : `Record ${label} order ${id}, placed by hand on ${placedOn}, as a replacement for ${item.order.number}? This print order keeps its own order${item.providerOrderId ? ` ${item.providerOrderId}` : ""} and its history. Nothing is sent or cancelled.`;
    if (!window.confirm(question)) return;
    void act(`manual-${item.id}`, { action: "record_manual", id: item.id, providerOrderId: id, submittedAt: placedOn, ...(note.trim() ? { note: note.trim() } : {}) }, "Order placed by hand recorded").then(() => { setOrderId(""); setNote(""); setOpen(false); });
  };
  return <div className="mt-5 rounded-2xl border border-[#e4e7ee] p-4 text-xs">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-sm font-black">Placed by hand at {label}</p>
      {item.status !== "SUBMITTING" && <button type="button" onClick={() => setOpen(!open)} className="rounded-full border border-[#dfd3cc] px-3 py-1.5 font-black">{open ? "Close" : "Record an order placed by hand"}</button>}
    </div>
    {records.length ? <ul className="mt-3 space-y-2">{[...records].reverse().map((entry) => <li key={`${entry.providerOrderId}-${entry.recordedAt}`} className="rounded-xl bg-[#f3faf5] p-3">
      <p><span className="rounded bg-[#e8f5ed] px-1.5 py-0.5 text-[10px] font-black text-[#24714b]">{entry.kind === "order" ? "SENT BY HAND" : "REPLACEMENT BY HAND"}</span> <span className="break-all font-black">{label} order {entry.providerOrderId}</span></p>
      <p className="mt-1 text-[#59627b]">Placed {day(entry.submittedAt)} · recorded {date(entry.recordedAt)} by {entry.recordedBy.name || entry.recordedBy.email || "an admin"}{entry.recordedBy.name && entry.recordedBy.email ? ` (${entry.recordedBy.email})` : ""}</p>
      <p className="text-[#59627b]">{entry.providerStatus ? `${label} status when recorded: ${entry.providerStatus}` : `${label} could not be asked about it when it was recorded`}{entry.replaces ? ` · ${entry.kind === "order" ? "replaces" : "beside"} order ${entry.replaces}` : ""}</p>
      {entry.note && <p className="mt-1 whitespace-pre-wrap">{entry.note}</p>}
    </li>)}</ul> : <p className="mt-2 text-[#737b90]">None. If you place this order yourself in the {label} dashboard, record it here so it is never sent a second time.</p>}
    {records.length > 0 && <p className="mt-2 font-bold text-[#24714b]">This site will not send, resend or confirm this print order again.</p>}
    {open && <div className="mt-3 grid gap-2">
      <label className="grid gap-1 font-black">{label} order id<input value={orderId} onChange={(event) => setOrderId(event.target.value)} placeholder={item.provider === "GELATO" ? "e.g. 1a2b3c4d-1a2b-1a2b-1a2b-1a2b3c4d5e6f" : "Order id"} className="rounded-full border border-[#e4e7ee] px-3 py-2 font-normal" /></label>
      <label className="grid gap-1 font-black">Date it was placed<input type="date" value={placedOn} max={localToday()} onChange={(event) => setPlacedOn(event.target.value)} className="rounded-full border border-[#e4e7ee] px-3 py-2 font-normal" /></label>
      <label className="grid gap-1 font-black">Note (optional)<textarea value={note} onChange={(event) => setNote(event.target.value)} maxLength={500} rows={2} placeholder="e.g. reprint with the corrected PDF of 21 Dec" className="rounded-2xl border border-[#e4e7ee] px-3 py-2 font-normal" /></label>
      <p className="text-[#737b90]">{followsNew ? `This print order was not produced: it will follow the new order (status and tracking from ${label}).` : `This print order was already sent or produced: the new order is recorded as a replacement beside it.`} {label} is only asked whether the order exists.</p>
      <button type="button" disabled={!orderId.trim() || !placedOn || Boolean(busy)} onClick={submit} className="justify-self-start rounded-full bg-[#182443] px-4 py-2 font-black text-white disabled:opacity-50">{busy === `manual-${item.id}` ? "Saving…" : "Record order"}</button>
    </div>}
  </div>;
}
