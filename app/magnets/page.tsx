import type { Metadata } from "next";

import { MagnetsStudio } from "@/components/product-studio";

export const metadata: Metadata = {
  alternates: {
    canonical: "https://www.celebra-momentos.com/magnets",
  },
};

export default function MagnetsPage() { return <MagnetsStudio />; }
