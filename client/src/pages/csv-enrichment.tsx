import { useState, useCallback, useRef, useMemo } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { useWebSocket } from "@/hooks/use-websocket";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  Upload, Download, Trash2, FileSpreadsheet, Loader2, CheckCircle, XCircle, AlertTriangle, Eye,
  ChevronLeft, ChevronRight,
} from "lucide-react";

const US_STATES = [
  "AL","AK","AZ","AR","CA","CO","CT","DC","DE","FL","GA","HI","ID","IL","IN",
  "IA","KS","KY","LA","ME","MD","MA","MI","MN","MS","MO","MT","NE","NV","NH",
  "NJ","NM","NY","NC","ND","OH","OK","OR","PA","RI","SC","SD","TN","TX","UT",
  "VT","VA","WA","WV","WI","WY",
];

interface EnrichmentJob {
  id: string;
  state: string;
  status: string;
  fileName: string;
  totalRows: number;
  processedRows: number;
  options: {
    fillZipCodes: boolean;
    findInstagram: boolean;
    findFacebook: boolean;
    findLinkedin: boolean;
    findDmName: boolean;
  };
  results: {
    zipsFilled: number;
    zipNotFound: number;
    instagramFound: number;
    facebookFound: number;
    linkedinFound: number;
    dmNamesFound: number;
    needsReview: number;
  } | null;
  rows: any[];
  createdAt: string;
  completedAt: string | null;
}

type ReviewFilter = "all" | "needs_review" | "zip_missing" | "dm_missing" | "ig_missing" | "fb_missing" | "li_missing";

const ROWS_PER_PAGE = 50;

function StatusIcon({ status, value }: { status?: string; value?: string }) {
  if (status === "found" || status === "filled" || status === "existing") return <CheckCircle className="w-3 h-3 text-green-500 inline" />;
  if (status === "not_found") return <XCircle className="w-3 h-3 text-red-400 inline" />;
  if (status === "not_requested") return <span className="text-muted-foreground text-xs">--</span>;
  if (value) return <CheckCircle className="w-3 h-3 text-green-500 inline" />;
  return <XCircle className="w-3 h-3 text-red-400 inline" />;
}

