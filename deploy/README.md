# PaperPal Production Deployment Runbook

Production architecture:

```text
Browser ──► paperpal.<domain>       Cloudflare Pages (apps/web static build, free)
   │            (session & CSRF cookies scoped to .paperpal.<domain>)
   └──► api.paperpal.<domain>       Hetzner VPS (Docker Compose)
                                     ├─ caddy    (HTTPS via Let's Encrypt, SSE-safe proxy)
                                     ├─ api      (gunicorn config.wsgi + WhiteNoise)
                                     ├─ worker   (celery worker, concurrency 2, OCR_JOBS=1)
                                     ├─ beat     (celery beat: export cleanup + demo reset)
                                     └─ redis    (broker + cache/throttles)
                         ├──► Neon Postgres + pgvector (free tier, `paperpal-prod`)
                         ├──► Cloudflare R2 (private bucket + presigned URLs)
                         ├──► OpenRouter (chat + embeddings, prepaid credit cap)
                         └──► Groq (Whisper voice, free tier)
```

---

## 1. Deploy-Day Checklist (One-Time Setup)

### 1.1 Domain & DNS (Cloudflare Registrar)
1. Buy a domain at Cloudflare Registrar (sold at cost) and enable 2FA.
2. Add an `A` record for `api.paperpal` pointing to the VPS IPv4 address (**DNS-only / grey cloud** while Caddy obtains its Let's Encrypt certificate).
3. Connect `paperpal.<domain>` to Cloudflare Pages (see §1.7).

### 1.2 Hetzner VPS Hardening
1. Enable 2FA on Hetzner Cloud and add your SSH public key.
2. Create an **Ubuntu 24.04** CX23-class VPS (2 vCPU, 4 GB RAM, 40 GB SSD) in the region nearest your Neon project.
3. Attach a Hetzner Cloud Firewall allowing **only** inbound TCP `22`, `80`, `443` (and UDP `443` for HTTP/3).
4. SSH in as `root` once to bootstrap a non-root `deploy` user, harden SSH, and install Docker:
   ```bash
   adduser --disabled-password --gecos "" deploy
   usermod -aG sudo deploy
   mkdir -p /home/deploy/.ssh
   cp /root/.ssh/authorized_keys /home/deploy/.ssh/
   chown -R deploy:deploy /home/deploy/.ssh
   chmod 700 /home/deploy/.ssh && chmod 600 /home/deploy/.ssh/authorized_keys

   # Disable root login and SSH password auth
   cat <<'EOF' > /etc/ssh/sshd_config.d/99-hardening.conf
   PermitRootLogin no
   PasswordAuthentication no
   PubkeyAuthentication yes
   EOF
   systemctl reload ssh

   # Automatic security updates
   apt-get update && apt-get install -y unattended-upgrades ca-certificates curl git
   dpkg-reconfigure -fnoninteractive unattended-upgrades

   # Install Docker Engine + Compose plugin (official repo)
   curl -fsSL https://get.docker.com | sh
   usermod -aG docker deploy
   ```
5. Verify SSH login as `deploy` in a new terminal before closing `root`.

### 1.3 Neon Postgres (`paperpal-prod`)
1. Create project `paperpal-prod` in the region closest to the Hetzner VPS.
2. Copy the **pooled** connection string (`?sslmode=require`) for `DATABASE_URL` in `deploy/.env.prod` (`DB_CONN_MAX_AGE=60` lets Neon scale to zero cleanly).
3. You do **not** need to run `CREATE EXTENSION vector` manually — migration `library/0012` runs `VectorExtension()` automatically.

### 1.4 Cloudflare R2 (Private Bucket + Backups)
1. Create two private buckets:
   - `paperpal-prod` (application PDFs & annotated exports — **keep public `r2.dev` access OFF**).
   - `paperpal-backups` (weekly `pg_dump` archives).
2. Create two **bucket-scoped** R2 API tokens (Object Read & Write): one scoped only to `paperpal-prod`, one scoped only to `paperpal-backups`.
3. On `paperpal-prod` → **Settings → CORS Policy**, paste [r2-cors.json](r2-cors.json) with `https://paperpal.<domain>` substituted. This is required because the viewer fetches presigned PDFs over XHR/`fetch()`.
4. On `paperpal-prod` → **Settings → Object Lifecycle Rules**, add a rule deleting prefix `exports/` after **1 day** (safety net if Celery beat ever pauses).

### 1.5 OAuth Apps (Google & GitHub)
- **Google Cloud Console** → OAuth 2.0 Web Client:
  - Authorized JavaScript origins: `https://paperpal.<domain>`, `https://api.paperpal.<domain>`
  - Authorized redirect URI: `https://api.paperpal.<domain>/accounts/google/login/callback/`
  - Publish the OAuth consent screen **"In production"** so any Google user can sign in.
- **GitHub Developer Settings** → OAuth App (create a dedicated production app):
  - Homepage URL: `https://paperpal.<domain>`
  - Authorization callback URL: `https://api.paperpal.<domain>/accounts/github/login/callback/`

### 1.6 AI Provider Keys & Sentry
- **OpenRouter:** create a dedicated `paperpal-prod` API key with a hard credit cap (prepaid balance + key limit).
- **Groq:** create a `paperpal-prod` key (free tier, no card).
- **Sentry:** create a Django project and copy its DSN into `SENTRY_DSN` (leave blank to disable).

### 1.7 Cloudflare Pages (Frontend `apps/web`)
1. Connect the GitHub repo in Cloudflare Pages:
   - **Production branch:** `main`
   - **Root directory:** `apps/web`
   - **Build command:** `npm run build`
   - **Build output directory:** `dist`
   - **Node version:** `NODE_VERSION=22`
2. Set production environment variables in Cloudflare Pages:
   - `VITE_API_BASE=https://api.paperpal.<domain>/api/v1`
   - `VITE_EXTENSION_ID=mmiklkblpnbgbfefbgdlojnmfmnbblip`
   - `VITE_GITHUB_REPO_URL=https://github.com/nazeeftawfeeq/paperpal`
   - `VITE_TURNSTILE_SITE_KEY=<optional>`
3. Attach custom domain `paperpal.<domain>`. Cloudflare Pages automatically serves `index.html` for SPA routes and applies `apps/web/public/_headers`.

### 1.8 First Boot on the VPS
```bash
git clone https://github.com/nazeeftawfeeq/paperpal.git /home/deploy/paperpal
cd /home/deploy/paperpal
cp deploy/.env.prod.example deploy/.env.prod
chmod 600 deploy/.env.prod
nano deploy/.env.prod   # Fill in all production secrets & domains

# Verify Django production deploy checks before going live
docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env.prod build
docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env.prod run --rm api \
  python manage.py check --deploy --fail-level WARNING

# Start stack, migrate, create admin, seed the demo library
docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env.prod up -d
docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env.prod exec api python manage.py migrate
docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env.prod exec api python manage.py createsuperuser
docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env.prod exec api python manage.py seed_demo

# Verify health endpoint over HTTPS
curl -fsS https://api.paperpal.<domain>/api/v1/health/
```

---

## 2. Redeploying

### Deploy v1 (Manual SSH Build)
```bash
ssh deploy@<vps-ip>
cd /home/deploy/paperpal
git pull origin main
docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env.prod up -d --build
docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env.prod exec -T api python manage.py migrate --noinput
curl -fsS https://api.paperpal.<domain>/api/v1/health/
```

### Deploy v2 (Automated GHCR via GitHub Actions)
`.github/workflows/deploy.yml` builds and pushes `ghcr.io/<owner>/paperpal-backend` whenever CI passes on `main` (or via manual `workflow_dispatch`), then SSHes into the VPS to pull, restart, and migrate.

To activate v2:
1. In `deploy/.env.prod` on the VPS, set:
   ```dotenv
   BACKEND_IMAGE=ghcr.io/<owner>/paperpal-backend:main
   ```
   (If the GHCR package is private, run `docker login ghcr.io` once on the VPS as `deploy`.)
2. Add these **GitHub Actions Repository Secrets**:
   - `DEPLOY_HOST` — VPS IP or hostname
   - `DEPLOY_USER` — `deploy`
   - `DEPLOY_SSH_KEY` — dedicated ed25519 private key authorized in `/home/deploy/.ssh/authorized_keys`
   - `DEPLOY_PATH` — `/home/deploy/paperpal` (optional; defaults to `/home/deploy/paperpal`)
3. For the Chrome extension releases (`.github/workflows/release-extension.yml`), set **GitHub Actions Repository Variables**:
   - `EXTENSION_API_BASE=https://api.paperpal.<domain>/api/v1`
   - `EXTENSION_WEB_URL=https://paperpal.<domain>`

---

## 3. Operations, Backups & Monitoring

### Uptime Monitoring
Configure two free **UptimeRobot** HTTP(S) monitors (5-minute interval):
1. `https://api.paperpal.<domain>/api/v1/health/` (keyword: `"status": "ok"`)
2. `https://paperpal.<domain>/login` (HTTP 200)

### Weekly Database Backups (`pg_dump` → R2 `paperpal-backups`)
Install `postgresql-client` and `awscli` on the VPS, create `/home/deploy/.paperpal-backup.env` (`chmod 600`) with `DATABASE_URL` (use Neon's direct/unpooled URL for `pg_dump`) and the `paperpal-backups` R2 token, then add a Sunday 04:00 UTC cron job:
```cron
0 4 * * 0 set -a && . /home/deploy/.paperpal-backup.env && set +a && /home/deploy/paperpal/deploy/backup-db.sh >> /home/deploy/paperpal-backup.log 2>&1
```

#### Restore Drill (Run Once After Launch)
1. Download the newest archive from `paperpal-backups`:
   ```bash
   aws s3 ls s3://paperpal-backups/postgres/ --endpoint-url "$R2_BACKUP_ENDPOINT_URL"
   aws s3 cp s3://paperpal-backups/postgres/<latest>.sql.gz /tmp/restore-test.sql.gz --endpoint-url "$R2_BACKUP_ENDPOINT_URL"
   ```
2. Restore into a **fresh Neon branch or temporary local pgvector container** (never overwrite production directly):
   ```bash
   docker run --rm -d --name pp-restore -e POSTGRES_PASSWORD=test -e POSTGRES_DB=restore_test pgvector/pgvector:pg16
   gunzip -c /tmp/restore-test.sql.gz | docker exec -i pp-restore psql -U postgres -d restore_test
   docker exec pp-restore psql -U postgres -d restore_test -c "SELECT count(*) FROM auth_user; SELECT count(*) FROM library_document;"
   docker rm -f pp-restore && rm -f /tmp/restore-test.sql.gz
   ```

### Emergency Cost / Abuse Kill Switches
Edit `deploy/.env.prod` and restart `api` + `worker` (`docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env.prod up -d api worker`):
- `AI_ENABLED=0` — pauses all AI calls (reading, annotating, and uploading keep working).
- `UPLOADS_ENABLED=0` — pauses new PDF uploads (HTTP 503).
- `DEMO_LOGIN_ENABLED=0` — disables "Try the demo".

### Hosting Future Portfolio Projects on the Same VPS
Each new project runs its own Compose stack on a shared external Docker network (or Caddy container) and gets its own `api.<project>.<domain>` block in `Caddyfile`. PaperPal's containers stay within ~1 GB total RAM, leaving ~3 GB free on a 4 GB box.
