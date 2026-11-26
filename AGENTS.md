# AGENTS.md — PaperPal (paperpal)

## Project Overview
PaperPal is a research library: users upload PDFs, which are OCR'd, summarised and embedded for semantic search. A PDF viewer offers annotations, RAG chat with citations, voice questions (Whisper), sharing and annotated exports. A Chrome extension clips web pages into the library. This file describes the code **as it is today**. Update it whenever that changes.

Planning docs live in `specs/`, which is private and may be absent in your checkout. If `specs/` exists, read `specs/AGENTS.private.md` and `specs/ROADMAP.md` before starting.

## Tech Stack
- **Backend** (`apps/backend`): Python 3.13, Django 5.2.6, DRF 3.16.1, simplejwt 5.5.1, Celery 5.4 + Redis (broker), django-celery-results (DB result backend), pgvector 0.3.6 on PostgreSQL, pypdf, ocrmypdf (needs Tesseract + Ghostscript on PATH), reportlab/pikepdf for exports, openai 2.8.0, tiktoken, torch/torchaudio (Silero VAD), django-storages + boto3 (Cloudflare R2).
- **Web** (`apps/web`): React 19, Vite 7, TypeScript ~5.8 (strict), react-router-dom 7, axios, lucide-react, date-fns. The viewer: EmbedPDF 3.4.0 (`@embedpdf/react` + `@embedpdf/engine`, PDFium in WebAssembly in a Web Worker), Tailwind CSS 4 (`@tailwindcss/vite`) + shadcn/ui-style components on `radix-ui`, sonner toasts. The library and auth pages still use Bootstrap 5 + react-bootstrap. Vitest for unit tests.
- **Extension** (`apps/extension`): Chrome MV3 via @crxjs/vite-plugin, React 19, axios.
- **AI** (all via OpenAI today): `settings.LLM_CHAT_MODEL` (default `gpt-4o-mini`) for metadata, summaries, terms and answers; `settings.EMBEDDING_MODEL` (default `text-embedding-3-small`, 1536-dim); `settings.STT_MODEL` (default `whisper-1`).

## Commands
Backend: run from `apps/backend` with the venv active (`.venv\Scripts\activate` on Windows).
- Dev server: `python manage.py runserver` (port 8000)
- Worker: `celery -A config worker -l info --pool=solo` (`--pool=solo` is required on Windows)
- Scheduler: `celery -A config beat -l info` (runs hourly `cleanup_expired_exports`)
- Migrations: `python manage.py makemigrations library` / `python manage.py migrate`
- Tests: `python manage.py test`
- Single test: `python manage.py test library.tests.AnnotationAPITestCase.test_create_annotation`
- Orphan cleanup: `python manage.py cleanup_orphaned_documents --dry-run [--user-id N]`

Web: run from `apps/web`.
- `npm run dev` (port 5173) · `npm run build` (runs `tsc -b`, which is the typecheck) · `npm run lint` · `npm test` (Vitest, `src/**/*.test.ts`) · `npm run preview`

Extension: run from `apps/extension`.
- `npm run build` (`tsc && vite build`), then load `apps/extension/dist` unpacked in Chrome. It has no lint script.

