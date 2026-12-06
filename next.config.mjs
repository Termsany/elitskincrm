/** Security headers for every page and API response. HTML brochures add their own stricter sandbox CSP on top. */
const securityHeaders = [
  { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(self), microphone=(self), geolocation=(self), payment=(), usb=(), interest-cohort=()" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'self'; base-uri 'self'; object-src 'none'; form-action 'self'" },
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  poweredByHeader: false,
  // the report PDFs (visits, executive) read their fonts and the logo from disk at runtime, and playwright-core loads files the
  // tracer does not follow (browsers.json) — src/lib/pdf-render.ts
  outputFileTracingIncludes: {
    "/api/admin/visits/pdf": ["./src/lib/pdf-assets/*.woff2", "./public/brand/logo-full.png", "./node_modules/playwright-core/**/*"],
    "/api/admin/visits/daily-report": ["./src/lib/pdf-assets/*.woff2", "./public/brand/logo-full.png", "./node_modules/playwright-core/**/*"],
    "/api/admin/reports/executive": ["./src/lib/pdf-assets/*.woff2", "./public/brand/logo-full.png", "./node_modules/playwright-core/**/*"],
    "/api/admin/reports/executive/pdf": ["./src/lib/pdf-assets/*.woff2", "./public/brand/logo-full.png", "./node_modules/playwright-core/**/*"],
  },
  experimental: {
    // src/proxy.ts runs on /api, and Next buffers request bodies for the proxy up to this size (default 10MB).
    // Uploads accept up to 15MB (library, requests) and 19MB (brochures). Nginx client_max_body_size must be 20m too.
    proxyClientMaxBodySize: "20mb",
  },
  async headers() { return [{ source: "/:path*", headers: securityHeaders }]; },
};
export default nextConfig;
