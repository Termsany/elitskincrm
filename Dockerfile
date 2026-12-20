# syntax=docker/dockerfile:1

FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm ci --ignore-scripts

FROM node:22-alpine AS builder
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3100 \
    HOSTNAME=0.0.0.0 \
    UPLOAD_DIR=/tmp/elite-crm-uploads \
    CHROMIUM_PATH=/usr/bin/chromium-browser

# headless Chromium renders the visit report PDFs (src/lib/pdf-render.ts); Noto Arabic is the system fallback font
RUN apk add --no-cache chromium font-noto-arabic

RUN addgroup --system --gid 1001 nodejs \
 && adduser --system --uid 1001 nextjs \
 && mkdir -p /tmp/elite-crm-uploads \
 && chown -R nextjs:nodejs /tmp/elite-crm-uploads

COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
# public/ (sw.js, pdf.worker.min.mjs, icons, brand) reaches standalone today only because file tracing happens to pull it in; copy it explicitly
COPY --from=builder --chown=nextjs:nodejs /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/migrations ./migrations
COPY --from=builder --chown=nextjs:nodejs /app/scripts/migrate.mjs ./scripts/migrate.mjs
COPY --from=builder --chown=nextjs:nodejs /app/scripts/plan-reminder-worker.mjs ./scripts/plan-reminder-worker.mjs

USER nextjs
EXPOSE 3100
CMD ["sh", "-c", "node scripts/migrate.mjs && node server.js"]
