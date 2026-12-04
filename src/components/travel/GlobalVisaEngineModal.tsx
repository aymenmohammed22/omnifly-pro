import React, { useState, useEffect, useMemo } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { useToast } from "@/hooks/use-toast";
import { useAgencyConfig } from "@/hooks/use-agency-config";
import { printA4Html } from "@/lib/printUtils";
import {
  Globe,
  Search,
  CheckCircle2,
  AlertTriangle,
  FileText,
  DollarSign,
  ShieldCheck,
  Clock,
  ExternalLink,
  Printer,
  Sparkles,
  BookOpen,
  Plus,
  RefreshCw,
  Edit2,
  Trash2,
  History,
  Flag,
  ClipboardList,
  Building2,
  Calendar,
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
      throw new Error(err.error || "حدث خطأ في الاتصال");
    }
    return res.json();
  });
}

export interface VisaEnginePrefillPayload {
  country: string;
  country_code: string;
  visa_type: string;
  visa_category_code: string;
  duration_days: number;
  embassy_fees: number;
  office_fees: number;
  extra_services_fees: number;
  cost_price: number;
  selling_price: number;
  agency_commission: number;
  currency: string;
  application_center: string;
  passenger_id?: number | null;
  customer_id?: number | null;
  notes: string;
  checked_docs_count: number;
  total_docs_count: number;
}

interface GlobalVisaEngineModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSelectVisaRuleForTransaction?: (ruleData: VisaEnginePrefillPayload) => void;
}

const EMPTY_RULE_FORM = {
  id: 0,
  country_code: "GB",
  country_name_ar: "المملكة المتحدة (بريطانيا)",
  visa_type: "",
  visa_category_code: "tourism",
  nationality_code: "YE",
  nationality_name_ar: "الجنسية اليمنية",
  residence_country: "ANY",
  requires_visa: 1,
  visa_status_text: "تأشيرة رسمية مطلوبة مسبقاً عبر السفارة أو المركز المعتمد",
  stay_duration_days: 30,
  validity_duration_days: 90,
  entry_type: "سفرة واحدة",
  processing_time_min_days: 5,
  processing_time_max_days: 15,
  processing_time_notes: "",
  biometrics_required: true,
  interview_required: false,
  evisa_available: false,
  evisa_portal_url: "",
  application_center: "VFS Global / السفارة",
  center_website_url: "",
  embassy_official_fee: 100,
  center_fee: 30,
  insurance_fee: 25,
  agency_service_fee: 50,
  fee_currency: "USD",
  source_name: "الموقع الرسمي للسفارة / وزارة الخارجية",
  source_url: "",
  guidance_notes: "",
};

