import type { Metadata } from "next";

export const metadata: Metadata = {
  alternates: {
    canonical: "https://www.celebra-momentos.com/contact",
  },
};

export default function ContactLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return children;
}
