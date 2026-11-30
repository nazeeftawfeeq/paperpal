<div align="center">

# PaperPal

**A quieter place to read, annotate, and question research papers.**

[Try Live Demo](https://paperpal.nazeef.dev) · [Chrome Extension (build from source)](docs/development.md#3-chrome-extension-appsextension) · [Privacy](https://paperpal.nazeef.dev/privacy) · [Self-Hosting Guide](deploy/README.md)

[![CI](https://github.com/nazeeftawfeeq/paperpal/actions/workflows/ci.yml/badge.svg)](https://github.com/nazeeftawfeeq/paperpal/actions/workflows/ci.yml)
![Django 5.2](https://img.shields.io/badge/Django-5.2-092E20?logo=django&logoColor=white)
![React 19](https://img.shields.io/badge/React-19-20232A?logo=react&logoColor=61DAFB)
![TypeScript 5.8](https://img.shields.io/badge/TypeScript-5.8-3178C6?logo=typescript&logoColor=white)
![PostgreSQL + pgvector](https://img.shields.io/badge/PostgreSQL-pgvector-336791?logo=postgresql&logoColor=white)

</div>

<br />

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/viewer-preview-ask-dark.webp" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/viewer-preview-ask-light.webp" />
  <img alt="PaperPal PDF viewer displaying the AlphaFold Nature paper with color-coded highlights and a grounded AI answer with clickable numbered citations" src="docs/assets/viewer-preview-ask-light.webp" width="100%" />
</picture>

<p align="center">
  <sub>Open <a href="https://paperpal.nazeef.dev">paperpal.nazeef.dev</a> and click <strong>Try the demo</strong> — 4 pre-loaded open-access papers, no sign-up required, resets nightly.</sub>
</p>

---

## What It Does

- **PDFium WASM Viewer & Annotation Suite** — Headless EmbedPDF v3 (PDFium in a Web Worker) with virtualized scrolling, highlights, underlines, strikeout, squiggly, area snapshots, freehand ink, text boxes, tags, custom colour meanings, undo/redo, Light/Dark/Sepia themes, Focus mode, saved reading position, and a `cmdk` Command Palette.
- **Grounded Hybrid RAG & Voice Q&A** — 1024-d `pgvector` HNSW + PostgreSQL full-text search fused with Reciprocal Rank Fusion (RRF) and quote-page anchoring. Answers stream over SSE with inline `[n]` citations that scroll to and flash the exact passage; voice questions transcribe via Groq Whisper primed with paper-specific technical terms.
- **Private Notebook & Threaded Comments** — Lazy-loaded Tiptap rich-text notebook per paper with live embedded quote cards that jump back to the highlighted passage and Markdown export, alongside Figma-style margin comment pins with threaded replies and resolve/reopen for shared papers.
- **Editable PDF Export & Local OCR** — `pikepdf` writes standards-compliant, editable PDF annotations (`/Highlight`, `/Underline`, `/StrikeOut`, `/Squiggly`, `/Ink`, `/Square`, `/FreeText`, `/Text` + `/Popup` with `/IRT` reply threads) plus optional watermarks. Scanned PDFs are OCR'd locally via OCRmyPDF v17 + `pypdfium2` + Tesseract with no Ghostscript, preserving selectable text layers at $0/page.
- **Library, Sharing & Chrome MV3 Extension** — Nested materialised-path folders, concurrent single and byte-batched folder uploads with real progress/cancel, viewer/commenter sharing, BibTeX/APA/MLA/Chicago citations, and a Chrome MV3 side-panel extension with a pinned deterministic ID (`externally_connectable` token handoff, web clipping, and page chat).
- **Production Cost Guardrails & Privacy** — Per-call `UsageEvent` ledger, per-user daily/total quotas, site-wide daily USD circuit breaker, zero-retention OpenRouter provider routing (`data_collection: "deny"`), social-only OAuth with httpOnly cookies + CSRF, private Cloudflare R2 presigned URLs, and zero visitor tracking.

---

## Feature Preview

| Annotate & Organize | Private Notebook with Linked Quotes |
| :---: | :---: |
| <picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/viewer-preview-annotate-dark.webp" /><source media="(prefers-color-scheme: light)" srcset="docs/assets/viewer-preview-annotate-light.webp" /><img alt="Color-coded annotations synchronized with tagged cards in the Annotations panel" src="docs/assets/viewer-preview-annotate-light.webp" width="100%" /></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/viewer-preview-notebook-dark.webp" /><source media="(prefers-color-scheme: light)" srcset="docs/assets/viewer-preview-notebook-light.webp" /><img alt="Private Tiptap notebook beside the paper with an embedded quote card linking back to the source" src="docs/assets/viewer-preview-notebook-light.webp" width="100%" /></picture> |
| *Color-coded highlights, area snapshots, tags, and threaded comments synced two-way with the page.* | *Drag or send highlights into a private Tiptap notebook; click any quote card to jump straight back.* |

---

## Architecture

```mermaid
flowchart LR
    Browser["Browser & Chrome MV3 Extension"]
    Pages["Cloudflare Pages<br/>paperpal.nazeef.dev"]
    Tunnel["Cloudflare Tunnel<br/>paperpal-api.nazeef.dev"]

    subgraph Server["Self-Hosted Linux Server (Docker Compose)"]
        CFD["cloudflared"]
        API["Django + Gunicorn API"]
        Worker["Celery Worker<br/>OCRmyPDF v17 / Embeddings"]
        Beat["Celery Beat<br/>Cleanup & Demo Reset"]
        Redis["Redis<br/>Broker, Cache & Throttles"]
        CFD --> API
        API <--> Redis
        Worker <--> Redis
        Beat --> Redis
    end

    Neon["Neon PostgreSQL<br/>pgvector HNSW + FTS"]
    R2["Cloudflare R2<br/>Private Presigned URLs"]
    OR["OpenRouter<br/>Chat & Embeddings<br/>data_collection: deny"]
    Groq["Groq<br/>Whisper STT"]
    Sentry["Sentry"]
    CI["GitHub Actions → GHCR<br/>Tailscale SSH Deploy"]

    Browser --> Pages
    Browser --> Tunnel --> CFD
    API & Worker --> Neon
    API & Worker --> R2
    API & Worker --> OR
    API --> Groq
    API & Worker -.-> Sentry
    CI -.-> Server
```

The static React SPA runs on Cloudflare Pages; the Django API, Celery worker/beat, and Redis run inside Docker Compose behind an outbound Cloudflare Tunnel (zero open router ports, zero cold starts; a Caddy `vps` compose profile is included as a drop-in fallback).

---

## Engineering Highlights

- **Self-hosted hybrid cloud (~$3–5/mo):** Always-on Celery worker and Redis with no PaaS cold starts, zero exposed ports via Cloudflare Tunnel, automated GHCR deploys over Tailscale, and weekly `pg_dump` backups to R2 with a verified restore drill.
- **Empirical AI cost engineering:** Custom `manage.py eval_models` benchmark harness over arXiv papers (~$0.0006/paper processing), `data_collection: "deny"` routing, per-user quotas, and a site-wide daily USD circuit breaker that gracefully pauses AI while keeping reading and annotations online.
- **Real PDF internals:** Headless PDFium WASM with page-space coordinate persistence, standards-compliant editable annotations written via `pikepdf`, and Ghostscript-free OCRmyPDF v17 + `pypdfium2`.
- **Editorial design system & performance:** Unified Tailwind CSS v4 + shadcn/ui + OKLCH tokens across Light/Dark/Sepia with self-hosted variable Inter & Newsreader (zero third-party font requests), cutting the CSS bundle **−73.5%** (`329 kB → 87 kB`) with WCAG AA contrast verified across all themes.
- **Testing discipline:** 760+ automated tests (431 Django + 224 Vitest + 113 Playwright e2e), a custom `PaperPalTestRunner` that blocks unmocked AI network calls, and `manage.py check --deploy` enforced on every push in CI.

---

## Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Backend** | Python 3.13, Django 5.2, Django REST Framework, django-allauth (headless OAuth + cookie sessions), Celery 5.4 + Redis, PostgreSQL + `pgvector` (1024-d HNSW + FTS), OCRmyPDF v17 + `pypdfium2` + Tesseract, `pikepdf` + ReportLab, OpenRouter & Groq (OpenAI SDK), Cloudflare R2 (`django-storages`), Gunicorn + WhiteNoise, Sentry |
| **Web App** | React 19, TypeScript 5.8 (strict), Vite 7, React Router 7, Tailwind CSS 4, shadcn/ui (`radix-ui`), EmbedPDF 3.4 (PDFium WASM), Tiptap 3, `cmdk`, `react-markdown`, `sonner`, self-hosted `@fontsource-variable/inter` & `newsreader`, Vitest, Playwright |
| **Extension & Infra** | Chrome Manifest V3 (`@crxjs/vite-plugin`, React 19, pinned deterministic ID), Docker Compose (`home` / `vps` profiles), Cloudflare Pages & Tunnel, Tailscale CI/CD, GitHub Actions & GHCR |

---

## Getting Started

- **Try it live:** Visit [paperpal.nazeef.dev](https://paperpal.nazeef.dev) and click **Try the demo** (or sign in with Google/GitHub).
- **Install the Chrome Extension:** A packaged release is coming soon. For now, build it from source (see [docs/development.md](docs/development.md#3-chrome-extension-appsextension)), enable **Developer mode** at `chrome://extensions/`, click **Load unpacked** on `apps/extension/dist`, and click **Connect to PaperPal**.
- **Local Development & Configuration:** See **[docs/development.md](docs/development.md)** for prerequisites, backend/web/extension setup, management commands (`seed_demo`, `eval_models`, `reembed`), environment variables, test suites, API overview, and troubleshooting.
- **Production Deployment:** See **[deploy/README.md](deploy/README.md)** for the full Docker Compose, Cloudflare Tunnel/Caddy, Cloudflare Pages, R2, and backup runbook.

---

## Demo Papers Attribution & License

The demo account's library includes four open-access papers, unmodified, under their Creative Commons Attribution licences (PaperPal adds its own sample annotations, notes, and AI Q&A on top):

- Wei et al., *"Chain-of-Thought Prompting Elicits Reasoning in Large Language Models"*, NeurIPS 2022, [arXiv:2201.11903](https://arxiv.org/abs/2201.11903), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
- B. P. Abbott et al. (LIGO Scientific Collaboration and Virgo Collaboration), *"Observation of Gravitational Waves from a Binary Black Hole Merger"*, Phys. Rev. Lett. 116, 061102 (2016), [doi:10.1103/PhysRevLett.116.061102](https://doi.org/10.1103/PhysRevLett.116.061102), [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/).
- Jumper et al., *"Highly accurate protein structure prediction with AlphaFold"*, Nature 596, 583–589 (2021), [doi:10.1038/s41586-021-03819-2](https://doi.org/10.1038/s41586-021-03819-2), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
- J. P. A. Ioannidis, *"Why Most Published Research Findings Are False"*, PLoS Medicine 2(8): e124 (2005), [doi:10.1371/journal.pmed.0020124](https://doi.org/10.1371/journal.pmed.0020124), [CC BY 2.5](https://creativecommons.org/licenses/by/2.5/).

Copyright © 2026 Nazeef Tawfeeq. All rights reserved — source code is public for portfolio review (see [LICENSE](LICENSE)).
