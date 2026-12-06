import { useState } from "react";
import { AdminLayout } from "@/components/admin-layout";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { 
  Building2, Users, Receipt, DollarSign, BarChart3, 
  Settings, Phone, MapPin, CheckCircle2, Plus, Edit2, ShieldCheck, 
  ArrowLeftRight, Wallet, UserCheck, Search, FileText, Lock, RefreshCw, 
  Check, X, AlertTriangle, Layers, Warehouse, Briefcase, Key, ShieldAlert,
  Copy, Sparkles, Laptop
} from "lucide-react";
import { lanFetch } from "@/lib/lan-client";

function fetchWithAuth<T>(url: string, options?: RequestInit): Promise<T> {
  const token = (typeof window !== "undefined" ? (sessionStorage.getItem("pos_token") || localStorage.getItem("pos_token")) : "") ?? "";
  return lanFetch(url, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      ...(options?.headers || {})
    }
  }).then(async res => {
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || "حدث خطأ أثناء العملية");
    }
    if (res.status === 204) return {} as T;
    return res.json();
  });
}

export default function TravelBranchesHubPage() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [activeTab, setActiveTab] = useState("overview");
  const [selectedBranchId, setSelectedBranchId] = useState<number | null>(null);
  const [detailsModalOpen, setDetailsModalOpen] = useState(false);
  
  // Modals state
  const [branchModalOpen, setBranchModalOpen] = useState(false);
  const [editingBranch, setEditingBranch] = useState<any | null>(null);

  const [managerModalOpen, setManagerModalOpen] = useState(false);
  const [managerTargetBranch, setManagerTargetBranch] = useState<any | null>(null);

  const [resetPwdModalOpen, setResetPwdModalOpen] = useState(false);
  const [resetPwdTargetBranch, setResetPwdTargetBranch] = useState<any | null>(null);

  const [cashTransferModalOpen, setCashTransferModalOpen] = useState(false);
  const [invTransferModalOpen, setInvTransferModalOpen] = useState(false);

  // Encrypted Branch Connect Code Modal
  const [createdBranchCodeData, setCreatedBranchCodeData] = useState<{
    branch_name: string;
    branch_code: string;
    branch_connect_code: string;
    manager_username?: string;
    city?: string;
  } | null>(null);
  const [codeModalOpen, setCodeModalOpen] = useState(false);
  const [copiedConnectCode, setCopiedConnectCode] = useState(false);

  // Filters for central overview
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");

  // Branch Form state
  const [branchForm, setBranchForm] = useState({
    name: "",
    code: "",
    branch_type: "sub",
    parent_branch_id: 1,
    phone: "",
    secondary_phone: "",
    email: "",
    address: "",
    city: "",
    country: "المملكة العربية السعودية",
    manager_name: "",
    manager_phone: "",
    manager_email: "",
    manager_title: "مدير فرع",
    base_currency: "SAR",
    active: 1,
    create_manager_account: false,
    manager_username: "",
    manager_password: "",
    manager_password_confirm: "",
    doc_prefix: ""
  });

  // Manager Account Form
  const [mgrForm, setMgrForm] = useState({
    username: "",
    name: "",
    password: "",
    confirm_password: "",
    email: "",
    phone: "",
    active: true,
    must_change_password: true
  });

  // Reset Password Form
  const [resetForm, setResetForm] = useState({
    new_password: "",
    confirm_password: "",
    must_change_password: true
  });

  // Cash Transfer Form
  const [cashForm, setCashForm] = useState({
    from_branch_id: 1,
    to_branch_id: 2,
    from_safe_id: 1,
    to_safe_id: 2,
    amount: "",
    currency: "SAR",
    reason: "",
    notes: ""
  });

  // Data queries
  const { data: centralData, isLoading: isLoadingCentral, refetch: refetchCentral } = useQuery<any>({
    queryKey: ["branches-central-overview", statusFilter, searchQuery, dateFrom, dateTo],
    queryFn: () => {
      const params = new URLSearchParams();
      if (statusFilter !== "all") params.set("status", statusFilter);
      if (searchQuery) params.set("search", searchQuery);
      if (dateFrom) params.set("date_from", dateFrom);
      if (dateTo) params.set("date_to", dateTo);
      return fetchWithAuth(`/api/branches/central/overview?${params.toString()}`);
    }
  });

  const { data: branches = [] } = useQuery<any>({
    queryKey: ["branches-list-all"],
    queryFn: () => fetchWithAuth("/api/branches")
  });

  const { data: safes = [] } = useQuery<any>({
    queryKey: ["safes-list-all"],
    queryFn: () => fetchWithAuth("/api/safes").catch(() => [])
  });

  const { data: warehouses = [] } = useQuery<any>({
    queryKey: ["warehouses-list-all"],
    queryFn: () => fetchWithAuth("/api/warehouses").catch(() => [])
  });

  const { data: cashTransfers = [], refetch: refetchCashTransfers } = useQuery<any>({
    queryKey: ["branch-cash-transfers"],
    queryFn: () => fetchWithAuth("/api/branches/transfers/cash")
  });

  const { data: invTransfers = [], refetch: refetchInvTransfers } = useQuery<any>({
    queryKey: ["branch-inv-transfers"],
    queryFn: () => fetchWithAuth("/api/branches/transfers/inventory")
  });

  const { data: branchDetails, isLoading: isLoadingDetails } = useQuery<any>({
    queryKey: ["branch-detailed-view", selectedBranchId, dateFrom, dateTo],
    queryFn: () => {
      const p = new URLSearchParams();
      if (dateFrom) p.set("date_from", dateFrom);
      if (dateTo) p.set("date_to", dateTo);
      return fetchWithAuth(`/api/branches/${selectedBranchId}/details?${p.toString()}`);
    },
    enabled: Boolean(selectedBranchId && detailsModalOpen)
  });

  // Mutations
  const saveBranchMutation = useMutation({
    mutationFn: (data: any) => {
      if (editingBranch) {
        return fetchWithAuth<any>(`/api/branches/${editingBranch.id}`, { method: "PUT", body: JSON.stringify(data) });
      }
      return fetchWithAuth<any>("/api/branches", { method: "POST", body: JSON.stringify(data) });
    },
    onSuccess: (savedData: any) => {
      qc.invalidateQueries({ queryKey: ["branches-central-overview"] });
      qc.invalidateQueries({ queryKey: ["branches-list-all"] });
      qc.invalidateQueries({ queryKey: ["branches-list"] });
      qc.invalidateQueries({ queryKey: ["branches"] });
      qc.invalidateQueries({ queryKey: ["branches-list-for-safes"] });
      setBranchModalOpen(false);
      setEditingBranch(null);
      toast({ title: "تم حفظ بيانات الفرع بنجاح" });

      if (savedData?.branch_connect_code) {
        setCreatedBranchCodeData({
          branch_name: savedData.name || branchForm.name,
          branch_code: savedData.code || branchForm.code,
          branch_connect_code: savedData.branch_connect_code,
          manager_username: savedData.manager_account?.username || branchForm.manager_username,
          city: savedData.city || branchForm.city,
        });
        setCodeModalOpen(true);
      }
    },
    onError: (err: any) => toast({ variant: "destructive", title: "خطأ في حفظ الفرع", description: err.message })
  });

  const handleShowConnectCode = async (b: any) => {
    try {
      const res = await fetchWithAuth<any>(`/api/branches/${b.id}/connect-code`);
      if (res?.branch_connect_code) {
        setCreatedBranchCodeData({
          branch_name: res.branch_name || b.name,
          branch_code: res.branch_code || b.code,
          branch_connect_code: res.branch_connect_code,
          manager_username: res.manager_username || b.manager_name,
          city: b.city,
        });
        setCodeModalOpen(true);
      }
    } catch (err: any) {
      toast({ variant: "destructive", title: "خطأ في جلب كود الفرع", description: err.message });
    }
  };

  const toggleStatusMutation = useMutation({
    mutationFn: (id: number) => fetchWithAuth(`/api/branches/${id}/status`, { method: "PATCH" }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["branches-central-overview"] });
      qc.invalidateQueries({ queryKey: ["branches-list-all"] });
      qc.invalidateQueries({ queryKey: ["branches-list"] });
      qc.invalidateQueries({ queryKey: ["branches"] });
      qc.invalidateQueries({ queryKey: ["branches-list-for-safes"] });
      toast({ title: "تم تغيير حالة الفرع بنجاح" });
    },
    onError: (err: any) => toast({ variant: "destructive", title: "فشل تغيير الحالة", description: err.message })
  });

  const createManagerMutation = useMutation({
    mutationFn: (data: any) => fetchWithAuth(`/api/branches/${managerTargetBranch.id}/manager-account`, { method: "POST", body: JSON.stringify(data) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["branches-central-overview"] });
      setManagerModalOpen(false);
      setManagerTargetBranch(null);
      toast({ title: "تم إنشاء حساب مدير الفرع بنجاح" });
    },
    onError: (err: any) => toast({ variant: "destructive", title: "فشل إنشاء الحساب", description: err.message })
  });

  const resetPwdMutation = useMutation({
    mutationFn: (data: any) => fetchWithAuth(`/api/branches/${resetPwdTargetBranch.id}/reset-manager-password`, { method: "POST", body: JSON.stringify(data) }),
    onSuccess: () => {
      setResetPwdModalOpen(false);
      setResetPwdTargetBranch(null);
      toast({ title: "تم إعادة تعيين كلمة المرور بنجاح وإنهاء الجلسات السابقة" });
    },
    onError: (err: any) => toast({ variant: "destructive", title: "فشل إعادة تعيين كلمة المرور", description: err.message })
  });

  const cashTransferActionMutation = useMutation({
    mutationFn: ({ id, action, reason }: { id: number; action: string; reason?: string }) =>
      fetchWithAuth(`/api/branches/transfers/cash/${id}/action`, { method: "POST", body: JSON.stringify({ action, reason }) }),
    onSuccess: () => {
      refetchCashTransfers();
      qc.invalidateQueries({ queryKey: ["branches-central-overview"] });
      toast({ title: "تم تحديث حالة التحويل النقدي بنجاح" });
    },
    onError: (err: any) => toast({ variant: "destructive", title: "فشل تنفيذ العملية", description: err.message })
  });

  const createCashTransferMutation = useMutation({
    mutationFn: (data: any) => fetchWithAuth("/api/branches/transfers/cash", { method: "POST", body: JSON.stringify(data) }),
    onSuccess: () => {
      refetchCashTransfers();
      setCashTransferModalOpen(false);
      toast({ title: "تم تقديم طلب التحويل النقدي بنجاح" });
    },
    onError: (err: any) => toast({ variant: "destructive", title: "فشل إنشاء التحويل", description: err.message })
  });

  const handleEditBranch = (b: any) => {
    setEditingBranch(b);
    setBranchForm({
      name: b.name || "",
      code: b.code || "",
      branch_type: b.branch_type || "sub",
      parent_branch_id: b.parent_branch_id || 1,
      phone: b.phone || "",
      secondary_phone: b.secondary_phone || "",
      email: b.email || "",
      address: b.address || "",
      city: b.city || "",
      country: b.country || "المملكة العربية السعودية",
      manager_name: b.manager_name || "",
      manager_phone: b.manager_phone || "",
      manager_email: b.manager_email || "",
      manager_title: b.manager_title || "مدير فرع",
      base_currency: b.base_currency || "SAR",
      active: b.active ?? 1,
      create_manager_account: false,
      manager_username: "",
      manager_password: "",
      manager_password_confirm: "",
      doc_prefix: b.doc_prefix || ""
    });
    setBranchModalOpen(true);
  };

  const kpis = centralData?.kpis || {};
  const branchList = centralData?.branches || [];

  return (
    <AdminLayout>
      <div className="space-y-6 max-w-7xl mx-auto pb-16">
        {/* Top Header */}
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 border-b pb-4">
          <div>
            <h1 className="text-2xl font-bold flex items-center gap-2 text-slate-900">
              <Building2 className="w-7 h-7 text-primary" />
              الإدارة المركزية للفروع ومكاتب السياحة (Central Multi-Branch ERP Hub)
            </h1>
            <p className="text-sm text-muted-foreground mt-1">
              إدارة ومراقبة الفروع التابعة، الحسابات المالية المستقلة، الصناديق، تحويلات النقد والمخزون، والصلاحيات
            </p>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <Button
              onClick={() => {
                setCashTransferModalOpen(true);
              }}
              variant="outline"
              className="gap-2 font-bold text-xs"
            >
              <ArrowLeftRight className="w-4 h-4 text-blue-600" /> تحويل نقدي بين الفروع
            </Button>
            <Button
              onClick={() => {
                setEditingBranch(null);
                setBranchForm({
                  name: "",
                  code: `BR-${Date.now().toString().slice(-4)}`,
                  branch_type: "sub",
                  parent_branch_id: 1,
                  phone: "",
                  secondary_phone: "",
                  email: "",
                  address: "",
                  city: "",
                  country: "المملكة العربية السعودية",
                  manager_name: "",
                  manager_phone: "",
                  manager_email: "",
                  manager_title: "مدير فرع",
                  base_currency: "SAR",
                  active: 1,
                  create_manager_account: true,
                  manager_username: `mgr_${Date.now().toString().slice(-4)}`,
                  manager_password: "Admin@12345",
                  manager_password_confirm: "Admin@12345",
                  doc_prefix: ""
                });
                setBranchModalOpen(true);
              }}
              className="bg-primary hover:bg-primary/90 gap-2 font-bold text-xs"
            >
              <Plus className="w-4 h-4" /> إضافة فرع جديد وحساب المدير
            </Button>
          </div>
        </div>

        {/* Central KPIs Dashboard Cards */}
        <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-3">
          <div className="bg-white p-4 rounded-xl border shadow-sm space-y-1">
            <div className="text-[11px] font-semibold text-muted-foreground">إجمالي الفروع</div>
            <div className="text-2xl font-mono font-bold text-slate-900 flex items-center justify-between">
              <span>{kpis.total_branches ?? 0}</span>
              <Building2 className="w-5 h-5 text-primary/60" />
            </div>
            <div className="text-[10px] text-emerald-600 font-bold">
              {kpis.active_branches ?? 0} نشط | {kpis.inactive_branches ?? 0} معطل
            </div>
          </div>

          <div className="bg-white p-4 rounded-xl border shadow-sm space-y-1">
            <div className="text-[11px] font-semibold text-muted-foreground">إجمالي مبيعات الفروع</div>
            <div className="text-xl font-mono font-bold text-slate-900">
              {Number(kpis.gross_sales ?? 0).toLocaleString()} <span className="text-xs font-normal">ريال</span>
            </div>
            <div className="text-[10px] text-muted-foreground">شامل كافة العمليات والفواتير</div>
          </div>

          <div className="bg-white p-4 rounded-xl border shadow-sm space-y-1">
            <div className="text-[11px] font-semibold text-muted-foreground">الإيرادات المحصلة</div>
            <div className="text-xl font-mono font-bold text-blue-700">
              {Number(kpis.collected_revenues ?? 0).toLocaleString()} <span className="text-xs font-normal">ريال</span>
            </div>
            <div className="text-[10px] text-blue-600 font-semibold">المبالغ المقبوضة فعلياً</div>
          </div>

          <div className="bg-white p-4 rounded-xl border shadow-sm space-y-1">
            <div className="text-[11px] font-semibold text-muted-foreground">صافي أرباح الفروع</div>
            <div className="text-xl font-mono font-bold text-emerald-600">
              +{Number(kpis.net_profit ?? 0).toLocaleString()} <span className="text-xs font-normal">ريال</span>
            </div>
            <div className="text-[10px] text-emerald-700 font-semibold">بعد خصم المصروفات والتكاليف</div>
          </div>

          <div className="bg-white p-4 rounded-xl border shadow-sm space-y-1">
            <div className="text-[11px] font-semibold text-muted-foreground">أرصدة الصناديق والخزائن</div>
            <div className="text-xl font-mono font-bold text-indigo-700">
              {Number(kpis.safes_balance ?? 0).toLocaleString()} <span className="text-xs font-normal">ريال</span>
            </div>
            <div className="text-[10px] text-indigo-600 font-bold">النقدية المتاحة بالصناديق</div>
          </div>

          <div className="bg-white p-4 rounded-xl border shadow-sm space-y-1">
            <div className="text-[11px] font-semibold text-muted-foreground">الحجوزات والتذاكر</div>
            <div className="text-2xl font-mono font-bold text-purple-700 flex items-center justify-between">
              <span>{kpis.bookings_count ?? 0}</span>
              <Receipt className="w-5 h-5 text-purple-600/60" />
            </div>
            <div className="text-[10px] text-purple-600 font-bold">
              تذاكر: {kpis.flights_count ?? 0} | تأشيرات: {kpis.visas_count ?? 0}
            </div>
          </div>
        </div>

        {/* Tabs & Main View */}
        <Tabs defaultValue="branches" value={activeTab} onValueChange={setActiveTab} className="space-y-4">
          <TabsList className="bg-slate-100 p-1 border">
            <TabsTrigger value="overview" className="gap-2 font-bold text-xs">
              <Building2 className="w-4 h-4" /> جدول الفروع والمقارنة المركزية
            </TabsTrigger>
            <TabsTrigger value="transfers" className="gap-2 font-bold text-xs">
              <ArrowLeftRight className="w-4 h-4" /> التحويلات بين الفروع
            </TabsTrigger>
          </TabsList>

          {/* TAB 1: Branches List & Comparison Table */}
          <TabsContent value="overview" className="space-y-4">
            {/* Filters Toolbar */}
            <Card>
              <CardContent className="p-4 flex flex-wrap items-center gap-3">
                <div className="flex-1 min-w-[220px]">
                  <div className="relative">
                    <Search className="absolute right-3 top-2.5 w-4 h-4 text-muted-foreground" />
                    <Input
                      placeholder="بحث بالاسم، الكود، المدينة، أو اسم المدير..."
                      value={searchQuery}
                      onChange={e => setSearchQuery(e.target.value)}
                      className="pr-9"
                    />
                  </div>
                </div>

                <div className="w-40">
                  <select
                    value={statusFilter}
                    onChange={e => setStatusFilter(e.target.value)}
                    className="w-full border rounded-md px-3 py-2 bg-background text-sm font-medium"
                  >
                    <option value="all">كل الحالات</option>
                    <option value="active">الفروع النشطة</option>
                    <option value="inactive">الفروع المعطلة</option>
                  </select>
                </div>

                <div className="flex items-center gap-2">
                  <span className="text-xs text-muted-foreground font-semibold">من:</span>
                  <Input type="date" value={dateFrom} onChange={e => setDateFrom(e.target.value)} className="w-36 text-xs" />
                </div>

                <div className="flex items-center gap-2">
                  <span className="text-xs text-muted-foreground font-semibold">إلى:</span>
                  <Input type="date" value={dateTo} onChange={e => setDateTo(e.target.value)} className="w-36 text-xs" />
                </div>

                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setSearchQuery("");
                    setStatusFilter("all");
                    setDateFrom("");
                    setDateTo("");
                  }}
                  className="text-xs font-semibold"
                >
                  إعادة ضبط
                </Button>
              </CardContent>
            </Card>

            {/* Branches Table */}
            <div className="bg-card rounded-xl border overflow-x-auto shadow-sm">
              <table className="w-full text-sm text-right">
                <thead className="bg-muted/50 border-b text-xs font-bold text-slate-700">
                  <tr>
                    <th className="p-3.5">الفرع والكود</th>
                    <th className="p-3.5">النوع</th>
                    <th className="p-3.5">المدير المسؤول</th>
                    <th className="p-3.5">المبيعات</th>
                    <th className="p-3.5">الإيرادات</th>
                    <th className="p-3.5">المصروفات</th>
                    <th className="p-3.5">صافي الربح</th>
                    <th className="p-3.5">رصيد الصندوق</th>
                    <th className="p-3.5">الحالة</th>
                    <th className="p-3.5 text-center">الإجراءات</th>
                  </tr>
                </thead>
                <tbody className="divide-y text-xs">
                  {branchList.map((b: any, idx: number) => (
                    <tr 
                      key={`travelbranches-b-${b.id || idx}-${idx}`} 
                      className="hover:bg-muted/30 cursor-pointer transition-colors"
                      onClick={() => {
                        setSelectedBranchId(b.id);
                        setDetailsModalOpen(true);
                      }}
                    >
                      <td className="p-3.5 font-medium">
                        <div className="flex items-center gap-2">
                          <div className="w-8 h-8 rounded-lg bg-primary/10 text-primary flex items-center justify-center font-bold shrink-0">
                            <Building2 className="w-4 h-4" />
                          </div>
                          <div>
                            <div className="font-bold text-slate-900">{b.name}</div>
                            <span className="text-[10px] font-mono text-muted-foreground">{b.code || `BR-${b.id}`} | {b.city || "الرياض"}</span>
                          </div>
                        </div>
                      </td>
                      <td className="p-3.5">
                        <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${b.branch_type === 'main' ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-700'}`}>
                          {b.branch_type === 'main' ? 'رئيسي' : 'فرع تابع'}
                        </span>
                      </td>
                      <td className="p-3.5">
                        <div className="font-medium text-slate-900">{b.manager_name || "بدون مدير"}</div>
                        <span className="text-[10px] text-muted-foreground">{b.manager_phone || b.phone || "—"}</span>
                      </td>
                      <td className="p-3.5 font-mono font-bold text-slate-900">
                        {Number(b.gross_sales || 0).toLocaleString()} ر.س
                      </td>
                      <td className="p-3.5 font-mono text-blue-700">
                        {Number(b.collected_revenues || 0).toLocaleString()} ر.س
                      </td>
                      <td className="p-3.5 font-mono text-rose-600">
                        {Number(b.expenses_total || 0).toLocaleString()} ر.س
                      </td>
                      <td className="p-3.5 font-mono font-bold text-emerald-600">
                        +{Number(b.net_profit || 0).toLocaleString()} ر.س
                      </td>
                      <td className="p-3.5 font-mono text-indigo-700 font-semibold">
                        {Number(b.safes_balance || 0).toLocaleString()} ر.س
                      </td>
                      <td className="p-3.5">
                        <span className={`px-2.5 py-1 rounded-full text-[10px] font-bold ${b.active ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'}`}>
                          {b.active ? 'نشط' : 'معطل'}
                        </span>
                      </td>
                      <td className="p-3.5 text-center" onClick={e => e.stopPropagation()}>
                        <div className="flex items-center justify-center gap-1">
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7 text-primary hover:bg-primary/10"
                            title="عرض تفاصيل الفرع الكاملة (14 قسم)"
                            onClick={() => {
                              setSelectedBranchId(b.id);
                              setDetailsModalOpen(true);
                            }}
                          >
                            <BarChart3 className="w-3.5 h-3.5" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7 text-slate-600 hover:bg-slate-100"
                            title="تعديل بيانات الفرع"
                            onClick={() => handleEditBranch(b)}
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7 text-emerald-700 bg-emerald-50 hover:bg-emerald-100"
                            title="عرض ونسخ كود الربط المشفر للفرع (Encrypted Branch Connect Code)"
                            onClick={() => handleShowConnectCode(b)}
                          >
                            <ShieldCheck className="w-3.5 h-3.5" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7 text-blue-600 hover:bg-blue-50"
                            title="إنشاء أو ربط حساب مدير الفرع"
                            onClick={() => {
                              setManagerTargetBranch(b);
                              setMgrForm({
                                username: `mgr_${b.code || b.id}`.toLowerCase(),
                                name: b.manager_name || `مدير ${b.name}`,
                                password: "Admin@12345",
                                confirm_password: "Admin@12345",
                                email: b.email || "",
                                phone: b.phone || "",
                                active: true,
                                must_change_password: true
                              });
                              setManagerModalOpen(true);
                            }}
                          >
                            <UserCheck className="w-3.5 h-3.5" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7 text-amber-600 hover:bg-amber-50"
                            title="إعادة تعيين كلمة المرور لمدير الفرع"
                            onClick={() => {
                              setResetPwdTargetBranch(b);
                              setResetForm({ new_password: "Admin@12345", confirm_password: "Admin@12345", must_change_password: true });
                              setResetPwdModalOpen(true);
                            }}
                          >
                            <Key className="w-3.5 h-3.5" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            className={`h-7 w-7 ${b.active ? 'text-rose-600 hover:bg-rose-50' : 'text-emerald-600 hover:bg-emerald-50'}`}
                            title={b.active ? "تعطيل الفرع" : "تفعيل الفرع"}
                            onClick={() => toggleStatusMutation.mutate(b.id)}
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                  {branchList.length === 0 && (
                    <tr>
                      <td colSpan={10} className="p-8 text-center text-muted-foreground">
                        لا توجد فروع مطابقة لخيارات البحث
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </TabsContent>

          {/* TAB 2: Inter-Branch Transfers */}
          <TabsContent value="transfers" className="space-y-6">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Cash Transfers */}
              <Card className="shadow-sm">
                <CardHeader className="flex flex-row items-center justify-between pb-3 border-b">
                  <div>
                    <CardTitle className="text-base font-bold flex items-center gap-2">
                      <Wallet className="w-5 h-5 text-blue-600" /> التحويلات النقدية بين الفروع والصناديق
                    </CardTitle>
                    <CardDescription>تحويل الأموال بين خزائن الفروع مع دورة اعتماد وترحيل قيود محاسبية</CardDescription>
                  </div>
                  <Button
                    size="sm"
                    onClick={() => setCashTransferModalOpen(true)}
                    className="bg-blue-600 hover:bg-blue-700 text-xs font-bold gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" /> تحويل نقدي جديد
                  </Button>
                </CardHeader>
                <CardContent className="p-4 space-y-3">
                  {cashTransfers.map((tr: any) => (
                    <div key={`cash-tr-${tr.id}`} className="bg-slate-50 p-3 rounded-xl border space-y-2 text-xs">
                      <div className="flex items-center justify-between font-bold">
                        <span className="text-primary font-mono">{tr.transfer_number}</span>
                        <span className={`px-2 py-0.5 rounded text-[10px] ${
                          tr.status === 'completed' ? 'bg-emerald-100 text-emerald-800' :
                          tr.status === 'approved' ? 'bg-blue-100 text-blue-800' :
                          tr.status === 'rejected' ? 'bg-rose-100 text-rose-800' : 'bg-amber-100 text-amber-800'
                        }`}>
                          {tr.status === 'completed' ? 'مكتمل ومرحل' :
                           tr.status === 'approved' ? 'معتمد' :
                           tr.status === 'rejected' ? 'مرفوض' : 'بانتظار الاعتماد'}
                        </span>
                      </div>
                      <div className="text-slate-700">
                        من: <span className="font-semibold">{tr.from_branch_name}</span> ({tr.from_safe_name})
                        <span className="mx-2">←</span>
                        إلى: <span className="font-semibold">{tr.to_branch_name}</span> ({tr.to_safe_name})
                      </div>
                      <div className="flex items-center justify-between pt-1 border-t text-[11px]">
                        <span className="font-mono font-bold text-slate-900 text-sm">
                          {Number(tr.amount).toLocaleString()} {tr.currency}
                        </span>
                        <div className="flex gap-1">
                          {tr.status === 'pending_approval' && (
                            <>
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-6 text-[10px] text-emerald-700 border-emerald-300"
                                onClick={() => cashTransferActionMutation.mutate({ id: tr.id, action: 'approve' })}
                              >
                                اعتماد
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-6 text-[10px] text-rose-700 border-rose-300"
                                onClick={() => cashTransferActionMutation.mutate({ id: tr.id, action: 'reject', reason: 'رفض من المدير' })}
                              >
                                رفض
                              </Button>
                            </>
                          )}
                          {tr.status === 'approved' && (
                            <Button
                              size="sm"
                              className="h-6 text-[10px] bg-emerald-600 hover:bg-emerald-700 text-white font-bold"
                              onClick={() => cashTransferActionMutation.mutate({ id: tr.id, action: 'complete' })}
                            >
                              إتمام وترحيل مالي
                            </Button>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                  {cashTransfers.length === 0 && (
                    <div className="text-center py-8 text-muted-foreground text-xs">لا توجد تحويلات نقدية مسجلة</div>
                  )}
                </CardContent>
              </Card>

              {/* Inventory Transfers */}
              <Card className="shadow-sm">
                <CardHeader className="flex flex-row items-center justify-between pb-3 border-b">
                  <div>
                    <CardTitle className="text-base font-bold flex items-center gap-2">
                      <Warehouse className="w-5 h-5 text-indigo-600" /> تحويلات المخزون والأصناف بين مستودعات الفروع
                    </CardTitle>
                    <CardDescription>نقل البضائع والمستلزمات بين مستودعات الفروع مع تحديث المخزون وحركات الصنف</CardDescription>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      toast({ title: "نافذة تحويل المخزون", description: "يمكنك إضافة تحويل جديد من شاشة المستودعات أو العمليات" });
                    }}
                    className="text-xs font-bold gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" /> تحويل مخزني
                  </Button>
                </CardHeader>
                <CardContent className="p-4 space-y-3">
                  {invTransfers.map((tr: any) => (
                    <div key={`inv-tr-${tr.id}`} className="bg-slate-50 p-3 rounded-xl border space-y-2 text-xs">
                      <div className="flex items-center justify-between font-bold">
                        <span className="text-indigo-700 font-mono">{tr.transfer_number}</span>
                        <span className={`px-2 py-0.5 rounded text-[10px] ${
                          tr.status === 'completed' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
                        }`}>
                          {tr.status === 'completed' ? 'مكتمل ومستلم' : 'قيد المعالجة'}
                        </span>
                      </div>
                      <div className="text-slate-700">
                        من مستودع فرع: <span className="font-semibold">{tr.from_branch_name}</span> ({tr.from_warehouse_name})
                        <span className="mx-2">←</span>
                        إلى: <span className="font-semibold">{tr.to_branch_name}</span> ({tr.to_warehouse_name})
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        عدد الأصناف المحولة: <span className="font-bold text-slate-900">{tr.items?.length || 0}</span> أصناف
                      </div>
                    </div>
                  ))}
                  {invTransfers.length === 0 && (
                    <div className="text-center py-8 text-muted-foreground text-xs">لا توجد تحويلات مخزنية مسجلة</div>
                  )}
                </CardContent>
              </Card>
            </div>
          </TabsContent>
        </Tabs>

        {/* ========================================================================= */}
        {/* 14-SECTION DETAILED BRANCH MODAL (COMPREHENSIVE VIEW) */}
        {/* ========================================================================= */}
        <Dialog open={detailsModalOpen} onOpenChange={setDetailsModalOpen}>
          <DialogContent className="max-w-5xl max-h-[90vh] overflow-y-auto">
            <DialogHeader className="border-b pb-3">
              <DialogTitle className="text-xl font-bold flex items-center gap-2 text-primary">
                <Building2 className="w-6 h-6" />
                تفاصيل الفرع الشاملة: {branchDetails?.branch?.name} ({branchDetails?.branch?.code})
              </DialogTitle>
              <DialogDescription>
                عرض تفصيلي لجميع الأقسام الـ 14 المرتبطة بالفرع (البيانات، الموظفون، المبيعات، الصناديق، المخزون، الحسابات والتدقيق)
              </DialogDescription>
            </DialogHeader>

            {isLoadingDetails ? (
              <div className="py-16 text-center text-muted-foreground animate-pulse">جاري تحميل تفاصيل الفرع من قاعدة البيانات...</div>
            ) : branchDetails ? (
              <div className="space-y-6 py-4">
                {/* Section 1 & 2: Basic Info & Manager */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="bg-slate-50 p-4 rounded-xl border space-y-2">
                    <h3 className="text-sm font-bold text-slate-800 flex items-center gap-2 border-b pb-2">
                      <Briefcase className="w-4 h-4 text-primary" /> 1 & 2. البيانات الأساسية والاتصال
                    </h3>
                    <div className="grid grid-cols-2 gap-2 text-xs">
                      <div><span className="text-muted-foreground">نوع الفرع:</span> <span className="font-bold">{branchDetails.branch.branch_type === 'main' ? 'رئيسي' : 'فرع تابع'}</span></div>
                      <div><span className="text-muted-foreground">المدينة:</span> <span className="font-bold">{branchDetails.branch.city || "—"}</span></div>
                      <div><span className="text-muted-foreground">الهاتف الأساسي:</span> <span className="font-mono">{branchDetails.branch.phone || "—"}</span></div>
                      <div><span className="text-muted-foreground">البريد الإلكتروني:</span> <span className="font-mono">{branchDetails.branch.email || "—"}</span></div>
                      <div className="col-span-2"><span className="text-muted-foreground">العنوان:</span> <span>{branchDetails.branch.address || "—"}</span></div>
                    </div>
                  </div>

                  <div className="bg-slate-50 p-4 rounded-xl border space-y-2">
                    <h3 className="text-sm font-bold text-slate-800 flex items-center gap-2 border-b pb-2">
                      <UserCheck className="w-4 h-4 text-primary" /> 3 & 4. حساب مدير الفرع والموظفين
                    </h3>
                    <div className="grid grid-cols-2 gap-2 text-xs">
                      <div><span className="text-muted-foreground">مدير الفرع:</span> <span className="font-bold">{branchDetails.branch.manager_name || "غير محدد"}</span></div>
                      <div><span className="text-muted-foreground">هاتف المدير:</span> <span className="font-mono">{branchDetails.branch.manager_phone || "—"}</span></div>
                      <div><span className="text-muted-foreground">عدد مستخدمي الفرع:</span> <span className="font-bold font-mono">{branchDetails.users?.length || 0} مستخدم</span></div>
                      <div><span className="text-muted-foreground">عدد موظفي الفرع:</span> <span className="font-bold font-mono">{branchDetails.employees?.length || 0} موظف</span></div>
                    </div>
                  </div>
                </div>

                {/* Section 5, 6, 7, 8: Sales, Bookings, Visas, Invoices */}
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                  <div className="bg-white p-3 rounded-xl border shadow-sm">
                    <div className="text-[11px] text-muted-foreground">إجمالي مبيعات الفرع</div>
                    <div className="text-lg font-mono font-bold text-primary">
                      {Number(branchDetails.summary?.gross_sales || 0).toLocaleString()} ر.س
                    </div>
                  </div>
                  <div className="bg-white p-3 rounded-xl border shadow-sm">
                    <div className="text-[11px] text-muted-foreground">حجوزات التذاكر والفنادق</div>
                    <div className="text-lg font-mono font-bold text-slate-900">
                      {branchDetails.summary?.bookings_count || 0} حجز
                    </div>
                  </div>
                  <div className="bg-white p-3 rounded-xl border shadow-sm">
                    <div className="text-[11px] text-muted-foreground">معاملات التأشيرات</div>
                    <div className="text-lg font-mono font-bold text-purple-700">
                      {branchDetails.summary?.visas_count || 0} تأشيرة
                    </div>
                  </div>
                  <div className="bg-white p-3 rounded-xl border shadow-sm">
                    <div className="text-[11px] text-muted-foreground">صافي الأرباح والعمولات</div>
                    <div className="text-lg font-mono font-bold text-emerald-600">
                      +{Number(branchDetails.summary?.net_profit || 0).toLocaleString()} ر.س
                    </div>
                  </div>
                </div>

                {/* Section 9, 10, 11, 12, 13, 14: Safes, Warehouses, Shifts, Entries & Audit Logs */}
                <div className="bg-slate-50 p-4 rounded-xl border space-y-3">
                  <h3 className="text-sm font-bold text-slate-800 flex items-center gap-2 border-b pb-2">
                    <Layers className="w-4 h-4 text-primary" /> الخزائن، المستودعات، الورديات والقيود المحاسبية
                  </h3>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                    <div className="bg-white p-3 rounded border">
                      <div className="font-bold text-slate-700 mb-1">الصناديق والخزائن التابعة</div>
                      <div className="space-y-1 font-mono">
                        {branchDetails.safes?.map((s: any) => (
                          <div key={s.id} className="flex justify-between">
                            <span>{s.name}:</span>
                            <span className="font-bold text-blue-700">{Number(s.balance || 0).toLocaleString()} ر.س</span>
                          </div>
                        )) || <div className="text-muted-foreground">لا توجد صناديق مرتبطة</div>}
                      </div>
                    </div>

                    <div className="bg-white p-3 rounded border">
                      <div className="font-bold text-slate-700 mb-1">المستودعات ومخزون الفرع</div>
                      <div className="space-y-1 font-mono">
                        {branchDetails.warehouses?.map((w: any) => (
                          <div key={w.id} className="flex justify-between">
                            <span>{w.name}</span>
                            <span className="text-muted-foreground">{w.location || "الفرع"}</span>
                          </div>
                        )) || <div className="text-muted-foreground">لا توجد مستودعات مرتبطة</div>}
                      </div>
                    </div>

                    <div className="bg-white p-3 rounded border">
                      <div className="font-bold text-slate-700 mb-1">الحالة التشغيلية والمحاسبية</div>
                      <div className="space-y-1 text-slate-600">
                        <div>العملة الافتراضية: <span className="font-bold">{branchDetails.branch.base_currency || "SAR"}</span></div>
                        <div>الورديات النشطة حالياً: <span className="font-bold font-mono text-emerald-600">{branchDetails.summary?.active_shifts_count || 0} وردية</span></div>
                        <div>القيود المحاسبية المرتبطة: <span className="font-bold font-mono">محدثة تلقائياً</span></div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            ) : null}

            <DialogFooter className="border-t pt-3">
              <Button onClick={() => setDetailsModalOpen(false)} className="font-bold">إغلاق التفاصيل</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* ========================================================================= */}
        {/* ADD / EDIT BRANCH MODAL (MODERN HORIZONTAL WORKSPACE) */}
        {/* ========================================================================= */}
        <Dialog open={branchModalOpen} onOpenChange={setBranchModalOpen}>
          <DialogContent className="max-w-5xl max-h-[92vh] overflow-y-auto">
            <DialogHeader className="border-b pb-3">
              <div className="flex items-center justify-between">
                <DialogTitle className="text-xl font-bold flex items-center gap-2 text-slate-900">
                  <Building2 className="w-6 h-6 text-primary" />
                  {editingBranch ? "تعديل وتحديث بيانات الفرع" : "إضافة فرع جديد وتوليد كود الربط المشفر"}
                </DialogTitle>
                <span className="text-xs bg-primary/10 text-primary font-bold px-3 py-1 rounded-full border border-primary/20">
                  {editingBranch ? `فرع #${editingBranch.id}` : "واجهة إدخال أفقية متطورة"}
                </span>
              </div>
              <DialogDescription className="text-xs text-muted-foreground mt-1">
                إدخال متزامن لبيانات وهوية الفرع، إعدادات الاتصال والموقع، وحساب تسجيل الدخول لمدير الفرع مع توليد كود التشفير الفوري.
              </DialogDescription>
            </DialogHeader>

            <form
              onSubmit={e => {
                e.preventDefault();
                saveBranchMutation.mutate(branchForm);
              }}
              className="space-y-5 py-3"
            >
              {/* 3 Horizontal Modern Columns Grid */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
                {/* 1. Identity & Operations Card */}
                <div className="bg-slate-50/80 rounded-2xl p-4 border border-slate-200 space-y-3.5 shadow-xs flex flex-col justify-between">
                  <div>
                    <div className="flex items-center gap-2 pb-2.5 border-b border-slate-200">
                      <div className="p-2 rounded-xl bg-blue-100 text-blue-700">
                        <Building2 className="w-4 h-4" />
                      </div>
                      <div>
                        <h4 className="text-xs font-black text-slate-900">1. بيانات وهوية الفرع</h4>
                        <p className="text-[10px] text-muted-foreground">الاسم، الكود الفريد ونمط العمل</p>
                      </div>
                    </div>

                    <div className="space-y-3 pt-3">
                      <div className="space-y-1">
                        <label className="text-[11px] font-bold text-slate-700 flex items-center justify-between">
                          <span>اسم الفرع *</span>
                          <span className="text-[10px] text-blue-600">إلزامي</span>
                        </label>
                        <Input
                          required
                          placeholder="مثال: فرع الرياض - العليا"
                          value={branchForm.name}
                          onChange={e => setBranchForm(f => ({ ...f, name: e.target.value }))}
                          className="h-9 text-xs font-bold bg-white"
                        />
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <div className="space-y-1">
                          <label className="text-[11px] font-bold text-slate-700">رمز الفرع (Code) *</label>
                          <Input
                            required
                            placeholder="RUH-01"
                            value={branchForm.code}
                            onChange={e => setBranchForm(f => ({ ...f, code: e.target.value.toUpperCase() }))}
                            className="h-9 text-xs font-mono font-bold uppercase bg-white"
                          />
                        </div>

                        <div className="space-y-1">
                          <label className="text-[11px] font-bold text-slate-700">نوع الفرع</label>
                          <select
                            value={branchForm.branch_type}
                            onChange={e => setBranchForm(f => ({ ...f, branch_type: e.target.value }))}
                            className="w-full h-9 border rounded-md px-2.5 bg-white text-xs font-bold"
                          >
                            <option value="sub">فرع تابع</option>
                            <option value="main">فرع رئيسي</option>
                          </select>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <div className="space-y-1">
                          <label className="text-[11px] font-bold text-slate-700">العملة الأساسية</label>
                          <select
                            value={branchForm.base_currency}
                            onChange={e => setBranchForm(f => ({ ...f, base_currency: e.target.value }))}
                            className="w-full h-9 border rounded-md px-2.5 bg-white text-xs font-bold"
                          >
                            <option value="SAR">ريال سعودي (SAR)</option>
                            <option value="YER">ريال يمني (YER)</option>
                            <option value="USD">دولار أمريكي (USD)</option>
                            <option value="AED">درهم إماراتي (AED)</option>
                          </select>
                        </div>

                        <div className="space-y-1">
                          <label className="text-[11px] font-bold text-slate-700">بادئة السندات (Prefix)</label>
                          <Input
                            placeholder="BR02"
                            value={branchForm.doc_prefix}
                            onChange={e => setBranchForm(f => ({ ...f, doc_prefix: e.target.value.toUpperCase() }))}
                            className="h-9 text-xs font-mono uppercase bg-white"
                          />
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="pt-2 text-[10px] text-slate-500 bg-white p-2.5 rounded-xl border border-slate-200">
                    💡 يتم تخصيص تسلسل فواتير وسندات مستقل تلقائياً لهذا الفرع.
                  </div>
                </div>

                {/* 2. Location & Contact Card */}
                <div className="bg-slate-50/80 rounded-2xl p-4 border border-slate-200 space-y-3.5 shadow-xs flex flex-col justify-between">
                  <div>
                    <div className="flex items-center gap-2 pb-2.5 border-b border-slate-200">
                      <div className="p-2 rounded-xl bg-emerald-100 text-emerald-700">
                        <MapPin className="w-4 h-4" />
                      </div>
                      <div>
                        <h4 className="text-xs font-black text-slate-900">2. الموقع الجغرافي والاتصال</h4>
                        <p className="text-[10px] text-muted-foreground">المدينة، العنوان، والهواتف الرسمية</p>
                      </div>
                    </div>

                    <div className="space-y-3 pt-3">
                      <div className="grid grid-cols-2 gap-2">
                        <div className="space-y-1">
                          <label className="text-[11px] font-bold text-slate-700">الدولة</label>
                          <Input
                            placeholder="المملكة العربية السعودية"
                            value={branchForm.country}
                            onChange={e => setBranchForm(f => ({ ...f, country: e.target.value }))}
                            className="h-9 text-xs bg-white"
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="text-[11px] font-bold text-slate-700">المدينة</label>
                          <Input
                            placeholder="الرياض"
                            value={branchForm.city}
                            onChange={e => setBranchForm(f => ({ ...f, city: e.target.value }))}
                            className="h-9 text-xs bg-white"
                          />
                        </div>
                      </div>

                      <div className="space-y-1">
                        <label className="text-[11px] font-bold text-slate-700">العنوان التفصيلي</label>
                        <Input
                          placeholder="شارع التحلية، بجانب برج المملكة"
                          value={branchForm.address}
                          onChange={e => setBranchForm(f => ({ ...f, address: e.target.value }))}
                          className="h-9 text-xs bg-white"
                        />
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <div className="space-y-1">
                          <label className="text-[11px] font-bold text-slate-700">الهاتف الأساسي</label>
                          <Input
                            placeholder="011xxxxxxx"
                            value={branchForm.phone}
                            onChange={e => setBranchForm(f => ({ ...f, phone: e.target.value }))}
                            className="h-9 text-xs font-mono bg-white dir-ltr text-right"
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="text-[11px] font-bold text-slate-700">البريد الإلكتروني</label>
                          <Input
                            type="email"
                            placeholder="branch@agency.com"
                            value={branchForm.email}
                            onChange={e => setBranchForm(f => ({ ...f, email: e.target.value }))}
                            className="h-9 text-xs bg-white font-mono"
                          />
                        </div>
                      </div>

                      <div className="space-y-1">
                        <label className="text-[11px] font-bold text-slate-700">اسم مسؤول الفرع</label>
                        <Input
                          placeholder="الأستاذ / محمد السعيد"
                          value={branchForm.manager_name}
                          onChange={e => setBranchForm(f => ({ ...f, manager_name: e.target.value }))}
                          className="h-9 text-xs bg-white"
                        />
                      </div>
                    </div>
                  </div>

                  <div className="pt-2 text-[10px] text-slate-500 bg-white p-2.5 rounded-xl border border-slate-200">
                    📍 تظهر بيانات الاتصال تلقائياً في ترويسة تذاكر وفواتير الفرع.
                  </div>
                </div>

                {/* 3. Encrypted Credentials & Auto Code Generation */}
                <div className="bg-gradient-to-b from-indigo-50/70 to-slate-50/90 rounded-2xl p-4 border border-indigo-200/80 space-y-3.5 shadow-xs flex flex-col justify-between">
                  <div>
                    <div className="flex items-center gap-2 pb-2.5 border-b border-indigo-200">
                      <div className="p-2 rounded-xl bg-indigo-600 text-white shadow-xs">
                        <Key className="w-4 h-4" />
                      </div>
                      <div>
                        <h4 className="text-xs font-black text-indigo-950">3. حساب الدخول والتشفير الفوري</h4>
                        <p className="text-[10px] text-indigo-700 font-bold">توليد كود الربط المشفر (AES-256)</p>
                      </div>
                    </div>

                    {!editingBranch ? (
                      <div className="space-y-3 pt-3">
                        <div className="space-y-1">
                          <label className="text-[11px] font-bold text-slate-700 flex items-center justify-between">
                            <span>اسم مستخدم مدير الفرع *</span>
                            <span className="text-[10px] text-indigo-600 font-mono">Login Username</span>
                          </label>
                          <Input
                            required
                            placeholder="manager_branch"
                            value={branchForm.manager_username}
                            onChange={e => setBranchForm(f => ({ ...f, manager_username: e.target.value }))}
                            className="h-9 text-xs font-mono font-bold bg-white"
                          />
                        </div>

                        <div className="space-y-1">
                          <label className="text-[11px] font-bold text-slate-700">كلمة المرور المؤقتة *</label>
                          <Input
                            type="password"
                            required
                            placeholder="••••••••"
                            value={branchForm.manager_password}
                            onChange={e => setBranchForm(f => ({ ...f, manager_password: e.target.value }))}
                            className="h-9 text-xs bg-white"
                          />
                        </div>

                        <div className="space-y-1">
                          <label className="text-[11px] font-bold text-slate-700">تأكيد كلمة المرور *</label>
                          <Input
                            type="password"
                            required
                            placeholder="••••••••"
                            value={branchForm.manager_password_confirm}
                            onChange={e => setBranchForm(f => ({ ...f, manager_password_confirm: e.target.value }))}
                            className="h-9 text-xs bg-white"
                          />
                        </div>
                      </div>
                    ) : (
                      <div className="py-8 text-center space-y-2 text-xs text-slate-600">
                        <ShieldCheck className="w-10 h-10 text-emerald-600 mx-auto" />
                        <p className="font-bold">حساب الدخول مشفر ومربوط مسبقاً بهذا الفرع.</p>
                        <p className="text-[11px] text-muted-foreground">يمكنك إعادة تعيين كلمة المرور أو نسخ كود الربط من قائمة الفروع.</p>
                      </div>
                    )}
                  </div>

                  <div className="p-3 bg-indigo-900 text-white rounded-xl space-y-1 text-right text-[11px]">
                    <div className="flex items-center gap-1.5 font-bold text-yellow-300">
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>توليد كود الربط المشفر:</span>
                    </div>
                    <p className="text-white/85 text-[10px] leading-relaxed">
                      عند النقر على «حفظ الفرع وتوليد الكود»، سيقوم النظام بضغط وتشفير بيانات هذا الفرع في كود مشفر، لتقوم بنسخه وإرساله لجهاز الفرع.
                    </p>
                  </div>
                </div>
              </div>

              <DialogFooter className="border-t pt-4 flex items-center justify-between gap-3">
                <Button type="button" variant="outline" onClick={() => setBranchModalOpen(false)} className="text-xs font-bold">
                  إلغاء التراجع
                </Button>
                <Button
                  type="submit"
                  disabled={saveBranchMutation.isPending}
                  className="bg-primary hover:bg-primary/90 text-white font-black text-xs px-6 py-2.5 h-10 rounded-xl shadow-md gap-2"
                >
                  <Sparkles className="w-4 h-4 text-yellow-300" />
                  <span>{editingBranch ? "تحديث بيانات الفرع" : "حفظ الفرع وتوليد كود الربط المشفر 🔑🏢"}</span>
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>

        {/* ========================================================================= */}
        {/* CELEBRATION MODAL: GENERATED ENCRYPTED BRANCH CONNECT CODE */}
        {/* ========================================================================= */}
        <Dialog open={codeModalOpen} onOpenChange={setCodeModalOpen}>
          <DialogContent className="max-w-xl font-sans" dir="rtl">
            <DialogHeader className="border-b pb-3 text-right">
              <div className="flex items-center gap-3">
                <div className="p-3 bg-emerald-100 text-emerald-700 rounded-2xl">
                  <ShieldCheck className="w-8 h-8" />
                </div>
                <div>
                  <DialogTitle className="text-lg font-black text-slate-900">
                    تم توليد كود الربط المشفر للفرع بنجاح! 🔑🏢
                  </DialogTitle>
                  <DialogDescription className="text-xs text-muted-foreground mt-0.5">
                    انسخ هذا الكود وأرسله إلى جهاز الفرع لتسجيل الدخول الفوري والربط السحابي المركزي
                  </DialogDescription>
                </div>
              </div>
            </DialogHeader>

            <div className="space-y-4 py-2 text-right">
              {/* Branch quick pills */}
              <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div>
                  <span className="text-slate-500 font-bold">الفرع: </span>
                  <span className="font-black text-slate-900">{createdBranchCodeData?.branch_name}</span>
                  <span className="font-mono text-primary font-bold mr-1.5">({createdBranchCodeData?.branch_code})</span>
                </div>
                {createdBranchCodeData?.manager_username && (
                  <div>
                    <span className="text-slate-500 font-bold">مدير الفرع: </span>
                    <span className="font-mono font-black text-indigo-700">{createdBranchCodeData.manager_username}</span>
                  </div>
                )}
                <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                  AES-256-GCM Encrypted
                </span>
              </div>

              {/* Encrypted Code Box */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs font-bold text-slate-700">
                  <span className="flex items-center gap-1.5">
                    <Key className="w-4 h-4 text-primary" />
                    <span>الكود المشفر للفرع (Encrypted Branch Connection Code):</span>
                  </span>
                  <span className="text-[10px] text-muted-foreground">جاهز للنقل</span>
                </div>

                <div className="relative bg-slate-950 text-white rounded-2xl p-3.5 border border-slate-800 font-mono text-xs break-all leading-relaxed max-h-32 overflow-y-auto select-all">
                  <div className="text-amber-400 font-bold tracking-tight">
                    {createdBranchCodeData?.branch_connect_code}
                  </div>
                </div>
              </div>

              {/* Action Buttons */}
              <div className="flex gap-2">
                <Button
                  type="button"
                  onClick={() => {
                    if (createdBranchCodeData?.branch_connect_code) {
                      navigator.clipboard.writeText(createdBranchCodeData.branch_connect_code);
                      setCopiedConnectCode(true);
                      toast({ title: "تم نسخ الكود المشفر بنجاح 📋", description: "يمكنك الآن إرساله لجهاز الفرع." });
                      setTimeout(() => setCopiedConnectCode(false), 3000);
                    }
                  }}
                  className="flex-1 bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs py-5 rounded-xl shadow-md gap-2"
                >
                  {copiedConnectCode ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                  <span>{copiedConnectCode ? "تم النسخ للحافظة بنجاح ✅" : "نسخ الكود المشفر 📋"}</span>
                </Button>
              </div>

              {/* Instruction Steps */}
              <div className="bg-blue-50 border border-blue-200 rounded-2xl p-3.5 space-y-2 text-xs text-blue-950">
                <div className="font-black flex items-center gap-1.5 text-blue-900">
                  <Laptop className="w-4 h-4" />
                  <span>خطوات التفعيل في جهاز الفرع:</span>
                </div>
                <ol className="list-decimal list-inside space-y-1 text-[11px] leading-relaxed text-blue-900/90 font-medium">
                  <li>قم بتشغيل النظام على الجهاز الموجود في مقر الفرع وافتح شاشة تسجيل الدخول.</li>
                  <li>اختر تبويب <strong>«الدخول بكود الفرع المشفر»</strong> والصق هذا الكود.</li>
                  <li>يقوم النظام فوراً بفحص واستخراج بيانات الفرع وحساب الدخول والتحقق من الأمان.</li>
                  <li>إذا كان الحساب مقيداً بجهاز واحد وتم تجاوزه، يظهر تنبيه الترخيص لاعتماده من الإدارة/المطور، وعند الموافقة يتم الدخول ومزامنة بيانات الفرع لحظياً مع الفرع الرئيسي.</li>
                </ol>
              </div>
            </div>

            <DialogFooter className="border-t pt-3">
              <Button onClick={() => setCodeModalOpen(false)} className="w-full font-bold">
                تم وفهمت التعليمات
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* ========================================================================= */}
        {/* CREATE MANAGER ACCOUNT MODAL */}
        {/* ========================================================================= */}
        <Dialog open={managerModalOpen} onOpenChange={setManagerModalOpen}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle>إنشاء أو ربط حساب مدير الفرع</DialogTitle>
              <DialogDescription>
                إنشاء حساب تسجيل دخول مستقل لمدير فرع: <span className="font-bold text-primary">{managerTargetBranch?.name}</span>
              </DialogDescription>
            </DialogHeader>

            <form
              onSubmit={e => {
                e.preventDefault();
                createManagerMutation.mutate(mgrForm);
              }}
              className="space-y-3 py-2"
            >
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-700">اسم المستخدم *</label>
                <Input
                  required
                  value={mgrForm.username}
                  onChange={e => setMgrForm(f => ({ ...f, username: e.target.value }))}
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-700">الاسم الكامل *</label>
                <Input
                  required
                  value={mgrForm.name}
                  onChange={e => setMgrForm(f => ({ ...f, name: e.target.value }))}
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-700">كلمة المرور القوية *</label>
                <Input
                  type="password"
                  required
                  value={mgrForm.password}
                  onChange={e => setMgrForm(f => ({ ...f, password: e.target.value }))}
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-700">البريد الإلكتروني</label>
                <Input
                  type="email"
                  value={mgrForm.email}
                  onChange={e => setMgrForm(f => ({ ...f, email: e.target.value }))}
                />
              </div>

              <DialogFooter className="border-t pt-3">
                <Button type="button" variant="outline" onClick={() => setManagerModalOpen(false)}>إلغاء</Button>
                <Button type="submit" className="bg-primary font-bold">إنشاء الحساب وربطه بالفرع</Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>

        {/* ========================================================================= */}
        {/* RESET MANAGER PASSWORD MODAL */}
        {/* ========================================================================= */}
        <Dialog open={resetPwdModalOpen} onOpenChange={setResetPwdModalOpen}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle>إعادة تعيين كلمة مرور مدير الفرع</DialogTitle>
              <DialogDescription>
                تغيير كلمة المرور وإنهاء جميع الجلسات النشطة لمدير فرع: <span className="font-bold text-primary">{resetPwdTargetBranch?.name}</span>
              </DialogDescription>
            </DialogHeader>

            <form
              onSubmit={e => {
                e.preventDefault();
                resetPwdMutation.mutate(resetForm);
              }}
              className="space-y-3 py-2"
            >
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-700">كلمة المرور الجديدة *</label>
                <Input
                  type="password"
                  required
                  value={resetForm.new_password}
                  onChange={e => setResetForm(f => ({ ...f, new_password: e.target.value }))}
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-700">تأكيد كلمة المرور *</label>
                <Input
                  type="password"
                  required
                  value={resetForm.confirm_password}
                  onChange={e => setResetForm(f => ({ ...f, confirm_password: e.target.value }))}
                />
              </div>

              <DialogFooter className="border-t pt-3">
                <Button type="button" variant="outline" onClick={() => setResetPwdModalOpen(false)}>إلغاء</Button>
                <Button type="submit" className="bg-amber-600 hover:bg-amber-700 font-bold text-white">تغيير كلمة المرور وإنهاء الجلسات</Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>

        {/* ========================================================================= */}
        {/* CASH TRANSFER MODAL */}
        {/* ========================================================================= */}
        <Dialog open={cashTransferModalOpen} onOpenChange={setCashTransferModalOpen}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle>إنشاء طلب تحويل نقدي بين الفروع</DialogTitle>
              <DialogDescription>نقل الأموال بين خزائن الفروع مع إثبات السبب ودورة الاعتماد</DialogDescription>
            </DialogHeader>

            <form
              onSubmit={e => {
                e.preventDefault();
                createCashTransferMutation.mutate({
                  ...cashForm,
                  amount: Number(cashForm.amount),
                  from_branch_id: Number(cashForm.from_branch_id),
                  to_branch_id: Number(cashForm.to_branch_id),
                  from_safe_id: Number(cashForm.from_safe_id),
                  to_safe_id: Number(cashForm.to_safe_id),
                });
              }}
              className="space-y-3 py-2 text-xs"
            >
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="font-bold text-slate-700">الفرع المرسل</label>
                  <select
                    value={cashForm.from_branch_id}
                    onChange={e => setCashForm(f => ({ ...f, from_branch_id: Number(e.target.value) }))}
                    className="w-full border rounded-md px-3 py-2 bg-background text-xs"
                  >
                    {branches.map((b: any) => <option key={b.id} value={b.id}>{b.name}</option>)}
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="font-bold text-slate-700">الفرع المستلم</label>
                  <select
                    value={cashForm.to_branch_id}
                    onChange={e => setCashForm(f => ({ ...f, to_branch_id: Number(e.target.value) }))}
                    className="w-full border rounded-md px-3 py-2 bg-background text-xs"
                  >
                    {branches.map((b: any) => <option key={b.id} value={b.id}>{b.name}</option>)}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="font-bold text-slate-700">الصندوق المرسل</label>
                  <select
                    value={cashForm.from_safe_id}
                    onChange={e => setCashForm(f => ({ ...f, from_safe_id: Number(e.target.value) }))}
                    className="w-full border rounded-md px-3 py-2 bg-background text-xs"
                  >
                    {safes.map((s: any) => <option key={s.id} value={s.id}>{s.name} ({s.balance || 0} ر.س)</option>)}
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="font-bold text-slate-700">الصندوق المستلم</label>
                  <select
                    value={cashForm.to_safe_id}
                    onChange={e => setCashForm(f => ({ ...f, to_safe_id: Number(e.target.value) }))}
                    className="w-full border rounded-md px-3 py-2 bg-background text-xs"
                  >
                    {safes.map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </select>
                </div>
              </div>

              <div className="space-y-1">
                <label className="font-bold text-slate-700">المبلغ المراد تحويله (ر.س) *</label>
                <Input
                  type="number"
                  step="0.01"
                  required
                  placeholder="5000"
                  value={cashForm.amount}
                  onChange={e => setCashForm(f => ({ ...f, amount: e.target.value }))}
                />
              </div>

              <div className="space-y-1">
                <label className="font-bold text-slate-700">سبب التحويل</label>
                <Input
                  placeholder="دعم السيولة النقدية للفرع"
                  value={cashForm.reason}
                  onChange={e => setCashForm(f => ({ ...f, reason: e.target.value }))}
                />
              </div>

              <DialogFooter className="border-t pt-3">
                <Button type="button" variant="outline" onClick={() => setCashTransferModalOpen(false)}>إلغاء</Button>
                <Button type="submit" className="bg-blue-600 hover:bg-blue-700 text-white font-bold">تقديم طلب التحويل</Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      </div>
    </AdminLayout>
  );
}
