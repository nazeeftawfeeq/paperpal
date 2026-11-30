# 📚 PaperPal – Personal Research Assistant

<p align="center">
  <strong>An AI-powered research assistant for organizing, annotating, and understanding your PDF documents</strong>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Django-5.2-092E20?logo=django" alt="Django">
  <img src="https://img.shields.io/badge/React-19-61DAFB?logo=react" alt="React">
  <img src="https://img.shields.io/badge/TypeScript-5.8-3178C6?logo=typescript" alt="TypeScript">
  <img src="https://img.shields.io/badge/PostgreSQL-pgvector-336791?logo=postgresql" alt="PostgreSQL">
  <img src="https://img.shields.io/badge/Chrome-Extension-4285F4?logo=googlechrome" alt="Chrome Extension">
</p>

---

## ✨ Features

### 📁 Document Library Management
- **Folder Organization** – Create nested folder structures to organize your research papers
- **Document Upload** – Upload PDFs with automatic metadata extraction (title, authors, publication year)
- **Smart Processing** – Automatic text extraction with OCR fallback for scanned documents
- **Semantic Search** – Find documents using natural language queries powered by vector embeddings

### 📖 Advanced PDF Viewer
- **Responsive Viewer** – Smooth PDF rendering with zoom, page navigation, and thumbnails
- **Highlights & Notes** – Create color-coded highlights with attached notes
- **Freehand Drawing** – Annotate directly on pages with customizable pen tools
- **Text Selection** – Select text to highlight, copy, or ask AI questions about it
- **Export Options** – Export annotated PDFs with customizable watermarks

### 🤖 AI-Powered Features
- **Document Chat** – Ask questions about your documents and get AI-generated answers with citations
- **Auto-Summarization** – Generate concise summaries of lengthy research papers
- **Metadata Extraction** – Automatically extract title, authors, and publication details via OpenRouter
- **Voice Questions** – Dictate questions in the viewer, transcribed via Groq Whisper with paper-specific technical terms

### 🔗 Chrome Extension
- **Side Panel** – Access your library without leaving your current tab
- **Quick Save** – Save PDFs from any webpage directly to your library
- **Context Integration** – Highlight text on any page and search your library for related documents

### 👥 Collaboration
- **Document Sharing** – Share documents with other users as viewers or commenters
- **Real-time Avatars** – See who else is viewing a shared document
- **Annotation Visibility** – View and interact with shared annotations

---

## 🏗️ Architecture

```
paperpal/
├── apps/
│   ├── backend/          # Django REST API
│   ├── web/              # React SPA
│   └── extension/        # Chrome Extension (MV3)
```

### Backend (`apps/backend`)
| Technology | Purpose |
|------------|---------|
| Django 5.2 | Web framework |
| Django REST Framework | API layer |
| Celery + Redis | Async task processing |
| PostgreSQL + pgvector | Database with vector search |
| OpenRouter (OpenAI-compatible API) | Chat (answers, summaries, metadata, terms) and embeddings (`qwen/qwen3-embedding-8b`, 1024-d) |
| Groq (OpenAI-compatible API) | Voice transcription (`whisper-large-v3-turbo`) |
| ocrmypdf v17 + pypdfium2 / Tesseract | Local OCR processing (no Ghostscript required) |
| Cloudflare R2 | Object storage |

### Web App (`apps/web`)
| Technology | Purpose |
|------------|---------|
| React 19 | UI framework |
| Vite 7 | Build tool & dev server |
| TypeScript 5.8 | Type safety |
| React Router 7 | Routing |
| Axios | API client |
| react-pdf-viewer / pdf.js | PDF rendering |
| Lucide React | Icon library |
| Bootstrap 5 | CSS framework |

### Extension (`apps/extension`)
| Technology | Purpose |
|------------|---------|
| Manifest V3 | Chrome extension platform |
| React 19 | Side panel & popup UI |
| CRXJS Vite Plugin | Extension bundling |

