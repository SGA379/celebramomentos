import type { Metadata } from "next";

import { CalendarStudio } from "@/components/product-studio";

export const metadata: Metadata = {
  title: "Hacer Tu Propio Calendario Personalizado | Celebra Momentos",
  description: "Haz tu propio calendario personalizado con una foto para cada mes. Elige tamaño A4 o A3 y añade tu portada. Envío a España y Portugal.",
  alternates: {
    canonical: "https://www.celebra-momentos.com/calendars",
  },
};

export default function CalendarsPage() { return <CalendarStudio />; }
