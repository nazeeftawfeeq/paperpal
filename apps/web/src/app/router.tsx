import { createBrowserRouter, Navigate, Outlet } from "react-router-dom";
import { useEffect, useState } from "react";
import App from "./App";

import LoginPage from "../features/auth/LoginPage";
import RegisterPage from "../features/auth/RegisterPage";
import LibraryPage from "../features/library/LibraryPage";
import ViewerPage from "../features/viewer/ViewerPage";
import { me } from "../lib/api";

function RequireAuth() {
  const [state, setState] = useState<"checking" | "ok" | "nope">("checking");

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        // If tokens are valid or refreshable, /me will succeed (api.ts handles refresh)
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
          { path: "/doc/:id", element: <ViewerPage /> },
        ],
      },
    ],
  },
]);

export default router;
