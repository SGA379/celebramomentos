import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BundleBuilder } from "@/components/bundles";
import { getPublicBundle } from "@/lib/server/bundles";

export const revalidate = 60;

type Props = { params: { slug: string } };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const bundle = await getPublicBundle(params.slug).catch(() => null);
  if (!bundle) return { title: "Pack", robots: { index: false } };
  return {
    title: bundle.name,
    description: bundle.description?.slice(0, 160) || `Pack ${bundle.name}: ${bundle.items.map((item) => `${item.quantity} × ${item.name}`).join(", ")}.`,
    alternates: { canonical: `https://www.celebra-momentos.com/bundles/${bundle.slug}` },
  };
}

export default async function BundlePage({ params }: Props) {
  // Not on sale (switched off, expired, a product no longer sold) or unknown: the page does not exist.
  const bundle = await getPublicBundle(params.slug).catch(() => null);
  if (!bundle) notFound();
  return <BundleBuilder bundle={bundle} />;
}
