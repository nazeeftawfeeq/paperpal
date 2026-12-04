# PaperPal Production Deployment Runbook

PaperPal's backend runs as one Docker Compose stack (`deploy/docker-compose.prod.yml`). The
frontend is a static build on Cloudflare Pages, the database is Neon Postgres and the files are in
a private Cloudflare R2 bucket, so the server itself holds almost no data: if it dies, any machine
running the same commands brings PaperPal back with nothing lost.

There are two ways for the internet to reach the API, chosen with `COMPOSE_PROFILES` in
`deploy/.env.prod`:

| | `home` (default) | `vps` |
|---|---|---|
| Machine | any spare PC with Ubuntu Server 24.04 | a rented VPS with a public IP |
| Way in | **Cloudflare Tunnel** (`cloudflared` container) | **Caddy** with Let's Encrypt |
| Open ports | **none** (the tunnel only connects outwards, so it works behind CGNAT) | 22, 80, 443 |
| HTTPS | Cloudflare's edge certificate | Let's Encrypt |
| Automatic deploys reach it over | **Tailscale** (a private network) | SSH to the public IP |
| Request size limit | **100 MB** (Cloudflare's free plan; `MAX_BULK_MB` keeps uploads under it) | none from us |

```text
Browser ──► paperpal.<domain>        Cloudflare Pages (apps/web static build, free)
   │
   └──► paperpal-api.<domain>        Cloudflare edge ──(Tunnel)──► home server   [home]
                                     or straight to the VPS, Caddy in front      [vps]
                                     Docker Compose:
                                       ├─ cloudflared (home) / caddy (vps)
                                       ├─ api      (gunicorn config.wsgi + WhiteNoise)
                                       ├─ worker   (celery worker: OCR, summaries, embeddings, exports)
                                       ├─ beat     (celery beat: export cleanup + demo reset)
                                       └─ redis    (broker + cache/throttles)
                         ├──► Neon Postgres + pgvector (free tier, `paperpal-prod`)
                         ├──► Cloudflare R2 (private bucket + presigned URLs)
                         ├──► OpenRouter (chat + embeddings, prepaid credit cap)
                         └──► Groq (Whisper voice, free tier)
```

**Hostnames:** keep both **one level** below your domain (`paperpal.<domain>` and
`paperpal-api.<domain>`, not `api.paperpal.<domain>`). Cloudflare's free Universal SSL certificate
covers only `<domain>` and `*.<domain>`, and every tunnelled request is served by Cloudflare's edge.

**Cookies:** the API's session and CSRF cookies stay **host-only** on `paperpal-api.<domain>`
(`SESSION_COOKIE_DOMAIN` and `CSRF_COOKIE_DOMAIN` unset). The two hosts are the same site, so the
browser sends the API's cookies with the web app's requests (SameSite=Lax), and the web app reads
the CSRF token from `GET /api/v1/accounts/csrf/` instead of the cookie. Nothing is shared with
other apps on the same domain.

---

## 1. Deploy-Day Checklist (One-Time Setup)

### 1.1 Domain & DNS (Cloudflare)
1. Register a domain (or bring one) and put its DNS on Cloudflare (Free plan); enable 2FA.
2. SSL/TLS → Edge Certificates → **Always Use HTTPS: On**.
3. **home:** no DNS records to add by hand; the tunnel creates `paperpal-api` (§1.8).
   **vps:** add an `A` record `paperpal-api` → the VPS's IPv4 (**DNS-only / grey cloud** while Caddy gets its certificate).
4. `paperpal.<domain>` is attached to Cloudflare Pages in §1.9.

### 1.2a Home server (profile `home`)
1. Install **Ubuntu Server 24.04** with OpenSSH, and import your SSH public key during the install
   (or add it to `~/.ssh/authorized_keys` afterwards). Reserve the server's address on your router.
2. Run the bootstrap script once (it's safe to run again, e.g. after a disk swap):
   ```bash
   git clone https://github.com/<owner>/paperpal.git ~/paperpal-bootstrap
   cd ~/paperpal-bootstrap
   ip -br link                     # the Wi-Fi interface starts with "wl" (skip --wifi on Ethernet)
   sudo ./deploy/home-bootstrap.sh --lan 192.168.1.0/24 --wifi wlan0 [--nvidia 580-server]
   ```
   It updates the system, turns SSH passwords and root login off, sets up the firewall (SSH from
   the LAN and over Tailscale only), stops sleep, turns Wi-Fi power saving off, lets security
   updates reboot at night, installs Docker, creates the `deploy` user, installs Tailscale and,
   with `--nvidia`, a GPU driver that lets the card idle. `--help` lists every option.
3. `sudo tailscale up` and approve the machine; in the Tailscale admin console, **disable key
   expiry** for it. Install Tailscale on your own devices too, so you can SSH in from anywhere.
4. **Never publish ports on this box without thinking.** Ports Docker publishes (`ports:` in a
   compose file) skip ufw's rules. The home profile publishes none: `cloudflared` reaches `api`
   over the private `paperpal` network, which is also why the API can trust Cloudflare's
   `CF-Connecting-IP` and `X-Forwarded-Proto` headers.

### 1.2b VPS (profile `vps`)
1. Enable 2FA at the provider and add your SSH public key.
2. Create an **Ubuntu 24.04** VPS (2 vCPU, 4 GB RAM is enough) in the region nearest your Neon project.
3. Attach a provider firewall allowing **only** inbound TCP `22`, `80`, `443` (and UDP `443` for HTTP/3).
4. SSH in as `root` once to bootstrap a non-root `deploy` user, harden SSH, and install Docker:
   ```bash
   adduser --disabled-password --gecos "" deploy
   usermod -aG sudo deploy
   mkdir -p /home/deploy/.ssh
   cp /root/.ssh/authorized_keys /home/deploy/.ssh/
   chown -R deploy:deploy /home/deploy/.ssh
   chmod 700 /home/deploy/.ssh && chmod 600 /home/deploy/.ssh/authorized_keys

   # Disable root login and SSH password auth
   cat <<'EOF' > /etc/ssh/sshd_config.d/01-hardening.conf
   PermitRootLogin no
   PasswordAuthentication no
   KbdInteractiveAuthentication no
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
1. Create project `paperpal-prod` (Postgres 16) in the region closest to the server.
2. Copy the **pooled** connection string (`?sslmode=require`) for `DATABASE_URL` in `deploy/.env.prod` (`DB_CONN_MAX_AGE=60` lets Neon scale to zero cleanly). Keep the **direct** one for `pg_dump` (§3).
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
  - Authorized JavaScript origins: `https://paperpal.<domain>`, `https://paperpal-api.<domain>`
  - Authorized redirect URI: `https://paperpal-api.<domain>/accounts/google/login/callback/`
  - Branding: home page `https://paperpal.<domain>`, privacy policy `https://paperpal.<domain>/privacy`, authorized domain `<domain>`
  - Publish the OAuth consent screen **"In production"** so any Google user can sign in.
- **GitHub Developer Settings** → OAuth App (create a dedicated production app; one app has one callback URL):
  - Homepage URL: `https://paperpal.<domain>`
  - Authorization callback URL: `https://paperpal-api.<domain>/accounts/github/login/callback/`

### 1.6 AI Provider Keys & Sentry
- **OpenRouter:** create a dedicated `paperpal-prod` API key with a hard credit cap (prepaid balance + key limit). In its privacy settings, don't allow providers that store or train on prompts (the app also sends `"data_collection": "deny"`).
- **Groq:** create a `paperpal-prod` key (free tier, no card).
- **Sentry:** create a Django project and copy its DSN into `SENTRY_DSN` (leave blank to disable).

### 1.7 Secrets file
On the server, as the `deploy` user:
```bash
git clone https://github.com/<owner>/paperpal.git /home/deploy/paperpal
cd /home/deploy/paperpal
cp deploy/.env.prod.example deploy/.env.prod
chmod 600 deploy/.env.prod
nano deploy/.env.prod   # every production secret and hostname; COMPOSE_PROFILES=home or vps
```
- **home:** `COMPOSE_PROFILES=home`, `TUNNEL_TOKEN` (§1.8), `TRUSTED_CLIENT_IP_HEADER=CF-Connecting-IP`, `TRUSTED_PROXY_COUNT=0`.
- **vps:** `COMPOSE_PROFILES=vps`, `API_DOMAIN=paperpal-api.<domain>`, `TRUSTED_PROXY_COUNT=1`, no `TRUSTED_CLIENT_IP_HEADER`.
- Start with `SECURE_HSTS_SECONDS=3600`; raise it to `31536000` once HTTPS works (§1.10).
- Sizes: the defaults fit a 4 GB VPS. A home server with more cores and RAM can use e.g. `WEB_CONCURRENCY=3`, `WORKER_CONCURRENCY=4`, `OCR_JOBS=2`, `API_MEM_LIMIT=1g`, `WORKER_MEM_LIMIT=3g`.
- Keep a copy of the finished file in your password manager.

A shortcut for the long compose command (add it to the `deploy` user's `~/.bashrc`):
```bash
alias dc='docker compose -f ~/paperpal/deploy/docker-compose.prod.yml --env-file ~/paperpal/deploy/.env.prod'
```

### 1.8 Cloudflare Tunnel (profile `home`)
1. Cloudflare **Zero Trust** → **Networks → Tunnels → Create a tunnel → Cloudflared**; name it after the server.
2. Under **Install connector → Docker**, copy only the **token** (the string after `--token`) into `TUNNEL_TOKEN` in `deploy/.env.prod`. Don't run the `docker run` command it shows: the compose stack runs the connector.
3. Add a **public hostname**: subdomain `paperpal-api`, your domain, service type **HTTP**, URL **`api:8000`**. Cloudflare creates the DNS record itself.
4. The connector image is pinned (`CLOUDFLARED_VERSION`, default in the compose file). Bump it now and then from [cloudflared releases](https://github.com/cloudflare/cloudflared/releases).

### 1.9 Cloudflare Pages (Frontend `apps/web`)
1. Connect the GitHub repo in Cloudflare Pages:
   - **Production branch:** `main`
   - **Root directory:** `apps/web`
   - **Build command:** `npm run build`
   - **Build output directory:** `dist`
   - **Node version:** `NODE_VERSION=22`
2. Set production environment variables in Cloudflare Pages:
   - `VITE_API_BASE=https://paperpal-api.<domain>/api/v1`
   - `VITE_EXTENSION_ID=mmiklkblpnbgbfefbgdlojnmfmnbblip`
   - `VITE_GITHUB_REPO_URL=https://github.com/<owner>/paperpal`
   - `VITE_TURNSTILE_SITE_KEY=<optional>`
   - `VITE_CONTACT_EMAIL=<the address on /privacy>` (optional; the default is the project's own)
3. Attach custom domain `paperpal.<domain>`. Cloudflare Pages automatically serves `index.html` for SPA routes and applies `apps/web/public/_headers`.

### 1.10 First boot
```bash
cd /home/deploy/paperpal
dc build
dc run --rm api python manage.py check --deploy --fail-level WARNING   # must print no issues
dc up -d
dc ps                            # every service "running" / "healthy" within ~1 minute
dc logs --tail=50 cloudflared    # home: "Registered tunnel connection" lines

dc exec api python manage.py migrate
dc exec api python manage.py createsuperuser
dc exec api python manage.py seed_demo      # downloads 9 open-access video game PDFs; ~$0.02 of AI
```
**Check from outside** (e.g. a phone on mobile data):
```bash
curl -fsS https://paperpal-api.<domain>/api/v1/health/          # {"status": "ok", ...}
curl -sS -o /dev/null -w '%{http_code}\n' https://paperpal-api.<domain>/api/v1/accounts/csrf/   # 200, not 301
```
The second one proves the proxy's `X-Forwarded-Proto: https` reaches Django: a `301` (or a
redirect loop in the browser) means `SECURE_PROXY_SSL_HEADER` doesn't match what arrives. Then
sign in with Google and GitHub once, try the demo, and raise `SECURE_HSTS_SECONDS` to `31536000`
(`dc up -d`).

---

## 2. Redeploying

### Deploy v1 (Manual SSH Build)
```bash
ssh deploy@<server>
cd /home/deploy/paperpal
git pull origin main
dc up -d --build
dc exec -T api python manage.py migrate --noinput
docker image prune -f
curl -fsS https://paperpal-api.<domain>/api/v1/health/
```

### Deploy v2 (Automated GHCR via GitHub Actions)
`.github/workflows/deploy.yml` builds and pushes `ghcr.io/<owner>/paperpal-backend` whenever CI
passes on `main` (or via manual `workflow_dispatch`), then SSHes into the server to pull, restart,
migrate and prune old images. Without the deploy secrets it builds the image and skips the deploy.

To activate v2:
1. In `deploy/.env.prod` on the server, set:
   ```dotenv
   BACKEND_IMAGE=ghcr.io/<owner>/paperpal-backend:main
   ```
   (If the GHCR package is private, run `docker login ghcr.io` once on the server as `deploy`.)
2. Create a dedicated deploy key (no passphrase) and authorise it for the `deploy` user:
   ```bash
   ssh-keygen -t ed25519 -C "github-actions-deploy" -f deploy_key -N ""
   # append deploy_key.pub to /home/deploy/.ssh/authorized_keys on the server; deploy_key goes to GitHub
   ```
3. Add these **GitHub Actions Repository Secrets**:
   - `DEPLOY_HOST` — the server's address: its Tailscale MagicDNS name (home) or public IP/hostname (vps)
   - `DEPLOY_USER` — `deploy`
   - `DEPLOY_SSH_KEY` — the private key from step 2
   - `DEPLOY_PATH` — `/home/deploy/paperpal` (optional; that's the default)
   - `DEPLOY_KNOWN_HOSTS` — optional, the output of `ssh-keyscan -H <DEPLOY_HOST>` run once from your own machine (pins the server's host key instead of trusting it on first use)
4. **home only — deploys over Tailscale.** The server has no public IP, so the runner joins your
   tailnet for the length of the job as an ephemeral device tagged `tag:ci`:
   1. In the Tailscale admin console → **Access controls**, paste [tailscale-policy.hujson](tailscale-policy.hujson)
      with the server's Tailscale IP (`tailscale ip -4`) filled in. It keeps your own devices'
      full access and lets `tag:ci` reach **only TCP 22 on the server**; its tests must pass to save.
   2. **Settings → OAuth clients → Generate**: scope **Auth Keys: Write**, tag `tag:ci`.
   3. Add its ID and secret as the repository secrets `TS_OAUTH_CLIENT_ID` and `TS_OAUTH_SECRET`.
   Without them the workflow connects to `DEPLOY_HOST` directly (vps).
5. Push a small commit and watch the Actions tab deploy it.
6. For the Chrome extension releases (`.github/workflows/release-extension.yml`), set **GitHub Actions Repository Variables**:
   - `EXTENSION_API_BASE=https://paperpal-api.<domain>/api/v1`
   - `EXTENSION_WEB_URL=https://paperpal.<domain>`

---

## 3. Operations, Backups & Monitoring

### Uptime Monitoring
Configure two free **UptimeRobot** HTTP(S) monitors (5-minute interval):
1. `https://paperpal-api.<domain>/api/v1/health/` (keyword: `"status": "ok"`)
2. `https://paperpal.<domain>/login` (HTTP 200)

### Weekly Database Backups (`pg_dump` → R2 `paperpal-backups`)
Install the tools once as the admin user (`sudo apt install -y postgresql-client` and
`sudo snap install aws-cli --classic` on Ubuntu 24.04), create `/home/deploy/.paperpal-backup.env`
(`chmod 600`) with `DATABASE_URL` (Neon's **direct**/unpooled URL) and the `paperpal-backups` R2
token (see the variables at the top of [backup-db.sh](backup-db.sh); the shell reads this file, so put each value in single quotes, e.g. `DATABASE_URL='postgresql://...&channel_binding=require'`), then add a weekly cron job for
the `deploy` user (`crontab -e`). Times are UTC; pick an hour when nobody needs the network, e.g.
Sunday 21:00 UTC:
```cron
0 21 * * 0 set -a && . /home/deploy/.paperpal-backup.env && set +a && /home/deploy/paperpal/deploy/backup-db.sh >> /home/deploy/paperpal-backup.log 2>&1
```
The newest 4 dumps are kept (`BACKUP_KEEP_COUNT`).

#### Restore Drill (Run Once After Launch, then every few months)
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

### Day-to-day commands
| Command | Does |
|---|---|
| `dc ps` | container status |
| `dc logs -f --tail=100 api` | follow the API's log (also `worker`, `beat`, `cloudflared`) |
| `dc restart worker` | restart one service |
| `dc pull && dc up -d` | update to the newest image by hand |
| `dc exec api python manage.py shell` | Django shell inside the running app |
| `docker system df`, `docker image prune -f` | disk used by Docker; remove unused images |

Everything restarts by itself after a reboot or power cut (`restart: unless-stopped`; Docker
starts at boot). Unattended upgrades may reboot the server at night when an update needs it.

### Emergency Cost / Abuse Kill Switches
Edit `deploy/.env.prod` and restart `api` + `worker` (`dc up -d api worker`):
- `AI_ENABLED=0` — pauses all AI calls (reading, annotating, and uploading keep working).
- `UPLOADS_ENABLED=0` — pauses new PDF uploads (HTTP 503).
- `DEMO_LOGIN_ENABLED=0` — disables "Try the demo".

### Hosting Future Portfolio Projects on the Same Server
- **home:** each project runs its own Compose stack on its own Docker network and gets its own
  public hostname on the same tunnel (`<project>-api.<domain>` → `http://<service>:<port>`), with
  that service also joined to the network `cloudflared` is on. No published ports, no new firewall rules.
- **vps:** each project gets its own site block in the `Caddyfile` on a shared Docker network.
