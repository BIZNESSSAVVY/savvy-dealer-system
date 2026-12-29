import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { httpsCallable } from "firebase/functions";
import { auth, functions } from "@/firebaseConfig";
import { useAuth } from "@/contexts/AuthContext";

export interface DealerMembership {
  dealerId: string;
  name: string;
  role: "owner" | "admin" | "sales" | "inventory";
}
interface DealerContextValue {
  dealerships: DealerMembership[];
  currentDealer: DealerMembership | null;
  setCurrentDealer: (dealer: DealerMembership) => void;
  refreshDealerships: () => Promise<DealerMembership[]>;
  loading: boolean;
  error: string | null;
}
const DealerContext = createContext<DealerContextValue | undefined>(undefined);

function readableError(error: unknown) {
  const value = error as { code?: string; message?: string };
  const code = value?.code || "";
  const message = value?.message || "Unable to load your dealership access.";
  if (code.includes("functions/not-found")) return "The dealership lookup service is not deployed in the connected Firebase project.";
  if (code.includes("functions/unauthenticated")) return "Your login session expired. Sign in again.";
  if (code.includes("functions/permission-denied")) return "Your account does not have permission to view dealership memberships.";
  if (code.includes("functions/unavailable") || code.includes("functions/internal")) return "The dealership service is temporarily unavailable. Your existing dealership access has not been changed.";
  return message;
}

export const DealerProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { currentUser } = useAuth();
  const [dealerships, setDealerships] = useState<DealerMembership[]>([]);
  const [currentDealer, setCurrentDealer] = useState<DealerMembership | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refreshDealerships = useCallback(async () => {
    const activeUser = auth.currentUser;
    if (!activeUser) {
      setDealerships([]);
      setCurrentDealer(null);
      setError(null);
      setLoading(false);
      return [];
    }
    setError(null);
    const list = httpsCallable<unknown, { dealerships: DealerMembership[] }>(functions, "listMyDealers");
    try {
      const result = await list();
      const items = Array.isArray(result.data?.dealerships) ? result.data.dealerships : [];
      setDealerships(items);
      setCurrentDealer((previous) => items.find((item) => item.dealerId === previous?.dealerId) || items[0] || null);
      return items;
    } catch (lookupError) {
      const message = readableError(lookupError);
      setError(message);
      console.error("Dealership membership lookup failed; preserving last known dealership state.", lookupError);
      throw lookupError;
    }
  }, []);

  useEffect(() => {
    let active = true;
    if (!currentUser) {
      setDealerships([]);
      setCurrentDealer(null);
      setError(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    refreshDealerships()
      .catch(() => { /* Error is retained and shown; do not redirect to new-dealership registration. */ })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [currentUser, refreshDealerships]);

  const value = useMemo(() => ({ dealerships, currentDealer, setCurrentDealer, refreshDealerships, loading, error }),
    [dealerships, currentDealer, refreshDealerships, loading, error]);
  return <DealerContext.Provider value={value}>{children}</DealerContext.Provider>;
};

export function useDealer() {
  const context = useContext(DealerContext);
  if (!context) throw new Error("useDealer must be used within DealerProvider");
  return context;
}
