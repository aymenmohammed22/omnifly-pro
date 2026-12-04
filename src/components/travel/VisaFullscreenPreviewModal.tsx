import React, { useState, useEffect, useRef, useMemo, useCallback } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import {
  Maximize2, Minimize2, Printer, FileText, User, Building2,
  Calendar, DollarSign, ShieldCheck, AlertTriangle, CheckCircle2, Clock,
  MessageCircle, Edit2, ZoomIn, ZoomOut, Receipt, X, Award, Download, Scan, Languages
} from "lucide-react";
import { generateTransactionA4Html, generateIssuedVisaA4Html, printA4Html, saveA4PdfToFile } from "@/lib/printUtils";
import { detectLanguageFromCountry, VISA_LANGUAGE_OPTIONS, type VisaLangCode } from "@/lib/visaLanguage";

interface VisaFullscreenPreviewModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  visa: any | null;
  initialMode?: "transaction" | "voucher" | "issued_visa";
  docSettings?: any;
  agencyConfig?: any;
  agencyName?: string;
  visaStatusMap?: Record<string, { label: string; class: string; icon: string }>;
  onEdit?: (visa: any) => void;
  onWhatsApp?: (visa: any) => void;
}

const A4_BASE_WIDTH = 794;
const A4_DEFAULT_HEIGHT = 1123;

