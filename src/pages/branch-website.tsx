import React, { useEffect, useMemo, useState } from "react";
import { AdminLayout } from "@/components/admin-layout";
import { useAuth } from "@/components/auth-provider";
import { hasUserPermission } from "@/lib/permissions";
import { apiRequest } from "@workspace/api-client-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  Building2,
  CheckCircle2,
  Coins,
  CreditCard,
  ExternalLink,
  FileText,
  Globe,
  Lock,
  MessageSquare,
  Percent,
  Phone,
  Plus,
  RefreshCw,
  Save,
  Search,
  ShieldAlert,
  Tag,
  TicketCheck,
  Trash2,
  XCircle,
} from "lucide-react";

const CATEGORY_LABELS: Record<string, string> = {
  rides: "المشاوير والتوصيل VIP",
  flight: "حجوزات الطيران",
  hotel: "الفنادق والمنتجعات",
  packages: "الباقات والبرامج السياحية",
  visas: "التأشيرات والجوازات",
  bus: "النقل البري والباصات",
  insurance: "التأمين الصحي والسفر",
};

const CONTENT_STATUS_MAP: Record<string, { label: string; cls: string }> = {
  published: { label: "منشور", cls: "text-emerald-700 bg-emerald-50 border-emerald-200" },
  pending_review: { label: "بانتظار اعتماد الإدارة الرئيسية", cls: "text-amber-700 bg-amber-50 border-amber-200" },
  draft: { label: "مسودة", cls: "text-slate-700 bg-slate-100 border-slate-200" },
  rejected: { label: "مرفوض", cls: "text-red-700 bg-red-50 border-red-200" },
};

const BOOKING_STATUS_MAP: Record<string, { label: string; cls: string }> = {
  pending_approval: { label: "بانتظار الاعتماد", cls: "text-amber-700 bg-amber-50 border-amber-200" },
  pending: { label: "بانتظار المراجعة", cls: "text-amber-700 bg-amber-50 border-amber-200" },
  new: { label: "جديد", cls: "text-blue-700 bg-blue-50 border-blue-200" },
  reviewing: { label: "قيد المراجعة", cls: "text-indigo-700 bg-indigo-50 border-indigo-200" },
  confirmed: { label: "مؤكد ومعتمد", cls: "text-emerald-700 bg-emerald-50 border-emerald-200" },
  rejected: { label: "مرفوض", cls: "text-red-700 bg-red-50 border-red-200" },
  cancelled: { label: "مرفوض / ملغي", cls: "text-red-700 bg-red-50 border-red-200" },
};

