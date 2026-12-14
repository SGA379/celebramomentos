import type { Metadata } from "next";
import { Suspense } from "react";
import { UnsubscribeForm } from "./unsubscribe-form";

// A private link from an email: never indexed.
export const metadata: Metadata = { title: "Darse de baja · Celebra Momentos", robots: { index: false, follow: false } };

export default function UnsubscribePage() {
  return <Suspense fallback={null}><UnsubscribeForm /></Suspense>;
}
