import { useState, useEffect, useMemo } from "react";
import { AdminLayout } from "@/components/admin-layout";
import { TablePagination } from "@/components/TablePagination";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Users, Plus, Search, Edit2, Trash2, UserCheck, Eye, Phone, Mail, MapPin, Ticket, Globe, Hotel, Luggage, Printer, FileText, MessageSquare, Building2, Store, Check, ExternalLink, DollarSign, AlertCircle, Lock, ShieldCheck, X } from "lucide-react";
import { printA4Html, generateStatementA4Html } from "@/lib/printUtils";
import { dispatchWhatsApp } from "@/lib/whatsapp";
import { SmartDeleteDialog } from "@/components/SmartDeleteDialog";
import { useToast } from "@/hooks/use-toast";
import { lanFetch } from "@/lib/lan-client";

function fetchWithAuth<T>(url: string, options?: RequestInit): Promise<T> {
  const token = (typeof window !== "undefined" ? (sessionStorage.getItem("pos_token") || localStorage.getItem("pos_token")) : null) ?? "";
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

const TYPE_BADGES: Record<string, { label: string; class: string }> = {
  individual: { label: "أفراد (Individual)", class: "bg-blue-100 text-blue-800 border-blue-200" },
  corporate: { label: "شركات (Corporate)", class: "bg-purple-100 text-purple-800 border-purple-200" },
  vip: { label: "VIP دائم", class: "bg-amber-100 text-amber-800 border-amber-200 font-bold" },
  debtor: { label: "عميل مدين", class: "bg-red-100 text-red-800 border-red-200" }
};

export default function TravelCustomersPage() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [affiliationFilter, setAffiliationFilter] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<any | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{ id: number; label: string } | null>(null);

  // New Office Modal State
  const [newOfficeModalOpen, setNewOfficeModalOpen] = useState(false);
  const [newOfficeForm, setNewOfficeForm] = useState({
    name: "",
    name_en: "",
    office_type: "partner_agency",
    city: "",
    phone: "",
    email: "",
    contact_person: "",
    notes: ""
  });

  // Profile Drawer / Modal State
  const [activeProfileId, setActiveProfileId] = useState<number | null>(null);
  const [profileTab, setProfileTab] = useState<"bookings" | "visas" | "hotels" | "passengers" | "statement" | "logs">("bookings");

  // Full-Screen Statement Preview & Payment Modal State
  const [previewStatementOpen, setPreviewStatementOpen] = useState(false);
  const [previewStatementHtml, setPreviewStatementHtml] = useState("");
  const [paymentModalOpen, setPaymentModalOpen] = useState(false);
  const [paymentForm, setPaymentForm] = useState({
    amount: "",
    payment_method: "cash",
    reference: "",
    notes: ""
  });

  // New Log input state
  const [newLogType, setNewLogType] = useState("واتساب");
  const [newLogSummary, setNewLogSummary] = useState("");

  const [form, setForm] = useState({
    customer_number: "",
    name: "",
    name_en: "",
    phone: "",
    alternate_phone: "",
    email: "",
    address: "",
    nationality: "سعودي",
    country: "السعودية",
    dob: "",
    gender: "ذكر",
    national_id: "",
    passport_number: "",
    passport_issue_date: "",
    passport_expiry_date: "",
    employer: "",
    notes: "",
    customer_type: "individual",
    affiliation_type: "direct", // "direct" or "agency"
    branch_id: "",
    office_id: "",
    office_name: "المكتب الرئيسي - المركز الرئيسي",
    office_phone: "",
    account_code: ""
  });

  const { data: customers = [], isLoading } = useQuery<any[]>({
    queryKey: ["customers-list", search, typeFilter, affiliationFilter],
    queryFn: () => {
      const q = new URLSearchParams();
      if (search) q.set("search", search);
      if (typeFilter) q.set("type", typeFilter);
      if (affiliationFilter) q.set("affiliation_type", affiliationFilter);
      return fetchWithAuth(`/api/customers?${q.toString()}`);
    }
  });

  useEffect(() => {
    setPage(1);
  }, [search, typeFilter, affiliationFilter]);

  const paginatedCustomers = useMemo(() => {
    const start = (page - 1) * pageSize;
    return customers.slice(start, start + pageSize);
  }, [customers, page, pageSize]);

  const { data: offices = [] } = useQuery<any[]>({
    queryKey: ["travel-offices-list"],
    queryFn: () => fetchWithAuth("/api/travel/offices")
  });

  const { data: dbBranches = [], refetch: refetchBranches } = useQuery<any[]>({
    queryKey: ["branches-list"],
    queryFn: () => fetchWithAuth("/api/branches"),
    staleTime: 0,
    refetchOnMount: "always",
  });

  useEffect(() => {
    if (modalOpen) {
      refetchBranches();
    }
  }, [modalOpen, refetchBranches]);

  const directBranches = useMemo(() => {
    if (!Array.isArray(dbBranches)) return [];
    return dbBranches.filter(
      (b: any) =>
        Number(b.active) !== 0 ||
        (form.branch_id && String(b.id) === String(form.branch_id)) ||
        (form.office_name && b.name === form.office_name)
    );
  }, [dbBranches, form.branch_id, form.office_name]);

  const selectedDirectBranch = useMemo(() => {
    if (directBranches.length === 0) return null;
    return (
      directBranches.find((b: any) => form.branch_id && String(b.id) === String(form.branch_id)) ||
      directBranches.find((b: any) => form.office_name && b.name === form.office_name) ||
      directBranches.find((b: any) => b.branch_type === "main" || Number(b.id) === 1) ||
      directBranches[0]
    );
  }, [directBranches, form.branch_id, form.office_name]);

  useEffect(() => {
    if (!modalOpen || form.affiliation_type !== "direct" || !selectedDirectBranch) return;
    const targetId = String(selectedDirectBranch.id);
    const targetName = String(selectedDirectBranch.name || "");
    const targetPhone = String(selectedDirectBranch.phone || "");
    const needsSync =
      form.branch_id !== targetId ||
      !directBranches.some((b: any) => b.name === form.office_name);
    if (needsSync) {
      setForm(f => ({
        ...f,
        branch_id: targetId,
        office_name: targetName,
        office_phone: f.office_phone || targetPhone,
      }));
    }
  }, [modalOpen, form.affiliation_type, form.branch_id, form.office_name, selectedDirectBranch, directBranches]);

  // Dynamic fetch of sub-accounts under 11200 (الذمم المدينة)
  const parentCode = "11200";
  const { data: subAccounts = [] } = useQuery<any[]>({
    queryKey: ["travel-sub-accounts", parentCode],
    queryFn: () => fetchWithAuth(`/api/travel/sub-accounts/${parentCode}`),
    enabled: modalOpen,
  });

  // Automatically select the first sub-account if none is selected
  useEffect(() => {
    if (modalOpen && subAccounts.length > 0) {
      const hasValidCode = subAccounts.some((a: any) => a.code === form.account_code);
      if (!hasValidCode && form.affiliation_type === "agency") {
        // Default to the first direct child
        const defaultSub = subAccounts.find((a: any) => a.parent_code === parentCode);
        if (defaultSub) {
          setForm(f => ({ ...f, account_code: defaultSub.code }));
        } else if (subAccounts[0]) {
          setForm(f => ({ ...f, account_code: subAccounts[0].code }));
        }
      }
    }
  }, [subAccounts, modalOpen, parentCode]);

  const { data: profileData, isLoading: isLoadingProfile } = useQuery<any>({
    queryKey: ["customer-profile", activeProfileId],
    queryFn: () => fetchWithAuth(`/api/travel/customer-profile/${activeProfileId}`),
    enabled: Boolean(activeProfileId)
  });

  const saveMutation = useMutation({
    mutationFn: (data: any) => {
      if (editingCustomer) {
        return fetchWithAuth(`/api/customers/${editingCustomer.id}`, { method: "PUT", body: JSON.stringify(data) });
      }
      return fetchWithAuth("/api/customers", { method: "POST", body: JSON.stringify(data) });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["customers-list"] });
      toast({ title: editingCustomer ? "تم تحديث بيانات العميل بنجاح" : "تم تسجيل العميل بنجاح" });
      setModalOpen(false);
      resetForm();
    },
    onError: (err: any) => {
      toast({ variant: "destructive", title: "تعذر حفظ بيانات العميل", description: err?.message || "يرجى المحاولة مرة أخرى" });
    }
  });

  const saveOfficeMutation = useMutation({
    mutationFn: (data: any) => fetchWithAuth("/api/travel/offices", { method: "POST", body: JSON.stringify(data) }),
    onSuccess: (newOff: any) => {
      qc.invalidateQueries({ queryKey: ["travel-offices-list"] });
      qc.invalidateQueries({ queryKey: ["chart-of-accounts"] });
      qc.invalidateQueries({ queryKey: ["sub-accounts-accounts"] });
      qc.invalidateQueries({ queryKey: ["chart-accounts"] });
      setNewOfficeModalOpen(false);
      setForm(f => ({
        ...f,
        affiliation_type: "agency",
        office_id: String(newOff.id),
        office_name: newOff.name,
        office_phone: newOff.phone || "",
        account_code: newOff.account_code || "11200"
      }));
      setNewOfficeForm({
        name: "",
        name_en: "",
        office_type: "partner_agency",
        city: "",
        phone: "",
        email: "",
        contact_person: "",
        notes: ""
      });
    }
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => fetchWithAuth(`/api/customers/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["customers-list"] });
    }
  });

  const addLogMutation = useMutation({
    mutationFn: (data: any) => fetchWithAuth("/api/travel/contact-logs", { method: "POST", body: JSON.stringify(data) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["customer-profile", activeProfileId] });
      setNewLogSummary("");
    }
  });

  const paymentMutation = useMutation({
    mutationFn: (data: any) => fetchWithAuth(`/api/customers/${activeProfileId}/payments`, { method: "POST", body: JSON.stringify(data) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["customer-profile", activeProfileId] });
      qc.invalidateQueries({ queryKey: ["customers-list"] });
      setPaymentModalOpen(false);
      setPaymentForm({ amount: "", payment_method: "cash", reference: "", notes: "" });
    }
  });

  const handlePreviewStatement = async () => {
    if (!profileData || !profileData.customer) return;
    try {
      const docSettings = await fetchWithAuth<any>("/api/document-print-settings").catch(() => ({}));
      let stmtData: any = null;
      try {
        stmtData = await fetchWithAuth<any>(`/api/accounting/statement/customer/${profileData.customer.id}`);
      } catch (e) {
        stmtData = null;
      }

      const txs = (stmtData && stmtData.transactions && stmtData.transactions.length > 0) ? stmtData.transactions : [
        ...(profileData.bookings || []).map((b: any, idx: number) => ({
          date: b.created_at ? b.created_at.slice(0, 10) : '',
          description: `حجز سفر رقم ${b.booking_code || b.id} - ${b.destination || 'خدمة سفر'}`,
          debit: Number(b.total_amount || 0),
          credit: Number(b.paid_amount || 0),
          running_balance: Number(b.remaining_balance ?? ((b.total_amount || 0) - (b.paid_amount || 0))),
          notes: `حالة الحجز: ${b.status || 'نشط'}`
        }))
      ];

      const html = generateStatementA4Html({
        partyType: "customer",
        party: profileData.customer,
        previousBalance: stmtData?.previousBalance || 0,
        currentBalance: stmtData?.currentBalance ?? profileData.summary?.dueAmount ?? 0,
        transactions: txs,
        settings: docSettings || {}
      });

      setPreviewStatementHtml(html);
      setPreviewStatementOpen(true);
    } catch (err: any) {
      console.error(err);
    }
  };

  const handleSendWhatsApp = () => {
    if (!profileData?.customer) return;
    const phone = profileData.customer.phone || "";
    const name = profileData.customer.name || "";
    const due = profileData.summary?.dueAmount || 0;
    const msg = `مرحباً العميل العزيز ${name}، رصيدكم المستحق لديكم هو ${due} ريال. نسعد بخدمتكم دائماً - OmniFly Pro / نجاز`;
    dispatchWhatsApp({ phone, text: msg });
  };

  const handleExportCsv = () => {
    if (!profileData?.bookings) return;
    const headers = ["رقم الحجز,التاريخ,المسافر,الوجهة,سعر البيع,المدفوع,المتبقي,الحالة\n"];
    const rows = profileData.bookings.map((b: any, idx: number) => 
      `"${b.booking_code || b.id}","${b.created_at || ''}","${b.passenger_name || ''}","${b.destination || ''}",${b.total_amount || 0},${b.paid_amount || 0},${b.remaining_balance || 0},"${b.status || ''}"`
    );
    const blob = new Blob(["\ufeff" + headers.concat(rows).join("\n")], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `statement_${profileData.customer.name}_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
  };

  const resetForm = () => {
    setEditingCustomer(null);
    setForm({
      customer_number: "",
      name: "",
      name_en: "",
      phone: "",
      alternate_phone: "",
      email: "",
      address: "",
      nationality: "سعودي",
      country: "السعودية",
      dob: "",
      gender: "ذكر",
      national_id: "",
      passport_number: "",
      passport_issue_date: "",
      passport_expiry_date: "",
      employer: "",
      notes: "",
      customer_type: "individual",
      affiliation_type: "direct",
      branch_id: directBranches[0] ? String(directBranches[0].id) : "",
      office_id: "",
      office_name: directBranches[0]?.name || "المكتب الرئيسي - المركز الرئيسي",
      office_phone: directBranches[0]?.phone || "",
      account_code: ""
    });
  };

  const handleEdit = (c: any) => {
    setEditingCustomer(c);
    setForm({
      customer_number: c.customer_number || "",
      name: c.name || "",
      name_en: c.name_en || "",
      phone: c.phone || "",
      alternate_phone: c.alternate_phone || "",
      email: c.email || "",
      address: c.address || "",
      nationality: c.nationality || "سعودي",
      country: c.country || "السعودية",
      dob: c.dob || "",
      gender: c.gender || "ذكر",
      national_id: c.national_id || "",
      passport_number: c.passport_number || "",
      passport_issue_date: c.passport_issue_date || "",
      passport_expiry_date: c.passport_expiry_date || "",
      employer: c.employer || "",
      notes: c.notes || "",
      customer_type: c.customer_type || "individual",
      affiliation_type: c.affiliation_type || "direct",
      branch_id: c.branch_id ? String(c.branch_id) : "",
      office_id: c.office_id ? String(c.office_id) : "",
      office_name: c.branch_name || c.office_name || (c.affiliation_type === 'agency' ? "مكتب وسيط" : "المكتب الرئيسي"),
      office_phone: c.office_phone || "",
      account_code: c.account_code || ""
    });
    setModalOpen(true);
  };

  const handleSelectOffice = (officeIdStr: string) => {
    if (officeIdStr === "NEW_OFFICE") {
      setNewOfficeModalOpen(true);
      return;
    }
    const found = offices.find((o: any) => String(o.id) === officeIdStr);
    if (found) {
      setForm(f => ({
        ...f,
        office_id: String(found.id),
        office_name: found.name,
        office_phone: found.phone || "",
        account_code: found.account_code || f.account_code || "11200"
      }));
    } else {
      setForm(f => ({
        ...f,
        office_id: "",
        office_name: ""
      }));
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = (form.name || "").trim().toLowerCase();
    const trimmedNum = (form.customer_number || "").trim();

    if (!trimmedName) {
      toast({ variant: "destructive", title: "تنبيه", description: "يرجى إدخال اسم العميل الكامل بالعربية" });
      return;
    }

    // Check for duplicate name or customer number
    const duplicate = customers.find((c: any) => {
      if (editingCustomer && Number(c.id) === Number(editingCustomer.id)) return false;
      const cName = (c.name || "").trim().toLowerCase();
      const cNum = (c.customer_number || "").trim();
      if (cName === trimmedName) return true;
      if (trimmedNum && cNum && cNum === trimmedNum) return true;
      return false;
    });

    if (duplicate) {
      toast({
        variant: "destructive",
        title: "بيانات مكررة",
        description: "عذراً، اسم العميل أو رقم العميل موجود مسبقاً في النظام. يرجى إدخال اسم أو رقم مختلف لتجنب التكرار."
      });
      return;
    }

    saveMutation.mutate(form);
  };

  return (
    <AdminLayout>
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold flex items-center gap-2 text-slate-800">
              <Users className="w-7 h-7 text-primary" />
              إدارة العملاء والـ CRM (Customer Profile & Accounts)
            </h1>
            <p className="text-sm text-muted-foreground">
              ملفات موحدة للعملاء (أفراد / شركات / VIP)، وتحديد تبعية العميل للمكتب الرئيسي أو المكاتب والوكالات الوسيطة
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button onClick={() => setNewOfficeModalOpen(true)} variant="outline" className="gap-1 text-xs border-slate-300">
              <Building2 className="w-4 h-4 text-amber-600" /> إضافة مكتب / وكالة
            </Button>
            <Button onClick={() => { resetForm(); setModalOpen(true); }} className="bg-primary hover:bg-primary/90 gap-2 font-bold shadow">
              <Plus className="w-4 h-4" /> إضافة عميل جديد
            </Button>
          </div>
        </div>

        {/* Filter bar */}
        <Card className="p-4">
          <div className="flex flex-col md:flex-row items-center gap-3">
            <div className="relative flex-1 w-full">
              <Search className="w-4 h-4 absolute right-3 top-3 text-muted-foreground" />
              <Input
                placeholder="ابحث باسم العميل بالعربية أو الإنجليزية، اسم المكتب التابع له، رقم الجواز أو الهاتف..."
                value={search}
                onChange={e => setSearch(e.target.value)}
                className="pr-9"
              />
            </div>
            <select
              value={typeFilter}
              onChange={e => setTypeFilter(e.target.value)}
              className="h-10 rounded-md border border-input bg-background px-3 text-xs font-semibold w-full md:w-48"
            >
              <option value="">جميع تصنيفات العملاء</option>
              <option value="individual">العملاء الأفراد (Individuals)</option>
              <option value="corporate">الشركات والجهات (Corporate)</option>
              <option value="vip">العملاء الدائمون (VIP)</option>
              <option value="debtor">العملاء المدينون (Debtors)</option>
            </select>
            <select
              value={affiliationFilter}
              onChange={e => setAffiliationFilter(e.target.value)}
              className="h-10 rounded-md border border-input bg-background px-3 text-xs font-semibold w-full md:w-52"
            >
              <option value="">جميع جهات التبعية</option>
              <option value="direct">🏢 تابع للمكتب مباشرة</option>
              <option value="agency">🏬 تابع لمكتب / وكيل وسيط</option>
            </select>
          </div>
        </Card>

        {/* Customers Table */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-lg">قائمة العملاء المسجلين ({customers.length})</CardTitle>
          </CardHeader>
          <CardContent>
            {isLoading ? (
              <div className="p-8 text-center text-muted-foreground">جاري تحميل العملاء...</div>
            ) : customers.length === 0 ? (
              <div className="p-8 text-center text-muted-foreground">لا يوجد عملاء مطابقون للبحث</div>
            ) : (
              <div className="overflow-x-auto scrollbar-thin scrollbar-thumb-slate-300">
                <table className="w-full text-sm text-right border-collapse min-w-[900px]">
                  <thead>
                    <tr className="bg-muted/50 border-b text-slate-700 font-bold">
                      <th className="p-3">#</th>
                      <th className="p-3">اسم العميل بالعربية والإنجليزية</th>
                      <th className="p-3">تبعية المكتب / الوكالة</th>
                      <th className="p-3">التصنيف</th>
                      <th className="p-3">رقم الهاتف</th>
                      <th className="p-3">رقم الجواز / الهوية</th>
                      <th className="p-3">إجمالي التعاملات</th>
                      <th className="p-3">الحجوزات والمسافرين</th>
                      <th className="p-3 text-center">الإجراءات</th>
                    </tr>
                  </thead>
                  <tbody>
                    {paginatedCustomers.map((c, idx) => {
                      const badge = TYPE_BADGES[c.customer_type] || { label: c.customer_type || "فرد", class: "bg-slate-100" };
                      const isDirect = !c.affiliation_type || c.affiliation_type === 'direct';
                      return (
                        <tr key={`cust-${c.id || idx}`} className="border-b hover:bg-slate-50 transition-colors">
                          <td className="p-3 font-mono text-xs text-muted-foreground">{(page - 1) * pageSize + idx + 1}</td>
                          <td className="p-3">
                            <div className="flex items-center gap-2">
                              <span className="font-bold text-slate-900">{c.name}</span>
                              {c.customer_number && (
                                <span className="text-[10px] font-mono font-bold bg-emerald-50 text-emerald-800 border border-emerald-200 px-1.5 py-0.5 rounded">
                                  #{c.customer_number}
                                </span>
                              )}
                            </div>
                            <div className="flex flex-wrap gap-1.5 items-center mt-0.5">
                              {c.name_en && <span className="text-xs font-mono text-muted-foreground">{c.name_en}</span>}
                              {c.account_code && (
                                <span className="inline-flex items-center text-[10px] font-mono px-1 py-0.25 bg-slate-100 text-slate-600 rounded border border-slate-200" title="رمز الحساب المالي">
                                  📂 {c.account_code}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="p-3">
                            {isDirect ? (
                              <div className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-bold bg-blue-50 text-blue-800 border border-blue-200">
                                <Building2 className="w-3.5 h-3.5 text-blue-600" />
                                <span>مباشر: {c.branch_name || c.office_name || "المكتب الرئيسي"}</span>
                              </div>
                            ) : (
                              <div className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-bold bg-amber-50 text-amber-900 border border-amber-200">
                                <Store className="w-3.5 h-3.5 text-amber-600" />
                                <span>تابع لمكتب: {c.office_name || "مكتب وسيط"}</span>
                              </div>
                            )}
                          </td>
                          <td className="p-3">
                            <span className={`px-2 py-0.5 text-xs font-bold rounded-full border ${badge.class}`}>
                              {badge.label}
                            </span>
                          </td>
                          <td className="p-3 font-mono text-xs">{c.phone || "-"}</td>
                          <td className="p-3 font-mono text-xs">
                            {c.passport_number ? `جواز: ${c.passport_number}` : c.national_id ? `هوية: ${c.national_id}` : "-"}
                          </td>
                          <td className="p-3 font-mono font-bold">
                            {c.affiliation_type === 'agency' ? (
                              <span className="text-slate-400 cursor-help" title="هذا العميل تابع لمكتب وسيط، رصيده المالي مستقل هو صفر، ويتم احتساب مبيعاته على حساب المكتب">
                                0.00 ريال <span className="text-[10px] block font-normal text-amber-600">تابع لمكتب</span>
                              </span>
                            ) : (
                              <span className="text-emerald-700">
                                {Number(c.totalPurchases || 0).toLocaleString()} ريال
                              </span>
                            )}
                          </td>
                          <td className="p-3 text-xs">
                            <span className="font-semibold text-primary">{c.bookingsCount || 0} حجوزات</span> / <span className="text-slate-600">{c.passengersCount || 0} مسافرين</span>
                          </td>
                          <td className="p-3">
                            <div className="flex items-center justify-center gap-1">
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-8 gap-1 text-xs font-bold border-primary text-primary hover:bg-primary/10"
                                onClick={() => setActiveProfileId(c.id)}
                              >
                                <Eye className="w-3.5 h-3.5" /> الملف الموحد
                              </Button>
                              <Button variant="ghost" size="icon" className="h-8 w-8 text-blue-600 hover:bg-blue-50" onClick={() => handleEdit(c)}>
                                <Edit2 className="w-4 h-4" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-8 w-8 text-red-600 hover:bg-red-50"
                                title="حذف العميل"
                                onClick={() => {
                                  setDeleteTarget({ id: c.id, label: c.name });
                                }}
                              >
                                <Trash2 className="w-4 h-4" />
                              </Button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <TablePagination
                  totalItems={customers.length}
                  page={page}
                  pageSize={pageSize}
                  onPageChange={setPage}
                  onPageSizeChange={(size) => { setPageSize(size); setPage(1); }}
                />
              </div>
            )}
          </CardContent>
        </Card>

        {/* Add / Edit Customer Modal (Matching Screenshot Design) */}
        <Dialog open={modalOpen} onOpenChange={setModalOpen}>
          <DialogContent className="max-w-4xl max-h-[95vh] overflow-y-auto" dir="rtl">
            <DialogHeader className="border-b pb-3">
              <DialogTitle className="text-lg font-bold text-slate-900">
                {editingCustomer ? "تعديل بيانات العميل" : "تسجيل عميل جديد"}
              </DialogTitle>
              <DialogDescription className="text-xs text-slate-500">
                إدخال بيانات التواصل والتصنيف وجواز السفر مع تحديد تبعية المكتب والجهة
              </DialogDescription>
            </DialogHeader>

            <form onSubmit={handleSubmit} className="space-y-5 py-3">

              {/* Section 1: تبعية العميل */}
              <div className="space-y-2">
                <label className="text-xs font-extrabold text-slate-900 flex items-center gap-1.5 border-r-4 border-primary pr-2">
                  <span>تبعية العميل</span>
                </label>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {/* Option 1: Direct Customer */}
                  <div
                    onClick={() => {
                      const defBranch = selectedDirectBranch || directBranches[0];
                      setForm(f => ({
                        ...f,
                        affiliation_type: 'direct',
                        branch_id: defBranch ? String(defBranch.id) : f.branch_id,
                        office_id: "",
                        office_name: defBranch?.name || "المكتب الرئيسي - المركز الرئيسي",
                        office_phone: defBranch?.phone || "",
                        account_code: ""
                      }));
                    }}
                    className={`relative flex items-start gap-3 p-3.5 rounded-xl border cursor-pointer transition-all ${
                      form.affiliation_type === 'direct'
                        ? 'border-primary bg-primary/5 ring-1 ring-primary'
                        : 'border-slate-200 bg-white hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center h-5 mt-0.5">
                      <input
                        type="radio"
                        name="affiliation_type"
                        checked={form.affiliation_type === 'direct'}
                        onChange={() => {}}
                        className="h-4 w-4 text-primary border-slate-300 focus:ring-primary"
                      />
                    </div>
                    <div className="flex flex-col text-right">
                      <span className="text-xs font-extrabold text-slate-900">تابع للمكتب مباشرة (عميل مباشر)</span>
                      <span className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
                        العميل يتعامل مباشرة مع مكتبنا الرئيسي / الإدارة أو أحد فرعينا
                      </span>
                    </div>
                  </div>

                  {/* Option 2: Agency Customer */}
                  <div
                    onClick={() => setForm(f => ({ ...f, affiliation_type: 'agency', account_code: "" }))}
                    className={`relative flex items-start gap-3 p-3.5 rounded-xl border cursor-pointer transition-all ${
                      form.affiliation_type === 'agency'
                        ? 'border-primary bg-primary/5 ring-1 ring-primary'
                        : 'border-slate-200 bg-white hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center h-5 mt-0.5">
                      <input
                        type="radio"
                        name="affiliation_type"
                        checked={form.affiliation_type === 'agency'}
                        onChange={() => {}}
                        className="h-4 w-4 text-primary border-slate-300 focus:ring-primary"
                      />
                    </div>
                    <div className="flex flex-col text-right">
                      <span className="text-xs font-extrabold text-slate-900">تابع لمكتب / وكيل وسيط</span>
                      <span className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
                        العميل محول أو مسجل عن طريق مكتب سفر أو وكيل فرعي وسيط
                      </span>
                    </div>
                  </div>
                </div>

                {/* Sub-selection depending on affiliation */}
                {form.affiliation_type === 'direct' ? (
                  <div className="space-y-1.5 pt-1">
                    <label className="text-xs font-bold text-slate-700">اختر فرع / مقر المكتب الرئيسي *</label>
                    <select
                      value={directBranches.length > 0 ? (selectedDirectBranch ? String(selectedDirectBranch.id) : "") : (form.office_name || "المكتب الرئيسي - المركز الرئيسي (صنعاء / الرياض)")}
                      onChange={e => {
                        if (directBranches.length > 0) {
                          const picked = directBranches.find((b: any) => String(b.id) === e.target.value);
                          if (picked) {
                            setForm(f => ({
                              ...f,
                              branch_id: String(picked.id),
                              office_name: picked.name,
                              office_phone: picked.phone || "",
                              office_id: ""
                            }));
                          }
                        } else {
                          setForm(f => ({ ...f, office_name: e.target.value, office_id: "", branch_id: "" }));
                        }
                      }}
                      className="flex h-10 w-full rounded-md border border-input bg-white px-3 py-2 text-xs font-bold text-slate-900"
                    >
                      {directBranches.length > 0 ? (
                        directBranches.map((b: any, idx: number) => (
                          <option key={`branch-opt-${b.id || idx}`} value={String(b.id)}>
                            {b.name}{b.code ? ` (${b.code})` : ""}{b.city ? ` - ${b.city}` : ""}{b.phone ? ` (هاتف: ${b.phone})` : ""}{Number(b.active) === 0 ? " [معطل]" : ""}
                          </option>
                        ))
                      ) : (
                        <>
                          <option value="المكتب الرئيسي - المركز الرئيسي (صنعاء / الرياض)">
                            المكتب الرئيسي - المركز الرئيسي (صنعاء / الرياض)
                          </option>
                          <option value="فرع عدن - شارع تسعين">فرع عدن - شارع تسعين</option>
                          <option value="فرع الرياض - حي الملز">فرع الرياض - حي الملز</option>
                        </>
                      )}
                    </select>
                    <p className="text-[11px] text-slate-500">
                      عميل مباشر للمكتب، سيتم إنشاء حساب مالي مستقل وكشف حساب خاص به ضمن دليل الحسابات (1200).
                    </p>
                  </div>
                ) : (
                  <div className="space-y-1.5 pt-1">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-bold text-slate-700">الوكيل / المكتب الوسيط *</label>
                      <button
                        type="button"
                        onClick={() => setNewOfficeModalOpen(true)}
                        className="text-[11px] font-extrabold text-primary hover:underline"
                      >
                        + إضافة مكتب او وكيل جديد
                      </button>
                    </div>
                    <select
                      value={form.office_id || ""}
                      onChange={e => {
                        if (e.target.value === "NEW_OFFICE") {
                          setNewOfficeModalOpen(true);
                        } else {
                          handleSelectOffice(e.target.value);
                        }
                      }}
                      className="flex h-10 w-full rounded-md border border-input bg-white px-3 py-2 text-xs font-bold text-slate-900"
                    >
                      <option value="" disabled>-- اختر المكتب / الوكيل الوسيط --</option>
                      {offices.map((o: any, idx) => (
                        <option key={`customers-o-id-${o.id || idx}-${idx}`} value={o.id}>{o.name} {o.phone ? `(هاتف: ${o.phone})` : ""}</option>
                      ))}
                      <option value="NEW_OFFICE" className="font-bold text-primary">+ إضافة مكتب جديد...</option>
                    </select>
                  </div>
                )}
              </div>

              {/* Section 2: بيانات العميل */}
              <div className="space-y-3 pt-1">
                <label className="text-xs font-extrabold text-slate-900 flex items-center gap-1.5 border-r-4 border-primary pr-2">
                  <span>بيانات العميل</span>
                </label>
                
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
                  <div className="space-y-1">
                    <label className="text-xs font-bold text-slate-700">رقم العميل (Customer ID / Code)</label>
                    <Input
                      placeholder="CUST-1001 أو يترك تلقائياً"
                      value={form.customer_number}
                      onChange={e => setForm(f => ({ ...f, customer_number: e.target.value }))}
                      className="h-10 text-xs font-mono"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-bold text-slate-700">تصنيف العميل (Category) *</label>
                    <select
                      value={form.customer_type}
                      onChange={e => setForm(f => ({ ...f, customer_type: e.target.value }))}
                      className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-xs font-semibold"
                    >
                      <option value="individual">عميل فرد (Individual)</option>
                      <option value="corporate">شركة / جهة (Corporate)</option>
                      <option value="vip">عميل دائم VIP</option>
                      <option value="debtor">عميل مدين (Debtor)</option>
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-bold text-slate-700">الاسم الكامل بالعربية *</label>
                    <Input
                      required
                      placeholder="مثال: عبدالله محمد العتيبي"
                      value={form.name}
                      onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
                      className="h-10 text-xs"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-bold text-slate-700">الاسم بالإنجليزية (حسب الجواز)</label>
                    <Input
                      placeholder="مثال: ABDULLAH MOHAMMED ALOTAIBI"
                      value={form.name_en}
                      onChange={e => setForm(f => ({ ...f, name_en: e.target.value }))}
                      className="h-10 text-xs font-mono"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-bold text-slate-700">رقم الهاتف الأساسي *</label>
                    <Input
                      required
                      placeholder="0500000000"
                      value={form.phone}
                      onChange={e => setForm(f => ({ ...f, phone: e.target.value }))}
                      className="h-10 text-xs font-mono"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-bold text-slate-700">هاتف بديل / واتساب</label>
                    <Input
                      placeholder="0550000000"
                      value={form.alternate_phone}
                      onChange={e => setForm(f => ({ ...f, alternate_phone: e.target.value }))}
                      className="h-10 text-xs font-mono"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-bold text-slate-700">البريد الإلكتروني</label>
                    <Input
                      type="email"
                      placeholder="client@email.com"
                      value={form.email}
                      onChange={e => setForm(f => ({ ...f, email: e.target.value }))}
                      className="h-10 text-xs"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-bold text-slate-700">رقم جواز السفر</label>
                    <Input
                      placeholder="A1234567"
                      value={form.passport_number}
                      onChange={e => setForm(f => ({ ...f, passport_number: e.target.value }))}
                      className="h-10 text-xs font-mono"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-bold text-slate-700">تاريخ انتهاء الجواز</label>
                    <Input
                      type="date"
                      value={form.passport_expiry_date}
                      onChange={e => setForm(f => ({ ...f, passport_expiry_date: e.target.value }))}
                      className="h-10 text-xs text-muted-foreground"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-bold text-slate-700">رقم الهوية الوطنية / السجل</label>
                    <Input
                      placeholder="1088776655"
                      value={form.national_id}
                      onChange={e => setForm(f => ({ ...f, national_id: e.target.value }))}
                      className="h-10 text-xs font-mono"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-xs font-bold text-slate-700">جهة العمل / الشركة</label>
                    <Input
                      placeholder="اسم جهة العمل"
                      value={form.employer}
                      onChange={e => setForm(f => ({ ...f, employer: e.target.value }))}
                      className="h-10 text-xs"
                    />
                  </div>
                </div>
              </div>

              {/* Section 3: ملاحظات العميل والتفصيلات */}
              <div className="space-y-1.5 pt-1">
                <label className="text-xs font-extrabold text-slate-900 flex items-center gap-1.5 border-r-4 border-primary pr-2">
                  <span>ملاحظات العميل والتفصيلات</span>
                </label>
                <textarea
                  rows={2}
                  className="flex w-full rounded-md border border-input bg-background px-3 py-2 text-xs"
                  placeholder="ملاحظات العميل الخاصة، التفضيلات، والتسهيلات الائتمانية..."
                  value={form.notes}
                  onChange={e => setForm(f => ({ ...f, notes: e.target.value }))}
                />
              </div>

              <DialogFooter className="pt-3 border-t gap-2 sm:gap-0">
                <Button type="button" variant="outline" onClick={() => setModalOpen(false)} className="px-6 text-xs font-bold">
                  إلغاء
                </Button>
                <Button type="submit" disabled={saveMutation.isPending} className="bg-primary hover:bg-primary/90 px-8 font-bold text-xs">
                  {saveMutation.isPending ? "جاري الحفظ..." : "حفظ بيانات العميل"}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>

        {/* Quick Add Office / Agency Modal */}
        <Dialog open={newOfficeModalOpen} onOpenChange={setNewOfficeModalOpen}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <Building2 className="w-5 h-5 text-primary" />
                إضافة مكتب / وكيل سفر جديد
              </DialogTitle>
              <DialogDescription>
                تسجيل مكتب شريك أو وكالة وسيطة أو فرع جديد للربط مع العملاء والمعاملات
              </DialogDescription>
            </DialogHeader>

            <form
              onSubmit={e => {
                e.preventDefault();
                saveOfficeMutation.mutate(newOfficeForm);
              }}
              className="space-y-3 py-2"
            >
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-700">اسم المكتب أو الوكالة *</label>
                <Input
                  required
                  placeholder="مثال: وكالة الأمان للسفريات"
                  value={newOfficeForm.name}
                  onChange={e => setNewOfficeForm(f => ({ ...f, name: e.target.value }))}
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-700">نوع الجهة / المكتب *</label>
                  <select
                    value={newOfficeForm.office_type}
                    onChange={e => setNewOfficeForm(f => ({ ...f, office_type: e.target.value }))}
                    className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-xs font-bold text-slate-900"
                  >
                    <option value="partner_agency">وكيل وسيط شريك</option>
                    <option value="branch">فرع تابع لمكتب</option>
                    <option value="b2b_office">مكتب خدمات تأشيرات</option>
                    <option value="sub_agent">وكيل فرعي مستقل</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-700">المدينة / الدولة</label>
                  <Input
                    placeholder="صنعاء / الرياض"
                    value={newOfficeForm.city}
                    onChange={e => setNewOfficeForm(f => ({ ...f, city: e.target.value }))}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-700">رقم الهاتف / الواتساب</label>
                  <Input
                    placeholder="0500000000"
                    value={newOfficeForm.phone}
                    onChange={e => setNewOfficeForm(f => ({ ...f, phone: e.target.value }))}
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-700">الشخص المسؤول</label>
                  <Input
                    placeholder="أ. المدير المسؤول"
                    value={newOfficeForm.contact_person}
                    onChange={e => setNewOfficeForm(f => ({ ...f, contact_person: e.target.value }))}
                  />
                </div>
              </div>

              <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-950 flex items-start gap-2.5">
                <Check className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                <div className="leading-relaxed">
                  <span className="font-bold text-emerald-900 block">فتح حساب فوري في دليل الحسابات:</span>
                  بمجرد إضافة هذا المكتب، سيتم تلقائياً فتح حساب مالي له في شجرة الحسابات (الذمم المدينة - مكاتب ووكلاء 11200). وستُرحل كافة المعاملات والتذاكر والتأشيرات لجميع العملاء التابعين له إلى كشف حساب هذا المكتب مباشرة دون إنشاء حسابات مستقلة للعملاء التابعين.
                </div>
              </div>

              <DialogFooter className="pt-3">
                <Button type="button" variant="outline" onClick={() => setNewOfficeModalOpen(false)}>إلغاء</Button>
                <Button type="submit" disabled={saveOfficeMutation.isPending} className="bg-primary hover:bg-primary/90 font-bold">
                  {saveOfficeMutation.isPending ? "جاري الإضافة..." : "إضافة وحفظ المكتب"}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>

        {/* Unified Detailed Client Profile Modal (الملف الموحد للعميل) */}
        <Dialog open={Boolean(activeProfileId)} onOpenChange={open => !open && setActiveProfileId(null)}>
          <DialogContent className="max-w-4xl max-h-[92vh] overflow-y-auto">
            {isLoadingProfile || !profileData ? (
              <div className="p-12 text-center text-muted-foreground">جاري تحميل الملف الموحد...</div>
            ) : (
              <div className="space-y-6">
                {/* Profile Header */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between p-4 bg-slate-900 text-white rounded-xl gap-4">
                  <div>
                    <h2 className="text-2xl font-bold">{profileData.customer.name}</h2>
                    {profileData.customer.name_en && <p className="text-sm font-mono opacity-80">{profileData.customer.name_en}</p>}
                    <div className="flex flex-wrap items-center gap-3 text-xs mt-2 opacity-90">
                      <span>📱 {profileData.customer.phone}</span>
                      {profileData.customer.email && <span>✉️ {profileData.customer.email}</span>}
                      {profileData.customer.passport_number && <span>📄 جواز: {profileData.customer.passport_number}</span>}
                    </div>
                  </div>

                  <div className="flex flex-col items-end gap-1.5">
                    <div className="flex items-center gap-2">
                      <span className="px-3 py-1 bg-primary text-white text-xs font-bold rounded-full">
                        {profileData.customer.customer_type || "عميل"}
                      </span>
                      <span className={`px-2.5 py-1 text-xs font-bold rounded-full ${
                        profileData.customer.affiliation_type === 'agency' ? 'bg-amber-400 text-amber-950' : 'bg-blue-400 text-blue-950'
                      }`}>
                        {profileData.customer.affiliation_type === 'agency' ? `🏬 تابع لمكتب: ${profileData.customer.office_name || "وسيط"}` : `🏢 مباشر: ${profileData.customer.office_name || "المكتب الرئيسي"}`}
                      </span>
                    </div>
                    <span className="text-xs opacity-75 font-mono">رقم العميل: #{profileData.customer.id}</span>
                  </div>
                </div>

                {/* Profile Summary KPIs */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="p-3 bg-slate-100 rounded-lg border">
                    <p className="text-xs text-muted-foreground">إجمالي المبيعات</p>
                    <p className="text-lg font-bold font-mono text-slate-900">{Number(profileData.summary.totalSales || 0).toLocaleString()} ريال</p>
                  </div>
                  <div className="p-3 bg-emerald-50 rounded-lg border border-emerald-200">
                    <p className="text-xs text-emerald-800">المسدد</p>
                    <p className="text-lg font-bold font-mono text-emerald-700">{Number(profileData.summary.paidAmount || 0).toLocaleString()} ريال</p>
                  </div>
                  <div className="p-3 bg-amber-50 rounded-lg border border-amber-200">
                    <p className="text-xs text-amber-800">المتبقي الآجل</p>
                    <p className="text-lg font-bold font-mono text-amber-700">{Number(profileData.summary.dueAmount || 0).toLocaleString()} ريال</p>
                  </div>
                  <div className="p-3 bg-blue-50 rounded-lg border border-blue-200">
                    <p className="text-xs text-blue-800">إجمالي الحجوزات</p>
                    <p className="text-lg font-bold font-mono text-blue-700">{profileData.summary.totalBookingsCount} حجز</p>
                  </div>
                </div>

                {/* Profile Tabs Navigation */}
                <div className="flex border-b overflow-x-auto gap-2 pb-1">
                  {[
                    ["bookings", "حجوزات وتذاكر الطيران", Ticket],
                    ["visas", "معاملات التأشيرات", Globe],
                    ["hotels", "الحجوزات الفندقية", Hotel],
                    ["passengers", "المسافرون التابعون", Luggage],
                    ["statement", "كشف الحساب والمالية", FileText],
                    ["logs", "سجل التواصل والملاحظات", MessageSquare]
                  ].map(([id, title, Icon]: any, idx) => (
                    <button
                      key={`customers-id-${id || idx}-${idx}`}
                      onClick={() => setProfileTab(id)}
                      className={`flex items-center gap-1.5 px-3 py-2 text-xs font-bold rounded-t-lg transition-colors whitespace-nowrap ${
                        profileTab === id ? "bg-primary text-white" : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" /> {title}
                    </button>
                  ))}
                </div>

                {/* Tab 1: Bookings */}
                {profileTab === "bookings" && (
                  <div className="space-y-3">
                    <h3 className="text-sm font-bold">تذاكر وحجوزات الطيران الخاصة بالعميل</h3>
                    {profileData.bookings.length === 0 ? (
                      <p className="text-xs text-muted-foreground p-4 text-center">لا توجد حجوزات طيران لهذا العميل</p>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-xs text-right border">
                          <thead className="bg-slate-100 font-bold border-b">
                            <tr>
                              <th className="p-2">رقم الحجز</th>
                              <th className="p-2">PNR</th>
                              <th className="p-2">المسافر</th>
                              <th className="p-2">المسار</th>
                              <th className="p-2">المغادرة</th>
                              <th className="p-2">سعر البيع</th>
                              <th className="p-2">الحالة</th>
                            </tr>
                          </thead>
                          <tbody>
                            {profileData.bookings.map((b: any, idx) => (
                              <tr key={`customers-b-id-${b.id || idx}-${idx}`} className="border-b">
                                <td className="p-2 font-mono font-bold text-primary">{b.booking_number}</td>
                                <td className="p-2 font-mono">{b.pnr || "-"}</td>
                                <td className="p-2">{b.passenger_name || "نفس العميل"}</td>
                                <td className="p-2">{b.origin_city} ⬅️ {b.destination_city}</td>
                                <td className="p-2 font-mono">{b.departure_date}</td>
                                <td className="p-2 font-mono font-bold">{Number(b.selling_price || 0).toLocaleString()} ريال</td>
                                <td className="p-2 font-bold">{b.status}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}

                {/* Tab 2: Visas */}
                {profileTab === "visas" && (
                  <div className="space-y-3">
                    <h3 className="text-sm font-bold">معاملات التأشيرات الخاصة بالعميل</h3>
                    {profileData.visas.length === 0 ? (
                      <p className="text-xs text-muted-foreground p-4 text-center">لا توجد معاملات تأشيرات لهذا العميل</p>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-xs text-right border">
                          <thead className="bg-slate-100 font-bold border-b">
                            <tr>
                              <th className="p-2">رقم المعاملة</th>
                              <th className="p-2">الدولة</th>
                              <th className="p-2">نوع التأشيرة</th>
                              <th className="p-2">المستندات الناقصة</th>
                              <th className="p-2">الحالة</th>
                            </tr>
                          </thead>
                          <tbody>
                            {profileData.visas.map((v: any, idx) => (
                              <tr key={`customers-v-id-${v.id || idx}-${idx}`} className="border-b">
                                <td className="p-2 font-mono font-bold">{v.visa_number}</td>
                                <td className="p-2 font-bold">{v.country}</td>
                                <td className="p-2">{v.visa_type}</td>
                                <td className="p-2 text-amber-800 font-bold">{v.missing_docs || "مكتملة ✅"}</td>
                                <td className="p-2 font-bold">{v.status}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}

                {/* Tab 3: Hotels */}
                {profileTab === "hotels" && (
                  <div className="space-y-3">
                    <h3 className="text-sm font-bold">الحجوزات الفندقية والإقامة</h3>
                    {profileData.hotels.length === 0 ? (
                      <p className="text-xs text-muted-foreground p-4 text-center">لا توجد حجوزات فندقية لهذا العميل</p>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-xs text-right border">
                          <thead className="bg-slate-100 font-bold border-b">
                            <tr>
                              <th className="p-2">المرجع</th>
                              <th className="p-2">اسم الفندق</th>
                              <th className="p-2">المدينة</th>
                              <th className="p-2">تاريخ الإقامة</th>
                              <th className="p-2">السعر</th>
                            </tr>
                          </thead>
                          <tbody>
                            {profileData.hotels.map((h: any, idx) => (
                              <tr key={`customers-h-id-${h.id || idx}-${idx}`} className="border-b">
                                <td className="p-2 font-mono font-bold">{h.booking_ref}</td>
                                <td className="p-2 font-bold">{h.hotel_name}</td>
                                <td className="p-2">{h.city_country}</td>
                                <td className="p-2 font-mono">{h.check_in} ⬅️ {h.check_out}</td>
                                <td className="p-2 font-mono font-bold">{Number(h.selling_price || 0).toLocaleString()} ريال</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}

                {/* Tab 4: Passengers */}
                {profileTab === "passengers" && (
                  <div className="space-y-3">
                    <h3 className="text-sm font-bold">قائمة المسافرين المكفولين والتابعين للعميل</h3>
                    {profileData.passengers.length === 0 ? (
                      <p className="text-xs text-muted-foreground p-4 text-center">لا يوجد مسافرون مضافون تحت كفالة هذا العميل</p>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-xs text-right border">
                          <thead className="bg-slate-100 font-bold border-b">
                            <tr>
                              <th className="p-2">الاسم بالعربية والإنجليزية</th>
                              <th className="p-2">اللقب/الجنس</th>
                              <th className="p-2">رقم الجواز</th>
                              <th className="p-2">تاريخ الانتهاء</th>
                              <th className="p-2">الجنسية</th>
                            </tr>
                          </thead>
                          <tbody>
                            {profileData.passengers.map((p: any, idx) => (
                              <tr key={`customers-p-id-${p.id || idx}-${idx}`} className="border-b">
                                <td className="p-2 font-bold">{p.name_ar} <span className="font-normal font-mono opacity-75">({p.name_en})</span></td>
                                <td className="p-2">{p.title} - {p.gender}</td>
                                <td className="p-2 font-mono font-bold">{p.passport_number || "-"}</td>
                                <td className="p-2 font-mono">{p.passport_expiry_date || "-"}</td>
                                <td className="p-2">{p.nationality || "-"}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}

                {/* Tab 5: Statement of Account (كشف حساب العميل) */}
                {profileTab === "statement" && (
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between border-b pb-3 gap-2">
                      <h3 className="text-sm font-bold text-slate-800">كشف حساب العميل التفصيلي (Statement of Account)</h3>
                      <div className="flex flex-wrap items-center gap-2">
                        <Button size="sm" onClick={handlePreviewStatement} className="gap-1 text-xs bg-primary hover:bg-primary/90 font-bold">
                          <Eye className="w-3.5 h-3.5" /> استعراض كشف الحساب بشاشة كاملة
                        </Button>
                        <Button size="sm" onClick={async () => {
                          if (!profileData || !profileData.customer) return;
                          try {
                            const docSettings = await fetchWithAuth<any>("/api/document-print-settings").catch(() => ({}));
                            let stmtData: any = null;
                            try {
                              stmtData = await fetchWithAuth<any>(`/api/accounting/statement/customer/${profileData.customer.id}`);
                            } catch (e) {
                              stmtData = null;
                            }

                            const txs = (stmtData && stmtData.transactions && stmtData.transactions.length > 0) ? stmtData.transactions : [
                              ...(profileData.bookings || []).map((b: any, idx) => ({
                                date: b.created_at ? b.created_at.slice(0, 10) : '',
                                description: `حجز سفر رقم ${b.booking_code || b.id} - ${b.destination || 'خدمة سفر'}`,
                                debit: Number(b.total_amount || 0),
                                credit: Number(b.paid_amount || 0),
                                running_balance: Number(b.remaining_balance ?? ((b.total_amount || 0) - (b.paid_amount || 0))),
                                notes: `حالة الحجز: ${b.status || 'نشط'}`
                              }))
                            ];

                            const html = generateStatementA4Html({
                              partyType: "customer",
                              party: profileData.customer,
                              previousBalance: stmtData?.previousBalance || 0,
                              currentBalance: stmtData?.currentBalance ?? profileData.summary?.dueAmount ?? 0,
                              transactions: txs,
                              settings: docSettings || {}
                            });

                            printA4Html(html, `كشف حساب عميل معتمد - ${profileData.customer.name}`);
                          } catch (err: any) {
                            console.error(err);
                          }
                        }} className="gap-1 text-xs bg-slate-800 font-bold">
                          <Printer className="w-3.5 h-3.5" /> طباعة معتمد (A4)
                        </Button>
                        <Button size="sm" variant="outline" onClick={handleExportCsv} className="gap-1 text-xs border-slate-300">
                          تصدير CSV
                        </Button>
                        <Button size="sm" variant="outline" onClick={handleSendWhatsApp} className="gap-1 text-xs text-emerald-700 border-emerald-300 bg-emerald-50 hover:bg-emerald-100">
                          <MessageSquare className="w-3.5 h-3.5" /> إرسال واتساب
                        </Button>
                        <Button size="sm" onClick={() => setPaymentModalOpen(true)} className="gap-1 text-xs bg-emerald-600 hover:bg-emerald-700 font-bold text-white">
                          <DollarSign className="w-3.5 h-3.5" /> تسجیل دفعة / سند قبض
                        </Button>
                      </div>
                    </div>

                    <div className="p-4 border rounded-lg bg-slate-50 space-y-3">
                      {profileData.summary.isAgencyAffiliated ? (
                        <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg">
                          <div className="flex items-center gap-2 text-amber-800 font-bold mb-1">
                            <AlertCircle className="w-5 h-5 text-amber-600" />
                            <span>تنبيه مالي: عميل تابع لمكتب وسيط</span>
                          </div>
                          <p className="text-xs text-amber-700 leading-relaxed">
                            هذا العميل يتبع محاسبياً لمكتب <strong>({profileData.customer.office_name})</strong>. 
                            لا يتم إنشاء حساب مالي مستقل له، وكافة العمليات تظهر في <strong>كشف حساب المكتب</strong>. 
                            الرصيد المعروض هنا هو "صفر" لأن الذمة المالية تقع على عاتق المكتب وليس العميل.
                          </p>
                        </div>
                      ) : (
                        <div className="grid grid-cols-3 gap-2 text-center">
                          <div className="p-2 bg-white rounded border">
                            <p className="text-xs text-muted-foreground">إجمالي الحساب (المدين)</p>
                            <p className="text-base font-bold font-mono text-slate-900">{Number(profileData.summary.totalSales || 0).toLocaleString()} ريال</p>
                          </div>
                          <div className="p-2 bg-white rounded border">
                            <p className="text-xs text-emerald-700 font-bold">إجمالي المدفوع (الدائن)</p>
                            <p className="text-base font-bold font-mono text-emerald-700">{Number(profileData.summary.paidAmount || 0).toLocaleString()} ريال</p>
                          </div>
                          <div className="p-2 bg-white rounded border">
                            <p className="text-xs text-amber-700 font-bold">الرصيد النهائي المستحق</p>
                            <p className="text-base font-bold font-mono text-amber-700">{Number(profileData.summary.dueAmount || 0).toLocaleString()} ريال</p>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* Tab 6: Communication Logs & Notes */}
                {profileTab === "logs" && (
                  <div className="space-y-4">
                    <h3 className="text-sm font-bold">سجل التواصل وملاحظات خدمة العملاء</h3>

                    {/* Add Log Form */}
                    <div className="p-3 border rounded-lg bg-slate-50 space-y-2">
                      <div className="flex items-center gap-2">
                        <select
                          value={newLogType}
                          onChange={e => setNewLogType(e.target.value)}
                          className="h-9 rounded border text-xs px-2 bg-white font-bold"
                        >
                          <option value="واتساب">واتساب</option>
                          <option value="اتصال">اتصال هاتف</option>
                          <option value="بريد إلكتروني">بريد إلكتروني</option>
                          <option value="زيارة مكتب">زيارة لمكتب</option>
                        </select>
                        <Input
                          placeholder="اكتب ملخص التواصل مع العميل..."
                          value={newLogSummary}
                          onChange={e => setNewLogSummary(e.target.value)}
                          className="h-9 text-xs bg-white flex-1"
                        />
                        <Button
                          disabled={!newLogSummary || addLogMutation.isPending}
                          onClick={() => addLogMutation.mutate({ customer_id: activeProfileId, contact_type: newLogType, summary: newLogSummary })}
                          className="h-9 text-xs font-bold"
                        >
                          إضافة ملاحظة
                        </Button>
                      </div>
                    </div>

                    <div className="space-y-2">
                      {profileData.contactLogs.length === 0 ? (
                        <p className="text-xs text-muted-foreground p-4 text-center">لا توجد سجلات تواصل سابقة</p>
                      ) : (
                        profileData.contactLogs.map((log: any, idx) => (
                          <div key={`customers-log-id-${log.id || idx}-${idx}`} className="p-3 border rounded-lg bg-white flex items-center justify-between text-xs">
                            <div>
                              <div className="flex items-center gap-2 font-bold text-slate-800">
                                <span className="bg-slate-100 px-2 py-0.5 rounded text-[11px]">{log.contact_type}</span>
                                <span>{log.summary}</span>
                              </div>
                              <p className="text-[10px] text-muted-foreground mt-1">بواسطة: {log.user_name || "الموظف"}</p>
                            </div>
                            <span className="font-mono text-muted-foreground text-[10px]">{log.contact_date}</span>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}
          </DialogContent>
        </Dialog>

        {/* Full-Screen Statement Preview Modal */}
        <Dialog open={previewStatementOpen} onOpenChange={setPreviewStatementOpen}>
          <DialogContent dir="rtl" className="max-w-[98vw] sm:max-w-[95vw] w-full h-[94dvh] max-h-[94dvh] flex flex-col p-0 overflow-hidden rounded-xl sm:rounded-2xl [&>button]:hidden">
            <div className="bg-slate-900 text-white p-3 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 shrink-0">
              <div className="flex items-center justify-between gap-2 min-w-0">
                <div className="min-w-0">
                  <DialogTitle className="text-white text-sm sm:text-lg font-bold truncate">استعراض كشف الحساب بشاشة كاملة</DialogTitle>
                  <DialogDescription className="text-slate-300 text-[11px] sm:text-xs truncate">استعراض دقيق ومكتمل لكشف الحساب قبل الطباعة والتصدير</DialogDescription>
                </div>
                <Button onClick={() => setPreviewStatementOpen(false)} size="sm" className="sm:hidden bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs h-9 px-3 rounded-xl gap-1 shrink-0">
                  <X className="w-4 h-4" />
                  <span>خروج</span>
                </Button>
              </div>
              <div className="flex flex-wrap items-center gap-2 justify-end">
                <Button size="sm" onClick={() => profileData?.customer && printA4Html(previewStatementHtml, `كشف حساب - ${profileData.customer.name}`)} className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs gap-1 h-9">
                  <Printer className="w-4 h-4" /> طباعة فورية
                </Button>
                <Button size="sm" onClick={handleExportCsv} variant="outline" className="text-white border-slate-700 bg-slate-800 hover:bg-slate-700 text-xs gap-1 h-9">
                  تصدير CSV
                </Button>
                <Button size="sm" onClick={handleSendWhatsApp} variant="outline" className="text-white border-slate-700 bg-emerald-800 hover:bg-emerald-700 text-xs gap-1 h-9">
                  إرسال واتساب
                </Button>
                <Button size="sm" onClick={() => setPreviewStatementOpen(false)} className="hidden sm:inline-flex bg-rose-600/90 hover:bg-rose-600 text-white font-bold text-xs gap-1 h-9 px-3 rounded-xl">
                  <X className="w-4 h-4" />
                  إغلاق
                </Button>
              </div>
            </div>
            <div className="flex-1 bg-slate-100 p-2 sm:p-4 overflow-auto">
              <iframe
                srcDoc={previewStatementHtml.includes("</head>") ? previewStatementHtml.replace("</head>", `<style>@media (max-width: 720px){ body{padding:10px !important; margin:0 !important;} table{display:block; overflow-x:auto; white-space:nowrap; font-size:11px;} [style*="width:"]{max-width:100% !important;} }</style></head>`) : previewStatementHtml}
                className="w-full h-full min-h-[500px] bg-white rounded-lg shadow-md border"
                title="Full Screen Statement Preview"
              />
            </div>
          </DialogContent>
        </Dialog>

        {/* Payment Voucher Modal */}
        <Dialog open={paymentModalOpen} onOpenChange={setPaymentModalOpen}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <DollarSign className="w-5 h-5 text-emerald-600" />
                تسجيل سند قبض دفعة مالية من العميل
              </DialogTitle>
              <DialogDescription>
                قبض مبلغ نقدي أو تحويل وتخفيض الرصيد الآجل للعميل
              </DialogDescription>
            </DialogHeader>
            <form onSubmit={e => { e.preventDefault(); paymentMutation.mutate(paymentForm); }} className="space-y-4 py-2">
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-700">مبلغ القبض (ريال) *</label>
                <Input
                  required
                  type="number"
                  step="0.01"
                  placeholder="0.00"
                  value={paymentForm.amount}
                  onChange={e => setPaymentForm(f => ({ ...f, amount: e.target.value }))}
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-700">طريقة التحصيل</label>
                <select
                  value={paymentForm.payment_method}
                  onChange={e => setPaymentForm(f => ({ ...f, payment_method: e.target.value }))}
                  className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm font-bold"
                >
                  <option value="cash">نقداً (الصندوق الرئيسي)</option>
                  <option value="bank">تحويل بنكي</option>
                  <option value="card">شبكة / بطاقة مدى</option>
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-700">رقم المرجع / الإيصال</label>
                <Input
                  placeholder="رقم سند القبض أو العملية البنكية"
                  value={paymentForm.reference}
                  onChange={e => setPaymentForm(f => ({ ...f, reference: e.target.value }))}
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-700">البيان / ملاحظات السند</label>
                <textarea
                  rows={2}
                  className="flex w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                  placeholder="مقابل دفعة من الحساب..."
                  value={paymentForm.notes}
                  onChange={e => setPaymentForm(f => ({ ...f, notes: e.target.value }))}
                />
              </div>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setPaymentModalOpen(false)}>إلغاء</Button>
                <Button type="submit" disabled={paymentMutation.isPending} className="bg-emerald-600 hover:bg-emerald-700 font-bold">
                  {paymentMutation.isPending ? "جاري الحفظ..." : "حفظ سند القبض"}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
        <SmartDeleteDialog
          open={Boolean(deleteTarget)}
          onOpenChange={(o) => !o && setDeleteTarget(null)}
          entityType="customer"
          entityId={deleteTarget?.id ?? null}
          displayLabel={deleteTarget?.label}
          invalidateQueryKeys={[["customers-list"]]}
          onDeleted={() => {
            if (activeProfileId === deleteTarget?.id) setActiveProfileId(null);
          }}
        />
      </div>
    </AdminLayout>
  );
}