export default function BranchWebsitePage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const qc = useQueryClient();

  const initialBranchFromUrl = useMemo(() => {
    if (typeof window === "undefined") return undefined;
    const params = new URLSearchParams(window.location.search);
    const b = params.get("branchId") || params.get("branch_id");
    return b && /^\d+$/.test(b) ? Number(b) : undefined;
  }, []);

  const canWebIdentity = hasUserPermission(user, "perm_website_identity");
  const canWebPages = hasUserPermission(user, "perm_website_pages");
  const canWebPromos = hasUserPermission(user, "perm_website_promos");

  const isBranchTabAllowed = (tabName: string) => {
    if (tabName === "info") return canWebIdentity;
    if (tabName === "services") return canWebPages;
    if (tabName === "offers" || tabName === "bookings") return canWebPromos;
    if (tabName === "finance") return canWebIdentity || canWebPromos;
    return true;
  };

  const [selectedBranchId, setSelectedBranchId] = useState<number | undefined>(initialBranchFromUrl);
  const [activeTab, setActiveTab] = useState("info");

  useEffect(() => {
    if (!isBranchTabAllowed(activeTab)) {
      const next = ["info", "services", "offers", "bookings", "finance"].find((t) => isBranchTabAllowed(t));
      if (next && next !== activeTab) setActiveTab(next);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, canWebIdentity, canWebPages, canWebPromos]);
  const [serviceSearch, setServiceSearch] = useState("");
  const [serviceCatFilter, setServiceCatFilter] = useState("all");
  const [bookingStatusFilter, setBookingStatusFilter] = useState("all");

  // Context query
  const { data: ctx, isLoading: ctxLoading, isError: ctxError, error: ctxErrObj } = useQuery<any>({
    queryKey: ["branch-website-context", selectedBranchId],
    queryFn: async () => {
      const qs = selectedBranchId ? `?branch_id=${selectedBranchId}` : "";
      return apiRequest<any>(`/api/admin/website/branch/context${qs}`);
    },
  });

  const activeBranchId: number | undefined = ctx?.active_branch?.id;
  const caps = ctx?.capabilities || {};
  const policies = ctx?.policies || {};
  const safes: any[] = ctx?.safes || [];
  const currencies: any[] = ctx?.currencies || [];
  const activeBranch = ctx?.active_branch || {};

  // Local editable config state
  const [cfgForm, setCfgForm] = useState<any>({});
  const [payForm, setPayForm] = useState<any>({});

  useEffect(() => {
    if (!ctx?.branch_config) return;
    const bc = ctx.branch_config;
    const ab = ctx.active_branch || {};
    let enabledSvc: Record<string, boolean> = {};
    try {
      enabledSvc = bc.enabled_services_json ? JSON.parse(bc.enabled_services_json) : {};
    } catch {}
    setCfgForm({
      phone: bc.phone ?? ab.phone ?? "",
      secondary_phone: bc.secondary_phone ?? ab.secondary_phone ?? "",
      whatsapp: bc.whatsapp ?? ab.whatsapp ?? ab.phone ?? "",
      team_notification_phone: bc.team_notification_phone ?? bc.whatsapp ?? ab.whatsapp ?? "",
      email: bc.email ?? ab.email ?? "",
      address: bc.address ?? ab.address ?? "",
      working_hours: bc.working_hours ?? ab.working_hours ?? "09:00 ص - 10:00 م",
      site_subtitle: bc.site_subtitle ?? "",
      tagline: bc.tagline ?? "",
      hero_title: bc.hero_title ?? "",
      hero_subtitle: bc.hero_subtitle ?? "",
      hero_image_url: bc.hero_image_url ?? "",
      currency_code: bc.currency_code ?? ab.base_currency ?? "SAR",
      tax_enabled: Number(bc.tax_enabled ?? 0) === 1,
      tax_rate: Number(bc.tax_rate ?? ab.website_tax_rate ?? 0),
      service_fee: Number(bc.service_fee ?? ab.website_service_fee ?? 0),
      service_fee_type: bc.service_fee_type ?? ab.website_service_fee_type ?? "fixed",
      flight_markup_val: bc.flight_markup_val ?? "",
      hotel_markup_val: bc.hotel_markup_val ?? "",
      package_markup_val: bc.package_markup_val ?? "",
      promo_code: bc.promo_code ?? "",
      promo_discount_percent: Number(bc.promo_discount_percent ?? 0),
      enabled_services: {
        rides: enabledSvc.rides !== false,
        flight: enabledSvc.flight !== false,
        hotel: enabledSvc.hotel !== false,
        packages: enabledSvc.packages !== false,
        visas: enabledSvc.visas !== false,
        bus: enabledSvc.bus !== false,
        insurance: enabledSvc.insurance !== false,
      },
    });
    setPayForm({
      payment_card_enabled: Number(bc.payment_card_enabled ?? 1) === 1,
      payment_bank_enabled: Number(bc.payment_bank_enabled ?? 1) === 1,
      payment_cash_enabled: Number(bc.payment_cash_enabled ?? 1) === 1,
      payment_esaalat_enabled: Number(bc.payment_esaalat_enabled ?? 1) === 1,
      bank_name: bc.bank_name ?? "",
      bank_iban: bc.bank_iban ?? "",
      bank_account_name: bc.bank_account_name ?? "",
    });
  }, [ctx]);

  // Services query
  const { data: servicesData, isLoading: servicesLoading } = useQuery<any>({
    queryKey: ["branch-website-services", activeBranchId],
    enabled: Boolean(activeBranchId),
    queryFn: () => apiRequest<any>(`/api/admin/website/branch/services?branch_id=${activeBranchId}`),
  });

  // Offers query
  const { data: offersData } = useQuery<any>({
    queryKey: ["branch-website-offers", activeBranchId],
    enabled: Boolean(activeBranchId),
    queryFn: () => apiRequest<any>(`/api/admin/website/branch/offers?branch_id=${activeBranchId}`),
  });

  // Contents query
  const { data: contentsData } = useQuery<any>({
    queryKey: ["branch-website-contents", activeBranchId],
    enabled: Boolean(activeBranchId),
    queryFn: () => apiRequest<any>(`/api/admin/website/branch/contents?branch_id=${activeBranchId}`),
  });

  // Bookings & Inquiries scoped to branch
  const { data: bookings = [] } = useQuery<any[]>({
    queryKey: ["branch-website-bookings", activeBranchId],
    enabled: Boolean(activeBranchId),
    queryFn: async () => {
      const res = await apiRequest<any[]>(`/api/admin/website/bookings?branch_id=${activeBranchId}`);
      return Array.isArray(res) ? res : [];
    },
  });

  const { data: inquiries = [] } = useQuery<any[]>({
    queryKey: ["branch-website-inquiries", activeBranchId],
    enabled: Boolean(activeBranchId),
    queryFn: async () => {
      const res = await apiRequest<any[]>(`/api/admin/website/inquiries?branch_id=${activeBranchId}`);
      return Array.isArray(res) ? res : [];
    },
  });

  // Branch audit logs
  const { data: auditLogs = [] } = useQuery<any[]>({
    queryKey: ["branch-website-audit", activeBranchId],
    enabled: Boolean(activeBranchId) && activeTab === "finance",
    queryFn: async () => {
      const res = await apiRequest<any[]>(`/api/admin/website/branch/audit-logs?branch_id=${activeBranchId}`);
      return Array.isArray(res) ? res : [];
    },
  });

  const refreshBranchAll = () => {
    qc.invalidateQueries({ queryKey: ["branch-website-context"] });
    qc.invalidateQueries({ queryKey: ["branch-website-services"] });
    qc.invalidateQueries({ queryKey: ["branch-website-offers"] });
    qc.invalidateQueries({ queryKey: ["branch-website-contents"] });
    qc.invalidateQueries({ queryKey: ["branch-website-bookings"] });
    qc.invalidateQueries({ queryKey: ["branch-website-inquiries"] });
    qc.invalidateQueries({ queryKey: ["branch-website-audit"] });
  };

  // Save branch config (partial payload per section so locked capabilities never get triggered unintentionally)
  const saveConfigMutation = useMutation({
    mutationFn: (payload: any) =>
      apiRequest("/api/admin/website/branch/config", {
        method: "PUT",
        body: JSON.stringify({ branch_id: activeBranchId, ...payload }),
      }),
    onSuccess: () => {
      refreshBranchAll();
      toast({ title: "تم الحفظ بنجاح", description: "تم تحديث إعدادات موقع الفرع وتوثيقها في سجل التدقيق" });
    },
    onError: (err: any) => {
      toast({ variant: "destructive", title: "تعذر الحفظ", description: err?.message || "يرجى التحقق من الصلاحيات" });
    },
  });

  const savePaymentsMutation = useMutation({
    mutationFn: () =>
      apiRequest("/api/admin/website/branch/payments", {
        method: "PUT",
        body: JSON.stringify({ branch_id: activeBranchId, ...payForm }),
      }),
    onSuccess: () => {
      refreshBranchAll();
      toast({ title: "تم الحفظ", description: "تم تحديث وسائل الدفع والحسابات البنكية للفرع" });
    },
    onError: (err: any) => {
      toast({ variant: "destructive", title: "تعذر التحديث", description: err?.message || "غير مصرح" });
    },
  });

  // Service override drafts per row
  const [serviceEdits, setServiceEdits] = useState<Record<string, any>>({});
  const getServiceDraft = (item: any) => {
    const key = `${item.service_source}:${item.service_ref_id}`;
    return (
      serviceEdits[key] ?? {
        is_enabled: item.is_enabled,
        custom_price: item.override?.custom_price ?? "",
        discount_percent: item.override?.discount_percent ?? 0,
        tax_rate: item.override?.tax_rate ?? "",
        service_fee: item.override?.service_fee ?? 0,
      }
    );
  };

  const saveServiceOverrideMutation = useMutation({
    mutationFn: ({ item, draft }: { item: any; draft: any }) =>
      apiRequest(`/api/admin/website/branch/services/${item.service_source}/${item.service_ref_id}`, {
        method: "PUT",
        body: JSON.stringify({
          branch_id: activeBranchId,
          ...(caps.can_manage_services ? { is_enabled: Boolean(draft.is_enabled) } : {}),
          ...(caps.can_manage_prices && item.allow_branch_override
            ? {
                custom_price: draft.custom_price === "" ? null : Number(draft.custom_price),
                discount_percent: Number(draft.discount_percent || 0),
                tax_rate: draft.tax_rate === "" ? null : Number(draft.tax_rate),
                service_fee: Number(draft.service_fee || 0),
                currency_code: cfgForm.currency_code || activeBranch.base_currency || "SAR",
              }
            : {}),
        }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["branch-website-services"] });
      toast({ title: "تم حفظ الخدمة", description: "تم تطبيق تسعيرة وحالة الخدمة على هذا الفرع" });
    },
    onError: (err: any) => {
      toast({ variant: "destructive", title: "تم رفض التعديل", description: err?.message || "غير مصرح" });
    },
  });

  // Add local branch service modal
  const [newServiceOpen, setNewServiceOpen] = useState(false);
  const [newSvcForm, setNewSvcForm] = useState({
    category: "packages",
    title: "",
    subtitle: "",
    price: "0",
    duration: "",
    destination: "",
    features: "",
  });

  const createLocalServiceMutation = useMutation({
    mutationFn: () =>
      apiRequest("/api/admin/website/services", {
        method: "POST",
        body: JSON.stringify({
          ...newSvcForm,
          price: Number(newSvcForm.price || 0),
          branch_id: activeBranchId,
          scope_type: "branch",
          currency_code: cfgForm.currency_code || "SAR",
        }),
      }),
    onSuccess: () => {
      setNewServiceOpen(false);
      setNewSvcForm({ category: "packages", title: "", subtitle: "", price: "0", duration: "", destination: "", features: "" });
      qc.invalidateQueries({ queryKey: ["branch-website-services"] });
      toast({ title: "تمت الإضافة", description: "تم إنشاء الخدمة المحلية للفرع بنجاح" });
    },
    onError: (err: any) => {
      toast({ variant: "destructive", title: "خطأ", description: err?.message });
    },
  });

  // Local content modal
  const [contentModalOpen, setContentModalOpen] = useState(false);
  const [editingContent, setEditingContent] = useState<any>(null);
  const [contentForm, setContentForm] = useState({
    content_type: "announcement",
    title: "",
    subtitle: "",
    body: "",
    badge: "",
    link_url: "",
    status: "published",
    publish_at: "",
    unpublish_at: "",
  });

  const saveContentMutation = useMutation({
    mutationFn: () => {
      const payload = { ...contentForm, branch_id: activeBranchId };
      if (editingContent?.id) {
        return apiRequest(`/api/admin/website/branch/contents/${editingContent.id}`, {
          method: "PUT",
          body: JSON.stringify(payload),
        });
      }
      return apiRequest("/api/admin/website/branch/contents", {
        method: "POST",
        body: JSON.stringify(payload),
      });
    },
    onSuccess: (res: any) => {
      setContentModalOpen(false);
      setEditingContent(null);
      qc.invalidateQueries({ queryKey: ["branch-website-contents"] });
      const msg =
        res?.status === "pending_review"
          ? "تم حفظ المحتوى وإرساله إلى الإدارة الرئيسية للاعتماد قبل النشر"
          : "تم حفظ المحتوى المحلي للفرع بنجاح";
      toast({ title: "تم الحفظ", description: msg });
    },
    onError: (err: any) => {
      toast({ variant: "destructive", title: "خطأ", description: err?.message });
    },
  });

  const deleteContentMutation = useMutation({
    mutationFn: (id: number) => apiRequest(`/api/admin/website/branch/contents/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["branch-website-contents"] });
      toast({ title: "تم الحذف" });
    },
    onError: (err: any) => toast({ variant: "destructive", title: "خطأ", description: err?.message }),
  });

  // Local Offer modal
  const [offerModalOpen, setOfferModalOpen] = useState(false);
  const [editingOffer, setEditingOffer] = useState<any>(null);
  const [offerForm, setOfferForm] = useState({
    title: "",
    subtitle: "",
    badge: "",
    discount_text: "",
    promo_code: "",
    discount_percent: "0",
    is_active: true,
    publish_at: "",
    unpublish_at: "",
  });

  const saveOfferMutation = useMutation({
    mutationFn: () => {
      const payload = {
        ...offerForm,
        discount_percent: Number(offerForm.discount_percent || 0),
        branch_id: activeBranchId,
      };
      if (editingOffer?.id) {
        return apiRequest(`/api/admin/website/branch/offers/${editingOffer.id}`, {
          method: "PUT",
          body: JSON.stringify(payload),
        });
      }
      return apiRequest("/api/admin/website/branch/offers", {
        method: "POST",
        body: JSON.stringify(payload),
      });
    },
    onSuccess: () => {
      setOfferModalOpen(false);
      setEditingOffer(null);
      qc.invalidateQueries({ queryKey: ["branch-website-offers"] });
      toast({ title: "تم حفظ العرض المحلي" });
    },
    onError: (err: any) => toast({ variant: "destructive", title: "خطأ", description: err?.message }),
  });

  const deleteOfferMutation = useMutation({
    mutationFn: (id: number) => apiRequest(`/api/admin/website/branch/offers/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["branch-website-offers"] });
      toast({ title: "تم حذف العرض" });
    },
    onError: (err: any) => toast({ variant: "destructive", title: "خطأ", description: err?.message }),
  });

  // Booking Approve / Reject Modals
  const [approveBooking, setApproveBooking] = useState<any>(null);
  const [approveSafeId, setApproveSafeId] = useState<string>("");
  const [approvePaymentStatus, setApprovePaymentStatus] = useState<"paid" | "pending">("paid");
  const [approveNotes, setApproveNotes] = useState("");
  const [approveSendWa, setApproveSendWa] = useState(true);

  const [rejectBooking, setRejectBooking] = useState<any>(null);
  const [rejectReason, setRejectReason] = useState("");

  useEffect(() => {
    if (approveBooking && safes.length > 0 && !approveSafeId) {
      setApproveSafeId(String(safes[0].id));
    }
  }, [approveBooking, safes, approveSafeId]);

  const approveBookingMutation = useMutation({
    mutationFn: () =>
      apiRequest(`/api/admin/website/bookings/${approveBooking.id}/approve`, {
        method: "POST",
        body: JSON.stringify({
          safe_id: approveSafeId ? Number(approveSafeId) : undefined,
          payment_status: approvePaymentStatus,
          notes: approveNotes,
          force_whatsapp_immediate: approveSendWa,
        }),
      }),
    onSuccess: (res: any) => {
      setApproveBooking(null);
      setApproveNotes("");
      refreshBranchAll();
      toast({
        title: "تم اعتماد الحجز وإصدار الفاتورة",
        description: res?.invoice_number ? `رقم الفاتورة: ${res.invoice_number}` : "تم الترحيل المحاسبي للفرع بنجاح",
      });
    },
    onError: (err: any) => toast({ variant: "destructive", title: "فشل الاعتماد", description: err?.message }),
  });

  const rejectBookingMutation = useMutation({
    mutationFn: () =>
      apiRequest(`/api/admin/website/bookings/${rejectBooking.id}/reject`, {
        method: "POST",
        body: JSON.stringify({ reason: rejectReason || "تم الرفض من قبل إدارة الفرع" }),
      }),
    onSuccess: () => {
      setRejectBooking(null);
      setRejectReason("");
      refreshBranchAll();
      toast({ title: "تم رفض الحجز" });
    },
    onError: (err: any) => toast({ variant: "destructive", title: "تعذر الرفض", description: err?.message }),
  });

  const updateInquiryMutation = useMutation({
    mutationFn: ({ id, status }: { id: number; status: string }) =>
      apiRequest(`/api/admin/website/inquiries/${id}/status`, {
        method: "PUT",
        body: JSON.stringify({ status }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["branch-website-inquiries"] });
      toast({ title: "تم تحديث حالة الاستفسار" });
    },
    onError: (err: any) => toast({ variant: "destructive", title: "خطأ", description: err?.message }),
  });

  const filteredServices = useMemo(() => {
    const items: any[] = servicesData?.items || [];
    return items.filter((it) => {
      const catOk = serviceCatFilter === "all" || it.category === serviceCatFilter;
      const q = serviceSearch.trim().toLowerCase();
      const searchOk = !q || String(it.title || "").toLowerCase().includes(q) || String(it.original_title || "").toLowerCase().includes(q);
      return catOk && searchOk;
    });
  }, [servicesData, serviceCatFilter, serviceSearch]);

  const filteredBookings = useMemo(() => {
    return bookings.filter((b) => {
      const bStatus = b.booking_status || b.status || "pending_approval";
      if (bookingStatusFilter === "all") return true;
      if (bookingStatusFilter === "pending") return bStatus === "pending_approval" || bStatus === "pending";
      if (bookingStatusFilter === "cancelled") return bStatus === "rejected" || bStatus === "cancelled";
      return bStatus === bookingStatusFilter;
    });
  }, [bookings, bookingStatusFilter]);

  if (ctxLoading) {
    return (
      <AdminLayout>
        <div className="p-8 space-y-4">
          <div className="h-16 bg-slate-200/70 rounded-xl animate-pulse" />
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="h-24 bg-slate-200/70 rounded-xl animate-pulse" />
            ))}
          </div>
          <div className="h-96 bg-slate-200/70 rounded-xl animate-pulse" />
        </div>
      </AdminLayout>
    );
  }

  if (ctxError || !ctx?.active_branch) {
    return (
      <AdminLayout>
        <div className="p-8 max-w-2xl mx-auto">
          <div className="bg-white border border-red-200 rounded-xl p-6 text-center space-y-3">
            <ShieldAlert className="w-10 h-10 text-red-600 mx-auto" />
            <h2 className="text-lg font-bold text-slate-900">تعذر الوصول لإدارة موقع الفرع</h2>
            <p className="text-sm text-slate-600">{(ctxErrObj as any)?.message || "تأكد من صلاحيات الفرع المرتبط بحسابك"}</p>
          </div>
        </div>
      </AdminLayout>
    );
  }

  const branchCurr = cfgForm.currency_code || activeBranch.base_currency || "SAR";

  return (
    <AdminLayout>
      <div className="p-4 lg:p-6 max-w-[1440px] mx-auto space-y-6" dir="rtl">
        {/* Top Context Header */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-1.5 min-w-0">
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <span>إدارة الموقع الموحد</span>
              <span aria-hidden="true">/</span>
              <span>لوحة الفرع المستقلة</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono">{activeBranch.code}</span>
            </div>
            <h1 className="text-xl lg:text-2xl font-bold text-slate-900 flex items-center gap-2.5 flex-wrap">
              <span>{activeBranch.country_flag || "🌐"}</span>
              <span>{activeBranch.name}</span>
              <span className="text-sm font-medium text-slate-500">
                ({activeBranch.country || "المملكة العربية السعودية"}
                {activeBranch.city ? ` - ${activeBranch.city}` : ""})
              </span>
            </h1>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
              <span>العملة النشطة: <strong className="font-mono text-slate-900">{branchCurr}</strong></span>
              <span aria-hidden="true">·</span>
              <span>حالة الظهور بالموقع: <strong className={policies.website_enabled ? "text-emerald-700" : "text-red-700"}>{policies.website_enabled ? "مفعل للجمهور" : "معطل عن الموقع"}</strong></span>
              <span aria-hidden="true">·</span>
              <span>تعديل الأسعار: <strong className={caps.can_manage_prices ? "text-emerald-700" : "text-amber-700"}>{caps.can_manage_prices ? "مسموح للفرع" : "مقيد من الإدارة الرئيسية"}</strong></span>
              {policies.content_approval_required && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-amber-700 font-medium">نشر المحتوى يتطلب اعتماد الإدارة الرئيسية</span>
                </>
              )}
            </div>
          </div>

          <div className="flex items-center gap-3 flex-wrap shrink-0">
            {(ctx.is_hq_admin || (ctx.branches && ctx.branches.length > 1)) && (
              <select
                value={activeBranchId}
                onChange={(e) => setSelectedBranchId(Number(e.target.value))}
                className="h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-slate-800"
              >
                {ctx.branches.map((b: any) => (
                  <option key={b.id} value={b.id}>
                    {b.country_flag || "🏢"} {b.name} ({b.code})
                  </option>
                ))}
              </select>
            )}

            <Button variant="outline" size="sm" onClick={refreshBranchAll} className="gap-1.5 whitespace-nowrap shrink-0">
              <RefreshCw className="w-4 h-4" />
              تحديث
            </Button>

            <a
              href={`/portal?branch=${activeBranchId}&preview=1`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold whitespace-nowrap shrink-0 transition-colors"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              معاينة صفحة الفرع بالموقع
            </a>
          </div>
        </div>

        {/* KPI Grid (Single-Elevation Flat Surfaces, Tabular Numerals) */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <p className="text-xs text-slate-500">إجمالي حجوزات الفرع</p>
            <p className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">{ctx.stats?.total_bookings || 0}</p>
            <p className="text-xs text-amber-700 mt-1 tabular-nums">بانتظار الاعتماد: {ctx.stats?.pending_bookings || 0}</p>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <p className="text-xs text-slate-500">الحجوزات المؤكدة</p>
            <p className="text-2xl font-bold text-emerald-700 mt-1 tabular-nums">{ctx.stats?.confirmed_bookings || 0}</p>
            <p className="text-xs text-slate-500 mt-1 tabular-nums">المرفوضة: {ctx.stats?.rejected_bookings || 0}</p>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <p className="text-xs text-slate-500">المبيعات الإلكترونية المؤكدة</p>
            <p className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">
              {Number(ctx.stats?.confirmed_revenue || 0).toLocaleString("en-US", { maximumFractionDigits: 3 })}{" "}
              <span className="text-xs font-semibold text-slate-500">{branchCurr}</span>
            </p>
            <p className="text-xs text-slate-500 mt-1 tabular-nums">
              إجمالي الطلبات: {Number(ctx.stats?.total_pipeline_amount || 0).toLocaleString("en-US", { maximumFractionDigits: 2 })} {branchCurr}
            </p>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <p className="text-xs text-slate-500">استفسارات عملاء الفرع</p>
            <p className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">{ctx.stats?.total_inquiries || 0}</p>
            <p className="text-xs text-blue-700 mt-1 tabular-nums">جديدة: {ctx.stats?.new_inquiries || 0}</p>
          </div>
        </div>

        {/* Main Workspace Tabs */}
        <Tabs value={activeTab} onValueChange={(v) => isBranchTabAllowed(v) && setActiveTab(v)} className="space-y-4">
          <TabsList className="bg-white border border-slate-200 p-1 rounded-xl flex flex-wrap h-auto gap-1 justify-start">
            {canWebIdentity && (
              <TabsTrigger value="info" className="gap-1.5 text-xs whitespace-nowrap">
                <Phone className="w-3.5 h-3.5" />
                بيانات الفرع والمحتوى
              </TabsTrigger>
            )}
            {canWebPages && (
              <TabsTrigger value="services" className="gap-1.5 text-xs whitespace-nowrap">
                <Tag className="w-3.5 h-3.5" />
                الخدمات والتسعير المستقل
              </TabsTrigger>
            )}
            {canWebPromos && (
              <>
                <TabsTrigger value="offers" className="gap-1.5 text-xs whitespace-nowrap">
                  <Percent className="w-3.5 h-3.5" />
                  عروض وترويج الفرع
                </TabsTrigger>
                <TabsTrigger value="bookings" className="gap-1.5 text-xs whitespace-nowrap">
                  <TicketCheck className="w-3.5 h-3.5" />
                  حجوزات واستفسارات الفرع ({ctx.stats?.pending_bookings || 0})
                </TabsTrigger>
              </>
            )}
            {(canWebIdentity || canWebPromos) && (
              <TabsTrigger value="finance" className="gap-1.5 text-xs whitespace-nowrap">
                <Coins className="w-3.5 h-3.5" />
                العملة والضرائب والدفع والتدقيق
              </TabsTrigger>
            )}
          </TabsList>

          {/* TAB 1: BRANCH INFO & LOCAL CONTENTS */}
          <TabsContent value="info" className="space-y-6">
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div>
                  <h2 className="text-base font-bold text-slate-900">بيانات التواصل وساعات العمل الخاصة بالفرع</h2>
                  <p className="text-xs text-slate-500">تظهر هذه البيانات تلقائياً في الترويسة والتذييل وتصل عبرها تنبيهات الحجوزات عند اختيار هذا الفرع.</p>
                </div>
                <Button
                  onClick={() =>
                    saveConfigMutation.mutate({
                      phone: cfgForm.phone,
                      secondary_phone: cfgForm.secondary_phone,
                      whatsapp: cfgForm.whatsapp,
                      team_notification_phone: cfgForm.team_notification_phone,
                      email: cfgForm.email,
                      address: cfgForm.address,
                      working_hours: cfgForm.working_hours,
                      ...(caps.can_manage_content
                        ? {
                            site_subtitle: cfgForm.site_subtitle,
                            tagline: cfgForm.tagline,
                            hero_title: cfgForm.hero_title,
                            hero_subtitle: cfgForm.hero_subtitle,
                            hero_image_url: cfgForm.hero_image_url,
                          }
                        : {}),
                    })
                  }
                  disabled={saveConfigMutation.isPending}
                  className="gap-1.5 whitespace-nowrap shrink-0"
                >
                  <Save className="w-4 h-4" />
                  حفظ البيانات
                </Button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-slate-700">رقم الهاتف المباشر</label>
                  <Input dir="ltr" value={cfgForm.phone || ""} onChange={(e) => setCfgForm({ ...cfgForm, phone: e.target.value })} />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-slate-700">رقم الواتساب للعملاء</label>
                  <Input dir="ltr" value={cfgForm.whatsapp || ""} onChange={(e) => setCfgForm({ ...cfgForm, whatsapp: e.target.value })} />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-slate-700">رقم استلام تنبيهات فريق الفرع (واتساب)</label>
                  <Input dir="ltr" value={cfgForm.team_notification_phone || ""} onChange={(e) => setCfgForm({ ...cfgForm, team_notification_phone: e.target.value })} />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-slate-700">البريد الإلكتروني للفرع</label>
                  <Input dir="ltr" value={cfgForm.email || ""} onChange={(e) => setCfgForm({ ...cfgForm, email: e.target.value })} />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-slate-700">ساعات الدوام الرسمية</label>
                  <Input value={cfgForm.working_hours || ""} onChange={(e) => setCfgForm({ ...cfgForm, working_hours: e.target.value })} />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-slate-700">العنوان التفصيلي</label>
                  <Input value={cfgForm.address || ""} onChange={(e) => setCfgForm({ ...cfgForm, address: e.target.value })} />
                </div>
              </div>

              <div className="border-t border-slate-100 pt-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-slate-900">تخصيص عنوان ونصوص الواجهة الترحيبية للفرع</h3>
                  {!caps.can_manage_content && (
                    <span className="inline-flex items-center gap-1 text-xs text-amber-700 font-medium">
                      <Lock className="w-3.5 h-3.5" />
                      مقفل من الإدارة الرئيسية
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-slate-700">العنوان الرئيسي المخصص (Hero Title)</label>
                    <Input
                      disabled={!caps.can_manage_content}
                      placeholder="اتركه فارغاً لاستخدام العنوان العام للموقع"
                      value={cfgForm.hero_title || ""}
                      onChange={(e) => setCfgForm({ ...cfgForm, hero_title: e.target.value })}
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-slate-700">وصف الهيرو الخاص بالفرع</label>
                    <Input
                      disabled={!caps.can_manage_content}
                      placeholder="مثال: خدمات السفر والطيران المعتمدة من فرع الأردن"
                      value={cfgForm.hero_subtitle || ""}
                      onChange={(e) => setCfgForm({ ...cfgForm, hero_subtitle: e.target.value })}
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Local Banners & Announcements CRUD */}
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-base font-bold text-slate-900">الإعلانات والبنرات والمقالات المحلية للفرع</h2>
                  <p className="text-xs text-slate-500">تظهر فقط عندما يختار الزائر هذا الفرع في الموقع الموحد.</p>
                </div>
                <Button
                  size="sm"
                  disabled={!caps.can_manage_content}
                  onClick={() => {
                    setEditingContent(null);
                    setContentForm({
                      content_type: "announcement",
                      title: "",
                      subtitle: "",
                      body: "",
                      badge: "",
                      link_url: "",
                      status: "published",
                      publish_at: "",
                      unpublish_at: "",
                    });
                    setContentModalOpen(true);
                  }}
                  className="gap-1.5"
                >
                  <Plus className="w-4 h-4" />
                  إضافة إعلان/محتوى للفرع
                </Button>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 border-y border-slate-200 text-xs text-slate-600">
                    <tr>
                      <th className="p-2.5 text-right">العنوان</th>
                      <th className="p-2.5 text-right">النوع</th>
                      <th className="p-2.5 text-right">الجدولة</th>
                      <th className="p-2.5 text-right">الحالة</th>
                      <th className="p-2.5 text-left">إجراءات</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(contentsData?.local_contents || []).map((c: any) => {
                      const st = CONTENT_STATUS_MAP[c.status] || CONTENT_STATUS_MAP.draft;
                      return (
                        <tr key={c.id} className="hover:bg-slate-50/70">
                          <td className="p-2.5">
                            <div className="font-semibold text-slate-900">{c.title}</div>
                            {c.subtitle && <div className="text-xs text-slate-500">{c.subtitle}</div>}
                            {c.review_notes && <div className="text-xs text-red-600 mt-0.5">ملاحظة المراجع: {c.review_notes}</div>}
                          </td>
                          <td className="p-2.5 text-xs text-slate-600">{c.content_type}</td>
                          <td className="p-2.5 text-xs text-slate-500 font-mono">
                            {c.publish_at || "فوري"} {c.unpublish_at ? `← ${c.unpublish_at}` : ""}
                          </td>
                          <td className="p-2.5">
                            <span className={`inline-block text-xs px-2 py-0.5 rounded border ${st.cls}`}>{st.label}</span>
                          </td>
                          <td className="p-2.5 text-left">
                            <div className="flex items-center justify-end gap-2">
                              <Button
                                size="sm"
                                variant="ghost"
                                disabled={!caps.can_manage_content}
                                onClick={() => {
                                  setEditingContent(c);
                                  setContentForm({
                                    content_type: c.content_type || "announcement",
                                    title: c.title || "",
                                    subtitle: c.subtitle || "",
                                    body: c.body || "",
                                    badge: c.badge || "",
                                    link_url: c.link_url || "",
                                    status: c.status || "published",
                                    publish_at: c.publish_at || "",
                                    unpublish_at: c.unpublish_at || "",
                                  });
                                  setContentModalOpen(true);
                                }}
                              >
                                تعديل
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                className="text-red-600 hover:text-red-700"
                                disabled={!caps.can_manage_content}
                                onClick={() => deleteContentMutation.mutate(c.id)}
                              >
                                <Trash2 className="w-4 h-4" />
                              </Button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                    {(!contentsData?.local_contents || contentsData.local_contents.length === 0) && (
                      <tr>
                        <td colSpan={5} className="p-6 text-center text-xs text-slate-500">
                          لا يوجد محتوى محلي مخصص لهذا الفرع بعد.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </TabsContent>

          {/* TAB 2: SERVICES & INDEPENDENT PRICING */}
          <TabsContent value="services" className="space-y-6">
            {/* Branch Service Category Visibility */}
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div>
                  <h2 className="text-base font-bold text-slate-900">تفعيل أقسام الخدمات في موقع هذا الفرع</h2>
                  <p className="text-xs text-slate-500">الأقسام المعطلة تختفي تلقائياً من منصة البحث والحجز عندما يختار الزائر هذا الفرع.</p>
                </div>
                <Button
                  size="sm"
                  disabled={!caps.can_manage_services || saveConfigMutation.isPending}
                  onClick={() => saveConfigMutation.mutate({ enabled_services: cfgForm.enabled_services })}
                  className="gap-1.5"
                >
                  <Save className="w-4 h-4" />
                  حفظ أقسام الفرع
                </Button>
              </div>

              <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-3">
                {Object.entries(CATEGORY_LABELS).map(([k, label]) => (
                  <label
                    key={k}
                    className="flex items-center justify-between gap-2 p-3 rounded-lg border border-slate-200 bg-slate-50/50 cursor-pointer"
                  >
                    <span className="text-xs font-semibold text-slate-800">{label}</span>
                    <Switch
                      disabled={!caps.can_manage_services}
                      checked={Boolean(cfgForm.enabled_services?.[k] ?? true)}
                      onCheckedChange={(v) =>
                        setCfgForm({
                          ...cfgForm,
                          enabled_services: { ...(cfgForm.enabled_services || {}), [k]: v },
                        })
                      }
                    />
                  </label>
                ))}
              </div>
            </div>

            {/* Individual Service Prices & Toggles */}
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
                <div>
                  <h2 className="text-base font-bold text-slate-900">التسعير وتخصيص الخدمات على مستوى الفرع ({branchCurr})</h2>
                  <p className="text-xs text-slate-500">الخدمات الإلزامية من الإدارة الرئيسية لا يمكن تعطيلها. التعديل يحسب تلقائياً الضريبة والرسوم بعملة الفرع.</p>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  <div className="relative">
                    <Search className="w-4 h-4 text-slate-400 absolute right-3 top-2.5" />
                    <Input
                      className="pr-9 w-56 h-9 text-xs"
                      placeholder="بحث في الخدمات..."
                      value={serviceSearch}
                      onChange={(e) => setServiceSearch(e.target.value)}
                    />
                  </div>
                  <select
                    value={serviceCatFilter}
                    onChange={(e) => setServiceCatFilter(e.target.value)}
                    className="h-9 rounded-lg border border-slate-300 px-2.5 text-xs bg-white"
                  >
                    <option value="all">كل الأقسام</option>
                    {Object.entries(CATEGORY_LABELS).map(([k, lbl]) => (
                      <option key={k} value={k}>
                        {lbl}
                      </option>
                    ))}
                  </select>
                  <Button
                    size="sm"
                    disabled={!caps.can_manage_services}
                    onClick={() => setNewServiceOpen(true)}
                    className="gap-1.5"
                  >
                    <Plus className="w-4 h-4" />
                    خدمة محلية جديدة
                  </Button>
                </div>
              </div>

              {servicesLoading ? (
                <div className="py-10 text-center text-xs text-slate-500">جاري تحميل كتالوج الخدمات...</div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 border-y border-slate-200 text-slate-600">
                      <tr>
                        <th className="p-2.5 text-right">الخدمة / الباقة</th>
                        <th className="p-2.5 text-right">السياسة</th>
                        <th className="p-2.5 text-center">مفعل بالفرع</th>
                        <th className="p-2.5 text-right">السعر الأساسي</th>
                        <th className="p-2.5 text-right">سعر الفرع ({branchCurr})</th>
                        <th className="p-2.5 text-right">خصم %</th>
                        <th className="p-2.5 text-right">النهائي شامل الضريبة</th>
                        <th className="p-2.5 text-left">حفظ</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredServices.map((item: any) => {
                        const key = `${item.service_source}:${item.service_ref_id}`;
                        const draft = getServiceDraft(item);
                        const canEditPrice = caps.can_manage_prices && item.allow_branch_override;
                        return (
                          <tr key={key} className="hover:bg-slate-50/70">
                            <td className="p-2.5">
                              <div className="font-semibold text-slate-900">{item.title}</div>
                              <div className="text-[11px] text-slate-500">{CATEGORY_LABELS[item.category] || item.category}</div>
                            </td>
                            <td className="p-2.5 text-[11px]">
                              {item.is_mandatory ? (
                                <span className="text-blue-700 font-semibold">إلزامية مركزياً</span>
                              ) : (
                                <span className="text-slate-500">اختيارية</span>
                              )}
                              {!canEditPrice && (
                                <div className="text-amber-700 flex items-center gap-1 mt-0.5">
                                  <Lock className="w-3 h-3" /> السعر مقفل
                                </div>
                              )}
                            </td>
                            <td className="p-2.5 text-center">
                              <Switch
                                disabled={!caps.can_manage_services || item.is_mandatory}
                                checked={Boolean(draft.is_enabled)}
                                onCheckedChange={(v) =>
                                  setServiceEdits({
                                    ...serviceEdits,
                                    [key]: { ...draft, is_enabled: v },
                                  })
                                }
                              />
                            </td>
                            <td className="p-2.5 font-mono tabular-nums text-slate-600">
                              {Number(item.pricing?.converted_base_price || 0).toLocaleString("en-US", { maximumFractionDigits: 3 })} {branchCurr}
                            </td>
                            <td className="p-2.5">
                              <Input
                                type="number"
                                className="w-24 h-8 text-xs font-mono tabular-nums"
                                disabled={!canEditPrice}
                                placeholder="تلقائي"
                                value={draft.custom_price}
                                onChange={(e) =>
                                  setServiceEdits({
                                    ...serviceEdits,
                                    [key]: { ...draft, custom_price: e.target.value },
                                  })
                                }
                              />
                            </td>
                            <td className="p-2.5">
                              <Input
                                type="number"
                                className="w-16 h-8 text-xs font-mono tabular-nums"
                                disabled={!canEditPrice}
                                value={draft.discount_percent}
                                onChange={(e) =>
                                  setServiceEdits({
                                    ...serviceEdits,
                                    [key]: { ...draft, discount_percent: e.target.value },
                                  })
                                }
                              />
                            </td>
                            <td className="p-2.5 font-mono font-bold text-emerald-700 tabular-nums">
                              {Number(item.pricing?.final_price || 0).toLocaleString("en-US", { maximumFractionDigits: 3 })} {branchCurr}
                            </td>
                            <td className="p-2.5 text-left">
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-8 text-xs"
                                disabled={saveServiceOverrideMutation.isPending || (!caps.can_manage_services && !canEditPrice)}
                                onClick={() => saveServiceOverrideMutation.mutate({ item, draft })}
                              >
                                حفظ
                              </Button>
                            </td>
                          </tr>
                        );
                      })}
                      {filteredServices.length === 0 && (
                        <tr>
                          <td colSpan={8} className="p-8 text-center text-slate-500">
                            لا توجد خدمات مطابقة للتصفية الحالية.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </TabsContent>

          {/* TAB 3: BRANCH LOCAL OFFERS */}
          <TabsContent value="offers" className="space-y-6">
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div>
                  <h2 className="text-base font-bold text-slate-900">كود الخصم الترويجي الخاص بالفرع</h2>
                  <p className="text-xs text-slate-500">يعمل هذا الكود عند الحجز على هذا الفرع بنسبة الخصم المحددة.</p>
                </div>
                <Button
                  size="sm"
                  disabled={!caps.can_manage_offers || saveConfigMutation.isPending}
                  onClick={() =>
                    saveConfigMutation.mutate({
                      promo_code: cfgForm.promo_code,
                      promo_discount_percent: Number(cfgForm.promo_discount_percent || 0),
                    })
                  }
                >
                  حفظ كود الخصم
                </Button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-slate-700">رمز كود الخصم للفرع</label>
                  <Input
                    dir="ltr"
                    disabled={!caps.can_manage_offers}
                    placeholder="مثال: AMMAN15"
                    value={cfgForm.promo_code || ""}
                    onChange={(e) => setCfgForm({ ...cfgForm, promo_code: e.target.value.toUpperCase() })}
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-slate-700">نسبة الخصم %</label>
                  <Input
                    type="number"
                    disabled={!caps.can_manage_offers}
                    value={cfgForm.promo_discount_percent ?? 0}
                    onChange={(e) => setCfgForm({ ...cfgForm, promo_discount_percent: e.target.value })}
                  />
                </div>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-base font-bold text-slate-900">حملات وعروض الفرع الحصرية</h2>
                  <p className="text-xs text-slate-500">عروض خاصة بالفرع تظهر في قسم العروض عند تحديد هذا الفرع.</p>
                </div>
                <Button
                  size="sm"
                  disabled={!caps.can_manage_offers}
                  onClick={() => {
                    setEditingOffer(null);
                    setOfferForm({
                      title: "",
                      subtitle: "",
                      badge: "عرض الفرع",
                      discount_text: "",
                      promo_code: "",
                      discount_percent: "0",
                      is_active: true,
                      publish_at: "",
                      unpublish_at: "",
                    });
                    setOfferModalOpen(true);
                  }}
                  className="gap-1.5"
                >
                  <Plus className="w-4 h-4" />
                  إضافة عرض محلي
                </Button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {(offersData?.local_offers || []).map((o: any) => (
                  <div key={o.id} className="border border-slate-200 rounded-xl p-4 space-y-2 bg-slate-50/40">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h3 className="font-bold text-sm text-slate-900">{o.title}</h3>
                        {o.subtitle && <p className="text-xs text-slate-600 mt-0.5">{o.subtitle}</p>}
                      </div>
                      <span className="text-xs font-semibold text-emerald-700">
                        {o.is_active ? "نشط" : "معطل"}
                      </span>
                    </div>
                    <div className="text-xs text-slate-500 flex items-center gap-2">
                      {o.promo_code && <span className="font-mono font-bold text-blue-700">{o.promo_code}</span>}
                      {Number(o.discount_percent || 0) > 0 && <span>خصم {o.discount_percent}%</span>}
                    </div>
                    <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={!caps.can_manage_offers}
                        onClick={() => {
                          setEditingOffer(o);
                          setOfferForm({
                            title: o.title || "",
                            subtitle: o.subtitle || "",
                            badge: o.badge || "",
                            discount_text: o.discount_text || "",
                            promo_code: o.promo_code || "",
                            discount_percent: String(o.discount_percent || 0),
                            is_active: Number(o.is_active ?? 1) === 1,
                            publish_at: o.publish_at || "",
                            unpublish_at: o.unpublish_at || "",
                          });
                          setOfferModalOpen(true);
                        }}
                      >
                        تعديل
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-red-600"
                        disabled={!caps.can_manage_offers}
                        onClick={() => deleteOfferMutation.mutate(o.id)}
                      >
                        حذف
                      </Button>
                    </div>
                  </div>
                ))}
                {(!offersData?.local_offers || offersData.local_offers.length === 0) && (
                  <div className="col-span-full py-8 text-center text-xs text-slate-500">
                    لا توجد عروض محلية لهذا الفرع حالياً.
                  </div>
                )}
              </div>
            </div>
          </TabsContent>

          {/* TAB 4: BRANCH BOOKINGS & INQUIRIES */}
          <TabsContent value="bookings" className="space-y-6">
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div>
                  <h2 className="text-base font-bold text-slate-900">حجوزات العملاء الواردة لهذا الفرع</h2>
                  <p className="text-xs text-slate-500">عند الاعتماد، يتم إصدار الفاتورة والقيد المحاسبي وصندوق الفرع بعملة الحجز التاريخية.</p>
                </div>
                <select
                  value={bookingStatusFilter}
                  onChange={(e) => setBookingStatusFilter(e.target.value)}
                  className="h-9 rounded-lg border border-slate-300 px-3 text-xs bg-white"
                >
                  <option value="all">جميع الحالات ({bookings.length})</option>
                  <option value="pending">بانتظار المراجعة</option>
                  <option value="confirmed">مؤكدة</option>
                  <option value="cancelled">مرفوضة</option>
                </select>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 border-y border-slate-200 text-slate-600">
                    <tr>
                      <th className="p-2.5 text-right">المرجع</th>
                      <th className="p-2.5 text-right">العميل والهاتف</th>
                      <th className="p-2.5 text-right">الخدمة / الوجهة</th>
                      <th className="p-2.5 text-right">المبلغ والعملة</th>
                      <th className="p-2.5 text-right">الحالة</th>
                      <th className="p-2.5 text-left">إجراءات الفرع</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredBookings.map((bk: any) => {
                      const bStatus = bk.booking_status || bk.status || "pending_approval";
                      const st = BOOKING_STATUS_MAP[bStatus] || { label: bStatus, cls: "bg-slate-100 text-slate-700 border-slate-200" };
                      const isFinalized = bStatus === "confirmed" || bStatus === "rejected" || bStatus === "cancelled";
                      return (
                        <tr key={bk.id} className="hover:bg-slate-50/70">
                          <td className="p-2.5">
                            <div className="font-mono font-bold text-slate-900">{bk.booking_ref}</div>
                            <div className="text-[11px] text-slate-500">{bk.created_at}</div>
                          </td>
                          <td className="p-2.5">
                            <div className="font-semibold text-slate-900">{bk.customer_name}</div>
                            <div className="text-[11px] text-slate-500 font-mono" dir="ltr">{bk.customer_phone}</div>
                          </td>
                          <td className="p-2.5">
                            <div className="font-medium text-slate-800">{bk.service_title}</div>
                            {(bk.departure_date || bk.travel_date) && (
                              <div className="text-[11px] text-slate-500">تاريخ السفر: {bk.departure_date || bk.travel_date}</div>
                            )}
                          </td>
                          <td className="p-2.5 font-mono font-bold tabular-nums text-slate-900">
                            {Number(bk.total_amount || 0).toLocaleString("en-US", { maximumFractionDigits: 3 })}{" "}
                            <span className="text-[11px] text-slate-500">{bk.currency_code || bk.currency || "SAR"}</span>
                          </td>
                          <td className="p-2.5">
                            <span className={`inline-block px-2 py-0.5 rounded border text-[11px] font-medium ${st.cls}`}>
                              {st.label}
                            </span>
                          </td>
                          <td className="p-2.5 text-left">
                            {!isFinalized && caps.can_manage_bookings ? (
                              <div className="flex items-center justify-end gap-1.5">
                                <Button
                                  size="sm"
                                  className="h-7 text-xs bg-emerald-600 hover:bg-emerald-700 gap-1"
                                  onClick={() => setApproveBooking(bk)}
                                >
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                  اعتماد
                                </Button>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="h-7 text-xs text-red-600 border-red-200 hover:bg-red-50 gap-1"
                                  onClick={() => setRejectBooking(bk)}
                                >
                                  <XCircle className="w-3.5 h-3.5" />
                                  رفض
                                </Button>
                              </div>
                            ) : (
                              <span className="text-[11px] text-slate-400">
                                {bk.invoice_number ? `فاتورة: ${bk.invoice_number}` : bk.invoice_id ? `فاتورة #${bk.invoice_id}` : "مكتمل"}
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                    {filteredBookings.length === 0 && (
                      <tr>
                        <td colSpan={6} className="p-8 text-center text-slate-500">
                          لا توجد حجوزات لهذا الفرع.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Branch Inquiries */}
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <MessageSquare className="w-4 h-4 text-blue-600" />
                استفسارات العملاء لهذا الفرع ({inquiries.length})
              </h2>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 border-y border-slate-200 text-slate-600">
                    <tr>
                      <th className="p-2.5 text-right">العميل</th>
                      <th className="p-2.5 text-right">الرسالة / التفاصيل</th>
                      <th className="p-2.5 text-right">الحالة</th>
                      <th className="p-2.5 text-left">تحديث</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {inquiries.map((inq: any) => (
                      <tr key={inq.id}>
                        <td className="p-2.5">
                          <div className="font-semibold text-slate-900">{inq.name}</div>
                          <div className="text-[11px] text-slate-500 font-mono" dir="ltr">{inq.phone}</div>
                        </td>
                        <td className="p-2.5">
                          <div className="font-medium text-slate-800">{inq.service_interest || "استفسار عام"}</div>
                          <div className="text-slate-600 mt-0.5">{inq.message}</div>
                        </td>
                        <td className="p-2.5 text-xs">{inq.status === "replied" ? "تم الرد" : inq.status === "archived" ? "مؤرشف" : "جديد"}</td>
                        <td className="p-2.5 text-left">
                          {caps.can_manage_inquiries && (
                            <div className="flex items-center justify-end gap-1.5">
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-7 text-xs"
                                onClick={() => updateInquiryMutation.mutate({ id: inq.id, status: "replied" })}
                              >
                                تحديد كـ تم الرد
                              </Button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                    {inquiries.length === 0 && (
                      <tr>
                        <td colSpan={4} className="p-6 text-center text-slate-500">لا توجد استفسارات مسجلة على هذا الفرع.</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </TabsContent>

          {/* TAB 5: CURRENCY, TAXES, PAYMENTS & AUDIT */}
          <TabsContent value="finance" className="space-y-6">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Currency & Tax Config */}
              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                  <div>
                    <h2 className="text-base font-bold text-slate-900">عملة الفرع والضرائب ورسوم الخدمة</h2>
                    <p className="text-xs text-slate-500">تُستخدم في عرض الأسعار واحتساب الفواتير عند الحجز على هذا الفرع.</p>
                  </div>
                  <Button
                    size="sm"
                    disabled={!caps.can_manage_prices || saveConfigMutation.isPending}
                    onClick={() =>
                      saveConfigMutation.mutate({
                        currency_code: cfgForm.currency_code,
                        tax_enabled: cfgForm.tax_enabled,
                        tax_rate: Number(cfgForm.tax_rate || 0),
                        service_fee: Number(cfgForm.service_fee || 0),
                        service_fee_type: cfgForm.service_fee_type,
                      })
                    }
                  >
                    حفظ التسعير والضريبة
                  </Button>
                </div>

                {!caps.can_manage_prices && (
                  <div className="p-3 rounded-lg border border-amber-200 bg-amber-50 text-xs text-amber-800 flex items-center gap-2">
                    <Lock className="w-4 h-4 shrink-0" />
                    تعديل العملة والضرائب مقفل لهذا الفرع من الإدارة الرئيسية.
                  </div>
                )}

                <div className="space-y-3">
                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-slate-700">عملة عرض وحجز الفرع</label>
                    <select
                      disabled={!caps.can_manage_prices}
                      value={cfgForm.currency_code || "SAR"}
                      onChange={(e) => setCfgForm({ ...cfgForm, currency_code: e.target.value })}
                      className="w-full h-10 rounded-lg border border-slate-300 px-3 text-sm bg-white"
                    >
                      {currencies.map((c: any) => (
                        <option key={c.symbol} value={c.symbol}>
                          {c.flag || ""} {c.name} ({c.symbol})
                        </option>
                      ))}
                      {!currencies.some((c: any) => c.symbol === "JOD") && <option value="JOD">🇯🇴 دينار أردني (JOD)</option>}
                      {!currencies.some((c: any) => c.symbol === "YER") && <option value="YER">🇾🇪 ريال يمني (YER)</option>}
                      {!currencies.some((c: any) => c.symbol === "SAR") && <option value="SAR">🇸🇦 ريال سعودي (SAR)</option>}
                      {!currencies.some((c: any) => c.symbol === "USD") && <option value="USD">🇺🇸 دولار أمريكي (USD)</option>}
                    </select>
                  </div>

                  <div className="flex items-center justify-between p-3 rounded-lg border border-slate-200">
                    <span className="text-xs font-semibold text-slate-800">تفعيل ضريبة القيمة المضافة للفرع</span>
                    <Switch
                      disabled={!caps.can_manage_prices}
                      checked={Boolean(cfgForm.tax_enabled)}
                      onCheckedChange={(v) => setCfgForm({ ...cfgForm, tax_enabled: v })}
                    />
                  </div>

                  <div className="grid grid-cols-3 gap-3">
                    <div className="space-y-1">
                      <label className="text-xs font-semibold text-slate-700">نسبة الضريبة %</label>
                      <Input
                        type="number"
                        disabled={!caps.can_manage_prices}
                        value={cfgForm.tax_rate ?? 0}
                        onChange={(e) => setCfgForm({ ...cfgForm, tax_rate: e.target.value })}
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs font-semibold text-slate-700">رسوم خدمة الموقع</label>
                      <Input
                        type="number"
                        disabled={!caps.can_manage_prices}
                        value={cfgForm.service_fee ?? 0}
                        onChange={(e) => setCfgForm({ ...cfgForm, service_fee: e.target.value })}
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs font-semibold text-slate-700">نوع الرسوم</label>
                      <select
                        disabled={!caps.can_manage_prices}
                        value={cfgForm.service_fee_type || "fixed"}
                        onChange={(e) => setCfgForm({ ...cfgForm, service_fee_type: e.target.value })}
                        className="w-full h-10 rounded-lg border border-slate-300 px-2 text-xs bg-white"
                      >
                        <option value="fixed">مبلغ ثابت ({branchCurr})</option>
                        <option value="percent">نسبة مئوية %</option>
                      </select>
                    </div>
                  </div>
                </div>
              </div>

              {/* Payment Methods & Bank Details */}
              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                  <div>
                    <h2 className="text-base font-bold text-slate-900">وسائل الدفع والحساب البنكي للفرع</h2>
                    <p className="text-xs text-slate-500">تظهر فقط طرق الدفع المفعلة لعملاء هذا الفرع.</p>
                  </div>
                  <Button
                    size="sm"
                    disabled={!caps.can_manage_payments || savePaymentsMutation.isPending}
                    onClick={() => savePaymentsMutation.mutate()}
                  >
                    حفظ الدفع
                  </Button>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <label className="flex items-center justify-between p-2.5 rounded-lg border border-slate-200 text-xs font-semibold">
                    <span>الدفع النقدي بالفرع</span>
                    <Switch
                      disabled={!caps.can_manage_payments}
                      checked={Boolean(payForm.payment_cash_enabled)}
                      onCheckedChange={(v) => setPayForm({ ...payForm, payment_cash_enabled: v })}
                    />
                  </label>
                  <label className="flex items-center justify-between p-2.5 rounded-lg border border-slate-200 text-xs font-semibold">
                    <span>التحويل البنكي</span>
                    <Switch
                      disabled={!caps.can_manage_payments}
                      checked={Boolean(payForm.payment_bank_enabled)}
                      onCheckedChange={(v) => setPayForm({ ...payForm, payment_bank_enabled: v })}
                    />
                  </label>
                  <label className="flex items-center justify-between p-2.5 rounded-lg border border-slate-200 text-xs font-semibold">
                    <span>البطاقات الائتمانية</span>
                    <Switch
                      disabled={!caps.can_manage_payments}
                      checked={Boolean(payForm.payment_card_enabled)}
                      onCheckedChange={(v) => setPayForm({ ...payForm, payment_card_enabled: v })}
                    />
                  </label>
                  <label className="flex items-center justify-between p-2.5 rounded-lg border border-slate-200 text-xs font-semibold">
                    <span>بوابة إيصالات Esaalat</span>
                    <Switch
                      disabled={!caps.can_manage_payments}
                      checked={Boolean(payForm.payment_esaalat_enabled)}
                      onCheckedChange={(v) => setPayForm({ ...payForm, payment_esaalat_enabled: v })}
                    />
                  </label>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-2">
                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-slate-700">اسم البنك</label>
                    <Input
                      disabled={!caps.can_manage_payments}
                      value={payForm.bank_name || ""}
                      onChange={(e) => setPayForm({ ...payForm, bank_name: e.target.value })}
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-slate-700">رقم الآيبان IBAN</label>
                    <Input
                      dir="ltr"
                      disabled={!caps.can_manage_payments}
                      value={payForm.bank_iban || ""}
                      onChange={(e) => setPayForm({ ...payForm, bank_iban: e.target.value })}
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-slate-700">اسم الحساب المستفيد</label>
                    <Input
                      disabled={!caps.can_manage_payments}
                      value={payForm.bank_account_name || ""}
                      onChange={(e) => setPayForm({ ...payForm, bank_account_name: e.target.value })}
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Branch Audit Logs */}
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <h2 className="text-base font-bold text-slate-900">سجل التدقيق والعمليات لموقع الفرع</h2>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 border-y border-slate-200 text-slate-600">
                    <tr>
                      <th className="p-2.5 text-right">التاريخ</th>
                      <th className="p-2.5 text-right">المستخدم</th>
                      <th className="p-2.5 text-right">الإجراء</th>
                      <th className="p-2.5 text-right">التفاصيل</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {auditLogs.map((log: any) => (
                      <tr key={log.id}>
                        <td className="p-2.5 font-mono text-slate-500">{log.created_at}</td>
                        <td className="p-2.5 font-semibold text-slate-800">{log.user_name}</td>
                        <td className="p-2.5 text-slate-900">{log.action}</td>
                        <td className="p-2.5 text-slate-500">{log.details || "—"}</td>
                      </tr>
                    ))}
                    {auditLogs.length === 0 && (
                      <tr>
                        <td colSpan={4} className="p-6 text-center text-slate-500">لا توجد سجلات تدقيق بعد.</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </TabsContent>
        </Tabs>
      </div>

      {/* Add Local Service Modal */}
      <Dialog open={newServiceOpen} onOpenChange={setNewServiceOpen}>
        <DialogContent dir="rtl" className="max-w-lg">
          <DialogHeader>
            <DialogTitle>إضافة خدمة محلية خاصة بالفرع ({activeBranch.name})</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div className="space-y-1">
              <label className="text-xs font-semibold">القسم</label>
              <select
                value={newSvcForm.category}
                onChange={(e) => setNewSvcForm({ ...newSvcForm, category: e.target.value })}
                className="w-full h-10 rounded-lg border border-slate-300 px-3 text-sm bg-white"
              >
                <option value="packages">باقة سياحية</option>
                <option value="rides">مشوار / توصيل VIP</option>
                <option value="visas">تأشيرة</option>
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-xs font-semibold">اسم الخدمة *</label>
              <Input value={newSvcForm.title} onChange={(e) => setNewSvcForm({ ...newSvcForm, title: e.target.value })} />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-semibold">وصف مختصر</label>
              <Input value={newSvcForm.subtitle} onChange={(e) => setNewSvcForm({ ...newSvcForm, subtitle: e.target.value })} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-xs font-semibold">السعر ({branchCurr})</label>
                <Input type="number" value={newSvcForm.price} onChange={(e) => setNewSvcForm({ ...newSvcForm, price: e.target.value })} />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-semibold">المدة</label>
                <Input value={newSvcForm.duration} onChange={(e) => setNewSvcForm({ ...newSvcForm, duration: e.target.value })} />
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setNewServiceOpen(false)}>إلغاء</Button>
            <Button disabled={!newSvcForm.title || createLocalServiceMutation.isPending} onClick={() => createLocalServiceMutation.mutate()}>
              حفظ الخدمة
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Content Modal */}
      <Dialog open={contentModalOpen} onOpenChange={setContentModalOpen}>
        <DialogContent dir="rtl" className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{editingContent ? "تعديل محتوى الفرع" : "إضافة محتوى / إعلان محلي للفرع"}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-xs font-semibold">النوع</label>
                <select
                  value={contentForm.content_type}
                  onChange={(e) => setContentForm({ ...contentForm, content_type: e.target.value })}
                  className="w-full h-10 rounded-lg border border-slate-300 px-3 text-sm bg-white"
                >
                  <option value="announcement">إعلان / تنبيه فرع</option>
                  <option value="banner">بنر ترويجي</option>
                  <option value="page">صفحة معلومات</option>
                  <option value="faq">سؤال شائع FAQ</option>
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-xs font-semibold">الحالة</label>
                <select
                  value={contentForm.status}
                  onChange={(e) => setContentForm({ ...contentForm, status: e.target.value })}
                  className="w-full h-10 rounded-lg border border-slate-300 px-3 text-sm bg-white"
                >
                  <option value="published">{policies.content_approval_required ? "إرسال للاعتماد والنشر" : "نشر مباشر"}</option>
                  <option value="draft">حفظ كمسودة</option>
                </select>
              </div>
            </div>
            <div className="space-y-1">
              <label className="text-xs font-semibold">العنوان *</label>
              <Input value={contentForm.title} onChange={(e) => setContentForm({ ...contentForm, title: e.target.value })} />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-semibold">النص الفرعي</label>
              <Input value={contentForm.subtitle} onChange={(e) => setContentForm({ ...contentForm, subtitle: e.target.value })} />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-semibold">التفاصيل</label>
              <textarea
                rows={3}
                className="w-full rounded-lg border border-slate-300 p-2.5 text-sm"
                value={contentForm.body}
                onChange={(e) => setContentForm({ ...contentForm, body: e.target.value })}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-xs font-semibold">بدء النشر (اختياري)</label>
                <Input type="date" value={contentForm.publish_at} onChange={(e) => setContentForm({ ...contentForm, publish_at: e.target.value })} />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-semibold">انتهاء النشر (اختياري)</label>
                <Input type="date" value={contentForm.unpublish_at} onChange={(e) => setContentForm({ ...contentForm, unpublish_at: e.target.value })} />
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setContentModalOpen(false)}>إلغاء</Button>
            <Button disabled={!contentForm.title || saveContentMutation.isPending} onClick={() => saveContentMutation.mutate()}>
              حفظ
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Offer Modal */}
      <Dialog open={offerModalOpen} onOpenChange={setOfferModalOpen}>
        <DialogContent dir="rtl" className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{editingOffer ? "تعديل عرض الفرع" : "إضافة عرض محلي جديد"}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div className="space-y-1">
              <label className="text-xs font-semibold">عنوان العرض *</label>
              <Input value={offerForm.title} onChange={(e) => setOfferForm({ ...offerForm, title: e.target.value })} />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-semibold">تفاصيل العرض</label>
              <Input value={offerForm.subtitle} onChange={(e) => setOfferForm({ ...offerForm, subtitle: e.target.value })} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-xs font-semibold">كود الخصم</label>
                <Input dir="ltr" value={offerForm.promo_code} onChange={(e) => setOfferForm({ ...offerForm, promo_code: e.target.value.toUpperCase() })} />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-semibold">نسبة الخصم %</label>
                <Input type="number" value={offerForm.discount_percent} onChange={(e) => setOfferForm({ ...offerForm, discount_percent: e.target.value })} />
              </div>
            </div>
            <div className="flex items-center justify-between pt-2">
              <span className="text-xs font-semibold">تفعيل العرض</span>
              <Switch checked={offerForm.is_active} onCheckedChange={(v) => setOfferForm({ ...offerForm, is_active: v })} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOfferModalOpen(false)}>إلغاء</Button>
            <Button disabled={!offerForm.title || saveOfferMutation.isPending} onClick={() => saveOfferMutation.mutate()}>
              حفظ العرض
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Approve Booking Modal */}
      <Dialog open={Boolean(approveBooking)} onOpenChange={(v) => !v && setApproveBooking(null)}>
        <DialogContent dir="rtl" className="max-w-md">
          <DialogHeader>
            <DialogTitle>اعتماد الحجز وإصدار فاتورة الفرع</DialogTitle>
          </DialogHeader>
          {approveBooking && (
            <div className="space-y-3 py-2 text-xs">
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
                <div>المرجع: <strong className="font-mono">{approveBooking.booking_ref}</strong></div>
                <div>العميل: <strong>{approveBooking.customer_name}</strong></div>
                <div>
                  الإجمالي:{" "}
                  <strong className="font-mono text-emerald-700">
                    {Number(approveBooking.total_amount || 0).toLocaleString("en-US", { maximumFractionDigits: 3 })}{" "}
                    {approveBooking.currency_code || approveBooking.currency || branchCurr}
                  </strong>
                </div>
              </div>

              <div className="space-y-1">
                <label className="font-semibold">الصندوق / الخزينة المستلمة للفرع</label>
                <select
                  value={approveSafeId}
                  onChange={(e) => setApproveSafeId(e.target.value)}
                  className="w-full h-10 rounded-lg border border-slate-300 px-3 text-sm bg-white"
                >
                  {safes.map((s: any) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.currency})
                    </option>
                  ))}
                  {safes.length === 0 && <option value="">سيتم استخدام الصندوق الافتراضي للفرع</option>}
                </select>
              </div>

              <div className="space-y-1">
                <label className="font-semibold">حالة السداد</label>
                <select
                  value={approvePaymentStatus}
                  onChange={(e) => setApprovePaymentStatus(e.target.value as any)}
                  className="w-full h-10 rounded-lg border border-slate-300 px-3 text-sm bg-white"
                >
                  <option value="paid">مدفوع بالكامل (قيد إيراد + صندوق الفرع)</option>
                  <option value="pending">آجل / ذمم عملاء (قيد مديونية)</option>
                </select>
              </div>

              <div className="space-y-1">
                <label className="font-semibold">ملاحظات الاعتماد</label>
                <Input value={approveNotes} onChange={(e) => setApproveNotes(e.target.value)} />
              </div>

              <label className="flex items-center justify-between pt-1">
                <span>إرسال إشعار تأكيد عبر واتساب للعميل</span>
                <Switch checked={approveSendWa} onCheckedChange={setApproveSendWa} />
              </label>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setApproveBooking(null)}>إلغاء</Button>
            <Button disabled={approveBookingMutation.isPending} onClick={() => approveBookingMutation.mutate()} className="bg-emerald-600 hover:bg-emerald-700">
              تأكيد واعتماد الحجز
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Reject Booking Modal */}
      <Dialog open={Boolean(rejectBooking)} onOpenChange={(v) => !v && setRejectBooking(null)}>
        <DialogContent dir="rtl" className="max-w-md">
          <DialogHeader>
            <DialogTitle>رفض الحجز ({rejectBooking?.booking_ref})</DialogTitle>
          </DialogHeader>
          <div className="space-y-2 py-2">
            <label className="text-xs font-semibold">سبب الرفض أو الاعتذار</label>
            <Input value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} placeholder="مثال: نفاد المقاعد أو عدم استكمال البيانات" />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRejectBooking(null)}>إلغاء</Button>
            <Button variant="destructive" disabled={rejectBookingMutation.isPending} onClick={() => rejectBookingMutation.mutate()}>
              تأكيد الرفض
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AdminLayout>
  );
}
