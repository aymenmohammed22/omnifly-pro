import React, { useState, useEffect } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MessageCircle, Send, ExternalLink, User, Landmark, Building2, Phone, CheckCircle2, AlertCircle, Copy, Check, Globe } from "lucide-react";
import { useMutation } from "@tanstack/react-query";
import { toast } from "@/hooks/use-toast";
import {
  VISA_LANGUAGE_OPTIONS,
  detectLanguageFromNationality,
  detectLanguageFromCountry,
  buildFrontendVisaWhatsAppMessage,
  type VisaLangCode
} from "@/lib/visaLanguage";

interface VisaWhatsAppModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  visa: any;
  agencyName?: string;
  fetchWithAuth: <T>(url: string, options?: RequestInit) => Promise<T>;
}

export function VisaWhatsAppModal({ open, onOpenChange, visa, agencyName = "وكالة أومني فلاي للسفريات", fetchWithAuth }: VisaWhatsAppModalProps) {
  const [recipientType, setRecipientType] = useState<"customer" | "passenger" | "embassy" | "office" | "custom">("customer");
  const [selectedLang, setSelectedLang] = useState<"auto" | VisaLangCode>("auto");
  const [customPhone, setCustomPhone] = useState("");
  const [templateType, setTemplateType] = useState("approved");
  const [messageText, setMessageText] = useState("");
  const [copied, setCopied] = useState(false);
  const [lastResult, setLastResult] = useState<{ wa_link?: string; dispatched?: boolean; message?: string } | null>(null);

  // Recipient resolution
  const resolvedPhone = (() => {
    if (recipientType === "custom") return customPhone;
    if (recipientType === "passenger") return visa?.passenger_phone || visa?.customer_phone || "";
    if (recipientType === "embassy") return visa?.embassy_whatsapp || visa?.embassy_whatsapp_number || visa?.embassy_phone || "";
    if (recipientType === "office") return visa?.supplier_office_whatsapp || visa?.supplier_office_phone || "";
    return visa?.customer_phone || visa?.passenger_phone || "";
  })();

  const resolvedName = (() => {
    if (recipientType === "custom") return "رقم مخصص";
    if (recipientType === "passenger") return visa?.passenger_name_ar || visa?.passenger_name_en || visa?.customer_name || "المسافر";
    if (recipientType === "embassy") return visa?.embassy_name || "السفارة / القنصلية الموقرة";
    if (recipientType === "office") return visa?.supplier_office_official_name || visa?.supplier_office_name || "المكتب المعتمد";
    return visa?.customer_name || "العميل الكريم";
  })();

  // Automatic Language Detection based on recipient type (Customer/Passenger Nationality OR Embassy/Office Country)
  const autoLangInfo = (() => {
    if (!visa) return { lang: "ar" as VisaLangCode, reason: "العربية (افتراضي)" };
    if (recipientType === "embassy") {
      const targetCountry = visa.embassy_country || visa.country || "";
      const lang = detectLanguageFromCountry(targetCountry);
      const meta = VISA_LANGUAGE_OPTIONS.find(o => o.code === lang);
      return {
        lang,
        reason: `فحص بلد السفارة (${targetCountry || "غير محدد"}) ← ${meta?.flag || ""} ${meta?.labelAr || lang}`
      };
    }
    if (recipientType === "office") {
      const targetCountry = visa.country || "";
      const lang = detectLanguageFromCountry(targetCountry);
      const meta = VISA_LANGUAGE_OPTIONS.find(o => o.code === lang);
      return {
        lang,
        reason: `فحص وجهة المعاملة/المورد (${targetCountry || "غير محدد"}) ← ${meta?.flag || ""} ${meta?.labelAr || lang}`
      };
    }
    const nat =
      recipientType === "passenger"
        ? (visa.passenger_nationality || visa.customer_nationality || visa.customer_country || "")
        : (visa.customer_nationality || visa.passenger_nationality || visa.customer_country || "");
    const lang = detectLanguageFromNationality(nat);
    const meta = VISA_LANGUAGE_OPTIONS.find(o => o.code === lang);
    return {
      lang,
      reason: nat
        ? `فحص الجنسية (${nat}) ← ${meta?.flag || ""} ${meta?.labelAr || lang}`
        : `لم تُسجل جنسية غير عربية ← ${meta?.flag || ""} ${meta?.labelAr || "العربية"}`
    };
  })();

  const effectiveLang: VisaLangCode = selectedLang === "auto" ? autoLangInfo.lang : selectedLang;

  // Generate template text based on selection & language
  useEffect(() => {
    if (!visa) return;

    const paxName = visa.passenger_name_ar || visa.passenger_name_en || visa.customer_name || "المسافر الكريم";
    const vType = visa.visa_type || "التأشيرة";
    const vCountry = visa.country || "السعودية";
    const vNo = visa.issued_visa_number || visa.visa_number || "";
    const voucherNo = visa.service_voucher_no || visa.visa_number || "";

    let text = "";
    if (templateType === "missing_docs" && recipientType !== "embassy" && recipientType !== "office") {
      const docs = visa.missing_docs || (effectiveLang === "ar" ? "تحديث صورة الجواز / كشف حساب" : "Passport copy / Bank statement");
      if (effectiveLang === "tr") {
        text = `Sayın ${resolvedName} ⚠️\n${vType} (${vCountry}) vize işleminiz için eksik belgeler bulunmaktadır:\n• Gerekli Belgeler: ${docs}\nLütfen en kısa sürede tarafımıza iletiniz — ${agencyName}`;
      } else if (effectiveLang === "zh") {
        text = `尊敬的 ${resolvedName} ⚠️：\n您的 ${vCountry}（${vType}）签证申请尚需补充以下材料：\n• 缺失材料：${docs}\n请尽快提供以便按时递交审核 — ${agencyName}`;
      } else if (effectiveLang === "hi") {
        text = `प्रिय ${resolvedName} ⚠️,\nआपके ${vType} (${vCountry}) आवेदन के लिए निम्नलिखित दस्तावेज़ आवश्यक हैं:\n• आवश्यक दस्तावेज़: ${docs}\nकृपया शीघ्र उपलब्ध कराएं — ${agencyName}`;
      } else if (effectiveLang === "en") {
        text = `Dear ${resolvedName} ⚠️,\nWe kindly remind you that the following documents are required to complete your ${vType} (${vCountry}) application:\n• Required Documents: ${docs}\nPlease provide them as soon as possible — ${agencyName}`;
      } else {
        text = `عزيزنا ${resolvedName} ⚠️\nنحيطكم علماً بوجود مستندات مطلوبة لاستكمال معاملة ${vType}:\nالمستندات المطلوبة: ${docs}\nيرجى سرعة تزويدنا بها لضمان إرسال الجواز في الموعد المحدد.\n- ${agencyName}`;
      }
    } else {
      text = buildFrontendVisaWhatsAppMessage({
        lang: effectiveLang,
        recipientType,
        templateType,
        recipientName: resolvedName,
        passengerName: paxName,
        country: vCountry,
        visaType: vType,
        passportNo: visa.passport_number || "---",
        applicationNo: voucherNo,
        issuedVisaNo: vNo,
        status: visa.status || "under_process",
        rejectionReason: visa.rejection_reason || undefined,
        embassyName: visa.embassy_name || undefined,
        officeName: resolvedName,
        agencyName,
      });
    }

    setMessageText(text);
    setLastResult(null);
  }, [visa, recipientType, templateType, effectiveLang, agencyName, resolvedName]);

  const sendMutation = useMutation({
    mutationFn: () =>
      fetchWithAuth(`/api/travel/visas/${visa.id}/send-whatsapp`, {
        method: "POST",
        body: JSON.stringify({
          recipient_type: recipientType,
          custom_phone: recipientType === "custom" ? customPhone : resolvedPhone,
          custom_message: messageText,
          template_type: templateType,
          language: selectedLang
        })
      }),
    onSuccess: (res: any) => {
      setLastResult(res);
      toast({
        title: res.dispatched ? "تم إرسال الرسالة عبر بوابة 4WhatsApp بنجاح! 📱✅" : "تم تجهيز رابط محادثة الواتساب بنجاح! 🔗",
        description: res.dispatched ? "تم التسليم الفوري عبر البوابة الرسمية" : "يمكنك الآن النقر لفتح المحادثة المباشرة في واتساب"
      });
    },
    onError: (err: any) => {
      toast({
        variant: "destructive",
        title: "تعذر الإرسال عبر البوابة",
        description: err.message || "حدث خطأ أثناء محاولة الإرسال."
      });
    }
  });

  const handleOpenDirectWhatsApp = () => {
    const phoneToUse = recipientType === "custom" ? customPhone : resolvedPhone;
    if (!phoneToUse) {
      toast({ variant: "destructive", title: "تنبيه", description: "يرجى إدخال رقم الواتساب أولاً." });
      return;
    }
    const clean = phoneToUse.replace(/[^\d]/g, "").replace(/^00/, "");
    const url = `https://wa.me/${clean}?text=${encodeURIComponent(messageText)}`;
    window.open(url, "_blank");
  };

  const handleCopyText = () => {
    navigator.clipboard.writeText(messageText);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
    toast({ title: "تم نسخ نص الرسالة إلى الحافظة! 📋" });
  };

  if (!visa) return null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl p-0 overflow-hidden" dir="rtl">
        <DialogHeader className="bg-gradient-to-r from-emerald-800 via-teal-900 to-slate-900 text-white p-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/20 border border-emerald-400/40 flex items-center justify-center text-emerald-300">
              <MessageCircle className="w-6 h-6" />
            </div>
            <div>
              <DialogTitle className="text-base font-bold text-white flex items-center gap-2">
                <span>إرسال إشعار واتساب لمعاملة التأشيرة</span>
                <span className="font-mono text-xs bg-emerald-950/60 text-emerald-300 px-2 py-0.5 rounded border border-emerald-700/50">
                  {visa.service_voucher_no || visa.visa_number}
                </span>
              </DialogTitle>
              <DialogDescription className="text-emerald-200/80 text-[11px]">
                بوابة 4WhatsApp المتطورة + محادثة فورية مباشرة مع العميل، المسافر، السفارة أو المكتب المعتمد
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <div className="p-4 space-y-3.5 bg-slate-50 text-xs">
          {/* Recipient Selection Tabs */}
          <div>
            <label className="font-bold text-slate-800 block mb-1.5">
              جهة الاستلام والمحادثة:
            </label>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
              <button
                type="button"
                onClick={() => setRecipientType("customer")}
                className={`py-2 px-2 rounded-lg font-bold text-[11px] flex flex-col items-center gap-1 border transition-all ${
                  recipientType === "customer"
                    ? "bg-emerald-700 text-white border-emerald-800 shadow-sm"
                    : "bg-white text-slate-700 border-slate-200 hover:bg-slate-100"
                }`}
              >
                <User className="w-3.5 h-3.5" />
                <span>العميل الدافع</span>
              </button>
              <button
                type="button"
                onClick={() => setRecipientType("passenger")}
                className={`py-2 px-2 rounded-lg font-bold text-[11px] flex flex-col items-center gap-1 border transition-all ${
                  recipientType === "passenger"
                    ? "bg-emerald-700 text-white border-emerald-800 shadow-sm"
                    : "bg-white text-slate-700 border-slate-200 hover:bg-slate-100"
                }`}
              >
                <User className="w-3.5 h-3.5 text-blue-500" />
                <span>المسافر المتقدم</span>
              </button>
              <button
                type="button"
                onClick={() => setRecipientType("embassy")}
                className={`py-2 px-2 rounded-lg font-bold text-[11px] flex flex-col items-center gap-1 border transition-all ${
                  recipientType === "embassy"
                    ? "bg-emerald-700 text-white border-emerald-800 shadow-sm"
                    : "bg-white text-slate-700 border-slate-200 hover:bg-slate-100"
                }`}
              >
                <Landmark className="w-3.5 h-3.5 text-amber-500" />
                <span>السفارة / القنصلية</span>
              </button>
              <button
                type="button"
                onClick={() => setRecipientType("office")}
                className={`py-2 px-2 rounded-lg font-bold text-[11px] flex flex-col items-center gap-1 border transition-all ${
                  recipientType === "office"
                    ? "bg-emerald-700 text-white border-emerald-800 shadow-sm"
                    : "bg-white text-slate-700 border-slate-200 hover:bg-slate-100"
                }`}
              >
                <Building2 className="w-3.5 h-3.5 text-indigo-500" />
                <span>المكتب المفوض</span>
              </button>
              <button
                type="button"
                onClick={() => setRecipientType("custom")}
                className={`py-2 px-2 rounded-lg font-bold text-[11px] flex flex-col items-center gap-1 border transition-all col-span-2 sm:col-span-1 ${
                  recipientType === "custom"
                    ? "bg-emerald-700 text-white border-emerald-800 shadow-sm"
                    : "bg-white text-slate-700 border-slate-200 hover:bg-slate-100"
                }`}
              >
                <Phone className="w-3.5 h-3.5" />
                <span>رقم مخصص</span>
              </button>
            </div>
          </div>

          {/* Target Info Badge */}
          <div className="bg-white p-2.5 rounded-lg border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <span className="text-slate-500 text-[10px] block">المستلم المعتمد:</span>
              <span className="font-bold text-slate-900 text-xs">{resolvedName}</span>
            </div>
            {recipientType === "custom" ? (
              <div className="w-full sm:w-56">
                <Input
                  placeholder="رقم الواتساب بالصيغة الدولية..."
                  value={customPhone}
                  onChange={e => setCustomPhone(e.target.value)}
                  className="h-8 text-xs font-mono text-left bg-emerald-50 border-emerald-300"
                  dir="ltr"
                />
              </div>
            ) : (
              <div className="text-left font-mono">
                <span className="text-slate-500 text-[10px] block">رقم الهاتف المسجل:</span>
                {resolvedPhone ? (
                  <span className="font-bold text-emerald-800 text-xs bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                    📱 {resolvedPhone}
                  </span>
                ) : (
                  <span className="font-bold text-rose-700 text-[10px] bg-rose-50 px-2 py-0.5 rounded border border-rose-200">
                    ⚠️ غير مسجل، يرجى كتابة الرقم
                  </span>
                )}
              </div>
            )}
          </div>

          {/* Language Auto-Detection & Selector */}
          <div className="bg-indigo-50/70 border border-indigo-200 rounded-lg p-2.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[11px] font-bold text-indigo-950">
                <Globe className="w-3.5 h-3.5 text-indigo-600" />
                <span>لغة الإشعار الذكية (حسب الجنسية / بلد السفارة):</span>
              </div>
              <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-white border border-indigo-200 text-indigo-800">
                {autoLangInfo.reason}
              </span>
            </div>
            <div className="flex flex-wrap gap-1">
              <button
                type="button"
                onClick={() => setSelectedLang("auto")}
                className={`px-2 py-1 rounded text-[10px] font-bold border transition ${
                  selectedLang === "auto"
                    ? "bg-indigo-700 text-white border-indigo-800"
                    : "bg-white text-slate-700 border-slate-200 hover:bg-indigo-50"
                }`}
              >
                ✨ تلقائي ذكي
              </button>
              {VISA_LANGUAGE_OPTIONS.map((opt) => (
                <button
                  key={opt.code}
                  type="button"
                  onClick={() => setSelectedLang(opt.code)}
                  className={`px-2 py-1 rounded text-[10px] font-bold border transition ${
                    selectedLang === opt.code
                      ? "bg-emerald-700 text-white border-emerald-800"
                      : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"
                  }`}
                >
                  {opt.flag} {opt.labelAr}
                </button>
              ))}
            </div>
          </div>

          {/* Template Selector (When targeting Customer / Passenger) */}
          {(recipientType === "customer" || recipientType === "passenger" || recipientType === "custom") && (
            <div>
              <label className="font-bold text-slate-700 block mb-1">
                قوالب الرسائل الجاهزة وفق مرحلة المعاملة:
              </label>
              <select
                value={templateType}
                onChange={e => setTemplateType(e.target.value)}
                className="flex h-8 w-full rounded-md border border-input bg-white px-2 py-1 text-xs font-bold text-slate-800"
              >
                <option value="approved">🎉 صدور التأشيرة بنجاح (الموافقة)</option>
                <option value="new_application">📝 استلام الطلب وتأكيد المعاملة في المكتب</option>
                <option value="sent_to_embassy">✈️ إرسال الجواز إلى السفارة/القنصلية</option>
                <option value="missing_docs">⚠️ تنبيه بنواقص ومستندات مطلوبة</option>
                <option value="delivered">🤝 تأكيد تسليم المعاملة للعميل</option>
                <option value="rejected">❌ إشعار بالرفض وأسباب الرفض</option>
                <option value="general_update">ℹ️ تحديث عام حول مسار المعاملة</option>
              </select>
            </div>
          )}

          {/* Message Textarea */}
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <label className="font-bold text-slate-700">نص رسالة الواتساب (قابل للتعديل):</label>
              <button
                type="button"
                onClick={handleCopyText}
                className="text-[10px] text-slate-500 hover:text-slate-800 flex items-center gap-1 font-bold"
              >
                {copied ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                {copied ? "تم النسخ" : "نسخ النص"}
              </button>
            </div>
            <textarea
              rows={6}
              dir={effectiveLang === "ar" ? "rtl" : "ltr"}
              value={messageText}
              onChange={e => setMessageText(e.target.value)}
              className="w-full rounded-md border border-slate-300 bg-white p-2.5 text-xs font-sans leading-relaxed resize-none focus:outline-none focus:ring-1 focus:ring-emerald-500"
              placeholder="اكتب رسالة الواتساب هنا..."
            />
          </div>

          {/* Feedback & Result Card */}
          {lastResult && (
            <div className={`p-2.5 rounded-lg border text-xs flex items-center justify-between ${
              lastResult.dispatched ? "bg-emerald-50 border-emerald-300 text-emerald-900" : "bg-blue-50 border-blue-300 text-blue-900"
            }`}>
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>
                  {lastResult.dispatched
                    ? "تم إرسال الرسالة بنجاح عبر بوابة 4WhatsApp الرسمية 🚀"
                    : "تم تجهيز رابط المحادثة، انقر الزر لفتحها مباشرة 📲"}
                </span>
              </div>
              {lastResult.wa_link && (
                <a
                  href={lastResult.wa_link}
                  target="_blank"
                  rel="noreferrer"
                  className="font-bold underline flex items-center gap-1 text-[11px]"
                >
                  فتح المحادثة <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </div>
          )}

          <DialogFooter className="pt-2 gap-2 flex-col sm:flex-row">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              className="text-xs"
            >
              إغلاق
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={handleOpenDirectWhatsApp}
              className="border-emerald-600 text-emerald-800 hover:bg-emerald-50 font-bold text-xs gap-1.5"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              محادثة واتساب مباشرة (wa.me)
            </Button>
            <Button
              type="button"
              onClick={() => sendMutation.mutate()}
              disabled={sendMutation.isPending || !messageText.trim()}
              className="bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-xs gap-1.5 shadow"
            >
              <Send className="w-3.5 h-3.5" />
              {sendMutation.isPending ? "جاري الإرسال عبر البوابة..." : "إرسال عبر 4WhatsApp 🚀"}
            </Button>
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  );
}
