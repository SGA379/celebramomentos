import type { Metadata } from "next";
import { PolicyPage } from "@/components/policy";

export const metadata: Metadata = {
  title: "Política de Privacidad | Celebra Momentos",
  description: "Cómo recopila, utiliza y protege Celebra Momentos tus datos personales y tus fotos, y cómo ejercer tus derechos.",
  alternates: {
    canonical: "https://www.celebra-momentos.com/privacy",
  },
};

export default function PrivacyPage() { return <PolicyPage type="privacy" />; }