export default function CsvEnrichmentPage() {
  const { toast } = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [selectedState, setSelectedState] = useState("");
  const [fillZipCodes, setFillZipCodes] = useState(true);
  const [findInstagram, setFindInstagram] = useState(true);
  const [findFacebook, setFindFacebook] = useState(true);
  const [findLinkedin, setFindLinkedin] = useState(true);
  const [findDmName, setFindDmName] = useState(true);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [liveProgress, setLiveProgress] = useState<Record<string, { processedRows: number; totalRows: number; status: string; results?: any }>>({});
  const [reviewJobId, setReviewJobId] = useState<string | null>(null);
  const [reviewFilter, setReviewFilter] = useState<ReviewFilter>("all");
  const [reviewPage, setReviewPage] = useState(0);

  const hasActiveJobs = Object.values(liveProgress).some(p => p.status === "pending" || p.status === "processing");

  const { data: jobs, isLoading } = useQuery<EnrichmentJob[]>({
    queryKey: ["/api/enrichment/jobs"],
    refetchInterval: (query) => {
      const data = query.state.data;
      const activeInData = data?.some(j => j.status === "pending" || j.status === "processing");
      return (activeInData || hasActiveJobs) ? 5000 : false;
    },
  });

  const { data: reviewJob, isLoading: reviewLoading } = useQuery<EnrichmentJob>({
    queryKey: ["/api/enrichment/jobs", reviewJobId],
    enabled: !!reviewJobId,
    queryFn: async () => {
      const res = await fetch(`/api/enrichment/jobs/${reviewJobId}`, { credentials: "include" });
      if (!res.ok) throw new Error("Failed to fetch job");
      return res.json();
    },
  });

  useWebSocket(useCallback((data: any) => {
    if (data.type === "enrichment_progress") {
      setLiveProgress(prev => ({
        ...prev,
        [data.jobId]: {
          processedRows: data.processedRows,
          totalRows: data.totalRows,
          status: data.status,
          results: data.results,
        },
      }));
      if (data.status === "completed" || data.status === "failed") {
        queryClient.invalidateQueries({ queryKey: ["/api/enrichment/jobs"] });
      }
    }
  }, []));

  const uploadMutation = useMutation({
    mutationFn: async () => {
      if (!selectedFile || !selectedState) throw new Error("File and state required");
      const formData = new FormData();
      formData.append("file", selectedFile);
      formData.append("state", selectedState);
      formData.append("fillZipCodes", String(fillZipCodes));
      formData.append("findInstagram", String(findInstagram));
      formData.append("findFacebook", String(findFacebook));
      formData.append("findLinkedin", String(findLinkedin));
      formData.append("findDmName", String(findDmName));
      const res = await fetch("/api/enrichment/upload", {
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
    onSuccess: () => {
      toast({ title: "Enrichment job started" });
      setSelectedFile(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
      queryClient.invalidateQueries({ queryKey: ["/api/enrichment/jobs"] });
    },
    onError: (err: any) => {
      toast({ title: "Upload failed", description: err.message, variant: "destructive" });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      await apiRequest("DELETE", `/api/enrichment/jobs/${id}`);
    },
    onSuccess: () => {
      toast({ title: "Job deleted" });
      queryClient.invalidateQueries({ queryKey: ["/api/enrichment/jobs"] });
    },
  });

  const getJobProgress = (job: EnrichmentJob) => {
    const live = liveProgress[job.id];
    if (live) return live;
    return { processedRows: job.processedRows, totalRows: job.totalRows, status: job.status, results: job.results };
  };

  const statusBadge = (status: string) => {
    switch (status) {
      case "completed": return <Badge className="bg-green-600" data-testid="badge-status-completed"><CheckCircle className="w-3 h-3 mr-1" />Completed</Badge>;
      case "processing": return <Badge className="bg-blue-600" data-testid="badge-status-processing"><Loader2 className="w-3 h-3 mr-1 animate-spin" />Processing</Badge>;
      case "failed": return <Badge variant="destructive" data-testid="badge-status-failed"><XCircle className="w-3 h-3 mr-1" />Failed</Badge>;
      default: return <Badge variant="secondary" data-testid="badge-status-pending">Pending</Badge>;
    }
  };

  const filteredReviewRows = useMemo(() => {
    const allRows = reviewJob?.rows || [];
    switch (reviewFilter) {
      case "needs_review": return allRows.filter((r: any) => r._meta?.needsReview);
      case "zip_missing": return allRows.filter((r: any) => r._meta?.zipStatus === "not_found" || (!r.zipCode && r._meta?.zipStatus !== "not_requested"));
      case "dm_missing": return allRows.filter((r: any) => r._meta?.dmStatus === "not_found" || (!r.dmName && r._meta?.dmStatus !== "not_requested"));
      case "ig_missing": return allRows.filter((r: any) => r._meta?.igStatus === "not_found" || (!r.instagram && r._meta?.igStatus !== "not_requested"));
      case "fb_missing": return allRows.filter((r: any) => r._meta?.fbStatus === "not_found" || (!r.facebook && r._meta?.fbStatus !== "not_requested"));
      case "li_missing": return allRows.filter((r: any) => r._meta?.liStatus === "not_found" || (!r.linkedin && r._meta?.liStatus !== "not_requested"));
      default: return allRows;
    }
  }, [reviewJob?.rows, reviewFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredReviewRows.length / ROWS_PER_PAGE));
  const paginatedRows = filteredReviewRows.slice(reviewPage * ROWS_PER_PAGE, (reviewPage + 1) * ROWS_PER_PAGE);

  const filterCounts = useMemo(() => {
    const allRows = reviewJob?.rows || [];
    return {
      all: allRows.length,
      needs_review: allRows.filter((r: any) => r._meta?.needsReview).length,
      zip_missing: allRows.filter((r: any) => r._meta?.zipStatus === "not_found" || (!r.zipCode && r._meta?.zipStatus !== "not_requested")).length,
      dm_missing: allRows.filter((r: any) => r._meta?.dmStatus === "not_found" || (!r.dmName && r._meta?.dmStatus !== "not_requested")).length,
      ig_missing: allRows.filter((r: any) => r._meta?.igStatus === "not_found" || (!r.instagram && r._meta?.igStatus !== "not_requested")).length,
      fb_missing: allRows.filter((r: any) => r._meta?.fbStatus === "not_found" || (!r.facebook && r._meta?.fbStatus !== "not_requested")).length,
      li_missing: allRows.filter((r: any) => r._meta?.liStatus === "not_found" || (!r.linkedin && r._meta?.liStatus !== "not_requested")).length,
    };
  }, [reviewJob?.rows]);

  const openReview = (jobId: string) => {
    setReviewJobId(jobId);
    setReviewFilter("all");
    setReviewPage(0);
  };

  const changeFilter = (f: ReviewFilter) => {
    setReviewFilter(f);
    setReviewPage(0);
  };

  return (
    <div className="p-6 space-y-6">
      <div>
        <h1 className="text-2xl font-bold" data-testid="text-page-title">CSV Enrichment</h1>
        <p className="text-muted-foreground">Upload a CSV to enrich with ZIP codes and social media links</p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg flex items-center gap-2">
            <Upload className="w-5 h-5" />
            Upload CSV
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>CSV File</Label>
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv"
                onChange={(e) => setSelectedFile(e.target.files?.[0] || null)}
                className="block w-full text-sm file:mr-4 file:py-2 file:px-4 file:rounded file:border-0 file:bg-primary file:text-primary-foreground file:cursor-pointer cursor-pointer"
                data-testid="input-csv-file"
              />
            </div>
            <div className="space-y-2">
              <Label>State</Label>
              <Select value={selectedState} onValueChange={setSelectedState}>
                <SelectTrigger data-testid="select-state">
                  <SelectValue placeholder="Select state" />
                </SelectTrigger>
                <SelectContent>
                  {US_STATES.map(s => (
                    <SelectItem key={s} value={s}>{s}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="space-y-3">
            <Label className="text-sm font-medium">Enrichment Options</Label>
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
              <div className="flex items-center gap-2">
                <Checkbox
                  id="fillZips"
                  checked={fillZipCodes}
                  onCheckedChange={(v) => setFillZipCodes(!!v)}
                  data-testid="checkbox-fill-zips"
                />
                <Label htmlFor="fillZips" className="text-sm cursor-pointer">Fill ZIP Codes</Label>
              </div>
              <div className="flex items-center gap-2">
                <Checkbox
                  id="findDm"
                  checked={findDmName}
                  onCheckedChange={(v) => setFindDmName(!!v)}
                  data-testid="checkbox-find-dm"
                />
                <Label htmlFor="findDm" className="text-sm cursor-pointer">Find DM Name</Label>
              </div>
              <div className="flex items-center gap-2">
                <Checkbox
                  id="findIg"
                  checked={findInstagram}
                  onCheckedChange={(v) => setFindInstagram(!!v)}
                  data-testid="checkbox-find-instagram"
                />
                <Label htmlFor="findIg" className="text-sm cursor-pointer">Find Instagram</Label>
              </div>
              <div className="flex items-center gap-2">
                <Checkbox
                  id="findFb"
                  checked={findFacebook}
                  onCheckedChange={(v) => setFindFacebook(!!v)}
                  data-testid="checkbox-find-facebook"
                />
                <Label htmlFor="findFb" className="text-sm cursor-pointer">Find Facebook</Label>
              </div>
              <div className="flex items-center gap-2">
                <Checkbox
                  id="findLi"
                  checked={findLinkedin}
                  onCheckedChange={(v) => setFindLinkedin(!!v)}
                  data-testid="checkbox-find-linkedin"
                />
                <Label htmlFor="findLi" className="text-sm cursor-pointer">Find LinkedIn</Label>
              </div>
            </div>
          </div>

          <Button
            onClick={() => uploadMutation.mutate()}
            disabled={!selectedFile || !selectedState || uploadMutation.isPending}
            data-testid="button-upload"
          >
            {uploadMutation.isPending ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Upload className="w-4 h-4 mr-2" />}
            Upload & Start Enrichment
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg flex items-center gap-2">
            <FileSpreadsheet className="w-5 h-5" />
            Enrichment Jobs
          </CardTitle>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="flex justify-center py-8">
              <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
            </div>
          ) : !jobs || jobs.length === 0 ? (
            <p className="text-center text-muted-foreground py-8" data-testid="text-no-jobs">No enrichment jobs yet. Upload a CSV to get started.</p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>File</TableHead>
                    <TableHead>State</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Progress</TableHead>
                    <TableHead>Results</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {jobs.map(job => {
                    const prog = getJobProgress(job);
                    const pct = prog.totalRows > 0 ? Math.round((prog.processedRows / prog.totalRows) * 100) : 0;
                    const results = prog.results || job.results;
                    return (
                      <TableRow key={job.id} data-testid={`row-job-${job.id}`}>
                        <TableCell className="font-medium">
                          <div className="text-sm">{job.fileName}</div>
                          <div className="text-xs text-muted-foreground">{new Date(job.createdAt).toLocaleString()}</div>
                        </TableCell>
                        <TableCell><Badge variant="outline">{job.state}</Badge></TableCell>
                        <TableCell>{statusBadge(prog.status || job.status)}</TableCell>
                        <TableCell className="min-w-[180px]">
                          <div className="space-y-1">
                            <Progress value={pct} className="h-2" />
                            <div className="text-xs text-muted-foreground" data-testid={`text-progress-${job.id}`}>
                              {prog.processedRows} / {prog.totalRows} rows ({pct}%)
                            </div>
                          </div>
                        </TableCell>
                        <TableCell>
                          {results && (job.status === "completed" || prog.status === "completed") ? (
                            <div className="text-xs space-y-0.5">
                              {job.options.fillZipCodes && (
                                <div>ZIPs: <span className="font-medium text-green-600">{results.zipsFilled} filled</span>{results.zipNotFound > 0 && <span className="text-yellow-500 ml-1">/ {results.zipNotFound} not found</span>}</div>
                              )}
                              {job.options.findDmName && <div>DM Names: <span className="font-medium">{results.dmNamesFound}</span></div>}
                              {job.options.findInstagram && <div>Instagram: <span className="font-medium">{results.instagramFound}</span></div>}
                              {job.options.findFacebook && <div>Facebook: <span className="font-medium">{results.facebookFound}</span></div>}
                              {job.options.findLinkedin && <div>LinkedIn: <span className="font-medium">{results.linkedinFound}</span></div>}
                              {results.needsReview > 0 && (
                                <div className="text-yellow-500">
                                  <AlertTriangle className="w-3 h-3 inline mr-1" />
                                  {results.needsReview} needs review
                                </div>
                              )}
                            </div>
                          ) : (
                            <span className="text-xs text-muted-foreground">—</span>
                          )}
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="flex items-center gap-1 justify-end">
                            {(job.status === "completed") && (
                              <>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => openReview(job.id)}
                                  data-testid={`button-review-${job.id}`}
                                >
                                  <Eye className="w-3 h-3 mr-1" />
                                  Review
                                </Button>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => {
                                    window.open(`/api/enrichment/jobs/${job.id}/download`, "_blank");
                                  }}
                                  data-testid={`button-download-${job.id}`}
                                >
                                  <Download className="w-3 h-3 mr-1" />
                                  CSV
                                </Button>
                              </>
                            )}
                            <Button
                              size="sm"
                              variant="ghost"
                              className="text-destructive"
                              onClick={() => deleteMutation.mutate(job.id)}
                              data-testid={`button-delete-${job.id}`}
                            >
                              <Trash2 className="w-3 h-3" />
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog open={!!reviewJobId} onOpenChange={(open) => { if (!open) setReviewJobId(null); }}>
        <DialogContent className="max-w-[95vw] w-[95vw] max-h-[90vh] flex flex-col">
          <DialogHeader>
            <DialogTitle data-testid="text-review-title">Review — {reviewJob?.fileName}</DialogTitle>
          </DialogHeader>

          <div className="flex flex-wrap gap-1 border-b pb-2">
            {([
              ["all", "All"],
              ["needs_review", "Needs Review"],
              ["zip_missing", "ZIP Missing"],
              ["dm_missing", "DM Missing"],
              ["ig_missing", "IG Missing"],
              ["fb_missing", "FB Missing"],
              ["li_missing", "LI Missing"],
            ] as [ReviewFilter, string][]).map(([key, label]) => (
              <Button
                key={key}
                size="sm"
                variant={reviewFilter === key ? "default" : "outline"}
                onClick={() => changeFilter(key)}
                data-testid={`button-filter-${key}`}
                className="text-xs"
              >
                {label} ({filterCounts[key]})
              </Button>
            ))}
          </div>

          {reviewLoading ? (
            <div className="flex justify-center py-8">
              <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
            </div>
          ) : filteredReviewRows.length === 0 ? (
            <p className="text-muted-foreground py-4" data-testid="text-no-filtered-rows">No rows match this filter.</p>
          ) : (
            <div className="flex-1 overflow-auto min-h-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-[40px]">#</TableHead>
                    <TableHead>Business Name</TableHead>
                    <TableHead>Phone</TableHead>
                    <TableHead>Town</TableHead>
                    <TableHead>ZIP</TableHead>
                    <TableHead>Email</TableHead>
                    <TableHead>DM Name</TableHead>
                    <TableHead>Website</TableHead>
                    <TableHead>IG</TableHead>
                    <TableHead>FB</TableHead>
                    <TableHead>LI</TableHead>
                    <TableHead>Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {paginatedRows.map((row: any, i: number) => {
                    const meta = row._meta || {};
                    const globalIndex = reviewPage * ROWS_PER_PAGE + i + 1;
                    return (
                      <TableRow key={i} data-testid={`row-review-${globalIndex}`}>
                        <TableCell className="text-xs text-muted-foreground">{globalIndex}</TableCell>
                        <TableCell className="font-medium text-sm max-w-[180px] truncate">{row.businessName}</TableCell>
                        <TableCell className="text-sm max-w-[120px] truncate">{row.phone || ""}</TableCell>
                        <TableCell className="text-sm">{row.town}</TableCell>
                        <TableCell className="text-sm whitespace-nowrap">
                          <StatusIcon status={meta.zipStatus} value={row.zipCode} />
                          <span className="ml-1">{row.zipCode || ""}</span>
                        </TableCell>
                        <TableCell className="text-sm max-w-[150px] truncate">{row.email || ""}</TableCell>
                        <TableCell className="text-sm whitespace-nowrap">
                          <StatusIcon status={meta.dmStatus} value={row.dmName} />
                          <span className="ml-1">{row.dmName || ""}</span>
                        </TableCell>
                        <TableCell className="text-sm max-w-[150px] truncate">{row.website || ""}</TableCell>
                        <TableCell className="text-sm">
                          <StatusIcon status={meta.igStatus} value={row.instagram} />
                          {row.instagram && <span className="ml-1 max-w-[100px] truncate inline-block align-middle text-xs">{row.instagram}</span>}
                        </TableCell>
                        <TableCell className="text-sm">
                          <StatusIcon status={meta.fbStatus} value={row.facebook} />
                          {row.facebook && <span className="ml-1 max-w-[100px] truncate inline-block align-middle text-xs">{row.facebook}</span>}
                        </TableCell>
                        <TableCell className="text-sm">
                          <StatusIcon status={meta.liStatus} value={row.linkedin} />
                          {row.linkedin && <span className="ml-1 max-w-[100px] truncate inline-block align-middle text-xs">{row.linkedin}</span>}
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground max-w-[200px] truncate">
                          {meta.reviewReason || (meta.needsReview ? "Flagged" : "")}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}

          {filteredReviewRows.length > ROWS_PER_PAGE && (
            <div className="flex items-center justify-between pt-2 border-t">
              <div className="text-xs text-muted-foreground" data-testid="text-pagination-info">
                Showing {reviewPage * ROWS_PER_PAGE + 1}–{Math.min((reviewPage + 1) * ROWS_PER_PAGE, filteredReviewRows.length)} of {filteredReviewRows.length} rows
              </div>
              <div className="flex items-center gap-1">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={reviewPage === 0}
                  onClick={() => setReviewPage(p => p - 1)}
                  data-testid="button-prev-page"
                >
                  <ChevronLeft className="w-4 h-4" />
                </Button>
                <span className="text-xs px-2">Page {reviewPage + 1} / {totalPages}</span>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={reviewPage >= totalPages - 1}
                  onClick={() => setReviewPage(p => p + 1)}
                  data-testid="button-next-page"
                >
                  <ChevronRight className="w-4 h-4" />
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