## Architecture Map
- `apps/backend/config/`: `settings.py` (all env config), `urls.py` (`/api/v1/accounts/`, `/api/v1/library/`), `celery.py` (app + beat schedule).
- `apps/backend/accounts/`: register, JWT token/refresh, `me`, user search. No custom user model.
- `apps/backend/library/models.py`: Folder (materialised `path`), Document (+ `processing_status`, `technical_terms`), DocumentChunk (pgvector), Annotation (page-space `rects`/`ink`, `client_id` = the engine's `nm`; see its docstring), Folder/DocumentShare, ChatMessage, AIConversation, WebClip(+Chunk).
- `apps/backend/library/views.py`: every library endpoint (ViewSets + APIViews, ~2.6k lines). Routes are in `library/urls.py`.
- `apps/backend/library/tasks.py`: Celery pipeline `process_document_task` (extract → OCR → LLM metadata/summary → terms → embeddings), `process_web_clip_task` (clip summary + `WebClipChunk` embeddings, tracked in `WebClip.processing_status`), plus exports and cleanup.
- `apps/backend/library/permissions.py`: share roles (`viewer`, `commenter`) and `effective_role_for_document/folder`. `library/sharing.py`: copies folder shares onto items added to a shared folder.
- `apps/backend/library/services/llm.py`: the only place that talks to the AI provider (`chat()`, `embed()`, `transcribe()`, usage hooks). `library/services/rag.py`: retrieval and prompts for document Q&A and page chat.
- `apps/backend/library/embedding_utils.py`, `library/services/`: chunking/embeddings, voice (terms, VAD, Whisper), PDF export (`pdf_export.py` writes real, editable PDF annotations with pikepdf), watermark, citations.
- `apps/web/src/main.tsx` → `app/router.tsx` (`RequireAuth` guard) → `features/{auth,library,viewer}` pages.
- `apps/web/src/features/viewer/`: `ViewerPage.tsx` (loads the document, lays out the page), `engine/engine.ts` (the EmbedPDF engine and plugin list), `store.tsx` (shared viewer UI state), `annotations/` (`sync.ts`: the only engine ↔ API mapping, unit-tested; `useAnnotationSync.tsx`: load, save, roll back, poll every 15 s; selection toolbar, annotation popover, eraser, tool shortcuts), `navigation/` (bottom pill, citation flash, `useGoToPage`), `panels/{ai,chat}`, `shell/` (top bar, right panel / phone sheet).
- `apps/web/src/features/export/`: the one export dialog and export list (`useExports`), used by the library and the viewer. `features/citations/CitationsModal.tsx` is shared too.
- `apps/web/src/components/ui/`: shadcn/ui components, copied in by hand with the `tw:` prefix. `src/styles/viewer.css`: Tailwind entry and design tokens.
- `apps/web/src/lib/api.ts`: the single axios client and all typed API functions.
- `apps/extension/src/{background,content,popup,sidepanel}`: extension entry points. `shared/api/client.ts` is its API client.

## Code Conventions & Patterns
- **Auth**: DRF defaults to `JWTAuthentication` + `IsAuthenticated`. Public views set `AllowAny` explicitly. The web app keeps `access`/`refresh` in localStorage, and `api.ts` interceptors refresh tokens single-flight and hard-logout on failure.
- **Authorisation**: check access with `effective_role_for_document(...)` / `role_at_least(...)` from `permissions.py`. Never filter by `owner` alone, because shared docs must work.
- **Sharing model**: shares are stored per item. Sharing a folder writes a `FolderShare` for it and each subfolder and a `DocumentShare` for each document below it. A role is the owner check plus that item's own share record; nothing walks up the folder tree. Whenever a document or folder is created in, or moved into, a folder, call `inherit_shares_for_document` / `inherit_shares_for_folder_tree` from `library/sharing.py`, or the people that folder is shared with won't see it. Moving a document or folder out of a shared folder, or into an unshared one, follows `sharing.move_breaks_sharing`: the API answers 403 `requires_confirmation` (`UnshareConfirmationRequired`) until the client repeats the request with `?confirm_unshare=true`, and then all shares on the item (for a folder, its whole subtree) are removed.
- **API shape**: DRF `ModelViewSet` + `@action(detail=..., url_path=...)` for custom endpoints. Errors return `{"detail": ...}` or `{"error": ...}`, and the frontend reads both.
- **Request validation**: validate request bodies with a plain `serializers.Serializer` in `library/serializers.py` (e.g. `AskAISerializer`, `SemanticSearchSerializer`, `VoiceQuerySerializer`) before any AI call. On failure return 400 with `first_error_message(errors)` under the endpoint's usual key plus `errors`. Use `max_chars_validator` for text sent to AI models.
- **Long work goes to Celery**: views save the model and call `task.delay(...)`. The UI polls status endpoints (`processing_status/`, `exports/<task_id>/`).
- **AI calls**: go through `library/services/llm.py` (`llm.chat(messages, purpose=..., user=...)`, `llm.embed(...)`, `llm.transcribe(...)`). It holds the one cached client and reports every call's model, tokens and audio seconds to `register_usage_hook` hooks. Never build an `OpenAI(...)` client anywhere else, and pass `user=` so usage can be attributed. In tests, patch `library.services.llm.get_client` (or the wrappers).
- **Config**: every tunable is read in `settings.py` via `os.getenv` with a default. Add new ones there and to `apps/backend/.env.example`.
- **Logging**: `logger = logging.getLogger(__name__)` per module. Don't use `print`. `settings.LOGGING` sends everything to the console at `LOG_LEVEL` / `DJANGO_LOG_LEVEL` (quieter under `manage.py test`).
- **Frontend data**: components call `api.ts` functions inside `useEffect`/handlers with local `useState` for loading and error state, plus React Context (`UserContext`, `UploadProgressContext`) for shared state. Feature-local `components/`, `hooks/`, `types/` folders.
- **UI**: new UI (the viewer, export) uses Tailwind with the **`tw:` prefix** (`tw:flex`, `tw:md:hidden`, `tw:hover:bg-accent`) and the components in `components/ui/`; merge classes with `cn()` from `lib/utils.ts`. Tailwind has no Preflight and its utilities are unlayered so they win over Bootstrap's reboot; a reset scoped to `.pp-ui` replaces Preflight, so every new-UI root and portal carries the `pp-ui` class. Colours come from the CSS variables in `styles/viewer.css` (light, and dark via `data-theme` on `<html>`). The library and auth pages still use Bootstrap utility classes and react-bootstrap, with separate mobile components (`Mobile*.tsx`, `useMobile`). lucide-react icons everywhere.
- **Tests**: Django `TestCase` + DRF `APIClient` with `force_authenticate`. Mock OpenAI in any new test; never hit the real API. Web: Vitest for pure logic (e.g. `annotations/sync.test.ts`).

## Workflow & Verification
- If `specs/` exists, follow the active spec and tick its checkboxes as you go. Steps tagged **[OWNER]** are for the human; don't attempt them.
- Before finishing backend work, run `python manage.py test`, plus `python manage.py makemigrations --check --dry-run` if you touched models.
- Before finishing web work, run `npm run lint`, `npm test` and `npm run build` in `apps/web`. For extension work, run `npm run build` in `apps/extension`.
- **Browser checks:** after lint/build, confirm UI-visible changes in the running app (`http://localhost:5173`, with the API, worker and Redis up) using the browser MCP servers when they're available:
  - **Playwright MCP** (`mcp__playwright__*`) to drive flows: log in, click through, upload files (`browser_file_upload`), read the page with `browser_snapshot`.
  - **Chrome DevTools MCP** (`mcp__chrome-devtools__*`) to inspect: console errors (`list_console_messages`), network requests and responses (`list_network_requests`, `get_network_request`), screenshots, performance traces.
  - Use a throwaway local test account, never a real one. Each upload, chat or voice request spends real AI money, so use tiny test files and as few AI actions as the check needs.
  - The extension can't be loaded this way; check it by hand.
  - Playwright output and test files go in `.playwright-mcp/` (gitignored). `browser_file_upload` only accepts files under the repo. Folder uploads (`webkitdirectory`) hang there, so build `File` objects in the page (set `webkitRelativePath`), assign them to the input through a `DataTransfer` and dispatch `change`. The upload inputs only exist while the "Add New" menu is open.
- **Library docs:** before using or changing a library API, look it up with the **Context7 MCP** (`resolve-library-id`, then `query-docs`) instead of relying on memory. This matters most for fast-moving or new dependencies (django-allauth headless, OpenRouter, Groq, pgvector, Celery, react-pdf/pdf.js, Vite, @crxjs, EmbedPDF, Tailwind, shadcn/ui). For EmbedPDF, the READMEs and `.d.ts` files in `node_modules/@embedpdf/*` match the pinned version exactly. Check the pinned versions in `requirements.txt` / `package.json` and ask for docs that match them.
- Keep changes scoped to the task. Update `.env.example` and README when you add config or commands.
- Ask before installing, removing or upgrading packages, before running destructive git commands (reset, force-push, history rewrites, branch deletes), and before destructive DB operations (dropping or flushing data, deleting migrations, `--yes` cleanups).
- Never commit `.env*` files, user uploads (`media/`, `documents/`) or API keys.

## Gotchas & Non-Obvious Constraints
- Postgres needs the pgvector extension available on the server. Migration `library/0012` runs `CREATE EXTENSION IF NOT EXISTS vector`, which needs a role allowed to create extensions (Neon's owner role is). `settings.py` has no SQLite fallback: it raises `ImproperlyConfigured` without `DATABASE_URL`, and without a real `SECRET_KEY` unless `DEBUG=True` (which now defaults to off, so local `.env` files must set it).
- The DB columns `DocumentChunk.embedding` and `WebClipChunk.embedding` are fixed at 1536 dimensions. Changing `EMBEDDING_MODEL` to a model with a different size breaks storage.
- Processing needs Redis **and** a running worker. Otherwise docs sit in `processing` forever.
- `TESSERACT_CMD` is documented but not read by any code, so ocrmypdf uses PATH.
- Web clips are summarised and embedded by `process_web_clip_task` after `clip_from_web` / `chat_with_content` save them, so a new clip has no summary or chunks until the worker finishes. The extension side panel polls `WebClip.processing_status`.
- RAG lives in `library/services/rag.py` (`retrieve_chunks`, `build_document_messages` / `build_page_messages`, `answer`), used by `AIConversationViewSet.ask_ai` and `chat_with_content`. `semantic_search` still has its own retrieval query. Both see owned documents plus those with a `DocumentShare`, which includes everything in shared folders (see Sharing model).
- Silero VAD downloads through `torch.hub` on first use, so the first voice request needs network access and is slow.
- `DocumentSerializer.get_file_url` returns relative URLs for localhost hosts and absolute ones elsewhere.
- The extension hardcodes `http://127.0.0.1:8000/api/v1` and `http://localhost:5173`.
- Every AI endpoint spends real money. Mock AI calls in tests and avoid needless calls in dev.
- Never register EmbedPDF's `actionsPlugin`: it is the only way a PDF's JavaScript can run (in a QuickJS sandbox). The engine's wasm and worker are emitted into our build and load from our own origin; a CSP needs `script-src 'self' 'wasm-unsafe-eval'`, `worker-src 'self'` and `img-src 'self' blob: data:`. Pin `@embedpdf/*` exactly: the project ships breaking releases often.
- EmbedPDF annotation refs change between sessions, so annotations are keyed by `nm` (our `client_id`). Engine events for changes the code makes itself also arrive with `origin.kind === 'local'`, so `useAnnotationSync` tags them (`applying`) to keep them from being sent back. The PDF's own annotations are locked in the viewer because they can't be saved.
- Give the EmbedPDF `<Stage>` its position with an inline `style`: it sets its own `position`, which a class doesn't override.
- `index.css` gives every button a 44 px minimum on touch screens; the phone bottom bar is sized around it.
- `npm run lint` in `apps/web` currently fails with 20 pre-existing errors and 5 warnings. Make sure your change adds none (compare the totals before and after).
- On Windows, `vite build` fails with `No matching HTML proxy module found`, and `vitest` finds no tests, when the shell's cwd has a lowercase drive letter (`e:\...`). Run them from `E:\...`.
- After adding or removing web packages while `npm run dev` runs, Vite can answer `504 (Outdated Optimize Dep)`; touching `vite.config.ts` restarts it.
- On Windows the venv is `apps/backend/.venv/Scripts/python.exe` (configured in `.vscode/settings.json`).
