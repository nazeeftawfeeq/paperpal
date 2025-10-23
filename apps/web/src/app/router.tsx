// router.tsx
import { createBrowserRouter, Navigate, Outlet } from "react-router-dom";
import App from "./App";

import LoginPage from "../features/auth/LoginPage";
import RegisterPage from "../features/auth/RegisterPage";
import LibraryPage from "../features/library/LibraryPage";
import ViewerPage from "../features/viewer/ViewerPage";

function RequireAuth() {
  const token = localStorage.getItem("access");
  return token ? <Outlet /> : <Navigate to="/login" replace />;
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
          // NEW: folder-scoped library view
          { path: "/library/f/:folderId", element: <LibraryPage /> },
          { path: "/doc/:id", element: <ViewerPage /> },
        ],
      },
    ],
  },
]);

export default router;
