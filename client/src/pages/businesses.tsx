import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { Search, Download, CheckCircle, XCircle, ChevronLeft, ChevronRight, Brain } from "lucide-react";
import { EditableCell } from "@/components/editable-cell";
import { queryClient } from "@/lib/queryClient";
import type { Business, ScrapeJob } from "@shared/schema";

export default function BusinessesPage() {
  const [search, setSearch] = useState("");
  const [jobFilter, setJobFilter] = useState("all");
  const [verifiedFilter, setVerifiedFilter] = useState("all");
  const [duplicateFilter, setDuplicateFilter] = useState("all");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(250);

  const { data: jobs } = useQuery<ScrapeJob[]>({ queryKey: ["/api/jobs"] });

  const queryParams = new URLSearchParams();
  if (jobFilter !== "all") queryParams.set("jobId", jobFilter);
  if (verifiedFilter !== "all") queryParams.set("verified", verifiedFilter);
  if (duplicateFilter !== "all") queryParams.set("isDuplicate", duplicateFilter);
  if (search) queryParams.set("search", search);
  queryParams.set("page", page.toString());
  queryParams.set("limit", pageSize.toString());

  const queryKey = ["/api/businesses", queryParams.toString()];

  const { data, isLoading } = useQuery<{ data: Business[]; total: number }>({
    queryKey,
    queryFn: async () => {
      const res = await fetch(`/api/businesses?${queryParams.toString()}`, { credentials: "include" });
      if (!res.ok) throw new Error("Failed to fetch");
      return res.json();
    },
  });

  const totalPages = data ? Math.ceil(data.total / pageSize) : 0;

  const handleExport = () => {
    if (jobFilter !== "all") {
      window.open(`/api/export/${jobFilter}/csv`, "_blank");
    } else {
      window.open(`/api/export/all/csv`, "_blank");
    }
  };

  const handleSaved = () => {
    queryClient.invalidateQueries({ queryKey });
  };

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-2xl font-bold" data-testid="text-businesses-title">Businesses</h1>
          <p className="text-muted-foreground">Browse and manage curated business data</p>
        </div>
        <Button variant="secondary" onClick={handleExport} data-testid="button-export-csv">
          <Download className="w-4 h-4 mr-2" />Export CSV
        </Button>
      </div>

      <Card>
        <CardContent className="p-4">
          <div className="flex gap-3 flex-wrap">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <Input
                placeholder="Search businesses..."
                value={search}
                onChange={(e) => { setSearch(e.target.value); setPage(1); }}
                className="pl-9"
                data-testid="input-search"
              />
            </div>
            <Select value={jobFilter} onValueChange={(v) => { setJobFilter(v); setPage(1); }}>
              <SelectTrigger className="w-[180px]" data-testid="select-job-filter">
                <SelectValue placeholder="All Jobs" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Jobs</SelectItem>
                {jobs?.map((job) => (
                  <SelectItem key={job.id} value={job.id}>Job {job.id.slice(0, 8)}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={verifiedFilter} onValueChange={(v) => { setVerifiedFilter(v); setPage(1); }}>
              <SelectTrigger className="w-[150px]" data-testid="select-verified-filter">
                <SelectValue placeholder="Verified" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All</SelectItem>
                <SelectItem value="true">Verified</SelectItem>
                <SelectItem value="false">Unverified</SelectItem>
              </SelectContent>
            </Select>
            <Select value={duplicateFilter} onValueChange={(v) => { setDuplicateFilter(v); setPage(1); }}>
              <SelectTrigger className="w-[150px]" data-testid="select-duplicate-filter">
                <SelectValue placeholder="Duplicates" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All</SelectItem>
                <SelectItem value="true">Duplicates</SelectItem>
                <SelectItem value="false">Unique</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-0">
          {isLoading ? (
            <div className="p-6 space-y-3">
              {Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-12 w-full" />)}
            </div>
          ) : !data || data.data.length === 0 ? (
            <div className="p-12 text-center text-muted-foreground">No businesses found</div>
          ) : (
            <>
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Business Name</TableHead>
                      <TableHead>Address</TableHead>
                      <TableHead>City</TableHead>
                      <TableHead>State</TableHead>
                      <TableHead>ZIP</TableHead>
                      <TableHead>Phone</TableHead>
                      <TableHead>Email</TableHead>
                      <TableHead>Website</TableHead>
                      <TableHead>Category</TableHead>
                      <TableHead>Contact</TableHead>
                      <TableHead>AI Category</TableHead>
                      <TableHead>Confidence</TableHead>
                      <TableHead>Verified</TableHead>
                      <TableHead>Rating</TableHead>
                      <TableHead>Quality</TableHead>
                      <TableHead>Status</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.data.map((biz) => (
                      <TableRow key={biz.id} data-testid={`row-business-${biz.id}`}>
                        <TableCell className="max-w-[200px]">
                          <EditableCell value={biz.businessName || ""} field="businessName" businessId={biz.id} onSaved={handleSaved} />
                        </TableCell>
                        <TableCell className="max-w-[200px]">
                          <EditableCell value={biz.address || ""} field="address" businessId={biz.id} onSaved={handleSaved} />
                        </TableCell>
                        <TableCell>
                          <EditableCell value={biz.city || ""} field="city" businessId={biz.id} onSaved={handleSaved} />
                        </TableCell>
                        <TableCell>
                          <EditableCell value={biz.state || ""} field="state" businessId={biz.id} onSaved={handleSaved} />
                        </TableCell>
                        <TableCell>
                          <EditableCell value={biz.zipCode || ""} field="zipCode" businessId={biz.id} onSaved={handleSaved} />
                        </TableCell>
                        <TableCell>
                          <EditableCell value={biz.phone || ""} field="phone" businessId={biz.id} onSaved={handleSaved} />
                        </TableCell>
                        <TableCell>
                          <EditableCell value={biz.email || ""} field="email" businessId={biz.id} onSaved={handleSaved} />
                        </TableCell>
                        <TableCell className="max-w-[150px]">
                          <EditableCell value={biz.website || ""} field="website" businessId={biz.id} onSaved={handleSaved} />
                        </TableCell>
                        <TableCell>
                          <EditableCell value={biz.category || ""} field="category" businessId={biz.id} onSaved={handleSaved} />
                        </TableCell>
                        <TableCell>
                          <EditableCell value={biz.contactName || ""} field="contactName" businessId={biz.id} onSaved={handleSaved} />
                        </TableCell>
                        <TableCell className="max-w-[180px]">
                          {biz.aiCategory ? (
                            <span className="text-xs" title={biz.aiCategory} data-testid={`text-ai-category-${biz.id}`}>{biz.aiCategory}</span>
                          ) : (
                            <span className="text-muted-foreground text-xs">-</span>
                          )}
                        </TableCell>
                        <TableCell>
                          {biz.confidenceScore != null ? (
                            <Badge
                              data-testid={`badge-confidence-${biz.id}`}
                              variant={biz.confidenceScore >= 80 ? "default" : biz.confidenceScore >= 50 ? "secondary" : "destructive"}
                            >
                              {biz.confidenceScore}
                            </Badge>
                          ) : (
                            <span className="text-muted-foreground">-</span>
                          )}
                        </TableCell>
                        <TableCell>
                          {biz.googleVerified ? (
                            <CheckCircle className="w-4 h-4 text-green-400" />
                          ) : (
                            <XCircle className="w-4 h-4 text-muted-foreground" />
                          )}
                        </TableCell>
                        <TableCell>{biz.rating ? biz.rating.toFixed(1) : "-"}</TableCell>
                        <TableCell>
                          {biz.dataQualityScore != null ? (
                            <Badge variant={biz.dataQualityScore >= 70 ? "default" : biz.dataQualityScore >= 40 ? "secondary" : "outline"}>
                              {biz.dataQualityScore}%
                            </Badge>
                          ) : (
                            <span className="text-muted-foreground">-</span>
                          )}
                        </TableCell>
                        <TableCell>
                          {biz.isDuplicate ? (
                            <Badge variant="destructive">Dup</Badge>
                          ) : biz.isCleaned ? (
                            <Badge variant="default">Clean</Badge>
                          ) : (
                            <Badge variant="outline">Raw</Badge>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <div className="flex items-center justify-between gap-4 p-4 border-t border-border">
                <p className="text-sm text-muted-foreground" data-testid="text-total-count">{data.total} total businesses</p>
                <div className="flex items-center gap-4">
                  <div className="flex items-center gap-2">
                    <span className="text-sm text-muted-foreground">Rows per page</span>
                    <Select value={pageSize.toString()} onValueChange={(v) => { setPageSize(parseInt(v)); setPage(1); }}>
                      <SelectTrigger className="w-[80px] h-8" data-testid="select-page-size">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="50">50</SelectItem>
                        <SelectItem value="100">100</SelectItem>
                        <SelectItem value="250">250</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button size="sm" variant="ghost" disabled={page <= 1} onClick={() => setPage(p => p - 1)} data-testid="button-prev-page">
                      <ChevronLeft className="w-4 h-4" />
                    </Button>
                    <span className="text-sm">{page} / {totalPages || 1}</span>
                    <Button size="sm" variant="ghost" disabled={page >= totalPages} onClick={() => setPage(p => p + 1)} data-testid="button-next-page">
                      <ChevronRight className="w-4 h-4" />
                    </Button>
                  </div>
                </div>
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
