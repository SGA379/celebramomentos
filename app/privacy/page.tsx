import type { Metadata } from "next";
import { PolicyPage } from "@/components/policy";

export const metadata: Metadata = {
  alternates: {
    canonical: "https://www.celebra-momentos.com/privacy",
  },
};

export default function PrivacyPage() { return <PolicyPage type="privacy" />; }
