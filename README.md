# Elite Skin CRM — crm.eliteskinsa.com

Web app عربي RTL لإدارة زيارات المناديب الطبية — مبني من نظام SARA (4 مناديب × 4 منتجات × 170 طبيب/عيادة).

## Stack
Next.js 16 (App Router) + TypeScript + Tailwind CSS + PostgreSQL 16 + pg + bcryptjs + zod

## Run locally
```bash
cp .env.example .env   # then edit POSTGRES_PASSWORD / BOOTSTRAP_*
npm install
docker compose up --build
# app at http://localhost:3100
```

## Environment
Required at first boot (docker):
- `POSTGRES_PASSWORD` — strong password for DB
- `BOOTSTRAP_ADMIN_EMAIL` / `BOOTSTRAP_ADMIN_PASSWORD` (12+ chars) — first admin
- `BOOTSTRAP_ADMIN_NAME` — optional display name
- `REP_BOOTSTRAP_PASSWORD` — optional, if set creates/updates 4 reps with same initial password (also 12+ chars)
- `CRON_SECRET` — long random string for the scheduled endpoints (reminders worker)

All optional variables (Daftra, shared key with «المالية», AI, SMTP/WhatsApp alerts, off-server backups) are listed
with a comment in `.env.example`; docker compose forwards each one to the app, and an empty value keeps the default.

Local dev without docker: set `DATABASE_URL` and `BOOTSTRAP_*` in `.env` (or export them) then:
```bash
npm run db:migrate   # node scripts/migrate.mjs, the same runner docker uses
npm run dev
```

## Roles
- **admin** — sees all visits, manages doctors, full dashboard
- **sales_rep** — sees only own visits, product locked to `assigned_product_id`, cannot manage master data

## Visit rules
- `notes` required ≥10 chars (enforced in DB CHECK + zod)
- `visited_at` defaults to `now()` server-side; client may omit
- `status`: planned | completed | cancelled | follow_up
- visit_items kind: sample | order

## Deploy on the VPS behind Nginx → crm.eliteskinsa.com
Every push to `main` runs `.github/workflows/deploy.yml`: the CI checks (lint, typecheck, tests, build) run
first, and only if they pass it SSHes into the server and runs `scripts/auto-deploy.sh`, which fast-forwards
`/opt/elite-crm`, builds the app image, takes a database backup, restarts `app` + `reminders` (both run the
same image) and rolls back to the last good image if the health check fails.

First-time setup:
1. DNS: an `A` record for `crm` pointing at the server.
2. On the server:
   ```bash
   git clone <repo> /opt/elite-crm && cd /opt/elite-crm
   cp .env.example .env && nano .env  # fill secrets
   docker compose up -d --build
   docker compose logs -f app
   curl -s http://127.0.0.1:3100/api/health
   ```
3. Nginx — `client_max_body_size` must be `20m` (uploads go up to 19MB; the app accepts bodies up to 20MB):
   ```nginx
   server {
     server_name crm.eliteskinsa.com;
     client_max_body_size 20m;
     location / {
       proxy_pass http://127.0.0.1:3100;
       proxy_http_version 1.1;
       proxy_set_header Host $host;
       proxy_set_header X-Real-IP $remote_addr;
       proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
       proxy_set_header X-Forwarded-Proto $scheme;
       proxy_set_header Upgrade $http_upgrade;
       proxy_set_header Connection $connection_upgrade;
     }
   }
   ```
   Then `nginx -t && systemctl reload nginx` and `certbot --nginx -d crm.eliteskinsa.com --redirect`

## Backups
Kept outside the checkout, in `/opt/elite-crm-backups` (never inside the Docker build context):
- `daily/` — `scripts/backup-db.sh` (cron, daily), gzipped `pg_dump`, kept 14 days
- `uploads/` — `scripts/backup-uploads.sh` (cron, daily), tar of the uploads volume, kept 14 days
- `predeploy/` — taken by `auto-deploy.sh` before every deploy (migrations run when the new app starts), newest 10 kept.
  If that backup fails, the deploy continues only when a backup from the last 24 hours exists; otherwise it stops
  and the running version stays up.

Each successful backup (and each deploy, from `auto-deploy.sh`) is reported to the app in the `ops_runs` table. The
owner's «صحة النظام» page (`/admin/system`) shows the last ones, and the reminder worker's daily `system_watch` job
notifies the owner when the daily database or uploads backup is older than 26 hours (so a missing or broken cron entry
shows up within a day).

Off-server copy: install and configure `rclone` for root, then set `BACKUP_RCLONE_REMOTE` (e.g. `b2:elite-crm-backups`)
in `/opt/elite-crm/.env`. The daily DB and uploads backups are then copied there (retention on the remote is up to
the remote's own lifecycle rules). Without it every run logs a warning that the backups exist on this server only.

Backups from before this change are still in `/opt/elite-crm/backups` and are not touched; delete them by hand
once the new location has a couple of weeks of backups.

Restore the database: `gunzip -c <file>.sql.gz | docker exec -i elite-crm-db-1 sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"'`
