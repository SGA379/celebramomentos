import type { Metadata } from "next";

export const metadata: Metadata = {
  alternates: {
    canonical: "https://www.celebra-momentos.com/customize",
  },
  robots: {
    index: true,
    follow: true,
  },
};

export default function CustomizeLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return children;
}
