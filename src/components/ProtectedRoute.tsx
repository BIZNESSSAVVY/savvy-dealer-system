import React, { useState } from "react";
import { Navigate } from "react-router-dom";
import { useDealer } from "@/contexts/DealerContext";
import { useAuth } from "@/contexts/AuthContext";
import { Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";

interface ProtectedRouteProps {
  children: React.ReactNode;
}

export const ProtectedRoute: React.FC<ProtectedRouteProps> = ({ children }) => {
  const { currentUser, loading } = useAuth();
  const { currentDealer, loading: dealerLoading, error, refreshDealerships } = useDealer();
  const [retrying, setRetrying] = useState(false);

  if (loading || (currentUser && dealerLoading)) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="text-center">
          <Loader2 className="h-8 w-8 animate-spin mx-auto mb-4 text-primary" />
          <p className="text-muted-foreground">Loading your dealership...</p>
        </div>
      </div>
    );
  }

  if (!currentUser) return <Navigate to="/admin/login" replace />;

  if (error) {
    const retry = async () => {
      setRetrying(true);
      try { await refreshDealerships(); } catch { /* Error remains visible. */ }
      finally { setRetrying(false); }
    };
    return (
      <div className="min-h-[60vh] flex items-center justify-center px-4">
        <div className="w-full max-w-lg rounded-lg border bg-card p-6 text-center space-y-4">
          <h2 className="text-xl font-semibold">Unable to load your dealership</h2>
          <p className="text-sm text-muted-foreground">{error}</p>
          <p className="text-sm text-muted-foreground">Your account and dealership records have not been deleted. Retry the lookup before creating another dealership.</p>
          <Button onClick={retry} disabled={retrying} className="w-full">
            {retrying ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}
            Retry dealership lookup
          </Button>
        </div>
      </div>
    );
  }

  if (!currentDealer) return <Navigate to="/admin/register" replace />;
  return <>{children}</>;
};
