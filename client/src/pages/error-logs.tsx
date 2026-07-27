import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { AlertTriangle, ChevronLeft, ChevronRight } from "lucide-react";
import type { ErrorLog, ScrapeJob } from "@shared/schema";

export default function ErrorLogsPage() {
  const [selectedJobId, setSelectedJobId] = useState("");
  const [page, setPage] = useState(1);
  const limit = 25;

  const { data: jobs } = useQuery<ScrapeJob[]>({ queryKey: ["/api/jobs"] });

  const { data, isLoading } = useQuery<{ data: ErrorLog[]; total: number }>({
    queryKey: ["/api/errors", selectedJobId, page],
    queryFn: async () => {
      const res = await fetch(`/api/errors?jobId=${selectedJobId}&page=${page}&limit=${limit}`, { credentials: "include" });
      if (!res.ok) throw new Error("Failed to fetch");
      return res.json();
    },
    enabled: !!selectedJobId,
  });

  const totalPages = data ? Math.ceil(data.total / limit) : 0;

  return (
    <div className="p-6 space-y-6">
      <div>
        <h1 className="text-2xl font-bold" data-testid="text-errors-title">Error Logs</h1>
        <p className="text-muted-foreground">View errors and warnings from scraping jobs</p>
      </div>

      <Card>
        <CardContent className="p-4">
          <Select value={selectedJobId} onValueChange={(v) => { setSelectedJobId(v); setPage(1); }}>
            <SelectTrigger className="w-[300px]" data-testid="select-job-errors">
              <SelectValue placeholder="Select a job to view errors..." />
            </SelectTrigger>
            <SelectContent>
              {jobs?.map((job) => (
                <SelectItem key={job.id} value={job.id}>
                  Job {job.id.slice(0, 8)} - {(job as any).zipCodesCount || job.totalZips || 0} ZIPs
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </CardContent>
      </Card>

      {!selectedJobId ? (
        <Card>
          <CardContent className="p-12 text-center">
            <AlertTriangle className="w-12 h-12 text-muted-foreground mx-auto mb-3 opacity-40" />
            <p className="text-muted-foreground">Select a job to view its error logs</p>
          </CardContent>
        </Card>
      ) : isLoading ? (
        <Card><CardContent className="p-6"><Skeleton className="h-48 w-full" /></CardContent></Card>
      ) : !data || data.data.length === 0 ? (
        <Card>
          <CardContent className="p-12 text-center text-muted-foreground">
            No errors for this job
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Type</TableHead>
                  <TableHead>ZIP Code</TableHead>
                  <TableHead>Message</TableHead>
                  <TableHead>Time</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.data.map((log) => (
                  <TableRow key={log.id} data-testid={`row-error-${log.id}`}>
                    <TableCell>
                      <Badge variant={log.type === "error" ? "destructive" : "secondary"}>
                        {log.type}
                      </Badge>
                    </TableCell>
                    <TableCell className="font-mono text-sm">{log.zipCode || "-"}</TableCell>
                    <TableCell className="max-w-[400px] truncate text-sm">{log.message}</TableCell>
                    <TableCell className="text-sm text-muted-foreground">
                      {new Date(log.createdAt).toLocaleString()}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <div className="flex items-center justify-between gap-4 p-4 border-t border-border">
              <p className="text-sm text-muted-foreground">{data.total} total errors</p>
              <div className="flex items-center gap-2">
                <Button size="sm" variant="ghost" disabled={page <= 1} onClick={() => setPage(p => p - 1)} data-testid="button-prev-errors">
                  <ChevronLeft className="w-4 h-4" />
                </Button>
                <span className="text-sm">{page} / {totalPages || 1}</span>
                <Button size="sm" variant="ghost" disabled={page >= totalPages} onClick={() => setPage(p => p + 1)} data-testid="button-next-errors">
                  <ChevronRight className="w-4 h-4" />
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
