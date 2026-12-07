import type { Metadata } from "next";

import { PhoneCaseStudio } from "@/components/product-studio";

export const metadata: Metadata = {
  title: "Fundas de Móvil Personalizadas con Foto | Celebra Momentos",
  description: "Diseña tu funda de móvil o carcasa personalizada con foto. Elige el tipo de funda y tu modelo, y sube tu fotografía. Envío a España y Portugal.",
  alternates: {
    canonical: "https://www.celebra-momentos.com/phone-cases",
  },
};

export default function PhoneCasesPage() { return <PhoneCaseStudio />; }
