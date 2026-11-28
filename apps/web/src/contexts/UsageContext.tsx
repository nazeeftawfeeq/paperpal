import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { getUsage, type UsageSummary } from "../lib/api";
import { useUser } from "./useUser";

const MAX_RESET_WAIT_MS = 24 * 60 * 60 * 1000;

interface UsageContextValue {
  usage: UsageSummary | null;
  refreshUsage: () => Promise<void>;
}

const UsageContext = createContext<UsageContextValue>({
  usage: null,
  refreshUsage: async () => undefined,
});

export function UsageProvider({ children }: { children: ReactNode }) {
  const { currentUser } = useUser();
  const [usage, setUsage] = useState<UsageSummary | null>(null);

  const refreshUsage = useCallback(async () => {
    if (!currentUser) {
      setUsage(null);
      return;
    }
    try {
      setUsage(await getUsage());
    } catch {
      /* keep the last known usage; the server still enforces every limit */
    }
  }, [currentUser]);

  useEffect(() => {
    if (!currentUser) {
      setUsage(null);
      return;
    }
    void refreshUsage();
  }, [currentUser, refreshUsage]);

  useEffect(() => {
    if (!usage) return;
    const resetAt = Date.parse(usage.resets_at);
    if (!Number.isFinite(resetAt)) return;
    const wait = Math.max(0, resetAt - Date.now());
    const timer = window.setTimeout(
      () => void refreshUsage(),
      Math.min(wait + 5_000, MAX_RESET_WAIT_MS),
    );
    return () => window.clearTimeout(timer);
  }, [usage, refreshUsage]);

  const value = useMemo<UsageContextValue>(
    () => ({ usage, refreshUsage }),
    [usage, refreshUsage],
  );

  return <UsageContext.Provider value={value}>{children}</UsageContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useUsage(): UsageContextValue {
  return useContext(UsageContext);
}