---

## 🚀 Getting Started

### Prerequisites

- **Python 3.13**
- **Node.js 20+**
- **PostgreSQL 15+** with the [pgvector](https://github.com/pgvector/pgvector) extension installed on the server (see the note below)
- **Redis** (for the Celery task queue)
- **Tesseract OCR** (`tesseract-ocr` + `tesseract-ocr-eng`) on your `PATH` (optional, needed by OCRmyPDF v17 to OCR scanned PDFs; Ghostscript is not required because rasterization uses `pypdfium2`)
- **OpenRouter API key** (chat and semantic search) and **Groq API key** (voice questions, free tier)

> [!NOTE]
> You don't need to run `CREATE EXTENSION vector` yourself. Migration `library/0012` runs `CREATE EXTENSION IF NOT EXISTS vector`, so the pgvector package must be installed on the Postgres server and the database role used by Django must be allowed to create extensions (Neon's owner role is). There is no SQLite fallback: `DATABASE_URL` must point at Postgres.

> [!IMPORTANT]
> Two API keys are needed for the AI features:
> - **OpenRouter** (`LLM_API_KEY`): AI chat with documents, auto-summarization, metadata and term extraction, and semantic search (embeddings)
> - **Groq** (`STT_API_KEY`): voice questions (free tier available, no credit card required)
>
> Without them, the app will run but these features are skipped or fail.

### Backend Setup

1. **Navigate to the backend directory:**
   ```bash
   cd apps/backend
   ```

2. **Create and activate a virtual environment:**
   ```bash
   python -m venv .venv
   source .venv/bin/activate  # On Windows: .venv\Scripts\activate
   ```

3. **Install dependencies:**
   ```bash
   pip install -r requirements.txt -c constraints.txt
   ```

4. **Configure environment variables:**
   ```bash
   cp .env.example .env
   # Edit .env with your configuration (API keys, database URL, etc.)
   ```

   > [!CAUTION]
   > **Never commit your `.env` file!** It contains sensitive credentials. The `.gitignore` is already configured to exclude `.env` files.

5. **Run database migrations:**
   ```bash
   python manage.py migrate
   ```

6. **Start the development server:**
   ```bash
   python manage.py runserver
   ```

7. **Start Celery worker** (in a separate terminal):
   ```bash
   # Linux/Mac
   celery -A config worker --loglevel=info

   # Windows (requires --pool=solo)
   celery -A config worker --loglevel=info --pool=solo
   ```

8. **Start Celery beat** (in another terminal). It runs the scheduled jobs: the hourly `cleanup_expired_exports` task that deletes expired PDF exports, and the nightly `reset_demo_account` (see below):
   ```bash
   celery -A config beat --loglevel=info
   ```

9. **Seed the demo account** (optional; "Try the demo" on `/login` signs into it):
   ```bash
   python manage.py seed_demo
   ```
   It downloads four open-access papers into `demo-papers/` (gitignored), processes them (about $0.01 of AI in all) and adds sample annotations, a notebook page and an AI conversation. Run it again at any time: it only finishes what is missing. `--reset-only` puts the sample content back without AI or downloads (beat does this nightly at `DEMO_RESET_HOUR_UTC`), and `--reprocess` runs the pipeline again. If a publisher refuses the download, save the PDF as `demo-papers/<key>.pdf` by hand (the keys are in `library/demo/content.py`).

### Web App Setup

1. **Navigate to the web app directory:**
   ```bash
   cd apps/web
   ```

2. **Install dependencies:**
   ```bash
   npm install
   ```

3. **Configure environment variables:**
   ```bash
   # Create .env.local file
   cp .env.example .env.local
   # Edit .env.local if you need to change the API base URL
   ```

4. **Start the development server:**
   ```bash
   npm run dev
   ```

5. **Open the app:**
   Navigate to `http://localhost:5173` in your browser.

