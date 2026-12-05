import type { Metadata } from "next";

import { MugStudio } from "@/components/product-studio";

export const metadata: Metadata = {
  title: "Comprar Tazas Personalizadas Online | Celebra Momentos",
  description: "Compra online tazas de cerámica personalizadas con tus fotos. Elige el tamaño y el color del asa, y añade una imagen delantera y otra trasera.",
  alternates: {
    canonical: "https://www.celebra-momentos.com/mugs",
  },
};

export default function MugsPage() {
  return <MugStudio />;
}
