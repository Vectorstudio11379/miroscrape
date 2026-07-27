import { Link, useLocation } from "wouter";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarHeader,
  SidebarFooter,
} from "@/components/ui/sidebar";
import { LayoutDashboard, MapPin, Sparkles, Building2, AlertTriangle, Key, LogOut, Filter, Users, Hash, FileSpreadsheet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useMutation, useQuery } from "@tanstack/react-query";
import { apiRequest, queryClient, getQueryFn } from "@/lib/queryClient";
import logoImage from "@assets/image_1772453223782.png";

const navItems = [
  { title: "Dashboard", url: "/", icon: LayoutDashboard, permission: "dashboard" },
  { title: "Scrape Jobs", url: "/scrape-jobs", icon: MapPin, permission: "scrape_jobs" },
  { title: "MiroClean", url: "/miroclean", icon: Sparkles, permission: "miroclean" },
  { title: "Businesses", url: "/businesses", icon: Building2, permission: "businesses" },
  { title: "ZIP Codes", url: "/zip-codes", icon: Hash, permission: "zip_codes" },
  { title: "CSV Enrichment", url: "/csv-enrichment", icon: FileSpreadsheet, permission: "csv_enrichment" },
  { title: "Keyword Rules", url: "/keyword-rules", icon: Filter, permission: "keyword_rules" },
  { title: "Error Logs", url: "/error-logs", icon: AlertTriangle, permission: "error_logs" },
  { title: "API Keys", url: "/api-keys", icon: Key, permission: "api_keys" },
  { title: "Team Management", url: "/admin/users", icon: Users, permission: "admin_users" },
];

export function AppSidebar() {
  const [location] = useLocation();

  const { data: user } = useQuery<{
    id: string;
    username: string;
    role: string;
    permissions: string[] | null;
  }>({
    queryKey: ["/api/auth/user"],
    queryFn: getQueryFn({ on401: "returnNull" }),
  });

  const logoutMutation = useMutation({
    mutationFn: async () => {
      await apiRequest("POST", "/api/auth/logout");
    },
    onSuccess: () => {
      queryClient.clear();
      window.location.href = "/login";
    },
  });

  const isAdmin = user?.role === "admin";
  const userPermissions = user?.permissions || [];

  const visibleItems = navItems.filter(item => {
    if (isAdmin) return true;
    return userPermissions.includes(item.permission);
  });

  return (
    <Sidebar>
      <SidebarHeader className="p-4">
        <Link href="/">
          <div className="flex items-center gap-3 cursor-pointer" data-testid="link-home">
            <img src={logoImage} alt="Miroscrape" className="w-8 h-8" />
            <div>
              <span className="font-bold text-sm tracking-wider">MIROSCRAPE</span>
              <p className="text-[10px] text-muted-foreground tracking-wide">MIROLA ENTERPRISES</p>
            </div>
          </div>
        </Link>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupLabel>Navigation</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              {visibleItems.map((item) => (
                <SidebarMenuItem key={item.title}>
                  <SidebarMenuButton
                    asChild
                    isActive={location === item.url || (item.url !== "/" && location.startsWith(item.url))}
                  >
                    <Link href={item.url} data-testid={`link-${item.title.toLowerCase().replace(/\s/g, "-")}`}>
                      <item.icon className="w-4 h-4" />
                      <span>{item.title}</span>
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter className="p-4">
        {user && (
          <div className="text-xs text-muted-foreground mb-2 px-2" data-testid="text-current-user">
            Signed in as <span className="font-medium text-foreground">@{user.username}</span>
          </div>
        )}
        <Button
          variant="ghost"
          className="w-full justify-start"
          onClick={() => logoutMutation.mutate()}
          data-testid="button-logout"
        >
          <LogOut className="w-4 h-4 mr-2" />
          Logout
        </Button>
      </SidebarFooter>
    </Sidebar>
  );
}
