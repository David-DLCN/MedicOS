import type { NextConfig } from "next";

const isProduction = process.env.NODE_ENV === "production";

/**
 * Security headers for every response, static files included. The
 * Content-Security-Policy is set per request in src/middleware.ts (it carries
 * a nonce). Rationale: docs/equipo/entregas/T-007-seguridad.md.
 */
const securityHeaders = [
  // HTTPS only for two years, subdomains included. Production only: browsers ignore it over
  // plain HTTP, and it must never pin localhost during development.
  ...(isProduction
    ? [{ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" }]
    : []),
  { key: "X-Content-Type-Options", value: "nosniff" },
  // Fallback for browsers without CSP frame-ancestors.
  { key: "X-Frame-Options", value: "DENY" },
  // Booking and invoice links carry tokens in the path: never send the address to other sites.
  { key: "Referrer-Policy", value: "same-origin" },
  {
    key: "Permissions-Policy",
    value: [
      "camera=()",
      "microphone=()",
      "geolocation=()",
      "display-capture=()",
      "payment=()",
      "usb=()",
      "serial=()",
      "hid=()",
      "midi=()",
      "accelerometer=()",
      "gyroscope=()",
      "magnetometer=()",
      "browsing-topics=()",
    ].join(", "),
  },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
