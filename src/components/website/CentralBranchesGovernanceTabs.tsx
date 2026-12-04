import React, { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import {
  BarChart3,
  Building2,
  CheckCircle2,
  ExternalLink,
  FileText,
  Globe,
  History,
  Lock,
  Plus,
  RefreshCw,
  Save,
  Settings2,
  ShieldCheck,
  Trash2,
  Users,
  XCircle,
} from "lucide-react";

async function hqFetch<T>(url: string, options?: RequestInit): Promise<T> {
  const token =
    typeof window !== "undefined"
      ? sessionStorage.getItem("pos_token") || localStorage.getItem("pos_token") || ""
      : "";
  const res = await fetch(url, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      ...options?.headers,
    },
  });
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || "تعذر تنفيذ العملية على الخادم");
  }
  return data;
}

function fmtNum(val: number | string | undefined, decimals = 2) {
  return Number(val ?? 0).toLocaleString("en-US", {
    minimumFractionDigits: 0,
    maximumFractionDigits: decimals,
  });
}

// ============================================================================
// 1. CENTRAL BRANCHES & POLICIES TAB
// ============================================================================
export function CentralBranchesTab() {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [policyModalBranch, setPolicyModalBranch] = useState<any | null>(null);
  const [policyForm, setPolicyForm] = useState<any>({});

  const { data: branches = [], isLoading, refetch } = useQuery<any[]>({
    queryKey: ["hq-website-branches"],
    queryFn: () => hqFetch<any[]>("/api/admin/website/central/branches"),
  });

  const updatePolicyMutation = useMutation({
    mutationFn: ({ branchId, payload }: { branchId: number; payload: any }) =>
      hqFetch(`/api/admin/website/central/branches/${branchId}/policy`, {
        method: "PUT",
        body: JSON.stringify(payload),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["hq-website-branches"] });
      qc.invalidateQueries({ queryKey: ["public-website-config"] });
      qc.invalidateQueries({ queryKey: ["hq-website-report"] });
      setPolicyModalBranch(null);
      toast({ title: "تم حفظ سياسات الفرع", description: "تم تطبيق السياسات وإثباتها في سجل التدقيق" });
    },
    onError: (err: any) => {
      toast({ variant: "destructive", title: "تعذر التحديث", description: err?.message });
    },
  });

  const openPolicyEditor = (b: any) => {
    setPolicyModalBranch(b);
    setPolicyForm({
      country: b.country || "المملكة العربية السعودية",
      country_code: b.country_code || "SA",
      country_flag: b.country_flag || "🇸🇦",
      city: b.city || "",
      branch_group: b.branch_group || "default",
      currency_code: b.currency_code || b.base_currency || "SAR",
      website_enabled: Boolean(b.website_enabled),
      website_is_default: Boolean(b.website_is_default),
      tax_enabled: Boolean(b.tax_enabled),
      tax_rate: Number(b.tax_rate ?? 0),
      service_fee: Number(b.service_fee ?? 0),
      service_fee_type: b.service_fee_type || "fixed",
      working_hours: b.wbc_working_hours || b.working_hours || "09:00 ص - 10:00 م",
      allow_price_override: Boolean(b.allow_price_override),
      allow_service_customization: Boolean(b.allow_service_customization),
      allow_local_content: Boolean(b.allow_local_content),
      allow_local_offers: Boolean(b.allow_local_offers),
      content_approval_required: Boolean(b.content_approval_required),
    });
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200">
        <div>
          <h2 className="text-base font-bold text-slate-900">فروع الموقع الإلكتروني الموحد والسياسات المركزية</h2>
          <p className="text-xs text-slate-500">
            تحكم مركزي كامل في ظهور كل فرع بالموقع العام، عملته الافتراضية، الضرائب، وصلاحيات الاستقلالية.
          </p>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={() => refetch()} className="gap-1.5 text-xs">
          <RefreshCw className="w-3.5 h-3.5" />
          تحديث القائمة
        </Button>
      </div>

      {isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-52 rounded-xl bg-slate-100 animate-pulse" />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {branches.map((b) => (
            <div key={b.id} className="border border-slate-200 rounded-xl p-4 bg-white space-y-4 flex flex-col justify-between">
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-lg">{b.country_flag || "🌐"}</span>
                      <h3 className="font-bold text-sm text-slate-900 truncate">{b.name}</h3>
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5 flex flex-wrap items-center gap-1.5">
                      <span className="font-mono">{b.code}</span>
                      <span>·</span>
                      <span>{b.country || "—"}</span>
                      <span>·</span>
                      <span className="font-mono font-bold text-slate-800">{b.currency_code}</span>
                      {b.website_is_default && (
                        <>
                          <span>·</span>
                          <span className="text-blue-700 font-bold">افتراضي للموقع</span>
                        </>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Switch
                      checked={Boolean(b.website_enabled)}
                      onCheckedChange={(checked) =>
                        updatePolicyMutation.mutate({
                          branchId: b.id,
                          payload: { website_enabled: checked },
                        })
                      }
                      title="تفعيل ظهور الفرع في الموقع العام"
                    />
                  </div>
                </div>

                {/* Branch Mini KPIs */}
                <div className="grid grid-cols-3 gap-2 p-2.5 rounded-lg bg-slate-50 border border-slate-200/80 text-center">
                  <div>
                    <div className="text-[10px] text-slate-500">الحجوزات</div>
                    <div className="text-sm font-bold text-slate-900 tabular-nums">{b.stats?.total_bookings || 0}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500">مؤكدة</div>
                    <div className="text-sm font-bold text-emerald-700 tabular-nums">{b.stats?.confirmed_bookings || 0}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500">المبيعات</div>
                    <div className="text-xs font-bold text-slate-900 tabular-nums truncate">
                      {fmtNum(b.stats?.confirmed_revenue)} {b.currency_code}
                    </div>
                  </div>
                </div>

                {/* Policy Matrix Summary */}
                <div className="text-[11px] text-slate-600 space-y-1">
                  <div className="flex items-center justify-between">
                    <span>تعديل الأسعار:</span>
                    <strong className={b.allow_price_override ? "text-emerald-700" : "text-amber-700"}>
                      {b.allow_price_override ? "مسموح" : "مقفل"}
                    </strong>
                  </div>
                  <div className="flex items-center justify-between">
                    <span>تخصيص الخدمات:</span>
                    <strong className={b.allow_service_customization ? "text-emerald-700" : "text-amber-700"}>
                      {b.allow_service_customization ? "مسموح" : "مقفل"}
                    </strong>
                  </div>
                  <div className="flex items-center justify-between">
                    <span>اعتماد المحتوى قبل النشر:</span>
                    <strong className={b.content_approval_required ? "text-blue-700" : "text-slate-600"}>
                      {b.content_approval_required ? "إلزامي من الإدارة" : "نشر مباشر"}
                    </strong>
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 pt-3 border-t border-slate-100">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => openPolicyEditor(b)}
                  className="text-xs gap-1.5 flex-1"
                >
                  <Settings2 className="w-3.5 h-3.5" />
                  تعديل السياسات
                </Button>
                <a
                  href={`/branch-website?branchId=${b.id}`}
                  className="inline-flex items-center justify-center gap-1 px-3 h-8 rounded-md bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition-colors"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  لوحة الفرع
                </a>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Policy Modal */}
      <Dialog open={Boolean(policyModalBranch)} onOpenChange={(v) => !v && setPolicyModalBranch(null)}>
        <DialogContent dir="rtl" className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              سياسات الموقع الإلكتروني للفرع: {policyModalBranch?.country_flag || ""} {policyModalBranch?.name}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1">
                <label className="font-semibold text-slate-700">الدولة</label>
                <Input value={policyForm.country || ""} onChange={(e) => setPolicyForm({ ...policyForm, country: e.target.value })} />
              </div>
              <div className="space-y-1">
                <label className="font-semibold text-slate-700">المدينة</label>
                <Input value={policyForm.city || ""} onChange={(e) => setPolicyForm({ ...policyForm, city: e.target.value })} />
              </div>
              <div className="space-y-1">
                <label className="font-semibold text-slate-700">علم ورمز الدولة</label>
                <div className="flex gap-2">
                  <Input
                    className="w-16 text-center"
                    value={policyForm.country_flag || ""}
                    onChange={(e) => setPolicyForm({ ...policyForm, country_flag: e.target.value })}
                  />
                  <Input
                    dir="ltr"
                    className="font-mono uppercase"
                    value={policyForm.country_code || ""}
                    onChange={(e) => setPolicyForm({ ...policyForm, country_code: e.target.value.toUpperCase() })}
                  />
                </div>
              </div>
              <div className="space-y-1">
                <label className="font-semibold text-slate-700">العملة الأساسية للفرع</label>
                <select
                  value={policyForm.currency_code || "SAR"}
                  onChange={(e) => setPolicyForm({ ...policyForm, currency_code: e.target.value })}
                  className="w-full h-10 rounded-lg border border-slate-300 px-3 bg-white font-mono"
                >
                  <option value="SAR">SAR - ريال سعودي</option>
                  <option value="JOD">JOD - دينار أردني</option>
                  <option value="YER">YER - ريال يمني</option>
                  <option value="AED">AED - درهم إماراتي</option>
                  <option value="KWD">KWD - دينار كويتي</option>
                  <option value="EGP">EGP - جنيه مصري</option>
                  <option value="USD">USD - دولار أمريكي</option>
                </select>
              </div>
              <div className="space-y-1">
                <label className="font-semibold text-slate-700">المجموعة الإقليمية (Branch Group)</label>
                <Input
                  value={policyForm.branch_group || "default"}
                  onChange={(e) => setPolicyForm({ ...policyForm, branch_group: e.target.value })}
                  placeholder="مثال: gulf, levant, yemen"
                />
              </div>
              <div className="space-y-1">
                <label className="font-semibold text-slate-700">ساعات الدوام</label>
                <Input value={policyForm.working_hours || ""} onChange={(e) => setPolicyForm({ ...policyForm, working_hours: e.target.value })} />
              </div>
              <div className="space-y-1">
                <label className="font-semibold text-slate-700">نسبة الضريبة %</label>
                <Input
                  type="number"
                  step="0.5"
                  value={policyForm.tax_rate ?? 0}
                  onChange={(e) => setPolicyForm({ ...policyForm, tax_rate: Number(e.target.value) })}
                />
              </div>
              <div className="space-y-1">
                <label className="font-semibold text-slate-700">رسوم الخدمة</label>
                <Input
                  type="number"
                  step="0.5"
                  value={policyForm.service_fee ?? 0}
                  onChange={(e) => setPolicyForm({ ...policyForm, service_fee: Number(e.target.value) })}
                />
              </div>
              <div className="space-y-1">
                <label className="font-semibold text-slate-700">نوع رسوم الخدمة</label>
                <select
                  value={policyForm.service_fee_type || "fixed"}
                  onChange={(e) => setPolicyForm({ ...policyForm, service_fee_type: e.target.value })}
                  className="w-full h-10 rounded-lg border border-slate-300 px-3 bg-white"
                >
                  <option value="fixed">مبلغ ثابت بعملة الفرع</option>
                  <option value="percent">نسبة مئوية %</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2 border-t border-slate-100">
              {[
                { key: "website_enabled", label: "الفرع مفعل وظاهر للزوار في الموقع" },
                { key: "website_is_default", label: "تعيين كفرع افتراضي للموقع العام" },
                { key: "tax_enabled", label: "تفعيل احتساب ضريبة القيمة المضافة للفرع" },
                { key: "allow_price_override", label: "السماح للفرع بتعديل الأسعار والعروض المالية" },
                { key: "allow_service_customization", label: "السماح للفرع بتفعيل/تعطيل الخدمات الاختيارية" },
                { key: "allow_local_content", label: "السماح للفرع بإدارة المحتوى والبنرات المحلية" },
                { key: "allow_local_offers", label: "السماح للفرع بإنشاء عروض وأكواد خصم محلية" },
                { key: "content_approval_required", label: "إلزام اعتماد الإدارة الرئيسية قبل نشر محتوى الفرع" },
              ].map((item) => (
                <label
                  key={item.key}
                  className="flex items-center justify-between gap-2 p-2.5 rounded-lg border border-slate-200 bg-slate-50/70 cursor-pointer"
                >
                  <span className="font-medium text-slate-800">{item.label}</span>
                  <Switch
                    checked={Boolean(policyForm[item.key])}
                    onCheckedChange={(v) => setPolicyForm({ ...policyForm, [item.key]: v })}
                  />
                </label>
              ))}
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPolicyModalBranch(null)}>
              إلغاء
            </Button>
            <Button
              disabled={updatePolicyMutation.isPending}
              onClick={() => updatePolicyMutation.mutate({ branchId: policyModalBranch.id, payload: policyForm })}
              className="bg-blue-600 hover:bg-blue-700 text-white gap-1.5"
            >
              <Save className="w-4 h-4" />
              حفظ وتطبيق السياسات
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ============================================================================
// 2. CENTRAL SCOPED CMS & APPROVAL QUEUE TAB
// ============================================================================
export function CentralCmsHubTab() {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [scopeFilter, setScopeFilter] = useState("all");
  const [modalOpen, setModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<any | null>(null);
  const [reviewTarget, setReviewTarget] = useState<any | null>(null);
  const [reviewNotes, setReviewNotes] = useState("");
  const [form, setForm] = useState({
    content_type: "announcement",
    scope_type: "global",
    branch_id: "",
    branch_group: "default",
    title: "",
    subtitle: "",
    body: "",
    badge: "",
    link_url: "",
    status: "published",
    publish_at: "",
    unpublish_at: "",
    is_locked_by_hq: false,
  });

  const { data: branches = [] } = useQuery<any[]>({
    queryKey: ["hq-website-branches"],
    queryFn: () => hqFetch<any[]>("/api/admin/website/central/branches"),
  });

  const { data: contents = [], isLoading } = useQuery<any[]>({
    queryKey: ["hq-website-contents", scopeFilter],
    queryFn: () =>
      hqFetch<any[]>(
        `/api/admin/website/central/contents${scopeFilter !== "all" ? `?scope_type=${scopeFilter}` : ""}`
      ),
  });

  const pendingReviewItems = useMemo(
    () => contents.filter((c) => c.status === "pending_review"),
    [contents]
  );

  const saveContentMutation = useMutation({
    mutationFn: () => {
      const payload = {
        ...form,
        branch_id: form.scope_type === "branch" && form.branch_id ? Number(form.branch_id) : null,
      };
      if (editingItem?.id) {
        return hqFetch(`/api/admin/website/central/contents/${editingItem.id}`, {
          method: "PUT",
          body: JSON.stringify(payload),
        });
      }
      return hqFetch("/api/admin/website/central/contents", {
        method: "POST",
        body: JSON.stringify(payload),
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["hq-website-contents"] });
      qc.invalidateQueries({ queryKey: ["public-website-config"] });
      setModalOpen(false);
      setEditingItem(null);
      toast({ title: "تم حفظ المحتوى بنجاح" });
    },
    onError: (err: any) => toast({ variant: "destructive", title: "خطأ", description: err?.message }),
  });

  const deleteContentMutation = useMutation({
    mutationFn: (id: number) => hqFetch(`/api/admin/website/central/contents/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["hq-website-contents"] });
      qc.invalidateQueries({ queryKey: ["public-website-config"] });
      toast({ title: "تم حذف المحتوى" });
    },
    onError: (err: any) => toast({ variant: "destructive", title: "خطأ", description: err?.message }),
  });

  const reviewContentMutation = useMutation({
    mutationFn: ({ id, decision, review_notes }: { id: number; decision: "approve" | "reject"; review_notes: string }) =>
      hqFetch(`/api/admin/website/central/contents/${id}/review`, {
        method: "POST",
        body: JSON.stringify({ decision, review_notes }),
      }),
    onSuccess: (_res, vars) => {
      qc.invalidateQueries({ queryKey: ["hq-website-contents"] });
      qc.invalidateQueries({ queryKey: ["public-website-config"] });
      setReviewTarget(null);
      setReviewNotes("");
      toast({
        title: vars.decision === "approve" ? "تم اعتماد ونشر محتوى الفرع" : "تم رفض المحتوى وإعادته للفرع",
      });
    },
    onError: (err: any) => toast({ variant: "destructive", title: "تعذر المراجعة", description: err?.message }),
  });

  return (
    <div className="space-y-6">
      {/* Pending Approval Queue */}
      <div className="border border-amber-200 bg-amber-50/50 rounded-xl p-4 space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              طابور اعتماد محتوى الفروع ({pendingReviewItems.length})
            </h3>
            <p className="text-xs text-slate-600">
              المحتويات المرسلة من الفروع التي يتطلب نشرها موافقة الإدارة الرئيسية.
            </p>
          </div>
        </div>
        {pendingReviewItems.length === 0 ? (
          <p className="text-xs text-slate-500">لا توجد طلبات محتوى معلقة بانتظار المراجعة حالياً.</p>
        ) : (
          <div className="space-y-2">
            {pendingReviewItems.map((item) => (
              <div
                key={item.id}
                className="bg-white border border-amber-200 rounded-lg p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-bold text-slate-900">{item.title}</span>
                    <span className="text-slate-400">·</span>
                    <span className="font-semibold text-blue-700">
                      {item.country_flag || "🏢"} {item.branch_name || `فرع #${item.branch_id}`}
                    </span>
                    <span className="text-slate-400">·</span>
                    <span className="text-slate-500">{item.content_type}</span>
                  </div>
                  {item.subtitle && <p className="text-xs text-slate-600">{item.subtitle}</p>}
                  {item.body && <p className="text-[11px] text-slate-500 line-clamp-2">{item.body}</p>}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => reviewContentMutation.mutate({ id: item.id, decision: "approve", review_notes: "" })}
                    className="bg-emerald-600 hover:bg-emerald-700 text-white h-8 text-xs gap-1"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    اعتماد ونشر
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setReviewTarget(item);
                      setReviewNotes("");
                    }}
                    className="border-rose-200 text-rose-700 hover:bg-rose-50 h-8 text-xs gap-1"
                  >
                    <XCircle className="w-3.5 h-3.5" />
                    رفض بملاحظة
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* All Scoped Contents */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-slate-900">إدارة المحتوى الموزع (عام / مجموعة فروع / فرع محدد)</h3>
            <p className="text-xs text-slate-500">يتم دمج المحتوى العام مع محتوى الفرع تلقائياً عند التصفح في الموقع.</p>
          </div>
          <div className="flex items-center gap-2">
            <select
              value={scopeFilter}
              onChange={(e) => setScopeFilter(e.target.value)}
              className="h-9 rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium"
            >
              <option value="all">جميع النطاقات</option>
              <option value="global">عام لجميع الفروع</option>
              <option value="branch_group">مجموعة فروع</option>
              <option value="branch">فرع محدد</option>
            </select>
            <Button
              type="button"
              size="sm"
              onClick={() => {
                setEditingItem(null);
                setForm({
                  content_type: "announcement",
                  scope_type: "global",
                  branch_id: branches[0]?.id ? String(branches[0].id) : "",
                  branch_group: "default",
                  title: "",
                  subtitle: "",
                  body: "",
                  badge: "",
                  link_url: "",
                  status: "published",
                  publish_at: "",
                  unpublish_at: "",
                  is_locked_by_hq: false,
                });
                setModalOpen(true);
              }}
              className="bg-blue-600 hover:bg-blue-700 text-white text-xs gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" />
              إضافة محتوى جديد
            </Button>
          </div>
        </div>

        <div className="overflow-x-auto border border-slate-200 rounded-xl">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="p-2.5 text-right">العنوان</th>
                <th className="p-2.5 text-right">النطاق</th>
                <th className="p-2.5 text-right">النوع</th>
                <th className="p-2.5 text-right">الجدولة</th>
                <th className="p-2.5 text-right">الحالة</th>
                <th className="p-2.5 text-left">إجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {isLoading ? (
                <tr>
                  <td colSpan={6} className="p-6 text-center text-slate-500">جاري التحميل...</td>
                </tr>
              ) : contents.length === 0 ? (
                <tr>
                  <td colSpan={6} className="p-6 text-center text-slate-500">لا توجد محتويات مضافة بعد.</td>
                </tr>
              ) : (
                contents.map((c) => (
                  <tr key={c.id} className="hover:bg-slate-50/70">
                    <td className="p-2.5">
                      <div className="font-bold text-slate-900">{c.title}</div>
                      {c.subtitle && <div className="text-[11px] text-slate-500">{c.subtitle}</div>}
                    </td>
                    <td className="p-2.5">
                      {c.scope_type === "global"
                        ? "عام (كل الفروع)"
                        : c.scope_type === "branch_group"
                        ? `مجموعة: ${c.branch_group || "default"}`
                        : `${c.country_flag || "🏢"} ${c.branch_name || `فرع #${c.branch_id}`}`}
                    </td>
                    <td className="p-2.5 text-slate-600">{c.content_type}</td>
                    <td className="p-2.5 font-mono text-slate-500">
                      {c.publish_at || "فوري"} {c.unpublish_at ? `← ${c.unpublish_at}` : ""}
                    </td>
                    <td className="p-2.5 font-semibold">
                      <span
                        className={
                          c.status === "published"
                            ? "text-emerald-700"
                            : c.status === "pending_review"
                            ? "text-amber-700"
                            : c.status === "rejected"
                            ? "text-rose-700"
                            : "text-slate-600"
                        }
                      >
                        {c.status === "published"
                          ? "منشور"
                          : c.status === "pending_review"
                          ? "بانتظار الاعتماد"
                          : c.status === "rejected"
                          ? "مرفوض"
                          : "مسودة"}
                      </span>
                    </td>
                    <td className="p-2.5 text-left">
                      <div className="flex items-center justify-end gap-1.5">
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            setEditingItem(c);
                            setForm({
                              content_type: c.content_type || "announcement",
                              scope_type: c.scope_type || "global",
                              branch_id: c.branch_id ? String(c.branch_id) : "",
                              branch_group: c.branch_group || "default",
                              title: c.title || "",
                              subtitle: c.subtitle || "",
                              body: c.body || "",
                              badge: c.badge || "",
                              link_url: c.link_url || "",
                              status: c.status || "published",
                              publish_at: c.publish_at || "",
                              unpublish_at: c.unpublish_at || "",
                              is_locked_by_hq: Number(c.is_locked_by_hq || 0) === 1,
                            });
                            setModalOpen(true);
                          }}
                        >
                          تعديل
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="text-rose-600"
                          onClick={() => deleteContentMutation.mutate(c.id)}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add/Edit Content Modal */}
      <Dialog open={modalOpen} onOpenChange={setModalOpen}>
        <DialogContent dir="rtl" className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{editingItem ? "تعديل المحتوى" : "إضافة محتوى مركزي / موجه"}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-2 text-xs">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="font-semibold">نطاق النشر</label>
                <select
                  value={form.scope_type}
                  onChange={(e) => setForm({ ...form, scope_type: e.target.value })}
                  className="w-full h-10 rounded-lg border border-slate-300 px-3 bg-white"
                >
                  <option value="global">عام لجميع الفروع</option>
                  <option value="branch_group">مجموعة فروع</option>
                  <option value="branch">فرع محدد</option>
                </select>
              </div>
              {form.scope_type === "branch" ? (
                <div className="space-y-1">
                  <label className="font-semibold">الفرع المستهدف</label>
                  <select
                    value={form.branch_id}
                    onChange={(e) => setForm({ ...form, branch_id: e.target.value })}
                    className="w-full h-10 rounded-lg border border-slate-300 px-3 bg-white"
                  >
                    {branches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.country_flag || "🏢"} {b.name}
                      </option>
                    ))}
                  </select>
                </div>
              ) : form.scope_type === "branch_group" ? (
                <div className="space-y-1">
                  <label className="font-semibold">اسم المجموعة</label>
                  <Input value={form.branch_group} onChange={(e) => setForm({ ...form, branch_group: e.target.value })} />
                </div>
              ) : (
                <div className="space-y-1">
                  <label className="font-semibold">نوع المحتوى</label>
                  <select
                    value={form.content_type}
                    onChange={(e) => setForm({ ...form, content_type: e.target.value })}
                    className="w-full h-10 rounded-lg border border-slate-300 px-3 bg-white"
                  >
                    <option value="announcement">إعلان / تنبيه</option>
                    <option value="banner">بنر ترويجي</option>
                    <option value="page">مقال / صفحة</option>
                    <option value="faq">سؤال شائع</option>
                  </select>
                </div>
              )}
            </div>
            <div className="space-y-1">
              <label className="font-semibold">العنوان *</label>
              <Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
            </div>
            <div className="space-y-1">
              <label className="font-semibold">الوصف المختصر</label>
              <Input value={form.subtitle} onChange={(e) => setForm({ ...form, subtitle: e.target.value })} />
            </div>
            <div className="space-y-1">
              <label className="font-semibold">التفاصيل</label>
              <Textarea rows={3} value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} />
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-1">
                <label className="font-semibold">الحالة</label>
                <select
                  value={form.status}
                  onChange={(e) => setForm({ ...form, status: e.target.value })}
                  className="w-full h-10 rounded-lg border border-slate-300 px-2 bg-white"
                >
                  <option value="published">منشور</option>
                  <option value="draft">مسودة</option>
                  <option value="pending_review">بانتظار المراجعة</option>
                </select>
              </div>
              <div className="space-y-1">
                <label className="font-semibold">تاريخ البدء</label>
                <Input type="date" value={form.publish_at} onChange={(e) => setForm({ ...form, publish_at: e.target.value })} />
              </div>
              <div className="space-y-1">
                <label className="font-semibold">تاريخ الانتهاء</label>
                <Input type="date" value={form.unpublish_at} onChange={(e) => setForm({ ...form, unpublish_at: e.target.value })} />
              </div>
            </div>
            <label className="flex items-center justify-between pt-2 border-t border-slate-100">
              <span className="font-semibold text-slate-700">مقفل من الإدارة الرئيسية (لا يعدله الفرع)</span>
              <Switch checked={form.is_locked_by_hq} onCheckedChange={(v) => setForm({ ...form, is_locked_by_hq: v })} />
            </label>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setModalOpen(false)}>إلغاء</Button>
            <Button disabled={!form.title || saveContentMutation.isPending} onClick={() => saveContentMutation.mutate()}>
              حفظ المحتوى
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Reject Content Modal */}
      <Dialog open={Boolean(reviewTarget)} onOpenChange={(v) => !v && setReviewTarget(null)}>
        <DialogContent dir="rtl" className="max-w-md">
          <DialogHeader>
            <DialogTitle>رفض المحتوى ({reviewTarget?.title})</DialogTitle>
          </DialogHeader>
          <div className="space-y-2 py-2 text-xs">
            <label className="font-semibold">سبب الرفض أو التعديلات المطلوبة من الفرع</label>
            <Textarea rows={3} value={reviewNotes} onChange={(e) => setReviewNotes(e.target.value)} />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setReviewTarget(null)}>تراجع</Button>
            <Button
              variant="destructive"
              disabled={reviewContentMutation.isPending}
              onClick={() =>
                reviewContentMutation.mutate({
                  id: reviewTarget.id,
                  decision: "reject",
                  review_notes: reviewNotes || "يرجى مراجعة الصياغة والمعلومات",
                })
              }
            >
              تأكيد الرفض
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ============================================================================
// 3. CENTRAL GOVERNANCE, PERMISSIONS, CONSOLIDATED REPORTS & AUDIT LOGS TAB
// ============================================================================
export function CentralGovernanceTab() {
  const { toast } = useToast();
  const qc = useQueryClient();

  const [reportBranchFilter, setReportBranchFilter] = useState("all");
  const [reportFrom, setReportFrom] = useState("");
  const [reportTo, setReportTo] = useState("");

  const [selectedUserId, setSelectedUserId] = useState<string>("");
  const [selectedPermBranchId, setSelectedPermBranchId] = useState<string>("");
  const [permState, setPermState] = useState({
    can_manage_offers: true,
    can_manage_prices: true,
    can_manage_services: true,
    can_manage_content: true,
    can_manage_bookings: true,
    can_manage_inquiries: true,
    can_manage_payments: true,
    can_transfer_bookings: false,
  });

  // Service Policies
  const { data: svcPolicyData } = useQuery<any>({
    queryKey: ["hq-website-service-policies"],
    queryFn: () => hqFetch<any>("/api/admin/website/central/service-policies"),
  });

  const saveServicePolicyMutation = useMutation({
    mutationFn: (payload: any) =>
      hqFetch("/api/admin/website/central/service-policies", {
        method: "PUT",
        body: JSON.stringify(payload),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["hq-website-service-policies"] });
      qc.invalidateQueries({ queryKey: ["branch-website-services"] });
      toast({ title: "تم تحديث سياسة الخدمة بنجاح" });
    },
    onError: (err: any) => toast({ variant: "destructive", title: "خطأ", description: err?.message }),
  });

  // Branch User Permissions Matrix
  const { data: permMatrix } = useQuery<any>({
    queryKey: ["hq-website-branch-permissions"],
    queryFn: () => hqFetch<any>("/api/admin/website/central/branch-permissions"),
  });

  const savePermissionsMutation = useMutation({
    mutationFn: () =>
      hqFetch("/api/admin/website/central/branch-permissions", {
        method: "PUT",
        body: JSON.stringify({
          user_id: Number(selectedUserId),
          branch_id: Number(selectedPermBranchId),
          ...permState,
        }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["hq-website-branch-permissions"] });
      toast({ title: "تم حفظ صلاحيات المستخدم للفرع" });
    },
    onError: (err: any) => toast({ variant: "destructive", title: "تعذر الحفظ", description: err?.message }),
  });

  // Sync permState when user & branch change
  const loadExistingPerm = (uid: string, bid: string) => {
    setSelectedUserId(uid);
    setSelectedPermBranchId(bid);
    const existing = (permMatrix?.permissions || []).find(
      (p: any) => Number(p.user_id) === Number(uid) && Number(p.branch_id) === Number(bid)
    );
    if (existing) {
      setPermState({
        can_manage_offers: Number(existing.can_manage_offers) === 1,
        can_manage_prices: Number(existing.can_manage_prices) === 1,
        can_manage_services: Number(existing.can_manage_services) === 1,
        can_manage_content: Number(existing.can_manage_content) === 1,
        can_manage_bookings: Number(existing.can_manage_bookings) === 1,
        can_manage_inquiries: Number(existing.can_manage_inquiries) === 1,
        can_manage_payments: Number(existing.can_manage_payments) === 1,
        can_transfer_bookings: Number(existing.can_transfer_bookings) === 1,
      });
    } else {
      setPermState({
        can_manage_offers: true,
        can_manage_prices: true,
        can_manage_services: true,
        can_manage_content: true,
        can_manage_bookings: true,
        can_manage_inquiries: true,
        can_manage_payments: true,
        can_transfer_bookings: false,
      });
    }
  };

  // Consolidated Reports
  const { data: reportData, refetch: refetchReport } = useQuery<any>({
    queryKey: ["hq-website-report", reportBranchFilter, reportFrom, reportTo],
    queryFn: () => {
      const sp = new URLSearchParams();
      if (reportBranchFilter !== "all") sp.set("branch_id", reportBranchFilter);
      if (reportFrom) sp.set("date_from", reportFrom);
      if (reportTo) sp.set("date_to", reportTo);
      const qs = sp.toString() ? `?${sp.toString()}` : "";
      return hqFetch<any>(`/api/admin/website/reports/summary${qs}`);
    },
  });

  // Central Audit Logs
  const { data: auditLogs = [] } = useQuery<any[]>({
    queryKey: ["hq-website-audit-logs"],
    queryFn: () => hqFetch<any[]>("/api/admin/website/audit-logs?limit=100"),
  });

  const servicePolicyMap = useMemo(() => {
    const map = new Map<string, any>();
    for (const p of svcPolicyData?.policies || []) {
      map.set(`${p.service_source}:${p.service_ref_id}`, p);
    }
    return map;
  }, [svcPolicyData]);

  const catalogRows = useMemo(() => {
    const cat = svcPolicyData?.catalog;
    if (!cat) return [];
    const list: Array<{ source: string; refId: string; title: string; category: string; price: number }> = [];
    for (const r of cat.rides || []) {
      list.push({
        source: String(r.id).startsWith("ride-") ? "ride" : "custom_service",
        refId: String(r.id),
        title: r.title,
        category: "المشاوير",
        price: Number(r.price || 0),
      });
    }
    for (const p of cat.packages || []) {
      list.push({
        source: "package",
        refId: String(p.id),
        title: p.package_name || p.title,
        category: "الباقات",
        price: Number(p.price_per_person || p.price || 0),
      });
    }
    for (const v of cat.visas || []) {
      list.push({
        source: "visa",
        refId: String(v.id || v.country),
        title: `${v.country || ""} - ${v.type || ""}`,
        category: "التأشيرات",
        price: Number(v.price || 0),
      });
    }
    return list;
  }, [svcPolicyData]);

  return (
    <div className="space-y-6">
      {/* SECTION A: CONSOLIDATED CROSS-BRANCH REPORT */}
      <div className="border border-slate-200 rounded-xl p-5 bg-white space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div>
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-blue-600" />
              التقرير الموحد لأداء الموقع عبر جميع الفروع (Consolidated SAR)
            </h3>
            <p className="text-xs text-slate-500">
              يجمع مبيعات وحجوزات جميع الفروع بالعملة المحلية وما يعادلها بالريال السعودي بما في ذلك الفروع الموقوفة تاريخياً.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <select
              value={reportBranchFilter}
              onChange={(e) => setReportBranchFilter(e.target.value)}
              className="h-9 rounded-lg border border-slate-300 bg-white px-3"
            >
              <option value="all">جميع الفروع</option>
              {(permMatrix?.branches || []).map((b: any) => (
                <option key={b.id} value={b.id}>
                  {b.country_flag || "🏢"} {b.name}
                </option>
              ))}
            </select>
            <Input type="date" className="h-9 w-36 text-xs" value={reportFrom} onChange={(e) => setReportFrom(e.target.value)} />
            <Input type="date" className="h-9 w-36 text-xs" value={reportTo} onChange={(e) => setReportTo(e.target.value)} />
            <Button type="button" size="sm" variant="outline" onClick={() => refetchReport()}>
              <RefreshCw className="w-3.5 h-3.5" />
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50">
            <div className="text-xs text-slate-500">إجمالي حجوزات الموقع</div>
            <div className="text-xl font-bold text-slate-900 tabular-nums mt-1">{reportData?.totals?.total_bookings || 0}</div>
          </div>
          <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50">
            <div className="text-xs text-slate-500">حجوزات مؤكدة / مرفوضة</div>
            <div className="text-xl font-bold text-emerald-700 tabular-nums mt-1">
              {reportData?.totals?.confirmed_bookings || 0} / <span className="text-rose-600">{reportData?.totals?.rejected_bookings || 0}</span>
            </div>
          </div>
          <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50">
            <div className="text-xs text-slate-500">المبيعات المؤكدة (موحّد SAR)</div>
            <div className="text-xl font-bold text-slate-900 tabular-nums mt-1">
              {fmtNum(reportData?.totals?.confirmed_sales_sar)} <span className="text-xs text-slate-500">SAR</span>
            </div>
          </div>
          <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50">
            <div className="text-xs text-slate-500">إجمالي الطلبات (موحّد SAR)</div>
            <div className="text-xl font-bold text-blue-700 tabular-nums mt-1">
              {fmtNum(reportData?.totals?.total_sales_sar)} <span className="text-xs text-slate-500">SAR</span>
            </div>
          </div>
        </div>

        <div className="overflow-x-auto border border-slate-200 rounded-lg">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="p-2.5 text-right">الفرع</th>
                <th className="p-2.5 text-right">الحالة</th>
                <th className="p-2.5 text-right">الحجوزات</th>
                <th className="p-2.5 text-right">المؤكدة</th>
                <th className="p-2.5 text-right">المبيعات المؤكدة (محلي)</th>
                <th className="p-2.5 text-right">المبيعات المؤكدة (SAR)</th>
                <th className="p-2.5 text-right">الاستفسارات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(reportData?.by_branch || []).map((row: any) => (
                <tr key={row.branch_id} className="hover:bg-slate-50/70">
                  <td className="p-2.5 font-bold text-slate-900">
                    {row.country_flag || "🏢"} {row.branch_name}{" "}
                    <span className="text-slate-400 font-mono text-[10px]">({row.branch_code})</span>
                  </td>
                  <td className="p-2.5">
                    <span className={row.website_enabled ? "text-emerald-700 font-semibold" : "text-slate-500"}>
                      {row.website_enabled ? "مفعل" : "متوقف عن الظهور"}
                    </span>
                  </td>
                  <td className="p-2.5 tabular-nums">{row.total_bookings}</td>
                  <td className="p-2.5 tabular-nums text-emerald-700 font-bold">{row.confirmed_bookings}</td>
                  <td className="p-2.5 tabular-nums font-mono">
                    {fmtNum(row.confirmed_sales_local)} {row.currency_code}
                  </td>
                  <td className="p-2.5 tabular-nums font-mono font-bold text-slate-900">
                    {fmtNum(row.confirmed_sales_sar)} SAR
                  </td>
                  <td className="p-2.5 tabular-nums">{row.total_inquiries}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* SECTION B: CENTRAL SERVICE POLICIES (MANDATORY VS OPTIONAL) */}
      <div className="border border-slate-200 rounded-xl p-5 bg-white space-y-4">
        <div>
          <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-600" />
            السياسات المركزية للخدمات (الخدمات الإلزامية وتقييد الأسعار)
          </h3>
          <p className="text-xs text-slate-500">
            الخدمات الإلزامية لا يمكن لمدير الفرع تعطيلها، ويمكن قفل تعديل السعر على مستوى كل خدمة.
          </p>
        </div>
        <div className="overflow-x-auto border border-slate-200 rounded-lg max-h-80 overflow-y-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 sticky top-0">
              <tr>
                <th className="p-2.5 text-right">الخدمة</th>
                <th className="p-2.5 text-right">القسم</th>
                <th className="p-2.5 text-right">السعر المرجعي</th>
                <th className="p-2.5 text-center">إلزامية على الفروع</th>
                <th className="p-2.5 text-center">السماح للفرع بتعديل السعر</th>
                <th className="p-2.5 text-center">مفعلة مركزياً</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {catalogRows.slice(0, 30).map((item) => {
                const pol = servicePolicyMap.get(`${item.source}:${item.refId}`);
                const isMandatory = Number(pol?.is_mandatory ?? 0) === 1;
                const allowOverride = Number(pol?.allow_branch_override ?? 1) === 1;
                const isActive = Number(pol?.is_active ?? 1) === 1;
                return (
                  <tr key={`${item.source}:${item.refId}`} className="hover:bg-slate-50/70">
                    <td className="p-2.5 font-semibold text-slate-900">{item.title}</td>
                    <td className="p-2.5 text-slate-500">{item.category}</td>
                    <td className="p-2.5 font-mono tabular-nums">{fmtNum(item.price)} SAR</td>
                    <td className="p-2.5 text-center">
                      <Switch
                        checked={isMandatory}
                        onCheckedChange={(v) =>
                          saveServicePolicyMutation.mutate({
                            service_source: item.source,
                            service_ref_id: item.refId,
                            title: item.title,
                            is_mandatory: v,
                            allow_branch_override: allowOverride,
                            is_active: isActive,
                          })
                        }
                      />
                    </td>
                    <td className="p-2.5 text-center">
                      <Switch
                        checked={allowOverride}
                        onCheckedChange={(v) =>
                          saveServicePolicyMutation.mutate({
                            service_source: item.source,
                            service_ref_id: item.refId,
                            title: item.title,
                            is_mandatory: isMandatory,
                            allow_branch_override: v,
                            is_active: isActive,
                          })
                        }
                      />
                    </td>
                    <td className="p-2.5 text-center">
                      <Switch
                        checked={isActive}
                        onCheckedChange={(v) =>
                          saveServicePolicyMutation.mutate({
                            service_source: item.source,
                            service_ref_id: item.refId,
                            title: item.title,
                            is_mandatory: isMandatory,
                            allow_branch_override: allowOverride,
                            is_active: v,
                          })
                        }
                      />
                    </td>
                  </tr>
                );
              })}
              {catalogRows.length === 0 && (
                <tr>
                  <td colSpan={6} className="p-6 text-center text-slate-500">لا توجد خدمات متاحة لتعيين سياساتها.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* SECTION C: GRANULAR BRANCH USER PERMISSIONS */}
      <div className="border border-slate-200 rounded-xl p-5 bg-white space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div>
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Users className="w-4 h-4 text-indigo-600" />
              مصفوفة صلاحيات مستخدمي الفروع على إدارة الموقع
            </h3>
            <p className="text-xs text-slate-500">
              حدد صلاحيات كل مستخدم على مستوى فرع معين (العروض، الأسعار، الخدمات، المحتوى، الحجوزات، الدفع).
            </p>
          </div>
          <Button
            type="button"
            size="sm"
            disabled={!selectedUserId || !selectedPermBranchId || savePermissionsMutation.isPending}
            onClick={() => savePermissionsMutation.mutate()}
            className="gap-1.5"
          >
            <Save className="w-3.5 h-3.5" />
            حفظ صلاحيات المستخدم
          </Button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div className="space-y-1">
            <label className="font-semibold text-slate-700">اختر المستخدم</label>
            <select
              value={selectedUserId}
              onChange={(e) => loadExistingPerm(e.target.value, selectedPermBranchId)}
              className="w-full h-10 rounded-lg border border-slate-300 px-3 bg-white"
            >
              <option value="">-- اختر موظف / مدير فرع --</option>
              {(permMatrix?.users || []).map((u: any) => (
                <option key={u.id} value={u.id}>
                  {u.name} ({u.role}) — {u.branch_name || `فرع #${u.branch_id || 1}`}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <label className="font-semibold text-slate-700">الفرع المستهدف</label>
            <select
              value={selectedPermBranchId}
              onChange={(e) => loadExistingPerm(selectedUserId, e.target.value)}
              className="w-full h-10 rounded-lg border border-slate-300 px-3 bg-white"
            >
              <option value="">-- اختر الفرع --</option>
              {(permMatrix?.branches || []).map((b: any) => (
                <option key={b.id} value={b.id}>
                  {b.country_flag || "🏢"} {b.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {selectedUserId && selectedPermBranchId && (
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5 text-xs pt-2">
            {[
              { key: "can_manage_offers", label: "إدارة عروض الفرع" },
              { key: "can_manage_prices", label: "تعديل الأسعار والضرائب" },
              { key: "can_manage_services", label: "تخصيص خدمات الفرع" },
              { key: "can_manage_content", label: "تحرير المحتوى والبنرات" },
              { key: "can_manage_bookings", label: "اعتماد ورفض الحجوزات" },
              { key: "can_manage_inquiries", label: "معالجة الاستفسارات" },
              { key: "can_manage_payments", label: "إدارة بوابات السداد" },
              { key: "can_transfer_bookings", label: "طلب تحويل بين الفروع" },
            ].map((p) => (
              <label
                key={p.key}
                className="flex items-center justify-between gap-2 p-2.5 rounded-lg border border-slate-200 bg-slate-50/70 cursor-pointer"
              >
                <span className="font-medium text-slate-800">{p.label}</span>
                <Switch
                  checked={Boolean((permState as any)[p.key])}
                  onCheckedChange={(v) => setPermState({ ...permState, [p.key]: v })}
                />
              </label>
            ))}
          </div>
        )}
      </div>

      {/* SECTION D: CROSS-BRANCH WEBSITE AUDIT LOGS */}
      <div className="border border-slate-200 rounded-xl p-5 bg-white space-y-3">
        <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
          <History className="w-4 h-4 text-slate-700" />
          سجل التدقيق المركزي للموقع متعدد الفروع
        </h3>
        <div className="overflow-x-auto max-h-72 overflow-y-auto border border-slate-200 rounded-lg">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 sticky top-0">
              <tr>
                <th className="p-2.5 text-right">التاريخ</th>
                <th className="p-2.5 text-right">المستخدم</th>
                <th className="p-2.5 text-right">الفرع</th>
                <th className="p-2.5 text-right">الإجراء</th>
                <th className="p-2.5 text-right">التفاصيل</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {auditLogs.map((a: any) => (
                <tr key={a.id} className="hover:bg-slate-50/70">
                  <td className="p-2.5 font-mono text-slate-500 whitespace-nowrap">{a.created_at}</td>
                  <td className="p-2.5 font-semibold text-slate-800">{a.user_name || "النظام"}</td>
                  <td className="p-2.5 text-slate-600">{a.branch_name || `فرع #${a.branch_id || 1}`}</td>
                  <td className="p-2.5 font-medium text-slate-900">{a.action}</td>
                  <td className="p-2.5 text-slate-500">{a.details || "—"}</td>
                </tr>
              ))}
              {auditLogs.length === 0 && (
                <tr>
                  <td colSpan={5} className="p-6 text-center text-slate-500">لا توجد سجلات تدقيق بعد.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
