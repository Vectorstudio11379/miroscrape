import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { Plus, Pencil, Trash2, Loader2, Shield, X, Save } from "lucide-react";
import type { KeywordRule } from "@shared/schema";

export default function KeywordRulesPage() {
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [requiredKeywords, setRequiredKeywords] = useState("");
  const [blockedKeywords, setBlockedKeywords] = useState("");
  const [strongRequireKeywords, setStrongRequireKeywords] = useState("");
  const [matchMode, setMatchMode] = useState("contains");
  const { toast } = useToast();

  const { data: rules, isLoading } = useQuery<KeywordRule[]>({
    queryKey: ["/api/keyword-rules"],
  });

  const createMutation = useMutation({
    mutationFn: async (data: any) => {
      const res = await apiRequest("POST", "/api/keyword-rules", data);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/keyword-rules"] });
      resetForm();
      toast({ title: "Rule created" });
    },
    onError: (err: Error) => {
      toast({ title: "Failed", description: err.message, variant: "destructive" });
    },
  });

  const updateMutation = useMutation({
    mutationFn: async ({ id, data }: { id: string; data: any }) => {
      const res = await apiRequest("PATCH", `/api/keyword-rules/${id}`, data);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/keyword-rules"] });
      resetForm();
      toast({ title: "Rule updated" });
    },
    onError: (err: Error) => {
      toast({ title: "Failed", description: err.message, variant: "destructive" });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      await apiRequest("DELETE", `/api/keyword-rules/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/keyword-rules"] });
      toast({ title: "Rule deleted" });
    },
    onError: (err: Error) => {
      toast({ title: "Failed", description: err.message, variant: "destructive" });
    },
  });

  function resetForm() {
    setShowForm(false);
    setEditingId(null);
    setName("");
    setRequiredKeywords("");
    setBlockedKeywords("");
    setStrongRequireKeywords("");
    setMatchMode("contains");
  }

  function startEdit(rule: KeywordRule) {
    setEditingId(rule.id);
    setName(rule.name);
    setRequiredKeywords(rule.requiredKeywords || "");
    setBlockedKeywords(rule.blockedKeywords || "");
    setStrongRequireKeywords(rule.strongRequireKeywords || "");
    setMatchMode(rule.matchMode);
    setShowForm(true);
  }

  function handleSave() {
    if (!name.trim()) {
      toast({ title: "Name required", variant: "destructive" });
      return;
    }
    const data = {
      name: name.trim(),
      requiredKeywords: requiredKeywords.trim() || null,
      blockedKeywords: blockedKeywords.trim() || null,
      strongRequireKeywords: strongRequireKeywords.trim() || null,
      matchMode,
    };
    if (editingId) {
      updateMutation.mutate({ id: editingId, data });
    } else {
      createMutation.mutate(data);
    }
  }

  const isSaving = createMutation.isPending || updateMutation.isPending;

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-2xl font-bold" data-testid="text-keyword-rules-title">Keyword Filter Rules</h1>
          <p className="text-muted-foreground">Manage keyword filter templates for scrape jobs</p>
        </div>
        <Button
          onClick={() => { showForm ? resetForm() : setShowForm(true); }}
          data-testid="button-toggle-rule-form"
        >
          <Plus className="w-4 h-4 mr-2" />{showForm ? "Cancel" : "New Rule"}
        </Button>
      </div>

      {showForm && (
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">{editingId ? "Edit Rule" : "Create New Rule"}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div>
              <label className="text-sm font-medium mb-2 block">Rule Name</label>
              <Input
                placeholder="e.g., Medical Spa, Dentist, Restaurant"
                value={name}
                onChange={(e) => setName(e.target.value)}
                data-testid="input-rule-name"
              />
            </div>
            <div>
              <label className="text-sm font-medium mb-2 block">Required Keywords (ANY match)</label>
              <Textarea
                placeholder="medical spa, med spa, medspa, botox, filler..."
                value={requiredKeywords}
                onChange={(e) => setRequiredKeywords(e.target.value)}
                rows={3}
                data-testid="input-required-keywords"
              />
              <p className="text-xs text-muted-foreground mt-1">
                Lead must match at least ONE of these keywords to be included. Comma or newline separated.
              </p>
            </div>
            <div>
              <label className="text-sm font-medium mb-2 block">Blocked Keywords (ANY match = reject)</label>
              <Textarea
                placeholder="beauty spa, beauty salon, hair salon, nail salon..."
                value={blockedKeywords}
                onChange={(e) => setBlockedKeywords(e.target.value)}
                rows={3}
                data-testid="input-blocked-keywords"
              />
              <p className="text-xs text-muted-foreground mt-1">
                If a lead matches ANY of these, it is rejected immediately.
              </p>
            </div>
            <div>
              <label className="text-sm font-medium mb-2 block">Strong-Require Keywords (ALL must match)</label>
              <Textarea
                placeholder="Optional — leave blank unless you need ultra-specific filtering"
                value={strongRequireKeywords}
                onChange={(e) => setStrongRequireKeywords(e.target.value)}
                rows={2}
                data-testid="input-strong-require-keywords"
              />
              <p className="text-xs text-muted-foreground mt-1">
                If set, ALL of these keywords must be present in the lead.
              </p>
            </div>
            <div>
              <label className="text-sm font-medium mb-2 block">Match Mode</label>
              <Select value={matchMode} onValueChange={setMatchMode}>
                <SelectTrigger className="w-[200px]" data-testid="select-match-mode">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="contains">Contains (default)</SelectItem>
                  <SelectItem value="whole_word">Whole Word</SelectItem>
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground mt-1">
                "Contains" matches anywhere in text. "Whole Word" requires exact word boundaries.
              </p>
            </div>
            <Button onClick={handleSave} disabled={isSaving} data-testid="button-save-rule">
              {isSaving && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
              <Save className="w-4 h-4 mr-2" />
              {editingId ? "Update Rule" : "Create Rule"}
            </Button>
          </CardContent>
        </Card>
      )}

      {isLoading ? (
        <div className="space-y-3">
          {Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-24 w-full" />)}
        </div>
      ) : !rules || rules.length === 0 ? (
        <Card>
          <CardContent className="p-8 text-center text-muted-foreground">
            No keyword rules yet. Create one to get started.
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {rules.map((rule) => (
            <Card key={rule.id} data-testid={`card-rule-${rule.id}`}>
              <CardContent className="p-5">
                <div className="flex items-start justify-between gap-4">
                  <div className="space-y-2 flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-medium text-sm" data-testid={`text-rule-name-${rule.id}`}>{rule.name}</span>
                      {rule.isDefault && (
                        <Badge variant="secondary" className="text-xs">
                          <Shield className="w-3 h-3 mr-1" />Template
                        </Badge>
                      )}
                      <Badge variant="outline" className="text-xs">{rule.matchMode}</Badge>
                    </div>
                    <div className="space-y-1.5 text-xs text-muted-foreground">
                      {rule.requiredKeywords && (
                        <div>
                          <span className="text-green-400 font-medium">Required (ANY): </span>
                          <span>{rule.requiredKeywords.split(",").slice(0, 5).join(", ")}{rule.requiredKeywords.split(",").length > 5 ? ` +${rule.requiredKeywords.split(",").length - 5} more` : ""}</span>
                        </div>
                      )}
                      {rule.blockedKeywords && (
                        <div>
                          <span className="text-red-400 font-medium">Blocked: </span>
                          <span>{rule.blockedKeywords.split(",").slice(0, 5).join(", ")}{rule.blockedKeywords.split(",").length > 5 ? ` +${rule.blockedKeywords.split(",").length - 5} more` : ""}</span>
                        </div>
                      )}
                      {rule.strongRequireKeywords && (
                        <div>
                          <span className="text-yellow-400 font-medium">Strong-Require (ALL): </span>
                          <span>{rule.strongRequireKeywords}</span>
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="flex gap-1.5">
                    <Button size="sm" variant="ghost" onClick={() => startEdit(rule)} data-testid={`button-edit-rule-${rule.id}`}>
                      <Pencil className="w-3.5 h-3.5" />
                    </Button>
                    {!rule.isDefault && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => deleteMutation.mutate(rule.id)}
                        disabled={deleteMutation.isPending}
                        data-testid={`button-delete-rule-${rule.id}`}
                      >
                        <Trash2 className="w-3.5 h-3.5 text-destructive" />
                      </Button>
                    )}
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
