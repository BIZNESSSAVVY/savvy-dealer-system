import React, { createContext, useContext, useEffect, useMemo, useState } from "react";
import { PUBLIC_DEALER_ID } from "@/lib/dealerConfig";

interface PublicDealerContextValue {
  dealerId: string | null;
  name: string;
  phone: string;
  websiteUrl: string;
  loading: boolean;
}

const PublicDealerContext = createContext<PublicDealerContextValue | undefined>(undefined);
const functionsBaseUrl = "https://us-central1-savvy-ds-49b12.cloudfunctions.net";

export const PublicDealerProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [dealerId, setDealerId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [websiteUrl, setWebsiteUrl] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    const resolve = async () => {
      try {
        const host = window.location.hostname.toLowerCase();
        const isNetlifyHost = host.endsWith(".netlify.app") || host.endsWith(".netlify.live");
        const isLocalHost = host === "localhost" || host === "127.0.0.1";
        const query = new URLSearchParams({ host });
        if ((isNetlifyHost || isLocalHost) && PUBLIC_DEALER_ID) {
          query.set("dealerId", PUBLIC_DEALER_ID);
        }
        const response = await fetch(`${functionsBaseUrl}/resolvePublicDealer?${query}`);
        if (response.ok) {
          const result = await response.json() as { dealerId?: string; name?: string; phone?: string; websiteUrl?: string };
          if (result.dealerId) {
            if (active) {
              setDealerId(result.dealerId);
              setName(result.name || "");
              setPhone(result.phone || "");
              setWebsiteUrl(result.websiteUrl || "");
            }
            return;
          }
        } else if (response.status !== 404) {
          throw new Error(`Dealership lookup returned ${response.status}.`);
        }

        if ((isNetlifyHost || isLocalHost) && PUBLIC_DEALER_ID && active) {
          setDealerId(PUBLIC_DEALER_ID);
        }
      } catch (error) {
        console.error("Unable to resolve the public dealership:", error);
        const host = window.location.hostname.toLowerCase();
        const isNetlifyHost = host.endsWith(".netlify.app") || host.endsWith(".netlify.live");
        const isLocalHost = host === "localhost" || host === "127.0.0.1";
        if ((isNetlifyHost || isLocalHost) && PUBLIC_DEALER_ID && active) {
          setDealerId(PUBLIC_DEALER_ID);
        }
      } finally {
        if (active) setLoading(false);
      }
    };

    resolve();
    return () => { active = false; };
  }, []);

  const value = useMemo(() => ({ dealerId, name, phone, websiteUrl, loading }), [dealerId, name, phone, websiteUrl, loading]);
  return <PublicDealerContext.Provider value={value}>{children}</PublicDealerContext.Provider>;
};

export function usePublicDealer() {
  const context = useContext(PublicDealerContext);
  if (!context) throw new Error("usePublicDealer must be used within PublicDealerProvider");
  return context;
}
