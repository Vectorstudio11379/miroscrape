import { Switch, Route, Redirect } from "wouter";
import { queryClient, getQueryFn } from "./lib/queryClient";
import { QueryClientProvider, useQuery } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { AppSidebar } from "@/components/app-sidebar";
import NotFound from "@/pages/not-found";
import LoginPage from "@/pages/login";
import DashboardPage from "@/pages/dashboard";
import ScrapeJobsPage from "@/pages/scrape-jobs";
import MiroCleanPage from "@/pages/miroclean";
import BusinessesPage from "@/pages/businesses";
import ErrorLogsPage from "@/pages/error-logs";
import ApiKeysPage from "@/pages/api-keys";
import KeywordRulesPage from "@/pages/keyword-rules";
import AdminUsersPage from "@/pages/admin-users";
import ZipCodesPage from "@/pages/zip-codes";
import CsvEnrichmentPage from "@/pages/csv-enrichment";
import { Loader2, ShieldAlert } from "lucide-react";

function AccessDenied() {
  return (
    <div className="flex-1 flex items-center justify-center p-8">
      <div className="text-center space-y-3">
        <ShieldAlert className="w-12 h-12 text-destructive mx-auto" />
        <h2 className="text-xl font-bold" data-testid="text-access-denied">Access Denied</h2>
        <p className="text-muted-foreground">You don't have permission to access this page.</p>
      </div>
    </div>
  );
}

function PermissionGuard({ permission, children }: { permission: string; children: React.ReactNode }) {
  const { data: user } = useQuery<{
    id: string;
    role: string;
    permissions: string[] | null;
  }>({
    queryKey: ["/api/auth/user"],
    queryFn: getQueryFn({ on401: "returnNull" }),
  });

  if (!user) return null;
  if (user.role === "admin") return <>{children}</>;
  const perms = user.permissions || [];
  if (!perms.includes(permission)) return <AccessDenied />;
  return <>{children}</>;
}

function AuthenticatedRouter() {
  return (
    <Switch>
      <Route path="/">{() => <PermissionGuard permission="dashboard"><DashboardPage /></PermissionGuard>}</Route>
      <Route path="/scrape-jobs">{() => <PermissionGuard permission="scrape_jobs"><ScrapeJobsPage /></PermissionGuard>}</Route>
      <Route path="/miroclean">{() => <PermissionGuard permission="miroclean"><MiroCleanPage /></PermissionGuard>}</Route>
      <Route path="/businesses">{() => <PermissionGuard permission="businesses"><BusinessesPage /></PermissionGuard>}</Route>
      <Route path="/zip-codes">{() => <PermissionGuard permission="zip_codes"><ZipCodesPage /></PermissionGuard>}</Route>
      <Route path="/csv-enrichment">{() => <PermissionGuard permission="csv_enrichment"><CsvEnrichmentPage /></PermissionGuard>}</Route>
      <Route path="/error-logs">{() => <PermissionGuard permission="error_logs"><ErrorLogsPage /></PermissionGuard>}</Route>
      <Route path="/keyword-rules">{() => <PermissionGuard permission="keyword_rules"><KeywordRulesPage /></PermissionGuard>}</Route>
      <Route path="/api-keys">{() => <PermissionGuard permission="api_keys"><ApiKeysPage /></PermissionGuard>}</Route>
      <Route path="/admin/users">{() => <PermissionGuard permission="admin_users"><AdminUsersPage /></PermissionGuard>}</Route>
      <Route path="/login">{() => <Redirect to="/" />}</Route>
      <Route component={NotFound} />
    </Switch>
  );
}

function AuthenticatedLayout() {
  const sidebarStyle = {
    "--sidebar-width": "16rem",
    "--sidebar-width-icon": "3rem",
  };

  return (
    <SidebarProvider style={sidebarStyle as React.CSSProperties}>
      <div className="flex h-screen w-full">
        <AppSidebar />
        <div className="flex flex-col flex-1 min-w-0">
          <header className="flex items-center p-2 border-b">
            <SidebarTrigger data-testid="button-sidebar-toggle" />
          </header>
          <main className="flex-1 overflow-auto">
            <AuthenticatedRouter />
          </main>
        </div>
      </div>
    </SidebarProvider>
  );
}

function AppContent() {
  const { data: user, isLoading, error } = useQuery({
    queryKey: ["/api/auth/user"],
    queryFn: getQueryFn({ on401: "returnNull" }),
    retry: false,
  });

  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    );
  }

  if (!user || error) {
    return (
      <Switch>
        <Route path="/login" component={LoginPage} />
        <Route>
          <LoginPage />
        </Route>
      </Switch>
    );
  }

  return <AuthenticatedLayout />;
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <Toaster />
        <AppContent />
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;
