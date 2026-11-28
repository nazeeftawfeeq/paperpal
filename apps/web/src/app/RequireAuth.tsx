import { Navigate, Outlet, useLocation } from "react-router-dom";
import { Loader2 } from "lucide-react";
import { useUser } from "../contexts/useUser";
import { loginRedirectUrl } from "../lib/auth";

export function RequireAuth() {
  const { currentUser, isLoading } = useUser();
  const location = useLocation();

  if (isLoading) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-background text-muted-foreground">
        <div className="flex items-center gap-2 text-sm">
          <Loader2 className="size-4 animate-spin" aria-hidden="true" />
          <span>Checking session…</span>
        </div>
      </div>
    );
  }

  if (!currentUser) {
    return (
      <Navigate
        to={loginRedirectUrl(location.pathname, location.search)}
        replace
      />
    );
  }

  return <Outlet />;
}
