import { createContext, useContext } from "react";

export interface User {
  id: number;
  username: string;
  email: string;
  first_name?: string;
  last_name?: string;
  date_joined: string;
  is_staff?: boolean;
  providers?: string[];
}

export interface UserContextType {
  currentUser: User | null;
  isLoading: boolean;
  error: Error | null;
  isDemo: boolean;
  refetch: () => Promise<User | null>;
  setCurrentUser: (user: User | null) => void;
  isCurrentUser: (userId: number) => boolean;
}

export const UserContext = createContext<UserContextType | undefined>(undefined);

export const useUser = () => {
  const context = useContext(UserContext);
  if (context === undefined) {
    throw new Error("useUser must be used within a UserProvider");
  }
  return context;
};
