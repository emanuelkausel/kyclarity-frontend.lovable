import { useEffect, useState } from "react";
import { Navigate, Link } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { ArrowLeft, Download, Shield } from "lucide-react";
import { toast } from "sonner";
import {
  type OpsReadiness,
  readOpsReadiness,
} from "../../supabase/functions/extract-ops-readiness/handler";

interface ProfileRow {
  id: string;
  email: string;
  full_name: string | null;
  company: string | null;
  created_at: string;
  roles: string[];
}

const Admin = () => {
  const { user, loading, isAdmin } = useAuth();
  const [rows, setRows] = useState<ProfileRow[]>([]);
  const [fetching, setFetching] = useState(true);
  const [opsReadiness, setOpsReadiness] = useState<OpsReadiness | null>(null);
  const [opsUnavailable, setOpsUnavailable] = useState(false);

  useEffect(() => {
    if (!isAdmin) return;
    (async () => {
      setFetching(true);
      const { data: profiles, error } = await supabase
        .from("profiles")
        .select("id, email, full_name, company, created_at")
        .order("created_at", { ascending: false });
      if (error) {
        toast.error(error.message);
        setFetching(false);
        return;
      }
      const { data: roles } = await supabase.from("user_roles").select("user_id, role");
      const roleMap = new Map<string, string[]>();
      (roles || []).forEach((r) => {
        const arr = roleMap.get(r.user_id) || [];
        arr.push(r.role);
        roleMap.set(r.user_id, arr);
      });
      setRows(
        (profiles || []).map((p) => ({
          ...p,
          roles: roleMap.get(p.id) || [],
        }))
      );
      setFetching(false);
    })();
  }, [isAdmin]);

  useEffect(() => {
    if (!isAdmin) return;
    let current = true;
    void supabase.functions.invoke("extract-ops-readiness", { method: "GET" })
      .then(({ data, error }) => {
        if (!current) return;
        const parsed = error ? null : readOpsReadiness(data);
        setOpsReadiness(parsed);
        setOpsUnavailable(parsed === null);
      });
    return () => {
      current = false;
    };
  }, [isAdmin]);

  if (loading) return null;
  if (!user) return <Navigate to="/auth?redirect=/admin" replace />;
  if (!isAdmin) return <Navigate to="/" replace />;

  const exportCsv = () => {
    const header = ["email", "full_name", "company", "roles", "created_at"];
    const lines = [header.join(",")];
    rows.forEach((r) => {
      const vals = [r.email, r.full_name || "", r.company || "", r.roles.join("|"), r.created_at];
      lines.push(
        vals
          .map((v) => {
            let s = String(v);
            if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
            return `"${s.replace(/"/g, '""')}"`;
          })
          .join(","),
      );
    });
    const blob = new Blob([lines.join("\n")], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `users-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="min-h-screen bg-background">
      <header className="border-b border-border bg-card/80 backdrop-blur-sm sticky top-0 z-50">
        <div className="container mx-auto px-6 py-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center">
              <Shield className="w-5 h-5 text-primary" />
            </div>
            <div>
              <h1 className="text-lg font-semibold">Admin</h1>
              <p className="text-xs text-muted-foreground">Registered users & leads</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Link to="/">
              <Button variant="ghost" size="sm" className="gap-2">
                <ArrowLeft className="w-4 h-4" /> App
              </Button>
            </Link>
            <Button onClick={exportCsv} size="sm" className="gap-2" disabled={!rows.length}>
              <Download className="w-4 h-4" /> CSV
            </Button>
          </div>
        </div>
      </header>

      <main className="container mx-auto px-6 py-8 max-w-6xl">
        <Card className="p-4 mb-6">
          <div className="flex items-center justify-between gap-4">
            <div>
              <h2 className="font-semibold">Extraction operations</h2>
              <p className="text-xs text-muted-foreground">
                Safe v2 maintenance readiness; no job or credential details.
              </p>
            </div>
            <Badge variant={opsReadiness?.operational_ready ? "default" : "secondary"}>
              {opsReadiness?.operational_ready ? "Ready" : "Action required"}
            </Badge>
          </div>
          {opsReadiness ? (
            <div className="mt-3 grid gap-2 text-sm sm:grid-cols-2 lg:grid-cols-4">
              <span>Cron: {opsReadiness.cron_active ? "active" : "missing/inactive"}</span>
              <span>Vault: {opsReadiness.vault_configured ? "configured" : "not configured"}</span>
              <span>Cleanup backlog: {opsReadiness.cleanup_backlog_count} ({opsReadiness.cleanup_backlog_bucket})</span>
              <span>Last cleanup: {opsReadiness.cleanup_last_success_age_seconds === null ? "never" : `${opsReadiness.cleanup_last_success_age_seconds}s ago`}</span>
            </div>
          ) : (
            <p className="mt-3 text-sm text-muted-foreground">
              {opsUnavailable ? "Readiness unavailable." : "Loading readiness…"}
            </p>
          )}
        </Card>
        <Card className="p-0 overflow-hidden">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Email</TableHead>
                <TableHead>Name</TableHead>
                <TableHead>Company</TableHead>
                <TableHead>Roles</TableHead>
                <TableHead>Registered</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {fetching ? (
                <TableRow><TableCell colSpan={5} className="text-center text-muted-foreground py-8">Loading...</TableCell></TableRow>
              ) : rows.length === 0 ? (
                <TableRow><TableCell colSpan={5} className="text-center text-muted-foreground py-8">No users yet</TableCell></TableRow>
              ) : (
                rows.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell className="font-mono text-sm">{r.email}</TableCell>
                    <TableCell>{r.full_name || "—"}</TableCell>
                    <TableCell>{r.company || "—"}</TableCell>
                    <TableCell>
                      <div className="flex gap-1">
                        {r.roles.map((role) => (
                          <Badge key={role} variant={role === "admin" ? "default" : "secondary"}>{role}</Badge>
                        ))}
                      </div>
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">
                      {new Date(r.created_at).toLocaleDateString()}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </Card>
        <p className="text-xs text-muted-foreground mt-4">
          Tipp: Um einen User zum Admin zu machen, in der Datenbank (user_roles) eine Zeile mit role='admin' für die user_id hinzufügen.
        </p>
      </main>
    </div>
  );
};

export default Admin;
