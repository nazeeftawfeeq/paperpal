<div align="center">

# PaperPal

**A quieter place to read, annotate, and question research papers.**

[Try Live Demo](https://paperpal.nazeef.dev) · [Chrome Extension](https://github.com/nazeeftawfeeq/paperpal/releases/latest) · [Privacy](https://paperpal.nazeef.dev/privacy) · [Self-Hosting Guide](deploy/README.md)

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
  <img alt="PaperPal PDF viewer displaying the GameNGen paper with highlights, hand-drawn ink, DOOM gameplay frames, and a grounded AI answer with clickable numbered citations" src="docs/assets/viewer-preview-ask-light.webp" width="100%" />
</picture>

<p align="center">
  <sub>Open <a href="https://paperpal.nazeef.dev">paperpal.nazeef.dev</a> and click <strong>Try the demo</strong> — 9 pre-loaded open-access reads on the history, craft &amp; future of video games, no sign-up required, resets nightly.</sub>
</p>

---

## What It Does

- **PDFium WASM Viewer & Annotation Suite** — Headless EmbedPDF v3 (PDFium in a Web Worker) with virtualized scrolling, highlights, underlines, strikeout, squiggly, area snapshots, freehand ink, text boxes, tags, custom colour meanings, undo/redo, Light/Dark/Sepia themes, Focus mode, saved reading position, and a `cmdk` Command Palette.
- **Grounded Hybrid RAG & Voice Q&A** — 1024-d `pgvector` HNSW + PostgreSQL full-text search fused with Reciprocal Rank Fusion (RRF) and quote-page anchoring. Answers stream over SSE with inline `[n]` citations that scroll to and flash the exact passage; voice questions transcribe via Groq Whisper primed with paper-specific technical terms.
- **Private Notebook & Threaded Comments** — Lazy-loaded Tiptap rich-text notebook per paper with live embedded quote cards that jump back to the highlighted passage and Markdown export, alongside Figma-style margin comment pins with threaded replies and resolve/reopen for shared papers.
- **Editable PDF Export & Local OCR** — `pikepdf` writes standards-compliant, editable PDF annotations (`/Highlight`, `/Underline`, `/StrikeOut`, `/Squiggly`, `/Ink`, `/Square`, `/FreeText`, `/Text` + `/Popup` with `/IRT` reply threads) plus optional watermarks. Scanned PDFs are OCR'd locally via OCRmyPDF v17 + `pypdfium2` + Tesseract with no Ghostscript, preserving selectable text layers at $0/page.
- **Library, First-Class Articles & Chrome MV3 Extension** — Nested materialised-path folders holding both PDFs and saved **Articles** (with a dedicated `Newsreader` **Editorial Reader View** at `/article/:id`, Light/Dark/Sepia themes, highlight-to-quote, and synced streaming AI chat), concurrent single and byte-batched folder uploads with real progress/cancel, viewer/commenter sharing, and instant 6-style citations. The Chrome MV3 companion pairs a zero-reflow **Smart Capture Popup** on toolbar click with a persistent **Side Panel** for Ask AI, library search, and citations — adding 1-click browser-session PDF capture (arXiv, PubMed, IEEE Xplore, ScienceDirect, Google Scholar, direct PDFs) with automatic Unpaywall Open Access fallback, a quiet academic in-page pill, a live `✓` in-library toolbar badge, and instant open-Library-tab sync.
- **Production Cost Guardrails & Privacy** — Per-call `UsageEvent` ledger, per-user daily/total quotas, site-wide daily USD circuit breaker, zero-retention OpenRouter provider routing (`data_collection: "deny"`), social-only OAuth with httpOnly cookies + CSRF, private Cloudflare R2 presigned URLs, and zero visitor tracking.

---

## Feature Preview

| Annotate & Organize | Private Notebook with Linked Quotes |
| :---: | :---: |
| <picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/viewer-preview-annotate-dark.webp" /><source media="(prefers-color-scheme: light)" srcset="docs/assets/viewer-preview-annotate-light.webp" /><img alt="Color-coded annotations synchronized with tagged cards in the Annotations panel" src="docs/assets/viewer-preview-annotate-light.webp" width="100%" /></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/viewer-preview-notebook-dark.webp" /><source media="(prefers-color-scheme: light)" srcset="docs/assets/viewer-preview-notebook-light.webp" /><img alt="Private Tiptap notebook beside the paper with an embedded quote card linking back to the source" src="docs/assets/viewer-preview-notebook-light.webp" width="100%" /></picture> |
| *Color-coded highlights, area snapshots, tags, and threaded comments synced two-way with the page.* | *Drag or send highlights into a private Tiptap notebook; click any quote card to jump straight back.* |

---

## Chrome Extension (MV3 Capture Popup + Side Panel)

PaperPal ships a **Hybrid Chrome/Chromium companion** ([latest release zip](https://github.com/nazeeftawfeeq/paperpal/releases/latest)) built with Tailwind CSS 4, OKLCH Light/Dark tokens, `@mozilla/readability`, and a pinned deterministic ID (`mmiklkblpnbgbfefbgdlojnmfmnbblip`) for one-click pairing from the Library's top bar.

**Install:** download the latest release zip, unzip it, open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and pick the unzipped folder. Then click the puzzle-piece icon at the top right of the Library and press **Connect extension**: the side panel opens straight away. From then on, click the PaperPal toolbar icon for the zero-reflow Capture Popup (`✓` badge when already in your library), or press `Alt+Shift+P` (or click the top-bar puzzle icon in PaperPal) to open the persistent Side Panel. The install steps, a one-time token for another browser and every connection (with Revoke) are in **Settings → Extension**.

- **Zero-Reflow Capture Popup & 1-Click OA Fallback** — Toolbar click opens a compact capture card with inline **`+ New folder`** creation, post-save folder switching, and 1-click Side Panel launchers (`Ask AI`, `Library`, `Cite`). Captures PDFs through your active browser session (preserving institutional access and Highwire Press / JSON-LD / DOI metadata across arXiv, PubMed/PMC, bioRxiv, OpenReview, IEEE Xplore, ScienceDirect, Wiley, Google Scholar, and direct `.pdf` tabs), automatically falls back to legal Open Access PDFs via Unpaywall (`GET /api/v1/library/open-access/`) when a publisher PDF is paywalled (or offers *"Save page as Article"*), and converts long-form web articles to clean GFM Markdown.
- **Quiet Academic In-Page Pill & Scholar Links** — Lightweight Shadow-DOM pill defaulting to **Academic papers only** (with inline **Save PDF** / `In PaperPal` links on Google Scholar carrying parsed author/year metadata and a post-save folder switcher), automatically hidden on web apps and feeds, with per-site mute and a 3-way setting (`Academic papers only` · `Papers & articles` · `Off`).
- **Synced Editorial Reader & Streaming Q&A** — Saved articles open in PaperPal's `Newsreader` **Editorial Reader View** (`/article/:id`, Light/Dark/Sepia) synced two-way with the extension's streaming Markdown chat. Unsaved pages support ephemeral multi-turn Q&A without burning article quota, plus right-click *"Ask PaperPal about selection"*, headless right-click *"Save to PaperPal"* on pages and links, and Library cross-checks jumping straight to `/doc/:id?page=N`.
- **Instant Library Search & 6-Style Citations** — Zero-latency local filtering across Papers and Articles, on-demand `pgvector` semantic search + *"Find related items in my library"*, **Continue Reading**, instant client-side APA/MLA/Chicago/IEEE/Harvard/BibTeX formatting with `.bib` download, instant refresh of open PaperPal `/library` tabs after saves, and keyboard shortcuts (`Alt+Shift+P` open side panel, `Alt+Shift+S` quick-save).

<p align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/extension-preview-dark.webp" /><source media="(prefers-color-scheme: light)" srcset="docs/assets/extension-preview-light.webp" /><img alt="PaperPal's Chrome side panel on an arXiv paper, with Save PDF, a folder picker, and an answer linking to related papers in the library" src="docs/assets/extension-preview-light.webp" width="340" /></picture></p>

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
- **Testing discipline:** 1,000+ automated tests (456 Django + 348 web Vitest + 74 extension Vitest + 146 Playwright e2e), a custom `PaperPalTestRunner` that blocks unmocked AI network calls, and `manage.py check --deploy` enforced on every push in CI.

---

## Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Backend** | Python 3.13, Django 5.2, Django REST Framework, django-allauth (headless OAuth + cookie sessions), Celery 5.4 + Redis, PostgreSQL + `pgvector` (1024-d HNSW + FTS), OCRmyPDF v17 + `pypdfium2` + Tesseract, `pikepdf` + ReportLab, OpenRouter & Groq (OpenAI SDK), Cloudflare R2 (`django-storages`), Gunicorn + WhiteNoise, Sentry |
| **Web App** | React 19, TypeScript 5.8 (strict), Vite 7, React Router 7, Tailwind CSS 4, shadcn/ui (`radix-ui`), EmbedPDF 3.4 (PDFium WASM), Tiptap 3, `cmdk`, `react-markdown`, `sonner`, self-hosted `@fontsource-variable/inter` & `newsreader`, Vitest, Playwright |
| **Extension & Infra** | Chrome Manifest V3 Hybrid Popup + Side Panel (`@crxjs/vite-plugin`, React 19, Tailwind CSS 4, `@mozilla/readability`, Unpaywall OA lookup, pinned deterministic ID, Vitest), Docker Compose (`home` / `vps` profiles), Cloudflare Pages & Tunnel, Tailscale CI/CD, GitHub Actions & GHCR |

---

## Getting Started

- **Try it live:** Visit [paperpal.nazeef.dev](https://paperpal.nazeef.dev) and click **Try the demo** (or sign in with Google/GitHub).
- **Install the Chrome Extension:** Download and unzip `paperpal-extension-*.zip` from [GitHub Releases](https://github.com/nazeeftawfeeq/paperpal/releases/latest) (or build from source via [docs/development.md](docs/development.md#3-chrome-extension-appsextension)), enable **Developer mode** at `chrome://extensions/`, click **Load unpacked** on the unzipped folder, click the PaperPal toolbar icon (or press `Alt+Shift+P`), and click **Connect PaperPal**.
- **Local Development & Configuration:** See **[docs/development.md](docs/development.md)** for prerequisites, backend/web/extension setup, management commands (`seed_demo`, `eval_models`, `reembed`), environment variables, test suites, API overview, and troubleshooting.
- **Production Deployment:** See **[deploy/README.md](deploy/README.md)** for the full Docker Compose, Cloudflare Tunnel/Caddy, Cloudflare Pages, R2, and backup runbook.

---

## Demo Library Attribution & License

The demo account's library is curated around **the history, craft, and future of video games** — nine open-access documents, unmodified, under Creative Commons Attribution 4.0 licences (PaperPal adds its own sample annotations, notebook pages, folders, reading positions, and cited AI Q&A on top):

- **Phil Salvador**, *"Survey of the Video Game Reissue Market in the United States"*, Video Game History Foundation & Software Preservation Network (2023), [doi:10.5281/zenodo.8161056](https://doi.org/10.5281/zenodo.8161056), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
- **Andrew Reinhard**, *"Gaming the System: A Numismatic Primer for Video Games"*, American Numismatic Society / Zenodo (2015), [doi:10.5281/zenodo.571511](https://doi.org/10.5281/zenodo.571511), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
- **Adrian Demleitner**, *"Observing the Coming of Age of Video Game Graphics"*, Journal of Open Humanities Data 10: 58 (2024), [doi:10.5334/johd.251](https://doi.org/10.5334/johd.251), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
- **Lazaros Michailidis, Emili Balaguer-Ballester & Xun He**, *"Flow and Immersion in Video Games: The Aftermath of a Conceptual Challenge"*, Frontiers in Psychology 9: 1682 (2018), [doi:10.3389/fpsyg.2018.01682](https://doi.org/10.3389/fpsyg.2018.01682), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
- **Niklas Johannes, Matti Vuorre & Andrew K. Przybylski**, *"Video game play is positively correlated with well-being"*, Royal Society Open Science 8(2): 202049 (2021), [doi:10.1098/rsos.202049](https://doi.org/10.1098/rsos.202049), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
- **David Zendle & Paul Cairns**, *"Loot boxes are again linked to problem gambling: Results of a replication study"*, PLOS ONE 14(3): e0213194 (2019), [doi:10.1371/journal.pone.0213194](https://doi.org/10.1371/journal.pone.0213194), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
- **Anna Lisa Martin-Niedecken & Alexandra Schättin**, *"Let the Body'n'Brain Games Begin: Toward Innovative Training Approaches in eSports Athletes"*, Frontiers in Psychology 11: 138 (2020), [doi:10.3389/fpsyg.2020.00138](https://doi.org/10.3389/fpsyg.2020.00138), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
- **Dani Valevski, Yaniv Leviathan, Moab Arar & Shlomi Fruchter**, *"Diffusion Models Are Real-Time Game Engines"*, ICLR 2025, [arXiv:2408.14837](https://arxiv.org/abs/2408.14837), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
- **Mel Slater & Maria V. Sanchez-Vives**, *"Enhancing Our Lives with Immersive Virtual Reality"*, Frontiers in Robotics and AI 3: 74 (2016), [doi:10.3389/frobt.2016.00074](https://doi.org/10.3389/frobt.2016.00074), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

It also holds three saved web articles, one per folder, republished verbatim (images omitted) from [The Conversation](https://theconversation.com) under its [Creative Commons Attribution-NoDerivatives 4.0](https://creativecommons.org/licenses/by-nd/4.0/) licence, with the author credit and a link to the original at the top of each (`apps/backend/library/demo/articles/`):

- **James Newman** (Bath Spa University), *"[Act now to preserve our disappearing videogame culture – or it’s ‘game over’](https://theconversation.com/act-now-to-preserve-our-disappearing-videogame-culture-or-its-game-over-65922)"*, The Conversation (29 September 2016), [CC BY-ND 4.0](https://creativecommons.org/licenses/by-nd/4.0/).
- **Aaron Drummond** (Massey University) **& James Sauer** (University of Tasmania), *"[Gaming or gambling: study shows almost half of loot boxes in video games constitute gambling](https://theconversation.com/gaming-or-gambling-study-shows-almost-half-of-loot-boxes-in-video-games-constitute-gambling-99013)"*, The Conversation (28 June 2018), [CC BY-ND 4.0](https://creativecommons.org/licenses/by-nd/4.0/).
- **Peter Cowling** (University of York), *"[Why tech giants are investing millions in AI that can play video games](https://theconversation.com/why-tech-giants-are-investing-millions-in-ai-that-can-play-video-games-84151)"*, The Conversation (30 October 2017), [CC BY-ND 4.0](https://creativecommons.org/licenses/by-nd/4.0/).

Copyright © 2026 Nazeef Tawfeeq. All rights reserved — source code is public for portfolio review (see [LICENSE](LICENSE)).
