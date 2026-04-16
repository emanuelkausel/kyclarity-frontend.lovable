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
      (roles || []).forEach((r: any) => {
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

  if (loading) return null;
  if (!user) return <Navigate to="/auth?redirect=/admin" replace />;
  if (!isAdmin) return <Navigate to="/" replace />;

  const exportCsv = () => {
    const header = ["email", "full_name", "company", "roles", "created_at"];
    const lines = [header.join(",")];
    rows.forEach((r) => {
      const vals = [r.email, r.full_name || "", r.company || "", r.roles.join("|"), r.created_at];
      lines.push(vals.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(","));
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
