import { useState } from "react";
import { httpsCallable } from "firebase/functions";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useDealer } from "@/contexts/DealerContext";
import { useToast } from "@/hooks/use-toast";
import { functions } from "@/firebaseConfig";

type InviteRole = "admin" | "sales" | "inventory";

export function DealerTools() {
  const { currentDealer } = useDealer();
  const { toast } = useToast();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<InviteRole>("sales");
  const [inviting, setInviting] = useState(false);
  const [creatingFeed, setCreatingFeed] = useState(false);
  const [feedUrl, setFeedUrl] = useState("");
  const [websiteUrl, setWebsiteUrl] = useState("");
  const [savingWebsite, setSavingWebsite] = useState(false);

  if (!currentDealer || !["owner", "admin"].includes(currentDealer.role)) return null;

  const inviteMember = async (event: React.FormEvent) => {
    event.preventDefault();
    setInviting(true);
    try {
      const invite = httpsCallable(functions, "inviteDealerMember");
      await invite({ dealerId: currentDealer.dealerId, email: email.trim(), role });
      setEmail("");
      toast({ title: "Invitation sent", description: `An invitation was emailed to ${email.trim()}.` });
    } catch (error) {
      toast({
        title: "Invitation failed",
        description: error instanceof Error ? error.message : "The invitation could not be sent.",
        variant: "destructive"
      });
    } finally {
      setInviting(false);
    }
  };

  const createFeed = async () => {
    setCreatingFeed(true);
    try {
      const create = httpsCallable<{ dealerId: string }, { url: string }>(functions, "createMetaInventoryFeed");
      const result = await create({ dealerId: currentDealer.dealerId });
      setFeedUrl(result.data.url);
      toast({ title: "Inventory feed created", description: "Use this private URL in the dealership's Meta catalog." });
    } catch (error) {
      toast({
        title: "Feed creation failed",
        description: error instanceof Error ? error.message : "The inventory feed could not be created.",
        variant: "destructive"
      });
    } finally {
      setCreatingFeed(false);
    }
  };

  const copyFeedUrl = async () => {
    try {
      await navigator.clipboard.writeText(feedUrl);
      toast({ title: "Feed URL copied" });
    } catch {
      toast({ title: "Copy failed", description: "Select and copy the feed URL manually.", variant: "destructive" });
    }
  };

  const connectWebsite = async (event: React.FormEvent) => {
    event.preventDefault();
    setSavingWebsite(true);
    try {
      const connect = httpsCallable<{ dealerId: string; websiteUrl: string }, { websiteHost: string }>(
        functions, "connectDealerWebsite"
      );
      const result = await connect({ dealerId: currentDealer.dealerId, websiteUrl: websiteUrl.trim() });
      toast({
        title: "Website connected",
        description: `${result.data.websiteHost} will serve this dealership after its DNS points to the shared Netlify site.`
      });
    } catch (error) {
      toast({
        title: "Website connection failed",
        description: error instanceof Error ? error.message : "The website domain could not be connected.",
        variant: "destructive"
      });
    } finally {
      setSavingWebsite(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Dealership tools</CardTitle>
        <CardDescription>Manage team access and the dealership-specific Meta inventory feed.</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-8 lg:grid-cols-3">
        <form onSubmit={connectWebsite} className="space-y-3">
          <h3 className="font-semibold">Connect dealership website</h3>
          <p className="text-sm text-muted-foreground">Connect a dealership domain to the shared storefront; no separate site build is needed.</p>
          <Input
            type="url"
            placeholder="https://www.yourdealership.com"
            value={websiteUrl}
            onChange={(event) => setWebsiteUrl(event.target.value)}
            required
          />
          <Button type="submit" variant="outline" disabled={savingWebsite}>
            {savingWebsite ? "Connecting…" : "Connect domain"}
          </Button>
        </form>

        <form onSubmit={inviteMember} className="space-y-3">
          <h3 className="font-semibold">Invite a teammate</h3>
          <Input
            type="email"
            autoComplete="email"
            placeholder="teammate@example.com"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            required
          />
          <Select
            value={role}
            onValueChange={(value) => {
              if (value === "admin" || value === "sales" || value === "inventory") setRole(value);
            }}
          >
            <SelectTrigger aria-label="Invitation role"><SelectValue /></SelectTrigger>
            <SelectContent>
              {currentDealer.role === "owner" && <SelectItem value="admin">Admin</SelectItem>}
              <SelectItem value="sales">Sales</SelectItem>
              <SelectItem value="inventory">Inventory</SelectItem>
            </SelectContent>
          </Select>
          <Button type="submit" disabled={inviting}>{inviting ? "Sending…" : "Send invitation"}</Button>
        </form>

        <div className="space-y-3">
          <h3 className="font-semibold">Meta inventory feed</h3>
          <p className="text-sm text-muted-foreground">Creating a new URL rotates the previous feed token.</p>
          <Button type="button" variant="outline" onClick={createFeed} disabled={creatingFeed}>
            {creatingFeed ? "Creating…" : feedUrl ? "Rotate feed URL" : "Create feed URL"}
          </Button>
          {feedUrl && (
            <div className="flex gap-2">
              <Input aria-label="Private Meta feed URL" readOnly value={feedUrl} />
              <Button type="button" variant="secondary" onClick={copyFeedUrl}>Copy</Button>
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
