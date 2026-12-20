"use client";

import Link from "next/link";
import type { BundleMode } from "@/lib/bundle-mode";

export const packHref = (pack: BundleMode) => `/bundles/${pack.bundle.slug}?instance=${encodeURIComponent(pack.instance)}`;

// Shown in a product studio or the card editor while it customises one product of a pack.
export function PackBanner({ pack, es }: { pack: BundleMode; es: boolean }) {
  return <div role="status" data-testid="pack-banner" className="mb-8 flex flex-col gap-2 rounded-2xl border border-[#f1d9a8] bg-[#fff8ea] px-5 py-4 text-sm text-[#6b4a00] sm:flex-row sm:items-center sm:justify-between">
    <span><b>Pack «{pack.bundle.name}»</b> · {es ? `producto ${pack.step} de ${pack.total}: personaliza ` : `produto ${pack.step} de ${pack.total}: personaliza `}<b>{pack.item.name}</b>{pack.item.variantName ? ` (${pack.item.variantName})` : ""}{pack.item.quantity > 1 ? ` × ${pack.item.quantity}` : ""}</span>
    <Link href={packHref(pack)} className="shrink-0 font-black underline underline-offset-4">{es ? "Volver al pack" : "Voltar ao pack"}</Link>
  </div>;
}
