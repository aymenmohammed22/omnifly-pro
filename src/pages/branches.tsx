import { useState } from "react";
import { AdminLayout } from "@/components/admin-layout";
import { useToast } from "@/hooks/use-toast";
import { useQueryClient, useQuery, useMutation } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Building, Warehouse, Plus, Trash2 } from "lucide-react";
import { fetchAuth } from "@/lib/api";

async function parseErrorMessage(r: Response, fallback: string): Promise<string> {
  try {
    const text = await r.text();
    const json = JSON.parse(text);
    return json?.error || json?.message || fallback;
  } catch {
    return fallback;
  }
}

async function apiGet(url: string) {
  const r = await fetchAuth(url);
  if (!r.ok) throw new Error(await parseErrorMessage(r, "تعذر جلب البيانات"));
  return r.json();
}

async function apiPost(url: string, body: any) {
  const r = await fetchAuth(url, { method: "POST", body: JSON.stringify(body) });
  if (!r.ok) throw new Error(await parseErrorMessage(r, "فشلت العملية"));
  return r.json();
}

async function apiPatch(url: string, body: any) {
  const r = await fetchAuth(url, { method: "PATCH", body: JSON.stringify(body) });
  if (!r.ok) throw new Error(await parseErrorMessage(r, "فشل التحديث"));
  return r.json();
}

async function apiDel(url: string) {
  const r = await fetchAuth(url, { method: "DELETE" });
  if (!r.ok && r.status !== 204) throw new Error(await parseErrorMessage(r, "تعذر الحذف لارتباط السجل بعمليات قائمة"));
}

