import { useEffect, useState } from "react";
import { Navigate, Outlet } from "react-router-dom";
import { me } from "../lib/api";

export function RequireAuth() {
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
