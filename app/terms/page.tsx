import type { Metadata } from "next";
import { PolicyPage } from "@/components/policy";

export const metadata: Metadata = {
  alternates: {
    canonical: "https://www.celebra-momentos.com/terms",
  },
};

export default function TermsPage() { return <PolicyPage type="terms" />; }
