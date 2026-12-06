import React, { useState, useMemo } from "react";
import { AdminLayout } from "@/components/admin-layout";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Landmark, Plus, Search, Edit2, Trash2, Eye, Phone, Mail, MapPin, Globe, ShieldCheck, Building2, CheckCircle2, XCircle, Archive, RefreshCw, FileText, Clock, ExternalLink, Calculator, DollarSign } from "lucide-react";
import { TablePagination } from "@/components/TablePagination";

function fetchWithAuth<T>(url: string, options?: RequestInit): Promise<T> {
  const token = (typeof window !== "undefined" ? (sessionStorage.getItem("pos_token") || localStorage.getItem("pos_token")) : null) ?? "";
  return fetch(url, {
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

const OFFICE_TYPES: Record<string, { label: string; class: string }> = {
  embassy: { label: "سفارة (Embassy)", class: "bg-blue-100 text-blue-900 border-blue-200" },
  consulate: { label: "قنصلية (Consulate)", class: "bg-purple-100 text-purple-900 border-purple-200" },
  delegated_office: { label: "مكتب مفوض (Delegated Office)", class: "bg-amber-100 text-amber-900 border-amber-200" }
};

export default function TravelEmbassiesPage() {
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [countryFilter, setCountryFilter] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingEntity, setEditingEntity] = useState<any | null>(null);
  const [viewEntity, setViewEntity] = useState<any | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState<any | null>(null);

  const [form, setForm] = useState({
    name: "",
    name_en: "",
    embassy_type: "embassy", // embassy, consulate, delegated_office
    country: "",
    host_country: "المملكة العربية السعودية",
    city: "",
    address: "",
    phone: "",
    whatsapp_number: "",
    email: "",
    website_url: "",
    portal_url: "",
    contact_person: "",
    working_hours: "08:00 ص - 03:00 م",
    working_days: "الأحد - الخميس",
    required_documents: "",
    visa_fees: "",
    processing_days: "7",
    account_code: "",
    notes: "",
    active: 1
  });

  const { data: embassies = [], isLoading } = useQuery<any[]>({
    queryKey: ["travel-embassies-list", search, typeFilter, statusFilter, countryFilter],
    queryFn: () => {
      const q = new URLSearchParams();
      if (search) q.set("search", search);
      if (typeFilter) q.set("type", typeFilter);
      return fetchWithAuth(`/api/travel/embassies?${q.toString()}`);
    }
  });

  const { data: chartAccounts = [] } = useQuery<any[]>({
    queryKey: ["chart-of-accounts-list"],
    queryFn: () => fetchWithAuth("/api/accounting/accounts")
  });

  const filteredEmbassies = useMemo(() => {
    return embassies.filter((item: any) => {
      if (statusFilter === "active" && Number(item.active) !== 1) return false;
      if (statusFilter === "inactive" && Number(item.active) !== 0) return false;
      if (statusFilter === "archived" && !item.archived) return false;
      if (countryFilter && item.country !== countryFilter) return false;
      return true;
    });
  }, [embassies, statusFilter, countryFilter]);

  const paginatedEmbassies = useMemo(() => {
    const start = (page - 1) * pageSize;
    return filteredEmbassies.slice(start, start + pageSize);
  }, [filteredEmbassies, page, pageSize]);

  // Statistics
  const stats = useMemo(() => {
    const total = embassies.length;
    const embassiesCount = embassies.filter((e: any) => e.embassy_type === "embassy" || !e.embassy_type).length;
    const consulatesCount = embassies.filter((e: any) => e.embassy_type === "consulate").length;
    const delegatedCount = embassies.filter((e: any) => e.embassy_type === "delegated_office").length;
    const activeCount = embassies.filter((e: any) => Number(e.active) === 1 && !e.archived).length;
    const inactiveCount = embassies.filter((e: any) => Number(e.active) === 0 && !e.archived).length;
    const archivedCount = embassies.filter((e: any) => Boolean(e.archived)).length;
    return { total, embassiesCount, consulatesCount, delegatedCount, activeCount, inactiveCount, archivedCount };
  }, [embassies]);

  const countriesList = useMemo(() => {
    const set = new Set<string>();
    embassies.forEach((e: any) => {
      if (e.country) set.add(e.country);
    });
    return Array.from(set);
  }, [embassies]);

  const saveMutation = useMutation({
    mutationFn: (data: any) => {
      if (editingEntity) {
        return fetchWithAuth(`/api/travel/embassies/${editingEntity.id}`, {
          method: "PUT",
          body: JSON.stringify(data)
        });
      }
      return fetchWithAuth("/api/travel/embassies", {
        method: "POST",
        body: JSON.stringify(data)
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["travel-embassies-list"] });
      setModalOpen(false);
      resetForm();
    }
  });

  const statusToggleMutation = useMutation({
    mutationFn: ({ id, active, archived }: { id: number; active: number; archived?: number }) => {
      const item = embassies.find((e: any) => e.id === id);
      return fetchWithAuth(`/api/travel/embassies/${id}`, {
        method: "PUT",
        body: JSON.stringify({
          ...item,
          active,
          archived: archived !== undefined ? archived : item?.archived
        })
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["travel-embassies-list"] });
    }
  });

  const resetForm = () => {
    setEditingEntity(null);
    setForm({
      name: "",
      name_en: "",
      embassy_type: "embassy",
      country: "",
      host_country: "المملكة العربية السعودية",
      city: "",
      address: "",
      phone: "",
      whatsapp_number: "",
      email: "",
      website_url: "",
      portal_url: "",
      contact_person: "",
      working_hours: "08:00 ص - 03:00 م",
      working_days: "الأحد - الخميس",
      required_documents: "",
      visa_fees: "",
      processing_days: "7",
      account_code: "",
      notes: "",
      active: 1
    });
  };

  const handleEdit = (item: any) => {
    setEditingEntity(item);
    setForm({
      name: item.name || "",
      name_en: item.name_en || "",
      embassy_type: item.embassy_type || "embassy",
      country: item.country || "",
      host_country: item.host_country || "المملكة العربية السعودية",
      city: item.city || "",
      address: item.address || "",
      phone: item.phone || "",
      whatsapp_number: item.whatsapp_number || "",
      email: item.email || "",
      website_url: item.website_url || "",
      portal_url: item.portal_url || "",
      contact_person: item.contact_person || "",
      working_hours: item.working_hours || "08:00 ص - 03:00 م",
      working_days: item.working_days || "الأحد - الخميس",
      required_documents: item.required_documents || "",
      visa_fees: item.visa_fees ? String(item.visa_fees) : "",
      processing_days: item.processing_days ? String(item.processing_days) : "7",
      account_code: item.account_code || "",
      notes: item.notes || "",
      active: item.active !== undefined ? Number(item.active) : 1
    });
    setModalOpen(true);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = (form.name || "").trim().toLowerCase();
    if (!trimmedName) {
      alert("يرجى إدخال اسم السفارة أو القنصلية");
      return;
    }
    if (!form.country) {
      alert("يرجى تحديد الدولة التابعة لها الجهة");
      return;
    }

    // Duplicate check
    const duplicate = embassies.find((item: any) => {
      if (editingEntity && Number(item.id) === Number(editingEntity.id)) return false;
      return (item.name || "").trim().toLowerCase() === trimmedName;
    });

    if (duplicate) {
      alert("عذراً، اسم السفارة أو القنصلية موجود مسبقاً في النظام. يرجى إدخال اسم مختلف لتجنب التكرار.");
      return;
    }

    saveMutation.mutate(form);
  };

  return (
    <AdminLayout>
      <div className="space-y-6" dir="rtl">
        {/* Page Header */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold flex items-center gap-2 text-slate-800">
              <Landmark className="w-7 h-7 text-primary" />
              إدارة السفارات والقنصليات والمكاتب المفوضة مع التكامل المحاسبي
            </h1>
            <p className="text-sm text-muted-foreground">
              إدارة شاملة للجهات الدبلوماسية مع الربط المباشر بدليل الحسابات العامة (Chart of Accounts) والقيود الآلية
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button
              onClick={() => { resetForm(); setModalOpen(true); }}
              className="bg-primary hover:bg-primary/90 gap-2 font-bold shadow"
            >
              <Plus className="w-4 h-4" /> إضافة سفارة / قنصلية جديدة
            </Button>
          </div>
        </div>

        {/* Statistics Cards */}
        <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
          <Card className="bg-gradient-to-br from-blue-50 to-blue-100/50 border-blue-200 shadow-sm">
            <CardContent className="p-4 text-center">
              <div className="text-xs font-bold text-blue-700 mb-1">إجمالي الجهات</div>
              <div className="text-2xl font-black text-blue-900 font-mono">{stats.total}</div>
            </CardContent>
          </Card>
          <Card className="bg-gradient-to-br from-indigo-50 to-indigo-100/50 border-indigo-200 shadow-sm">
            <CardContent className="p-4 text-center">
              <div className="text-xs font-bold text-indigo-700 mb-1">السفارات</div>
              <div className="text-2xl font-black text-indigo-900 font-mono">{stats.embassiesCount}</div>
            </CardContent>
          </Card>
          <Card className="bg-gradient-to-br from-purple-50 to-purple-100/50 border-purple-200 shadow-sm">
            <CardContent className="p-4 text-center">
              <div className="text-xs font-bold text-purple-700 mb-1">القنصليات</div>
              <div className="text-2xl font-black text-purple-900 font-mono">{stats.consulatesCount}</div>
            </CardContent>
          </Card>
          <Card className="bg-gradient-to-br from-amber-50 to-amber-100/50 border-amber-200 shadow-sm">
            <CardContent className="p-4 text-center">
              <div className="text-xs font-bold text-amber-800 mb-1">المكاتب المفوضة</div>
              <div className="text-2xl font-black text-amber-950 font-mono">{stats.delegatedCount}</div>
            </CardContent>
          </Card>
          <Card className="bg-gradient-to-br from-emerald-50 to-emerald-100/50 border-emerald-200 shadow-sm">
            <CardContent className="p-4 text-center">
              <div className="text-xs font-bold text-emerald-700 mb-1">نشطة</div>
              <div className="text-2xl font-black text-emerald-900 font-mono">{stats.activeCount}</div>
            </CardContent>
          </Card>
          <Card className="bg-gradient-to-br from-slate-100 to-slate-200/50 border-slate-300 shadow-sm">
            <CardContent className="p-4 text-center">
              <div className="text-xs font-bold text-slate-700 mb-1">مؤرشفة / معطلة</div>
              <div className="text-2xl font-black text-slate-900 font-mono">{stats.archivedCount + stats.inactiveCount}</div>
            </CardContent>
          </Card>
        </div>

        {/* Filter and Search Bar */}
        <Card className="p-4">
          <div className="flex flex-col md:flex-row items-center gap-3">
            <div className="relative flex-1 w-full">
              <Search className="w-4 h-4 absolute right-3 top-3 text-muted-foreground" />
              <Input
                placeholder="ابحث باسم السفارة، القنصلية، الدولة، المدينة أو الحساب المحاسبي..."
                value={search}
                onChange={e => setSearch(e.target.value)}
                className="pr-9 text-xs"
              />
            </div>
            <select
              value={typeFilter}
              onChange={e => setTypeFilter(e.target.value)}
              className="h-10 rounded-md border border-input bg-background px-3 text-xs font-semibold w-full md:w-48"
            >
              <option value="">جميع أنواع الجهات</option>
              <option value="embassy">سفارات (Embassies)</option>
              <option value="consulate">قنصليات (Consulates)</option>
              <option value="delegated_office">مكاتب مفوضة (Delegated Offices)</option>
            </select>
            <select
              value={countryFilter}
              onChange={e => setCountryFilter(e.target.value)}
              className="h-10 rounded-md border border-input bg-background px-3 text-xs font-semibold w-full md:w-48"
            >
              <option value="">جميع الدول التابعة</option>
              {countriesList.map((c: string) => (
                <option key={`country-opt-${c}`} value={c}>{c}</option>
              ))}
            </select>
            <select
              value={statusFilter}
              onChange={e => setStatusFilter(e.target.value)}
              className="h-10 rounded-md border border-input bg-background px-3 text-xs font-semibold w-full md:w-40"
            >
              <option value="">جميع الحالات</option>
              <option value="active">نشطة</option>
              <option value="inactive">غير نشطة</option>
              <option value="archived">مؤرشفة</option>
            </select>
          </div>
        </Card>

        {/* Embassies Table */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-lg">قائمة السفارات والقنصليات ({filteredEmbassies.length})</CardTitle>
          </CardHeader>
          <CardContent>
            {isLoading ? (
              <div className="p-8 text-center text-muted-foreground">جاري تحميل بيانات السفارات والقنصليات...</div>
            ) : filteredEmbassies.length === 0 ? (
              <div className="p-8 text-center text-muted-foreground">لا توجد سفارات أو قنصليات مطابقة للبحث</div>
            ) : (
              <div className="overflow-x-auto scrollbar-thin scrollbar-thumb-slate-300">
                <table className="w-full text-sm text-right border-collapse min-w-[1000px]">
                  <thead>
                    <tr className="bg-muted/50 border-b text-slate-700 font-bold">
                      <th className="p-3">#</th>
                      <th className="p-3">اسم الجهة الدبلوماسية</th>
                      <th className="p-3">نوع الجهة</th>
                      <th className="p-3">الدولة التابعة</th>
                      <th className="p-3">الحساب المحاسبي (دليل الحسابات)</th>
                      <th className="p-3">رقم الهاتف والبريد</th>
                      <th className="p-3">رسوم التأشيرة / المدة</th>
                      <th className="p-3 text-center">الحالة</th>
                      <th className="p-3 text-center">الإجراءات</th>
                    </tr>
                  </thead>
                  <tbody>
                    {paginatedEmbassies.map((item, idx) => {
                      const typeBadge = OFFICE_TYPES[item.embassy_type] || OFFICE_TYPES["embassy"];
                      const isActive = Number(item.active) === 1 && !item.archived;
                      const linkedAcc = chartAccounts.find((a: any) => String(a.code) === String(item.account_code));
                      return (
                        <tr key={`embassy-row-${item.id || idx}`} className="border-b hover:bg-slate-50 transition-colors">
                          <td className="p-3 font-mono text-xs text-muted-foreground">{(page - 1) * pageSize + idx + 1}</td>
                          <td className="p-3">
                            <div className="font-bold text-slate-900">{item.name}</div>
                            {item.name_en && <div className="text-[11px] font-mono text-muted-foreground">{item.name_en}</div>}
                          </td>
                          <td className="p-3">
                            <span className={`px-2 py-0.5 text-xs font-bold rounded-full border ${typeBadge.class}`}>
                              {typeBadge.label}
                            </span>
                          </td>
                          <td className="p-3 font-semibold text-slate-800">
                            {item.country || "-"}
                          </td>
                          <td className="p-3">
                            {item.account_code ? (
                              <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-purple-50 text-purple-900 border border-purple-200 text-xs font-mono font-bold">
                                <Calculator className="w-3.5 h-3.5 text-purple-600" />
                                <span>{item.account_code} - {linkedAcc?.name || "حساب مالي"}</span>
                              </div>
                            ) : (
                              <span className="text-xs text-amber-600 font-semibold bg-amber-50 px-2 py-0.5 rounded border border-amber-200">
                                تلقائي (21100)
                              </span>
                            )}
                          </td>
                          <td className="p-3 font-mono text-xs">
                            <div>{item.phone || item.whatsapp_number || "-"}</div>
                            <div className="text-[10px] text-muted-foreground truncate max-w-[150px]">{item.email || "-"}</div>
                          </td>
                          <td className="p-3 font-mono text-xs">
                            <div className="text-emerald-700 font-bold">{item.visa_fees ? `${item.visa_fees} ريال` : "حسب الخدمة"}</div>
                            <div className="text-[10px] text-muted-foreground">{item.processing_days ? `مدة الإنجاز: ${item.processing_days} أيام` : ""}</div>
                          </td>
                          <td className="p-3 text-center">
                            {item.archived ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-bold bg-slate-200 text-slate-700 border border-slate-300">
                                مؤرشفة
                              </span>
                            ) : isActive ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
                                <CheckCircle2 className="w-3 h-3 text-emerald-600" /> نشطة
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-bold bg-red-100 text-red-800 border border-red-200">
                                <XCircle className="w-3 h-3 text-red-600" /> غير نشطة
                              </span>
                            )}
                          </td>
                          <td className="p-3">
                            <div className="flex items-center justify-center gap-1">
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-8 gap-1 text-xs font-bold border-primary text-primary hover:bg-primary/10"
                                onClick={() => setViewEntity(item)}
                              >
                                <Eye className="w-3.5 h-3.5" /> عرض
                              </Button>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-8 w-8 text-blue-600 hover:bg-blue-50"
                                onClick={() => handleEdit(item)}
                                title="تعديل"
                              >
                                <Edit2 className="w-4 h-4" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="icon"
                                className={`h-8 w-8 ${isActive ? 'text-amber-600 hover:bg-amber-50' : 'text-emerald-600 hover:bg-emerald-50'}`}
                                onClick={() => statusToggleMutation.mutate({ id: item.id, active: isActive ? 0 : 1 })}
                                title={isActive ? "تعطيل الجهة" : "تفعيل الجهة"}
                              >
                                <RefreshCw className="w-4 h-4" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-8 w-8 text-purple-600 hover:bg-purple-50"
                                onClick={() => statusToggleMutation.mutate({ id: item.id, active: 0, archived: item.archived ? 0 : 1 })}
                                title={item.archived ? "إلغاء الأرشفة" : "أرشفة الجهة"}
                              >
                                <Archive className="w-4 h-4" />
                              </Button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <TablePagination
                  totalItems={filteredEmbassies.length}
                  page={page}
                  pageSize={pageSize}
                  onPageChange={setPage}
                  onPageSizeChange={(size) => { setPageSize(size); setPage(1); }}
                />
              </div>
            )}
          </CardContent>
        </Card>

        {/* Add / Edit Modal */}
        <Dialog open={modalOpen} onOpenChange={setModalOpen}>
          <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto" dir="rtl">
            <DialogHeader className="border-b pb-3">
              <DialogTitle className="text-lg font-bold text-slate-900">
                {editingEntity ? "تعديل بيانات السفارة / القنصلية" : "تسجيل سفارة أو قنصلية جديدة"}
              </DialogTitle>
              <DialogDescription className="text-xs text-slate-500">
                إدخال البيانات الدبلوماسية ومعلومات الاتصال ونوع الجهة والربط بدليل الحسابات
              </DialogDescription>
            </DialogHeader>

            <form onSubmit={handleSubmit} className="space-y-4 py-3">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-700">اسم السفارة أو القنصلية (بالعربية) *</label>
                  <Input
                    required
                    placeholder="مثال: سفارة المملكة العربية السعودية في القاهرة"
                    value={form.name}
                    onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
                    className="text-xs"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-700">الاسم بالإنجليزية (Name in English)</label>
                  <Input
                    placeholder="Royal Embassy of Saudi Arabia in Cairo"
                    value={form.name_en}
                    onChange={e => setForm(f => ({ ...f, name_en: e.target.value }))}
                    className="text-xs font-mono"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-700">نوع الجهة (Office Type) *</label>
                  <select
                    value={form.embassy_type}
                    onChange={e => setForm(f => ({ ...f, embassy_type: e.target.value }))}
                    className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-xs font-semibold"
                  >
                    <option value="embassy">🏛️ سفارة (Embassy)</option>
                    <option value="consulate">🏢 قنصلية (Consulate)</option>
                    <option value="delegated_office">🏬 مكتب مفوض / مركز تأشيرات (Delegated Office)</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-700">الدولة التابعة لها السفارة *</label>
                  <Input
                    required
                    placeholder="مثال: مصر، الهند، تركيا، السودان..."
                    value={form.country}
                    onChange={e => setForm(f => ({ ...f, country: e.target.value }))}
                    className="text-xs"
                  />
                </div>

                <div className="space-y-1 md:col-span-2 p-3 bg-slate-50 border rounded-xl space-y-1.5">
                  <label className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                    <Calculator className="w-4 h-4 text-purple-600" />
                    <span>الربط المحاسبي بدليل الحسابات (شجرة الحسابات):</span>
                  </label>
                  <select
                    value={form.account_code}
                    onChange={e => setForm(f => ({ ...f, account_code: e.target.value }))}
                    className="flex h-10 w-full rounded-md border border-input bg-white px-3 py-2 text-xs font-bold text-slate-900"
                  >
                    <option value="">✨ إنشاء / ربط حساب فرعي تلقائي تحت الخصوم (دائنون 21100)</option>
                    {chartAccounts.map((acc: any, idx: number) => (
                      <option key={`coa-acc-modal-${acc.code || idx}`} value={acc.code}>
                        {acc.code} - {acc.name} ({acc.type})
                      </option>
                    ))}
                  </select>
                  <p className="text-[11px] text-muted-foreground">
                    ربط هذه الجهة بحساب دائن مستقل في شجرة الحسابات لترحيل رسوم التأشيرات والقيود بدقة تامة.
                  </p>
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-700">الدولة المضيفة (المقر)</label>
                  <Input
                    placeholder="المملكة العربية السعودية"
                    value={form.host_country}
                    onChange={e => setForm(f => ({ ...f, host_country: e.target.value }))}
                    className="text-xs"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-700">المدينة</label>
                  <Input
                    placeholder="مثال: القاهرة، الرياض، جدة، إسطنبول..."
                    value={form.city}
                    onChange={e => setForm(f => ({ ...f, city: e.target.value }))}
                    className="text-xs"
                  />
                </div>

                <div className="space-y-1 md:col-span-2">
                  <label className="text-xs font-bold text-slate-700">العنوان التفصيلي</label>
                  <Input
                    placeholder="شارع السفارات، الحي الدبلوماسي..."
                    value={form.address}
                    onChange={e => setForm(f => ({ ...f, address: e.target.value }))}
                    className="text-xs"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-700">رقم الهاتف الأساسي</label>
                  <Input
                    placeholder="+20 2 00000000"
                    value={form.phone}
                    onChange={e => setForm(f => ({ ...f, phone: e.target.value }))}
                    className="text-xs font-mono"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-700">رقم الواتساب الرسمي</label>
                  <Input
                    placeholder="+20 1000000000"
                    value={form.whatsapp_number}
                    onChange={e => setForm(f => ({ ...f, whatsapp_number: e.target.value }))}
                    className="text-xs font-mono"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-700">البريد الإلكتروني الرسمي</label>
                  <Input
                    type="email"
                    placeholder="embassy@gov.example"
                    value={form.email}
                    onChange={e => setForm(f => ({ ...f, email: e.target.value }))}
                    className="text-xs"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-700">اسم المسؤول أو جهة الاتصال</label>
                  <Input
                    placeholder="سعادة المستشار / مسؤول التأشيرات"
                    value={form.contact_person}
                    onChange={e => setForm(f => ({ ...f, contact_person: e.target.value }))}
                    className="text-xs"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-700">الموقع الإلكتروني</label>
                  <Input
                    placeholder="https://embassy.gov"
                    value={form.website_url}
                    onChange={e => setForm(f => ({ ...f, website_url: e.target.value }))}
                    className="text-xs font-mono"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-700">رابط حجز المواعيد / البوابة</label>
                  <Input
                    placeholder="https://visa.mofa.gov.sa"
                    value={form.portal_url}
                    onChange={e => setForm(f => ({ ...f, portal_url: e.target.value }))}
                    className="text-xs font-mono"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-700">رسوم التأشيرة الافتراضية (ريال)</label>
                  <Input
                    type="number"
                    placeholder="0.00"
                    value={form.visa_fees}
                    onChange={e => setForm(f => ({ ...f, visa_fees: e.target.value }))}
                    className="text-xs font-mono"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-700">مدة الإنجاز المتوقعة (أيام)</label>
                  <Input
                    type="number"
                    placeholder="7"
                    value={form.processing_days}
                    onChange={e => setForm(f => ({ ...f, processing_days: e.target.value }))}
                    className="text-xs font-mono"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-700">ساعات وأيام العمل</label>
                  <Input
                    placeholder="الأحد - الخميس (08:00 ص - 03:00 م)"
                    value={form.working_hours}
                    onChange={e => setForm(f => ({ ...f, working_hours: e.target.value }))}
                    className="text-xs"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-700">حالة الجهة</label>
                  <select
                    value={form.active}
                    onChange={e => setForm(f => ({ ...f, active: Number(e.target.value) }))}
                    className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-xs font-semibold"
                  >
                    <option value={1}>✅ نشطة</option>
                    <option value={0}>❌ غير نشطة</option>
                  </select>
                </div>

                <div className="space-y-1 md:col-span-2">
                  <label className="text-xs font-bold text-slate-700">الوثائق والمتطلبات الأساسية</label>
                  <textarea
                    rows={2}
                    className="flex w-full rounded-md border border-input bg-background px-3 py-2 text-xs"
                    placeholder="جواز سفر ساري، صور شخصية، نموذج طلب التأشيرة..."
                    value={form.required_documents}
                    onChange={e => setForm(f => ({ ...f, required_documents: e.target.value }))}
                  />
                </div>

                <div className="space-y-1 md:col-span-2">
                  <label className="text-xs font-bold text-slate-700">ملاحظات وتوجيهات إضافية</label>
                  <textarea
                    rows={2}
                    className="flex w-full rounded-md border border-input bg-background px-3 py-2 text-xs"
                    placeholder="ملاحظات خاصة بإجراءات السفارة أو الشروط..."
                    value={form.notes}
                    onChange={e => setForm(f => ({ ...f, notes: e.target.value }))}
                  />
                </div>
              </div>

              <DialogFooter className="pt-3 border-t gap-2">
                <Button type="button" variant="outline" onClick={() => setModalOpen(false)} className="px-6 text-xs font-bold">
                  إلغاء
                </Button>
                <Button type="submit" disabled={saveMutation.isPending} className="bg-primary hover:bg-primary/90 px-8 font-bold text-xs">
                  {saveMutation.isPending ? "جاري الحفظ..." : "حفظ بيانات الجهة"}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>

        {/* View Details Modal */}
        <Dialog open={Boolean(viewEntity)} onOpenChange={() => setViewEntity(null)}>
          <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto" dir="rtl">
            <DialogHeader className="border-b pb-3">
              <DialogTitle className="text-lg font-bold text-slate-900 flex items-center gap-2">
                <Landmark className="w-5 h-5 text-primary" />
                <span>{viewEntity?.name}</span>
              </DialogTitle>
              <DialogDescription className="text-xs text-slate-500 font-mono">
                {viewEntity?.name_en || "Embassy / Consulate Profile"}
              </DialogDescription>
            </DialogHeader>

            {viewEntity && (
              <div className="space-y-4 py-3 text-xs">
                <div className="grid grid-cols-2 gap-3 bg-slate-50 p-3 rounded-xl border">
                  <div>
                    <span className="text-muted-foreground block">نوع الجهة:</span>
                    <span className="font-bold text-slate-900">{OFFICE_TYPES[viewEntity.embassy_type]?.label || "سفارة"}</span>
                  </div>
                  <div>
                    <span className="text-muted-foreground block">الدولة التابعة:</span>
                    <span className="font-bold text-slate-900">{viewEntity.country}</span>
                  </div>
                  <div>
                    <span className="text-muted-foreground block">الحساب المحاسبي المرتبط:</span>
                    <span className="font-mono font-bold text-purple-700">
                      {viewEntity.account_code ? `${viewEntity.account_code}` : "تلقائي (21100)"}
                    </span>
                  </div>
                  <div>
                    <span className="text-muted-foreground block">المدينة والموقع:</span>
                    <span className="font-semibold text-slate-800">{viewEntity.city || "المركز الرئيسي"}</span>
                  </div>
                </div>

                <div className="space-y-2 border-t pt-3">
                  <h4 className="font-bold text-slate-900">بيانات التواصل والاتصال</h4>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2 font-mono">
                    <div className="flex items-center gap-2">
                      <Phone className="w-4 h-4 text-emerald-600" />
                      <span>{viewEntity.phone || viewEntity.whatsapp_number || "غير متوفر"}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Mail className="w-4 h-4 text-blue-600" />
                      <span>{viewEntity.email || "غير متوفر"}</span>
                    </div>
                  </div>
                  {viewEntity.address && (
                    <div className="text-slate-700 flex items-start gap-2 pt-1">
                      <MapPin className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                      <span>{viewEntity.address}</span>
                    </div>
                  )}
                </div>

                <div className="space-y-2 border-t pt-3">
                  <h4 className="font-bold text-slate-900">رسوم التأشيرة والعمل</h4>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="p-2.5 bg-blue-50/60 rounded-lg border border-blue-100">
                      <span className="text-[11px] text-blue-800 block">رسوم التأشيرة المقررة:</span>
                      <span className="font-bold text-blue-950 font-mono">{viewEntity.visa_fees ? `${viewEntity.visa_fees} ريال` : "حسب الخدمة"}</span>
                    </div>
                    <div className="p-2.5 bg-amber-50/60 rounded-lg border border-amber-100">
                      <span className="text-[11px] text-amber-800 block">مدة الإنجاز:</span>
                      <span className="font-bold text-amber-950 font-mono">{viewEntity.processing_days ? `${viewEntity.processing_days} أيام عمل` : "غير محدد"}</span>
                    </div>
                  </div>
                  {viewEntity.working_hours && (
                    <div className="flex items-center gap-2 text-slate-700 pt-1">
                      <Clock className="w-4 h-4 text-purple-600" />
                      <span>ساعات العمل: {viewEntity.working_hours}</span>
                    </div>
                  )}
                </div>

                {viewEntity.required_documents && (
                  <div className="space-y-1 border-t pt-3">
                    <h4 className="font-bold text-slate-900">الوثائق والمتطلبات:</h4>
                    <p className="text-slate-700 bg-slate-50 p-3 rounded-xl border whitespace-pre-wrap">{viewEntity.required_documents}</p>
                  </div>
                )}

                {viewEntity.notes && (
                  <div className="space-y-1 border-t pt-3">
                    <h4 className="font-bold text-slate-900">ملاحظات وتوجيهات:</h4>
                    <p className="text-slate-700 bg-amber-50/50 p-3 rounded-xl border border-amber-200 whitespace-pre-wrap">{viewEntity.notes}</p>
                  </div>
                )}
              </div>
            )}

            <DialogFooter className="border-t pt-3">
              <Button variant="outline" onClick={() => setViewEntity(null)} className="text-xs font-bold">
                إغلاق
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

      </div>
    </AdminLayout>
  );
}
