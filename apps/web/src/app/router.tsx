import { createBrowserRouter, Navigate } from "react-router-dom";
import { lazy, Suspense } from "react";
import App from "./App";
import { RequireAuth } from "./RequireAuth";

import LoginPage from "../features/auth/LoginPage";
import ConnectExtensionPage from "../features/auth/ConnectExtensionPage";
import LibraryPage from "../features/library/LibraryPage";

// The viewer and its PDF engine load only when a document is opened.
const ViewerPage = lazy(() => import("../features/viewer/ViewerPage"));

const router = createBrowserRouter([
  {
    element: <App />,
    children: [
      { path: "/login", element: <LoginPage /> },
      {
        element: <RequireAuth />,
        children: [
          { path: "/", element: <Navigate to="/library" replace /> },
          { path: "/library", element: <LibraryPage /> },
          { path: "/library/f/:folderId", element: <LibraryPage /> },
          { path: "/connect-extension", element: <ConnectExtensionPage /> },
          {
            path: "/doc/:id",
            element: (
              <Suspense fallback={<div className="pp-ui tw:p-4 tw:text-sm tw:text-muted-foreground">Opening…</div>}>
                <ViewerPage />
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
