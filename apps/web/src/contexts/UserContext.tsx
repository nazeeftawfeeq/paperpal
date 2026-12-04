import React, { useCallback, useEffect, useRef, useState } from "react";
import { clearLibraryCache } from "../features/library/libraryCache";
import { clearDocumentDetailCache } from "../features/library/useDocumentDetail";
import { ensureCsrfToken, me } from "../lib/api";
import { isDemoUser } from "../lib/auth";
import { UserContext, type User } from "./useUser";

export type { User } from "./useUser";

export const UserProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [currentUser, setCurrentUserState] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  const prevUserIdRef = useRef<number | null>(null);

  const setCurrentUser = useCallback((next: User | null) => {
    const nextId = next?.id ?? null;
    if (prevUserIdRef.current !== null && prevUserIdRef.current !== nextId) {
      clearLibraryCache();
      clearDocumentDetailCache();
    }
    prevUserIdRef.current = nextId;
    setCurrentUserState(next);
  }, []);

  const fetchUser = useCallback(async (): Promise<User | null> => {
    try {
      setIsLoading(true);
      setError(null);
      const user = await me();
      setCurrentUser(user);
      // Warm up the CSRF cookie once a session is confirmed so unload keepalive saves have it.
      void ensureCsrfToken().catch(() => undefined);
      return user;
    } catch (err) {
      setError(err as Error);
      setCurrentUser(null);
      return null;
    } finally {
      setIsLoading(false);
    }
  }, [setCurrentUser]);

  useEffect(() => {
    void fetchUser();
  }, [fetchUser]);

  const isCurrentUser = useCallback(
    (userId: number) => currentUser?.id === userId,
    [currentUser],
  );

  return (
    <UserContext.Provider
      value={{
        currentUser,
        isLoading,
        error,
        isDemo: isDemoUser(currentUser),
        refetch: fetchUser,
        setCurrentUser,
        isCurrentUser,
      }}
    >
      {children}
    </UserContext.Provider>
  );
};
