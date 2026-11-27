import { createBrowserRouter, Navigate, Outlet } from "react-router-dom";
import { lazy, Suspense, useEffect, useState } from "react";
import App from "./App";

import LoginPage from "../features/auth/LoginPage";
import RegisterPage from "../features/auth/RegisterPage";
import LibraryPage from "../features/library/LibraryPage";
import { me } from "../lib/api";

// The viewer and its PDF engine load only when a document is opened.
const ViewerPage = lazy(() => import("../features/viewer/ViewerPage"));

function RequireAuth() {
  const [state, setState] = useState<"checking" | "ok" | "nope">("checking");

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        await me();
        if (alive) setState("ok");
      } catch {
        if (alive) setState("nope");
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  if (state === "checking") {
    return <div className="p-3 small text-muted">Checking session…</div>;
  }
  return state === "ok" ? <Outlet /> : <Navigate to="/login" replace />;
}

const router = createBrowserRouter([
  {
    element: <App />,
    children: [
      { path: "/login", element: <LoginPage /> },
      { path: "/register", element: <RegisterPage /> },
      {
        element: <RequireAuth />,
        children: [
          { path: "/", element: <Navigate to="/library" replace /> },
          { path: "/library", element: <LibraryPage /> },
          { path: "/library/f/:folderId", element: <LibraryPage /> },
          {
            path: "/doc/:id",
            element: (
              <Suspense fallback={<div className="p-3 small text-muted">Opening…</div>}>
                <ViewerPage />
              </Suspense>
            ),
          },
        ],
      },
    ],
  },
]);

export default router;
