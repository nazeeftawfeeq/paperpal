# PaperPal — Development & Configuration Guide

Local development setup, Chrome extension build, environment variables, management commands, testing, API overview, and troubleshooting. For production deployment, see [deploy/README.md](../deploy/README.md).

---

## Prerequisites

- **Python 3.13**
- **Node.js 20+** (CI uses Node 22)
- **PostgreSQL 15+** with the [pgvector](https://github.com/pgvector/pgvector) extension installed on the server (migration `library/0012` runs `CREATE EXTENSION IF NOT EXISTS vector`; there is no SQLite fallback)
- **Redis** (for Celery broker, cache, and per-user throttles)
- **Tesseract OCR** (`tesseract-ocr` + `tesseract-ocr-eng`) on `PATH` (optional — needed by OCRmyPDF v17 for scanned PDFs; Ghostscript is not required because rasterization uses `pypdfium2`)
- **OpenRouter API key** (`LLM_API_KEY`) for chat, summaries, metadata, technical terms, and embeddings, and **Groq API key** (`STT_API_KEY`, free tier) for voice questions. Without them the app still runs, but AI steps are skipped or fail gracefully.

---

## Local Setup

### 1. Backend (`apps/backend`)

```bash
cd apps/backend
python -m venv .venv
source .venv/bin/activate          # Windows: .venv\Scripts\activate
pip install -r requirements.txt -c constraints.txt
cp .env.example .env               # Edit with DATABASE_URL, REDIS_URL, API keys, DEBUG=True
python manage.py migrate
python manage.py runserver         # http://127.0.0.1:8000
```

Run Celery worker and beat in separate terminals (with the venv active):

```bash
# Worker (Windows requires --pool=solo)
celery -A config worker --loglevel=info
celery -A config worker --loglevel=info --pool=solo

# Beat (hourly export cleanup + nightly demo account reset)
celery -A config beat --loglevel=info
```

Seed the demo account (optional — powers **Try the demo** on `/login`):

```bash
python manage.py seed_demo
```

This downloads nine open-access CC BY 4.0 documents on the history, craft, and future of video games into `apps/backend/demo-papers/` (gitignored), runs the processing pipeline (~$0.02 of AI total), saves three CC BY-ND 4.0 web articles from The Conversation (one per folder, embedded for search), and creates sample annotations, notebook pages, cited AI conversations, three thematic folders (`History & Craft`, `Players & Industry`, `Future of Games`) alongside two root documents, and four part-read documents (so the folder tree, Continue reading strip, and cross-document search shine on the first visit). Re-running finishes only what is missing and deletes previously seeded demo papers no longer in `DEMO_PAPERS`; `--reset-only` resets sample content with zero AI calls or downloads, and `--reprocess` re-runs the pipeline.

### 2. Web App (`apps/web`)

```bash
cd apps/web
npm install
cp .env.example .env.local         # Optional: defaults proxy /api, /_allauth, /accounts, /media to :8000
npm run dev                        # http://localhost:5173
```

### 3. Chrome Extension (`apps/extension`)

The Hybrid Chrome MV3 companion pairs a zero-reflow **Smart Capture Popup** (toolbar click, inline `+ New folder` & post-save move) with Chrome's persistent **Side Panel** (`Alt+Shift+P` or 1-click popup launcher). It supports 1-click browser-session PDF capture (arXiv, PubMed, IEEE Xplore, ScienceDirect, Google Scholar, direct PDFs with preserved academic metadata), automatic Unpaywall Open Access PDF fallback (`GET /api/v1/library/open-access/`), a quiet `academic_only` Shadow-DOM save pill with post-save folder switching, a live `✓` in-library toolbar badge, streaming multi-turn/ephemeral page Q&A synced with PaperPal's Editorial Reader View (`/article/:id`), instant + semantic library search, and instant 6-style citations. It is distributed as a zip on [GitHub Releases](https://github.com/nazeeftawfeeq/paperpal/releases) rather than the Chrome Web Store. Its `manifest.json` pins a public RSA `key` so every unpacked install receives the deterministic Extension ID `mmiklkblpnbgbfefbgdlojnmfmnbblip`, which enables strict CORS allowlisting and one-click token handoff from `/connect-extension`.

**Build from source:**

```bash
cd apps/extension
npm install
cp .env.example .env.local         # Optional: override VITE_API_BASE / VITE_WEB_URL
npm test                           # Run Vitest unit & component suite
npm run build
```

Then open `chrome://extensions/`, enable **Developer mode**, click **Load unpacked**, select `apps/extension/dist`, click the PaperPal toolbar icon (or press `Alt+Shift+P` for the Side Panel), and click **Connect PaperPal** (press `Alt+Shift+S` anytime to quick-save the active paper or article).

A plain build talks to a local backend (`http://127.0.0.1:8000`). To use it with the live site instead, put these in `apps/extension/.env.local` before `npm run build`:

```bash
VITE_API_BASE=https://paperpal-api.nazeef.dev/api/v1
VITE_WEB_URL=https://paperpal.nazeef.dev
```

<details>
<summary>How the pinned <code>manifest.json</code> <code>key</code> and Extension ID were generated</summary>

A 2048-bit RSA key pair was generated with OpenSSL, keeping the private `.pem` strictly out of git (`.gitignore` excludes `*.pem` and `.local/`) and embedding only the base64-encoded DER SubjectPublicKeyInfo public key as `"key"` in `apps/extension/manifest.json`:

```bash
openssl genrsa 2048 | openssl pkcs8 -topk8 -nocrypt -out .local/paperpal-extension.pem
openssl rsa -in .local/paperpal-extension.pem -pubout -outform DER | openssl base64 -A
openssl rsa -in .local/paperpal-extension.pem -pubout -outform DER \
  | openssl dgst -sha256 -binary \
  | xxd -p -l 16 \
  | tr '0123456789abcdef' 'abcdefghijklmnop'
```

</details>

---

## Project Structure

```text
paperpal/
├── apps/
│   ├── backend/
│   │   ├── accounts/          # OAuth adapters, ExtensionToken auth, demo helpers, usage/profile APIs
│   │   ├── config/            # Settings, healthcheck, URLs, Celery app, PaperPalTestRunner
│   │   └── library/           # Models, views/ (split by domain), tasks, services/ (llm, rag, voice, pdf_export), demo/, eval/
│   ├── web/
│   │   └── src/
│   │       ├── app/           # Router, RequireAuth, shell banners (App.tsx)
│   │       ├── components/    # shadcn/ui primitives, PaperPalLogo, ThemeToggle
│   │       ├── contexts/      # User, Theme, Usage, UploadQueue contexts
│   │       ├── features/
│   │       │   ├── article/   # Editorial Reader View (/article/:id), ArticleMarkdown, ArticleRightRail, citations
│   │       │   ├── auth/      # LoginPage (editorial landing), ConnectExtensionPage
│   │       │   ├── citations/ # CitationsModal + metadata editor
│   │       │   ├── export/    # ExportDialog, ExportList, useExports
│   │       │   ├── guide/     # Lazy-loaded interactive onboarding guide
│   │       │   ├── legal/     # Public /privacy page
│   │       │   ├── library/   # Modular tri-pane library (papers + folder-filed articles), semantic search, UploadTray
│   │       │   ├── settings/  # SettingsModal (profile, theme, delete account)
│   │       │   └── viewer/    # EmbedPDF engine, annotations/, commands/, navigation/, panels/, shell/
│   │       ├── hooks/         # useViewport, usePageTitle, etc.
│   │       └── styles/        # Unified Tailwind CSS 4 + OKLCH tokens (app.css)
│   └── extension/             # Hybrid Chrome MV3 companion: popup/, sidepanel/, extract/, content/ (savePill + extract), background/, Vitest
├── deploy/                    # Production Docker Compose (home/vps), Caddyfile, backup script, runbook
└── docs/                      # Developer documentation & README visual assets
```

---

## Configuration (Environment Variables)

See [apps/backend/.env.example](../apps/backend/.env.example) and [deploy/.env.prod.example](../deploy/.env.prod.example) for annotated templates. Never commit `.env` files.

### Required

| Variable | Description |
| --- | --- |
| `SECRET_KEY` | Django secret key (required whenever `DEBUG=False`; app refuses to start with a blank or dev key) |
| `DATABASE_URL` | PostgreSQL (+ `pgvector`) connection URL |
| `REDIS_URL` | Redis URL for Celery broker, cache, and throttles (default `redis://localhost:6379/0`) |
| `LLM_API_KEY` | OpenRouter API key for chat, summaries, metadata, technical terms, and embeddings |
| `STT_API_KEY` | Groq API key for voice transcription (`whisper-large-v3-turbo`) |

### Object Storage (Cloudflare R2)

| Variable | Description | Default |
| --- | --- | --- |
| `USE_R2` | Enable R2 storage (`1` = R2, `0` = local `media/` in dev) | `0` |
| `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` | Bucket-scoped R2 credentials | — |
| `R2_BUCKET_NAME` / `R2_ENDPOINT_URL` | Private R2 bucket name and S3-compatible endpoint | — |
| `R2_QUERYSTRING_AUTH` / `R2_QUERYSTRING_EXPIRE` | Presigned URLs and expiry in seconds | `True` / `3600` |
| `R2_PUBLIC_BASE` | Optional public domain (used only when `R2_QUERYSTRING_AUTH=False`) | — |

### Runtime, AI & OCR

| Variable | Description | Default |
| --- | --- | --- |
| `DEBUG` | Debug mode (`True`/`1` in local `.env` only) | `False` |
| `ALLOWED_HOSTS` / `CORS_ORIGINS` | Allowed hostnames and frontend CORS origins | `localhost` in dev; required in prod |
| `DB_CONN_MAX_AGE` | Persistent DB connection lifetime in seconds (keep ~60 for Neon) | `60` |
| `SECURE_PROXY_SSL_HEADER`, `SECURE_SSL_REDIRECT`, `SECURE_HSTS_SECONDS` | HTTPS/proxy hardening (health endpoint stays exempt from SSL redirect) | On when `DEBUG=False` |
| `SENTRY_DSN` | Optional Sentry DSN for Django + Celery error monitoring | (blank) |
| `ENABLE_OCR`, `OCR_STRATEGY`, `OCR_MIN_CHARS_PER_PAGE`, `OCR_JOBS`, `OCR_MAX_PAGES` | OCRmyPDF v17 (`smart`, `always`, `never`; `pypdfium2` + Tesseract) | `1`, `smart`, `100`, `1`, `60` |
| `LLM_BASE_URL`, `LLM_CHAT_MODEL`, `LLM_FALLBACK_MODELS` | OpenRouter chat endpoint, primary model, and up to 3 fallbacks | `deepseek/deepseek-v4.1-flash` |
| `LLM_PROVIDER_PREFERENCES` | OpenRouter routing JSON sent with chat and embedding requests | `{"sort": "price", "data_collection": "deny"}` |
| `LLM_REASONING_EFFORT` | Reasoning effort for thinking models | `none` |
| `EMBED_MODEL`, `EMBED_DIMENSIONS`, `EMBED_BATCH_SIZE`, `EMBED_QUERY_INSTRUCTION` | Embedding model and vector size (validated against DB schema at startup) | `qwen/qwen3-embedding-8b`, `1024`, `32` |
| `STT_BASE_URL`, `STT_MODEL`, `MAX_VOICE_MB`, `MAX_VOICE_SECONDS` | Groq Whisper voice settings and caps | `whisper-large-v3-turbo`, `1`, `30` |

### Cost Limits & Abuse Protection

Every provider call writes a `UsageEvent` row. Per-user quotas return HTTP `429` with `Retry-After` (staff exempt), and a site-wide daily USD circuit breaker pauses AI (`503`) while reading, annotating, and uploads keep working.

| Variable | Description | Default |
| --- | --- | --- |
| `AI_ENABLED` / `AI_DAILY_BUDGET_USD` | Global AI kill switch and daily spend circuit breaker (`-1` disables) | `1` / `0.10` |
| `UPLOADS_ENABLED` / `MAX_TOTAL_STORAGE_MB` | Global upload kill switch and total stored PDF cap | `1` / `8000` |
| `QUOTA_AI_QUESTIONS_PER_DAY` / `QUOTA_VOICE_PER_DAY` / `QUOTA_CLIPS_PER_DAY` | Per-user daily AI, voice, and article save quotas | `30` / `15` / `10` |
| `QUOTA_DEMO_AI_QUESTIONS_PER_DAY` / `QUOTA_DEMO_VOICE_PER_DAY` | Shared demo account daily pools | `100` / `30` |
| `DEMO_RESET_HOUR_UTC` / `DEMO_PAPERS_DIR` | Nightly demo reset hour (`-1` disables) and local PDF cache | `3` / `apps/backend/demo-papers` |
| `QUOTA_MAX_DOCUMENTS` / `QUOTA_MAX_STORAGE_MB` / `QUOTA_OCR_PAGES` | Per-user document, storage, and lifetime OCR page limits | `15` / `100` / `100` |
| `MAX_UPLOAD_MB` / `MAX_BULK_FILES` / `MAX_BULK_MB` / `MAX_PAGES_PER_DOC` | Single upload, bulk upload (under Cloudflare's 100 MB cap), and AI page cap | `20` / `20` / `90` / `60` |
| `THROTTLE_AI`, `THROTTLE_VOICE`, `THROTTLE_UPLOAD`, `THROTTLE_SEARCH`, `THROTTLE_CLIP` | Per-user rate limits | `10/min`, `5/min`, `60/hour`, `30/min`, `10/min` |

---

## Testing & Management Commands

### Automated Tests

```bash
# Backend (set TEST_DATABASE_URL to a local pgvector container for ~15s runs)
cd apps/backend
python manage.py test
python manage.py check --deploy --fail-level WARNING

# Web app
cd apps/web
npm run lint
npm test
npm run build

# End-to-end (Playwright; set E2E_DATABASE_URL in apps/backend/.env to auto-boot an
# isolated local Postgres + Django:8001 + Vite preview:5174 stack, or pass E2E_BASE_URL
# to target an already-running dev server with DEBUG=True)
cd apps/web
npx playwright install chromium   # once
npm run test:e2e

# Extension
cd apps/extension
npm test
npm run build
```

`PaperPalTestRunner` blocks unmocked network AI calls so backend tests never spend API credits. E2E tests seed isolated users and synthetic PDFs via `python manage.py seed_e2e` with zero AI calls.

### Useful Backend Management Commands

- `python manage.py seed_demo [--reset-only] [--reprocess]` — seed or reset the public demo library (9 papers and 3 web articles).
- `python manage.py eval_models [--dry-run] [--models a/x,b/y] [--questions N]` — benchmark candidate chat models on the app's own prompts over 3 arXiv papers and write `eval-results/<timestamp>/report.md`.
- `python manage.py eval_retrieval [--dry-run] [--compare-bare] [--verbose-misses]` — benchmark dense, Postgres FTS, and hybrid RRF retrieval (`hit@1/3/5/6`, `MRR@10`) over `eval_set.json`'s 24 answerable questions.
- `python manage.py reembed [--dry-run] [--all] [--user-id N]` — rebuild `pgvector` chunks and embeddings after chunking upgrades or changing `EMBED_MODEL`.
- `python manage.py cleanup_orphaned_documents --dry-run` — inspect or remove orphaned storage objects.

---

## API Overview

All REST endpoints live under `/api/v1/` (full routes in [apps/backend/library/urls.py](../apps/backend/library/urls.py) and [apps/backend/accounts/urls.py](../apps/backend/accounts/urls.py)):

| Endpoint | Purpose |
| --- | --- |
| `GET /api/v1/health/` | Unauthenticated health check (verifies PostgreSQL + Redis) |
| `GET /api/v1/accounts/csrf/`, `GET/PATCH/DELETE /api/v1/accounts/me/`, `POST /api/v1/accounts/logout/` | Session auth, profile edit, account deletion |
| `POST /api/v1/accounts/demo-login/`, `GET /api/v1/accounts/usage/` | Demo session and daily quota/usage summary |
| `GET/POST/DELETE /api/v1/accounts/extension-token/` | Chrome extension bearer token lifecycle |
| `GET /api/v1/library/index/` | The whole library (folders, papers, articles, reading progress, marks) in a constant number of queries; the web library and extension read this |
| `GET/POST /api/v1/library/folders/`, `GET/POST /api/v1/library/documents/` | Folder tree and document library |
| `POST /api/v1/library/documents/clip_from_web/`, `GET/PATCH/DELETE /api/v1/library/web-clips/` | Saved articles (with Markdown reader content, folders, sharing, and `chat_history`) |
| `POST /api/v1/library/documents/bulk_upload/`, `GET /api/v1/library/documents/processing_statuses/` | Batch uploads and processing progress |
| `POST /api/v1/library/documents/semantic_search/` | `pgvector` semantic search across papers & articles |
| `GET/POST /api/v1/library/annotations/`, `.../comments/`, `.../resolve/` | PDF annotations and anchored comment threads |
| `GET/PUT /api/v1/library/documents/{id}/note/`, `.../reading-state/` | Private Tiptap notebook and saved reading position |
| `POST /api/v1/library/ai-conversations/ask_ai/`, `.../chat_with_content/`, `POST /api/v1/library/voice-query/` | Streaming RAG & article Q&A (SSE, saved or ephemeral) and Whisper voice queries |
| `POST /api/v1/library/documents/{id}/export/`, `GET /api/v1/library/exports/{task_id}/` | Async annotated PDF export |

---

## Troubleshooting

- **Document stuck on "Processing…":** Check `redis-cli ping` → `PONG` and verify the Celery worker is running (`celery -A config worker -l info`, adding `--pool=solo` on Windows).
- **AI features failing or paused:** Confirm `LLM_API_KEY` (OpenRouter) and `STT_API_KEY` (Groq) in `apps/backend/.env`, check OpenRouter credit and `AI_DAILY_BUDGET_USD`, and inspect `AI usage:` lines in backend/worker logs.
- **OCR not running:** Verify `tesseract` is on `PATH` (on Windows, add `C:\Program Files\Tesseract-OCR` to `PATH`; Ghostscript is not required).
