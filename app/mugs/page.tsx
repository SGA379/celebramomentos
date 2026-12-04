import type { Metadata } from "next";

import { MugStudio } from "@/components/product-studio";

export const metadata: Metadata = {
  alternates: {
    canonical: "https://www.celebra-momentos.com/mugs",
  },
};

export default function MugsPage() {
  return <MugStudio />;
}
