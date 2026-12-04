import React, { useState, useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { AdminLayout } from "@/components/admin-layout";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useToast } from "@/hooks/use-toast";
import {
  Trash2,
  RotateCcw,
  Clock,
  Search,
  AlertTriangle,
  Settings,
  Save,
  RefreshCw,
  ShieldAlert,
  Plane,
  Hotel,
  Globe,
  Users,
  Bus,
  Truck,
  UserCheck,
  CheckCircle2,
  Timer,
  Eraser,
} from "lucide-react";

function fetchWithAuth<T>(url: string, options?: RequestInit): Promise<T> {
  const token =
    (typeof window !== "undefined"
      ? sessionStorage.getItem("pos_token") || localStorage.getItem("pos_token")
      : "") ?? "";
  return fetch(url, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options?.headers || {}),
    },
  }).then(async (res) => {
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || "حدث خطأ أثناء الاتصال بالخادم");
    }
    return res.json();
  });
}

const ENTITY_META: Record<string, { label: string; color: string; icon: any }> = {
  visa: { label: "تأشيرة", color: "bg-emerald-100 text-emerald-800 border-emerald-200", icon: Globe },
  customer: { label: "عميل", color: "bg-blue-100 text-blue-800 border-blue-200", icon: Users },
  hotel: { label: "حجز فندقي", color: "bg-purple-100 text-purple-800 border-purple-200", icon: Hotel },
  booking: { label: "تذكرة طيران", color: "bg-sky-100 text-sky-800 border-sky-200", icon: Plane },
  bus_booking: { label: "تذكرة نقل بري", color: "bg-amber-100 text-amber-800 border-amber-200", icon: Bus },
  transport: { label: "لوجستيات ونقل", color: "bg-indigo-100 text-indigo-800 border-indigo-200", icon: Truck },
  passenger: { label: "مسافر", color: "bg-teal-100 text-teal-800 border-teal-200", icon: UserCheck },
};

function formatRemainingTime(expiresAt?: string | null): { text: string; urgent: boolean } {
  if (!expiresAt) return { text: "محفوظ بدون حذف تلقائي", urgent: false };
  const diffMs = new Date(expiresAt).getTime() - Date.now();
  if (Number.isNaN(diffMs)) return { text: "مجدول للحذف", urgent: false };
  if (diffMs <= 0) return { text: "قيد التنظيف التلقائي الآن", urgent: true };
  const totalMins = Math.floor(diffMs / 60000);
  if (totalMins < 60) {
    return { text: `متبقي ${Math.max(1, totalMins)} دقيقة`, urgent: totalMins <= 15 };
  }
  const totalHours = Math.floor(totalMins / 60);
  if (totalHours < 48) {
    return { text: `متبقي ${totalHours} ساعة`, urgent: totalHours <= 4 };
  }
  const days = Math.floor(totalHours / 24);
  return { text: `متبقي ${days} يوم`, urgent: false };
}

