import type { Metadata } from "next";
import { PolicyPage } from "@/components/policy";

export const metadata: Metadata = {
  alternates: {
    canonical: "https://www.celebra-momentos.com/cookies",
  },
};

export default function CookiesPage() { return <PolicyPage type="cookies" />; }