export default function BranchesPage() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [branchCode, setBranchCode] = useState("");
  const [branchName, setBranchName] = useState("");
  const [branchAddress, setBranchAddress] = useState("");
  const [branchPhone, setBranchPhone] = useState("");

  const [warehouseName, setWarehouseName] = useState("");
  const [warehouseBranchId, setWarehouseBranchId] = useState("");
  const [warehouseLocation, setWarehouseLocation] = useState("");

  const [pendingDelete, setPendingDelete] = useState<{ kind: "branch" | "warehouse"; id: number; name: string } | null>(null);

  const { data: branches = [] } = useQuery({ queryKey: ["branches"], queryFn: () => apiGet("/api/branches") });
  const { data: warehouses = [] } = useQuery({ queryKey: ["warehouses"], queryFn: () => apiGet("/api/warehouses") });

  const addBranch = useMutation({
    mutationFn: () =>
      apiPost("/api/branches", {
        code: branchCode.trim() || undefined,
        name: branchName.trim(),
        address: branchAddress.trim(),
        phone: branchPhone.trim(),
        active: 1,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["branches"] });
      qc.invalidateQueries({ queryKey: ["branches-list"] });
      qc.invalidateQueries({ queryKey: ["branches-list-all"] });
      qc.invalidateQueries({ queryKey: ["branches-central-overview"] });
      qc.invalidateQueries({ queryKey: ["branches-list-for-safes"] });
      setBranchCode("");
      setBranchName("");
      setBranchAddress("");
      setBranchPhone("");
      toast({ title: "تم إضافة الفرع بنجاح" });
    },
    onError: (e: any) => toast({ variant: "destructive", title: "فشل إضافة الفرع", description: e.message }),
  });

  const toggleBranchStatus = useMutation({
    mutationFn: ({ id, active }: { id: number; active: boolean }) =>
      apiPatch(`/api/branches/${id}/status`, { active }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["branches"] });
      qc.invalidateQueries({ queryKey: ["branches-list"] });
      qc.invalidateQueries({ queryKey: ["branches-list-all"] });
      qc.invalidateQueries({ queryKey: ["branches-central-overview"] });
      qc.invalidateQueries({ queryKey: ["branches-list-for-safes"] });
      toast({ title: "تم تحديث حالة الفرع" });
    },
    onError: (e: any) => toast({ variant: "destructive", title: "تعذر تحديث الحالة", description: e.message }),
  });

  const delBranch = useMutation({
    mutationFn: (id: number) => apiDel(`/api/branches/${id}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["branches"] });
      qc.invalidateQueries({ queryKey: ["branches-list"] });
      qc.invalidateQueries({ queryKey: ["branches-list-all"] });
      qc.invalidateQueries({ queryKey: ["branches-central-overview"] });
      qc.invalidateQueries({ queryKey: ["branches-list-for-safes"] });
      setPendingDelete(null);
      toast({ title: "تم حذف الفرع بنجاح" });
    },
    onError: (e: any) => {
      setPendingDelete(null);
      toast({ variant: "destructive", title: "تعذر حذف الفرع", description: e.message });
    },
  });

  const addWarehouse = useMutation({
    mutationFn: () =>
      apiPost("/api/warehouses", {
        branch_id: warehouseBranchId ? Number(warehouseBranchId) : null,
        name: warehouseName.trim(),
        location: warehouseLocation.trim(),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["warehouses"] });
      setWarehouseName("");
      setWarehouseLocation("");
      toast({ title: "تم إضافة المستودع بنجاح" });
    },
    onError: (e: any) => toast({ variant: "destructive", title: "فشل إضافة المستودع", description: e.message }),
  });

  const delWarehouse = useMutation({
    mutationFn: (id: number) => apiDel(`/api/warehouses/${id}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["warehouses"] });
      setPendingDelete(null);
      toast({ title: "تم حذف المستودع بنجاح" });
    },
    onError: (e: any) => {
      setPendingDelete(null);
      toast({ variant: "destructive", title: "تعذر حذف المستودع", description: e.message });
    },
  });

  return (
    <AdminLayout>
      <div className="space-y-6" dir="rtl">
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <Building className="w-6 h-6" />
          إدارة الفروع والمستودعات
        </h1>

        <Tabs defaultValue="branches">
          <TabsList>
            <TabsTrigger value="branches">الفروع</TabsTrigger>
            <TabsTrigger value="warehouses">المستودعات</TabsTrigger>
          </TabsList>

          <TabsContent value="branches" className="space-y-4 mt-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-base">إضافة فرع جديد</CardTitle>
              </CardHeader>
              <CardContent className="grid grid-cols-1 sm:grid-cols-5 gap-3">
                <Input
                  value={branchCode}
                  onChange={(e) => setBranchCode(e.target.value)}
                  placeholder="كود الفرع (اختياري)"
                  className="font-mono uppercase"
                />
                <Input value={branchName} onChange={(e) => setBranchName(e.target.value)} placeholder="اسم الفرع" />
                <Input value={branchAddress} onChange={(e) => setBranchAddress(e.target.value)} placeholder="العنوان" />
                <Input value={branchPhone} onChange={(e) => setBranchPhone(e.target.value)} placeholder="الهاتف" />
                <Button
                  onClick={() => addBranch.mutate()}
                  disabled={!branchName.trim() || addBranch.isPending}
                  className="gap-1"
                >
                  <Plus className="w-4 h-4" />
                  إضافة
                </Button>
              </CardContent>
            </Card>

            <div className="bg-card rounded-xl border overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 border-b">
                  <tr>
                    <th className="text-right p-3 font-semibold">الكود</th>
                    <th className="text-right p-3 font-semibold">اسم الفرع</th>
                    <th className="text-right p-3 font-semibold">العنوان</th>
                    <th className="text-right p-3 font-semibold">الهاتف</th>
                    <th className="text-center p-3 font-semibold">الحالة</th>
                    <th className="p-3 w-16"></th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {((branches as any[]) || []).map((b, idx) => {
                    const isActive = Number(b.active ?? 1) === 1;
                    return (
                      <tr key={`branches-b-id-${b.id || idx}-${idx}`} className="hover:bg-muted/30">
                        <td className="p-3 font-mono text-xs text-muted-foreground">{b.code || `BR-${b.id}`}</td>
                        <td className="p-3 font-medium">{b.name}</td>
                        <td className="p-3 text-muted-foreground">{b.address ?? "—"}</td>
                        <td className="p-3 text-muted-foreground">{b.phone ?? "—"}</td>
                        <td className="p-3 text-center">
                          <div className="inline-flex items-center gap-2">
                            <Switch
                              checked={isActive}
                              onCheckedChange={(checked) =>
                                toggleBranchStatus.mutate({ id: b.id, active: checked })
                              }
                            />
                            <Badge variant={isActive ? "default" : "secondary"} className="text-xs">
                              {isActive ? "نشط" : "معطّل"}
                            </Badge>
                          </div>
                        </td>
                        <td className="p-3">
                          <Button
                            variant="ghost"
                            size="icon"
                            className="text-destructive"
                            aria-label="حذف الفرع"
                            onClick={() => setPendingDelete({ kind: "branch", id: b.id, name: b.name })}
                          >
                            <Trash2 className="w-4 h-4" />
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                  {branches.length === 0 && (
                    <tr>
                      <td colSpan={6} className="p-6 text-center text-muted-foreground">
                        لا توجد فروع مضافة
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </TabsContent>

          <TabsContent value="warehouses" className="space-y-4 mt-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-base">إضافة مستودع جديد</CardTitle>
              </CardHeader>
              <CardContent className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <Input value={warehouseName} onChange={(e) => setWarehouseName(e.target.value)} placeholder="اسم المستودع" />
                <select
                  value={warehouseBranchId}
                  onChange={(e) => setWarehouseBranchId(e.target.value)}
                  className="border rounded-md px-3 bg-background text-sm h-10"
                >
                  <option value="">اختر الفرع التابع له</option>
                  {((branches as any[]) || []).map((b, idx) => (
                    <option key={`branches-b-id-${b.id || idx}-${idx}`} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
                <Input value={warehouseLocation} onChange={(e) => setWarehouseLocation(e.target.value)} placeholder="الموقع / الوصف" />
                <Button
                  onClick={() => addWarehouse.mutate()}
                  disabled={!warehouseName.trim() || addWarehouse.isPending}
                  className="gap-1"
                >
                  <Plus className="w-4 h-4" />
                  إضافة مستودع
                </Button>
              </CardContent>
            </Card>

            <div className="bg-card rounded-xl border overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 border-b">
                  <tr>
                    <th className="text-right p-3 font-semibold">المستودع</th>
                    <th className="text-right p-3 font-semibold">الفرع التابع</th>
                    <th className="text-right p-3 font-semibold">الموقع</th>
                    <th className="p-3 w-16"></th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {((warehouses as any[]) || []).map((w, idx) => (
                    <tr key={`branches-w-id-${w.id || idx}-${idx}`} className="hover:bg-muted/30">
                      <td className="p-3 font-medium flex items-center gap-2">
                        <Warehouse className="w-4 h-4 text-primary" />
                        {w.name}
                      </td>
                      <td className="p-3 text-muted-foreground">{w.branch_name ?? "عام"}</td>
                      <td className="p-3 text-muted-foreground">{w.location ?? "—"}</td>
                      <td className="p-3">
                        <Button
                          variant="ghost"
                          size="icon"
                          className="text-destructive"
                          aria-label="حذف المستودع"
                          onClick={() => setPendingDelete({ kind: "warehouse", id: w.id, name: w.name })}
                        >
                          <Trash2 className="w-4 h-4" />
                        </Button>
                      </td>
                    </tr>
                  ))}
                  {warehouses.length === 0 && (
                    <tr>
                      <td colSpan={4} className="p-6 text-center text-muted-foreground">
                        لا توجد مستودعات مضافة
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </TabsContent>
        </Tabs>

        <Dialog open={Boolean(pendingDelete)} onOpenChange={(open) => !open && setPendingDelete(null)}>
          <DialogContent dir="rtl">
            <DialogHeader>
              <DialogTitle>
                {pendingDelete?.kind === "branch" ? "تأكيد حذف الفرع" : "تأكيد حذف المستودع"}
              </DialogTitle>
              <DialogDescription>
                هل أنت متأكد من رغبتك في حذف «{pendingDelete?.name}»؟ لن يسمح النظام بالحذف إذا كانت هناك سجلات أو حركات مرتبطة.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter className="gap-2 sm:justify-start">
              <Button
                variant="destructive"
                disabled={delBranch.isPending || delWarehouse.isPending}
                onClick={() => {
                  if (!pendingDelete) return;
                  if (pendingDelete.kind === "branch") delBranch.mutate(pendingDelete.id);
                  else delWarehouse.mutate(pendingDelete.id);
                }}
              >
                تأكيد الحذف
              </Button>
              <Button variant="outline" onClick={() => setPendingDelete(null)}>
                إلغاء
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </AdminLayout>
  );
}
