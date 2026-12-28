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
}
const DealerContext = createContext<DealerContextValue | undefined>(undefined);

export const DealerProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { currentUser } = useAuth();
  const [dealerships, setDealerships] = useState<DealerMembership[]>([]);
  const [currentDealer, setCurrentDealer] = useState<DealerMembership | null>(null);
  const [loading, setLoading] = useState(true);

  const refreshDealerships = useCallback(async () => {
    const activeUser = auth.currentUser;
    if (!activeUser) {
      setDealerships([]);
      setCurrentDealer(null);
      setLoading(false);
      return [];
    }
    const list = httpsCallable<unknown, { dealerships: DealerMembership[] }>(functions, "listMyDealers");
    const result = await list();
    const items = result.data.dealerships || [];
    setDealerships(items);
    setCurrentDealer((previous) => items.find((item) => item.dealerId === previous?.dealerId) || items[0] || null);
    return items;
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    if (!currentUser) {
      setDealerships([]);
      setCurrentDealer(null);
      setLoading(false);
      return;
    }
    refreshDealerships().catch((error) => {
      console.error("Unable to load dealership memberships", error);
      if (active) setDealerships([]);
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [currentUser, refreshDealerships]);

  const value = useMemo(() => ({ dealerships, currentDealer, setCurrentDealer, refreshDealerships, loading }),
    [dealerships, currentDealer, refreshDealerships, loading]);
  return <DealerContext.Provider value={value}>{children}</DealerContext.Provider>;
};

export function useDealer() {
  const context = useContext(DealerContext);
  if (!context) throw new Error("useDealer must be used within DealerProvider");
  return context;
}
