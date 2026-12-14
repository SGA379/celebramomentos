"use client";

import { useEffect, useState } from "react";
import type { BundleView } from "@/lib/server/bundles";

// A product studio opened from a promotional pack's page: /mugs?product=…&variant=…&bundle=<id>&component=<item id>&instance=<id>.
// The studio then customises that one product of the pack (its size is fixed by the pack) and, once it is added,
// goes back to the pack. The pack is fetched from the shop (only packs on sale are returned), so a link to a pack
// that is switched off or expired simply opens the studio as normal.
export type BundleMode = { bundle: BundleView; item: BundleView["items"][number]; instance: string; step: number; total: number };

const INSTANCE = /^[A-Za-z0-9_-]{6,40}$/;
const cache = new Map<string, Promise<BundleView | null>>();

function fetchBundle(id: string) {
  let pending = cache.get(id);
  if (!pending) {
    pending = fetch(`/api/bundles/${encodeURIComponent(id)}`, { cache: "no-store" })
      .then(async (response) => (response.ok ? ((await response.json()).bundle as BundleView) : null))
      .catch(() => null);
    cache.set(id, pending);
    // A failed or missing answer is not kept, so a later visit asks again.
    void pending.then((value) => { if (!value) cache.delete(id); });
  }
  return pending;
}

export function useBundleMode(): BundleMode | null {
  const [mode, setMode] = useState<BundleMode | null>(null);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const id = params.get("bundle");
    const component = params.get("component");
    const instance = params.get("instance");
    if (!id || !component || !instance || !INSTANCE.test(instance)) return;
    let active = true;
    void fetchBundle(id).then((bundle) => {
      if (!active || !bundle) return;
      const index = bundle.items.findIndex((item) => item.id === component);
      if (index >= 0) setMode({ bundle, item: bundle.items[index], instance, step: index + 1, total: bundle.items.length });
    });
    return () => { active = false; };
  }, []);
  return mode;
}

// The size a studio must use while it is customising a pack's product, read straight from the address so the
// size is locked from the first render of the studio.
export function bundleVariantFromUrl(): string | null {
  const params = new URLSearchParams(window.location.search);
  return params.get("bundle") ? params.get("variant") || null : null;
}
