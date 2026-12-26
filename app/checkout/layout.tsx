import type { Metadata } from "next";

// The checkout and its return pages (success, PayPal) belong to one purchase: never in search results,
// like the cart and the account.
export const metadata: Metadata = {
  robots: {
    index: false,
    follow: true,
  },
};

export default function CheckoutLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return children;
}
