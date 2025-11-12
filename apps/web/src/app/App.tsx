// src/app/App.tsx
import { Outlet, Link, useLocation } from "react-router-dom";
import { UploadProgressProvider } from "../contexts/UploadProgressContext";

export default function App() {
  const location = useLocation();

  const logout = () => {
    localStorage.removeItem("access");
    localStorage.removeItem("refresh");
    window.location.replace("/login");
  };

  // 🔐 Hide the global navbar on the viewer route only
  // Adjust the prefix ("/viewer") if your viewer path is different
  const isViewerRoute = location.pathname.startsWith("/doc");

  return (
    <UploadProgressProvider>
      <div className="d-flex flex-column vh-100">
        {!isViewerRoute && (
          <nav className="navbar navbar-light bg-light px-3 border-bottom">
            <span className="navbar-brand">PaperPal</span>
            <div className="ms-auto d-flex gap-2">
              <Link className="btn btn-outline-secondary btn-sm" to="/library">
                Library
              </Link>
              <button className="btn btn-outline-danger btn-sm" onClick={logout}>
                Sign out
              </button>
            </div>
          </nav>
        )}

        <div className="flex-fill overflow-auto">
          <Outlet />
        </div>
      </div>
    </UploadProgressProvider>
  );
}
