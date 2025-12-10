import React, { createContext, useContext, useEffect, useState } from "react";
import { me } from "../lib/api";

export interface User {
  id: number;
  username: string;
  email: string;
  first_name?: string;
  last_name?: string;
  date_joined: string;
}

interface UserContextType {
  currentUser: User | null;
  isLoading: boolean;
  error: Error | null;
  refetch: () => Promise<void>;
  isCurrentUser: (userId: number) => boolean;
}

const UserContext = createContext<UserContextType | undefined>(undefined);

export const UserProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);

  const fetchUser = async () => {
    // Only fetch user if we have an access token
    const hasToken = localStorage.getItem("access");
    if (!hasToken) {
      setIsLoading(false);
      setCurrentUser(null);
      return;
    }

    try {
      setIsLoading(true);
      setError(null);
      const user = await me();
      setCurrentUser(user);
    } catch (err) {
      setError(err as Error);
      // Don't log error if we're on login page (expected to fail)
      if (!window.location.pathname.includes("/login")) {
        console.error("Failed to fetch current user:", err);
      }
      setCurrentUser(null);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchUser();
  }, []);

  const isCurrentUser = (userId: number) => {
    return currentUser?.id === userId;
  };

  return (
    <UserContext.Provider
      value={{
        currentUser,
        isLoading,
        error,
        refetch: fetchUser,
        isCurrentUser,
      }}
    >
      {children}
    </UserContext.Provider>
  );
};

export const useUser = () => {
  const context = useContext(UserContext);
  if (context === undefined) {
    throw new Error("useUser must be used within a UserProvider");
  }
  return context;
};
