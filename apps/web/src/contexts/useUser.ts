import { createContext, useContext } from "react";

export interface User {
  id: number;
  username: string;
  email: string;
  first_name?: string;
  last_name?: string;
  date_joined: string;
}

export interface UserContextType {
  currentUser: User | null;
  isLoading: boolean;
  error: Error | null;
  refetch: () => Promise<void>;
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
