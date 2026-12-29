import React, { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { createUserWithEmailAndPassword, updateProfile } from "firebase/auth";
import { httpsCallable } from "firebase/functions";
import { auth, functions } from "@/firebaseConfig";
import { useAuth } from "@/contexts/AuthContext";
import { useDealer } from "@/contexts/DealerContext";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { Loader2 } from "lucide-react";

export default function DealerRegister() {
  const [dealerName, setDealerName] = useState("");
  const [ownerName, setOwnerName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [managerPhone, setManagerPhone] = useState("");
  const [websiteUrl, setWebsiteUrl] = useState("");
  const [googleReviewUrl, setGoogleReviewUrl] = useState("");
  const [busy, setBusy] = useState(false);
  // Keep one ID for this form session so a retry cannot create a duplicate dealership.
  const [requestId] = useState(() => typeof crypto !== "undefined" && typeof crypto.randomUUID === "function" ? crypto.randomUUID() : `registration-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  const { refreshDealerships } = useDealer();
  const { currentUser } = useAuth();
  const navigate = useNavigate();
  const { toast } = useToast();

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (dealerName.trim().length < 2 || ownerName.trim().length < 2 || managerPhone.trim().length < 7 || (!currentUser && (password.length < 8 || !email.trim()))) {
      toast({ title: "Check the registration details", description: "Enter the dealership name, your name, a valid contact phone, and the account credentials.", variant: "destructive" });
      return;
    }
    setBusy(true);
    try {
      if (!currentUser) {
        const credential = await createUserWithEmailAndPassword(auth, email.trim(), password);
        await updateProfile(credential.user, { displayName: ownerName.trim() });
        await credential.user.getIdToken(true);
      } else {
        await updateProfile(currentUser, { displayName: ownerName.trim() });
        await currentUser.getIdToken(true);
      }
      const createDealer = httpsCallable<
        { name: string; dealerName: string; dealershipName: string; managerPhone: string; contactPhone: string; phone: string; websiteUrl: string; googleReviewUrl: string; requestId: string; registrationRequestId: string },
        { dealerId: string }
      >(functions, "registerDealership");
      const created = await createDealer({
        name: dealerName.trim(),
        dealerName: dealerName.trim(),
        dealershipName: dealerName.trim(),
        managerPhone: managerPhone.trim(),
        contactPhone: managerPhone.trim(),
        phone: managerPhone.trim(),
        websiteUrl: websiteUrl.trim(),
        googleReviewUrl: googleReviewUrl.trim(),
        requestId,
        registrationRequestId: requestId
      });
      if (!created.data?.dealerId) {
        throw new Error("The dealership service did not return a dealership ID. Please retry; do not create another account.");
      }
      const memberships = await refreshDealerships();
      const newMembership = memberships.find((dealer) => dealer.dealerId === created.data.dealerId);
      if (!newMembership) {
        throw new Error("Your dealership was created, but owner access could not be confirmed. Retry dealership lookup instead of registering again.");
      }
      toast({ title: "Dealership registered", description: "Your dealership workspace is ready." });
      navigate("/admin/inventory", { replace: true });
    } catch (error: any) {
      console.error("Dealership registration failed", error);
      toast({ title: "Registration failed", description: error?.message || "Unable to create your dealership account.", variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  return <div className="min-h-screen flex items-center justify-center bg-slate-50 px-4 py-12">
    <Card className="w-full max-w-lg shadow-xl">
      <CardHeader>
        <CardTitle className="text-2xl">Register your dealership</CardTitle>
        <CardDescription>Create your dealership workspace and owner login.</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="space-y-4">
          <div className="space-y-2"><Label htmlFor="dealerName">Dealership name</Label><Input id="dealerName" value={dealerName} onChange={(e) => setDealerName(e.target.value)} required /></div>
          <div className="space-y-2"><Label htmlFor="ownerName">Your name</Label><Input id="ownerName" value={ownerName} onChange={(e) => setOwnerName(e.target.value)} required /></div>
          <div className="space-y-2"><Label htmlFor="managerPhone">Dealership contact phone</Label><Input id="managerPhone" type="tel" value={managerPhone} onChange={(e) => setManagerPhone(e.target.value)} placeholder="Required for dealership setup" required /></div>
          <div className="space-y-2"><Label htmlFor="websiteUrl">Dealership website</Label><Input id="websiteUrl" type="url" value={websiteUrl} onChange={(e) => setWebsiteUrl(e.target.value)} placeholder="https://yourdealership.com" /></div>
          <div className="space-y-2"><Label htmlFor="googleReviewUrl">Google review link (optional)</Label><Input id="googleReviewUrl" type="url" value={googleReviewUrl} onChange={(e) => setGoogleReviewUrl(e.target.value)} placeholder="https://g.page/r/your-review-link" /></div>
          {!currentUser && <>
            <div className="space-y-2"><Label htmlFor="email">Email</Label><Input id="email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required /></div>
            <div className="space-y-2"><Label htmlFor="password">Password</Label><Input id="password" type="password" autoComplete="new-password" minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} required /></div>
          </>}
          <Button className="w-full" type="submit" disabled={busy}>{busy ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Creating workspace…</> : "Create dealership account"}</Button>
        </form>
        <p className="mt-5 text-center text-sm text-muted-foreground">Already registered? <Link className="underline" to="/admin/login">Sign in</Link></p>
      </CardContent>
    </Card>
  </div>;
}
