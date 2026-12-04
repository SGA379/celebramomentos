import type { Metadata } from "next";

export const metadata: Metadata = {
  alternates: {
    canonical: "https://www.celebra-momentos.com/templates",
  },
};

export default function TemplatesLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return children;
}