### Chrome Extension Setup

The Chrome extension is distributed as a zip on **GitHub Releases** (not the Chrome Web Store). Its `manifest.json` pins a public `key` so every unpacked install gets the same deterministic Extension ID (`mmiklkblpnbgbfefbgdlojnmfmnbblip`), which is required for CORS allowlisting and one-click token handoff from `/connect-extension`.

#### Install from GitHub Releases (recommended for users)

1. Download the latest `paperpal-extension-v*.zip` from the repository's **Releases** page.
2. Unzip the archive to a permanent folder on your computer (the extracted folder should contain `manifest.json` directly inside it).
3. Open `chrome://extensions/` in Chrome (or any Chromium browser).
4. Turn on **Developer mode** (top-right toggle).
5. Click **Load unpacked** and select the extracted folder containing `manifest.json`.
6. Confirm the extension ID is `mmiklkblpnbgbfefbgdlojnmfmnbblip`, pin the PaperPal icon to your toolbar, click it, and choose **Connect to PaperPal** to sign in and link your account (no passwords — uses a revocable `ExtensionToken`).
7. You can revoke the connection anytime from the extension popup (**Disconnect**) or from `/connect-extension` in the web app.

#### Build from source (for developers)

1. **Navigate to the extension directory:**
   ```bash
   cd apps/extension
   ```

2. **Install dependencies:**
   ```bash
   npm install
   ```

3. **Configure environment variables (optional):**
   ```bash
   cp .env.example .env.local
   # Edit VITE_API_BASE / VITE_WEB_URL if not using local defaults.
   # VITE_WEB_URL also sets manifest.json externally_connectable.matches at build time.
   ```

4. **Build the extension:**
   ```bash
   npm run build
   ```

5. **Load in Chrome:**
   - Open `chrome://extensions/`, enable **Developer mode**, click **Load unpacked**, and select `apps/extension/dist`.
   - Click the PaperPal toolbar icon → **Connect to PaperPal** (opens `http://localhost:5173/connect-extension`).

<details>
<summary>How the pinned <code>manifest.json</code> <code>key</code> and Extension ID were generated</summary>

A 2048-bit RSA key pair was generated with OpenSSL, keeping the private key (`.pem`) strictly out of git (`.gitignore` excludes `*.pem` and `.local/`) and embedding only the DER-encoded SubjectPublicKeyInfo public key (base64) as `"key"` in `apps/extension/manifest.json`:

```bash
# 1. Generate a private key outside the repo (keep in a password manager; never commit)
openssl genrsa 2048 | openssl pkcs8 -topk8 -nocrypt -out .local/paperpal-extension.pem

# 2. Extract the base64-encoded DER public key for manifest.json "key"
openssl rsa -in .local/paperpal-extension.pem -pubout -outform DER | openssl base64 -A

# 3. Derive Chrome's 32-char extension ID (first 16 bytes of SHA-256(DER pubkey), hex 0-f mapped to a-p)
openssl rsa -in .local/paperpal-extension.pem -pubout -outform DER \
  | openssl dgst -sha256 -binary \
  | xxd -p -l 16 \
  | tr '0123456789abcdef' 'abcdefghijklmnop'
```

</details>

---

## ⚙️ Configuration

### Environment Variables

The backend requires the following environment variables (see `apps/backend/.env.example` for full details):

#### Required Variables

| Variable | Description |
|----------|-------------|
| `SECRET_KEY` | Django secret key. Required unless `DEBUG=True` (then a fixed dev key is used); the app refuses to start without it, or with the dev key, when `DEBUG` is off (generate with: `python -c "from django.core.management.utils import get_random_secret_key; print(get_random_secret_key())"`) |
| `DATABASE_URL` | PostgreSQL (with pgvector) connection URL with credentials. Always required |
| `REDIS_URL` | Redis connection for Celery (default: `redis://localhost:6379/0`) |
| `LLM_API_KEY` | OpenRouter API key for chat, summaries, metadata, terms and embeddings (search, RAG) |
| `STT_API_KEY` | Groq API key for voice questions (`whisper-large-v3-turbo`) |

