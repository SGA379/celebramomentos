import type { Metadata } from "next";
import { PolicyPage } from "@/components/policy";

export const metadata: Metadata = {
  title: "Términos y Condiciones | Celebra Momentos",
  description: "Condiciones de compra, personalización, envío y devoluciones de los productos de Celebra Momentos.",
  alternates: {
    canonical: "https://www.celebra-momentos.com/terms",
  },
};

export default function TermsPage() { return <PolicyPage type="terms" />; }
