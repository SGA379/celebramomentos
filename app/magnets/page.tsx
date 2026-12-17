import type { Metadata } from "next";

import { MagnetsStudio } from "@/components/product-studio";

export const metadata: Metadata = {
  title: "Imanes de Fotos para Nevera | Celebra Momentos",
  description: "Crea imanes de fotos para nevera de 7,6 × 5,1 cm. Elige cuántos quieres y sube una foto para cada uno. Envío gratis desde 35 € a España y Portugal.",
  alternates: {
    canonical: "https://www.celebra-momentos.com/magnets",
  },
};

export default function MagnetsPage() { return <MagnetsStudio />; }
