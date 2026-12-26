import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Contacto y Ayuda | Celebra Momentos",
  description: "Escríbenos si tienes dudas sobre tu pedido, tus fotos, tu diseño o el envío. El equipo de Celebra Momentos te ayuda en España y Portugal.",
  alternates: {
    canonical: "https://www.celebra-momentos.com/contact",
  },
};

export default function ContactLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return children;
}
