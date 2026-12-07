"use client";

import { Price } from "@/components/site";

// What the success pages show of a confirmed order (Stripe and PayPal, signed-in and guest checkouts), from the
// order the server returned after verifying the payment: what was bought, the total and where the confirmation
// goes. Only the buyer of the order receives it (lib/server/auth.ts canAccessOrder).
export type ConfirmedOrder = { item: string; amount: number; email: string };

export function readConfirmedOrder(order: unknown): ConfirmedOrder | null {
  const value = (order || {}) as Record<string, unknown>;
  const amount = Number(value.amount);
  if (typeof value.item !== "string" || !Number.isFinite(amount)) return null;
  return { item: value.item, amount, email: typeof value.email === "string" ? value.email : "" };
}

export function OrderConfirmationDetails({ order }: { order: ConfirmedOrder }) {
  return <div className="mx-auto mt-6 max-w-[460px] rounded-2xl border border-[#eadbd3] bg-white p-5 text-left text-sm">
    <p className="text-[10px] font-black uppercase tracking-[.16em] text-[#ee5264]">Tu pedido</p>
    <p className="mt-2 leading-6 text-[#182443]">{order.item}</p>
    <div className="mt-3 flex justify-between border-t border-[#eadbd3] pt-3 font-black text-[#182443]"><span>Total pagado</span><Price value={order.amount} /></div>
    {order.email && <p className="mt-3 text-xs leading-5 text-[#737b90]">Recibirás la confirmación en <strong className="text-[#182443]">{order.email}</strong>.</p>}
  </div>;
}
