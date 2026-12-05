import { createBrowserRouter, Navigate } from "react-router-dom";
import { lazy, Suspense } from "react";
import App from "./App";
import { RequireAuth } from "./RequireAuth";

import LoginPage from "../features/auth/LoginPage";
import LibraryPage from "../features/library/LibraryPage";

// The viewer and its PDF engine load only when a document is opened.
const ViewerPage = lazy(() => import("../features/viewer/ViewerPage"));
// Editorial Reader View for saved web articles (lazy-loaded out of the library bundle).
const ArticleReaderPage = lazy(() => import("../features/article/ArticleReaderPage"));
// Public and rarely visited: kept out of the login bundle.
const PrivacyPage = lazy(() => import("../features/legal/PrivacyPage"));

const router = createBrowserRouter([
  {
    element: <App />,
    children: [
      { path: "/login", element: <LoginPage /> },
      {
        path: "/privacy",
        element: (
          <Suspense fallback={<div className="p-4 text-sm text-muted-foreground">Loading…</div>}>
            <PrivacyPage />
          </Suspense>
        ),
      },
      {
        element: <RequireAuth />,
        children: [
          { path: "/", element: <Navigate to="/library" replace /> },
          { path: "/library", element: <LibraryPage /> },
          { path: "/library/f/:folderId", element: <LibraryPage /> },
          { path: "/library/shared", element: <LibraryPage /> },
          { path: "/library/recent", element: <LibraryPage /> },
          { path: "/library/reading", element: <LibraryPage /> },
          { path: "/library/attention", element: <LibraryPage /> },
          { path: "/library/clips", element: <Navigate to="/library" replace /> },
          // The extension's own link and where sign-in returns to: the library opens its extension UI.
          { path: "/connect-extension", element: <Navigate to="/library?extension=connect" replace /> },
          {
            path: "/doc/:id",
            element: (
              <Suspense fallback={<div className="p-4 text-sm text-muted-foreground">Opening…</div>}>
                <ViewerPage />
              </Suspense>
            ),
          },
          {
            path: "/article/:id",
            element: (
              <Suspense fallback={<div className="p-4 text-sm text-muted-foreground">Opening article…</div>}>
                <ArticleReaderPage />
              </Suspense>
            ),
          },
        ],
      },
      { path: "*", element: <Navigate to="/library" replace /> },
    ],
  },
]);

export default router;
