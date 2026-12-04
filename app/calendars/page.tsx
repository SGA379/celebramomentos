import type { Metadata } from "next";

import { CalendarStudio } from "@/components/product-studio";

export const metadata: Metadata = {
  alternates: {
    canonical: "https://www.celebra-momentos.com/calendars",
  },
};

export default function CalendarsPage() { return <CalendarStudio />; }
