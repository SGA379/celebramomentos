import type { Metadata } from "next";

import { PhoneCaseStudio } from "@/components/product-studio";

export const metadata: Metadata = {
  alternates: {
    canonical: "https://www.celebra-momentos.com/phone-cases",
  },
};

export default function PhoneCasesPage() { return <PhoneCaseStudio />; }
