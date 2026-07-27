import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { Key, Plus, Copy, Trash2, ToggleLeft, ToggleRight, Globe } from "lucide-react";
import type { ApiKey } from "@shared/schema";

export default function ApiKeysPage() {
  const [newKeyName, setNewKeyName] = useState("");
  const [newlyCreatedKey, setNewlyCreatedKey] = useState<string | null>(null);
  const { toast } = useToast();

  const { data: apiKeys, isLoading } = useQuery<ApiKey[]>({
    queryKey: ["/api/api-keys"],
  });

  const createMutation = useMutation({
    mutationFn: async (name: string) => {
      const res = await apiRequest("POST", "/api/api-keys", { name });
      return res.json();
    },
    onSuccess: (data) => {
      setNewlyCreatedKey(data.key);
      setNewKeyName("");
      queryClient.invalidateQueries({ queryKey: ["/api/api-keys"] });
      toast({ title: "API key created", description: "Copy your key now — it won't be shown again." });
    },
    onError: (err: any) => {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    },
  });

  const toggleMutation = useMutation({
    mutationFn: async ({ id, isActive }: { id: string; isActive: boolean }) => {
      const res = await apiRequest("PATCH", `/api/api-keys/${id}`, { isActive });
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/api-keys"] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      await apiRequest("DELETE", `/api/api-keys/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/api-keys"] });
      toast({ title: "API key deleted" });
    },
  });

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
    toast({ title: "Copied to clipboard" });
  };

  const baseUrl = window.location.origin;

  return (
    <div className="p-6 space-y-6">
      <div>
        <h1 className="text-2xl font-bold" data-testid="text-api-keys-title">API Keys</h1>
        <p className="text-muted-foreground">Manage API keys for external access to Miroscrape data</p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg flex items-center gap-2">
            <Plus className="w-5 h-5" />
            Create New API Key
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex gap-3">
            <Input
              placeholder="Key name (e.g., CRM Integration)"
              value={newKeyName}
              onChange={(e) => setNewKeyName(e.target.value)}
              data-testid="input-key-name"
            />
            <Button
              onClick={() => createMutation.mutate(newKeyName)}
              disabled={!newKeyName.trim() || createMutation.isPending}
              data-testid="button-create-key"
            >
              <Key className="w-4 h-4 mr-2" />
              Generate Key
            </Button>
          </div>

          {newlyCreatedKey && (
            <div className="mt-4 p-4 bg-green-900/20 border border-green-700 rounded-lg">
              <p className="text-sm font-medium text-green-400 mb-2">Your new API key (copy it now — it won't be shown again):</p>
              <div className="flex items-center gap-2">
                <code className="flex-1 bg-black/40 p-2 rounded text-sm font-mono break-all" data-testid="text-new-key">
                  {newlyCreatedKey}
                </code>
                <Button size="sm" variant="ghost" onClick={() => copyToClipboard(newlyCreatedKey)} data-testid="button-copy-key">
                  <Copy className="w-4 h-4" />
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg flex items-center gap-2">
            <Globe className="w-5 h-5" />
            Public API Endpoints
          </CardTitle>
          <CardDescription>Use your API key with these endpoints via the Authorization header</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="space-y-3 text-sm font-mono">
            <div className="p-3 bg-muted rounded-lg">
              <p className="text-muted-foreground mb-1">Authorization Header:</p>
              <code>Authorization: Bearer {"<your_api_key>"}</code>
            </div>
            <div className="grid gap-2">
              <div className="p-2 bg-muted/50 rounded flex items-start gap-2">
                <Badge variant="secondary" className="shrink-0 mt-0.5">GET</Badge>
                <div>
                  <code data-testid="text-endpoint-businesses">{baseUrl}/api/v1/businesses</code>
                  <p className="text-xs text-muted-foreground mt-1">List businesses with filters: ?zipCode=, ?verified=, ?search=, ?page=, ?limit=</p>
                </div>
              </div>
              <div className="p-2 bg-muted/50 rounded flex items-start gap-2">
                <Badge variant="secondary" className="shrink-0 mt-0.5">GET</Badge>
                <div>
                  <code>{baseUrl}/api/v1/businesses/:id</code>
                  <p className="text-xs text-muted-foreground mt-1">Get a single business by ID</p>
                </div>
              </div>
              <div className="p-2 bg-muted/50 rounded flex items-start gap-2">
                <Badge variant="secondary" className="shrink-0 mt-0.5">GET</Badge>
                <div>
                  <code>{baseUrl}/api/v1/jobs</code>
                  <p className="text-xs text-muted-foreground mt-1">List all scrape jobs</p>
                </div>
              </div>
              <div className="p-2 bg-muted/50 rounded flex items-start gap-2">
                <Badge variant="secondary" className="shrink-0 mt-0.5">GET</Badge>
                <div>
                  <code>{baseUrl}/api/v1/stats</code>
                  <p className="text-xs text-muted-foreground mt-1">Get dashboard statistics</p>
                </div>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Active Keys</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {isLoading ? (
            <div className="p-6 space-y-3">
              {Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-12 w-full" />)}
            </div>
          ) : !apiKeys || apiKeys.length === 0 ? (
            <div className="p-12 text-center text-muted-foreground">No API keys created yet</div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead>Key</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Last Used</TableHead>
                  <TableHead>Created</TableHead>
                  <TableHead>Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {apiKeys.map((k) => (
                  <TableRow key={k.id} data-testid={`row-key-${k.id}`}>
                    <TableCell className="font-medium">{k.name}</TableCell>
                    <TableCell className="font-mono text-sm">{k.key}</TableCell>
                    <TableCell>
                      <Badge variant={k.isActive ? "default" : "secondary"}>
                        {k.isActive ? "Active" : "Inactive"}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">
                      {k.lastUsedAt ? new Date(k.lastUsedAt).toLocaleDateString() : "Never"}
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">
                      {new Date(k.createdAt).toLocaleDateString()}
                    </TableCell>
                    <TableCell>
                      <div className="flex gap-1">
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => toggleMutation.mutate({ id: k.id, isActive: !k.isActive })}
                          data-testid={`button-toggle-${k.id}`}
                        >
                          {k.isActive ? <ToggleRight className="w-4 h-4 text-green-400" /> : <ToggleLeft className="w-4 h-4" />}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => deleteMutation.mutate(k.id)}
                          data-testid={`button-delete-${k.id}`}
                        >
                          <Trash2 className="w-4 h-4 text-destructive" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
