import type { Metadata } from "next";
import { PolicyPage } from "@/components/policy";

export const metadata: Metadata = {
  title: "Política de Cookies | Celebra Momentos",
  description: "Qué cookies utiliza la web de Celebra Momentos, para qué sirven y cómo cambiar tu elección.",
  alternates: {
    canonical: "https://www.celebra-momentos.com/cookies",
  },
};

export default function CookiesPage() { return <PolicyPage type="cookies" />; }
