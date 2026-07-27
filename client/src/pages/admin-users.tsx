import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import {
  UserCheck, UserX, Trash2, Shield, Clock, CheckCircle, XCircle, Save, Users,
} from "lucide-react";
import { PERMISSIONS } from "@shared/schema";

interface AccountRequest {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string | null;
  company: string | null;
  username: string;
  status: string;
  createdAt: string;
}

interface UserRecord {
  id: string;
  username: string;
  role: string;
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  phone: string | null;
  company: string | null;
  permissions: string[];
}

const PERMISSION_LABELS: Record<string, string> = {
  dashboard: "Dashboard",
  scrape_jobs: "Scrape Jobs",
  miroclean: "MiroClean",
  businesses: "Businesses",
  zip_codes: "ZIP Codes",
  csv_enrichment: "CSV Enrichment",
  keyword_rules: "Keyword Rules",
  error_logs: "Error Logs",
  api_keys: "API Keys",
  admin_users: "Team Management",
};

export default function AdminUsersPage() {
  const { toast } = useToast();
  const [editingPerms, setEditingPerms] = useState<Record<string, string[]>>({});

  const { data: requests } = useQuery<AccountRequest[]>({
    queryKey: ["/api/admin/account-requests"],
  });

  const { data: users } = useQuery<UserRecord[]>({
    queryKey: ["/api/admin/users"],
  });

  const approveMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await apiRequest("POST", `/api/admin/account-requests/${id}/approve`);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/account-requests"] });
      queryClient.invalidateQueries({ queryKey: ["/api/admin/users"] });
      toast({ title: "Account approved" });
    },
    onError: (err: Error) => toast({ title: "Approval failed", description: err.message, variant: "destructive" }),
  });

  const denyMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await apiRequest("POST", `/api/admin/account-requests/${id}/deny`);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/account-requests"] });
      toast({ title: "Account request denied" });
    },
    onError: (err: Error) => toast({ title: "Denial failed", description: err.message, variant: "destructive" }),
  });

  const deleteUserMutation = useMutation({
    mutationFn: async (id: string) => {
      await apiRequest("DELETE", `/api/admin/users/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/users"] });
      toast({ title: "User deleted" });
    },
    onError: (err: Error) => toast({ title: "Delete failed", description: err.message, variant: "destructive" }),
  });

  const savePermsMutation = useMutation({
    mutationFn: async ({ userId, permissions }: { userId: string; permissions: string[] }) => {
      const res = await apiRequest("PATCH", `/api/admin/users/${userId}/permissions`, { permissions });
      return res.json();
    },
    onSuccess: (_, vars) => {
      queryClient.invalidateQueries({ queryKey: ["/api/admin/users"] });
      setEditingPerms(prev => {
        const next = { ...prev };
        delete next[vars.userId];
        return next;
      });
      toast({ title: "Permissions saved" });
    },
    onError: (err: Error) => toast({ title: "Save failed", description: err.message, variant: "destructive" }),
  });

  const pendingRequests = requests?.filter(r => r.status === "pending") || [];
  const processedRequests = requests?.filter(r => r.status !== "pending") || [];
  const teamMembers = users?.filter(u => u.role !== "admin") || [];
  const admins = users?.filter(u => u.role === "admin") || [];

  const togglePerm = (userId: string, currentPerms: string[], perm: string) => {
    const current = editingPerms[userId] || currentPerms;
    const updated = current.includes(perm)
      ? current.filter(p => p !== perm)
      : [...current, perm];
    setEditingPerms(prev => ({ ...prev, [userId]: updated }));
  };

  const getUserPerms = (user: UserRecord) => editingPerms[user.id] || user.permissions;
  const hasChanges = (user: UserRecord) => !!editingPerms[user.id];

  return (
    <div className="p-6 space-y-6">
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2" data-testid="text-admin-users-title">
          <Users className="w-6 h-6 text-primary" />
          Team Management
        </h1>
        <p className="text-muted-foreground">Manage account requests and team member permissions</p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg flex items-center gap-2">
            <Clock className="w-5 h-5" />
            Pending Account Requests
            {pendingRequests.length > 0 && (
              <Badge variant="destructive" data-testid="badge-pending-count">{pendingRequests.length}</Badge>
            )}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {pendingRequests.length === 0 ? (
            <p className="text-sm text-muted-foreground" data-testid="text-no-pending">No pending requests</p>
          ) : (
            <div className="space-y-3">
              {pendingRequests.map(req => (
                <div key={req.id} className="flex items-center justify-between p-4 rounded-lg border border-border" data-testid={`request-${req.id}`}>
                  <div className="space-y-1">
                    <div className="font-medium" data-testid={`text-request-name-${req.id}`}>{req.firstName} {req.lastName}</div>
                    <div className="text-sm text-muted-foreground">
                      <span data-testid={`text-request-username-${req.id}`}>@{req.username}</span>
                      {" · "}<span data-testid={`text-request-email-${req.id}`}>{req.email}</span>
                      {req.phone && <>{" · "}<span>{req.phone}</span></>}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      Requested {new Date(req.createdAt).toLocaleDateString()}
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      onClick={() => approveMutation.mutate(req.id)}
                      disabled={approveMutation.isPending}
                      data-testid={`button-approve-${req.id}`}
                    >
                      <UserCheck className="w-4 h-4 mr-1" /> Approve
                    </Button>
                    <Button
                      size="sm"
                      variant="destructive"
                      onClick={() => denyMutation.mutate(req.id)}
                      disabled={denyMutation.isPending}
                      data-testid={`button-deny-${req.id}`}
                    >
                      <UserX className="w-4 h-4 mr-1" /> Deny
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {processedRequests.length > 0 && (
            <div className="mt-4 pt-4 border-t border-border">
              <p className="text-sm font-medium mb-2 text-muted-foreground">Previous Requests</p>
              <div className="space-y-2">
                {processedRequests.slice(0, 10).map(req => (
                  <div key={req.id} className="flex items-center justify-between py-2 text-sm">
                    <span>{req.firstName} {req.lastName} (@{req.username})</span>
                    <Badge variant={req.status === "approved" ? "default" : "destructive"} data-testid={`badge-status-${req.id}`}>
                      {req.status === "approved" ? <CheckCircle className="w-3 h-3 mr-1" /> : <XCircle className="w-3 h-3 mr-1" />}
                      {req.status}
                    </Badge>
                  </div>
                ))}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg flex items-center gap-2">
            <Shield className="w-5 h-5" />
            Team Members & Permissions
          </CardTitle>
        </CardHeader>
        <CardContent>
          {admins.length > 0 && (
            <div className="mb-4">
              <p className="text-sm font-medium mb-2 text-muted-foreground">Administrators</p>
              {admins.map(admin => (
                <div key={admin.id} className="flex items-center gap-3 py-2">
                  <Badge variant="secondary"><Shield className="w-3 h-3 mr-1" />Admin</Badge>
                  <span className="font-medium" data-testid={`text-admin-username-${admin.id}`}>{admin.username}</span>
                  <span className="text-sm text-muted-foreground">All permissions</span>
                </div>
              ))}
            </div>
          )}

          {teamMembers.length === 0 ? (
            <p className="text-sm text-muted-foreground" data-testid="text-no-team-members">No team members yet</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>User</TableHead>
                  {PERMISSIONS.filter(p => p !== "admin_users").map(perm => (
                    <TableHead key={perm} className="text-center text-xs">{PERMISSION_LABELS[perm]}</TableHead>
                  ))}
                  <TableHead className="text-center text-xs">{PERMISSION_LABELS.admin_users}</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {teamMembers.map(user => {
                  const perms = getUserPerms(user);
                  return (
                    <TableRow key={user.id} data-testid={`user-row-${user.id}`}>
                      <TableCell>
                        <div>
                          <div className="font-medium" data-testid={`text-user-name-${user.id}`}>
                            {user.firstName && user.lastName ? `${user.firstName} ${user.lastName}` : user.username}
                          </div>
                          <div className="text-xs text-muted-foreground">@{user.username}</div>
                        </div>
                      </TableCell>
                      {PERMISSIONS.map(perm => (
                        <TableCell key={perm} className="text-center">
                          <Checkbox
                            checked={perms.includes(perm)}
                            onCheckedChange={() => togglePerm(user.id, user.permissions, perm)}
                            data-testid={`checkbox-perm-${user.id}-${perm}`}
                          />
                        </TableCell>
                      ))}
                      <TableCell className="text-right">
                        <div className="flex items-center justify-end gap-2">
                          {hasChanges(user) && (
                            <Button
                              size="sm"
                              onClick={() => savePermsMutation.mutate({ userId: user.id, permissions: perms })}
                              disabled={savePermsMutation.isPending}
                              data-testid={`button-save-perms-${user.id}`}
                            >
                              <Save className="w-3.5 h-3.5 mr-1" /> Save
                            </Button>
                          )}
                          <AlertDialog>
                            <AlertDialogTrigger asChild>
                              <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive" data-testid={`button-delete-user-${user.id}`}>
                                <Trash2 className="w-3.5 h-3.5" />
                              </Button>
                            </AlertDialogTrigger>
                            <AlertDialogContent>
                              <AlertDialogHeader>
                                <AlertDialogTitle>Delete User</AlertDialogTitle>
                                <AlertDialogDescription>
                                  Are you sure you want to delete {user.firstName || user.username}? This action cannot be undone.
                                </AlertDialogDescription>
                              </AlertDialogHeader>
                              <AlertDialogFooter>
                                <AlertDialogCancel>Cancel</AlertDialogCancel>
                                <AlertDialogAction onClick={() => deleteUserMutation.mutate(user.id)}>Delete</AlertDialogAction>
                              </AlertDialogFooter>
                            </AlertDialogContent>
                          </AlertDialog>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
