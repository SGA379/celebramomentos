import type { Metadata } from "next";

import { WallArtStudio } from "@/components/product-studio";

export const metadata: Metadata = {
  title: "Póster Personalizado con Foto y Colgador | Celebra Momentos",
  description: "Crea tu póster personalizado con foto en papel mate de calidad de museo, con colgador de madera. 23 tamaños, desde 32,99 €. Envío a España y Portugal.",
  alternates: {
    canonical: "https://www.celebra-momentos.com/wall-art",
  },
};

export default function WallArtPage() { return <WallArtStudio />; }
