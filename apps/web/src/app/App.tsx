// src/app/App.tsx
import { Outlet, Link } from "react-router-dom";

export default function App() {
  const logout = () => {
    localStorage.removeItem("access");
    localStorage.removeItem("refresh");
    window.location.replace("/login");
  };

  return (
    <div className="d-flex flex-column vh-100">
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
      <div className="flex-fill overflow-auto">
        <Outlet />
      </div>
    </div>
  );
}
