import { useState } from "react";
import { createUserWithEmailAndPassword, sendEmailVerification, signInWithEmailAndPassword } from "firebase/auth";
import { httpsCallable } from "firebase/functions";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { auth, functions } from "@/firebaseConfig";
import { useAuth } from "@/contexts/AuthContext";
import { useDealer } from "@/contexts/DealerContext";

export default function InviteAcceptance() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { currentUser } = useAuth();
  const { refreshDealerships } = useDealer();
  const dealerId = params.get("dealerId") || "";
  const token = params.get("token") || "";
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const acceptInvite = async () => {
    if (!currentUser || !dealerId || !token) return;
    setBusy(true);
    setError("");
    try {
      await currentUser.reload();
      if (!currentUser.emailVerified) {
        await sendEmailVerification(currentUser, {
          url: `${window.location.origin}${window.location.pathname}${window.location.search}`
        });
        setMessage("Verify your email using the message we sent, then return to this invitation link.");
        return;
      }
      await currentUser.getIdToken(true);
      const accept = httpsCallable(functions, "acceptDealerInvite");
      await accept({ dealerId, token });
      await refreshDealerships();
      navigate("/admin/inventory", { replace: true });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "This invitation could not be accepted.");
    } finally {
      setBusy(false);
    }
  };

  const signInOrCreate = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (mode === "signup") {
        const credential = await createUserWithEmailAndPassword(auth, email.trim(), password);
        await sendEmailVerification(credential.user, {
          url: `${window.location.origin}${window.location.pathname}${window.location.search}`
        });
        setMessage("Verify your email using the message we sent, then return to this invitation link.");
      } else {
        await signInWithEmailAndPassword(auth, email.trim(), password);
        setMessage("Signed in. Accept the invitation to continue.");
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to sign in.");
    } finally {
      setBusy(false);
    }
  };

  if (!dealerId || token.length < 32) {
    return <Card className="mx-auto my-16 max-w-lg"><CardContent className="pt-6">This invitation link is invalid.</CardContent></Card>;
  }

  return (
    <div className="mx-auto flex min-h-[70vh] max-w-lg items-center px-4 py-12">
      <Card className="w-full">
        <CardHeader>
          <CardTitle>Join a dealership</CardTitle>
          <CardDescription>Sign in or create a verified account to accept your invitation.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {currentUser ? (
            <>
              <p className="text-sm">Signed in as {currentUser.email || "your account"}.</p>
              {!currentUser.emailVerified && <p className="text-sm text-muted-foreground">Email verification is required before access is granted.</p>}
              <Button className="w-full" onClick={acceptInvite} disabled={busy}>
                {busy ? "Working…" : currentUser.emailVerified ? "Accept invitation" : "Send verification email"}
              </Button>
            </>
          ) : (
            <form onSubmit={signInOrCreate} className="space-y-4">
              <div className="space-y-2"><Label htmlFor="invite-email">Email</Label><Input id="invite-email" type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} required /></div>
              <div className="space-y-2"><Label htmlFor="invite-password">Password</Label><Input id="invite-password" type="password" autoComplete={mode === "signup" ? "new-password" : "current-password"} minLength={8} value={password} onChange={(event) => setPassword(event.target.value)} required /></div>
              <Button className="w-full" type="submit" disabled={busy}>{busy ? "Working…" : mode === "signup" ? "Create verified account" : "Sign in"}</Button>
              <button type="button" className="w-full text-sm underline" onClick={() => setMode(mode === "signin" ? "signup" : "signin")}>
                {mode === "signin" ? "Create an account instead" : "I already have an account"}
              </button>
            </form>
          )}
          {message && <p role="status" className="text-sm text-muted-foreground">{message}</p>}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        </CardContent>
      </Card>
    </div>
  );
}