#### Storage Configuration (Cloudflare R2)

| Variable | Description |
|----------|-------------|
| `USE_R2` | Enable R2 storage (`1` = enabled, `0` = use local storage) |
| `R2_ACCESS_KEY_ID` | Cloudflare R2 access key |
| `R2_SECRET_ACCESS_KEY` | Cloudflare R2 secret key |
| `R2_BUCKET_NAME` | R2 bucket name (private bucket in production) |
| `R2_ENDPOINT_URL` | R2 S3-compatible endpoint URL |
| `R2_QUERYSTRING_AUTH` | Presigned URLs for private buckets (default `True`) |
| `R2_QUERYSTRING_EXPIRE` | Presigned URL lifetime in seconds (default `3600`) |
| `R2_PUBLIC_BASE` | Optional public R2 domain (used only when `R2_QUERYSTRING_AUTH=False`) |

#### Optional Configuration

| Variable | Description | Default |
|----------|-------------|---------|
| `DEBUG` | Enable debug mode (`True`/`1`). Set it to `True` in your local `.env` | `False` |
| `LOG_LEVEL` | Console log level for the app and libraries | `INFO` |
| `DJANGO_LOG_LEVEL` | Console log level for Django's own loggers | `INFO` |
| `CORS_ORIGINS` | Comma-separated list of allowed frontend origins | `http://localhost:5173,http://127.0.0.1:5173` |
| `ALLOWED_HOSTS` | Comma-separated list of allowed hosts (required in production) | `localhost,127.0.0.1` in dev; empty in prod |
| `DB_CONN_MAX_AGE` | Persistent Postgres connection lifetime in seconds (keep ~60 for Neon scale-to-zero) | `60` |
| `SECURE_PROXY_SSL_HEADER` | Reverse-proxy HTTPS header (`Header,value`, `true`, or `false`) | `HTTP_X_FORWARDED_PROTO,https` when `DEBUG=False` |
| `SECURE_SSL_REDIRECT` | Redirect HTTP to HTTPS (`/api/v1/health/` stays exempt for container probes) | `True` when `DEBUG=False` |
| `SECURE_HSTS_SECONDS` | HSTS max-age in seconds (`SECURE_HSTS_INCLUDE_SUBDOMAINS`, `SECURE_HSTS_PRELOAD` also env-driven) | `31536000` when `DEBUG=False` |
| `SENTRY_DSN` | Sentry DSN for Django + Celery error monitoring (disabled when blank) | (blank) |
| `ENABLE_OCR` | Enable OCR processing | `1` |
| `OCR_STRATEGY` | When to run OCR (`smart`, `always`, `never`) | `smart` |
| `OCR_MIN_CHARS_PER_PAGE` | Below this chars/page threshold, `smart` triggers OCR | `100` |
| `OCR_ENGINE` | OCRmyPDF v17 engine (`tesseract` default) | `tesseract` |
| `OCR_JOBS` | Parallel worker count for OCRmyPDF | `1` |
| `OCR_MAX_PAGES` | Max pages to OCR per document (pages beyond are kept as-is) | `60` |
| `ENABLE_EMBEDDINGS` | Enable semantic search embeddings | `1` |
| `LLM_BASE_URL` | OpenAI-compatible base URL for chat | `https://openrouter.ai/api/v1` |
| `LLM_CHAT_MODEL` | OpenRouter model for answers, summaries, metadata and terms | `deepseek/deepseek-v4.1-flash` |
| `LLM_FALLBACK_MODELS` | Comma-separated models tried in order when the main one fails (at most 3) | `deepseek/deepseek-v4-flash,qwen/qwen3.8-flash` |
| `LLM_PROVIDER_PREFERENCES` | OpenRouter provider routing (JSON) sent with every chat and embeddings request | `{"sort": "price", "data_collection": "deny"}` (cheapest host that doesn't store or train on prompts) |
| `LLM_REASONING_EFFORT` | Reasoning effort for thinking models (`none`, `low`, ...; empty = model default) | `none` |
| `EMBED_MODEL` | OpenRouter embedding model (run `manage.py reembed` after changing it) | `qwen/qwen3-embedding-8b` |
| `EMBED_DIMENSIONS` | Embedding size; must match the database columns (the app refuses to start otherwise) | `1024` |
| `EMBED_QUERY_INSTRUCTION` | Instruction put before search queries (empty = none) | `Given a question about a research paper, retrieve the passage of the paper that answers it` |
| `EMBED_BATCH_SIZE` | Texts per embeddings request | `32` |
| `STT_BASE_URL` | OpenAI-compatible base URL for voice transcription | `https://api.groq.com/openai/v1` |
| `STT_MODEL` | Speech-to-text model for voice questions | `whisper-large-v3-turbo` |
| `MAX_VOICE_MB` | Maximum uploaded voice clip size in megabytes | `1` |
| `METADATA_CHARS_LIMIT` | Characters of a PDF's text sent for metadata extraction | `3000` |
| `SUMMARY_CHARS_LIMIT` | Characters of a PDF's text sent for summarisation | `30000` |
| `TERMS_CHARS_LIMIT` | Characters of a PDF's text sent for technical term extraction | `8000` |
| `MAX_QUERY_CHARS` | Max question length for AI chat, page chat and semantic search | `1000` |
| `MAX_CHAT_CONTENT_CHARS` | Max page text for the extension's page chat | `50000` |
| `MAX_CLIP_CHARS` | Max page text for a web clip | `200000` |

#### Cost Limits & Abuse Protection

Every AI call is written to a `UsageEvent` ledger with its cost. Per-user quotas count it (HTTP 429 when one is used up; staff are exempt), and a site-wide circuit breaker turns AI off until 00:00 UTC once a day's spend reaches the budget (HTTP 503; reading, annotating and uploading keep working). `GET /api/v1/accounts/usage/` returns today's usage and limits, which the viewer's AI tab shows.

| Variable | Description | Default |
|----------|-------------|---------|
| `AI_ENABLED` | Kill switch for every AI feature (`1`/`0`) | `1` |
| `AI_DAILY_BUDGET_USD` | Site-wide spend per UTC day that turns AI off (`-1` = no breaker) | `0.10` |
| `UPLOADS_ENABLED` | Kill switch for uploads (`1`/`0`) | `1` |
| `MAX_TOTAL_STORAGE_MB` | All stored PDFs together; uploads pause past it | `8000` |
| `QUOTA_AI_QUESTIONS_PER_DAY` | AI questions per user per day (viewer + extension page chat) | `30` |
| `QUOTA_VOICE_PER_DAY` | Voice questions per user per day | `15` |
| `QUOTA_CLIPS_PER_DAY` | New web clips per user per day | `10` |
| `QUOTA_DEMO_AI_QUESTIONS_PER_DAY` / `QUOTA_DEMO_VOICE_PER_DAY` | The shared demo account's daily pools | `100` / `30` |
| `DEMO_RESET_HOUR_UTC` | When beat resets what demo visitors changed (`-1` = never) | `3` |
| `DEMO_PAPERS_DIR` | Where `seed_demo` caches the demo papers | `apps/backend/demo-papers` |
| `QUOTA_MAX_DOCUMENTS` | Documents per user | `15` |
| `QUOTA_MAX_STORAGE_MB` | Storage per user | `100` |
| `QUOTA_OCR_PAGES` | Pages OCR'd per user, ever (worker CPU) | `100` |
| `MAX_UPLOAD_MB` | Largest PDF | `20` |
| `MAX_BULK_FILES` | Files per bulk upload | `20` |
| `MAX_BULK_MB` | PDF megabytes per bulk upload request; folder uploads are split to fit (keep it under Cloudflare's 100 MB request limit) | `90` |
| `MAX_PAGES_PER_DOC` | Pages summarised and embedded per PDF (the rest stay readable) | `60` |
| `MAX_VOICE_SECONDS` | Longest voice question | `30` |
| `THROTTLE_AI`, `THROTTLE_VOICE`, `THROTTLE_UPLOAD`, `THROTTLE_SEARCH`, `THROTTLE_CLIP` | Per-user rate limits | `10/min`, `5/min`, `60/hour`, `30/min`, `10/min` |

> [!NOTE]
> All configuration is done via environment variables. **Never hardcode credentials in your code.** See [apps/backend/.env.example](apps/backend/.env.example) for a complete configuration template.

### OCR Configuration

OCR can be configured with different strategies:

| Strategy | Behavior |
|----------|----------|
| `smart` | Run OCR only when text extraction is insufficient (default) |
| `always` | Run OCR on all PDFs |
| `never` | Skip OCR entirely |

---

## 🔒 Security

### Environment Files

This project uses environment variables for all sensitive configuration:

- **Backend:** `apps/backend/.env` (local only, not committed)
- **Frontend:** `apps/web/.env.local` (local only, not committed)
- **Extension:** `apps/extension/.env.local` (local only, not committed)
- **Templates:** `.env.example` files are committed as documentation

The `.gitignore` is configured to exclude all `.env` files except `.env.example` templates.

### Best Practices

1. **Never commit `.env` files** - All `.env` files are automatically ignored by git
2. **Use `.env.example` as a template** - Copy to `.env` and fill in your own values
3. **Rotate credentials regularly** - Change API keys and passwords periodically
4. **Use strong secrets** - Generate secure random values for `SECRET_KEY` and passwords
5. **Environment-specific configuration** - Use different credentials for development/production

### CORS Configuration

The backend CORS policy can be customized via the `CORS_ORIGINS` environment variable:

```bash
# In apps/backend/.env
CORS_ORIGINS=http://localhost:5173,http://127.0.0.1:5173,https://your-domain.com
```

This allows your frontend to communicate with the backend API from the specified origins.

---

## 📁 Project Structure

### Backend Structure
```
apps/backend/
├── accounts/          # User authentication & registration
├── config/            # Django settings & configuration
├── library/           # Core library functionality
│   ├── models.py      # Folder, Document, Annotation, Share models
│   ├── views/         # REST API endpoints split by domain
│   ├── serializers.py # DRF serializers
│   ├── tasks.py       # Celery async tasks
│   └── services/      # Business logic services
└── requirements.txt   # Python dependencies
```

### Web App Structure
```
apps/web/src/
├── app/               # App-level components & routing
├── contexts/          # React contexts (auth, etc.)
├── features/
│   ├── auth/          # Authentication pages
│   ├── library/       # Document library UI
│   └── viewer/        # PDF viewer & annotation UI
│       └── components/
│           ├── AIPanel.tsx           # AI chat interface
│           ├── AnnotationLayer.tsx   # PDF annotation rendering
│           ├── AnnotationToolbar.tsx # Annotation tools
│           ├── ExportOptionsModal.tsx# Export configuration
│           ├── PdfToolbar.tsx        # Viewer controls
│           └── ...
├── hooks/             # Custom React hooks
└── lib/               # Utility functions
```

---

## 🛠️ Development

### Running Tests and Checks

**Backend:**
```bash
cd apps/backend
python manage.py test
```

> [!NOTE]
> The backend test suite (`library/tests.py`, `accounts/tests.py`) covers annotations, comments, private notebooks, reading state, sharing/permissions, single & bulk uploads, document & web-clip processing (with OCR and fixture PDFs), RAG/AI streaming chat, voice queries, payload limits, PDF exports, settings fail-fast checks, and user-search privacy. `PaperPalTestRunner` blocks unmocked network AI calls so tests never spend API credits. GitHub Actions CI (`.github/workflows/ci.yml`) runs backend tests + migration checks against `pgvector/pgvector:pg16`, web lint/unit tests/build, and extension build + zip artifact upload.

**Chat model eval** (spends real money, a few cents per run): compares chat models on the app's own prompts over 3 open-access arXiv papers (downloaded on first run) and writes `eval-results/<timestamp>/report.md` with scores and the answers side by side.
```bash
cd apps/backend
python manage.py eval_models --dry-run          # the plan and a token estimate, no AI calls
python manage.py eval_models                    # default candidates
python manage.py eval_models --models a/x,b/y --questions 3
```

**Re-embed** (spends real money, about $0.01 per million tokens, roughly $0.0001 per paper): rebuilds the embeddings of processed documents and web clips that have none, for instance after migration `0029` dropped the old 1536-d OpenAI vectors or after a change of `EMBED_MODEL`. Only the embeddings are redone (no OCR, summary or metadata).
```bash
cd apps/backend
python manage.py reembed --dry-run   # what would be embedded, with a token estimate, no AI calls
python manage.py reembed             # documents and clips without embeddings
python manage.py reembed --all --user-id 3
```

**Web App:**
```bash
cd apps/web
npm run lint
npm test        # Vitest unit tests (src/**/*.test.ts)
npm run build   # runs tsc -b (type check), then vite build
```

**End-to-end tests** (Playwright, `apps/web/e2e/`). Start the backend (`runserver`) and the web dev server first; the tests start nothing. They seed their own throwaway users and documents with `python manage.py seed_e2e` (needs `DEBUG=True`) and spend no AI money.
```bash
cd apps/web
npx playwright install chromium   # once
npm run test:e2e
```

**Extension:**
```bash
cd apps/extension
npm run build   # runs tsc, then vite build
```

### Building & Deploying for Production

See [deploy/README.md](deploy/README.md) for the complete production deployment runbook (a home server behind Cloudflare Tunnel or a VPS with Caddy, Docker Compose, Cloudflare Pages, Neon Postgres, private Cloudflare R2 with CORS & lifecycle rules, weekly `pg_dump` backups, and automated GHCR deploys).

**Backend (Docker):**
```bash
docker build -t paperpal-backend:local apps/backend
cp deploy/.env.prod.example deploy/.env.prod   # fill in production values
docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env.prod up -d --build
```

**Web App (Cloudflare Pages):**
```bash
cd apps/web
VITE_API_BASE=https://paperpal-api.example.com/api/v1 npm run build
```
The production build will be in `apps/web/dist/` (including Cloudflare Pages security headers from `public/_headers`).

---

## ❓ Troubleshooting

### Document stuck on "Processing..."

Document processing (text extraction, OCR, metadata, summarization, embeddings) happens **asynchronously via Celery**. If your documents stay in "Processing" status:

1. **Ensure Redis is running:**
   ```bash
   redis-cli ping  # Should return PONG
   ```

2. **Ensure Celery worker is running:**
   ```bash
   cd apps/backend
   celery -A config worker -l info   # add --pool=solo on Windows
   ```

3. **Check Celery logs** for any errors related to the AI providers, OCR, or database connections.

### AI features returning errors

- Verify `LLM_API_KEY` (OpenRouter: chat, summaries, metadata, embeddings) and `STT_API_KEY` (Groq: voice) are set in `apps/backend/.env`
- Check that your OpenRouter account has credit left and Groq free-tier rate limits haven't been hit
- Every AI call logs an `AI usage:` line with its model, host, tokens and cost
- Review the Celery worker logs for detailed error messages

### OCR not working

- Ensure Tesseract (`tesseract`) is installed and on your `PATH` (OCRmyPDF v17 uses `pypdfium2` for rasterization, so Ghostscript is not required)
- `TESSERACT_CMD` appears in `.env.example` but is not read by any code yet, so setting it has no effect. On Windows, add the Tesseract install folder (e.g. `C:\Program Files\Tesseract-OCR`) to `PATH` instead

---

## 📄 API Overview

The backend exposes a REST API under `/api/v1/`. The main endpoints are:

| Endpoint | Description |
|----------|-------------|
| `GET /api/v1/health/` | Unauthenticated health check (verifies PostgreSQL + Redis) |
| `GET /api/v1/accounts/csrf/` | Issue CSRF cookie for SPA clients |
| `GET /api/v1/accounts/me/` | Current authenticated user |
| `POST /api/v1/accounts/logout/` | End browser session |
| `POST /api/v1/accounts/demo-login/` | Start read-mostly demo session |
| `GET/POST/DELETE /api/v1/accounts/extension-token/` | List, mint, or revoke Chrome extension bearer tokens |
| `GET/POST /api/v1/library/folders/` | List or create folders |
| `GET/POST /api/v1/library/documents/` | List documents or upload one |
| `POST /api/v1/library/documents/bulk_upload/` | Upload many PDFs at once |
| `GET /api/v1/library/documents/{id}/` | Document details |
| `GET /api/v1/library/documents/{id}/processing_status/` | Processing progress |
| `POST /api/v1/library/documents/semantic_search/` | Semantic search |
| `GET/POST /api/v1/library/annotations/` | List or create annotations |
| `POST /api/v1/library/ai-conversations/ask_ai/` | AI chat (RAG) with a document |
| `POST /api/v1/library/voice-query/` | Voice question (Whisper) |
| `GET /api/v1/library/exports/{task_id}/` | Export status |

See `apps/backend/library/urls.py` for the full list.

---

## 🤝 Contributing

1. Fork the repository
2. Create a feature branch (`git checkout -b feature/amazing-feature`)
3. Commit your changes (`git commit -m 'Add amazing feature'`)
4. Push to the branch (`git push origin feature/amazing-feature`)
5. Open a Pull Request

---

## 📝 License

This project is private and not licensed for public use.

---

## 🙏 Acknowledgments

- [EmbedPDF](https://www.embedpdf.com/) for PDF rendering
- [OpenRouter](https://openrouter.ai/) & [Groq](https://groq.com/) for AI capabilities
- [Cloudflare R2](https://www.cloudflare.com/products/r2/) for storage
- [pgvector](https://github.com/pgvector/pgvector) for vector similarity search

### Demo papers
The demo account's library holds these open-access papers, unmodified, under their Creative Commons licences (PaperPal adds its own annotations on top):

- Wei et al., "Chain-of-Thought Prompting Elicits Reasoning in Large Language Models", NeurIPS 2022, [arXiv:2201.11903](https://arxiv.org/abs/2201.11903), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
- B. P. Abbott et al. (LIGO Scientific Collaboration and Virgo Collaboration), "Observation of Gravitational Waves from a Binary Black Hole Merger", Phys. Rev. Lett. 116, 061102 (2016), [doi:10.1103/PhysRevLett.116.061102](https://doi.org/10.1103/PhysRevLett.116.061102), [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/).
- Jumper et al., "Highly accurate protein structure prediction with AlphaFold", Nature 596, 583–589 (2021), [doi:10.1038/s41586-021-03819-2](https://doi.org/10.1038/s41586-021-03819-2), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
- J. P. A. Ioannidis, "Why Most Published Research Findings Are False", PLoS Medicine 2(8): e124 (2005), [doi:10.1371/journal.pmed.0020124](https://doi.org/10.1371/journal.pmed.0020124), [CC BY](https://creativecommons.org/licenses/by/2.5/).
