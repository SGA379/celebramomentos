import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Tarjetas de Aniversario y Cumpleaños | Celebra Momentos",
  description: "Elige entre tarjetas Tradicional, Collage o Magazine y personalízalas con tus fotos y tu mensaje para cumpleaños y aniversarios. Envío a España y Portugal.",
  alternates: {
    canonical: "https://www.celebra-momentos.com/templates",
  },
};

export default function TemplatesLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return children;
}
