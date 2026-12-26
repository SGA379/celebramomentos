"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { onConsentChange, readConsent } from "@/lib/consent";
import "@/lib/pinterest"; // declares window.pintrk

// Pinterest's standard base code, loaded once and only after consent. No email is passed (Pinterest calls that
// "Enhanced Match"): like the Meta Pixel, the tag gets no personal data from the site. Their <noscript> image is
// left out on purpose: it would be requested before anyone could accept the cookies.
function loadTag(tagId: string) {
  if (typeof window.pintrk === "function") return;
  const queue: unknown[][] = [];
  window.pintrk = Object.assign((...args: unknown[]) => { queue.push(args); }, { queue, version: "3.0" });
  const script = document.createElement("script");
  script.async = true;
  script.src = "https://s.pinimg.com/ct/core.js";
  document.head.appendChild(script);
  window.pintrk("load", tagId);
}

// One page view per page: the first when marketing cookies are accepted, then one per App Router navigation.
// A visitor who withdraws consent gets no further calls.
export function PinterestTag({ tagId }: { tagId: string }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [granted, setGranted] = useState(false);
  const lastTracked = useRef<string | null>(null);

  useEffect(() => {
    setGranted(readConsent() === "granted");
    return onConsentChange((choice) => setGranted(choice === "granted"));
  }, []);

  useEffect(() => {
    // The admin area is never tracked.
    if (!granted || pathname.startsWith("/admin")) return;
    loadTag(tagId);
    const page = `${pathname}?${searchParams.toString()}`;
    if (lastTracked.current === page) return;
    lastTracked.current = page;
    window.pintrk!("page");
  }, [granted, tagId, pathname, searchParams]);

  return null;
}
