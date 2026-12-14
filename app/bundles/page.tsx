import type { Metadata } from "next";
import { BundlesList } from "@/components/bundles";
import { getPublicBundles } from "@/lib/server/bundles";

// Packs change when the admin edits them (that also refreshes this page); the minute is a safety net.
export const revalidate = 60;

export const metadata: Metadata = {
  title: "Packs de regalo personalizados",
  description: "Combina varios productos personalizados (tazas, calendarios, arte de pared, imanes y fundas) en un pack y consigue un precio especial.",
  alternates: { canonical: "https://www.celebra-momentos.com/bundles" },
};

export default async function BundlesPage() {
  const bundles = await getPublicBundles().catch(() => []);
  return <BundlesList bundles={bundles} />;
}
