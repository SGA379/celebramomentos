import type { Metadata } from "next";
import { getPublicBundles } from "@/lib/server/bundles";
import { getHomepageImages } from "@/lib/server/settings";
import Home from "./home-client";

// The home page images are chosen in admin → Homepage. They are read here, on
// the server, so the page arrives with the right pictures instead of swapping
// them in after load. The page is cached; saving an image in admin refreshes it.
export const revalidate = 300;

export const metadata: Metadata = {
  title: "Regalos Personalizados con Fotos | Celebra Momentos",
  description: "Crea regalos personalizados con tus fotos: tarjetas de cumpleaños, calendarios, tazas, imanes y fundas. Envío gratis desde 35 € a España y Portugal.",
  robots: {
    index: true,
    follow: true,
  },
  alternates: {
    canonical: "https://www.celebra-momentos.com/",
  },
};

export default async function HomePage() {
  // If the database is unreachable the page still shows its built-in images.
  const homepageImages = await getHomepageImages().catch(() => ({}));
  // Promotional packs on sale (none: the section is not drawn). Never a reason for the page to fail.
  const bundles = await getPublicBundles().catch(() => []);
  return <Home homepageImages={homepageImages} bundles={bundles} />;
}
