import { useState, useCallback, useRef, useEffect } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { useWebSocket } from "@/hooks/use-websocket";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { Plus, Trash2, Download, MapPin, Loader2, Eye, EyeOff, Sparkles, ChevronLeft, ChevronRight, Pause, Play, Ban, Gauge, AlertTriangle, ChevronDown, ChevronUp, Activity, Filter, Hash, Upload, FileSpreadsheet, RotateCcw } from "lucide-react";
import type { ScrapeJob, Business, KeywordRule, ZipCode } from "@shared/schema";

type LiteJob = ScrapeJob & {
  zipCodesCount?: number;
  completedZipsCount?: number;
  failedZipsCount?: number;
  noResultZipsCount?: number;
};

function StatusBadge({ status }: { status: string }) {
  const variants: Record<string, "default" | "secondary" | "destructive" | "outline"> = {
    completed: "default",
    processing: "secondary",
    paused: "outline",
    failed: "destructive",
    pending: "outline",
  };
  return <Badge variant={variants[status] || "outline"} data-testid={`badge-status-${status}`}>{status}</Badge>;
}

import { EditableCell } from "@/components/editable-cell";

function FailedZipsSection({ job }: { job: LiteJob }) {
  const [expanded, setExpanded] = useState(false);
  const { toast } = useToast();
  const failedCount = (job as any).failedZipsCount as number || 0;

  const { data: fullJob } = useQuery<ScrapeJob>({
    queryKey: ["/api/jobs", job.id],
    enabled: expanded && failedCount > 0,
  });

  const failedZips = fullJob?.failedZips || [];

  const retryMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", `/api/jobs/${job.id}/retry-failed`);
      return res.json();
    },
    onSuccess: (result: any) => {
      queryClient.invalidateQueries({ queryKey: ["/api/jobs"] });
      queryClient.invalidateQueries({ queryKey: ["/api/jobs", job.id] });
      toast({ title: "Retrying failed ZIPs", description: `${result.retriedCount} ZIP${result.retriedCount !== 1 ? "s" : ""} queued for re-scraping` });
    },
    onError: (err: Error) => toast({ title: "Retry failed", description: err.message, variant: "destructive" }),
  });

  if (failedCount === 0) return null;

  const canRetry = job.status !== "processing" && job.provider !== "csv_import";

  const downloadFailedZips = () => {
    if (failedZips.length === 0) return;
    const blob = new Blob([failedZips.join("\n")], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    const jobLabel = `${job.searchQuery}${job.targetState ? `-in-${job.targetState}` : ""}`.replace(/[^a-zA-Z0-9-]/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
    a.download = `failed-zips-${jobLabel || job.id.slice(0, 8)}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="mt-2">
      <div className="flex items-center gap-2 flex-wrap">
        <button
          className="flex items-center gap-1.5 text-xs text-destructive hover:text-destructive/80"
          onClick={() => setExpanded(!expanded)}
          data-testid={`button-toggle-failed-${job.id}`}
        >
          <AlertTriangle className="w-3.5 h-3.5" />
          {failedCount} failed ZIP{failedCount !== 1 ? "s" : ""}
          {expanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
        </button>
        {canRetry && (
          <Button
            size="sm"
            variant="outline"
            className="h-6 text-xs"
            onClick={() => retryMutation.mutate()}
            disabled={retryMutation.isPending}
            data-testid={`button-retry-failed-${job.id}`}
          >
            {retryMutation.isPending ? (
              <Loader2 className="w-3 h-3 mr-1 animate-spin" />
            ) : (
              <RotateCcw className="w-3 h-3 mr-1" />
            )}
            Retry failed ZIPs
          </Button>
        )}
      </div>
      {expanded && (
        <div className="mt-2 p-3 bg-destructive/5 rounded-md border border-destructive/20">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-medium text-destructive">Failed ZIPs</span>
            <Button size="sm" variant="ghost" className="h-6 text-xs" onClick={downloadFailedZips} disabled={failedZips.length === 0} data-testid={`button-download-failed-${job.id}`}>
              <Download className="w-3 h-3 mr-1" />Download
            </Button>
          </div>
          {failedZips.length === 0 ? (
            <span className="text-xs text-muted-foreground">Loading...</span>
          ) : (
            <div className="flex flex-wrap gap-1">
              {failedZips.slice(0, 50).map((zip) => (
                <Badge key={zip} variant="destructive" className="text-xs">{zip}</Badge>
              ))}
              {failedZips.length > 50 && (
                <span className="text-xs text-muted-foreground">+{failedZips.length - 50} more</span>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function NoResultZipsSection({ job }: { job: LiteJob }) {
  const [expanded, setExpanded] = useState(false);
  const noResultCount = (job as any).noResultZipsCount as number || 0;

  const { data: fullJob } = useQuery<ScrapeJob>({
    queryKey: ["/api/jobs", job.id],
    enabled: expanded && noResultCount > 0,
  });

  const noResultZips = fullJob?.noResultZips || [];

  if (noResultCount === 0) return null;

  return (
    <div className="mt-2">
      <button
        className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
        onClick={() => setExpanded(!expanded)}
        data-testid={`button-toggle-noresult-${job.id}`}
      >
        <MapPin className="w-3.5 h-3.5" />
        {noResultCount} ZIP{noResultCount !== 1 ? "s" : ""} without targeted data
        {expanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
      </button>
      {expanded && (
        <div className="mt-2 p-3 bg-muted/30 rounded-md border border-border">
          <span className="text-xs font-medium text-muted-foreground block mb-2">No matching businesses found in these ZIPs</span>
          {noResultZips.length === 0 ? (
            <span className="text-xs text-muted-foreground">Loading...</span>
          ) : (
            <div className="flex flex-wrap gap-1">
              {noResultZips.slice(0, 50).map((zip) => (
                <Badge key={zip} variant="outline" className="text-xs">{zip}</Badge>
              ))}
              {noResultZips.length > 50 && (
                <span className="text-xs text-muted-foreground">+{noResultZips.length - 50} more</span>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function RejectionSummary({ job }: { job: LiteJob }) {
  const { data: fullJob } = useQuery<ScrapeJob & { rejectionCount?: number }>({
    queryKey: ["/api/jobs", job.id],
    enabled: job.status === "completed" || job.status === "paused",
  });

  const rejectionCount = (fullJob as any)?.rejectionCount ?? 0;
  if (rejectionCount === 0) return null;

  return (
    <div className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground" data-testid={`text-rejections-${job.id}`}>
      <Filter className="w-3 h-3" />
      <span>{rejectionCount} result{rejectionCount !== 1 ? "s" : ""} filtered out</span>
    </div>
  );
}

function JobControls({ job }: { job: LiteJob }) {
  const { toast } = useToast();

  const pauseMutation = useMutation({
    mutationFn: async () => {
      await apiRequest("POST", `/api/jobs/${job.id}/pause`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/jobs"] });
      toast({ title: "Job pausing..." });
    },
    onError: (err: Error) => toast({ title: "Pause failed", description: err.message, variant: "destructive" }),
  });

  const resumeMutation = useMutation({
    mutationFn: async () => {
      await apiRequest("POST", `/api/jobs/${job.id}/resume`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/jobs"] });
      toast({ title: "Job resumed" });
    },
    onError: (err: Error) => toast({ title: "Resume failed", description: err.message, variant: "destructive" }),
  });

  const cancelMutation = useMutation({
    mutationFn: async () => {
      await apiRequest("POST", `/api/jobs/${job.id}/cancel`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/jobs"] });
      toast({ title: "Job cancelled" });
    },
    onError: (err: Error) => toast({ title: "Cancel failed", description: err.message, variant: "destructive" }),
  });

  if ((job as any).provider === "csv_import") return null;

  if (job.status === "processing") {
    return (
      <div className="flex gap-1">
        <Button size="sm" variant="outline" onClick={() => pauseMutation.mutate()} disabled={pauseMutation.isPending} data-testid={`button-pause-${job.id}`}>
          <Pause className="w-3.5 h-3.5 mr-1" />Pause
        </Button>
        <Button size="sm" variant="destructive" onClick={() => cancelMutation.mutate()} disabled={cancelMutation.isPending} data-testid={`button-cancel-${job.id}`}>
          <Ban className="w-3.5 h-3.5 mr-1" />Cancel
        </Button>
      </div>
    );
  }

  if (job.status === "paused") {
    return (
      <div className="flex gap-1">
        <Button size="sm" variant="default" onClick={() => resumeMutation.mutate()} disabled={resumeMutation.isPending} data-testid={`button-resume-${job.id}`}>
          <Play className="w-3.5 h-3.5 mr-1" />Resume
        </Button>
        <Button size="sm" variant="destructive" onClick={() => cancelMutation.mutate()} disabled={cancelMutation.isPending} data-testid={`button-cancel-${job.id}`}>
          <Ban className="w-3.5 h-3.5 mr-1" />Cancel
        </Button>
      </div>
    );
  }

  return null;
}

function JobProgressInfo({ job }: { job: LiteJob }) {
  const completedCount = job.completedZipsCount ?? ((job as any).completedZips as string[] | null)?.length ?? 0;
  const failedCount = job.failedZipsCount ?? ((job as any).failedZips as string[] | null)?.length ?? 0;
  const noResultCount = job.noResultZipsCount ?? ((job as any).noResultZips as string[] | null)?.length ?? 0;
  const totalZips = job.totalZips || job.zipCodesCount || 0;
  const withDataCount = Math.max(0, completedCount - noResultCount);
  const remainingCount = Math.max(0, totalZips - completedCount - failedCount);
  const rate = (job as any).zipsPerMinute as number | null;

  if (job.status !== "processing" && job.status !== "paused") {
    if (job.status === "completed") {
      return (
        <div className="space-y-1 mt-1">
          {(failedCount > 0 || noResultCount > 0) && (
            <div className="flex items-center gap-3 text-xs text-muted-foreground flex-wrap">
              {withDataCount > 0 && <span className="text-green-600">{withDataCount} with data</span>}
              {noResultCount > 0 && <span className="text-muted-foreground">{noResultCount} without targeted data</span>}
              {failedCount > 0 && <span className="text-destructive">{failedCount} failed</span>}
            </div>
          )}
          <RejectionSummary job={job} />
          <NoResultZipsSection job={job} />
          <FailedZipsSection job={job} />
        </div>
      );
    }
    return null;
  }

  const progress = totalZips > 0 ? Math.round(((completedCount + failedCount) / totalZips) * 100) : 0;

  return (
    <div className="space-y-2 mt-1">
      <div className="relative">
        <Progress value={progress} className="h-2.5" data-testid={`progress-job-${job.id}`} />
      </div>
      <div className="flex items-center gap-3 text-xs text-muted-foreground flex-wrap">
        <span>{completedCount + failedCount}/{totalZips} ZIPs ({progress}%)</span>
        {withDataCount > 0 && <span className="text-green-600">{withDataCount} with data</span>}
        {noResultCount > 0 && <span>{noResultCount} no results</span>}
        {failedCount > 0 && <span className="text-destructive">{failedCount} failed</span>}
        {remainingCount > 0 && <span>{remainingCount} remaining</span>}
        {rate != null && rate > 0 && (
          <span className="flex items-center gap-1">
            <Gauge className="w-3 h-3" />{rate.toFixed(1)} ZIPs/min
          </span>
        )}
      </div>
      <NoResultZipsSection job={job} />
      <FailedZipsSection job={job} />
    </div>
  );
}

function JobDataSheet({ job }: { job: ScrapeJob }) {
  const [page, setPage] = useState(1);
  const limit = 200;
  const { toast } = useToast();
  const [cleaningProgress, setCleaningProgress] = useState<number | null>(null);

  useWebSocket((data) => {
    if (data.jobId === job.id && data.type === "miroclean_progress") {
      setCleaningProgress(data.progress);
    }
    if (data.jobId === job.id && data.type === "miroclean_complete") {
      setCleaningProgress(null);
      queryClient.invalidateQueries({ queryKey: ["/api/businesses", job.id] });
      queryClient.invalidateQueries({ queryKey: ["/api/jobs"] });
    }
  });

  const queryParams = new URLSearchParams({
    jobId: job.id,
    isDuplicate: "false",
    page: page.toString(),
    limit: limit.toString(),
  });

  const { data, isLoading, error } = useQuery<{ data: Business[]; total: number }>({
    queryKey: ["/api/businesses", job.id, page],
    queryFn: async () => {
      const res = await fetch(`/api/businesses?${queryParams.toString()}`, { credentials: "include" });
      if (!res.ok) throw new Error("Failed to fetch");
      return res.json();
    },
  });

  const cleanMutation = useMutation({
    mutationFn: async () => {
      setCleaningProgress(0);
      const res = await apiRequest("POST", `/api/miroclean/run/${job.id}`);
      return res.json();
    },
    onSuccess: (result: any) => {
      setCleaningProgress(null);
      queryClient.invalidateQueries({ queryKey: ["/api/businesses", job.id] });
      queryClient.invalidateQueries({ queryKey: ["/api/jobs"] });
      const parts = [`${result.totalProcessed} processed`];
      if (result.wrongTypeRemoved > 0) parts.push(`${result.wrongTypeRemoved} wrong type`);
      if (result.wrongStateRemoved > 0) parts.push(`${result.wrongStateRemoved} wrong state`);
      if (result.excludedByKeyword > 0) parts.push(`${result.excludedByKeyword} excluded`);
      if (result.keywordRuleFiltered > 0) parts.push(`${result.keywordRuleFiltered} keyword-filtered`);
      if (result.duplicatesFound > 0) parts.push(`${result.duplicatesFound} duplicates`);
      toast({
        title: "MiroClean Complete",
        description: parts.join(", "),
      });
    },
    onError: (err: Error) => {
      setCleaningProgress(null);
      toast({ title: "MiroClean failed", description: err.message, variant: "destructive" });
    },
  });

  const deleteBusinessMutation = useMutation({
    mutationFn: async (id: string) => {
      await apiRequest("DELETE", `/api/businesses/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/businesses", job.id] });
      queryClient.invalidateQueries({ queryKey: ["/api/jobs"] });
      toast({ title: "Lead deleted" });
    },
    onError: (err: Error) => toast({ title: "Delete failed", description: err.message, variant: "destructive" }),
  });

  const invalidateData = useCallback(() => {
    queryClient.invalidateQueries({ queryKey: ["/api/businesses", job.id] });
  }, [job.id]);

  const totalPages = data ? Math.ceil(data.total / limit) : 0;

  const editableFields = [
    { key: "businessName", label: "BUSINESS NAME" },
    { key: "phone", label: "PHONE NUMBER" },
    { key: "city", label: "TOWN" },
    { key: "zipCode", label: "ZIP CODE" },
    { key: "email", label: "EMAIL" },
    { key: "contactName", label: "DM NAME" },
    { key: "website", label: "WEBSITE" },
    { key: "instagram", label: "INSTAGRAM" },
    { key: "facebook", label: "FACEBOOK" },
    { key: "linkedin", label: "LINKEDIN" },
  ];

  return (
    <div className="border-t border-border">
      <div className="flex items-center justify-between gap-3 p-4 bg-muted/30 flex-wrap">
        <span className="text-sm font-medium" data-testid={`text-sheet-count-${job.id}`}>
          {data?.total ?? "..."} businesses
        </span>
        <div className="flex gap-2 flex-wrap">
          <Button
            size="sm"
            variant="outline"
            onClick={() => cleanMutation.mutate()}
            disabled={cleanMutation.isPending || cleaningProgress !== null}
            data-testid={`button-miroclean-${job.id}`}
          >
            {(cleanMutation.isPending || cleaningProgress !== null) ? (
              <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
            ) : (
              <Sparkles className="w-3.5 h-3.5 mr-1.5" />
            )}
            Run MiroClean
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => window.open(`/api/export/${job.id}/csv`, "_blank")}
            data-testid={`button-export-sheet-${job.id}`}
          >
            <Download className="w-3.5 h-3.5 mr-1.5" />Export CSV
          </Button>
        </div>
      </div>

      {cleaningProgress !== null && (
        <div className="px-4 pb-3">
          <Progress value={cleaningProgress} className="h-2" />
          <p className="text-xs text-muted-foreground mt-1">Cleaning... {cleaningProgress}%</p>
        </div>
      )}

      {isLoading ? (
        <div className="p-6 space-y-2">
          {Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-10 w-full" />)}
        </div>
      ) : error ? (
        <div className="p-8 text-center text-destructive text-sm">Failed to load business data: {(error as Error).message}</div>
      ) : !data || data.data.length === 0 ? (
        <div className="p-8 text-center text-muted-foreground text-sm">No business data found for this job</div>
      ) : (
        <>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  {editableFields.map((f) => (
                    <TableHead key={f.key} className="text-xs">{f.label}</TableHead>
                  ))}
                  <TableHead className="text-xs w-10"></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.data.map((biz) => (
                  <TableRow key={biz.id} data-testid={`row-biz-${biz.id}`}>
                    {editableFields.map((f) => (
                      <TableCell key={f.key} className="p-1 max-w-[180px]">
                        <EditableCell
                          value={(biz as any)[f.key] || ""}
                          field={f.key}
                          businessId={biz.id}
                          onSaved={invalidateData}
                        />
                      </TableCell>
                    ))}
                    <TableCell className="p-1 w-10">
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 w-7 p-0 text-muted-foreground hover:text-destructive"
                        onClick={() => deleteBusinessMutation.mutate(biz.id)}
                        disabled={deleteBusinessMutation.isPending}
                        data-testid={`button-delete-biz-${biz.id}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <div className="flex items-center justify-between gap-4 p-3 border-t border-border">
            <p className="text-xs text-muted-foreground">{data.total} total</p>
            <div className="flex items-center gap-2">
              <Button size="sm" variant="ghost" disabled={page <= 1} onClick={() => setPage(p => p - 1)} data-testid={`button-prev-${job.id}`}>
                <ChevronLeft className="w-4 h-4" />
              </Button>
              <span className="text-xs">{page} / {totalPages || 1}</span>
              <Button size="sm" variant="ghost" disabled={page >= totalPages} onClick={() => setPage(p => p + 1)} data-testid={`button-next-${job.id}`}>
                <ChevronRight className="w-4 h-4" />
              </Button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function parseCSV(text: string): { headers: string[]; rows: string[][] } {
  const lines = text.split(/\r?\n/).filter(l => l.trim().length > 0);
  if (lines.length === 0) return { headers: [], rows: [] };
  const parseLine = (line: string): string[] => {
    const result: string[] = [];
    let current = "";
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (inQuotes) {
        if (ch === '"' && line[i + 1] === '"') { current += '"'; i++; }
        else if (ch === '"') { inQuotes = false; }
        else { current += ch; }
      } else {
        if (ch === '"') { inQuotes = true; }
        else if (ch === ',') { result.push(current.trim()); current = ""; }
        else { current += ch; }
      }
    }
    result.push(current.trim());
    return result;
  };
  const headers = parseLine(lines[0]);
  const rows = lines.slice(1).map(parseLine);
  return { headers, rows };
}

const COLUMN_MAPPINGS: Record<string, string> = {
  "name": "businessName", "title": "businessName", "business name": "businessName", "business_name": "businessName", "businessname": "businessName",
  "address": "address", "street": "address", "street address": "address",
  "phone": "phone", "phone number": "phone", "phonenumber": "phone",
  "website": "website", "url": "website", "web": "website",
  "category": "category", "type": "category", "business type": "category", "business_type": "category",
  "rating": "rating", "stars": "rating",
  "reviews": "reviewCount", "review count": "reviewCount", "review_count": "reviewCount", "reviewcount": "reviewCount", "number of reviews": "reviewCount",
  "city": "city", "town": "city",
  "state": "state", "province": "state",
  "zip": "zipCode", "zip code": "zipCode", "zipcode": "zipCode", "zip_code": "zipCode", "postal code": "zipCode", "postal_code": "zipCode", "postalcode": "zipCode",
  "place id": "placeId", "place_id": "placeId", "placeid": "placeId",
  "status": "businessStatus", "business status": "businessStatus",
  "email": "email", "e-mail": "email",
  "contact name": "contactName", "contact_name": "contactName", "contactname": "contactName", "dm name": "contactName", "dm_name": "contactName",
  "instagram": "instagram", "ig": "instagram",
  "facebook": "facebook", "fb": "facebook",
  "linkedin": "linkedin", "li": "linkedin",
};

function detectColumnMappings(headers: string[]): Record<number, string> {
  const mappings: Record<number, string> = {};
  headers.forEach((h, i) => {
    const normalized = h.toLowerCase().trim();
    if (COLUMN_MAPPINGS[normalized]) {
      mappings[i] = COLUMN_MAPPINGS[normalized];
    }
  });
  return mappings;
}

function CsvImportDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { toast } = useToast();
  const [file, setFile] = useState<File | null>(null);
  const [jobLabel, setJobLabel] = useState("");
  const [importState, setImportState] = useState("");
  const [csvData, setCsvData] = useState<{ headers: string[]; rows: string[][] } | null>(null);
  const [columnMappings, setColumnMappings] = useState<Record<number, string>>({});
  const fileInputRef = useRef<HTMLInputElement>(null);

  const resetForm = () => {
    setFile(null);
    setJobLabel("");
    setImportState("");
    setCsvData(null);
    setColumnMappings({});
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFile = e.target.files?.[0];
    if (!selectedFile) return;
    if (!selectedFile.name.endsWith(".csv")) {
      toast({ title: "Invalid file", description: "Please select a CSV file", variant: "destructive" });
      return;
    }
    if (selectedFile.size > 10 * 1024 * 1024) {
      toast({ title: "File too large", description: "Maximum file size is 10MB", variant: "destructive" });
      return;
    }
    setFile(selectedFile);
    const reader = new FileReader();
    reader.onload = (evt) => {
      const text = evt.target?.result as string;
      const parsed = parseCSV(text);
      setCsvData(parsed);
      setColumnMappings(detectColumnMappings(parsed.headers));
    };
    reader.readAsText(selectedFile);
  };

  const importMutation = useMutation({
    mutationFn: async () => {
      if (!file) throw new Error("No file selected");
      if (!jobLabel.trim()) throw new Error("Job label is required");
      const formData = new FormData();
      formData.append("file", file);
      formData.append("searchQuery", jobLabel.trim());
      if (importState) formData.append("targetState", importState);
      const res = await fetch("/api/jobs/import-csv", {
        method: "POST",
        body: formData,
        credentials: "include",
      });
      if (!res.ok) {
        const text = await res.text();
        throw new Error(text || res.statusText);
      }
      return res.json();
    },
    onSuccess: (data: { jobId: string; total: number; imported: number; duplicates: number; rejected: number }) => {
      queryClient.invalidateQueries({ queryKey: ["/api/jobs"] });
      toast({
        title: "CSV Import Complete",
        description: `Imported ${data.imported} businesses (${data.duplicates} duplicates, ${data.rejected} rejected)`,
      });
      resetForm();
      onOpenChange(false);
    },
    onError: (err: Error) => {
      toast({ title: "Import failed", description: err.message, variant: "destructive" });
    },
  });

  const mappedFieldLabels: Record<string, string> = {
    businessName: "Business Name",
    address: "Address",
    phone: "Phone",
    website: "Website",
    category: "Category",
    rating: "Rating",
    reviewCount: "Reviews",
    city: "City",
    state: "State",
    zipCode: "ZIP Code",
    placeId: "Place ID",
    businessStatus: "Status",
    email: "Email",
    contactName: "Contact Name",
    instagram: "Instagram",
    facebook: "Facebook",
    linkedin: "LinkedIn",
  };

  const detectedFields = Object.values(columnMappings);

  return (
    <Dialog open={open} onOpenChange={(val) => { if (!val) resetForm(); onOpenChange(val); }}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto" data-testid="dialog-csv-import">
        <DialogHeader>
          <DialogTitle>Import CSV</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div>
            <Label className="mb-2 block">CSV File</Label>
            <div className="flex items-center gap-3">
              <Button
                type="button"
                variant="outline"
                onClick={() => fileInputRef.current?.click()}
                data-testid="button-select-csv"
              >
                <Upload className="w-4 h-4 mr-2" />
                {file ? "Change File" : "Select File"}
              </Button>
              {file && <span className="text-sm text-muted-foreground" data-testid="text-csv-filename">{file.name}</span>}
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv"
              className="hidden"
              onChange={handleFileChange}
              data-testid="input-csv-file"
            />
          </div>

          <div>
            <Label className="mb-2 block">Job Label</Label>
            <Input
              placeholder="e.g., Dentists in Florida"
              value={jobLabel}
              onChange={(e) => setJobLabel(e.target.value)}
              data-testid="input-csv-label"
            />
            <p className="text-xs text-muted-foreground mt-1">Required. This will be the job's search query label.</p>
          </div>

          <div>
            <Label className="mb-2 block">Target State (optional)</Label>
            <Select value={importState} onValueChange={setImportState}>
              <SelectTrigger className="w-[220px]" data-testid="select-csv-state">
                <SelectValue placeholder="Select a state" />
              </SelectTrigger>
              <SelectContent>
                {US_STATES.map((st) => (
                  <SelectItem key={st.value} value={st.value}>{st.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {csvData && csvData.rows.length > 0 && (
            <div>
              <Label className="mb-2 block">Column Mappings</Label>
              <div className="flex flex-wrap gap-1.5 mb-3">
                {detectedFields.map((field) => (
                  <Badge key={field} variant="secondary" className="text-xs" data-testid={`badge-mapping-${field}`}>
                    {mappedFieldLabels[field] || field}
                  </Badge>
                ))}
                {detectedFields.length === 0 && (
                  <span className="text-xs text-muted-foreground">No columns auto-detected</span>
                )}
              </div>

              <Label className="mb-2 block">Preview (first {Math.min(5, csvData.rows.length)} rows)</Label>
              <div className="overflow-x-auto border rounded-md">
                <Table>
                  <TableHeader>
                    <TableRow>
                      {csvData.headers.map((h, i) => (
                        <TableHead key={i} className="text-xs whitespace-nowrap">
                          <div>{h}</div>
                          {columnMappings[i] && (
                            <div className="text-[10px] font-normal text-muted-foreground">{mappedFieldLabels[columnMappings[i]] || columnMappings[i]}</div>
                          )}
                        </TableHead>
                      ))}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {csvData.rows.slice(0, 5).map((row, ri) => (
                      <TableRow key={ri} data-testid={`row-preview-${ri}`}>
                        {row.map((cell, ci) => (
                          <TableCell key={ci} className="text-xs max-w-[150px] truncate">{cell}</TableCell>
                        ))}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <p className="text-xs text-muted-foreground mt-1" data-testid="text-csv-total-rows">
                {csvData.rows.length} total rows in file
              </p>
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => { resetForm(); onOpenChange(false); }} data-testid="button-csv-cancel">Cancel</Button>
          <Button
            onClick={() => importMutation.mutate()}
            disabled={!file || !jobLabel.trim() || importMutation.isPending}
            data-testid="button-csv-import"
          >
            {importMutation.isPending && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
            <FileSpreadsheet className="w-4 h-4 mr-2" />
            Import
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const US_STATES = [
  { value: "AL", label: "Alabama (AL)" },
  { value: "AK", label: "Alaska (AK)" },
  { value: "AZ", label: "Arizona (AZ)" },
  { value: "AR", label: "Arkansas (AR)" },
  { value: "CA", label: "California (CA)" },
  { value: "CO", label: "Colorado (CO)" },
  { value: "CT", label: "Connecticut (CT)" },
  { value: "DE", label: "Delaware (DE)" },
  { value: "DC", label: "District of Columbia (DC)" },
  { value: "FL", label: "Florida (FL)" },
  { value: "GA", label: "Georgia (GA)" },
  { value: "HI", label: "Hawaii (HI)" },
  { value: "ID", label: "Idaho (ID)" },
  { value: "IL", label: "Illinois (IL)" },
  { value: "IN", label: "Indiana (IN)" },
  { value: "IA", label: "Iowa (IA)" },
  { value: "KS", label: "Kansas (KS)" },
  { value: "KY", label: "Kentucky (KY)" },
  { value: "LA", label: "Louisiana (LA)" },
  { value: "ME", label: "Maine (ME)" },
  { value: "MD", label: "Maryland (MD)" },
  { value: "MA", label: "Massachusetts (MA)" },
  { value: "MI", label: "Michigan (MI)" },
  { value: "MN", label: "Minnesota (MN)" },
  { value: "MS", label: "Mississippi (MS)" },
  { value: "MO", label: "Missouri (MO)" },
  { value: "MT", label: "Montana (MT)" },
  { value: "NE", label: "Nebraska (NE)" },
  { value: "NV", label: "Nevada (NV)" },
  { value: "NH", label: "New Hampshire (NH)" },
  { value: "NJ", label: "New Jersey (NJ)" },
  { value: "NM", label: "New Mexico (NM)" },
  { value: "NY", label: "New York (NY)" },
  { value: "NC", label: "North Carolina (NC)" },
  { value: "ND", label: "North Dakota (ND)" },
  { value: "OH", label: "Ohio (OH)" },
  { value: "OK", label: "Oklahoma (OK)" },
  { value: "OR", label: "Oregon (OR)" },
  { value: "PA", label: "Pennsylvania (PA)" },
  { value: "RI", label: "Rhode Island (RI)" },
  { value: "SC", label: "South Carolina (SC)" },
  { value: "SD", label: "South Dakota (SD)" },
  { value: "TN", label: "Tennessee (TN)" },
  { value: "TX", label: "Texas (TX)" },
  { value: "UT", label: "Utah (UT)" },
  { value: "VT", label: "Vermont (VT)" },
  { value: "VA", label: "Virginia (VA)" },
  { value: "WA", label: "Washington (WA)" },
  { value: "WV", label: "West Virginia (WV)" },
  { value: "WI", label: "Wisconsin (WI)" },
  { value: "WY", label: "Wyoming (WY)" },
];

export default function ScrapeJobsPage() {
  const [zipInput, setZipInput] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [targetState, setTargetState] = useState("");
  const [excludeTypes, setExcludeTypes] = useState("");
  const [keywordRuleId, setKeywordRuleId] = useState("");
  const [provider, setProvider] = useState("googleplaces");
  const [showForm, setShowForm] = useState(false);
  const [expandedJob, setExpandedJob] = useState<string | null>(null);
  const [zipMode, setZipMode] = useState<"state" | "manual">("state");
  const [zipSelectState, setZipSelectState] = useState("");
  const [stateZips, setStateZips] = useState<string[]>([]);
  const [stateZipsLoading, setStateZipsLoading] = useState(false);
  const [showCsvImport, setShowCsvImport] = useState(false);
  const { toast } = useToast();

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const zipsParam = params.get("zips");
    const stateParam = params.get("state");
    if (zipsParam) {
      const zips = zipsParam.split(",").filter(z => /^\d{5}$/.test(z));
      if (zips.length > 0) {
        setStateZips(zips);
        setZipMode("state");
        setShowForm(true);
        if (stateParam) {
          setTargetState(stateParam);
          setZipSelectState(stateParam);
        }
        window.history.replaceState({}, "", "/scrape-jobs");
      }
    }
  }, []);

  const loadZipsFromState = async (state: string) => {
    setStateZipsLoading(true);
    try {
      const res = await fetch(`/api/zip-codes?state=${state}`, { credentials: "include" });
      if (!res.ok) throw new Error("Failed to load ZIP codes");
      const data: ZipCode[] = await res.json();
      const zips = data.map(z => z.zip).sort();
      setStateZips(zips);
    } catch {
      toast({ title: "Failed to load ZIP codes", variant: "destructive" });
    } finally {
      setStateZipsLoading(false);
    }
  };

  const wsDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useWebSocket((data) => {
    if (data.type === "status" || data.type === "zip_complete" || data.type === "progress") {
      if (wsDebounceRef.current) clearTimeout(wsDebounceRef.current);
      wsDebounceRef.current = setTimeout(() => {
        queryClient.invalidateQueries({ queryKey: ["/api/jobs"] });
        wsDebounceRef.current = null;
      }, 3000);
    }
  });

  const { data: jobs, isLoading } = useQuery<LiteJob[]>({
    queryKey: ["/api/jobs"],
    refetchInterval: 30000,
  });

  const { data: keywordRules } = useQuery<KeywordRule[]>({
    queryKey: ["/api/keyword-rules"],
  });

  const normalizeZipInput = (raw: string): string[] => {
    const seen = new Set<string>();
    const result: string[] = [];
    const tokens = raw.split(/[\s,;\n]+/).map(z => z.trim()).filter(z => z.length > 0);
    for (const z of tokens) {
      const normalized = z.length === 4 ? "0" + z : z;
      if (/^\d{5}$/.test(normalized) && !seen.has(normalized)) {
        seen.add(normalized);
        result.push(normalized);
      }
    }
    return result;
  };

  const detectedZips = normalizeZipInput(zipInput);

  const createJobMutation = useMutation({
    mutationFn: async ({ zipCodes, searchQuery, targetState, excludeTypes, keywordRuleId, provider }: { zipCodes: string[]; searchQuery: string; targetState: string; excludeTypes: string; keywordRuleId: string; provider: string }) => {
      const effectiveRuleId = keywordRuleId && keywordRuleId !== "none" ? keywordRuleId : undefined;
      const res = await apiRequest("POST", "/api/jobs", { zipCodes, searchQuery: searchQuery || "businesses", targetState: targetState || undefined, excludeTypes: excludeTypes || undefined, keywordRuleId: effectiveRuleId, provider });
      return res.json();
    },
    onSuccess: (data: any) => {
      queryClient.invalidateQueries({ queryKey: ["/api/jobs"] });
      setZipInput("");
      setSearchQuery("");
      setTargetState("");
      setKeywordRuleId("");

      setStateZips([]);
      setZipSelectState("");
      setShowForm(false);
      const msg = data.invalidZips?.length
        ? `Scraping started. ${data.invalidZips.length} invalid ZIP(s) were skipped.`
        : "Scraping has started";
      toast({ title: "Job created", description: msg });
    },
    onError: (error: Error) => {
      toast({ title: "Failed to create job", description: error.message, variant: "destructive" });
    },
  });

  const deleteJobMutation = useMutation({
    mutationFn: async (id: string) => {
      await apiRequest("DELETE", `/api/jobs/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/jobs"] });
      toast({ title: "Job deleted" });
    },
  });

  const handleSubmit = () => {
    const finalZips = zipMode === "state" ? stateZips : detectedZips;
    if (finalZips.length === 0) {
      toast({ title: "Invalid input", description: zipMode === "state" ? "Load ZIP codes from a state first" : "Enter valid 5-digit ZIP codes (4-digit codes will be padded with leading zero)", variant: "destructive" });
      return;
    }
    createJobMutation.mutate({ zipCodes: finalZips, searchQuery, targetState, excludeTypes, keywordRuleId, provider });
  };

  const { data: quota } = useQuery<{ textSearchCalls: number; detailCalls: number; totalCalls: number; uptimeMinutes: number }>({
    queryKey: ["/api/quota"],
    refetchInterval: 30000,
  });

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-2xl font-bold" data-testid="text-scrape-title">Scrape Jobs</h1>
          <p className="text-muted-foreground">Create and manage ZIP code scraping jobs</p>
        </div>
        <div className="flex items-center gap-3">
          {quota && quota.totalCalls > 0 && (
            <div className="flex items-center gap-2 text-xs text-muted-foreground bg-muted/50 px-3 py-1.5 rounded-md" data-testid="text-quota-stats">
              <Activity className="w-3.5 h-3.5" />
              <span>{quota.totalCalls} API calls</span>
              <span className="text-muted-foreground/60">({quota.textSearchCalls} search, {quota.detailCalls} detail)</span>
            </div>
          )}
          <Button variant="outline" onClick={() => setShowCsvImport(true)} data-testid="button-import-csv">
            <Upload className="w-4 h-4 mr-2" />Import CSV
          </Button>
          <Button onClick={() => setShowForm(!showForm)} data-testid="button-toggle-form">
            <Plus className="w-4 h-4 mr-2" />{showForm ? "Cancel" : "New Job"}
          </Button>
        </div>
      </div>

      {showForm && (
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Create New Scrape Job</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div>
              <label className="text-sm font-medium mb-2 block">Business / Facility Type</label>
              <Input
                placeholder="e.g., restaurants, dentists, auto repair, plumbers"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                data-testid="input-search-query"
              />
              <p className="text-xs text-muted-foreground mt-1">
                Leave blank to search all businesses
              </p>
            </div>
            <div>
              <label className="text-sm font-medium mb-2 block">State</label>
              <Select value={targetState} onValueChange={setTargetState} data-testid="select-target-state">
                <SelectTrigger className="w-[220px]" data-testid="input-target-state">
                  <SelectValue placeholder="Select a state" />
                </SelectTrigger>
                <SelectContent>
                  {US_STATES.map((st) => (
                    <SelectItem key={st.value} value={st.value} data-testid={`option-state-${st.value}`}>
                      {st.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground mt-1">
                USA states only
              </p>
            </div>
            <div>
              <label className="text-sm font-medium mb-2 block">Exclude Facility Types</label>
              <Input
                placeholder="e.g., hospital, pharmacy, urgent care"
                value={excludeTypes}
                onChange={(e) => setExcludeTypes(e.target.value)}
                data-testid="input-exclude-types"
              />
              <p className="text-xs text-muted-foreground mt-1">
                Comma-separated list of facility types to exclude from results
              </p>
            </div>
            <div>
              <label className="text-sm font-medium mb-2 block">Keyword Filter Rule</label>
              <Select value={keywordRuleId} onValueChange={setKeywordRuleId}>
                <SelectTrigger className="w-[300px]" data-testid="select-keyword-rule">
                  <SelectValue placeholder="None (no keyword filtering)" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">None (no keyword filtering)</SelectItem>
                  {keywordRules?.map((rule) => (
                    <SelectItem key={rule.id} value={rule.id} data-testid={`option-rule-${rule.id}`}>
                      {rule.name}{rule.isDefault ? " (template)" : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground mt-1">
                Keeps only leads matching the selected rule's keywords. Non-matching results are automatically removed. Manage rules in the Keyword Rules page.
              </p>
            </div>
            <div data-testid="provider-selector">
              <label className="text-sm font-medium mb-2 block">Scrape Engine</label>
              <Select value={provider} onValueChange={setProvider}>
                <SelectTrigger data-testid="input-provider">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="apify_gp">Apify + Google Places</SelectItem>
                  <SelectItem value="apify">Apify Only</SelectItem>
                  <SelectItem value="googleplaces">Google Places Only</SelectItem>
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground mt-1">
                {provider === "apify_gp" ? "Apify scrapes rich data, Google Places verifies & fills gaps. Best data quality." :
                 provider === "apify" ? "Apify Google Maps scraper only. Rich data with contacts, reviews, and social profiles." :
                 "Google Places API only. 1 call per ZIP — requires Google Cloud billing enabled."}
              </p>
            </div>
            <div>
              <label className="text-sm font-medium mb-2 block">ZIP Codes</label>
              <div className="flex gap-2 mb-3">
                <Button
                  type="button"
                  variant={zipMode === "state" ? "default" : "outline"}
                  size="sm"
                  onClick={() => setZipMode("state")}
                  data-testid="button-zip-mode-state"
                >
                  <Hash className="w-4 h-4 mr-1" />
                  Choose from State
                </Button>
                <Button
                  type="button"
                  variant={zipMode === "manual" ? "default" : "outline"}
                  size="sm"
                  onClick={() => setZipMode("manual")}
                  data-testid="button-zip-mode-manual"
                >
                  Paste Manually
                </Button>
              </div>

              {zipMode === "state" ? (
                <div className="space-y-3">
                  <div className="flex items-center gap-3">
                    <Select value={zipSelectState} onValueChange={(val) => { setZipSelectState(val); setTargetState(val); }}>
                      <SelectTrigger className="w-[220px]" data-testid="input-zip-select-state">
                        <SelectValue placeholder="Select a state" />
                      </SelectTrigger>
                      <SelectContent>
                        {US_STATES.map((st) => (
                          <SelectItem key={st.value} value={st.value}>{st.label}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => { if (zipSelectState) loadZipsFromState(zipSelectState); }}
                      disabled={!zipSelectState || stateZipsLoading}
                      data-testid="button-load-zips"
                    >
                      {stateZipsLoading ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <MapPin className="w-4 h-4 mr-1" />}
                      Load ZIPs
                    </Button>
                  </div>
                  {stateZips.length > 0 && (
                    <div className="p-3 bg-muted/30 rounded-md border border-border" data-testid="text-state-zips-info">
                      <div className="flex items-center justify-between mb-2">
                        <span className="text-sm font-medium">{stateZips.length} ZIP codes loaded</span>
                        <Button type="button" variant="ghost" size="sm" onClick={() => setStateZips([])} data-testid="button-clear-zips">Clear</Button>
                      </div>
                      <div className="flex flex-wrap gap-1 max-h-[80px] overflow-y-auto">
                        {stateZips.slice(0, 50).map((zip, i) => (
                          <Badge key={`${zip}-${i}`} variant="outline" className="text-xs font-mono">{zip}</Badge>
                        ))}
                        {stateZips.length > 50 && (
                          <span className="text-xs text-muted-foreground">+{stateZips.length - 50} more</span>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <>
                  <Textarea
                    placeholder={"Enter ZIP codes separated by commas, spaces, or new lines...\ne.g. 90210, 10001, 60601, 7003"}
                    value={zipInput}
                    onChange={(e) => setZipInput(e.target.value)}
                    rows={4}
                    data-testid="input-zip-codes"
                  />
                  <p className="text-xs text-muted-foreground mt-1">
                    {detectedZips.length} valid ZIP codes detected (4-digit codes auto-padded with leading zero)
                  </p>
                  {detectedZips.length > 0 && (
                    <div className="mt-2 p-2 bg-muted/30 rounded-md border border-border max-h-[80px] overflow-y-auto" data-testid="text-zip-preview">
                      <div className="flex flex-wrap gap-1">
                        {detectedZips.slice(0, 50).map((zip, i) => (
                          <Badge key={`${zip}-${i}`} variant="outline" className="text-xs font-mono">{zip}</Badge>
                        ))}
                        {detectedZips.length > 50 && (
                          <span className="text-xs text-muted-foreground">+{detectedZips.length - 50} more</span>
                        )}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
            <Button
              onClick={handleSubmit}
              disabled={createJobMutation.isPending}
              data-testid="button-start-scrape"
            >
              {createJobMutation.isPending && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
              Start Scraping
            </Button>
          </CardContent>
        </Card>
      )}

      {isLoading ? (
        <div className="space-y-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <Card key={i}><CardContent className="p-6"><Skeleton className="h-20 w-full" /></CardContent></Card>
          ))}
        </div>
      ) : !jobs || jobs.length === 0 ? (
        <Card>
          <CardContent className="p-12 text-center">
            <MapPin className="w-12 h-12 text-muted-foreground mx-auto mb-3 opacity-40" />
            <p className="text-muted-foreground">No scrape jobs yet</p>
            <p className="text-sm text-muted-foreground mt-1">Create a new job to start scraping business data</p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {jobs.map((job) => (
            <Card key={job.id} data-testid={`card-job-${job.id}`}>
              <CardContent className="p-0">
                <div className="p-5">
                  <div className="flex items-start justify-between gap-4 flex-wrap">
                    <div className="space-y-2 min-w-0 flex-1">
                      <div className="flex items-center gap-3 flex-wrap">
                        <span className="font-medium text-sm">{job.searchQuery}{job.targetState ? ` in ${job.targetState}` : ""}</span>
                        <StatusBadge status={job.status} />
                        {(job as any).keywordRuleId && keywordRules?.find(r => r.id === (job as any).keywordRuleId) && (
                          <Badge variant="outline" className="text-xs" data-testid={`badge-keyword-rule-${job.id}`}>
                            <Filter className="w-3 h-3 mr-1" />{keywordRules.find(r => r.id === (job as any).keywordRuleId)?.name}
                          </Badge>
                        )}
                        {(job as any).provider && (
                          <Badge
                            variant={(job as any).provider === "csv_import" ? "secondary" : "outline"}
                            className={`text-xs${(job as any).provider === "csv_import" ? " bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-200" : ""}`}
                            data-testid={`badge-provider-${job.id}`}
                          >
                            {(job as any).provider === "csv_import" ? "CSV Import" : (job as any).provider === "apify_gp" ? "Apify + GP" : (job as any).provider === "googleplaces" ? "Google Places" : (job as any).provider === "apify" ? "Apify" : "Apify + GP"}
                          </Badge>
                        )}
                        {(job as any).concurrency && (job as any).concurrency !== 5 && (
                          <Badge variant="outline" className="text-xs">
                            <Gauge className="w-3 h-3 mr-1" />{(job as any).concurrency}x
                          </Badge>
                        )}
                      </div>
                      <div className="flex items-center gap-4 text-sm text-muted-foreground flex-wrap">
                        <span className="font-medium text-foreground/80">Job {job.id.slice(0, 8)}</span>
                        <span>{job.zipCodesCount || job.totalZips || 0} ZIP codes</span>
                        <span>{job.totalBusinessesScraped} scraped</span>
                        <span>{job.totalBusinessesCleaned} cleaned</span>
                        <span>{new Date(job.createdAt).toLocaleDateString()}</span>
                      </div>
                      <JobProgressInfo job={job} />
                    </div>
                    <div className="flex flex-col gap-2 flex-shrink-0 items-end">
                      <JobControls job={job} />
                      <div className="flex gap-1">
                        {(job.status === "completed" || job.status === "paused") && (job.totalBusinessesScraped > 0 || (job as any).provider === "csv_import") && (
                          <Button
                            size="sm"
                            variant={expandedJob === job.id ? "secondary" : "outline"}
                            onClick={() => setExpandedJob(expandedJob === job.id ? null : job.id)}
                            data-testid={`button-view-data-${job.id}`}
                          >
                            {expandedJob === job.id ? (
                              <><EyeOff className="w-3.5 h-3.5 mr-1.5" />Hide Data</>
                            ) : (
                              <><Eye className="w-3.5 h-3.5 mr-1.5" />View Data</>
                            )}
                          </Button>
                        )}
                        <Button
                          size="icon"
                          variant="ghost"
                          onClick={() => deleteJobMutation.mutate(job.id)}
                          disabled={deleteJobMutation.isPending}
                          data-testid={`button-delete-${job.id}`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </Button>
                      </div>
                    </div>
                  </div>
                </div>
                {expandedJob === job.id && <JobDataSheet job={job} />}
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <CsvImportDialog open={showCsvImport} onOpenChange={setShowCsvImport} />
    </div>
  );
}
