import { useState, useRef, useCallback, useEffect } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription,
} from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { useToast } from "@/hooks/use-toast";
import { useWebSocket } from "@/hooks/use-websocket";
import { apiRequest, queryClient } from "@/lib/queryClient";
import {
  Sparkles, Loader2, CheckCircle, BarChart3,
  MapPinOff, Building2, Users, Ban, Filter,
  Trash2, ShieldCheck, ChevronLeft, ChevronRight,
  Upload, FileSpreadsheet, Plus, Columns, Undo2,
  Download, FileDown, Search, Mail, Star,
  PanelRightOpen, PanelRightClose, Merge, X,
} from "lucide-react";
import { DataSpreadsheet, type DataSpreadsheetHandle } from "@/components/data-spreadsheet";
import type { ScrapeJob, Business } from "@shared/schema";

type TabKey = "all" | "clean" | "flagged" | "wrong_state" | "wrong_type" | "duplicate" | "facility_excluded";

interface FlagGroup {
  reason: string;
  count: number;
  items: Business[];
}

interface DuplicateGroup {
  groupId: number;
  businesses: Business[];
}

const FLAG_META: Record<string, { label: string; shortLabel: string; color: string }> = {
  wrong_state: { label: "Wrong State", shortLabel: "Wrong State", color: "bg-red-500/20 text-red-400 border-red-500/30" },
  wrong_type: { label: "Wrong Business Type", shortLabel: "Wrong Biz Type", color: "bg-orange-500/20 text-orange-400 border-orange-500/30" },
  duplicate: { label: "Duplicates", shortLabel: "Duplicate", color: "bg-yellow-500/20 text-yellow-400 border-yellow-500/30" },
  excluded_keyword: { label: "Excluded Keyword", shortLabel: "Excluded", color: "bg-purple-500/20 text-purple-400 border-purple-500/30" },
  facility_excluded: { label: "Facility Excluded", shortLabel: "Facility", color: "bg-pink-500/20 text-pink-400 border-pink-500/30" },
  keyword_rule: { label: "Keyword Rule", shortLabel: "Keyword Rule", color: "bg-blue-500/20 text-blue-400 border-blue-500/30" },
};

const US_STATES = [
  "AL","AK","AZ","AR","CA","CO","CT","DE","FL","GA","HI","ID","IL","IN","IA","KS","KY","LA","ME","MD",
  "MA","MI","MN","MS","MO","MT","NE","NV","NH","NJ","NM","NY","NC","ND","OH","OK","OR","PA","RI","SC",
  "SD","TN","TX","UT","VT","VA","WA","WV","WI","WY",
];