export function GlobalVisaEngineModal({
  open,
  onOpenChange,
  onSelectVisaRuleForTransaction,
}: GlobalVisaEngineModalProps) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const { agencyName, phone: agencyPhone } = useAgencyConfig();

  const [activeTab, setActiveTab] = useState<"checker" | "directory" | "centers_appts" | "new_rule">("checker");

  // Checker Query Form
  const [destCountry, setDestCountry] = useState("GB");
  const [nationality, setNationality] = useState("YE");
  const [residence, setResidence] = useState("ANY");
  const [visaCategory, setVisaCategory] = useState("tourism");
  const [travelPurpose, setTravelPurpose] = useState("سياحة عامة وزيارة معالم");
  const [passengerAge, setPassengerAge] = useState<number>(30);
  const [passportExpiryMonths, setPassportExpiryMonths] = useState<number>(12);
  const [hasWesternVisa, setHasWesternVisa] = useState(false);
  const [selectedPassengerId, setSelectedPassengerId] = useState<number | null>(null);
  const [selectedCustomerId, setSelectedCustomerId] = useState<number | null>(null);

  // Directory filters
  const [dirSearch, setDirSearch] = useState("");
  const [dirCategoryFilter, setDirCategoryFilter] = useState("all");

  // Document checklist selection in Checker
  const [checkedDocs, setCheckedDocs] = useState<Record<number, boolean>>({});

  // Rule Editor & Document Editor state
  const [ruleForm, setRuleForm] = useState<typeof EMPTY_RULE_FORM>({ ...EMPTY_RULE_FORM });
  const [editingRuleDocs, setEditingRuleDocs] = useState<any[]>([]);
  const [editingRuleVersions, setEditingRuleVersions] = useState<any[]>([]);
  const [newDocForm, setNewDocForm] = useState({
    document_name_ar: "",
    document_name_en: "",
    is_mandatory: 1,
    condition_note: "",
    validity_requirement: "ساري المفعول",
    sample_hint: "",
  });

  // Add Country inline drawer
  const [showAddCountry, setShowAddCountry] = useState(false);
  const [countryForm, setCountryForm] = useState({
    code: "",
    name_ar: "",
    name_en: "",
    region: "asia",
    flag_emoji: "🌐",
    has_evisa: true,
    default_currency: "USD",
  });

  // Appointment Form State
  const [apptForm, setApptForm] = useState({
    passenger_name: "",
    country_code: "GB",
    country_name_ar: "المملكة المتحدة (بريطانيا)",
    center_name: "VFS Global",
    appointment_date: new Date().toISOString().slice(0, 10),
    appointment_time: "09:30",
    reference_number: "",
    appointment_type: "biometrics",
    notes: "",
  });

  // Fetch countries
  const { data: countries = [] } = useQuery<any[]>({
    queryKey: ["visa-engine-countries"],
    queryFn: () => fetchWithAuth("/api/travel/visa-engine/countries"),
    enabled: open,
    staleTime: 60000,
  });

  // Fetch categories
  const { data: categories = [] } = useQuery<any[]>({
    queryKey: ["visa-engine-categories"],
    queryFn: () => fetchWithAuth("/api/travel/visa-engine/categories"),
    enabled: open,
    staleTime: 60000,
  });

  // Fetch registered passengers & customers
  const { data: passengers = [] } = useQuery<any[]>({
    queryKey: ["travel-passengers-for-visa-engine"],
    queryFn: () => fetchWithAuth("/api/travel/passengers"),
    enabled: open,
    staleTime: 30000,
  });

  const { data: customers = [] } = useQuery<any[]>({
    queryKey: ["customers-list"],
    queryFn: () => fetchWithAuth("/api/customers"),
    enabled: open,
    staleTime: 30000,
  });

  // Fetch all rules for directory
  const { data: rulesList = [], isLoading: rulesLoading } = useQuery<any[]>({
    queryKey: ["visa-engine-all-rules"],
    queryFn: () => fetchWithAuth("/api/travel/visa-engine/rules"),
    enabled: open,
  });

  // Fetch Application Centers & Appointments
  const { data: appCenters = [] } = useQuery<any[]>({
    queryKey: ["visa-engine-centers"],
    queryFn: () => fetchWithAuth("/api/travel/visa-engine/application-centers"),
    enabled: open,
  });

  const { data: appointmentsList = [] } = useQuery<any[]>({
    queryKey: ["visa-engine-appointments"],
    queryFn: () => fetchWithAuth("/api/travel/visa-engine/appointments"),
    enabled: open && activeTab === "centers_appts",
  });

  const saveApptMutation = useMutation({
    mutationFn: (payload: any) =>
      fetchWithAuth<any>("/api/travel/visa-engine/appointments", {
        method: "POST",
        body: JSON.stringify(payload),
      }),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ["visa-engine-appointments"] });
      setApptForm((f) => ({ ...f, passenger_name: "", reference_number: "", notes: "" }));
      toast({ title: "تم تسجيل الموعد بنجاح 📅", description: res.message });
    },
    onError: (err: any) => {
      toast({ variant: "destructive", title: "خطأ في حفظ الموعد", description: err.message });
    },
  });

  const deleteApptMutation = useMutation({
    mutationFn: (id: number) =>
      fetchWithAuth<any>(`/api/travel/visa-engine/appointments/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["visa-engine-appointments"] });
    },
  });

  const filteredDirectoryRules = useMemo(() => {
    const q = dirSearch.trim().toLowerCase();
    return rulesList.filter((r: any) => {
      if (dirCategoryFilter !== "all" && r.visa_category_code !== dirCategoryFilter) return false;
      if (!q) return true;
      return (
        String(r.country_name_ar || "").toLowerCase().includes(q) ||
        String(r.country_code || "").toLowerCase().includes(q) ||
        String(r.visa_type || "").toLowerCase().includes(q) ||
        String(r.nationality_name_ar || "").toLowerCase().includes(q) ||
        String(r.application_center || "").toLowerCase().includes(q)
      );
    });
  }, [rulesList, dirSearch, dirCategoryFilter]);

  // Check Eligibility Mutation
  const checkMutation = useMutation({
    mutationFn: (payload: any) =>
      fetchWithAuth<any>("/api/travel/visa-engine/check-eligibility", {
        method: "POST",
        body: JSON.stringify(payload),
      }),
    onSuccess: (data) => {
      const initial: Record<number, boolean> = {};
      if (Array.isArray(data.documents)) {
        data.documents.forEach((d: any) => {
          initial[d.id] = false;
        });
      }
      setCheckedDocs(initial);
    },
    onError: (err: any) => {
      toast({
        variant: "destructive",
        title: "خطأ في فحص الأهلية",
        description: err.message,
      });
    },
  });

  useEffect(() => {
    if (open && activeTab === "checker") {
      checkMutation.mutate({
        destination_country: destCountry,
        passenger_nationality: nationality,
        residence_country: residence,
        visa_category: visaCategory,
        travel_purpose: travelPurpose,
        passenger_age: passengerAge,
        passport_expiry_months: passportExpiryMonths,
        has_valid_us_uk_schengen_visa: hasWesternVisa,
      });
    }
  }, [open, destCountry, nationality, residence, visaCategory, hasWesternVisa]);

  const handleRunCheck = () => {
    checkMutation.mutate({
      destination_country: destCountry,
      passenger_nationality: nationality,
      residence_country: residence,
      visa_category: visaCategory,
      travel_purpose: travelPurpose,
      passenger_age: passengerAge,
      passport_expiry_months: passportExpiryMonths,
      has_valid_us_uk_schengen_visa: hasWesternVisa,
    });
  };

  const handleSelectPassenger = (paxId: string) => {
    if (!paxId) {
      setSelectedPassengerId(null);
      return;
    }
    const pax = passengers.find((p: any) => String(p.id) === paxId);
    if (pax) {
      setSelectedPassengerId(pax.id);
      if (pax.customer_id && !selectedCustomerId) {
        setSelectedCustomerId(Number(pax.customer_id));
      }
      if (pax.nationality) {
        if (pax.nationality.includes("يمن") || pax.nationality.toUpperCase().includes("YE")) setNationality("YE");
        else if (pax.nationality.includes("سعود") || pax.nationality.toUpperCase().includes("SA")) setNationality("SA");
        else if (pax.nationality.includes("مصر") || pax.nationality.toUpperCase().includes("EG")) setNationality("EG");
        else if (pax.nationality.includes("سور") || pax.nationality.toUpperCase().includes("SY")) setNationality("SY");
        else if (pax.nationality.includes("أردن") || pax.nationality.toUpperCase().includes("JO")) setNationality("JO");
      }
      if (pax.birth_date) {
        const birthYear = new Date(pax.birth_date).getFullYear();
        if (!isNaN(birthYear)) {
          setPassengerAge(Math.max(1, new Date().getFullYear() - birthYear));
        }
      }
      const expDateStr = pax.passport_expiry || pax.passport_expiry_date;
      if (expDateStr) {
        const exp = new Date(expDateStr).getTime();
        if (!isNaN(exp)) {
          const diffMonths = Math.round((exp - Date.now()) / (1000 * 60 * 60 * 24 * 30));
          setPassportExpiryMonths(Math.max(1, diffMonths));
        }
      }
    }
  };

  // Load single rule for editing
  const loadRuleIntoEditor = async (ruleId: number) => {
    try {
      const detail = await fetchWithAuth<any>(`/api/travel/visa-engine/rules/${ruleId}`);
      setRuleForm({
        id: detail.id,
        country_code: detail.country_code || "GB",
        country_name_ar: detail.country_name_ar || "",
        visa_type: detail.visa_type || "",
        visa_category_code: detail.visa_category_code || "tourism",
        nationality_code: detail.nationality_code || "ALL",
        nationality_name_ar: detail.nationality_name_ar || "كافة الجنسيات",
        residence_country: detail.residence_country || "ANY",
        requires_visa: Number(detail.requires_visa ?? 1),
        visa_status_text: detail.visa_status_text || "",
        stay_duration_days: Number(detail.stay_duration_days || 30),
        validity_duration_days: Number(detail.validity_duration_days || 90),
        entry_type: detail.entry_type || "سفرة واحدة",
        processing_time_min_days: Number(detail.processing_time_min_days || 5),
        processing_time_max_days: Number(detail.processing_time_max_days || 15),
        processing_time_notes: detail.processing_time_notes || "",
        biometrics_required: Boolean(detail.biometrics_required),
        interview_required: Boolean(detail.interview_required),
        evisa_available: Boolean(detail.evisa_available),
        evisa_portal_url: detail.evisa_portal_url || "",
        application_center: detail.application_center || "",
        center_website_url: detail.center_website_url || "",
        embassy_official_fee: Number(detail.embassy_official_fee || 0),
        center_fee: Number(detail.center_fee || 0),
        insurance_fee: Number(detail.insurance_fee || 0),
        agency_service_fee: Number(detail.agency_service_fee || 0),
        fee_currency: detail.fee_currency || "USD",
        source_name: detail.source_name || "",
        source_url: detail.source_url || "",
        guidance_notes: detail.guidance_notes || "",
      });
      setEditingRuleDocs(detail.documents || []);
      setEditingRuleVersions(detail.versions || []);
      setActiveTab("new_rule");
    } catch (err: any) {
      toast({ variant: "destructive", title: "تعذر تحميل القاعدة", description: err.message });
    }
  };

  // Save Rule Mutation
  const saveRuleMutation = useMutation({
    mutationFn: (payload: any) =>
      fetchWithAuth<any>("/api/travel/visa-engine/rules", {
        method: "POST",
        body: JSON.stringify(payload),
      }),
    onSuccess: async (res) => {
      qc.invalidateQueries({ queryKey: ["visa-engine-all-rules"] });
      toast({
        title: "تم حفظ القاعدة القنصلية بنجاح ✅",
        description: res.message,
      });
      if (res.id) {
        await loadRuleIntoEditor(Number(res.id));
      }
    },
    onError: (err: any) => {
      toast({ variant: "destructive", title: "خطأ في حفظ القاعدة", description: err.message });
    },
  });

  // Delete Rule Mutation
  const deleteRuleMutation = useMutation({
    mutationFn: (id: number) =>
      fetchWithAuth<any>(`/api/travel/visa-engine/rules/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["visa-engine-all-rules"] });
      toast({ title: "تم حذف القاعدة القنصلية" });
    },
  });

  // Add Country Mutation
  const saveCountryMutation = useMutation({
    mutationFn: (payload: any) =>
      fetchWithAuth<any>("/api/travel/visa-engine/countries", {
        method: "POST",
        body: JSON.stringify(payload),
      }),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ["visa-engine-countries"] });
      setShowAddCountry(false);
      if (res.country) {
        setRuleForm((f) => ({
          ...f,
          country_code: res.country.code,
          country_name_ar: res.country.name_ar,
          fee_currency: res.country.default_currency || "USD",
        }));
      }
      setCountryForm({ code: "", name_ar: "", name_en: "", region: "asia", flag_emoji: "🌐", has_evisa: true, default_currency: "USD" });
      toast({ title: "تمت إضافة الدولة بنجاح 🌍", description: res.message });
    },
    onError: (err: any) => {
      toast({ variant: "destructive", title: "خطأ في حفظ الدولة", description: err.message });
    },
  });

  // Add Document to Rule Mutation
  const addRuleDocMutation = useMutation({
    mutationFn: ({ ruleId, doc }: { ruleId: number; doc: any }) =>
      fetchWithAuth<any>(`/api/travel/visa-engine/rules/${ruleId}/documents`, {
        method: "POST",
        body: JSON.stringify(doc),
      }),
    onSuccess: async () => {
      setNewDocForm({
        document_name_ar: "",
        document_name_en: "",
        is_mandatory: 1,
        condition_note: "",
        validity_requirement: "ساري المفعول",
        sample_hint: "",
      });
      if (ruleForm.id > 0) {
        await loadRuleIntoEditor(ruleForm.id);
      }
      qc.invalidateQueries({ queryKey: ["visa-engine-all-rules"] });
      toast({ title: "تمت إضافة المستند إلى القائمة المشروطة ✅" });
    },
    onError: (err: any) => {
      toast({ variant: "destructive", title: "خطأ في إضافة المستند", description: err.message });
    },
  });

  const deleteRuleDocMutation = useMutation({
    mutationFn: ({ ruleId, docId }: { ruleId: number; docId: number }) =>
      fetchWithAuth<any>(`/api/travel/visa-engine/rules/${ruleId}/documents/${docId}`, {
        method: "DELETE",
      }),
    onSuccess: async () => {
      if (ruleForm.id > 0) {
        await loadRuleIntoEditor(ruleForm.id);
      }
      qc.invalidateQueries({ queryKey: ["visa-engine-all-rules"] });
    },
  });

  // Direct create transaction
  const createTxMutation = useMutation({
    mutationFn: (payload: any) =>
      fetchWithAuth<any>("/api/travel/visa-engine/create-transaction", {
        method: "POST",
        body: JSON.stringify(payload),
      }),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ["travel-visas"] });
      toast({
        title: "تم فتح معاملة التأشيرة وربطها محاسبياً بنجاح! 🚀✅",
        description: `رقم المعاملة: ${res.transaction?.visa_number} | سند: ${res.transaction?.service_voucher_no}`,
      });
      onOpenChange(false);
    },
    onError: (err: any) => {
      toast({
        variant: "destructive",
        title: "خطأ في إنشاء المعاملة",
        description: err.message,
      });
    },
  });

  const checkResult = checkMutation.data;
  const isChecking = checkMutation.isPending;

  // Print Checklist using printA4Html (no window.open blocker)
  const handlePrintChecklist = () => {
    if (!checkResult) return;

    const docItems = (checkResult.documents || [])
      .map(
        (doc: any) => `
        <tr style="border-bottom: 1px solid #e2e8f0;">
          <td style="padding: 10px; font-weight: bold; width: 40px; text-align: center;">${checkedDocs[doc.id] ? "[ ✓ ]" : "[   ]"}</td>
          <td style="padding: 10px;">
            <strong>${doc.name}</strong>
            ${doc.name_en ? `<div style="font-size: 11px; color: #64748b;">${doc.name_en}</div>` : ""}
            ${doc.condition_note ? `<div style="font-size: 11px; color: #475569; margin-top: 3px;">📌 ${doc.condition_note}</div>` : ""}
          </td>
          <td style="padding: 10px; text-align: center;">
            <span style="font-size: 11px; padding: 3px 8px; border-radius: 6px; font-weight: bold; ${
              doc.is_mandatory === 1 ? "background: #fee2e2; color: #991b1b;" : doc.is_mandatory === 2 ? "background: #fef3c7; color: #92400e;" : "background: #f1f5f9; color: #475569;"
            }">
              ${doc.type_label}
            </span>
          </td>
          <td style="padding: 10px; font-size: 11px; color: #64748b;">
            ${doc.validity_requirement || "ساري المفعول"}
          </td>
        </tr>
      `
      )
      .join("");

    const html = `
      <!DOCTYPE html>
      <html lang="ar" dir="rtl">
      <head>
        <meta charset="utf-8">
        <title>كشف متطلبات التأشيرة - ${checkResult.rule.country_name_ar}</title>
        <style>
          body { font-family: 'Cairo', Tahoma, sans-serif; padding: 25px; color: #0f172a; margin: 0; }
          .header { text-align: center; border-bottom: 2px solid #0f172a; padding-bottom: 15px; margin-bottom: 20px; }
          table { width: 100%; border-collapse: collapse; margin-top: 15px; font-size: 12px; }
          th { background: #f8fafc; padding: 10px; border-bottom: 2px solid #cbd5e1; text-align: right; }
          .summary-box { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 12px; padding: 15px; margin-bottom: 20px; display: grid; grid-template-columns: 1fr 1fr; gap: 10px; font-size: 12px; }
          .footer { margin-top: 30px; font-size: 11px; color: #64748b; border-top: 1px dashed #cbd5e1; padding-top: 15px; }
        </style>
      </head>
      <body>
        <div class="header">
          <h2 style="margin: 0 0 5px 0;">${agencyName}</h2>
          <h3 style="margin: 0; color: #2563eb;">كشف متطلبات وإجراءات التأشيرة الرسمية (Visa Requirements Checklist)</h3>
          <p style="margin: 5px 0 0 0; font-size: 12px; color: #64748b;">تاريخ الاستخراج: ${new Date().toLocaleDateString("ar-SA")}</p>
        </div>

        <div class="summary-box">
          <div><strong>الدولة المستهدفة:</strong> ${checkResult.rule.country_name_ar} ${checkResult.rule.flag_emoji || ""}</div>
          <div><strong>نوع التأشيرة:</strong> ${checkResult.rule.visa_type}</div>
          <div><strong>حالة التأشيرة:</strong> ${checkResult.eligibility.status_badge_ar}</div>
          <div><strong>مركز التقديم:</strong> ${checkResult.rule.application_center}</div>
          <div><strong>المدة المنشورة للمعالجة:</strong> ${checkResult.processing.published_timeline}</div>
          <div><strong>إجمالي الرسوم التقديرية:</strong> ${checkResult.fees.suggested_selling_price} ${checkResult.fees.currency}</div>
        </div>

        <h4 style="margin: 0 0 10px 0; border-right: 4px solid #2563eb; padding-right: 8px;">قائمة المستندات والوثائق المطلوبة للملف القنصلي:</h4>
        <table>
          <thead>
            <tr>
              <th style="width: 45px; text-align: center;">اكتمال</th>
              <th>المستند المطلوب</th>
              <th style="text-align: center; width: 150px;">النوع</th>
              <th>شروط الصلاحية والملاحظات</th>
            </tr>
          </thead>
          <tbody>
            ${docItems}
          </tbody>
        </table>

        <div class="footer">
          <p><strong>تنبيه إرشادي:</strong> ${checkResult.source_verification.disclaimer}</p>
          <p>المصدر المعتمد: ${checkResult.source_verification.source_name} | تاريخ التحقق: ${checkResult.source_verification.verified_at}</p>
          ${agencyPhone ? `<p>لأي استفسار يرجى التواصل على الرقم: ${agencyPhone}</p>` : ""}
        </div>
      </body>
      </html>
    `;
    printA4Html(html, `كشف-متطلبات-${checkResult.rule.country_code}`);
  };

  const handleTransferToFullForm = () => {
    if (!checkResult || !onSelectVisaRuleForTransaction) return;
    const checkedCount = Object.values(checkedDocs).filter(Boolean).length;
    const totalCount = checkResult.documents?.length || 0;
    onSelectVisaRuleForTransaction({
      country: checkResult.rule.country_name_ar,
      country_code: checkResult.rule.country_code,
      visa_type: checkResult.rule.visa_type,
      visa_category_code: checkResult.rule.visa_category_code || visaCategory,
      duration_days: Number(checkResult.rule.stay_duration_days || 30),
      embassy_fees: Number(checkResult.fees.embassy_official_fee || 0),
      office_fees: Number(checkResult.fees.center_fee || 0),
      extra_services_fees: Number(checkResult.fees.insurance_fee || 0),
      cost_price: Number(checkResult.fees.total_cost_price || 0),
      selling_price: Number(checkResult.fees.suggested_selling_price || 0),
      agency_commission: Number(checkResult.fees.agency_service_fee || 0),
      currency: checkResult.fees.currency === "SAR" ? "SAR" : "USD",
      application_center: checkResult.rule.application_center || "",
      passenger_id: selectedPassengerId,
      customer_id: selectedCustomerId,
      notes: `تم تعبئة المعاملة عبر محرك التأشيرات العالمي (${checkResult.rule.country_name_ar} - ${checkResult.rule.visa_type}) | جاهزية المستندات: ${checkedCount}/${totalCount} | مركز التقديم: ${checkResult.rule.application_center}`,
      checked_docs_count: checkedCount,
      total_docs_count: totalCount,
    });
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-5xl max-h-[92vh] overflow-y-auto p-0 rounded-3xl" dir="rtl">
        {/* Top Header Banner */}
        <div className="bg-gradient-to-r from-slate-950 via-slate-900 to-indigo-950 text-white p-6 sticky top-0 z-20 border-b border-slate-800 shadow-md">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="p-3 rounded-2xl bg-indigo-500/20 text-indigo-400 border border-indigo-500/30">
                <Globe className="w-6 h-6" />
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <DialogTitle className="text-lg font-black text-white">
                    محرك إدارة التأشيرات العالمي (Global Visa Engine)
                  </DialogTitle>
                  <Badge className="bg-indigo-600 text-white text-[10px] font-bold">
                    v1.1.0 Pro
                  </Badge>
                </div>
                <DialogDescription className="text-xs text-slate-300 mt-1">
                  محرك ذكي ديناميكي لمتطلبات وإجراءات التأشيرات حسب الدولة والجنسية والإقامة مع تفصيل الرسوم والمستندات والربط المالي
                </DialogDescription>
              </div>
            </div>

            {/* Navigation Tabs Header */}
            <div className="flex flex-wrap items-center gap-1.5 bg-slate-900/80 p-1.5 rounded-2xl border border-slate-800">
              <button
                type="button"
                onClick={() => setActiveTab("checker")}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 ${
                  activeTab === "checker"
                    ? "bg-indigo-600 text-white shadow-sm font-black"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>فحص الأهلية الذكي</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab("directory")}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 ${
                  activeTab === "directory"
                    ? "bg-indigo-600 text-white shadow-sm font-black"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                <BookOpen className="w-3.5 h-3.5" />
                <span>دليل الدول والقواعد ({rulesList.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab("centers_appts")}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 ${
                  activeTab === "centers_appts"
                    ? "bg-indigo-600 text-white shadow-sm font-black"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                <Calendar className="w-3.5 h-3.5" />
                <span>المراكز والمواعيد</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setRuleForm({ ...EMPTY_RULE_FORM });
                  setEditingRuleDocs([]);
                  setEditingRuleVersions([]);
                  setActiveTab("new_rule");
                }}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 ${
                  activeTab === "new_rule"
                    ? "bg-emerald-600 text-white shadow-sm font-black"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                <Plus className="w-3.5 h-3.5" />
                <span>إدارة وإضافة قواعد</span>
              </button>
            </div>
          </div>
        </div>

        <div className="p-6 space-y-6">
          {/* ══════════════════════════════════════════════════════════════════ */}
          {/* TAB 1: SMART CHECKER */}
          {/* ══════════════════════════════════════════════════════════════════ */}
          {activeTab === "checker" && (
            <div className="space-y-6">
              {/* Step 1: Query Input Form */}
              <div className="bg-slate-50 border border-slate-200 rounded-3xl p-5 shadow-xs space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-200 pb-3">
                  <div className="flex items-center gap-2">
                    <span className="w-6 h-6 rounded-full bg-indigo-600 text-white text-xs font-black flex items-center justify-center">
                      1
                    </span>
                    <h3 className="text-sm font-black text-slate-900">
                      بيانات المسافر والوجهة المطلوبة للفحص الفوري
                    </h3>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {customers.length > 0 && (
                      <select
                        value={selectedCustomerId || ""}
                        onChange={(e) => setSelectedCustomerId(e.target.value ? Number(e.target.value) : null)}
                        className="bg-white border border-slate-300 rounded-xl px-2.5 py-1 text-xs text-slate-800 font-bold focus:outline-none focus:border-indigo-500"
                      >
                        <option value="">-- ربط بعميل / جهة (اختياري) --</option>
                        {customers.map((c: any) => (
                          <option key={`cust-${c.id}`} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    )}

                    {passengers.length > 0 && (
                      <select
                        value={selectedPassengerId || ""}
                        onChange={(e) => handleSelectPassenger(e.target.value)}
                        className="bg-white border border-slate-300 rounded-xl px-2.5 py-1 text-xs text-slate-800 font-bold focus:outline-none focus:border-indigo-500"
                      >
                        <option value="">-- سحب مسافر مسجل --</option>
                        {passengers.map((p: any) => (
                          <option key={`pax-${p.id}`} value={p.id}>
                            {p.name_ar || p.name_en} ({p.passport_number || "بدون جواز"})
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
                  {/* Destination Country */}
                  <div className="space-y-1.5">
                    <label className="font-bold text-slate-700 block">دولة الوجهة المطلوبة 🌍</label>
                    <select
                      value={destCountry}
                      onChange={(e) => setDestCountry(e.target.value)}
                      className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 font-bold text-slate-800 focus:outline-none focus:border-indigo-500 shadow-xs"
                    >
                      {countries.map((c: any) => (
                        <option key={`dest-${c.code}`} value={c.code}>
                          {c.flag_emoji || "🌐"} {c.name_ar} ({c.name_en})
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Passenger Nationality */}
                  <div className="space-y-1.5">
                    <label className="font-bold text-slate-700 block">جنسية المسافر 🛂</label>
                    <select
                      value={nationality}
                      onChange={(e) => setNationality(e.target.value)}
                      className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 font-bold text-slate-800 focus:outline-none focus:border-indigo-500 shadow-xs"
                    >
                      <option value="YE">🇾🇪 يمني (Yemeni)</option>
                      <option value="SA">🇸🇦 سعودي (Saudi)</option>
                      <option value="EG">🇪🇬 مصري (Egyptian)</option>
                      <option value="SY">🇸🇾 سوري (Syrian)</option>
                      <option value="JO">🇯🇴 أردني (Jordanian)</option>
                      <option value="SD">🇸🇩 سوداني (Sudanese)</option>
                      <option value="ALL">🌐 كافة الجنسيات الأخرى (All)</option>
                    </select>
                  </div>

                  {/* Residence Country */}
                  <div className="space-y-1.5">
                    <label className="font-bold text-slate-700 block">بلد الإقامة الحالية 📍</label>
                    <select
                      value={residence}
                      onChange={(e) => setResidence(e.target.value)}
                      className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 font-bold text-slate-800 focus:outline-none focus:border-indigo-500 shadow-xs"
                    >
                      <option value="ANY">أي دولة / بلد الجنسية نفسه</option>
                      <option value="SA">🇸🇦 مقيم في المملكة العربية السعودية</option>
                      <option value="GCC">🇦🇪🇶🇦🇴🇲 مقيم في إحدى دول الخليج (GCC)</option>
                      <option value="YE">🇾🇪 مقيم داخل اليمن</option>
                      <option value="EG">🇪🇬 مقيم في مصر</option>
                    </select>
                  </div>

                  {/* Visa Category */}
                  <div className="space-y-1.5">
                    <label className="font-bold text-slate-700 block">نوع وغرض التأشيرة 🎯</label>
                    <select
                      value={visaCategory}
                      onChange={(e) => setVisaCategory(e.target.value)}
                      className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 font-bold text-slate-800 focus:outline-none focus:border-indigo-500 shadow-xs"
                    >
                      {(categories.length > 0
                        ? categories
                        : [
                            { code: "tourism", name_ar: "تأشيرة سياحية" },
                            { code: "business", name_ar: "تأشيرة أعمال وتجارية" },
                            { code: "family", name_ar: "زيارة عائلية وشخصية" },
                            { code: "study", name_ar: "تأشيرة دراسة وقبول جامعي" },
                            { code: "medical", name_ar: "تأشيرة علاج واستشفاء" },
                            { code: "work", name_ar: "تأشيرة عمل واستقدام" },
                            { code: "umrah_hajj", name_ar: "تأشيرة عمرة وحج" },
                            { code: "transit", name_ar: "تأشيرة عبور وترانزيت" },
                          ]
                      ).map((cat: any) => (
                        <option key={`cat-${cat.code}`} value={cat.code}>
                          {cat.name_ar} ({cat.name_en || cat.code})
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Age */}
                  <div className="space-y-1.5">
                    <label className="font-bold text-slate-700 block">عمر المتقدم (سنة) 🎂</label>
                    <Input
                      type="number"
                      value={passengerAge}
                      onChange={(e) => setPassengerAge(Number(e.target.value))}
                      className="rounded-xl font-bold bg-white"
                      min={0}
                      max={120}
                    />
                  </div>

                  {/* Passport Expiry */}
                  <div className="space-y-1.5">
                    <label className="font-bold text-slate-700 block">صلاحية الجواز المتبقية (شهر) ⏳</label>
                    <Input
                      type="number"
                      value={passportExpiryMonths}
                      onChange={(e) => setPassportExpiryMonths(Number(e.target.value))}
                      className="rounded-xl font-bold bg-white"
                      min={1}
                      max={120}
                    />
                  </div>

                  {/* Special Qualification Checkbox */}
                  <div className="lg:col-span-2 flex items-center gap-2 pt-5">
                    <label className="flex items-center gap-2 cursor-pointer text-xs font-bold text-indigo-950 bg-indigo-50 border border-indigo-200 px-3 py-2 rounded-xl w-full">
                      <input
                        type="checkbox"
                        checked={hasWesternVisa}
                        onChange={(e) => setHasWesternVisa(e.target.checked)}
                        className="rounded text-indigo-600 focus:ring-indigo-500 w-4 h-4"
                      />
                      <span>المسافر يحمل تأشيرة سارية للولايات المتحدة 🇺🇸، أو بريطانيا 🇬🇧، أو دول الشنغن 🇪🇺</span>
                    </label>
                  </div>
                </div>

                <div className="flex justify-end pt-2">
                  <Button
                    onClick={handleRunCheck}
                    disabled={isChecking}
                    className="bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs gap-1.5 rounded-xl shadow-md shadow-indigo-600/20"
                  >
                    <RefreshCw className={`w-4 h-4 ${isChecking ? "animate-spin" : ""}`} />
                    <span>فحص الأهلية والمتطلبات الموثقة الآن 🔍</span>
                  </Button>
                </div>
              </div>

              {/* Step 2: Evaluation Results Display */}
              {checkResult && (
                <div className="space-y-6 animate-in fade-in duration-300">
                  {/* Top Result Banner */}
                  <div className="bg-white border-2 border-indigo-200 rounded-3xl p-6 shadow-md space-y-4">
                    <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                      <div>
                        <div className="flex items-center gap-2 mb-1">
                          <span className="text-2xl">{checkResult.rule.flag_emoji || "🌐"}</span>
                          <h2 className="text-base font-black text-slate-900">
                            {checkResult.rule.country_name_ar} — {checkResult.rule.visa_type}
                          </h2>
                        </div>
                        <p className="text-xs text-slate-600 leading-relaxed max-w-3xl">
                          {checkResult.eligibility.recommendation}
                        </p>
                        {checkResult.rule.guidance_notes && (
                          <p className="text-[11px] text-indigo-800 bg-indigo-50 border border-indigo-100 rounded-xl px-3 py-2 mt-2 max-w-3xl">
                            💡 <strong>توجيه قنصلي:</strong> {checkResult.rule.guidance_notes}
                          </p>
                        )}
                      </div>

                      <div className="shrink-0 flex flex-col items-end gap-1.5">
                        <Badge className="text-xs font-black px-3.5 py-1.5 shadow-xs bg-slate-900 text-white">
                          {checkResult.eligibility.status_badge_ar}
                        </Badge>
                        <span className="text-[11px] font-bold text-slate-500">
                          مركز التقديم: <strong className="text-indigo-600">{checkResult.rule.application_center}</strong>
                        </span>
                        {checkResult.rule.evisa_portal_url && (
                          <a
                            href={checkResult.rule.evisa_portal_url}
                            target="_blank"
                            rel="noreferrer"
                            className="text-[11px] font-bold text-indigo-600 hover:underline flex items-center gap-1"
                          >
                            <ExternalLink className="w-3 h-3" /> بوابة التقديم الرسمية
                          </a>
                        )}
                      </div>
                    </div>

                    {/* Alerts & Exemptions */}
                    {checkResult.alerts?.length > 0 && (
                      <div className="space-y-1 pt-1">
                        {checkResult.alerts.map((alert: string, idx: number) => (
                          <div
                            key={`alert-${idx}`}
                            className="bg-amber-50 border border-amber-300 text-amber-900 p-2.5 rounded-xl text-xs font-bold flex items-center gap-2"
                          >
                            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                            <span>{alert}</span>
                          </div>
                        ))}
                      </div>
                    )}

                    {checkResult.exemptions_applied?.length > 0 && (
                      <div className="space-y-1">
                        {checkResult.exemptions_applied.map((ex: string, idx: number) => (
                          <div
                            key={`ex-${idx}`}
                            className="bg-emerald-50 border border-emerald-300 text-emerald-900 p-2 rounded-xl text-xs font-bold flex items-center gap-2"
                          >
                            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                            <span>{ex}</span>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Quick Specs Grid */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 text-xs">
                      <div className="bg-slate-50 p-3 rounded-2xl border border-slate-200">
                        <span className="text-slate-500 block text-[11px] font-medium mb-1">المدة المنشورة للمعالجة:</span>
                        <span className="font-bold text-slate-800 flex items-center gap-1">
                          <Clock className="w-3.5 h-3.5 text-indigo-500" />
                          <span>{checkResult.processing.published_timeline}</span>
                        </span>
                      </div>

                      <div className="bg-slate-50 p-3 rounded-2xl border border-slate-200">
                        <span className="text-slate-500 block text-[11px] font-medium mb-1">مدة الإقامة والصلاحية:</span>
                        <span className="font-bold text-slate-800">
                          {checkResult.rule.stay_duration_days} يوماً ({checkResult.rule.entry_type})
                        </span>
                      </div>

                      <div className="bg-slate-50 p-3 rounded-2xl border border-slate-200">
                        <span className="text-slate-500 block text-[11px] font-medium mb-1">البصمة والمقابلة:</span>
                        <span className="font-bold text-slate-800">
                          {checkResult.rule.biometrics_required ? "بصمة بيومترية مطلوبة 🖐️" : "بدون بصمة ✅"}
                          {checkResult.rule.interview_required ? " + مقابلة شخصية 👥" : ""}
                        </span>
                      </div>

                      <div className="bg-slate-50 p-3 rounded-2xl border border-slate-200">
                        <span className="text-slate-500 block text-[11px] font-medium mb-1">التقديم الإلكتروني:</span>
                        <span className="font-bold text-slate-800">
                          {checkResult.rule.evisa_available ? (
                            <span className="text-emerald-700 font-bold">بوابة إلكترونية متوفرة 🚀</span>
                          ) : (
                            <span className="text-slate-700">تقديم ورقي / مركزي</span>
                          )}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Financial Breakdown Card */}
                  <div className="bg-gradient-to-r from-slate-900 to-indigo-950 text-white rounded-3xl p-6 shadow-xl space-y-4">
                    <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                      <div className="flex items-center gap-2">
                        <DollarSign className="w-5 h-5 text-emerald-400" />
                        <h3 className="text-sm font-black text-white">
                          فصل وتفصيل الرسوم والتكاليف المعتمدة (Financial Breakdown)
                        </h3>
                      </div>
                      <Badge className="bg-emerald-500 text-slate-950 font-black text-xs">
                        العملة المعتمدة: {checkResult.fees.currency}
                      </Badge>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
                      <div className="bg-slate-950/60 p-3 rounded-2xl border border-slate-800">
                        <span className="text-slate-400 block text-[11px] mb-1">رسوم السفارة الرسمية:</span>
                        <span className="text-sm font-bold text-white">
                          {checkResult.fees.embassy_official_fee} {checkResult.fees.currency}
                        </span>
                      </div>

                      <div className="bg-slate-950/60 p-3 rounded-2xl border border-slate-800">
                        <span className="text-slate-400 block text-[11px] mb-1">رسوم مركز التأشيرة:</span>
                        <span className="text-sm font-bold text-white">
                          {checkResult.fees.center_fee} {checkResult.fees.currency}
                        </span>
                      </div>

                      <div className="bg-slate-950/60 p-3 rounded-2xl border border-slate-800">
                        <span className="text-slate-400 block text-[11px] mb-1">رسوم التأمين الطبي:</span>
                        <span className="text-sm font-bold text-white">
                          {checkResult.fees.insurance_fee} {checkResult.fees.currency}
                        </span>
                      </div>

                      <div className="bg-slate-950/60 p-3 rounded-2xl border border-slate-800">
                        <span className="text-slate-400 block text-[11px] mb-1">إجمالي التكلفة للمورد:</span>
                        <span className="text-sm font-black text-amber-400">
                          {checkResult.fees.total_cost_price} {checkResult.fees.currency}
                        </span>
                      </div>

                      <div className="bg-slate-950/60 p-3 rounded-2xl border border-slate-800">
                        <span className="text-slate-400 block text-[11px] mb-1">أتعاب وخدمات الوكالة:</span>
                        <span className="text-sm font-black text-emerald-400">
                          +{checkResult.fees.agency_service_fee} {checkResult.fees.currency}
                        </span>
                      </div>

                      <div className="bg-emerald-950/80 p-3 rounded-2xl border border-emerald-500/40">
                        <span className="text-emerald-300 block text-[11px] font-bold mb-1">سعر البيع للعميل:</span>
                        <span className="text-base font-black text-emerald-400">
                          {checkResult.fees.suggested_selling_price} {checkResult.fees.currency}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Smart Checklist of Documents */}
                  <div className="bg-white border border-slate-200 rounded-3xl p-6 shadow-sm space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-3">
                      <div>
                        <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
                          <FileText className="w-5 h-5 text-indigo-600" />
                          <span>قائمة المستندات والوثائق المشروطة للملف القنصلي ({checkResult.documents?.length || 0})</span>
                        </h3>
                        <p className="text-xs text-slate-500 mt-0.5">
                          تحديد المستندات الإلزامية والاختيارية وشروط كل وثيقة وصلاحيتها
                        </p>
                      </div>

                      <div className="flex items-center gap-2">
                        {checkResult.rule.id > 0 && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => loadRuleIntoEditor(checkResult.rule.id)}
                            className="text-xs font-bold gap-1 rounded-xl border-indigo-200 text-indigo-700 hover:bg-indigo-50"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                            <span>تعديل هذه القاعدة</span>
                          </Button>
                        )}
                        <Button
                          onClick={handlePrintChecklist}
                          size="sm"
                          variant="outline"
                          className="text-xs font-bold gap-1.5 rounded-xl border-slate-300 hover:bg-slate-100"
                        >
                          <Printer className="w-3.5 h-3.5 text-slate-700" />
                          <span>طباعة الكشف للعميل 🖨️</span>
                        </Button>
                      </div>
                    </div>

                    <div className="divide-y divide-slate-100 border border-slate-100 rounded-2xl overflow-hidden">
                      {checkResult.documents?.map((doc: any) => {
                        const isChecked = checkedDocs[doc.id] || false;
                        return (
                          <div
                            key={`doc-${doc.id}`}
                            className={`p-3.5 flex items-start gap-3 transition-colors ${
                              isChecked ? "bg-emerald-50/60" : "bg-white hover:bg-slate-50"
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={(e) =>
                                setCheckedDocs((prev) => ({ ...prev, [doc.id]: e.target.checked }))
                              }
                              className="mt-1 rounded text-indigo-600 focus:ring-indigo-500 w-4 h-4 cursor-pointer"
                            />
                            <div className="flex-1 space-y-1">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className={`text-xs font-black ${isChecked ? "text-emerald-950 line-through" : "text-slate-900"}`}>
                                  {doc.name}
                                </span>
                                <span
                                  className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${
                                    doc.is_mandatory === 1
                                      ? "bg-rose-100 text-rose-800 border border-rose-200"
                                      : doc.is_mandatory === 2
                                        ? "bg-amber-100 text-amber-800 border border-amber-200"
                                        : "bg-slate-100 text-slate-700 border border-slate-200"
                                  }`}
                                >
                                  {doc.type_label}
                                </span>
                              </div>
                              {doc.name_en && (
                                <p className="text-[11px] text-slate-400 font-mono">{doc.name_en}</p>
                              )}
                              {doc.condition_note && (
                                <p className="text-[11px] text-slate-600 leading-relaxed font-medium">
                                  📌 الشروط: {doc.condition_note}
                                </p>
                              )}
                              {doc.validity_requirement && (
                                <p className="text-[11px] text-slate-500">
                                  ⏳ الصلاحية المطلوبة: {doc.validity_requirement}
                                </p>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Standard Workflow Steps */}
                  {Array.isArray(checkResult.workflow_steps) && checkResult.workflow_steps.length > 0 && (
                    <div className="bg-white border border-slate-200 rounded-3xl p-5 shadow-xs space-y-3">
                      <h4 className="text-sm font-black text-slate-900 flex items-center gap-2">
                        <Building2 className="w-4 h-4 text-indigo-600" />
                        <span>مراحل المعالجة القياسية المعتمدة لهذه التأشيرة ({checkResult.workflow_steps.length} خطوات)</span>
                      </h4>
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 text-xs">
                        {checkResult.workflow_steps.map((step: any) => (
                          <div key={`wf-${step.step_order}`} className="bg-slate-50 border border-slate-200 rounded-2xl p-3 space-y-1">
                            <div className="flex items-center justify-between">
                              <span className="w-5 h-5 rounded-full bg-indigo-600 text-white text-[10px] font-black flex items-center justify-center">
                                {step.step_order}
                              </span>
                              <span className="text-[10px] text-slate-400 font-mono">~{step.estimated_hours}h</span>
                            </div>
                            <div className="font-bold text-slate-900 text-xs">{step.step_title_ar}</div>
                            <div className="text-[11px] text-slate-500 leading-relaxed">{step.step_desc_ar}</div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Source Verification & Legal Disclaimer */}
                  <div className="bg-slate-50 border border-slate-200 rounded-3xl p-4 text-xs text-slate-600 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold text-slate-800 flex items-center gap-1.5">
                        <ShieldCheck className="w-4 h-4 text-indigo-600" />
                        <span>مصدر المعلومة المعتمد: {checkResult.source_verification.source_name}</span>
                      </span>
                      <span className="text-[11px] text-slate-500">
                        تاريخ آخر تحقق قنصلي: {checkResult.source_verification.verified_at} (بواسطة: {checkResult.source_verification.verified_by})
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 leading-relaxed">
                      {checkResult.source_verification.disclaimer}
                    </p>
                  </div>

                  {/* Actions Footer */}
                  <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                    <div className="text-xs text-slate-500">
                      تم التحقق من استلام <strong className="text-indigo-600 font-bold">{Object.values(checkedDocs).filter(Boolean).length}</strong> من أصل {checkResult.documents?.length || 0} مستند
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => onOpenChange(false)}
                        className="rounded-xl text-xs"
                      >
                        إغلاق
                      </Button>

                      {onSelectVisaRuleForTransaction && (
                        <Button
                          type="button"
                          variant="outline"
                          onClick={handleTransferToFullForm}
                          className="border-indigo-300 bg-indigo-50 text-indigo-900 hover:bg-indigo-100 font-bold text-xs gap-1.5 rounded-xl"
                        >
                          <ClipboardList className="w-4 h-4 text-indigo-600" />
                          <span>تعبئة النموذج التفصيلي (العميل والمكتب المفوض)</span>
                        </Button>
                      )}

                      <Button
                        type="button"
                        onClick={() => {
                          createTxMutation.mutate({
                            customer_id: selectedCustomerId || null,
                            passenger_id: selectedPassengerId || null,
                            country: checkResult.rule.country_name_ar,
                            visa_type: checkResult.rule.visa_type,
                            cost_price: checkResult.fees.total_cost_price,
                            selling_price: checkResult.fees.suggested_selling_price,
                            embassy_fees: checkResult.fees.embassy_official_fee,
                            office_fees: checkResult.fees.center_fee,
                            extra_services_fees: checkResult.fees.insurance_fee,
                            agency_commission: checkResult.fees.agency_service_fee,
                            currency: checkResult.fees.currency === "SAR" ? "SAR" : "USD",
                            duration_days: checkResult.rule.stay_duration_days,
                            application_center: checkResult.rule.application_center,
                            notes: `تم اعتماد المتطلبات عبر محرك التأشيرات العالمي (المستندات الجاهزة: ${Object.values(checkedDocs).filter(Boolean).length}/${checkResult.documents?.length || 0}، الرسوم: ${checkResult.fees.suggested_selling_price} ${checkResult.fees.currency})`,
                          });
                        }}
                        disabled={createTxMutation.isPending}
                        className="bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs gap-1.5 rounded-xl shadow-md shadow-emerald-600/20"
                      >
                        <Plus className="w-4 h-4" />
                        <span>فتح وحفظ معاملة التأشيرة فوراً 🚀</span>
                      </Button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ══════════════════════════════════════════════════════════════════ */}
          {/* TAB 2: DIRECTORY OF ALL RULES */}
          {/* ══════════════════════════════════════════════════════════════════ */}
          {activeTab === "directory" && (
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-50 p-4 rounded-2xl border border-slate-200">
                <div>
                  <h3 className="text-sm font-black text-slate-900">
                    دليل قواعد ومتطلبات التأشيرات الدولية المعتمدة ({filteredDirectoryRules.length})
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    استعراض، تعديل، أو فحص القواعد الرسمية المخزنة في النظام لكل دولة ونوع تأشيرة
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 absolute right-2.5 top-2.5 text-slate-400" />
                    <Input
                      value={dirSearch}
                      onChange={(e) => setDirSearch(e.target.value)}
                      placeholder="ابحث بالدولة أو نوع التأشيرة..."
                      className="pr-8 h-8 text-xs bg-white rounded-xl w-52"
                    />
                  </div>
                  <select
                    value={dirCategoryFilter}
                    onChange={(e) => setDirCategoryFilter(e.target.value)}
                    className="h-8 bg-white border border-slate-300 rounded-xl px-2.5 text-xs font-bold text-slate-700"
                  >
                    <option value="all">جميع التصنيفات</option>
                    {categories.map((cat: any) => (
                      <option key={`dcat-${cat.code}`} value={cat.code}>
                        {cat.name_ar}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {rulesLoading ? (
                <div className="p-10 text-center text-xs text-slate-500">جاري تحميل دليل التأشيرات العالمي...</div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {filteredDirectoryRules.map((r: any) => (
                    <Card key={`rule-card-${r.id}`} className="border-slate-200 rounded-2xl shadow-xs overflow-hidden hover:border-indigo-300 transition-colors">
                      <CardContent className="p-4 space-y-3">
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="text-2xl">{r.flag_emoji || "🌐"}</span>
                            <div>
                              <h4 className="text-xs font-black text-slate-900">{r.country_name_ar}</h4>
                              <span className="text-[11px] font-bold text-indigo-700">{r.visa_type}</span>
                            </div>
                          </div>
                          <Badge className="text-[10px] font-bold bg-slate-900 text-white shrink-0">
                            {r.nationality_name_ar}
                          </Badge>
                        </div>

                        <div className="bg-slate-50 p-3 rounded-xl border border-slate-100 text-[11px] text-slate-600 space-y-1">
                          <div><strong>مركز التقديم:</strong> {r.application_center}</div>
                          <div><strong>المدة المقدرة:</strong> من {r.processing_time_min_days} إلى {r.processing_time_max_days} يوم عمل</div>
                          <div>
                            <strong>التكاليف والرسوم:</strong> السفارة {r.embassy_official_fee} + المركز {r.center_fee} + التأمين {r.insurance_fee} + الوكالة {r.agency_service_fee} ({r.fee_currency})
                          </div>
                          <div><strong>المستندات الموثقة:</strong> {r.documents_count || 0} مستند ({r.mandatory_docs_count || 0} إلزامي)</div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                          <div className="flex items-center gap-1.5">
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => loadRuleIntoEditor(r.id)}
                              className="text-[11px] h-7 px-2.5 font-bold rounded-lg border-slate-300 text-slate-700 hover:bg-slate-100 gap-1"
                            >
                              <Edit2 className="w-3 h-3" /> تعديل والمستندات
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => deleteRuleMutation.mutate(r.id)}
                              className="text-[11px] h-7 px-2 font-bold rounded-lg border-rose-200 text-rose-700 hover:bg-rose-50"
                              title="حذف القاعدة"
                            >
                              <Trash2 className="w-3 h-3" />
                            </Button>
                          </div>

                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setDestCountry(r.country_code);
                              setNationality(r.nationality_code === "ALL" ? "YE" : r.nationality_code);
                              setVisaCategory(r.visa_category_code || "tourism");
                              setActiveTab("checker");
                            }}
                            className="text-[11px] h-7 px-3 font-bold rounded-lg text-indigo-600 border-indigo-200 hover:bg-indigo-50 gap-1"
                          >
                            <Search className="w-3 h-3" />
                            <span>فحص هذه القاعدة</span>
                          </Button>
                        </div>
                      </CardContent>
                    </Card>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* ══════════════════════════════════════════════════════════════════ */}
          {/* TAB 3: ADD / EDIT RULE, DOCUMENTS, COUNTRY & VERSION HISTORY */}
          {/* ══════════════════════════════════════════════════════════════════ */}
          {activeTab === "new_rule" && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50 p-4 rounded-2xl border border-slate-200">
                <div>
                  <h3 className="text-sm font-black text-slate-900">
                    {ruleForm.id > 0
                      ? `تعديل القاعدة القنصلية #${ruleForm.id} (${ruleForm.country_name_ar})`
                      : "إضافة قاعدة ومتطلبات تأشيرة جديدة إلى المحرك العالمي"}
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    يتم حفظ كل تعديل مع سجل التحديثات القنصلية وتاريخ التحقق والرسوم المفصلة
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setShowAddCountry((v) => !v)}
                    className="text-xs font-bold rounded-xl gap-1 border-emerald-300 text-emerald-800 bg-emerald-50 hover:bg-emerald-100"
                  >
                    <Flag className="w-3.5 h-3.5" />
                    <span>{showAddCountry ? "إغلاق نموذج الدولة" : "+ إضافة دولة جديدة"}</span>
                  </Button>
                  {ruleForm.id > 0 && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setRuleForm({ ...EMPTY_RULE_FORM });
                        setEditingRuleDocs([]);
                        setEditingRuleVersions([]);
                      }}
                      className="text-xs font-bold rounded-xl"
                    >
                      قاعدة جديدة
                    </Button>
                  )}
                </div>
              </div>

              {/* Add Country Inline Panel */}
              {showAddCountry && (
                <div className="bg-emerald-50/80 border border-emerald-200 rounded-2xl p-4 space-y-3 text-xs">
                  <h4 className="font-black text-emerald-950 flex items-center gap-1.5">
                    <Globe className="w-4 h-4 text-emerald-700" />
                    تعريف دولة جديدة في محرك التأشيرات العالمي
                  </h4>
                  <div className="grid grid-cols-2 sm:grid-cols-6 gap-3">
                    <div>
                      <label className="font-bold text-slate-700 block mb-1">رمز الدولة (ISO)</label>
                      <Input
                        value={countryForm.code}
                        onChange={(e) => setCountryForm((f) => ({ ...f, code: e.target.value.toUpperCase() }))}
                        placeholder="مثال: DE"
                        className="bg-white h-8 text-xs font-bold"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="font-bold text-slate-700 block mb-1">اسم الدولة بالعربية</label>
                      <Input
                        value={countryForm.name_ar}
                        onChange={(e) => setCountryForm((f) => ({ ...f, name_ar: e.target.value }))}
                        placeholder="ألمانيا الاتحادية"
                        className="bg-white h-8 text-xs font-bold"
                      />
                    </div>
                    <div>
                      <label className="font-bold text-slate-700 block mb-1">الاسم بالإنجليزية</label>
                      <Input
                        value={countryForm.name_en}
                        onChange={(e) => setCountryForm((f) => ({ ...f, name_en: e.target.value }))}
                        placeholder="Germany"
                        className="bg-white h-8 text-xs"
                      />
                    </div>
                    <div>
                      <label className="font-bold text-slate-700 block mb-1">العلم</label>
                      <Input
                        value={countryForm.flag_emoji}
                        onChange={(e) => setCountryForm((f) => ({ ...f, flag_emoji: e.target.value }))}
                        placeholder="🇩🇪"
                        className="bg-white h-8 text-xs text-center"
                      />
                    </div>
                    <div>
                      <label className="font-bold text-slate-700 block mb-1">العملة الافتراضية</label>
                      <Input
                        value={countryForm.default_currency}
                        onChange={(e) => setCountryForm((f) => ({ ...f, default_currency: e.target.value.toUpperCase() }))}
                        placeholder="EUR"
                        className="bg-white h-8 text-xs font-bold"
                      />
                    </div>
                  </div>
                  <div className="flex justify-end">
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => saveCountryMutation.mutate(countryForm)}
                      disabled={saveCountryMutation.isPending}
                      className="bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold rounded-xl"
                    >
                      حفظ الدولة في الدليل
                    </Button>
                  </div>
                </div>
              )}

              {/* Rule Details Form */}
              <div className="bg-white border border-slate-200 rounded-3xl p-5 space-y-4 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  <div className="space-y-1">
                    <label className="font-bold text-slate-700 block">الدولة المستهدفة</label>
                    <select
                      value={ruleForm.country_code}
                      onChange={(e) => {
                        const c = countries.find((x: any) => x.code === e.target.value);
                        setRuleForm((f) => ({
                          ...f,
                          country_code: e.target.value,
                          country_name_ar: c?.name_ar || f.country_name_ar,
                          fee_currency: c?.default_currency || f.fee_currency,
                        }));
                      }}
                      className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 font-bold"
                    >
                      {countries.map((c: any) => (
                        <option key={`rf-c-${c.code}`} value={c.code}>
                          {c.flag_emoji} {c.name_ar} ({c.code})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="font-bold text-slate-700 block">تصنيف التأشيرة</label>
                    <select
                      value={ruleForm.visa_category_code}
                      onChange={(e) => setRuleForm((f) => ({ ...f, visa_category_code: e.target.value }))}
                      className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 font-bold"
                    >
                      {categories.map((cat: any) => (
                        <option key={`rf-cat-${cat.code}`} value={cat.code}>
                          {cat.name_ar}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1 lg:col-span-2">
                    <label className="font-bold text-slate-700 block">مسمى نوع التأشيرة التفصيلي</label>
                    <Input
                      value={ruleForm.visa_type}
                      onChange={(e) => setRuleForm((f) => ({ ...f, visa_type: e.target.value }))}
                      placeholder="مثال: تأشيرة زيارة أعمال قصيرة (Business M)"
                      className="rounded-xl font-bold"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="font-bold text-slate-700 block">الجنسية المشمولة</label>
                    <select
                      value={ruleForm.nationality_code}
                      onChange={(e) => {
                        const labelMap: Record<string, string> = {
                          YE: "الجنسية اليمنية",
                          SA: "الجنسية السعودية",
                          EG: "الجنسية المصرية",
                          SY: "الجنسية السورية",
                          JO: "الجنسية الأردنية",
                          ALL: "كافة الجنسيات",
                        };
                        setRuleForm((f) => ({
                          ...f,
                          nationality_code: e.target.value,
                          nationality_name_ar: labelMap[e.target.value] || e.target.value,
                        }));
                      }}
                      className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 font-bold"
                    >
                      <option value="YE">🇾🇪 الجنسية اليمنية</option>
                      <option value="SA">🇸🇦 الجنسية السعودية</option>
                      <option value="EG">🇪🇬 الجنسية المصرية</option>
                      <option value="SY">🇸🇾 الجنسية السورية</option>
                      <option value="JO">🇯🇴 الجنسية الأردنية</option>
                      <option value="ALL">🌐 كافة الجنسيات (قاعدة عامة)</option>
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="font-bold text-slate-700 block">آلية الدخول والتأشيرة</label>
                    <select
                      value={ruleForm.requires_visa}
                      onChange={(e) => setRuleForm((f) => ({ ...f, requires_visa: Number(e.target.value) }))}
                      className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 font-bold"
                    >
                      <option value={1}>تأشيرة لاصقة مسبقة عبر السفارة</option>
                      <option value={3}>تأشيرة إلكترونية (eVisa / ETA)</option>
                      <option value={2}>تأشيرة عند الوصول (VOA)</option>
                      <option value={0}>معفي من التأشيرة (Visa-Free)</option>
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="font-bold text-slate-700 block">مركز / جهة التقديم</label>
                    <Input
                      value={ruleForm.application_center}
                      onChange={(e) => setRuleForm((f) => ({ ...f, application_center: e.target.value }))}
                      placeholder="VFS Global / TLScontact / السفارة"
                      className="rounded-xl font-bold"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="font-bold text-slate-700 block">عملة الرسوم</label>
                    <Input
                      value={ruleForm.fee_currency}
                      onChange={(e) => setRuleForm((f) => ({ ...f, fee_currency: e.target.value.toUpperCase() }))}
                      className="rounded-xl font-bold"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="font-bold text-slate-700 block">رسوم السفارة الرسمية</label>
                    <Input
                      type="number"
                      value={ruleForm.embassy_official_fee}
                      onChange={(e) => setRuleForm((f) => ({ ...f, embassy_official_fee: Number(e.target.value) }))}
                      className="rounded-xl font-bold"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="font-bold text-slate-700 block">رسوم مركز التأشيرات</label>
                    <Input
                      type="number"
                      value={ruleForm.center_fee}
                      onChange={(e) => setRuleForm((f) => ({ ...f, center_fee: Number(e.target.value) }))}
                      className="rounded-xl font-bold"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="font-bold text-slate-700 block">رسوم التأمين الطبي</label>
                    <Input
                      type="number"
                      value={ruleForm.insurance_fee}
                      onChange={(e) => setRuleForm((f) => ({ ...f, insurance_fee: Number(e.target.value) }))}
                      className="rounded-xl font-bold"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="font-bold text-slate-700 block">أتعاب وعمولة الوكالة</label>
                    <Input
                      type="number"
                      value={ruleForm.agency_service_fee}
                      onChange={(e) => setRuleForm((f) => ({ ...f, agency_service_fee: Number(e.target.value) }))}
                      className="rounded-xl font-bold"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="font-bold text-slate-700 block">مدة الإقامة (يوم)</label>
                    <Input
                      type="number"
                      value={ruleForm.stay_duration_days}
                      onChange={(e) => setRuleForm((f) => ({ ...f, stay_duration_days: Number(e.target.value) }))}
                      className="rounded-xl font-bold"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="font-bold text-slate-700 block">أقل مدة معالجة (يوم)</label>
                    <Input
                      type="number"
                      value={ruleForm.processing_time_min_days}
                      onChange={(e) => setRuleForm((f) => ({ ...f, processing_time_min_days: Number(e.target.value) }))}
                      className="rounded-xl font-bold"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="font-bold text-slate-700 block">أقصى مدة معالجة (يوم)</label>
                    <Input
                      type="number"
                      value={ruleForm.processing_time_max_days}
                      onChange={(e) => setRuleForm((f) => ({ ...f, processing_time_max_days: Number(e.target.value) }))}
                      className="rounded-xl font-bold"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="font-bold text-slate-700 block">عدد مرات الدخول</label>
                    <Input
                      value={ruleForm.entry_type}
                      onChange={(e) => setRuleForm((f) => ({ ...f, entry_type: e.target.value }))}
                      placeholder="سفرة واحدة / متعددة"
                      className="rounded-xl font-bold"
                    />
                  </div>

                  <div className="space-y-1 sm:col-span-2">
                    <label className="font-bold text-slate-700 block">المصدر الرسمي للمعلومة</label>
                    <Input
                      value={ruleForm.source_name}
                      onChange={(e) => setRuleForm((f) => ({ ...f, source_name: e.target.value }))}
                      className="rounded-xl"
                    />
                  </div>

                  <div className="space-y-1 sm:col-span-2">
                    <label className="font-bold text-slate-700 block">رابط البوابة / المصدر الرسمي</label>
                    <Input
                      value={ruleForm.evisa_portal_url}
                      onChange={(e) => setRuleForm((f) => ({ ...f, evisa_portal_url: e.target.value, source_url: e.target.value }))}
                      placeholder="https://..."
                      className="rounded-xl font-mono"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-4 pt-1">
                  <label className="flex items-center gap-2 font-bold text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={ruleForm.biometrics_required}
                      onChange={(e) => setRuleForm((f) => ({ ...f, biometrics_required: e.target.checked }))}
                      className="rounded text-indigo-600 w-4 h-4"
                    />
                    <span>تتطلب بصمة بيومترية</span>
                  </label>

                  <label className="flex items-center gap-2 font-bold text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={ruleForm.interview_required}
                      onChange={(e) => setRuleForm((f) => ({ ...f, interview_required: e.target.checked }))}
                      className="rounded text-indigo-600 w-4 h-4"
                    />
                    <span>تتطلب مقابلة شخصية بالسفارة</span>
                  </label>

                  <label className="flex items-center gap-2 font-bold text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={ruleForm.evisa_available}
                      onChange={(e) => setRuleForm((f) => ({ ...f, evisa_available: e.target.checked }))}
                      className="rounded text-indigo-600 w-4 h-4"
                    />
                    <span>متاح التقديم الإلكتروني (eVisa)</span>
                  </label>
                </div>

                <div className="space-y-1">
                  <label className="font-bold text-slate-700 block">الملاحظات والتوجيهات القنصلية</label>
                  <Textarea
                    rows={3}
                    value={ruleForm.guidance_notes}
                    onChange={(e) => setRuleForm((f) => ({ ...f, guidance_notes: e.target.value }))}
                    placeholder="اكتب كافة الاشتراطات الدقيقة وأسباب الرفض الشائعة والتوجيهات..."
                    className="rounded-xl"
                  />
                </div>

                <div className="flex justify-end">
                  <Button
                    type="button"
                    onClick={() => saveRuleMutation.mutate(ruleForm)}
                    disabled={saveRuleMutation.isPending}
                    className="bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs rounded-xl gap-1.5"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>{ruleForm.id > 0 ? "حفظ وتحديث القاعدة وتسجيل نسخة جديدة" : "حفظ وإضافة القاعدة إلى المحرك"}</span>
                  </Button>
                </div>
              </div>

              {/* Manage Documents for the Saved Rule */}
              {ruleForm.id > 0 && (
                <div className="bg-white border border-slate-200 rounded-3xl p-5 space-y-4 text-xs">
                  <h4 className="text-sm font-black text-slate-900 flex items-center gap-2">
                    <FileText className="w-4 h-4 text-indigo-600" />
                    إدارة قائمة المستندات المشروطة لهذه القاعدة ({editingRuleDocs.length})
                  </h4>

                  <div className="divide-y divide-slate-100 border border-slate-100 rounded-2xl">
                    {editingRuleDocs.map((d: any) => (
                      <div key={`ed-doc-${d.id}`} className="p-3 flex items-center justify-between gap-2">
                        <div>
                          <div className="font-bold text-slate-900">
                            {d.document_name_ar}{" "}
                            <span className="text-[10px] text-indigo-600 font-normal">
                              ({d.is_mandatory === 1 ? "إلزامي" : d.is_mandatory === 2 ? "مشروط" : "اختياري"})
                            </span>
                          </div>
                          {d.condition_note && <div className="text-[11px] text-slate-500">{d.condition_note}</div>}
                        </div>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => deleteRuleDocMutation.mutate({ ruleId: ruleForm.id, docId: d.id })}
                          className="h-7 px-2 border-rose-200 text-rose-700 hover:bg-rose-50"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </Button>
                      </div>
                    ))}
                    {editingRuleDocs.length === 0 && (
                      <div className="p-4 text-center text-slate-400">لا توجد مستندات مخصصة لهذه القاعدة بعد</div>
                    )}
                  </div>

                  {/* Add Document Form */}
                  <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200 grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <Input
                      value={newDocForm.document_name_ar}
                      onChange={(e) => setNewDocForm((f) => ({ ...f, document_name_ar: e.target.value }))}
                      placeholder="اسم المستند بالعربية..."
                      className="bg-white rounded-xl h-8 text-xs font-bold"
                    />
                    <Input
                      value={newDocForm.condition_note}
                      onChange={(e) => setNewDocForm((f) => ({ ...f, condition_note: e.target.value }))}
                      placeholder="الشرط أو الملاحظة..."
                      className="bg-white rounded-xl h-8 text-xs"
                    />
                    <div className="flex items-center gap-2">
                      <select
                        value={newDocForm.is_mandatory}
                        onChange={(e) => setNewDocForm((f) => ({ ...f, is_mandatory: Number(e.target.value) }))}
                        className="bg-white border border-slate-300 rounded-xl h-8 px-2 text-xs font-bold flex-1"
                      >
                        <option value={1}>إلزامي (Mandatory)</option>
                        <option value={2}>مشروط / بديل</option>
                        <option value={0}>اختياري داعم</option>
                      </select>
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => addRuleDocMutation.mutate({ ruleId: ruleForm.id, doc: newDocForm })}
                        disabled={addRuleDocMutation.isPending || !newDocForm.document_name_ar.trim()}
                        className="bg-emerald-600 hover:bg-emerald-500 text-white h-8 text-xs font-bold rounded-xl"
                      >
                        + إضافة مستند
                      </Button>
                    </div>
                  </div>
                </div>
              )}

              {/* Rule Version History */}
              {ruleForm.id > 0 && editingRuleVersions.length > 0 && (
                <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-2 text-xs">
                  <h4 className="font-black text-slate-800 flex items-center gap-1.5">
                    <History className="w-4 h-4 text-indigo-600" />
                    سجل الإصدارات والتحديثات القنصلية ({editingRuleVersions.length})
                  </h4>
                  <div className="space-y-1.5 max-h-40 overflow-y-auto">
                    {editingRuleVersions.map((ver: any) => (
                      <div key={`ver-${ver.id}`} className="bg-white border border-slate-200 rounded-xl px-3 py-2 flex items-center justify-between gap-2">
                        <div>
                          <span className="font-black text-indigo-700">v{ver.version_number}</span> —{" "}
                          <span className="font-bold text-slate-800">{ver.change_summary}</span>
                        </div>
                        <span className="text-[11px] text-slate-500">
                          {ver.updated_by} • {ver.created_at}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ══════════════════════════════════════════════════════════════════ */}
          {/* TAB 4: APPLICATION CENTERS & BIOMETRIC APPOINTMENTS */}
          {/* ══════════════════════════════════════════════════════════════════ */}
          {activeTab === "centers_appts" && (
            <div className="space-y-6">
              {/* Application Centers Grid */}
              <div className="bg-white border border-slate-200 rounded-3xl p-5 space-y-4">
                <div>
                  <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
                    <Building2 className="w-4 h-4 text-indigo-600" />
                    <span>مراكز تقديم طلبات التأشيرة الدولية المعتمدة ({appCenters.length})</span>
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    بوابات حجز مواعيد البصمات وتسليم الجوازات الرسمية حول العالم
                  </p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                  {appCenters.map((ctr: any) => (
                    <div key={`ctr-${ctr.id}`} className="bg-slate-50 border border-slate-200 rounded-2xl p-3.5 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-black text-slate-900">{ctr.name_ar}</span>
                        <Badge className="bg-indigo-100 text-indigo-800 border-indigo-200 text-[10px] font-mono">{ctr.code}</Badge>
                      </div>
                      <div className="text-[11px] text-slate-600"><strong>الدول المخدومة:</strong> {ctr.countries_served}</div>
                      {ctr.service_fee_notes && (
                        <div className="text-[11px] text-slate-500">{ctr.service_fee_notes}</div>
                      )}
                      {ctr.booking_url && (
                        <a href={ctr.booking_url} target="_blank" rel="noreferrer" className="text-[11px] font-bold text-indigo-600 hover:underline inline-flex items-center gap-1 pt-1">
                          <ExternalLink className="w-3 h-3" /> فتح بوابة المواعيد
                        </a>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {/* Appointments Scheduler */}
              <div className="bg-white border border-slate-200 rounded-3xl p-5 space-y-4 text-xs">
                <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
                  <Calendar className="w-4 h-4 text-emerald-600" />
                  <span>جدولة ومتابعة مواعيد البصمات والمقابلات القنصلية ({appointmentsList.length})</span>
                </h3>

                <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">اسم المسافر</label>
                    <Input
                      value={apptForm.passenger_name}
                      onChange={(e) => setApptForm((f) => ({ ...f, passenger_name: e.target.value }))}
                      placeholder="اسم المتقدم للبصمة / المقابلة"
                      className="bg-white rounded-xl h-8 text-xs font-bold"
                    />
                  </div>
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">الوجهة</label>
                    <select
                      value={apptForm.country_code}
                      onChange={(e) => {
                        const c = countries.find((x: any) => x.code === e.target.value);
                        setApptForm((f) => ({ ...f, country_code: e.target.value, country_name_ar: c?.name_ar || e.target.value }));
                      }}
                      className="w-full bg-white border border-slate-300 rounded-xl h-8 px-2 font-bold"
                    >
                      {countries.map((c: any) => (
                        <option key={`ap-c-${c.code}`} value={c.code}>{c.flag_emoji} {c.name_ar}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">مركز التأشيرات / السفارة</label>
                    <Input
                      value={apptForm.center_name}
                      onChange={(e) => setApptForm((f) => ({ ...f, center_name: e.target.value }))}
                      placeholder="VFS Global / TLS / السفارة"
                      className="bg-white rounded-xl h-8 text-xs font-bold"
                    />
                  </div>
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">نوع الموعد</label>
                    <select
                      value={apptForm.appointment_type}
                      onChange={(e) => setApptForm((f) => ({ ...f, appointment_type: e.target.value }))}
                      className="w-full bg-white border border-slate-300 rounded-xl h-8 px-2 font-bold"
                    >
                      <option value="biometrics">بصمة بيومترية وتصوير</option>
                      <option value="interview">مقابلة شخصية بالسفارة</option>
                      <option value="submission">تسليم جوازات ومستندات</option>
                      <option value="pickup">استلام الجواز</option>
                    </select>
                  </div>
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">تاريخ الموعد</label>
                    <Input
                      type="date"
                      value={apptForm.appointment_date}
                      onChange={(e) => setApptForm((f) => ({ ...f, appointment_date: e.target.value }))}
                      className="bg-white rounded-xl h-8 text-xs font-bold"
                    />
                  </div>
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">الوقت</label>
                    <Input
                      type="time"
                      value={apptForm.appointment_time}
                      onChange={(e) => setApptForm((f) => ({ ...f, appointment_time: e.target.value }))}
                      className="bg-white rounded-xl h-8 text-xs font-bold"
                    />
                  </div>
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">رقم الحجز / المرجع</label>
                    <Input
                      value={apptForm.reference_number}
                      onChange={(e) => setApptForm((f) => ({ ...f, reference_number: e.target.value }))}
                      placeholder="VFS-REF-..."
                      className="bg-white rounded-xl h-8 text-xs font-mono"
                    />
                  </div>
                  <div className="flex items-end">
                    <Button
                      type="button"
                      onClick={() => saveApptMutation.mutate(apptForm)}
                      disabled={saveApptMutation.isPending}
                      className="w-full bg-emerald-600 hover:bg-emerald-500 text-white font-bold h-8 text-xs rounded-xl"
                    >
                      + حجز وتثبيت الموعد
                    </Button>
                  </div>
                </div>

                <div className="divide-y divide-slate-100 border border-slate-200 rounded-2xl overflow-hidden">
                  {appointmentsList.map((ap: any) => (
                    <div key={`ap-${ap.id}`} className="p-3 flex flex-wrap items-center justify-between gap-2 hover:bg-slate-50">
                      <div>
                        <div className="font-black text-slate-900">
                          {ap.passenger_name || "مسافر"} — {ap.country_name_ar} ({ap.center_name})
                        </div>
                        <div className="text-[11px] text-slate-500">
                          📅 {ap.appointment_date} ⏰ {ap.appointment_time} {ap.reference_number ? `• المرجع: ${ap.reference_number}` : ""}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <Badge className="bg-indigo-100 text-indigo-800 border-indigo-200 text-[10px]">
                          {ap.appointment_type === "interview" ? "مقابلة شخصية" : ap.appointment_type === "pickup" ? "استلام" : ap.appointment_type === "submission" ? "تسليم ملف" : "بصمة بيومترية"}
                        </Badge>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => deleteApptMutation.mutate(ap.id)}
                          className="h-7 px-2 border-rose-200 text-rose-700 hover:bg-rose-50"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </Button>
                      </div>
                    </div>
                  ))}
                  {appointmentsList.length === 0 && (
                    <div className="p-6 text-center text-slate-400">لا توجد مواعيد مسجلة حالياً</div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