export function RecycleBinSettingsPanel() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [autoPurge, setAutoPurge] = useState(true);
  const [retentionValue, setRetentionValue] = useState<number>(30);
  const [retentionUnit, setRetentionUnit] = useState<"minutes" | "hours" | "days">("days");

  const { data: settingsData, isLoading } = useQuery<any>({
    queryKey: ["recycle-bin-settings"],
    queryFn: () => fetchWithAuth("/api/recycle-bin/settings"),
  });

  useEffect(() => {
    if (settingsData) {
      setAutoPurge(Boolean(settingsData.auto_purge_enabled));
      setRetentionValue(Number(settingsData.retention_value || 30));
      setRetentionUnit((settingsData.retention_unit as any) || "days");
    }
  }, [settingsData]);

  const saveMutation = useMutation({
    mutationFn: () =>
      fetchWithAuth("/api/recycle-bin/settings", {
        method: "PUT",
        body: JSON.stringify({
          auto_purge_enabled: autoPurge,
          retention_value: Math.max(1, Number(retentionValue || 1)),
          retention_unit: retentionUnit,
        }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["recycle-bin-settings"] });
      qc.invalidateQueries({ queryKey: ["recycle-bin"] });
      toast({
        title: "تم حفظ إعدادات سلة المحذوفات بنجاح ✅",
        description: autoPurge
          ? `سيتم الحذف النهائي التلقائي للملفات بعد مرور ${retentionValue} ${
              retentionUnit === "minutes" ? "دقيقة" : retentionUnit === "hours" ? "ساعة" : "يوم"
            }.`
          : "تم إيقاف الحذف التلقائي، وستبقى المحذوفات محفوظة في السلة حتى تقوم بحذفها يدوياً.",
      });
    },
    onError: (err: any) => {
      toast({
        variant: "destructive",
        title: "تعذر حفظ الإعدادات",
        description: err?.message,
      });
    },
  });

  const runPurgeMutation = useMutation({
    mutationFn: () => fetchWithAuth("/api/recycle-bin/run-purge", { method: "POST" }),
    onSuccess: (res: any) => {
      qc.invalidateQueries({ queryKey: ["recycle-bin"] });
      toast({
        title: "تم فحص وتنظيف العناصر المنتهية",
        description: res?.purgedCount
          ? `تم حذف ${res.purgedCount} سجل منتهي الصلاحية نهائياً.`
          : "لا توجد عناصر منتهية الصلاحية حالياً.",
      });
    },
  });

  return (
    <Card className="border-slate-200 shadow-sm rounded-2xl overflow-hidden bg-white">
      <CardHeader className="bg-slate-50 border-b border-slate-200">
        <CardTitle className="text-base font-black text-slate-900 flex items-center gap-2">
          <Timer className="w-5 h-5 text-rose-600" />
          <span>إعدادات المحذوفات ومؤقت الحذف التلقائي من السلة</span>
        </CardTitle>
        <CardDescription className="text-xs text-slate-500">
          تحكم بالمدة الزمنية التي تبقى فيها المعاملات والعملاء والتذاكر في سلة المحذوفات قبل مسحها نهائياً من قاعدة البيانات.
        </CardDescription>
      </CardHeader>
      <CardContent className="p-5 space-y-5 text-xs">
        {isLoading ? (
          <div className="py-8 text-center text-slate-400">جاري تحميل إعدادات المحذوفات...</div>
        ) : (
          <>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-xl bg-slate-50 border border-slate-200">
              <div>
                <div className="font-black text-slate-900 text-sm">تفعيل الحذف التلقائي من سلة المحذوفات</div>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  يقوم مجدول النظام بفحص السلة كل 60 ثانية وحذف العناصر التي انتهت مدة بقائها تلقائياً.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAutoPurge((v) => !v)}
                className={`px-4 py-2 rounded-xl font-black text-xs transition-all cursor-pointer ${
                  autoPurge
                    ? "bg-emerald-600 text-white shadow-sm"
                    : "bg-slate-200 text-slate-700"
                }`}
              >
                {autoPurge ? "مفعل 🟢" : "معطل (حفظ دائم) ⏸️"}
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="font-bold text-slate-800 block">المدة الزمنية قبل الحذف النهائي</label>
                <div className="flex items-center gap-2">
                  <Input
                    type="number"
                    min={1}
                    max={3650}
                    disabled={!autoPurge}
                    value={retentionValue}
                    onChange={(e) => setRetentionValue(Math.max(1, Number(e.target.value || 1)))}
                    className="h-10 font-mono font-bold text-sm w-32 bg-white"
                  />
                  <select
                    disabled={!autoPurge}
                    value={retentionUnit}
                    onChange={(e) => setRetentionUnit(e.target.value as any)}
                    className="h-10 flex-1 rounded-md border border-input bg-white px-3 text-xs font-bold"
                  >
                    <option value="minutes">دقيقة (Minutes)</option>
                    <option value="hours">ساعة (Hours)</option>
                    <option value="days">يوم (Days)</option>
                  </select>
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="font-bold text-slate-800 block">خيارات سريعة جاهزة</label>
                <div className="flex flex-wrap gap-1.5">
                  {[
                    { label: "30 دقيقة", v: 30, u: "minutes" as const },
                    { label: "24 ساعة", v: 24, u: "hours" as const },
                    { label: "7 أيام", v: 7, u: "days" as const },
                    { label: "30 يوماً", v: 30, u: "days" as const },
                    { label: "90 يوماً", v: 90, u: "days" as const },
                  ].map((preset) => (
                    <Button
                      key={preset.label}
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={!autoPurge}
                      onClick={() => {
                        setRetentionValue(preset.v);
                        setRetentionUnit(preset.u);
                      }}
                      className={`h-8 text-[11px] font-bold ${
                        autoPurge && retentionValue === preset.v && retentionUnit === preset.u
                          ? "border-rose-500 bg-rose-50 text-rose-800"
                          : ""
                      }`}
                    >
                      {preset.label}
                    </Button>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-100">
              <Button
                type="button"
                variant="outline"
                onClick={() => runPurgeMutation.mutate()}
                disabled={runPurgeMutation.isPending}
                className="text-xs font-bold gap-1.5"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${runPurgeMutation.isPending ? "animate-spin" : ""}`} />
                تنفيذ فحص التنظيف الآن
              </Button>
              <Button
                type="button"
                onClick={() => saveMutation.mutate()}
                disabled={saveMutation.isPending}
                className="bg-rose-600 hover:bg-rose-700 text-white font-black text-xs gap-1.5 px-6"
              >
                <Save className="w-4 h-4" />
                {saveMutation.isPending ? "جاري الحفظ..." : "حفظ وقت حذف الملفات"}
              </Button>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

export default function RecycleBinPage() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [entityFilter, setEntityFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [confirmPermanentItem, setConfirmPermanentItem] = useState<any | null>(null);
  const [confirmEmptyOpen, setConfirmEmptyOpen] = useState(false);

  const { data, isLoading, refetch } = useQuery<{ items: any[]; total: number; settings: any }>({
    queryKey: ["recycle-bin", entityFilter, search],
    queryFn: () => {
      const q = new URLSearchParams();
      if (entityFilter !== "all") q.set("entity_type", entityFilter);
      if (search.trim()) q.set("search", search.trim());
      return fetchWithAuth(`/api/recycle-bin?${q.toString()}`);
    },
    refetchInterval: 30000,
  });

  const items = data?.items || [];

  const restoreMutation = useMutation({
    mutationFn: (id: number) => fetchWithAuth(`/api/recycle-bin/${id}/restore`, { method: "POST" }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["recycle-bin"] });
      qc.invalidateQueries({ queryKey: ["travel-visas"] });
      qc.invalidateQueries({ queryKey: ["customers-list"] });
      qc.invalidateQueries({ queryKey: ["travel-hotels"] });
      qc.invalidateQueries({ queryKey: ["travel-bookings"] });
      qc.invalidateQueries({ queryKey: ["travel-bus-bookings"] });
      qc.invalidateQueries({ queryKey: ["travel-transports"] });
      qc.invalidateQueries({ queryKey: ["travel-passengers"] });
      toast({
        title: "تمت الاستعادة والتراجع بنجاح ↩️✅",
        description: "تمت إعادة السجل وقيوده وروابطه إلى النظام بنجاح.",
      });
    },
    onError: (err: any) => {
      toast({ variant: "destructive", title: "فشل الاستعادة", description: err?.message });
    },
  });

  const permanentDeleteMutation = useMutation({
    mutationFn: (id: number) => fetchWithAuth(`/api/recycle-bin/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["recycle-bin"] });
      setConfirmPermanentItem(null);
      toast({ title: "تم الحذف النهائي بنجاح", description: "تمت إزالة العنصر نهائياً من السلة." });
    },
    onError: (err: any) => {
      toast({ variant: "destructive", title: "تعذر الحذف النهائي", description: err?.message });
    },
  });

  const emptyBinMutation = useMutation({
    mutationFn: () => fetchWithAuth("/api/recycle-bin/empty", { method: "POST" }),
    onSuccess: (res: any) => {
      qc.invalidateQueries({ queryKey: ["recycle-bin"] });
      setConfirmEmptyOpen(false);
      toast({
        title: "تم إفراغ سلة المحذوفات 🗑️",
        description: `تم حذف ${res?.purged || 0} سجل نهائياً.`,
      });
    },
  });

  return (
    <AdminLayout>
      <div className="space-y-5" dir="rtl">
        {/* Header */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 bg-white p-4 rounded-2xl border border-slate-200 shadow-xs">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-rose-50 border border-rose-200 text-rose-600 flex items-center justify-center">
              <Trash2 className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-xl font-black text-slate-900">سلة المحذوفات وإعدادات الحذف التلقائي</h1>
              <p className="text-xs text-slate-500">
                استعرض جميع التأشيرات، العملاء، حجوزات الفنادق، تذاكر الطيران والنقل البري المحذوفة مع إمكانية التراجع الكامل أو ضبط مؤقت الحذف التلقائي.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => refetch()} className="gap-1.5 text-xs font-bold">
              <RefreshCw className="w-3.5 h-3.5" /> تحديث
            </Button>
            {items.length > 0 && (
              <Button
                variant="destructive"
                size="sm"
                onClick={() => setConfirmEmptyOpen(true)}
                className="gap-1.5 text-xs font-bold"
              >
                <Eraser className="w-3.5 h-3.5" /> إفراغ السلة ({items.length})
              </Button>
            )}
          </div>
        </div>

        <Tabs defaultValue="items">
          <TabsList className="bg-white border border-slate-200 p-1 rounded-xl h-auto">
            <TabsTrigger value="items" className="gap-1.5 py-2 px-4 text-xs font-bold">
              <Trash2 className="w-4 h-4 text-rose-600" />
              العناصر المحذوفة ({items.length})
            </TabsTrigger>
            <TabsTrigger value="settings" className="gap-1.5 py-2 px-4 text-xs font-bold">
              <Settings className="w-4 h-4 text-slate-700" />
              إعدادات المحذوفات والمؤقت
            </TabsTrigger>
          </TabsList>

          <TabsContent value="items" className="space-y-4 mt-4">
            {/* Filters */}
            <div className="bg-white p-3.5 rounded-2xl border border-slate-200 flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {[
                  { id: "all", label: "الكل" },
                  { id: "visa", label: "التأشيرات" },
                  { id: "customer", label: "العملاء" },
                  { id: "hotel", label: "الفنادق" },
                  { id: "booking", label: "تذاكر الطيران" },
                  { id: "bus_booking", label: "النقل البري (الباصات)" },
                  { id: "transport", label: "اللوجستيات" },
                  { id: "passenger", label: "المسافرين" },
                ].map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setEntityFilter(f.id)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                      entityFilter === f.id
                        ? "bg-slate-900 text-white shadow-xs"
                        : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
              <div className="relative w-full lg:w-72">
                <Search className="w-4 h-4 text-slate-400 absolute right-3 top-2.5" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="بحث بالاسم، الرقم المرجعي، سبب الحذف..."
                  className="pr-9 h-9 text-xs bg-slate-50"
                />
              </div>
            </div>

            {/* Items List */}
            {isLoading ? (
              <div className="bg-white rounded-2xl border p-12 text-center text-xs text-slate-500">
                جاري تحميل محتويات سلة المحذوفات...
              </div>
            ) : items.length === 0 ? (
              <Card className="rounded-2xl border-dashed border-2 border-slate-200 bg-white">
                <CardContent className="py-14 text-center space-y-2">
                  <CheckCircle2 className="w-10 h-10 text-emerald-500 mx-auto" />
                  <div className="text-sm font-black text-slate-800">سلة المحذوفات فارغة تماماً</div>
                  <p className="text-xs text-slate-500">أي سجل تقوم بحذفه سيظهر هنا مع كافة تفاصيله وإمكانية استعادته فوراً.</p>
                </CardContent>
              </Card>
            ) : (
              <div className="grid grid-cols-1 gap-3">
                {items.map((item: any) => {
                  const meta = ENTITY_META[item.entity_type] || {
                    label: item.entity_type,
                    color: "bg-slate-100 text-slate-700 border-slate-200",
                    icon: Trash2,
                  };
                  const Icon = meta.icon;
                  const rem = formatRemainingTime(item.expires_at);
                  const impactReasons = Array.isArray(item.impact_reasons) ? item.impact_reasons : [];

                  return (
                    <Card key={item.id} className="rounded-2xl border-slate-200 shadow-xs bg-white hover:border-slate-300 transition-all">
                      <CardContent className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                        <div className="space-y-2 flex-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge variant="outline" className={`text-[11px] font-bold gap-1 ${meta.color}`}>
                              <Icon className="w-3.5 h-3.5" />
                              {meta.label}
                            </Badge>
                            <span className="text-sm font-black text-slate-900 truncate">{item.title}</span>
                            {item.reference_no && (
                              <Badge className="bg-slate-100 text-slate-700 border border-slate-200 font-mono text-[10px]">
                                {item.reference_no}
                              </Badge>
                            )}
                            <Badge
                              variant="outline"
                              className={`text-[10px] font-bold gap-1 ${
                                rem.urgent
                                  ? "bg-rose-50 text-rose-700 border-rose-300"
                                  : "bg-amber-50 text-amber-800 border-amber-200"
                              }`}
                            >
                              <Clock className="w-3 h-3" />
                              {rem.text}
                            </Badge>
                          </div>

                          <div className="text-xs text-slate-600 flex flex-wrap items-center gap-x-4 gap-y-1">
                            <span>{item.subtitle}</span>
                            {Number(item.financial_impact || 0) > 0 && (
                              <span className="font-mono font-bold text-slate-800">
                                القيمة: {Number(item.financial_impact).toLocaleString()}
                              </span>
                            )}
                            <span className="text-[11px] text-slate-400">
                              حُذف بواسطة: {item.deleted_by_name || "النظام"} • {item.deleted_at}
                            </span>
                          </div>

                          {item.delete_reason && (
                            <div className="text-[11px] text-slate-700 bg-slate-50 px-2.5 py-1.5 rounded-lg border border-slate-100">
                              <strong>سبب الحذف:</strong> {item.delete_reason}
                            </div>
                          )}

                          {impactReasons.length > 0 && (
                            <div className="flex flex-wrap gap-1.5 pt-0.5">
                              {impactReasons.slice(0, 3).map((r: any, i: number) => (
                                <span
                                  key={`bin-imp-${item.id}-${i}`}
                                  className="text-[10px] px-2 py-0.5 rounded-md bg-rose-50 text-rose-800 border border-rose-100 flex items-center gap-1"
                                >
                                  <AlertTriangle className="w-2.5 h-2.5" />
                                  {r.title}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>

                        <div className="flex items-center gap-2 shrink-0 self-end lg:self-center">
                          <Button
                            size="sm"
                            onClick={() => restoreMutation.mutate(item.id)}
                            disabled={restoreMutation.isPending}
                            className="bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs gap-1.5 shadow-sm"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            تراجع واستعادة
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setConfirmPermanentItem(item)}
                            className="border-red-200 text-red-700 hover:bg-red-50 font-bold text-xs gap-1"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            حذف نهائي
                          </Button>
                        </div>
                      </CardContent>
                    </Card>
                  );
                })}
              </div>
            )}
          </TabsContent>

          <TabsContent value="settings" className="mt-4">
            <RecycleBinSettingsPanel />
          </TabsContent>
        </Tabs>

        {/* Confirm Permanent Delete Dialog */}
        <Dialog open={Boolean(confirmPermanentItem)} onOpenChange={(o) => !o && setConfirmPermanentItem(null)}>
          <DialogContent dir="rtl" className="max-w-md rounded-2xl">
            <DialogHeader>
              <DialogTitle className="text-red-700 font-black flex items-center gap-2 text-base">
                <ShieldAlert className="w-5 h-5" /> تأكيد الحذف النهائي الدائم
              </DialogTitle>
              <DialogDescription className="text-xs text-slate-600 pt-1">
                هل أنت متأكد من مسح "{confirmPermanentItem?.title}" نهائياً من سلة المحذوفات؟ لن يمكن التراجع أو الاستعادة بعد هذه الخطوة.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter className="gap-2 pt-2">
              <Button variant="outline" size="sm" onClick={() => setConfirmPermanentItem(null)}>
                إلغاء
              </Button>
              <Button
                variant="destructive"
                size="sm"
                disabled={permanentDeleteMutation.isPending}
                onClick={() => confirmPermanentItem && permanentDeleteMutation.mutate(confirmPermanentItem.id)}
                className="font-bold"
              >
                حذف نهائي لا رجعة فيه
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Confirm Empty Bin Dialog */}
        <Dialog open={confirmEmptyOpen} onOpenChange={setConfirmEmptyOpen}>
          <DialogContent dir="rtl" className="max-w-md rounded-2xl">
            <DialogHeader>
              <DialogTitle className="text-red-700 font-black flex items-center gap-2 text-base">
                <ShieldAlert className="w-5 h-5" /> تأكيد إفراغ سلة المحذوفات بالكامل
              </DialogTitle>
              <DialogDescription className="text-xs text-slate-600 pt-1">
                سيتم مسح جميع العناصر ({items.length}) الموجودة في سلة المحذوفات نهائياً دون إمكانية الاستعادة.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter className="gap-2 pt-2">
              <Button variant="outline" size="sm" onClick={() => setConfirmEmptyOpen(false)}>
                إلغاء
              </Button>
              <Button
                variant="destructive"
                size="sm"
                disabled={emptyBinMutation.isPending}
                onClick={() => emptyBinMutation.mutate()}
                className="font-bold"
              >
                تأكيد إفراغ السلة نهائياً
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </AdminLayout>
  );
}