export default function MiroCleanPage() {
  const [selectedJobId, setSelectedJobId] = useState<string>("");
  const [cleanProgress, setCleanProgress] = useState(0);
  const [activeTab, setActiveTab] = useState<TabKey>("all");
  const [page, setPage] = useState(1);
  const limit = 500;
  const [sourceMode, setSourceMode] = useState<"job" | "csv">("job");
  const [csvFile, setCsvFile] = useState<File | null>(null);
  const [csvTargetState, setCsvTargetState] = useState("");
  const [csvSearchQuery, setCsvSearchQuery] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const spreadsheetRef = useRef<DataSpreadsheetHandle>(null);
  const [cleanOptions, setCleanOptions] = useState({
    wrongState: true,
    wrongType: true,
    duplicates: true,
    excludedKeywords: true,
    keywordRules: true,
  });
  const [customExcludedKeywords, setCustomExcludedKeywords] = useState("");
  const [selectedKeywordRuleId, setSelectedKeywordRuleId] = useState("");
  const [showSidebar, setShowSidebar] = useState(false);
  const [showAddColumnDialog, setShowAddColumnDialog] = useState(false);
  const [newColumnName, setNewColumnName] = useState("");
  const [customColumns, setCustomColumns] = useState<string[]>([]);
  const [leadScoreEnabled, setLeadScoreEnabled] = useState(false);
  const [dupGroups, setDupGroups] = useState<DuplicateGroup[]>([]);
  const [showDupPanel, setShowDupPanel] = useState(false);
  const { toast } = useToast();

  const invalidateAll = () => {
    queryClient.invalidateQueries({ queryKey: ["/api/miroclean/status", selectedJobId] });
    queryClient.invalidateQueries({ queryKey: ["/api/businesses/flagged", selectedJobId] });
    queryClient.invalidateQueries({ queryKey: ["/api/miroclean-table", selectedJobId] });
    queryClient.invalidateQueries({ queryKey: ["/api/jobs"] });
    queryClient.invalidateQueries({ queryKey: ["/api/dashboard/stats"] });
  };

  useWebSocket((data) => {
    if (data.type === "miroclean_progress") {
      setCleanProgress(data.progress);
    }
    if (data.type === "miroclean_complete") {
      invalidateAll();
    }
  });

  const { data: jobs } = useQuery<ScrapeJob[]>({ queryKey: ["/api/jobs"] });

  const { data: keywordRules } = useQuery<{ id: string; name: string }[]>({
    queryKey: ["/api/keyword-rules"],
  });

  const { data: cleanStatus, isLoading: statusLoading } = useQuery<{
    total: number;
    cleaned: number;
    uncleaned: number;
    job: ScrapeJob;
  }>({
    queryKey: ["/api/miroclean/status", selectedJobId],
    enabled: !!selectedJobId,
  });

  const { data: flaggedGroups } = useQuery<FlagGroup[]>({
    queryKey: ["/api/businesses/flagged", selectedJobId],
    enabled: !!selectedJobId,
  });

  const buildQueryParams = () => {
    const params = new URLSearchParams({
      jobId: selectedJobId,
      page: page.toString(),
      limit: limit.toString(),
      sortBy: "zipCode",
    });
    if (activeTab === "clean") {
      params.set("isDuplicate", "false");
      params.set("isCleaned", "true");
    } else if (activeTab === "flagged") {
      params.set("isDuplicate", "true");
    } else if (activeTab === "wrong_state" || activeTab === "wrong_type" || activeTab === "duplicate" || activeTab === "facility_excluded") {
      params.set("isDuplicate", "true");
      params.set("flagReason", activeTab);
    }
    return params;
  };

  const { data: tableData, isLoading: tableLoading } = useQuery<{ data: Business[]; total: number }>({
    queryKey: ["/api/miroclean-table", selectedJobId, activeTab, page],
    queryFn: async () => {
      const res = await fetch(`/api/businesses?${buildQueryParams().toString()}`, { credentials: "include" });
      if (!res.ok) throw new Error("Failed to fetch");
      return res.json();
    },
    enabled: !!selectedJobId,
  });

  const runCleanMutation = useMutation({
    mutationFn: async (jobId: string) => {
      setCleanProgress(0);
      const payload: any = { cleanOptions: { ...cleanOptions } };
      if (cleanOptions.excludedKeywords && customExcludedKeywords.trim()) {
        payload.cleanOptions.customExcludedKeywords = customExcludedKeywords.trim();
      }
      if (cleanOptions.keywordRules && selectedKeywordRuleId) {
        payload.cleanOptions.keywordRuleId = selectedKeywordRuleId;
      }
      const res = await apiRequest("POST", `/api/miroclean/run/${jobId}`, payload);
      return res.json();
    },
    onSuccess: (result) => {
      invalidateAll();
      setActiveTab("all");
      setPage(1);
      const parts = [`${result.totalProcessed} processed`];
      if (result.wrongStateRemoved > 0) parts.push(`${result.wrongStateRemoved} wrong state`);
      if (result.wrongTypeRemoved > 0) parts.push(`${result.wrongTypeRemoved} wrong type`);
      if (result.duplicatesFound > 0) parts.push(`${result.duplicatesFound} duplicates`);
      if (result.excludedByKeyword > 0) parts.push(`${result.excludedByKeyword} excluded`);
      if (result.facilityExcluded > 0) parts.push(`${result.facilityExcluded} facility-excluded`);
      if (result.keywordRuleFiltered > 0) parts.push(`${result.keywordRuleFiltered} keyword-filtered`);
      toast({ title: "MiroClean Complete", description: parts.join(", ") });
    },
    onError: (error: Error) => {
      toast({ title: "MiroClean failed", description: error.message, variant: "destructive" });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      await apiRequest("DELETE", `/api/businesses/${id}`);
    },
    onSuccess: () => {
      invalidateAll();
      toast({ title: "Lead deleted" });
    },
    onError: (err: Error) => toast({ title: "Delete failed", description: err.message, variant: "destructive" }),
  });

  const unflagMutation = useMutation({
    mutationFn: async (id: string) => {
      await apiRequest("PATCH", `/api/businesses/${id}/unflag`);
    },
    onSuccess: () => {
      invalidateAll();
      toast({ title: "Lead unflagged" });
    },
    onError: (err: Error) => toast({ title: "Unflag failed", description: err.message, variant: "destructive" }),
  });

  const bulkDeleteMutation = useMutation({
    mutationFn: async (reason: string) => {
      if (reason === "all_flagged") {
        const reasons = flaggedGroups?.map(g => g.reason) || [];
        for (const r of reasons) {
          await apiRequest("DELETE", `/api/businesses/flagged/${selectedJobId}/${r}`);
        }
      } else {
        await apiRequest("DELETE", `/api/businesses/flagged/${selectedJobId}/${reason}`);
      }
    },
    onSuccess: () => {
      invalidateAll();
      toast({ title: "Bulk delete complete" });
    },
    onError: (err: Error) => toast({ title: "Bulk delete failed", description: err.message, variant: "destructive" }),
  });

  const uploadCsvMutation = useMutation({
    mutationFn: async (file: File) => {
      const formData = new FormData();
      formData.append("file", file);
      if (csvTargetState) formData.append("targetState", csvTargetState);
      if (csvSearchQuery) formData.append("searchQuery", csvSearchQuery);
      formData.append("label", file.name);
      const res = await fetch("/api/miroclean/upload-csv", {
        method: "POST",
        body: formData,
        credentials: "include",
      });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.message || "Upload failed");
      }
      return res.json();
    },
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: ["/api/jobs"] });
      setSelectedJobId(result.jobId);
      setActiveTab("all");
      setPage(1);
      setCsvFile(null);
      setCsvTargetState("");
      setCsvSearchQuery("");
      if (fileInputRef.current) fileInputRef.current.value = "";
      toast({ title: "CSV Imported", description: `${result.imported} businesses imported successfully` });
    },
    onError: (err: Error) => toast({ title: "Upload failed", description: err.message, variant: "destructive" }),
  });

  const addColumnMutation = useMutation({
    mutationFn: async (columnName: string) => {
      const res = await apiRequest("POST", `/api/jobs/${selectedJobId}/custom-columns`, { columnName });
      return res.json();
    },
    onSuccess: (_data, columnName) => {
      setCustomColumns(prev => [...prev, columnName]);
      invalidateAll();
      setShowAddColumnDialog(false);
      setNewColumnName("");
      toast({ title: "Column added", description: `"${columnName}" column created` });
    },
    onError: (err: Error) => toast({ title: "Add column failed", description: err.message, variant: "destructive" }),
  });

  const deleteColumnMutation = useMutation({
    mutationFn: async (columnName: string) => {
      await apiRequest("DELETE", `/api/jobs/${selectedJobId}/custom-columns/${encodeURIComponent(columnName)}`);
    },
    onSuccess: (_data, columnName) => {
      setCustomColumns(prev => prev.filter(c => c !== columnName));
      invalidateAll();
      toast({ title: "Column removed" });
    },
    onError: (err: Error) => toast({ title: "Remove column failed", description: err.message, variant: "destructive" }),
  });

  const detectDupsMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", `/api/jobs/${selectedJobId}/detect-duplicates`);
      return res.json();
    },
    onSuccess: (result) => {
      setDupGroups(result.groups);
      setShowDupPanel(true);
      toast({ title: "Duplicates detected", description: `${result.totalGroups} groups with ${result.totalDuplicates} potential duplicates` });
    },
    onError: (err: Error) => toast({ title: "Detection failed", description: err.message, variant: "destructive" }),
  });

  const mergeGroupMutation = useMutation({
    mutationFn: async ({ keepId, deleteIds }: { keepId: string; deleteIds: string[] }) => {
      const res = await apiRequest("POST", `/api/jobs/${selectedJobId}/merge-duplicates`, { keepId, deleteIds });
      return res.json();
    },
    onSuccess: (result) => {
      invalidateAll();
      setDupGroups(prev => prev.filter(g => {
        const allIds = g.businesses.map(b => b.id);
        return !allIds.includes(result.merged.id);
      }));
      toast({ title: "Merged", description: `Merged ${result.deleted} duplicate(s) into one record` });
    },
    onError: (err: Error) => toast({ title: "Merge failed", description: err.message, variant: "destructive" }),
  });

  const validateEmailsMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", `/api/jobs/${selectedJobId}/validate-emails`);
      return res.json();
    },
    onSuccess: (result) => {
      if (!customColumns.includes("Email Status")) {
        setCustomColumns(prev => [...prev, "Email Status"]);
      }
      invalidateAll();
      toast({
        title: "Email validation complete",
        description: `${result.valid} valid, ${result.invalid} invalid, ${result.disposable} disposable, ${result.empty} empty`,
      });
    },
    onError: (err: Error) => toast({ title: "Validation failed", description: err.message, variant: "destructive" }),
  });

  const calcScoresMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", `/api/jobs/${selectedJobId}/calculate-scores`);
      return res.json();
    },
    onSuccess: (result) => {
      setLeadScoreEnabled(true);
      invalidateAll();
      toast({ title: "Scores calculated", description: `${result.updated} businesses scored` });
    },
    onError: (err: Error) => toast({ title: "Score calc failed", description: err.message, variant: "destructive" }),
  });

  useEffect(() => {
    if (tableData?.data && tableData.data.length > 0) {
      const allKeys = new Set<string>();
      for (const biz of tableData.data) {
        const cc = (biz.customColumns as Record<string, string | null>) || {};
        for (const k of Object.keys(cc)) allKeys.add(k);
      }
      if (allKeys.size > 0) {
        setCustomColumns(prev => {
          const merged = new Set([...prev, ...allKeys]);
          if (merged.size !== prev.length) return Array.from(merged);
          return prev;
        });
      }
    }
  }, [tableData]);

  const completedJobs = jobs?.filter(j => j.status === "completed" || j.totalBusinessesScraped > 0) || [];
  const totalFlagged = flaggedGroups?.reduce((sum, g) => sum + g.count, 0) || 0;
  const totalClean = cleanStatus?.cleaned || 0;
  const totalPages = tableData ? Math.ceil(tableData.total / limit) : 0;

  const getReasonCount = (reason: string) => {
    return flaggedGroups?.find(g => g.reason === reason)?.count || 0;
  };

  const tabs: { key: TabKey; label: string; count: number; icon?: any }[] = [
    { key: "all", label: "All", count: cleanStatus?.total || 0, icon: BarChart3 },
    { key: "clean", label: "Clean", count: totalClean, icon: CheckCircle },
    { key: "flagged", label: "Flagged", count: totalFlagged, icon: Ban },
    { key: "wrong_state", label: "Wrong State", count: getReasonCount("wrong_state"), icon: MapPinOff },
    { key: "wrong_type", label: "Wrong Biz Type", count: getReasonCount("wrong_type"), icon: Building2 },
    { key: "duplicate", label: "Duplicates", count: getReasonCount("duplicate"), icon: Users },
    { key: "facility_excluded", label: "Facility", count: getReasonCount("facility_excluded"), icon: Ban },
  ];

  const checkOptions = [
    { key: "wrongState" as const, label: "Wrong State", icon: MapPinOff },
    { key: "wrongType" as const, label: "Wrong Business Type", icon: Building2 },
    { key: "duplicates" as const, label: "Duplicates", icon: Users },
    { key: "excludedKeywords" as const, label: "Excluded Keywords", icon: Ban },
    { key: "keywordRules" as const, label: "Keyword Rule Filter", icon: Filter },
  ];

  const handleTabChange = (key: TabKey) => {
    setActiveTab(key);
    setPage(1);
  };

  const handleJobChange = (jobId: string) => {
    setSelectedJobId(jobId);
    setActiveTab("all");
    setPage(1);
    setCustomExcludedKeywords("");
    setSelectedKeywordRuleId("");
    setCustomColumns([]);
    setLeadScoreEnabled(false);
    setDupGroups([]);
    setShowDupPanel(false);
  };

  const fetchExportData = useCallback(async (): Promise<any[]> => {
    if (!selectedJobId) return [];
    const res = await apiRequest("GET", `/api/miroclean/export/${selectedJobId}`);
    const json = await res.json();
    return json.data || [];
  }, [selectedJobId]);

  const handleExportCsvFull = useCallback(async () => {
    try {
      const allData = await fetchExportData();
      if (allData.length === 0) {
        toast({ title: "No data to export", variant: "destructive" });
        return;
      }
      const exportHeaders = [
        "BUSINESS NAME", "PHONE NUMBER", "TOWN", "EMAIL", "DM NAME",
        "WEBSITE", "INSTAGRAM", "FACEBOOK", "LINKEDIN",
        "ZIP CODE TRACKING", "DATE OF LAST AUDIT", "NAME OF CURATOR",
      ];
      const csvLines = [exportHeaders.join(",")];
      for (const row of allData) {
        const cc = (row.customColumns as Record<string, string | null>) || {};
        const vals = [
          row.businessName || "", row.phone || "", row.city || "",
          row.email || "", row.contactName || "", row.website || "",
          row.instagram || "", row.facebook || "", row.linkedin || "",
          row.zipCode || "", cc.dateOfLastAudit || "", cc.nameOfCurator || "",
        ].map(v => {
          const s = String(v);
          return s.includes(",") || s.includes('"') || s.includes("\n")
            ? `"${s.replace(/"/g, '""')}"` : s;
        });
        csvLines.push(vals.join(","));
      }
      const blob = new Blob([csvLines.join("\n")], { type: "text/csv" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `miroclean-export-${selectedJobId.slice(0, 8)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      toast({ title: "CSV exported", description: `${allData.length} rows` });
    } catch (err: any) {
      toast({ title: "CSV export failed", description: err.message, variant: "destructive" });
    }
  }, [fetchExportData, selectedJobId, toast]);

  const handleExportExcel = useCallback(async () => {
    try {
      const allData = await fetchExportData();
      if (allData.length === 0) {
        toast({ title: "No data to export", variant: "destructive" });
        return;
      }
      const XLSX = await import("xlsx");
      const rows = allData.map((biz: any) => {
        const cc = (biz.customColumns as Record<string, string | null>) || {};
        return {
          "BUSINESS NAME": biz.businessName || "",
          "PHONE NUMBER": biz.phone || "",
          "TOWN": biz.city || "",
          "EMAIL": biz.email || "",
          "DM NAME": biz.contactName || "",
          "WEBSITE": biz.website || "",
          "INSTAGRAM": biz.instagram || "",
          "FACEBOOK": biz.facebook || "",
          "LINKEDIN": biz.linkedin || "",
          "ZIP CODE TRACKING": biz.zipCode || "",
          "DATE OF LAST AUDIT": cc.dateOfLastAudit || "",
          "NAME OF CURATOR": cc.nameOfCurator || "",
        };
      });
      const ws = XLSX.utils.json_to_sheet(rows);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, "Data");
      XLSX.writeFile(wb, `miroclean-export-${selectedJobId.slice(0, 8)}.xlsx`);
      toast({ title: "Excel exported", description: `${rows.length} rows` });
    } catch (err: any) {
      toast({ title: "Excel export failed", description: err.message, variant: "destructive" });
    }
  }, [fetchExportData, selectedJobId, toast]);

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <div className="px-6 pt-6 pb-2 shrink-0">
        <h1 className="text-2xl font-bold flex items-center gap-2" data-testid="text-miroclean-title">
          <Sparkles className="w-6 h-6 text-primary" />
          MiroClean
        </h1>
        <p className="text-muted-foreground">Clean, deduplicate, and review your scraped business data</p>
      </div>

      <div className="px-6 shrink-0 space-y-4">
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <Button
              variant={sourceMode === "job" ? "default" : "outline"}
              size="sm"
              onClick={() => setSourceMode("job")}
              data-testid="button-source-job"
            >
              <BarChart3 className="w-4 h-4 mr-1.5" />
              Select a Job
            </Button>
            <Button
              variant={sourceMode === "csv" ? "default" : "outline"}
              size="sm"
              onClick={() => setSourceMode("csv")}
              data-testid="button-source-csv"
            >
              <Upload className="w-4 h-4 mr-1.5" />
              Upload CSV
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {sourceMode === "job" ? (
            <Select value={selectedJobId} onValueChange={handleJobChange}>
              <SelectTrigger data-testid="select-job">
                <SelectValue placeholder="Choose a scrape job..." />
              </SelectTrigger>
              <SelectContent>
                {completedJobs.map((job) => (
                  <SelectItem key={job.id} value={job.id}>
                    {job.searchQuery}{job.targetState ? ` in ${job.targetState}` : ""} — {(job as any).zipCodesCount || job.totalZips || 0} ZIPs, {job.totalBusinessesScraped} businesses
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <div className="space-y-4">
              <div
                className="border-2 border-dashed rounded-lg p-6 text-center cursor-pointer hover:border-primary/50 transition-colors"
                onClick={() => fileInputRef.current?.click()}
                data-testid="dropzone-csv"
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".csv"
                  className="hidden"
                  onChange={(e) => setCsvFile(e.target.files?.[0] || null)}
                  data-testid="input-csv-file"
                />
                {csvFile ? (
                  <div className="flex items-center justify-center gap-2">
                    <FileSpreadsheet className="w-5 h-5 text-primary" />
                    <span className="font-medium">{csvFile.name}</span>
                    <Badge variant="secondary">{(csvFile.size / 1024).toFixed(1)} KB</Badge>
                  </div>
                ) : (
                  <div>
                    <Upload className="w-8 h-8 mx-auto mb-2 text-muted-foreground" />
                    <p className="text-sm text-muted-foreground">Click to select a CSV file</p>
                    <p className="text-xs text-muted-foreground mt-1">Columns: Business Name, Phone Number, Town, ZIP Code, Email, etc.</p>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <Label htmlFor="csv-search-query" className="text-sm">Label / Business Type</Label>
                  <Input
                    id="csv-search-query"
                    placeholder="e.g. Restaurants"
                    value={csvSearchQuery}
                    onChange={(e) => setCsvSearchQuery(e.target.value)}
                    data-testid="input-csv-search-query"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="csv-target-state" className="text-sm">Target State (for state filter)</Label>
                  <Select value={csvTargetState} onValueChange={setCsvTargetState}>
                    <SelectTrigger data-testid="select-csv-target-state">
                      <SelectValue placeholder="Optional..." />
                    </SelectTrigger>
                    <SelectContent>
                      {US_STATES.map((st) => (
                        <SelectItem key={st} value={st}>{st}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <Button
                onClick={() => csvFile && uploadCsvMutation.mutate(csvFile)}
                disabled={!csvFile || uploadCsvMutation.isPending}
                data-testid="button-upload-csv"
              >
                {uploadCsvMutation.isPending ? (
                  <>
                    <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                    Importing...
                  </>
                ) : (
                  <>
                    <Upload className="w-4 h-4 mr-2" />
                    Upload &amp; Import
                  </>
                )}
              </Button>
            </div>
          )}

          {selectedJobId && (
            <>
              <div className="space-y-3">
                <p className="text-sm font-medium">Check for:</p>
                <div className="flex flex-wrap gap-4">
                  {checkOptions.map((opt) => (
                    <label
                      key={opt.key}
                      className="flex items-center gap-2 cursor-pointer"
                      data-testid={`checkbox-${opt.key}`}
                    >
                      <Checkbox
                        checked={cleanOptions[opt.key]}
                        onCheckedChange={(checked) =>
                          setCleanOptions((prev) => ({ ...prev, [opt.key]: !!checked }))
                        }
                      />
                      <opt.icon className="w-3.5 h-3.5 text-muted-foreground" />
                      <span className="text-sm">{opt.label}</span>
                    </label>
                  ))}
                </div>

                {cleanOptions.excludedKeywords && (
                  <div className="pl-6 space-y-1">
                    <Label htmlFor="custom-excluded-keywords" className="text-xs text-muted-foreground">
                      Custom keywords to exclude (comma-separated)
                    </Label>
                    <Input
                      id="custom-excluded-keywords"
                      placeholder="e.g. daycare, laundromat, gas station"
                      value={customExcludedKeywords}
                      onChange={(e) => setCustomExcludedKeywords(e.target.value)}
                      className="max-w-lg"
                      data-testid="input-custom-excluded-keywords"
                    />
                  </div>
                )}

                {cleanOptions.keywordRules && (
                  <div className="pl-6 space-y-1">
                    <Label htmlFor="keyword-rule-select" className="text-xs text-muted-foreground">
                      Select a keyword rule to apply
                    </Label>
                    <Select value={selectedKeywordRuleId} onValueChange={setSelectedKeywordRuleId}>
                      <SelectTrigger className="max-w-lg" data-testid="select-keyword-rule">
                        <SelectValue placeholder="Choose a keyword rule..." />
                      </SelectTrigger>
                      <SelectContent>
                        {keywordRules?.map((rule) => (
                          <SelectItem key={rule.id} value={rule.id}>{rule.name}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}
              </div>

              <div className="flex items-center gap-3">
                <Button
                  onClick={() => runCleanMutation.mutate(selectedJobId)}
                  disabled={runCleanMutation.isPending}
                  data-testid="button-run-miroclean"
                >
                  {runCleanMutation.isPending ? (
                    <>
                      <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                      Cleaning... {cleanProgress}%
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-4 h-4 mr-2" />
                      Run MiroClean
                    </>
                  )}
                </Button>
              </div>

              {runCleanMutation.isPending && (
                <Progress value={cleanProgress} className="h-2" data-testid="progress-miroclean" />
              )}
            </>
          )}
        </CardContent>
      </Card>
      </div>

      {selectedJobId && statusLoading && (
        <div className="px-6 shrink-0"><Card><CardContent className="p-6"><Skeleton className="h-24 w-full" /></CardContent></Card></div>
      )}

      {selectedJobId && cleanStatus && (
        <div className="flex flex-col flex-1 min-h-0 px-6 pb-3 space-y-3 overflow-hidden">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 shrink-0">
            <Card>
              <CardContent className="p-5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-sm text-muted-foreground">Total Rows</p>
                    <p className="text-2xl font-bold mt-1" data-testid="text-total-businesses">{cleanStatus.total}</p>
                  </div>
                  <BarChart3 className="w-8 h-8 text-blue-400 opacity-60" />
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-sm text-muted-foreground">Clean</p>
                    <p className="text-2xl font-bold mt-1 text-green-400" data-testid="text-cleaned">{totalClean}</p>
                  </div>
                  <CheckCircle className="w-8 h-8 text-green-400 opacity-60" />
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-sm text-muted-foreground">Flagged</p>
                    <p className="text-2xl font-bold mt-1 text-red-400" data-testid="text-flagged">{totalFlagged}</p>
                  </div>
                  <Ban className="w-8 h-8 text-red-400 opacity-60" />
                </div>
              </CardContent>
            </Card>
          </div>

          <div className="flex flex-wrap gap-2 shrink-0" data-testid="filter-tabs">
            {tabs.map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.key;
              return (
                <button
                  key={tab.key}
                  onClick={() => handleTabChange(tab.key)}
                  className={`flex items-center gap-2 px-3 py-1.5 rounded-full text-sm font-medium transition-colors border ${
                    isActive
                      ? "bg-primary text-primary-foreground border-primary"
                      : "bg-muted/40 text-muted-foreground border-border hover:bg-muted/80"
                  }`}
                  data-testid={`tab-${tab.key}`}
                >
                  {Icon && <Icon className="w-3.5 h-3.5" />}
                  {tab.label}
                  <span className={`ml-1 text-xs px-1.5 py-0.5 rounded-full ${
                    isActive ? "bg-primary-foreground/20" : "bg-muted"
                  }`}>
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>

          {totalFlagged > 0 && (
            <div className="flex flex-wrap gap-2" data-testid="bulk-actions">
              {flaggedGroups?.filter(g => g.count > 0).map((group) => {
                const meta = FLAG_META[group.reason];
                if (!meta) return null;
                return (
                  <AlertDialog key={group.reason}>
                    <AlertDialogTrigger asChild>
                      <Button
                        size="sm"
                        variant="outline"
                        className="text-destructive border-destructive/30 hover:bg-destructive/10"
                        disabled={bulkDeleteMutation.isPending}
                        data-testid={`button-bulk-delete-${group.reason}`}
                      >
                        <Trash2 className="w-3.5 h-3.5 mr-1.5" />
                        Delete All {meta.shortLabel} ({group.count})
                      </Button>
                    </AlertDialogTrigger>
                    <AlertDialogContent>
                      <AlertDialogHeader>
                        <AlertDialogTitle>Delete {group.count} {meta.label} records?</AlertDialogTitle>
                        <AlertDialogDescription>
                          This will permanently delete {group.count} business record{group.count !== 1 ? "s" : ""} flagged as "{meta.label}". This action cannot be undone.
                        </AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel>Cancel</AlertDialogCancel>
                        <AlertDialogAction
                          className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                          onClick={() => bulkDeleteMutation.mutate(group.reason)}
                        >
                          Delete {group.count} Records
                        </AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                );
              })}

              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button
                    size="sm"
                    variant="destructive"
                    disabled={bulkDeleteMutation.isPending}
                    data-testid="button-bulk-delete-all-flagged"
                  >
                    <Trash2 className="w-3.5 h-3.5 mr-1.5" />
                    Delete All Flagged ({totalFlagged})
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Delete all {totalFlagged} flagged records?</AlertDialogTitle>
                    <AlertDialogDescription>
                      This will permanently delete every flagged business record for this job. This action cannot be undone.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Cancel</AlertDialogCancel>
                    <AlertDialogAction
                      className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                      onClick={() => bulkDeleteMutation.mutate("all_flagged")}
                    >
                      Delete All {totalFlagged} Records
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 border-b border-border pb-3 shrink-0" data-testid="spreadsheet-toolbar">
            <Button size="sm" variant="outline" onClick={() => spreadsheetRef.current?.addRow()} data-testid="button-add-row">
              <Plus className="w-3.5 h-3.5 mr-1.5" /> Add Row
            </Button>
            <Button size="sm" variant="outline" onClick={() => setShowAddColumnDialog(true)} data-testid="button-add-column">
              <Columns className="w-3.5 h-3.5 mr-1.5" /> Add Column
            </Button>
            <Button size="sm" variant="outline" onClick={() => spreadsheetRef.current?.deleteSelected()} data-testid="button-delete-selected">
              <Trash2 className="w-3.5 h-3.5 mr-1.5" /> Delete Selected
            </Button>
            <Button size="sm" variant="outline" onClick={() => spreadsheetRef.current?.undo()} data-testid="button-undo">
              <Undo2 className="w-3.5 h-3.5 mr-1.5" /> Undo
            </Button>

            <div className="w-px h-6 bg-border mx-1" />

            <Button size="sm" variant="outline" onClick={handleExportCsvFull} data-testid="button-export-csv">
              <Download className="w-3.5 h-3.5 mr-1.5" /> CSV
            </Button>
            <Button size="sm" variant="outline" onClick={handleExportExcel} data-testid="button-export-excel">
              <FileDown className="w-3.5 h-3.5 mr-1.5" /> Excel
            </Button>

            <div className="w-px h-6 bg-border mx-1" />

            <Button
              size="sm"
              variant={showSidebar ? "default" : "outline"}
              onClick={() => setShowSidebar(!showSidebar)}
              data-testid="button-toggle-sidebar"
            >
              {showSidebar ? <PanelRightClose className="w-3.5 h-3.5 mr-1.5" /> : <PanelRightOpen className="w-3.5 h-3.5 mr-1.5" />}
              AI Tools
            </Button>

            <div className="ml-auto flex items-center gap-2">
              <p className="text-xs text-muted-foreground">{tableData?.total || 0} total</p>
              <Button size="sm" variant="ghost" disabled={page <= 1} onClick={() => setPage(p => p - 1)} data-testid="button-prev-page">
                <ChevronLeft className="w-4 h-4" />
              </Button>
              <span className="text-xs">{page} / {totalPages || 1}</span>
              <Button size="sm" variant="ghost" disabled={page >= totalPages} onClick={() => setPage(p => p + 1)} data-testid="button-next-page">
                <ChevronRight className="w-4 h-4" />
              </Button>
            </div>
          </div>

          <div className="flex gap-4 flex-1 min-h-0">
            <div className={`flex-1 min-w-0 min-h-0 flex flex-col ${showSidebar ? "" : "w-full"}`}>
              {tableLoading ? (
                <Card>
                  <CardContent className="p-6 space-y-2">
                    {Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="h-10 w-full" />)}
                  </CardContent>
                </Card>
              ) : tableData && tableData.data.length > 0 ? (
                <div className="flex-1 min-h-0">
                <DataSpreadsheet
                  ref={spreadsheetRef}
                  jobId={selectedJobId}
                  data={tableData.data}
                  customColumns={customColumns}
                  onDataChange={invalidateAll}
                  leadScoreEnabled={leadScoreEnabled}
                />
                </div>
              ) : tableData && tableData.data.length === 0 ? (
                <Card>
                  <CardContent className="p-8 text-center">
                    <p className="text-muted-foreground">No records found for this filter</p>
                  </CardContent>
                </Card>
              ) : null}

              {showDupPanel && dupGroups.length > 0 && (
                <Card className="mt-4">
                  <CardHeader className="pb-2">
                    <div className="flex items-center justify-between">
                      <CardTitle className="text-base flex items-center gap-2">
                        <Search className="w-4 h-4" />
                        Duplicate Groups ({dupGroups.length})
                      </CardTitle>
                      <Button size="sm" variant="ghost" onClick={() => setShowDupPanel(false)} data-testid="button-close-dup-panel">
                        <X className="w-4 h-4" />
                      </Button>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-4 max-h-[200px] overflow-y-auto">
                    {dupGroups.map((group) => (
                      <div key={group.groupId} className="border rounded-lg p-3 space-y-2" data-testid={`dup-group-${group.groupId}`}>
                        <div className="flex items-center justify-between">
                          <Badge variant="outline" className="text-xs">Group {group.groupId + 1} — {group.businesses.length} records</Badge>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={mergeGroupMutation.isPending}
                            onClick={() => {
                              const best = group.businesses.reduce((a, b) => {
                                const scoreA = [a.phone, a.email, a.website, a.instagram, a.facebook].filter(Boolean).length;
                                const scoreB = [b.phone, b.email, b.website, b.instagram, b.facebook].filter(Boolean).length;
                                return scoreB > scoreA ? b : a;
                              });
                              const deleteIds = group.businesses.filter(b => b.id !== best.id).map(b => b.id);
                              mergeGroupMutation.mutate({ keepId: best.id, deleteIds });
                            }}
                            data-testid={`button-merge-group-${group.groupId}`}
                          >
                            <Merge className="w-3.5 h-3.5 mr-1.5" />
                            Merge (Keep Best)
                          </Button>
                        </div>
                        {group.businesses.map((biz) => (
                          <div key={biz.id} className="flex items-center justify-between text-xs bg-muted/30 rounded px-2 py-1.5" data-testid={`dup-row-${biz.id}`}>
                            <div className="flex gap-4 min-w-0">
                              <span className="font-medium truncate max-w-[150px]">{biz.businessName}</span>
                              <span className="text-muted-foreground">{biz.phone || "—"}</span>
                              <span className="text-muted-foreground truncate max-w-[120px]">{biz.email || "—"}</span>
                              <span className="text-muted-foreground truncate max-w-[100px]">{biz.city || "—"}</span>
                            </div>
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-6 w-6 p-0 text-muted-foreground hover:text-destructive"
                              onClick={() => deleteMutation.mutate(biz.id)}
                              data-testid={`button-delete-dup-${biz.id}`}
                            >
                              <Trash2 className="w-3 h-3" />
                            </Button>
                          </div>
                        ))}
                      </div>
                    ))}
                  </CardContent>
                </Card>
              )}
            </div>

            {showSidebar && (
              <div className="w-64 shrink-0 space-y-3" data-testid="ai-tools-sidebar">
                <Card>
                  <CardHeader className="pb-2">
                    <CardTitle className="text-sm flex items-center gap-2">
                      <Sparkles className="w-4 h-4 text-primary" />
                      AI Tools
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-2">
                    <Button
                      size="sm"
                      variant="outline"
                      className="w-full justify-start"
                      onClick={() => runCleanMutation.mutate(selectedJobId)}
                      disabled={runCleanMutation.isPending}
                      data-testid="button-sidebar-clean"
                    >
                      {runCleanMutation.isPending ? <Loader2 className="w-3.5 h-3.5 mr-2 animate-spin" /> : <Sparkles className="w-3.5 h-3.5 mr-2" />}
                      Clean Data
                    </Button>

                    <Button
                      size="sm"
                      variant="outline"
                      className="w-full justify-start"
                      onClick={() => detectDupsMutation.mutate()}
                      disabled={detectDupsMutation.isPending}
                      data-testid="button-sidebar-detect-dups"
                    >
                      {detectDupsMutation.isPending ? <Loader2 className="w-3.5 h-3.5 mr-2 animate-spin" /> : <Search className="w-3.5 h-3.5 mr-2" />}
                      Detect Duplicates
                    </Button>

                    <Button
                      size="sm"
                      variant="outline"
                      className="w-full justify-start"
                      onClick={() => validateEmailsMutation.mutate()}
                      disabled={validateEmailsMutation.isPending}
                      data-testid="button-sidebar-validate-emails"
                    >
                      {validateEmailsMutation.isPending ? <Loader2 className="w-3.5 h-3.5 mr-2 animate-spin" /> : <Mail className="w-3.5 h-3.5 mr-2" />}
                      Validate Emails
                    </Button>

                    <Button
                      size="sm"
                      variant="outline"
                      className="w-full justify-start"
                      onClick={() => calcScoresMutation.mutate()}
                      disabled={calcScoresMutation.isPending}
                      data-testid="button-sidebar-calc-scores"
                    >
                      {calcScoresMutation.isPending ? <Loader2 className="w-3.5 h-3.5 mr-2 animate-spin" /> : <Star className="w-3.5 h-3.5 mr-2" />}
                      Calculate Lead Scores
                    </Button>

                    {customColumns.length > 0 && (
                      <div className="pt-2 border-t space-y-1">
                        <p className="text-xs text-muted-foreground font-medium">Custom Columns</p>
                        {customColumns.map(col => (
                          <div key={col} className="flex items-center justify-between text-xs bg-muted/30 rounded px-2 py-1">
                            <span>{col}</span>
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-5 w-5 p-0 text-muted-foreground hover:text-destructive"
                              onClick={() => deleteColumnMutation.mutate(col)}
                              data-testid={`button-delete-col-${col}`}
                            >
                              <X className="w-3 h-3" />
                            </Button>
                          </div>
                        ))}
                      </div>
                    )}

                    {leadScoreEnabled && (
                      <div className="pt-2 border-t">
                        <div className="flex items-center gap-2 text-xs text-green-400">
                          <Star className="w-3 h-3" />
                          Lead scores active
                        </div>
                      </div>
                    )}
                  </CardContent>
                </Card>
              </div>
            )}
          </div>
        </div>
      )}

      <Dialog open={showAddColumnDialog} onOpenChange={setShowAddColumnDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add Custom Column</DialogTitle>
            <DialogDescription>Add a new column to the spreadsheet for this job.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <Label htmlFor="new-col-name">Column Name</Label>
            <Input
              id="new-col-name"
              placeholder="e.g. Notes, Priority, Follow-up Date"
              value={newColumnName}
              onChange={(e) => setNewColumnName(e.target.value)}
              data-testid="input-new-column-name"
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowAddColumnDialog(false)}>Cancel</Button>
            <Button
              onClick={() => newColumnName.trim() && addColumnMutation.mutate(newColumnName.trim())}
              disabled={!newColumnName.trim() || addColumnMutation.isPending}
              data-testid="button-confirm-add-column"
            >
              {addColumnMutation.isPending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Plus className="w-4 h-4 mr-2" />}
              Add Column
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}