export function VisaFullscreenPreviewModal({
  open,
  onOpenChange,
  visa,
  initialMode = "transaction",
  docSettings = {},
  agencyConfig,
  agencyName = "وكالة أومني فلاي للسفريات",
  visaStatusMap = {},
  onEdit,
  onWhatsApp
}: VisaFullscreenPreviewModalProps) {
  const [previewMode, setPreviewMode] = useState<"transaction" | "voucher" | "issued_visa">(initialMode);
  const [autoFit, setAutoFit] = useState<boolean>(true);
  const [manualZoom, setManualZoom] = useState<number>(100);
  const [containerWidth, setContainerWidth] = useState<number>(typeof window !== "undefined" ? window.innerWidth : 1024);
  const [docHeight, setDocHeight] = useState<number>(A4_DEFAULT_HEIGHT);
  const [isNativeFullscreen, setIsNativeFullscreen] = useState(false);
  const [savingPdf, setSavingPdf] = useState(false);
  const [docLang, setDocLang] = useState<"auto" | VisaLangCode>("auto");

  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);

  useEffect(() => {
    if (open) {
      setPreviewMode(initialMode);
      setAutoFit(true);
      setDocHeight(A4_DEFAULT_HEIGHT);
      setDocLang("auto");
    }
  }, [open, initialMode, visa?.id]);

  useEffect(() => {
    const handleFsChange = () => {
      setIsNativeFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener("fullscreenchange", handleFsChange);
    return () => document.removeEventListener("fullscreenchange", handleFsChange);
  }, []);

  // Measure preview viewport width dynamically for true responsive mobile & desktop A4 scaling
  useEffect(() => {
    if (!open) return;
    const el = viewportRef.current;
    if (!el) return;

    const updateWidth = () => {
      const w = el.clientWidth;
      if (w > 0) setContainerWidth(w);
    };
    updateWidth();

    if (typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(updateWidth);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener("resize", updateWidth);
    return () => window.removeEventListener("resize", updateWidth);
  }, [open, previewMode]);

  const fitZoom = useMemo(() => {
    const pad = containerWidth < 640 ? 20 : 48;
    const usable = Math.max(260, containerWidth - pad);
    return Math.min(100, Math.max(36, Math.floor((usable / A4_BASE_WIDTH) * 100)));
  }, [containerWidth]);

  const effectiveZoom = autoFit ? fitZoom : manualZoom;
  const scale = effectiveZoom / 100;

  const toggleNativeFullscreen = async () => {
    try {
      if (!document.fullscreenElement && containerRef.current?.requestFullscreen) {
        await containerRef.current.requestFullscreen();
      } else if (document.fullscreenElement && document.exitFullscreen) {
        await document.exitFullscreen();
      }
    } catch {
      // Ignore fullscreen API restrictions in embedded iframes safely
    }
  };

  const mergedSettings = useMemo(() => ({
    ...(docSettings || {}),
    ...(agencyConfig?.config || {}),
    companyName: agencyConfig?.agencyName || docSettings?.companyName || agencyName,
    companyNameEn: agencyConfig?.agencyNameEn || docSettings?.companyNameEn,
    logoUrl: agencyConfig?.logoUrl || docSettings?.logoUrl,
    companyPhone: agencyConfig?.phone || docSettings?.companyPhone,
    companyAddress: agencyConfig?.address || docSettings?.companyAddress,
    companyTaxNumber: agencyConfig?.taxNumber || docSettings?.companyTaxNumber,
    companyCR: agencyConfig?.licenseNumber || docSettings?.companyCR,
  }), [docSettings, agencyConfig, agencyName]);

  const detectedCountryLang = useMemo(() => {
    return detectLanguageFromCountry(visa?.country);
  }, [visa?.country]);

  const detectedCountryLangMeta = useMemo(() => {
    return VISA_LANGUAGE_OPTIONS.find((o) => o.code === detectedCountryLang) || VISA_LANGUAGE_OPTIONS[0];
  }, [detectedCountryLang]);

  const voucherHtml = useMemo(() => {
    if (!visa) return "";
    try {
      return generateTransactionA4Html({ visa, settings: mergedSettings, language: docLang });
    } catch {
      return "<div dir='rtl' style='padding:24px;font-family:sans-serif;'>تعذر توليد معاينة السند.</div>";
    }
  }, [visa, mergedSettings, docLang]);

  const issuedVisaHtml = useMemo(() => {
    if (!visa) return "";
    try {
      return generateIssuedVisaA4Html({ visa, settings: mergedSettings, agencyConfig, language: docLang });
    } catch {
      return "<div dir='rtl' style='padding:24px;font-family:sans-serif;'>تعذر توليد معاينة التأشيرة الصادرة.</div>";
    }
  }, [visa, mergedSettings, agencyConfig, docLang]);

  const measureIframeHeight = useCallback(() => {
    try {
      const doc = iframeRef.current?.contentDocument;
      if (doc && doc.documentElement) {
        const measured = Math.max(doc.body?.scrollHeight || 0, doc.documentElement.scrollHeight || 0);
        if (measured > 400) {
          setDocHeight(Math.max(960, measured + 28));
        }
      }
    } catch {
      setDocHeight(A4_DEFAULT_HEIGHT);
    }
  }, []);

  if (!visa) return null;

  const statusInfo = visaStatusMap[visa.status] || {
    label: visa.status || "قيد المتابعة",
    class: "bg-slate-100 text-slate-800 border-slate-200",
    icon: "📄"
  };

  const custCurr = visa.customer_currency || "SAR";
  const suppCurr = visa.supplier_currency || "SAR";
  const commCurr = visa.commission_currency || custCurr;
  const sellPrice = Number(visa.selling_price || 0);
  const costPrice = Number(visa.cost_price || 0);
  const embassyFees = Number(visa.embassy_fees || 0);
  const extraFees = Number(visa.extra_services_fees || 0);
  const otherExpenses = Number(visa.other_expenses || 0);
  const discountAmt = Number(visa.discount_amount || 0);
  const taxAmt = Number(visa.tax_amount || 0);
  const paidAmt = Number(visa.paid_amount ?? (visa.payment_method === "credit" ? 0 : sellPrice));
  const remAmt = Number(visa.remaining_balance ?? Math.max(0, sellPrice - paidAmt));
  const netProfit = Number(visa.agency_commission ?? (sellPrice - costPrice));

  const passportExpiryWarning = (() => {
    if (!visa.passenger_expiry_date) return null;
    const exp = new Date(visa.passenger_expiry_date);
    if (isNaN(exp.getTime())) return null;
    const diffDays = Math.ceil((exp.getTime() - new Date().getTime()) / (1000 * 60 * 60 * 24));
    if (diffDays <= 0) return "⚠️ جواز السفر منتهي الصلاحية!";
    if (diffDays <= 180) return `⚠️ ينتهي جواز السفر خلال ${diffDays} يوم`;
    return null;
  })();

  const handlePrintA4 = () => {
    try {
      if (previewMode === "issued_visa") {
        printA4Html(issuedVisaHtml, `تأشيرة-صادرة-${visa.issued_visa_number || visa.visa_number || visa.id}`);
      } else {
        printA4Html(voucherHtml, `سند-معاملة-${visa.service_voucher_no || visa.visa_number || visa.id}`);
      }
    } catch {
      // fallback silently handled
    }
  };

  const handleSavePdf = async () => {
    try {
      setSavingPdf(true);
      const isIssued = previewMode === "issued_visa";
      const html = isIssued ? issuedVisaHtml : voucherHtml;
      const docTitle = isIssued
        ? `تأشيرة_صادرة_${visa.issued_visa_number || visa.visa_number || visa.id}`
        : `سند_معاملة_${visa.service_voucher_no || visa.visa_number || visa.id}`;
      await saveA4PdfToFile(html, docTitle, docTitle);
    } catch {
      // handled inside saveA4PdfToFile
    } finally {
      setSavingPdf(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="!fixed !inset-0 !left-0 !top-0 !translate-x-0 !translate-y-0 !w-screen !max-w-none !h-[100dvh] !max-h-none !rounded-none !border-0 !p-0 flex flex-col gap-0 overflow-hidden bg-slate-100 [&>button:last-child]:hidden"
        dir="rtl"
      >
        <div ref={containerRef} className="flex flex-col w-full h-full bg-slate-100 overflow-hidden">
          {/* Responsive Fullscreen Top Bar */}
          <DialogHeader className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white px-3 sm:px-5 py-2.5 sm:py-3 shrink-0 border-b border-slate-700/80 space-y-2.5">
            {/* Row 1: Title + Close button */}
            <div className="flex items-start sm:items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-indigo-500/20 border border-indigo-400/40 flex items-center justify-center text-indigo-300 shrink-0">
                  <Maximize2 className="w-4 h-4 sm:w-5 sm:h-5" />
                </div>
                <div className="text-right min-w-0">
                  <DialogTitle className="text-sm sm:text-base font-black text-white flex flex-wrap items-center gap-1.5">
                    <span className="truncate">المعاينة الشاملة بشاشة كاملة</span>
                    <span className="font-mono text-[11px] bg-indigo-900/90 text-indigo-200 px-2 py-0.5 rounded border border-indigo-500/40">
                      {visa.service_voucher_no || visa.visa_number || `#${visa.id}`}
                    </span>
                    {visa.is_reversed === 1 && (
                      <span className="text-[10px] bg-purple-600/80 text-white px-1.5 py-0.5 rounded font-bold">
                        ↩️ معكوس قيداً
                      </span>
                    )}
                  </DialogTitle>
                  <DialogDescription className="text-slate-300 text-[11px] sm:text-xs mt-0.5 truncate">
                    {agencyName} — {visa.customer_name || "عميل عام"} | {visa.visa_type} ({visa.country})
                  </DialogDescription>
                </div>
              </div>

              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => onOpenChange(false)}
                className="bg-rose-950/70 border-rose-700/70 text-rose-100 hover:bg-rose-800 text-xs font-bold gap-1 h-8 px-2.5 shrink-0"
              >
                <X className="w-3.5 h-3.5" />
                <span className="hidden xs:inline">إغلاق</span>
              </Button>
            </div>

            {/* Row 2: Mode Tabs + Responsive Action Toolbar */}
            <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-2">
              {/* Mode Switcher - cleanly scrollable on small phones */}
              <div className="flex items-center bg-slate-800/90 p-1 rounded-lg border border-slate-700 gap-1 overflow-x-auto no-scrollbar">
                <button
                  type="button"
                  onClick={() => setPreviewMode("transaction")}
                  className={`px-2.5 sm:px-3 py-1.5 rounded-md text-[11px] sm:text-xs font-bold transition-all flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                    previewMode === "transaction"
                      ? "bg-indigo-600 text-white shadow"
                      : "text-slate-300 hover:text-white"
                  }`}
                >
                  <FileText className="w-3.5 h-3.5" />
                  تفاصيل المعاملة
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewMode("voucher")}
                  className={`px-2.5 sm:px-3 py-1.5 rounded-md text-[11px] sm:text-xs font-bold transition-all flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                    previewMode === "voucher"
                      ? "bg-emerald-600 text-white shadow"
                      : "text-slate-300 hover:text-white"
                  }`}
                >
                  <Receipt className="w-3.5 h-3.5" />
                  السند الرسمي (A4)
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewMode("issued_visa")}
                  className={`px-2.5 sm:px-3 py-1.5 rounded-md text-[11px] sm:text-xs font-bold transition-all flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                    previewMode === "issued_visa"
                      ? "bg-purple-600 text-white shadow"
                      : "text-slate-300 hover:text-white"
                  }`}
                >
                  <Award className="w-3.5 h-3.5" />
                  التأشيرة الصادرة (A4)
                </button>
              </div>

              {/* Action Buttons */}
              <div className="flex flex-wrap items-center gap-1.5">
                {(previewMode === "voucher" || previewMode === "issued_visa") && (
                  <div className="flex items-center gap-1 bg-slate-800/90 px-2 py-0.5 rounded-lg border border-slate-700 h-8">
                    <Languages className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                    <select
                      value={docLang}
                      onChange={(e) => setDocLang(e.target.value as any)}
                      className="bg-transparent text-[11px] font-bold text-white focus:outline-none cursor-pointer"
                      title="لغة المعاملة / التأشيرة المطبوعة"
                    >
                      <option value="auto" className="bg-slate-900 text-white">
                        ✨ تلقائي ({detectedCountryLangMeta.flag} {detectedCountryLangMeta.nativeLabel})
                      </option>
                      {VISA_LANGUAGE_OPTIONS.map((opt) => (
                        <option key={`fs-lang-${opt.code}`} value={opt.code} className="bg-slate-900 text-white">
                          {opt.flag} {opt.labelAr}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {(previewMode === "voucher" || previewMode === "issued_visa") && (
                  <div className="flex items-center gap-1 bg-slate-800/90 px-1.5 py-0.5 rounded-lg border border-slate-700 h-8">
                    <button
                      type="button"
                      onClick={() => {
                        setAutoFit(false);
                        setManualZoom(Math.max(40, effectiveZoom - 10));
                      }}
                      className="p-1 text-slate-300 hover:text-white rounded"
                      title="تصغير المعاينة"
                    >
                      <ZoomOut className="w-3.5 h-3.5" />
                    </button>
                    <span className="text-[11px] font-mono font-bold text-slate-200 min-w-[38px] text-center">
                      {effectiveZoom}%
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setAutoFit(false);
                        setManualZoom(Math.min(150, effectiveZoom + 10));
                      }}
                      className="p-1 text-slate-300 hover:text-white rounded"
                      title="تكبير المعاينة"
                    >
                      <ZoomIn className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setAutoFit(true)}
                      className={`px-1.5 py-0.5 rounded text-[10px] font-bold flex items-center gap-1 ${
                        autoFit ? "bg-indigo-600 text-white" : "text-slate-300 hover:text-white"
                      }`}
                      title="ملاءمة عرض الشاشة تلقائياً"
                    >
                      <Scan className="w-3 h-3" />
                      <span className="hidden sm:inline">ملاءمة</span>
                    </button>
                  </div>
                )}

                {onWhatsApp && (
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => onWhatsApp(visa)}
                    className="bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] sm:text-xs font-bold gap-1 h-8 px-2.5"
                  >
                    <MessageCircle className="w-3.5 h-3.5" />
                    <span>واتساب</span>
                  </Button>
                )}

                {onEdit && (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      onOpenChange(false);
                      onEdit(visa);
                    }}
                    className="text-[11px] sm:text-xs font-bold gap-1 h-8 px-2.5"
                  >
                    <Edit2 className="w-3.5 h-3.5" />
                    <span>تعديل</span>
                  </Button>
                )}

                {(previewMode === "voucher" || previewMode === "issued_visa") && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={savingPdf}
                    onClick={handleSavePdf}
                    className="bg-slate-800 border-slate-600 text-slate-100 hover:bg-slate-700 text-[11px] sm:text-xs font-bold gap-1 h-8 px-2.5"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">{savingPdf ? "جاري الحفظ..." : "حفظ PDF"}</span>
                  </Button>
                )}

                <Button
                  type="button"
                  size="sm"
                  onClick={handlePrintA4}
                  className="bg-purple-600 hover:bg-purple-700 text-white text-[11px] sm:text-xs font-bold gap-1 h-8 px-2.5 shadow"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>{previewMode === "issued_visa" ? "طباعة التأشيرة" : "طباعة السند"}</span>
                </Button>

                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={toggleNativeFullscreen}
                  className="hidden sm:inline-flex bg-slate-800 border-slate-600 text-slate-100 hover:bg-slate-700 text-xs font-bold gap-1.5 h-8 px-2.5"
                  title="ملء الشاشة الكامل للنظام"
                >
                  {isNativeFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
                  <span className="hidden md:inline">{isNativeFullscreen ? "تصغير" : "ملء الشاشة"}</span>
                </Button>
              </div>
            </div>
          </DialogHeader>

          {/* Body */}
          <div ref={viewportRef} className="flex-1 min-h-0 overflow-y-auto overflow-x-auto">
            {previewMode === "transaction" ? (
              <div className="max-w-7xl mx-auto p-3 sm:p-5 lg:p-6 space-y-4 sm:space-y-5 text-xs">
                {/* Summary Strip */}
                <div className="bg-white rounded-2xl border border-slate-200 shadow-xs p-3.5 sm:p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`px-3 py-1.5 rounded-full border text-xs font-bold inline-flex items-center gap-1.5 ${statusInfo.class}`}>
                      <span>{statusInfo.icon}</span>
                      <span>{statusInfo.label}</span>
                    </span>
                    <div className="bg-slate-100 px-2.5 py-1.5 rounded-lg border border-slate-200 font-mono font-bold text-slate-800 text-[11px] sm:text-xs">
                      رقم المعاملة: {visa.visa_number || "-"}
                    </div>
                    {visa.service_voucher_no && (
                      <div className="bg-indigo-50 px-2.5 py-1.5 rounded-lg border border-indigo-200 font-mono font-bold text-indigo-900 text-[11px] sm:text-xs">
                        رقم السند: {visa.service_voucher_no}
                      </div>
                    )}
                    {passportExpiryWarning && (
                      <div className="bg-amber-100 text-amber-950 px-2.5 py-1.5 rounded-lg border border-amber-300 font-bold flex items-center gap-1.5 text-[11px] sm:text-xs">
                        <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
                        <span>{passportExpiryWarning}</span>
                      </div>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-3 sm:gap-4 text-slate-600 font-bold text-[11px] sm:text-xs">
                    <span className="flex items-center gap-1.5">
                      <Calendar className="w-4 h-4 text-indigo-600 shrink-0" />
                      تاريخ التقديم: <span className="font-mono text-slate-900">{visa.application_date || "-"}</span>
                    </span>
                    {visa.responsible_employee && (
                      <span>الموظف المسؤول: <strong className="text-slate-900">{visa.responsible_employee}</strong></span>
                    )}
                  </div>
                </div>

                {/* Main Responsive 3-Column Grid */}
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 sm:gap-5">
                  {/* Card 1: Party 1 & Traveler */}
                  <div className="bg-white rounded-2xl border-2 border-blue-200 p-4 sm:p-5 shadow-xs space-y-3.5 min-w-0">
                    <div className="flex items-center gap-2 border-b border-blue-100 pb-3">
                      <div className="w-8 h-8 rounded-lg bg-blue-100 text-blue-700 flex items-center justify-center shrink-0">
                        <User className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <h3 className="font-black text-sm text-blue-950">الطرف الأول: العميل والمسافر</h3>
                        <p className="text-[11px] text-slate-500">بيانات المستفيد والوثيقة الشخصية</p>
                      </div>
                    </div>

                    <div className="space-y-2.5">
                      <div className="flex flex-wrap justify-between items-center gap-2 border-b border-slate-100 pb-2">
                        <span className="text-slate-500 font-bold">العميل الدافع:</span>
                        <span className="font-black text-slate-900 text-sm break-words text-left">{visa.customer_name || "عميل عام"}</span>
                      </div>
                      <div className="flex flex-wrap justify-between items-center gap-2 border-b border-slate-100 pb-2">
                        <span className="text-slate-500 font-bold">جوال العميل:</span>
                        <span className="font-mono font-bold text-slate-800" dir="ltr">{visa.customer_phone || "-"}</span>
                      </div>
                      <div className="flex flex-wrap justify-between items-center gap-2 border-b border-slate-100 pb-2">
                        <span className="text-slate-500 font-bold">اسم المسافر:</span>
                        <span className="font-bold text-indigo-900 break-words text-left">
                          {visa.passenger_name_ar || visa.passenger_name_en || visa.customer_name || "نفس العميل الدافع"}
                        </span>
                      </div>
                      <div className="flex flex-wrap justify-between items-center gap-2 border-b border-slate-100 pb-2">
                        <span className="text-slate-500 font-bold">رقم جواز السفر:</span>
                        <span className="font-mono font-black text-slate-900 bg-slate-100 px-2 py-0.5 rounded" dir="ltr">
                          {visa.passport_number || "-"}
                        </span>
                      </div>
                      <div className="flex flex-wrap justify-between items-center gap-2 border-b border-slate-100 pb-2">
                        <span className="text-slate-500 font-bold">تاريخ انتهاء الجواز:</span>
                        <span className="font-mono font-bold text-slate-800" dir="ltr">{visa.passenger_expiry_date || "-"}</span>
                      </div>
                      <div className="flex flex-wrap justify-between items-center gap-2 border-b border-slate-100 pb-2">
                        <span className="text-slate-500 font-bold">نوع التأشيرة:</span>
                        <span className="font-bold text-amber-900 bg-amber-50 px-2 py-0.5 rounded border border-amber-200">
                          {visa.visa_type}
                        </span>
                      </div>
                      <div className="flex flex-wrap justify-between items-center gap-2 border-b border-slate-100 pb-2">
                        <span className="text-slate-500 font-bold">الدولة الوجهة:</span>
                        <span className="font-bold text-slate-900">🌍 {visa.country}</span>
                      </div>
                      <div className="flex flex-wrap justify-between items-center gap-2">
                        <span className="text-slate-500 font-bold">المدة / السفر المتوقع:</span>
                        <span className="font-mono font-bold text-slate-700">
                          {visa.duration_days || 30} يوم | {visa.expected_travel_date || "غير محدد"}
                        </span>
                      </div>
                    </div>

                    {visa.customer_statement && (
                      <div className="p-3 bg-blue-50/70 border border-blue-200 rounded-xl text-[11px] text-blue-950 break-words">
                        <span className="font-bold block mb-1">بيان قيد العميل:</span>
                        {visa.customer_statement}
                      </div>
                    )}
                  </div>

                  {/* Card 2: Party 2 & Embassy / Workflow Tracking */}
                  <div className="bg-white rounded-2xl border-2 border-emerald-200 p-4 sm:p-5 shadow-xs space-y-3.5 min-w-0">
                    <div className="flex items-center gap-2 border-b border-emerald-100 pb-3">
                      <div className="w-8 h-8 rounded-lg bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                        <Building2 className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <h3 className="font-black text-sm text-emerald-950">الطرف الثاني: السفارة والمكتب المعتمد</h3>
                        <p className="text-[11px] text-slate-500">تفاصيل التفويض، الدفعات، والإصدار والتسليم</p>
                      </div>
                    </div>

                    <div className="space-y-2.5">
                      <div className="flex flex-wrap justify-between items-center gap-2 border-b border-slate-100 pb-2">
                        <span className="text-slate-500 font-bold">المكتب المفوض / المورد:</span>
                        <span className="font-black text-emerald-900 break-words text-left">
                          {visa.supplier_office_official_name || visa.supplier_office_name || "وكالتنا المباشرة"}
                        </span>
                      </div>
                      <div className="flex flex-wrap justify-between items-center gap-2 border-b border-slate-100 pb-2">
                        <span className="text-slate-500 font-bold">السفارة / القنصلية:</span>
                        <span className="font-bold text-slate-900 break-words text-left">{visa.embassy_name || visa.embassy_entity || "غير محددة"}</span>
                      </div>
                      <div className="flex flex-wrap justify-between items-center gap-2 border-b border-slate-100 pb-2">
                        <span className="text-slate-500 font-bold">رقم الدفعة / سند الصادر:</span>
                        <span className="font-mono font-bold text-slate-800">
                          {visa.batch_number || "-"} / {visa.outward_voucher_no || "-"}
                        </span>
                      </div>
                      <div className="flex flex-wrap justify-between items-center gap-2 border-b border-slate-100 pb-2">
                        <span className="text-slate-500 font-bold">تاريخ الصادر / الوارد:</span>
                        <span className="font-mono font-bold text-slate-800">
                          {visa.outward_date || "-"} ← {visa.inward_date || "-"}
                        </span>
                      </div>
                      <div className="flex flex-wrap justify-between items-center gap-2 border-b border-slate-100 pb-2">
                        <span className="text-slate-500 font-bold">رقم التأشيرة الصادرة:</span>
                        <span className="font-mono font-black text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200" dir="ltr">
                          {visa.issued_visa_number || "-"}
                        </span>
                      </div>
                      <div className="flex flex-wrap justify-between items-center gap-2 border-b border-slate-100 pb-2">
                        <span className="text-slate-500 font-bold">تاريخ الإصدار / الانتهاء:</span>
                        <span className="font-mono font-bold text-slate-800">
                          {visa.issue_date || "-"} / {visa.expiry_date || "-"}
                        </span>
                      </div>
                      <div className="flex flex-wrap justify-between items-center gap-2 border-b border-slate-100 pb-2">
                        <span className="text-slate-500 font-bold">رقم الحدود:</span>
                        <span className="font-mono font-bold text-slate-800" dir="ltr">{visa.border_number || "-"}</span>
                      </div>
                      <div className="flex flex-wrap justify-between items-center gap-2">
                        <span className="text-slate-500 font-bold">المستلم وتاريخ التسليم:</span>
                        <span className="font-bold text-teal-800 break-words text-left">
                          {visa.delivered_to || "-"} ({visa.delivery_date || "-"})
                        </span>
                      </div>
                    </div>

                    {visa.supplier_statement && (
                      <div className="p-3 bg-emerald-50/70 border border-emerald-200 rounded-xl text-[11px] text-emerald-950 break-words">
                        <span className="font-bold block mb-1">بيان قيد المكتب المفوض:</span>
                        {visa.supplier_statement}
                      </div>
                    )}
                  </div>

                  {/* Card 3: Financials & Accounting */}
                  <div className="bg-white rounded-2xl border-2 border-amber-200 p-4 sm:p-5 shadow-xs space-y-3.5 min-w-0 md:col-span-2 xl:col-span-1">
                    <div className="flex items-center gap-2 border-b border-amber-100 pb-3">
                      <div className="w-8 h-8 rounded-lg bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
                        <DollarSign className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <h3 className="font-black text-sm text-amber-950">الملخص المالي والمحاسبي</h3>
                        <p className="text-[11px] text-slate-500">التسعير، السداد، الرسوم، وصافي الربح</p>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2.5">
                      <div className="p-3 bg-blue-50/70 border border-blue-200 rounded-xl text-center">
                        <span className="text-[10px] text-blue-800 font-bold block">سعر البيع للعميل</span>
                        <span className="text-sm sm:text-base font-black font-mono text-blue-950">
                          {visa.is_free ? "مجانية (0)" : `${sellPrice.toLocaleString()} ${custCurr}`}
                        </span>
                      </div>
                      <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-center">
                        <span className="text-[10px] text-slate-600 font-bold block">تكلفة المكتب المعتمد</span>
                        <span className="text-sm sm:text-base font-black font-mono text-slate-900">
                          {costPrice.toLocaleString()} {suppCurr}
                        </span>
                      </div>
                      <div className="p-3 bg-emerald-50 border border-emerald-300 rounded-xl text-center col-span-2">
                        <span className="text-[11px] text-emerald-800 font-bold block">صافي الربح / عمولة الوكالة</span>
                        <span className="text-lg sm:text-xl font-black font-mono text-emerald-700">
                          {netProfit.toLocaleString()} {commCurr}
                        </span>
                      </div>
                    </div>

                    <div className="space-y-2 pt-1">
                      <div className="flex flex-wrap justify-between items-center gap-2 border-b border-slate-100 pb-1.5">
                        <span className="text-slate-500 font-bold">طريقة سداد العميل:</span>
                        <span className="font-bold text-slate-900">
                          {visa.is_free ? "🎁 معاملة مجانية" : visa.payment_method === "credit" ? "⏳ آجل (ذمم)" : visa.payment_method === "bank" ? "🏦 تحويل بنكي" : visa.payment_method === "card" ? "💳 شبكة/بطاقة" : "💵 نقداً"}
                        </span>
                      </div>
                      <div className="flex flex-wrap justify-between items-center gap-2 border-b border-slate-100 pb-1.5">
                        <span className="text-slate-500 font-bold">المبلغ المدفوع / المتبقي:</span>
                        <span className="font-mono font-bold">
                          <span className="text-emerald-700">{paidAmt.toLocaleString()}</span> /{" "}
                          <span className="text-amber-700">{remAmt.toLocaleString()} {custCurr}</span>
                        </span>
                      </div>
                      <div className="flex flex-wrap justify-between items-center gap-2 border-b border-slate-100 pb-1.5">
                        <span className="text-slate-500 font-bold">رسوم السفارة والخدمات:</span>
                        <span className="font-mono font-bold text-slate-800">
                          {embassyFees.toLocaleString()} + {extraFees.toLocaleString()}
                        </span>
                      </div>
                      <div className="flex flex-wrap justify-between items-center gap-2 border-b border-slate-100 pb-1.5">
                        <span className="text-slate-500 font-bold">مصروفات / خصم / ضريبة:</span>
                        <span className="font-mono font-bold text-slate-700">
                          {otherExpenses.toLocaleString()} / {discountAmt.toLocaleString()} / {taxAmt.toLocaleString()}
                        </span>
                      </div>
                      <div className="flex flex-wrap justify-between items-center gap-2">
                        <span className="text-slate-500 font-bold">سعر الصرف المعتمد:</span>
                        <span className="font-mono font-bold text-slate-800">{visa.exchange_rate || 1}</span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Documents & Notes Row */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-5">
                  <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-xs space-y-3">
                    <h4 className="font-black text-slate-900 text-sm flex items-center gap-2">
                      <ShieldCheck className="w-4 h-4 text-indigo-600 shrink-0" />
                      حالة المستندات والوثائق المطلوبة
                    </h4>
                    {visa.missing_docs ? (
                      <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-amber-950 font-bold break-words">
                        ⚠️ مستندات ناقصة: {visa.missing_docs}
                      </div>
                    ) : (
                      <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-emerald-900 font-bold flex items-center gap-2">
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                        <span>لا توجد نواقص مسجلة في المستندات</span>
                      </div>
                    )}
                    {visa.rejection_reason && (
                      <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-rose-900 font-bold break-words">
                        ❌ سبب الرفض ({visa.rejection_date || "-"}): {visa.rejection_reason}
                      </div>
                    )}
                  </div>

                  <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-xs space-y-3">
                    <h4 className="font-black text-slate-900 text-sm flex items-center gap-2">
                      <Clock className="w-4 h-4 text-slate-600 shrink-0" />
                      سجل الملاحظات والحركة الإدارية
                    </h4>
                    <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-slate-700 min-h-[72px] whitespace-pre-wrap leading-relaxed break-words">
                      {visa.notes || "لا توجد ملاحظات مسجلة على هذه المعاملة."}
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              /* Voucher or Issued Visa A4 Fullscreen Preview Mode — true responsive fit on phones & desktops */
              <div className="w-full min-h-full bg-slate-700/90 py-3 px-2 sm:p-6 overflow-auto" dir="ltr">
                <div
                  className="mx-auto bg-white shadow-2xl rounded-lg overflow-hidden relative transition-all duration-150"
                  style={{
                    width: `${Math.round(A4_BASE_WIDTH * scale)}px`,
                    height: `${Math.round(docHeight * scale)}px`,
                  }}
                >
                  <iframe
                    ref={iframeRef}
                    onLoad={measureIframeHeight}
                    title={previewMode === "issued_visa" ? "معاينة التأشيرة الصادرة بشاشة كاملة" : "معاينة سند معاملة التأشيرة بشاشة كاملة"}
                    srcDoc={previewMode === "issued_visa" ? issuedVisaHtml : voucherHtml}
                    className="border-0 bg-white block"
                    style={{
                      position: "absolute",
                      top: 0,
                      left: 0,
                      width: `${A4_BASE_WIDTH}px`,
                      height: `${docHeight}px`,
                      transform: `scale(${scale})`,
                      transformOrigin: "top left",
                    }}
                  />
                </div>
              </div>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
