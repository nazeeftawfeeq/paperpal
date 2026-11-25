# PaperPal web app

The React single-page app for PaperPal: the document library, the PDF viewer with annotations, AI chat and voice questions, sharing and exports. It talks to the Django API in `apps/backend`.

Stack: React 19, Vite 7, TypeScript (strict), React Router 7, axios, Bootstrap 5 + react-bootstrap, `@react-pdf-viewer` on pdf.js 3, lucide-react.

## Setup

```bash
cd apps/web
npm install
cp .env.example .env.local   # set VITE_API_BASE if the API isn't on http://localhost:8000/api/v1
npm run dev                  # http://localhost:5173
```

The backend (API server, Celery worker and Redis) must be running for uploads and processing to work. See the root [README](../../README.md).

## Scripts

| Command | What it does |
|---------|--------------|
| `npm run dev` | Dev server with hot reload on port 5173 |
| `npm run build` | Type check (`tsc -b`), then production build into `dist/` |
| `npm run lint` | ESLint |
| `npm run preview` | Serve the production build locally |

There are no unit tests yet. Run `npm run lint` and `npm run build` before committing.

## Layout

- `src/main.tsx` → `src/app/router.tsx` (routes and the `RequireAuth` guard)
- `src/features/auth`, `src/features/library`, `src/features/viewer`: pages plus feature-local `components/`, `hooks/` and `types/`
- `src/lib/api.ts`: the single axios client (JWT refresh interceptors) and all typed API functions
