// src/app/App.tsx
import { Outlet, Link, useLocation } from "react-router-dom";
import { UploadProgressProvider } from "../contexts/UploadProgressContext";
import { useUser } from "../contexts/UserContext";
import { useState, useRef, useEffect } from "react";
import { User, LogOut, Settings, HelpCircle } from "lucide-react";

export default function App() {
  const location = useLocation();
  const { currentUser, isLoading } = useUser();
  const [showUserMenu, setShowUserMenu] = useState(false);
  const userMenuRef = useRef<HTMLDivElement>(null);

  const logout = () => {
    localStorage.removeItem("access");
    localStorage.removeItem("refresh");
    window.location.replace("/login");
  };

  // 🔐 Hide the global navbar on the viewer route and auth pages
  const isViewerRoute = location.pathname.startsWith("/doc");
  const isAuthRoute = location.pathname.startsWith("/login") || location.pathname.startsWith("/register");

  // Close user menu when clicking outside
  useEffect(() => {
    if (!showUserMenu) return;

    const handleClickOutside = (e: MouseEvent) => {
      if (userMenuRef.current && !userMenuRef.current.contains(e.target as Node)) {
        setShowUserMenu(false);
      }
    };

    const timer = setTimeout(() => {
      document.addEventListener("mousedown", handleClickOutside);
    }, 0);

    return () => {
      clearTimeout(timer);
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [showUserMenu]);

  const getInitials = (name: string) => {
    if (!name) return "U";
    return name
      .split(" ")
      .map((n) => n[0])
      .join("")
      .toUpperCase()
      .slice(0, 2);
  };

  const getDisplayName = () => {
    if (!currentUser) return "User";
    if (currentUser.first_name && currentUser.last_name) {
      return `${currentUser.first_name} ${currentUser.last_name}`;
    }
    return currentUser.username;
  };

  const stringToColor = (str: string) => {
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
      hash = str.charCodeAt(i) + ((hash << 5) - hash);
    }
    const hue = hash % 360;
    return `hsl(${hue}, 65%, 50%)`;
  };

  return (
    <UploadProgressProvider>
      <div className="d-flex flex-column vh-100" style={{ overflow: 'hidden' }}>
        {!isViewerRoute && !isAuthRoute && (
          <nav
            className="d-flex align-items-center justify-content-between px-4 border-bottom"
            style={{
              height: 60,
              background: "#ffffff",
              boxShadow: "0 1px 2px rgba(0, 0, 0, 0.05)",
            }}
          >
            {/* Left side - Logo */}
            <Link
              to="/library"
              className="text-decoration-none"
              style={{
                fontSize: "1.375rem",
                fontWeight: 600,
                color: "#374151",
                letterSpacing: "normal",
              }}
            >
              PaperPal
            </Link>

            {/* Right side - User Avatar */}
            <div className="position-relative" ref={userMenuRef}>
              {isLoading ? (
                // Loading skeleton
                <div
                  className="rounded-circle"
                  style={{
                    width: 38,
                    height: 38,
                    background: "#e5e7eb",
                    animation: "pulse 2s cubic-bezier(0.4, 0, 0.6, 1) infinite",
                  }}
                />
              ) : currentUser ? (
                <button
                  className="btn p-0 border-0 d-flex align-items-center gap-2"
                  onClick={() => setShowUserMenu(!showUserMenu)}
                  style={{
                    background: "transparent",
                    transition: "opacity 0.2s ease",
                  }}
                  onMouseEnter={(e) => (e.currentTarget.style.opacity = "0.8")}
                  onMouseLeave={(e) => (e.currentTarget.style.opacity = "1")}
                >
                  <div
                    className="rounded-circle d-flex align-items-center justify-content-center"
                    style={{
                      width: 38,
                      height: 38,
                      background: stringToColor(getDisplayName()),
                      color: "#ffffff",
                      fontSize: "0.875rem",
                      fontWeight: 600,
                      boxShadow: "0 2px 8px rgba(0, 0, 0, 0.1)",
                    }}
                  >
                    {getInitials(getDisplayName())}
                  </div>
                </button>
              ) : null}

              {/* User Dropdown Menu */}
              {showUserMenu && (
                <div
                  className="position-absolute bg-white border rounded shadow-lg"
                  style={{
                    top: 48,
                    right: 0,
                    minWidth: 220,
                    zIndex: 1050,
                  }}
                >
                  {/* User Info */}
                  <div className="px-3 py-3 border-bottom">
                    <div className="fw-semibold" style={{ fontSize: "0.9375rem" }}>
                      {getDisplayName()}
                    </div>
                    {currentUser?.email && (
                      <div className="text-muted small mt-1">{currentUser.email}</div>
                    )}
                  </div>

                  {/* Menu Items */}
                  <div className="py-1">
                    <button
                      className="btn btn-link text-decoration-none text-dark w-100 text-start px-3 py-2 d-flex align-items-center gap-2"
                      onClick={() => {
                        setShowUserMenu(false);
                        // TODO: Navigate to profile/settings
                      }}
                      style={{
                        borderRadius: 0,
                        fontSize: "0.875rem",
                        transition: "background-color 0.15s ease",
                      }}
                      onMouseEnter={(e) =>
                        (e.currentTarget.style.backgroundColor = "#f3f4f6")
                      }
                      onMouseLeave={(e) =>
                        (e.currentTarget.style.backgroundColor = "transparent")
                      }
                    >
                      <User size={16} />
                      Profile
                    </button>
                    <button
                      className="btn btn-link text-decoration-none text-dark w-100 text-start px-3 py-2 d-flex align-items-center gap-2"
                      onClick={() => {
                        setShowUserMenu(false);
                        // TODO: Navigate to settings
                      }}
                      style={{
                        borderRadius: 0,
                        fontSize: "0.875rem",
                        transition: "background-color 0.15s ease",
                      }}
                      onMouseEnter={(e) =>
                        (e.currentTarget.style.backgroundColor = "#f3f4f6")
                      }
                      onMouseLeave={(e) =>
                        (e.currentTarget.style.backgroundColor = "transparent")
                      }
                    >
                      <Settings size={16} />
                      Settings
                    </button>
                    <button
                      className="btn btn-link text-decoration-none text-dark w-100 text-start px-3 py-2 d-flex align-items-center gap-2"
                      onClick={() => {
                        setShowUserMenu(false);
                        // TODO: Open help/documentation
                      }}
                      style={{
                        borderRadius: 0,
                        fontSize: "0.875rem",
                        transition: "background-color 0.15s ease",
                      }}
                      onMouseEnter={(e) =>
                        (e.currentTarget.style.backgroundColor = "#f3f4f6")
                      }
                      onMouseLeave={(e) =>
                        (e.currentTarget.style.backgroundColor = "transparent")
                      }
                    >
                      <HelpCircle size={16} />
                      Help
                    </button>
                  </div>

                  {/* Logout */}
                  <div className="border-top py-1">
                    <button
                      className="btn btn-link text-decoration-none text-danger w-100 text-start px-3 py-2 d-flex align-items-center gap-2"
                      onClick={() => {
                        setShowUserMenu(false);
                        logout();
                      }}
                      style={{
                        borderRadius: 0,
                        fontSize: "0.875rem",
                        transition: "background-color 0.15s ease",
                      }}
                      onMouseEnter={(e) =>
                        (e.currentTarget.style.backgroundColor = "#fef2f2")
                      }
                      onMouseLeave={(e) =>
                        (e.currentTarget.style.backgroundColor = "transparent")
                      }
                    >
                      <LogOut size={16} />
                      Sign out
                    </button>
                  </div>
                </div>
              )}
            </div>
          </nav>
        )}

        <div style={{ flex: 1, overflow: 'hidden', minHeight: 0 }}>
          <Outlet />
        </div>
      </div>
    </UploadProgressProvider>
  );
}
