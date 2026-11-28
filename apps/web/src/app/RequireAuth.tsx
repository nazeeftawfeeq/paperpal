import { Navigate, Outlet, useLocation } from "react-router-dom";
import { Loader2 } from "lucide-react";
import { useUser } from "../contexts/useUser";
import { loginRedirectUrl } from "../lib/auth";

export function RequireAuth() {
  const { currentUser, isLoading } = useUser();
  const location = useLocation();

  if (isLoading) {
    return (
      <div className="pp-ui tw:flex tw:h-full tw:w-full tw:items-center tw:justify-center tw:bg-background tw:text-muted-foreground">
        <div className="tw:flex tw:items-center tw:gap-2 tw:text-sm">
          <Loader2 className="tw:size-4 tw:animate-spin" aria-hidden="true" />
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
