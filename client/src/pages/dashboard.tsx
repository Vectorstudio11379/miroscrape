import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Briefcase, Building2, Sparkles, Copy, AlertTriangle, Plus, Zap } from "lucide-react";
import type { ScrapeJob } from "@shared/schema";

function StatusBadge({ status }: { status: string }) {
  const variant = status === "completed" ? "default" : status === "processing" ? "secondary" : status === "failed" ? "destructive" : "outline";
  return <Badge variant={variant} data-testid={`badge-status-${status}`}>{status}</Badge>;
}

export default function DashboardPage() {
  const { data, isLoading } = useQuery<{
    totalJobs: number;
    activeJobs: number;
    totalBusinesses: number;
    cleanedBusinesses: number;
    duplicates: number;
    recentJobs: ScrapeJob[];
  }>({
    queryKey: ["/api/dashboard/stats"],
    refetchInterval: 30000,
  });

  if (isLoading) {
    return (
      <div className="p-6 space-y-6">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-4">
          {Array.from({ length: 5 }).map((_, i) => (
            <Card key={i}><CardContent className="p-6"><Skeleton className="h-16 w-full" /></CardContent></Card>
          ))}
        </div>
      </div>
    );
  }

  const stats = [
    { label: "Total Jobs", value: data?.totalJobs || 0, icon: Briefcase, color: "text-primary" },
    { label: "Active Jobs", value: data?.activeJobs || 0, icon: Zap, color: "text-yellow-500" },
    { label: "Businesses", value: data?.totalBusinesses || 0, icon: Building2, color: "text-blue-400" },
    { label: "Cleaned", value: data?.cleanedBusinesses || 0, icon: Sparkles, color: "text-green-400" },
    { label: "Duplicates", value: data?.duplicates || 0, icon: Copy, color: "text-orange-400" },
  ];

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-2xl font-bold" data-testid="text-dashboard-title">Dashboard</h1>
          <p className="text-muted-foreground">Overview of your data curation pipeline</p>
        </div>
        <div className="flex gap-2 flex-wrap">
          <Link href="/scrape-jobs">
            <Button data-testid="button-new-scrape"><Plus className="w-4 h-4 mr-2" />New Scrape Job</Button>
          </Link>
          <Link href="/miroclean">
            <Button variant="secondary" data-testid="button-miroclean"><Sparkles className="w-4 h-4 mr-2" />MiroClean</Button>
          </Link>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-4">
        {stats.map((stat) => (
          <Card key={stat.label}>
            <CardContent className="p-5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <p className="text-sm text-muted-foreground">{stat.label}</p>
                  <p className="text-2xl font-bold mt-1" data-testid={`text-stat-${stat.label.toLowerCase().replace(/\s/g, "-")}`}>{stat.value}</p>
                </div>
                <stat.icon className={`w-8 h-8 ${stat.color} opacity-60`} />
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Recent Jobs</CardTitle>
        </CardHeader>
        <CardContent>
          {!data?.recentJobs || data.recentJobs.length === 0 ? (
            <p className="text-muted-foreground text-sm py-4 text-center">No jobs yet. Create your first scrape job to get started.</p>
          ) : (
            <div className="space-y-3">
              {data.recentJobs.map((job) => (
                <Link key={job.id} href={`/scrape-jobs`}>
                  <div className="flex items-center justify-between gap-4 p-3 rounded-md border border-border hover-elevate active-elevate-2 cursor-pointer" data-testid={`card-job-${job.id}`}>
                    <div className="flex items-center gap-3 min-w-0">
                      <Briefcase className="w-4 h-4 text-muted-foreground flex-shrink-0" />
                      <div className="min-w-0">
                        <p className="text-sm font-medium truncate">{(job as any).zipCodesCount || job.totalZips || 0} ZIP codes</p>
                        <p className="text-xs text-muted-foreground">{new Date(job.createdAt).toLocaleDateString()}</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-3 flex-shrink-0">
                      <span className="text-sm text-muted-foreground">{job.progress}%</span>
                      <StatusBadge status={job.status} />
                    </div>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
