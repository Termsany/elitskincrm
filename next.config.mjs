/**
 * What a page may load and talk to. Scripts stay open to inline and https because the interactive HTML brochures are shown in a
 * sandboxed srcdoc frame, which inherits this policy (it is also how they work with no connection); data can only be sent to this app.
 */
const csp = [
  "default-src 'self'", "script-src 'self' 'unsafe-inline' 'unsafe-eval' https: data: blob:", "style-src 'self' 'unsafe-inline' https: data:",
  "img-src 'self' data: blob: https:", "font-src 'self' data: https:", "media-src 'self' data: blob: https:", "connect-src 'self' data: blob:",
  "worker-src 'self' blob:", "frame-src 'self' blob:", "manifest-src 'self'", "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'self'",
].join("; ");

/** Security headers for every page and API response. HTML brochures add their own stricter sandbox CSP on top. */
const securityHeaders = [
  { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(self), microphone=(self), geolocation=(self), payment=(), usb=(), interest-cohort=()" },
  { key: "Content-Security-Policy", value: csp },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin-allow-popups" },
  { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  poweredByHeader: false,
  // loaded from node_modules as is: its unzipper dependency names an optional S3 client the bundler cannot resolve
  serverExternalPackages: ["exceljs"],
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
  // these win over what a route sets, so an HTML brochure — which brings its own sandbox policy — is left out of the page policy
  async headers() {
    const noCsp = securityHeaders.filter(h => h.key !== "Content-Security-Policy");
    return [
      { source: "/((?!api/products/brochures/).*)", headers: securityHeaders },
      { source: "/api/products/brochures/:path*", headers: noCsp },
    ];
  },
};
export default nextConfig;
