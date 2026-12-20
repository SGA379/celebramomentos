/** @type {import('next').NextConfig} */
const nextConfig = {
  poweredByHeader: false,
  // Sent with every page and API answer. The content policy only covers what cannot affect the shop's own
  // scripts (Stripe, PayPal, Google Tag Manager and Meta keep working): no other site may show the shop or
  // its admin inside a frame, and pages cannot load plugins or change the base of their links.
  async headers() {
    return [{
      source: "/:path*",
      headers: [
        { key: "Content-Security-Policy", value: "frame-ancestors 'self'; base-uri 'self'; object-src 'none'" },
        { key: "X-Frame-Options", value: "SAMEORIGIN" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
      ],
    }];
  },
  experimental: {
    // The calendar print file (lib/pod/calendar-pdf.ts, lib/pod/pdf-preflight.ts) embeds these fonts and ICC
    // profiles, read from disk at run time. They are listed here so they are deployed with every API function
    // (paid-order hooks, cron, admin) that can make it.
    outputFileTracingIncludes: {
      "/api/**/*": ["./lib/pod/fonts/**/*", "./lib/pod/icc/**/*"],
    },
  },
};

export default nextConfig;
