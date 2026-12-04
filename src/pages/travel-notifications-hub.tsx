import React, { useState, useEffect, useRef } from "react";
import QRCode from "qrcode";
import { AdminLayout } from "@/components/admin-layout";
import { WhatsAppGatewayTab } from "@/components/whatsapp-gateway-tab";
import { WhatsAppChatWorkspace } from "@/components/whatsapp/WhatsAppChatWorkspace";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  MessageSquare,
  Send,
  Bell,
  Clock,
  CheckCircle2,
  AlertCircle,
  Plus,
  RefreshCw,
  Phone,
  Sparkles,
  Layers,
  FileText,
  CheckCheck,
  Zap,
  KeyRound,
  Radio,
  Mail,
  Edit2,
  Trash2,
  Search,
  ExternalLink,
  ShieldCheck,
  Cpu,
  Eye,
  EyeOff,
  Copy,
  ArrowRight,
  CreditCard,
  Wallet,
  Receipt,
  Ticket,
  Luggage,
  Hotel,
  Globe,
  Bus,
  Compass,
  Coins,
  Check,
  Smartphone,
  CheckCircle,
  XCircle,
  BarChart3,
  HelpCircle,
  Activity,
  Pause,
  Play,
  SlidersHorizontal,
  FileSpreadsheet,
  UserCheck,
  ShoppingBag,
  Truck,
  Calendar,
  Users,
  AlertTriangle,
  QrCode,
  Scan,
  Wifi,
  BatteryCharging,
  Sliders,
  CheckSquare,
  ShieldAlert,
  Lock,
  Timer,
  Gauge,
  Info,
  ChevronLeft,
  Laptop,
  Monitor,
  Building2,
  Languages
} from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { useAgencyConfig } from "@/hooks/use-agency-config";
import { COUNTRY_CODES } from "@/constants/country-codes";
import {
  detectLanguageFromNationality,
  detectLanguageFromCountry,
  VISA_LANGUAGE_OPTIONS,
  buildFrontendVisaWhatsAppMessage,
  type VisaLangCode,
} from "@/lib/visaLanguage";
export { COUNTRY_CODES };

function fetchWithAuth<T>(url: string, options?: RequestInit): Promise<T> {
  const token = (typeof window !== "undefined" ? (sessionStorage.getItem("pos_token") || localStorage.getItem("pos_token")) : "") ?? "";
  return fetch(url, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      ...options?.headers
    }
  })
    .catch((netErr: any) => {
      throw new Error(`تعذر الاتصال بالخادم المحلي: ${netErr?.message || "يرجى التحقق من تشغيل خادم النظام"}`);
    })
    .then(async (r) => {
      if (!r.ok) {
        const rawText = await r.text().catch(() => "");
        let err: any = {};
        try { err = JSON.parse(rawText); } catch {}
        throw new Error(err.error || err.message || (rawText && rawText.length < 220 ? rawText : `حدث خطأ في الخادم (HTTP ${r.status})`));
      }
      return r.json();
    });
}

const MultilingualDispatcherCard: React.FC<{ agencyName: string; onSent: any }> = ({ agencyName, onSent }) => {
  const { toast } = useToast();
  const [recipientPhone, setRecipientPhone] = useState("");
  const [messageBody, setMessageBody] = useState("");

  return (
    <Card className="border-slate-200 shadow-md rounded-3xl overflow-hidden bg-white">
      <CardHeader className="border-b bg-slate-50/50 pb-4">
        <CardTitle className="text-base font-bold flex items-center gap-2">
          <Send className="w-5 h-5 text-teal-600" />
          <span>الإرسال الذكي متعدد اللغات (Multilingual Dispatcher)</span>
        </CardTitle>
        <CardDescription className="text-xs mt-0.5">
          إرسال رسائل واتساب سريعة متعددة اللغات للعملاء، الموردين، والسفارات عبر {agencyName}
        </CardDescription>
      </CardHeader>
      <CardContent className="p-6 space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="text-xs font-bold text-slate-700 block mb-1">رقم المستلم (واتساب)</label>
            <Input
              value={recipientPhone}
              onChange={(e) => setRecipientPhone(e.target.value)}
              placeholder="9665xxxxxxxx"
              className="text-xs h-9 rounded-xl"
            />
          </div>
          <div>
            <label className="text-xs font-bold text-slate-700 block mb-1">نص الرسالة</label>
            <Textarea
              value={messageBody}
              onChange={(e) => setMessageBody(e.target.value)}
              placeholder="اكتب نص الرسالة..."
              className="text-xs rounded-xl min-h-[80px]"
            />
          </div>
        </div>
        <div className="flex justify-end gap-2">
          <Button
            onClick={() => {
              if (!recipientPhone || !messageBody) {
                toast({ title: "يرجى إدخال رقم الهاتف ونص الرسالة", variant: "destructive" });
                return;
              }
              const url = `https://wa.me/${recipientPhone}?text=${encodeURIComponent(messageBody)}`;
              window.open(url, "_blank");
              toast({ title: "تم فتح واتساب للإرسال بنجاح" });
              onSent?.();
            }}
            className="bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold gap-2 h-9 px-4 rounded-xl"
          >
            <Send className="w-4 h-4" />
            <span>إرسال عبر واتساب</span>
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function EmbassyAutoSendTab(_props?: { agencyName?: string; onSent?: () => void }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [enabled, setEnabled] = useState(true);
  const [autoMode, setAutoMode] = useState<"auto" | "manual">("auto");
  const [sendOnOutward, setSendOnOutward] = useState(true);
  const [sendOnStatusChange, setSendOnStatusChange] = useState(true);
  const [followupEnabled, setFollowupEnabled] = useState(true);
  const [followupDays, setFollowupDays] = useState(3);
  const [attachPdf, setAttachPdf] = useState(true);
  const [autoDetectLanguage, setAutoDetectLanguage] = useState(true);
  const [template, setTemplate] = useState("تحية طيبة سعادة مسؤولي شؤون التأشيرات في {embassy_name} 🏛️\nنرفع لسعادتكم تفاصيل معاملة التأشيرة للمسافر: {passenger_name}\nنوع التأشيرة: {visa_type} | الدولة: {country}\nرقم الجواز: {passport_no} | رقم المعاملة: {application_number}\nالحالة الحالية: {status}\n- {agency_name}");

  const [testEmbassyId, setTestEmbassyId] = useState<string>("");
  const [testPhone, setTestPhone] = useState<string>("");
  const [testLang, setTestLang] = useState<"auto" | VisaLangCode>("auto");
  const [testCustomMsg, setTestCustomMsg] = useState<string>("");

  const { data: embassySettingsData, isLoading } = useQuery<any>({
    queryKey: ["travel-embassy-settings"],
    queryFn: () => fetchWithAuth<any>("/api/travel/notifications/embassy-settings"),
  });

  const embassiesList: any[] = Array.isArray(embassySettingsData?.embassies) ? embassySettingsData.embassies : [];

  useEffect(() => {
    const s = embassySettingsData?.settings;
    if (s) {
      setEnabled(Boolean(s.enable_embassy_auto_send));
      setAutoMode(s.embassy_dispatch_mode === "manual" ? "manual" : "auto");
      setSendOnOutward(Boolean(s.embassy_send_on_outward));
      setSendOnStatusChange(Boolean(s.embassy_send_on_status_change));
      setFollowupEnabled(Boolean(s.embassy_followup_enabled));
      setFollowupDays(Number(s.embassy_followup_days || 3));
      setAttachPdf(Boolean(s.embassy_attach_pdf));
      setAutoDetectLanguage(s.auto_detect_language !== undefined ? Boolean(s.auto_detect_language) : true);
      if (s.embassy_message_template) setTemplate(s.embassy_message_template);
    }
    if (embassiesList.length > 0 && !testEmbassyId) {
      setTestEmbassyId(String(embassiesList[0].id));
      setTestPhone(embassiesList[0].whatsapp_number || embassiesList[0].phone || "");
    }
  }, [embassySettingsData]);

  const selectedEmbassy = embassiesList.find((e) => String(e.id) === String(testEmbassyId));
  const detectedEmbLang: VisaLangCode =
    testLang !== "auto" ? testLang : detectLanguageFromCountry(selectedEmbassy?.country || "");
  const detectedEmbMeta = VISA_LANGUAGE_OPTIONS.find((l) => l.code === detectedEmbLang) || VISA_LANGUAGE_OPTIONS[0];

  const saveSettingsMutation = useMutation({
    mutationFn: () =>
      fetchWithAuth<any>("/api/travel/notifications/embassy-settings", {
        method: "PUT",
        body: JSON.stringify({
          enable_embassy_auto_send: enabled,
          embassy_dispatch_mode: autoMode,
          embassy_send_on_outward: sendOnOutward,
          embassy_send_on_status_change: sendOnStatusChange,
          embassy_followup_enabled: followupEnabled,
          embassy_followup_days: followupDays,
          embassy_message_template: template,
          embassy_attach_pdf: attachPdf,
          auto_detect_language: autoDetectLanguage,
        }),
      }),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["travel-embassy-settings"] });
      toast({
        title: "✓ تم حفظ إعدادات الإرسال التلقائي للسفارات",
        description: res?.message || "تم تحديث إعدادات محرك السفارات واللغات بنجاح",
      });
    },
    onError: (err: any) =>
      toast({ title: "خطأ في حفظ الإعدادات", description: err.message, variant: "destructive" }),
  });

  const testEmbassySendMutation = useMutation({
    mutationFn: () =>
      fetchWithAuth<any>("/api/travel/notifications/embassy-test-send", {
        method: "POST",
        body: JSON.stringify({
          embassy_id: testEmbassyId ? Number(testEmbassyId) : undefined,
          custom_phone: testPhone || undefined,
          custom_message: testCustomMsg.trim() || undefined,
          force_send: true,
          language: testLang,
        }),
      }),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["notification-logs"] });
      toast({
        title: res?.dispatched ? "✓ تم الإرسال التجريبي للسفارة بنجاح" : "✓ تم تسجيل الرسالة في السجل",
        description: `${res?.message || ""} (اللغة المستخدمة: ${String(res?.detected_language || detectedEmbLang).toUpperCase()})`,
      });
    },
    onError: (err: any) =>
      toast({ title: "تعذر إرسال رسالة الاختبار للسفارة", description: err.message, variant: "destructive" }),
  });

  return (
    <div className="space-y-6">
      <div className="bg-slate-900 border border-slate-800 text-white rounded-3xl p-6 shadow-xl flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <h3 className="text-base font-black flex items-center gap-2 text-indigo-400">
            <Building2 className="w-5 h-5 text-indigo-400" />
            <span>ضبط الإرسال الأوتوماتيكي للسفارات والموردين (Embassy Auto Dispatch Engine)</span>
          </h3>
          <p className="text-xs text-slate-300 mt-1 max-w-2xl leading-relaxed">
            التحكم في إرسال المستندات والتأشيرات آلياً عبر واتساب إلى السفارات والمكاتب المفوضة مع فحص بلد السفارة وجنسية العميل وتوليد الرسالة بلغة البلد تلقائياً (الصينية، التركية، الهندية، الإنجليزية، العربية).
          </p>
        </div>
        <Button
          onClick={() => saveSettingsMutation.mutate()}
          disabled={saveSettingsMutation.isPending || isLoading}
          className="bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs gap-1.5 shadow-md rounded-xl"
        >
          <CheckCircle2 className="w-4 h-4" />
          <span>{saveSettingsMutation.isPending ? "جاري الحفظ..." : "حفظ إعدادات الإرسال"}</span>
        </Button>
      </div>

      <Card className="border border-slate-800 bg-slate-900/60 text-white rounded-3xl p-6 shadow-xl space-y-6">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          <div className="space-y-2">
            <label className="text-xs font-bold text-slate-300">حالة الإرسال الأوتوماتيكي للسفارات</label>
            <select
              value={enabled ? "yes" : "no"}
              onChange={(e) => setEnabled(e.target.value === "yes")}
              className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-indigo-500"
            >
              <option value="yes">تفعيل الإرسال الأوتوماتيكي الفوري نشط (Active)</option>
              <option value="no">إيقاف مؤقت (Paused)</option>
            </select>
          </div>

          <div className="space-y-2">
            <label className="text-xs font-bold text-slate-300">طريقة الإرسال (Mode)</label>
            <select
              value={autoMode}
              onChange={(e) => setAutoMode(e.target.value === "manual" ? "manual" : "auto")}
              className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-indigo-500"
            >
              <option value="auto">إرسال أوتوماتيكي بالكامل عند اعتماد المعاملة</option>
              <option value="manual">مراجعة يدوية قبل الإرسال (قائمة انتظار واتساب)</option>
            </select>
          </div>

          <div className="space-y-2">
            <label className="text-xs font-bold text-emerald-300 flex items-center gap-1.5">
              <Languages className="w-4 h-4" />
              <span>فحص اللغة تلقائياً حسب البلد والجنسية</span>
            </label>
            <select
              value={autoDetectLanguage ? "yes" : "no"}
              onChange={(e) => setAutoDetectLanguage(e.target.value === "yes")}
              className="w-full bg-slate-950 border border-emerald-700/60 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
            >
              <option value="yes">مفعّل: إرسال كل سفارة وعميل بلغة بلده/جنسيته تلقائياً ✓</option>
              <option value="no">معطّل: الإرسال بالقالب العربي الافتراضي فقط</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 bg-slate-950/60 border border-slate-800 rounded-2xl p-4 text-xs">
          <label className="flex items-center gap-2 cursor-pointer">
            <input type="checkbox" checked={sendOnOutward} onChange={(e) => setSendOnOutward(e.target.checked)} className="rounded" />
            <span className="text-slate-200 font-bold">إرسال تلقائي عند التصدير للسفارة</span>
          </label>
          <label className="flex items-center gap-2 cursor-pointer">
            <input type="checkbox" checked={sendOnStatusChange} onChange={(e) => setSendOnStatusChange(e.target.checked)} className="rounded" />
            <span className="text-slate-200 font-bold">إشعار السفارة عند تحديث الحالة</span>
          </label>
          <label className="flex items-center gap-2 cursor-pointer">
            <input type="checkbox" checked={followupEnabled} onChange={(e) => setFollowupEnabled(e.target.checked)} className="rounded" />
            <span className="text-slate-200 font-bold">متابعة تلقائية كل ({followupDays}) أيام</span>
          </label>
          <label className="flex items-center gap-2 cursor-pointer">
            <input type="checkbox" checked={attachPdf} onChange={(e) => setAttachPdf(e.target.checked)} className="rounded" />
            <span className="text-slate-200 font-bold">إرفاق بيانات السند PDF تلقائياً</span>
          </label>
        </div>

        <div className="bg-emerald-950/30 border border-emerald-800/50 rounded-2xl p-4 text-[11px] text-emerald-200 leading-relaxed">
          <div className="font-black text-emerald-300 mb-1 flex items-center gap-1.5">
            <Globe className="w-4 h-4" />
            <span>قاعدة الترجمة الذكية التلقائية للسفارات والعملاء:</span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 mt-2">
            <span className="bg-slate-950/70 px-2.5 py-1.5 rounded-lg border border-slate-800">🇹🇷 تركيا / تركي → التركية</span>
            <span className="bg-slate-950/70 px-2.5 py-1.5 rounded-lg border border-slate-800">🇨🇳 الصين / صيني → الصينية</span>
            <span className="bg-slate-950/70 px-2.5 py-1.5 rounded-lg border border-slate-800">🇮🇳 الهند / هندي → الهندية</span>
            <span className="bg-slate-950/70 px-2.5 py-1.5 rounded-lg border border-slate-800">🇺🇸 أمريكا / أوروبا → الإنجليزية</span>
            <span className="bg-slate-950/70 px-2.5 py-1.5 rounded-lg border border-slate-800">🇸🇦 الدول العربية → العربية</span>
          </div>
        </div>

        <div className="space-y-2">
          <label className="text-xs font-bold text-slate-300">قالب الرسالة الافتراضي للسفارات (عند اللغة العربية)</label>
          <Textarea
            value={template}
            onChange={(e) => setTemplate(e.target.value)}
            rows={4}
            className="w-full bg-slate-950 border border-slate-800 rounded-xl p-3 text-sm text-white focus:outline-none focus:border-indigo-500"
          />
          <p className="text-[11px] text-slate-400">
            المتغيرات المتاحة: <code className="text-indigo-300">{'{embassy_name}'}</code>, <code className="text-indigo-300">{'{passenger_name}'}</code>, <code className="text-indigo-300">{'{country}'}</code>, <code className="text-indigo-300">{'{passport_no}'}</code>, <code className="text-indigo-300">{'{visa_type}'}</code>, <code className="text-indigo-300">{'{application_number}'}</code>, <code className="text-indigo-300">{'{status}'}</code>
          </p>
        </div>
      </Card>

      {/* Embassy Live Language Test Send Panel */}
      <Card className="border border-slate-800 bg-slate-900/70 text-white rounded-3xl p-6 shadow-xl space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <h4 className="text-sm font-black text-amber-300 flex items-center gap-2">
              <Send className="w-4 h-4" />
              <span>اختبار فحص بلد السفارة والإرسال الفوري بلغة الدولة</span>
            </h4>
            <p className="text-[11px] text-slate-400 mt-0.5">
              اختر أي سفارة مسجلة في النظام ليتحقق النظام من دولتها ويولد رسالة واتساب رسمية بلغة تلك الدولة فوراً.
            </p>
          </div>
          <Badge className="bg-indigo-500/20 text-indigo-200 border border-indigo-400/30 text-xs px-3 py-1">
            {detectedEmbMeta.flag} اللغة المكتشفة: {detectedEmbMeta.labelAr}
          </Badge>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="space-y-1.5">
            <label className="text-xs font-bold text-slate-300">اختيار السفارة / القنصلية</label>
            <select
              value={testEmbassyId}
              onChange={(e) => {
                const nextId = e.target.value;
                setTestEmbassyId(nextId);
                const found = embassiesList.find((em) => String(em.id) === String(nextId));
                if (found) setTestPhone(found.whatsapp_number || found.phone || "");
              }}
              className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white"
            >
              {embassiesList.length === 0 ? (
                <option value="">لا توجد سفارات مسجلة — أدخل الرقم يدوياً</option>
              ) : (
                embassiesList.map((emb) => {
                  const embLang = detectLanguageFromCountry(emb.country);
                  const embMeta = VISA_LANGUAGE_OPTIONS.find((l) => l.code === embLang);
                  return (
                    <option key={emb.id} value={emb.id}>
                      {emb.name} ({emb.country || "غير محدد"}) — {embMeta?.flag} {embMeta?.nativeLabel}
                    </option>
                  );
                })
              )}
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-bold text-slate-300">رقم واتساب السفارة</label>
            <Input
              value={testPhone}
              onChange={(e) => setTestPhone(e.target.value)}
              placeholder="مثال: 903120000000 أو 861000000000"
              dir="ltr"
              className="bg-slate-950 border-slate-800 text-white font-mono text-xs rounded-xl"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-bold text-slate-300">لغة الإرسال</label>
            <select
              value={testLang}
              onChange={(e) => setTestLang(e.target.value as any)}
              className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white"
            >
              <option value="auto">✨ تلقائي حسب بلد السفارة ({detectedEmbMeta.flag} {detectedEmbMeta.nativeLabel})</option>
              {VISA_LANGUAGE_OPTIONS.map((opt) => (
                <option key={opt.code} value={opt.code}>
                  {opt.flag} {opt.labelAr}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-bold text-slate-300">رسالة مخصصة (اختياري — اتركه فارغاً لتوليد الرسالة بلغة السفارة تلقائياً)</label>
          <Textarea
            value={testCustomMsg}
            onChange={(e) => setTestCustomMsg(e.target.value)}
            rows={2}
            placeholder="اتركه فارغاً ليقوم النظام بصياغة الرسالة الرسمية بلغة بلد السفارة تلقائياً..."
            className="bg-slate-950 border-slate-800 text-white text-xs rounded-xl"
          />
        </div>

        <div className="flex justify-end">
          <Button
            type="button"
            onClick={() => testEmbassySendMutation.mutate()}
            disabled={testEmbassySendMutation.isPending}
            className="bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs gap-2 rounded-xl px-5"
          >
            <Send className="w-4 h-4" />
            <span>{testEmbassySendMutation.isPending ? "جاري الإرسال..." : "تجربة الإرسال للسفارة بلغة بلدها 🚀"}</span>
          </Button>
        </div>
      </Card>
    </div>
  );
}

// Department configuration map
const DEPARTMENTS: Record<string, { label: string; icon: any; color: string; badgeClass: string }> = {
  travel: {
    label: "السفريات والحجوزات",
    icon: Ticket,
    color: "blue",
    badgeClass: "bg-blue-50 text-blue-700 border-blue-200"
  },
  pos: {
    label: "المبيعات ونقاط البيع POS",
    icon: Receipt,
    color: "amber",
    badgeClass: "bg-amber-50 text-amber-700 border-amber-200"
  },
  accounting: {
    label: "الحسابات والمالية",
    icon: Wallet,
    color: "emerald",
    badgeClass: "bg-emerald-50 text-emerald-700 border-emerald-200"
  },
  hr: {
    label: "الموارد البشرية والرواتب",
    icon: UserCheck,
    color: "purple",
    badgeClass: "bg-purple-50 text-purple-700 border-purple-200"
  },
  crm: {
    label: "العملاء والعلاقات العامة",
    icon: Users,
    color: "rose",
    badgeClass: "bg-rose-50 text-rose-700 border-rose-200"
  }
};

export default function TravelNotificationsHubPage() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { agencyName, phone: agencyPhone, address: agencyAddress, currency } = useAgencyConfig();
  const [activeTab, setActiveTab] = useState<
    "meta_connect" | "whatsapp_chat" | "embassy_auto" | "automations" | "templates" | "instant_send" | "billing" | "logs"
  >("meta_connect");
  const [chatInitialPhone, setChatInitialPhone] = useState<string>("");

  useEffect(() => {
    if (typeof window !== "undefined") {
      const sp = new URLSearchParams(window.location.search);
      const t = sp.get("tab");
      const p = sp.get("phone");
      if (t === "whatsapp_chat" || t === "embassy_auto") {
        setActiveTab(t as any);
      }
      if (p) {
        setChatInitialPhone(p);
      }
      const handleNavEvt = (e: any) => {
        const detail = e?.detail || {};
        if (detail.href) {
          const u = new URL(detail.href, window.location.origin);
          const subT = u.searchParams.get("tab");
          const subP = u.searchParams.get("phone");
          if (subT) setActiveTab(subT as any);
          if (subP) setChatInitialPhone(subP);
        }
      };
      window.addEventListener("omnifly:notification-navigate", handleNavEvt);
      return () => window.removeEventListener("omnifly:notification-navigate", handleNavEvt);
    }
  }, []);

  // Connection Mode State: 4WhatsApp (Enterprise Gateway) vs QR Code vs Meta Cloud API
  const [connectionMode, setConnectionMode] = useState<"4whatsapp" | "qr_code" | "embedded">("4whatsapp");

  // ══════════════════════════════════════════════════════════════════════════
  // 4WHATSAPP ENTERPRISE AGENT GATEWAY STATE (https://api2.4whatsapp.com/api/Agent_Client)
  // ══════════════════════════════════════════════════════════════════════════
  const [fourWaForm, setFourWaForm] = useState({
    company_code: "",
    username: "",
    password: "",
    phone_number: "",
    country_code: "967", // Default Yemen +967 YE
    api_endpoint: "https://api2.4whatsapp.com/api/Agent_Client_"
  });
  const [showFourWaPassword, setShowFourWaPassword] = useState(false);
  const [fourWaStatus, setFourWaStatus] = useState<"pending_login" | "ready_for_scan" | "connected">("pending_login");
  const [isEditingFourWaCreds, setIsEditingFourWaCreds] = useState<boolean>(false);
  const [fourWaQrDataUrl, setFourWaQrDataUrl] = useState<string>("");
  const [fourWaPairingCode, setFourWaPairingCode] = useState<string>("");
  const [fourWaSecondsLeft, setFourWaSecondsLeft] = useState<number>(60);
  const [fourWaPhone, setFourWaPhone] = useState<string>("");
  const [fourWaCelebrationShown, setFourWaCelebrationShown] = useState<boolean>(false);
  const [fourWaTestPhone, setFourWaTestPhone] = useState<string>("");
  const [fourWaQuickTestPhone, setFourWaQuickTestPhone] = useState<string>("");
  const [fourWaTestMessage, setFourWaTestMessage] = useState<string>(
    `عزيزنا المسافر، مرحباً بك في ${agencyName} ✈️ نؤكد جاهزية خدمة الرسائل التلقائية عبر بوابة 4WhatsApp الرسمية بنجاح!`
  );
  const [fourWaAttachment, setFourWaAttachment] = useState<{ file: File; base64: string; name: string; type: string } | null>(null);
  const [fourWaFileDragging, setFourWaFileDragging] = useState(false);

  const handleFourWaFileSelect = (file?: File) => {
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) {
      toast({ title: "حجم الملف كبير", description: "الحد الأقصى للمرفق هو 10 ميجابايت", variant: "destructive" });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const resultStr = reader.result as string;
      const base64 = resultStr.includes(",") ? resultStr.split(",")[1] : resultStr;
      setFourWaAttachment({
        file,
        base64,
        name: file.name,
        type: file.type || "application/octet-stream"
      });
      toast({ title: "✓ تم إرفاق الملف بنجاح", description: `${file.name} (${(file.size / (1024 * 1024)).toFixed(2)} MB)` });
    };
    reader.readAsDataURL(file);
  };

  // ══════════════════════════════════════════════════════════════════════════
  // DYNAMIC WHATSAPP WEB AUTO-URL DISPATCHER STATE
  // ══════════════════════════════════════════════════════════════════════════
  const [autoLinkPhone, setAutoLinkPhone] = useState<string>("");
  const [autoLinkCustomerName, setAutoLinkCustomerName] = useState<string>("");
  const [autoLinkMessage, setAutoLinkMessage] = useState<string>(
`عزيزنا العميل المحترم 🌟
مرفق لكم كشف تقرير المسافرين والمعتمرين المسجلين بوكالتكم.
شكراً لتعاملكم مع ${agencyName} ✈️.`
  );

  const generateWhatsAppWebUrl = (phone: string, text: string) => {
    const clean = (phone || "").replace(/\D/g, "");
    const encoded = encodeURIComponent(text || "");
    return `https://web.whatsapp.com/send/?phone=${clean}&text=${encoded}&type=phone_number&app_absent=0`;
  };

  const [qrStatus, setQrStatus] = useState<"connected" | "waiting_scan" | "generating">("connected");
  const [qrPhone, setQrPhone] = useState("");
  const [qrPairingCode, setQrPairingCode] = useState("OF99-TR72");
  const [qrViewMethod, setQrViewMethod] = useState<"qr" | "code">("qr");

  // Real QR Code Data URL generated by the 'qrcode' library
  const [realQrDataUrl, setRealQrDataUrl] = useState<string>("");
  const [selectedCountryCode, setSelectedCountryCode] = useState<string>("967");
  const [inputLocalPhone, setInputLocalPhone] = useState<string>("");
  const [pairingNotice, setPairingNotice] = useState<string>("");

  // Anti-Ban & Rate-Limiter Shield State
  const [antiBanEnabled, setAntiBanEnabled] = useState(true);
  const [antiBanPacing, setAntiBanPacing] = useState(4); // delay in seconds
  const [antiBanDailyLimit, setAntiBanDailyLimit] = useState(300);
  const [autoReconnectEnabled, setAutoReconnectEnabled] = useState(true);
  const [qrSecondsLeft, setQrSecondsLeft] = useState(60);
  // Official WhatsApp Web Integration & Station State
  const [keepLoggedIn, setKeepLoggedIn] = useState(true);
  const [qrActiveView, setQrActiveView] = useState<"desktop_portal" | "live_station" | "official_card" | "methods_guide" | "api_browser_guide">("desktop_portal");
  const [stationIframeKey, setStationIframeKey] = useState(1);
  const [popupTestStatus, setPopupTestStatus] = useState<"not_tested" | "allowed" | "blocked">("not_tested");
  const [notificationStatus, setNotificationStatus] = useState<string>(() => {
    try {
      return typeof window !== "undefined" && "Notification" in window ? Notification.permission : "default";
    } catch {
      return "default";
    }
  });
  const [webDirectPhone, setWebDirectPhone] = useState("");
  const [webDirectText, setWebDirectText] = useState(`مرحباً بك، هذه رسالة تأكيد الحجز وإشعار المعاملة من ${agencyName} ✈️`);

  // WhatsApp Desktop & Meta Portal Direct Access State
  const [desktopPhone, setDesktopPhone] = useState("");
  const [desktopMessage, setDesktopMessage] = useState(
    `عزيزنا المسافر، نؤكد لكم إصدار تذكرة السفر بنجاح عبر ${agencyName} ✈️\nنتمنى لكم رحلة ممتعة وآمنة!`
  );

  // Sync business name & contact details dynamically when updated from General Settings
  useEffect(() => {
    const sigLines = [
      agencyName ? `🏢 ${agencyName}` : "",
      agencyAddress ? `📍 ${agencyAddress}` : "",
      agencyPhone ? `📞 للتواصل: ${agencyPhone}` : ""
    ].filter(Boolean).join("\n");

    if (agencyName) {
      setFourWaTestMessage(
        `عزيزنا المسافر، مرحباً بك في ${agencyName} ✈️ نؤكد جاهزية خدمة الرسائل التلقائية عبر بوابة 4WhatsApp الرسمية بنجاح!${sigLines ? `\n${sigLines}` : ""}`
      );
      setAutoLinkMessage(
`عزيزنا العميل المحترم 🌟
مرفق لكم كشف تقرير المسافرين والمعتمرين المسجلين.
شكراً لتعاملكم مع ${agencyName} ✈️${sigLines ? `\n${sigLines}` : ""}`
      );
      setWebDirectText(`مرحباً بك، هذه رسالة تأكيد الحجز وإشعار المعاملة من ${agencyName} ✈️`);
      setDesktopMessage(
        `عزيزنا المسافر، نؤكد لكم إصدار تذكرة السفر بنجاح عبر ${agencyName} ✈️\nنتمنى لكم رحلة ممتعة وآمنة!`
      );
      setMetaForm((prev) => ({
        ...prev,
        business_name: agencyName
      }));
      setSendForm((prev) => ({
        ...prev,
        message_body: `عزيزنا المسافر 👋
يسعدنا إبلاغك بتأكيد حجز رحلتك بنجاح ✈️
نتمنى لكم رحلة سعيدة وموفقة! 🌟
${sigLines}`
      }));
    }
    if (agencyPhone) {
      setFourWaTestPhone((prev) => prev || agencyPhone.replace(/\D/g, ""));
      setFourWaQuickTestPhone((prev) => prev || agencyPhone.replace(/\D/g, ""));
      setAutoLinkPhone((prev) => prev || agencyPhone.replace(/\D/g, ""));
      setWebDirectPhone((prev) => prev || agencyPhone.replace(/\D/g, ""));
      setDesktopPhone((prev) => prev || agencyPhone.replace(/\D/g, ""));
      setQrTestPhone((prev) => prev || agencyPhone.replace(/\D/g, ""));
      setTestSendPhone((prev) => prev || agencyPhone.replace(/\D/g, ""));
    }
  }, [agencyName, agencyPhone, agencyAddress]);
  const [desktopLaunchStatus, setDesktopLaunchStatus] = useState<"idle" | "launched">("idle");

  // Native WhatsApp Desktop Protocol Launcher (whatsapp://)
  const launchWhatsAppDesktop = (phone: string = "", text: string = "") => {
    const cleanPhone = (phone || "").replace(/\D/g, "");
    const encodedText = encodeURIComponent(text || "");
    const desktopProtocolUrl = cleanPhone
      ? `whatsapp://send?phone=${cleanPhone}&text=${encodedText}`
      : `whatsapp://app`;

    try {
      const a = document.createElement("a");
      a.href = desktopProtocolUrl;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } catch {
      try {
        window.open(desktopProtocolUrl, "_blank");
      } catch {}
    }
    setDesktopLaunchStatus("launched");

    toast({
      title: "💻 جاري استدعاء تطبيق واتساب للكمبيوتر...",
      description: cleanPhone
        ? `يتم الآن فتح المحادثة مباشرة داخل تطبيق واتساب المكتبي للرقم: ${cleanPhone}`
        : "يتم فتح تطبيق واتساب المثبت على جهاز الكمبيوتر مباشرة بنجاح."
    });
  };

  // Direct Windows Store / Web Download for WhatsApp Desktop
  const openWhatsAppStoreInstall = () => {
    try {
      window.open("https://www.whatsapp.com/download", "_blank");
    } catch {}
    toast({
      title: "🛍️ جاري فتح صفحة تثبيت WhatsApp Desktop",
      description: "يمكنك تثبيت تطبيق واتساب للكمبيوتر بضغطة واحدة من الموقع الرسمي."
    });
  };

  // Meta Portal Linking & Device Pairing
  const openPortalWhatsApp = () => {
    window.open("https://portal.facebook.com", "_blank");
    toast({
      title: "📟 فتح إدارة ومزامنة أجهزة Meta Portal",
      description: "امسح الرمز المعروض في شاشة جهاز Portal عبر هاتفك: الإعدادات > الأجهزة المرتبطة > ربط جهاز."
    });
  };

  const testBrowserPopups = () => {
    try {
      const testWin = window.open("about:blank", "popupTestWin", "width=200,height=200");
      if (testWin && !testWin.closed) {
        testWin.close();
        setPopupTestStatus("allowed");
        toast({
          title: "✓ تم التحقق: النوافذ المنبثقة مسموحة في كروم!",
          description: "يمكنك تشغيل محطة واتساب ويب المستقلة بدون أي حجب من المتصفح."
        });
      } else {
        setPopupTestStatus("blocked");
        toast({
          title: "⚠️ النوافذ المنبثقة محجوبة في متصفحك",
          description: "يرجى النقر على أيقونة القفل أو الحظر بجوار عنوان الموقع في كروم واختيار 'سماح دائماً'.",
          variant: "destructive"
        });
      }
    } catch {
      setPopupTestStatus("blocked");
    }
  };

  const requestNotificationPerm = async () => {
    if (typeof Notification !== "undefined") {
      const perm = await Notification.requestPermission();
      setNotificationStatus(perm);
      if (perm === "granted") {
        toast({ title: "✓ تم تفعيل إشعارات سطح المكتب بنجاح!" });
      }
    }
  };

  // Open Official WhatsApp Web in a dedicated docked app window
  const openOfficialWhatsAppWeb = () => {
    const width = 1200;
    const height = 820;
    const left = Math.max(0, Math.floor((window.screen.width - width) / 2));
    const top = Math.max(0, Math.floor((window.screen.height - height) / 2));
    const win = window.open(
      "https://web.whatsapp.com/",
      "WhatsAppWebOfficialDock",
      `width=${width},height=${height},top=${top},left=${left},menubar=no,toolbar=no,location=yes,status=yes,resizable=yes,scrollbars=yes`
    );
    if (win) {
      win.focus();
      toast({
        title: "🟢 تم فتح محطة واتساب ويب الرسمية بنجاح!",
        description: "امسح رمز الباركود المعروض في نافذة واتساب ويب عبر كاميرا هاتفك للربط المباشر القانوني والآمن 100%."
      });
    } else {
      window.open("https://web.whatsapp.com/", "_blank");
    }
  };

  // Direct dispatch through active WhatsApp Web tab
  const handleOpenDirectWhatsAppWeb = (phone: string, text: string) => {
    const clean = (phone || "").replace(/\D/g, "");
    const encoded = encodeURIComponent(text || "");
    const targetUrl = clean ? `https://web.whatsapp.com/send?phone=${clean}&text=${encoded}` : `https://web.whatsapp.com/`;
    window.open(targetUrl, "_blank");
    toast({
      title: "🚀 جاري فتح المحادثة عبر واتساب ويب",
      description: `تم توجيه الرسالة مباشرة إلى صفحة واتساب ويب للرقم: ${clean || "الرئيسي"}`
    });
  };

  const [antiBanModalOpen, setAntiBanModalOpen] = useState(false);
  const [qrTestPhone, setQrTestPhone] = useState("");
  const [qrTestMessage, setQrTestMessage] = useState("");

  // Show/Hide Secrets
  const [showToken, setShowToken] = useState(false);
  const [showPin, setShowPin] = useState(false);

  // Embedded Signup 4-Step Interactive Progression State
  const [embeddedStep, setEmbeddedStep] = useState<1 | 2 | 3 | 4>(1);

  // Meta Setup Form State
  const [metaForm, setMetaForm] = useState({
    business_name: agencyName,
    phone_number: "",
    display_phone_number: "",
    email: "",
    country: "اليمن (+967)",
    waba_id: "",
    phone_number_id: "",
    app_id: "",
    access_token: "",
    webhook_verify_token: "",
    pin_code: "",
    tier: "10,000 Messages/Day",
    quality_rating: "GREEN"
  });

  // Verify PIN Form State
  const [pinInput, setPinInput] = useState("123456");

  // Onboarding Wizard Modal
  const [onboardingModalOpen, setOnboardingModalOpen] = useState(false);

  // Smart Credentials Importer Modal
  const [smartImportModalOpen, setSmartImportModalOpen] = useState(false);
  const [smartImportText, setSmartImportText] = useState("");

  // Automation Department Filter
  const [selectedDeptFilter, setSelectedDeptFilter] = useState<string>("all");
  const [automationSearch, setAutomationSearch] = useState("");

  // Edit Automation Message Modal State
  const [editRuleModalOpen, setEditRuleModalOpen] = useState(false);
  const [editingRule, setEditingRule] = useState<any>(null);
  const [customMessageDraft, setCustomMessageDraft] = useState("");
  const [ruleNameDraft, setRuleNameDraft] = useState("");
  const [ruleTimingDraft, setRuleTimingDraft] = useState("");
  const [ruleTimingModeDraft, setRuleTimingModeDraft] = useState<string>("immediate");
  const [ruleTimingTimeDraft, setRuleTimingTimeDraft] = useState<string>("22:00");
  const [ruleTimingDaysDraft, setRuleTimingDaysDraft] = useState<number>(0);
  const [ruleGatewayDraft, setRuleGatewayDraft] = useState<string>("4whatsapp");

  // Test Send Modal State
  const [testSendModalOpen, setTestSendModalOpen] = useState(false);
  const [testSendRule, setTestSendRule] = useState<any>(null);
  const [testSendPhone, setTestSendPhone] = useState("");

  // Instant Send Form
  const [sendForm, setSendForm] = useState({
    channel: "whatsapp",
    recipient_phone: "",
    recipient_name: "",
    template_code: "TPL-FLIGHT-CONFIRM",
    message_body: `عزيزنا المسافر 👋
يسعدنا إبلاغك بتأكيد حجز رحلتك بنجاح ✈️
نتمنى لكم رحلة سعيدة وموفقة! 🌟
${agencyName}`
  });

  // Multilingual Smart Dispatch State (Customer Nationality / Supplier / Embassy Country Detection)
  const [instantRecipientType, setInstantRecipientType] = useState<"customer" | "supplier" | "embassy">("customer");
  const [instantRecipientId, setInstantRecipientId] = useState<string>("");
  const [instantNationality, setInstantNationality] = useState<string>("");
  const [instantCountry, setInstantCountry] = useState<string>("");
  const [instantLanguage, setInstantLanguage] = useState<"auto" | VisaLangCode>("auto");
  const [instantTemplateType, setInstantTemplateType] = useState<
    "new_application" | "sent_to_embassy" | "approved" | "rejected" | "delivered" | "status_update"
  >("status_update");
  const [instantPassengerName, setInstantPassengerName] = useState<string>("");
  const [instantVisaType, setInstantVisaType] = useState<string>("تأشيرة سياحية / عمل");
  const [instantPassportNo, setInstantPassportNo] = useState<string>("");
  const [instantAppNo, setInstantAppNo] = useState<string>("");

  // Billing Request Form State
  const [billingForm, setBillingForm] = useState({
    client_name: "",
    client_phone: "",
    package_name: "باقة الأعمال المتقدمة (5,000 محادثة)",
    conversation_credits: 5000,
    amount: 650,
    currency: "SAR",
    notes: "شحن رصيد محادثات Meta WhatsApp Cloud الرسمية للمكتب",
    send_whatsapp: true
  });

  // Template preview selection
  const [selectedTemplateForPreview, setSelectedTemplateForPreview] = useState<any>(null);

  // Queries
  const { data: qrSessionData, isLoading: qrLoading, refetch: refetchQrSession } = useQuery<any>({
    queryKey: ["travel-qr-session"],
    queryFn: () => fetchWithAuth<any>("/api/travel/whatsapp/qr-session").then(res => res?.session ?? null)
  });

  useEffect(() => {
    if (qrSessionData) {
      setQrPhone(qrSessionData.display_phone_number || qrSessionData.phone_number || agencyPhone || "");
      setQrPairingCode(qrSessionData.pairing_code || "OF99-TR72");
      setQrStatus(qrSessionData.status as any || "connected");
      setAntiBanPacing(qrSessionData.pacing_delay_sec || 4);
      setAntiBanDailyLimit(qrSessionData.daily_limit || 300);
      setAntiBanEnabled(qrSessionData.anti_ban_mode === 1);
      setAutoReconnectEnabled(qrSessionData.auto_reconnect === 1);
    }
  }, [qrSessionData, agencyPhone]);

  // Generate real camera-scannable QR code whenever qrSessionData updates
  useEffect(() => {
    const rawQrString = qrSessionData?.qr_data || "2@0gJ3kK9XOmniflyWAAuthToken_MultiDeviceSecureNoiseHandshake";
    try {
      const toDataUrl = (QRCode as any)?.toDataURL || (QRCode as any)?.default?.toDataURL;
      if (typeof toDataUrl === "function") {
        toDataUrl(rawQrString, {
          width: 280,
          margin: 1,
          errorCorrectionLevel: "H",
          color: { dark: "#111b21", light: "#ffffff" },
        })
          .then((dataUrl: string) => setRealQrDataUrl(dataUrl))
          .catch(() => {});
      }
    } catch {}
  }, [qrSessionData?.qr_data]);

  // ─── 4WHATSAPP ENTERPRISE STATUS QUERY & QR CODE GENERATOR ───
  const fourWaFormRef = useRef(fourWaForm);
  useEffect(() => {
    fourWaFormRef.current = fourWaForm;
  }, [fourWaForm]);

  const buildFourWaCredentialPayload = () => {
    const f = fourWaFormRef.current as any;
    const payload: Record<string, any> = {};
    if (f.company_code?.trim()) payload.company_code = f.company_code.trim();
    if (f.username?.trim()) payload.username = f.username.trim();
    if (f.phone_number?.trim()) payload.phone_number = f.phone_number.trim();
    if (f.country_code?.trim()) payload.country_code = f.country_code.trim();
    if (f.api_endpoint?.trim()) payload.api_endpoint = f.api_endpoint.trim();
    const rawPass = f.password?.trim() || "";
    if (rawPass && rawPass !== "••••••••" && !/^\*+$/.test(rawPass)) {
      payload.password = rawPass;
    }
    return payload;
  };

  const renderServerQrValue = async (serverQr?: string | null): Promise<string> => {
    if (!serverQr || typeof serverQr !== "string") return "";
    const trimmed = serverQr.trim();
    if (trimmed.length <= 10) return "";
    if (trimmed.startsWith("data:image/")) return trimmed;
    if (trimmed.startsWith("https://") || trimmed.startsWith("http://")) return trimmed;
    if (trimmed.startsWith("iVBORw")) return `data:image/png;base64,${trimmed}`;
    if (trimmed.startsWith("/9j/")) return `data:image/jpeg;base64,${trimmed}`;
    if (trimmed.startsWith("R0lGOD")) return `data:image/gif;base64,${trimmed}`;
    if (trimmed.startsWith("UklGR")) return `data:image/webp;base64,${trimmed}`;
    if (trimmed.startsWith("PHN2Zy")) return `data:image/svg+xml;base64,${trimmed}`;

    try {
      const toDataUrl = (QRCode as any)?.toDataURL || (QRCode as any)?.default?.toDataURL;
      if (typeof toDataUrl === "function") {
        const dataUrl = await toDataUrl(trimmed, {
          width: 320,
          margin: 2,
          errorCorrectionLevel: "H",
          color: { dark: "#111b21", light: "#ffffff" },
        });
        return typeof dataUrl === "string" ? dataUrl : "";
      }
    } catch {
      return "";
    }
    return "";
  };

  const { data: fourWaData, isLoading: fourWaLoading, refetch: refetchFourWa } = useQuery<any>({
    queryKey: ["travel-4whatsapp-status"],
    queryFn: () => fetchWithAuth<any>("/api/travel/whatsapp/4whatsapp/status").then(res => res?.config ?? null),
    refetchInterval: fourWaStatus === "ready_for_scan" ? 6000 : false
  });

  useEffect(() => {
    if (fourWaData) {
      const nextStatus = fourWaData.session_status || "pending_login";
      setFourWaStatus(nextStatus);
      setFourWaPhone(fourWaData.display_phone_number || "");
      setFourWaPairingCode(fourWaData.pairing_code || "");
      if (nextStatus === "pending_login") {
        setFourWaQrDataUrl("");
      }
      setFourWaForm((prev: any) => ({
        ...prev,
        company_code: fourWaData.company_code || prev.company_code,
        username: fourWaData.username || prev.username,
        password: fourWaData.has_saved_password ? (prev.password || "••••••••") : (fourWaData.password || prev.password),
        phone_number: fourWaData.phone_number?.replace(new RegExp(`^${fourWaData.country_code || '967'}`), '') || prev.phone_number,
        country_code: fourWaData.country_code || "967",
        api_endpoint: fourWaData.api_endpoint || prev.api_endpoint || "https://api2.4whatsapp.com/api/Agent_Client_"
      }));
    }
  }, [fourWaData]);

  // Render authentic QR code received strictly from 4WhatsApp server (never wipe real QR when already present)
  useEffect(() => {
    let cancelled = false;
    const serverQr = fourWaData?.qr_data;
    if (!serverQr || typeof serverQr !== "string" || serverQr.trim().length <= 10 || fourWaData?.session_status === "pending_login") {
      setFourWaQrDataUrl("");
      return;
    }

    renderServerQrValue(serverQr).then((url) => {
      if (!cancelled) {
        setFourWaQrDataUrl(url);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [fourWaData?.qr_data, fourWaData?.session_status]);

  // 4WhatsApp 60-Second Auto Refresh Timer
  useEffect(() => {
    if (fourWaStatus !== "ready_for_scan") return;
    const timer = setInterval(() => {
      setFourWaSecondsLeft((prev) => {
        if (prev <= 1) {
          fetchWithAuth<any>("/api/travel/whatsapp/4whatsapp/generate-qr", {
            method: "POST",
            body: JSON.stringify(buildFourWaCredentialPayload())
          })
            .then(async (res) => {
              if (res?.already_linked || res?.linked) {
                setFourWaStatus("connected");
                setFourWaQrDataUrl("");
              } else if (res?.qr_data) {
                const url = await renderServerQrValue(res.qr_data);
                if (url) setFourWaQrDataUrl(url);
                if (res.pairing_code) setFourWaPairingCode(res.pairing_code);
                queryClient.setQueryData(["travel-4whatsapp-status"], (old: any) =>
                  old ? { ...old, session_status: "ready_for_scan", qr_data: res.qr_data, pairing_code: res.pairing_code || old.pairing_code } : old
                );
              }
              refetchFourWa();
            })
            .catch(() => {});
          return 60;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [fourWaStatus]);

  const { data: metaConfig, isLoading: metaLoading, refetch: refetchMeta } = useQuery<any>({
    queryKey: ["meta-cloud-config"],
    queryFn: () => fetchWithAuth<any>("/api/travel/notifications/meta-config")
  });

  useEffect(() => {
    if (metaConfig) {
      setMetaForm({
        business_name: metaConfig.business_name || agencyName,
        phone_number: metaConfig.phone_number || agencyPhone || "",
        display_phone_number: metaConfig.display_phone_number || agencyPhone || "",
        email: metaConfig.email || "",
        country: metaConfig.country || "اليمن (+967)",
        waba_id: metaConfig.waba_id || "",
        phone_number_id: metaConfig.phone_number_id || "",
        app_id: metaConfig.app_id || "",
        access_token: metaConfig.access_token || "",
        webhook_verify_token: metaConfig.webhook_verify_token || "",
        pin_code: metaConfig.pin_code || "",
        tier: metaConfig.tier || "10,000 Messages/Day",
        quality_rating: metaConfig.quality_rating || "GREEN"
      });
    }
  }, [metaConfig, agencyName, agencyPhone]);

  const { data: billingData, isLoading: billingLoading, refetch: refetchBilling } = useQuery<any>({
    queryKey: ["meta-billing-data"],
    queryFn: () => fetchWithAuth("/api/travel/notifications/meta-billing")
  });

  const { data: automations = [], isLoading: autoLoading, refetch: refetchAutomations } = useQuery<any[]>({
    queryKey: ["notification-automations"],
    queryFn: () => fetchWithAuth("/api/travel/notifications/automations")
  });

  const { data: templates = [], isLoading: tplLoading } = useQuery<any[]>({
    queryKey: ["notification-templates"],
    queryFn: async () => {
      const list = await fetchWithAuth<any[]>("/api/travel/notifications/templates");
      if (list && list.length > 0 && !selectedTemplateForPreview) {
        setSelectedTemplateForPreview(list[0]);
      }
      return list;
    }
  });

  const { data: logs = [], isLoading: logsLoading, refetch: refetchLogs } = useQuery<any[]>({
    queryKey: ["notification-logs"],
    queryFn: () => fetchWithAuth("/api/travel/notifications/logs")
  });

  // Multilingual Dispatch Directory Queries (Customers, Suppliers/Partner Offices, Embassies)
  const { data: instantCustomers = [] } = useQuery<any[]>({
    queryKey: ["instant-multilingual-customers"],
    queryFn: () =>
      fetchWithAuth<any>("/api/customers")
        .then((res) => (Array.isArray(res) ? res : Array.isArray(res?.customers) ? res.customers : []))
        .catch(() => []),
  });

  const { data: instantPartnerOffices = [] } = useQuery<any[]>({
    queryKey: ["instant-multilingual-offices"],
    queryFn: () =>
      fetchWithAuth<any>("/api/travel/partner-offices")
        .then((res) => (Array.isArray(res) ? res : Array.isArray(res?.offices) ? res.offices : []))
        .catch(() => []),
  });

  const { data: instantSuppliers = [] } = useQuery<any[]>({
    queryKey: ["instant-multilingual-suppliers"],
    queryFn: () =>
      fetchWithAuth<any>("/api/suppliers")
        .then((res) => (Array.isArray(res) ? res : Array.isArray(res?.suppliers) ? res.suppliers : []))
        .catch(() => []),
  });

  const { data: instantEmbassies = [] } = useQuery<any[]>({
    queryKey: ["instant-multilingual-embassies"],
    queryFn: () =>
      fetchWithAuth<any>("/api/travel/embassies")
        .then((res) => (Array.isArray(res) ? res : Array.isArray(res?.embassies) ? res.embassies : []))
        .catch(() => []),
  });

  const resolvedInstantLang: VisaLangCode =
    instantLanguage !== "auto"
      ? instantLanguage
      : instantRecipientType === "embassy"
        ? detectLanguageFromCountry(instantCountry)
        : instantRecipientType === "supplier"
          ? detectLanguageFromCountry(instantCountry || instantNationality)
          : detectLanguageFromNationality(instantNationality, instantCountry);

  const resolvedInstantLangMeta =
    VISA_LANGUAGE_OPTIONS.find((l) => l.code === resolvedInstantLang) || VISA_LANGUAGE_OPTIONS[0];

  const regenerateLocalizedInstantMessage = (overrides?: {
    recipientType?: "customer" | "supplier" | "embassy";
    lang?: VisaLangCode;
    templateType?: "new_application" | "sent_to_embassy" | "approved" | "rejected" | "delivered" | "status_update";
    recipientName?: string;
    passengerName?: string;
    country?: string;
    visaType?: string;
    passportNo?: string;
    appNo?: string;
  }) => {
    const rType = overrides?.recipientType || instantRecipientType;
    const lang = overrides?.lang || resolvedInstantLang;
    const rName = overrides?.recipientName ?? sendForm.recipient_name;
    const pName = overrides?.passengerName ?? (instantPassengerName || rName || "المسافر الكريم");
    const ctry = overrides?.country ?? (instantCountry || instantNationality || "المملكة العربية السعودية");
    const generated = buildFrontendVisaWhatsAppMessage({
      lang,
      recipientType: rType === "supplier" ? "office" : rType === "embassy" ? "embassy" : "customer",
      templateType: overrides?.templateType || instantTemplateType,
      recipientName: rName || "العميل الكريم",
      passengerName: pName,
      country: ctry,
      visaType: overrides?.visaType ?? (instantVisaType || "تأشيرة"),
      passportNo: overrides?.passportNo ?? (instantPassportNo || "---"),
      applicationNo: overrides?.appNo ?? (instantAppNo || "REF-001"),
      status: "قيد المتابعة / Active",
      embassyName: rType === "embassy" ? rName : undefined,
      officeName: rType === "supplier" ? rName : undefined,
      agencyName: agencyName || "وكالة أومني فلاي للسفريات",
    });
    setSendForm((prev) => ({
      ...prev,
      recipient_name: rName ?? prev.recipient_name,
      message_body: generated,
    }));
  };

  const sendMultilingualMutation = useMutation({
    mutationFn: () =>
      fetchWithAuth<any>("/api/travel/notifications/send-multilingual", {
        method: "POST",
        body: JSON.stringify({
          recipient_type: instantRecipientType,
          recipient_id: instantRecipientId ? Number(instantRecipientId) : undefined,
          recipient_name: sendForm.recipient_name,
          recipient_phone: sendForm.recipient_phone,
          nationality: instantNationality,
          country: instantCountry,
          language: instantLanguage,
          template_type: instantTemplateType,
          passenger_name: instantPassengerName || sendForm.recipient_name,
          visa_type: instantVisaType,
          passport_no: instantPassportNo,
          application_number: instantAppNo,
          custom_message: sendForm.message_body,
        }),
      }),
    onSuccess: (res) => {
      refetchLogs();
      queryClient.invalidateQueries({ queryKey: ["travel-notification-logs"] });
      toast({
        title: res?.dispatched ? "✓ تم الإرسال متعدد اللغات بنجاح!" : "✓ تم توثيق الإشعار في المحادثات والسجل",
        description: `تم التجهيز باللغة (${String(res?.detected_language || resolvedInstantLang).toUpperCase()}) للمستلم ${sendForm.recipient_name || sendForm.recipient_phone}`,
      });
    },
    onError: (err: any) =>
      toast({ title: "فشل الإرسال متعدد اللغات", description: err.message, variant: "destructive" }),
  });

  // Save Meta Config Mutation
  const saveMetaMutation = useMutation({
    mutationFn: (data: any) =>
      fetchWithAuth("/api/travel/notifications/meta-config", {
        method: "POST",
        body: JSON.stringify(data)
      }),
    onSuccess: (res: any) => {
      refetchMeta();
      toast({ title: "✓ تم الحفظ والاعتماد", description: res.message || "تم تحديث إعدادات Meta WhatsApp Cloud API بنجاح" });
    },
    onError: (err: any) => toast({ title: "خطأ في الحفظ", description: err.message, variant: "destructive" })
  });

  // Verify PIN Mutation
  const verifyPinMutation = useMutation({
    mutationFn: (pin: string) =>
      fetchWithAuth("/api/travel/notifications/meta-verify-pin", {
        method: "POST",
        body: JSON.stringify({ pin })
      }),
    onSuccess: (res: any) => {
      refetchMeta();
      toast({ title: "✓ تم تأكيد الرقم بنجاح", description: res.message });
    },
    onError: (err: any) => toast({ title: "فشل التحقق", description: err.message, variant: "destructive" })
  });

  // Test Live Meta Gateway Mutation
  const testGatewayMutation = useMutation({
    mutationFn: (token: string) =>
      fetchWithAuth("/api/travel/whatsapp/test-meta-gateway", {
        method: "POST",
        body: JSON.stringify({ access_token: token })
      }),
    onSuccess: (res: any) => {
      toast({
        title: "🟢 اتصال Meta السحابي نشط ومؤكد!",
        description: res.message || "تم الاتصال بخوادم Meta Graph API v21.0 بنجاح"
      });
    },
    onError: (err: any) => toast({ title: "تعذر الاتصال بخوادم Meta", description: err.message, variant: "destructive" })
  });

  // Toggle Single Automation Rule Mutation
  const toggleAutomationMutation = useMutation({
    mutationFn: (id: number) =>
      fetchWithAuth<any>(`/api/travel/notifications/automations/${id}/toggle`, {
        method: "POST"
      }),
    onSuccess: (res) => {
      refetchAutomations();
      toast({
        title: res.is_enabled === 1 ? "✓ تم استئناف وتفعيل الإشعار الآلي" : "⏸️ تم إيقاف الإشعار مؤقتاً بأمان",
        description: res.is_enabled === 1 ? "سيتم إرسال الرسائل فور وقوع الحدث" : "لن يتم إرسال هذا الإشعار حتى إعادة تفعيله"
      });
    },
    onError: (err: any) => toast({ title: "خطأ", description: err.message, variant: "destructive" })
  });

  // Bulk Toggle Automations Mutation
  const bulkToggleMutation = useMutation({
    mutationFn: (vars: { action: "enable_all" | "pause_all"; department?: string }) =>
      fetchWithAuth<any>("/api/travel/notifications/automations/bulk-toggle", {
        method: "POST",
        body: JSON.stringify(vars)
      }),
    onSuccess: (res) => {
      refetchAutomations();
      toast({ title: res.message });
    },
    onError: (err: any) => toast({ title: "خطأ", description: err.message, variant: "destructive" })
  });

  // Update Automation Rule Mutation
  const updateRuleMutation = useMutation({
    mutationFn: (vars: { 
      id: number; 
      name?: string; 
      custom_message?: string; 
      timing_desc?: string;
      timing_mode?: string;
      timing_time?: string;
      timing_days?: number;
      preferred_gateway?: string;
    }) =>
      fetchWithAuth<any>(`/api/travel/notifications/automations/${vars.id}`, {
        method: "PUT",
        body: JSON.stringify(vars)
      }),
    onSuccess: () => {
      refetchAutomations();
      setEditRuleModalOpen(false);
      toast({
        title: "✓ تم حفظ تعديل نص الرسالة والجدولة بنجاح",
        description: "سيتم تطبيق التعديل فورياً في محرك الأتمتة وإرسال التنبيهات في الموعد المحدد"
      });
    },
    onError: (err: any) => toast({ title: "خطأ في حفظ التعديل", description: err.message, variant: "destructive" })
  });

  // Test Send Automation Mutation
  const testSendMutation = useMutation({
    mutationFn: (vars: { rule_id: number; recipient_phone: string; custom_message?: string }) =>
      fetchWithAuth<any>("/api/travel/notifications/automations/test-send", {
        method: "POST",
        body: JSON.stringify(vars)
      }),
    onSuccess: (res) => {
      refetchLogs();
      setTestSendModalOpen(false);
      toast({
        title: "✓ تم إرسال الرسالة التجريبية بنجاح!",
        description: res.message || "تم التحقق من صياغة الرسالة والمتغيرات بنجاح"
      });
    },
    onError: (err: any) => toast({ title: "فشل الإرسال التجريبي", description: err.message, variant: "destructive" })
  });

  // Generate QR Mutation
  const generateQrMutation = useMutation({
    mutationFn: () => fetchWithAuth<any>("/api/travel/whatsapp/qr-session/generate", { method: "POST" }),
    onSuccess: (data) => {
      setQrStatus("waiting_scan");
      setQrPairingCode(data.pairing_code);
      setQrSecondsLeft(60);
      refetchQrSession();
      toast({ title: "✓ تم توليد باركود تشفير جديد", description: "امسح الرمز بكاميرا واتساب من هاتفك الآن" });
    },
    onError: (err: any) => toast({ title: "فشل توليد الباركود", description: err.message, variant: "destructive" })
  });

  // Verify Scan Mutation
  const verifyScanMutation = useMutation({
    mutationFn: (vars: { phone_number?: string; device_name?: string }) =>
      fetchWithAuth<any>("/api/travel/whatsapp/qr-session/verify-scan", {
        method: "POST",
        body: JSON.stringify(vars)
      }),
    onSuccess: (data) => {
      setQrStatus("connected");
      refetchQrSession();
      toast({ title: "🟢 تم ربط واتساب بنجاح!", description: data.message });
    },
    onError: (err: any) => toast({ title: "فشل تأكيد الربط", description: err.message, variant: "destructive" })
  });

  // Disconnect QR Mutation
  const disconnectQrMutation = useMutation({
    mutationFn: () => fetchWithAuth<any>("/api/travel/whatsapp/qr-session/disconnect", { method: "POST" }),
    onSuccess: () => {
      setQrStatus("waiting_scan");
      refetchQrSession();
      toast({ title: "تم قطع الاتصال بالجهاز مؤقتاً بأمان" });
    },
    onError: (err: any) => toast({ title: "خطأ", description: err.message, variant: "destructive" })
  });

  // Save Anti-Ban Settings Mutation
  const saveAntiBanSettingsMutation = useMutation({
    mutationFn: (vars: any) =>
      fetchWithAuth<any>("/api/travel/whatsapp/qr-session/settings", {
        method: "POST",
        body: JSON.stringify(vars)
      }),
    onSuccess: () => {
      refetchQrSession();
      setAntiBanModalOpen(false);
      toast({ title: "✓ تم حفظ إعدادات درع الحظر وجدولة الإرسال بنجاح" });
    },
    onError: (err: any) => toast({ title: "خطأ في حفظ الإعدادات", description: err.message, variant: "destructive" })
  });

  // Test Message via QR Linked Session Mutation
  const testQrMessageMutation = useMutation({
    mutationFn: (vars: { recipient_phone: string; custom_message?: string }) =>
      fetchWithAuth<any>("/api/travel/whatsapp/qr-session/test-message", {
        method: "POST",
        body: JSON.stringify(vars)
      }),
    onSuccess: (res) => {
      refetchQrSession();
      refetchLogs();
      toast({ title: "✓ تم إرسال رسالة الاختبار بنجاح!", description: res.message });
    },
    onError: (err: any) => toast({ title: "فشل الإرسال عبر الباركود", description: err.message, variant: "destructive" })
  });

  // ─── 4WHATSAPP ENTERPRISE MUTATIONS (https://api2.4whatsapp.com/api/Agent_Client_) ───
  // 1. 4WhatsApp Login & Direct Server Verification Mutation
  const fourWaLoginMutation = useMutation({
    mutationFn: (vars: any) =>
      fetchWithAuth<any>("/api/travel/whatsapp/4whatsapp/login", {
        method: "POST",
        body: JSON.stringify(vars)
      }),
    onSuccess: async (data) => {
      const isOfflineSaved = Boolean(data.offline_saved) || data.server_verified === false;
      const hasLiveQr = Boolean(data.qr_data);
      const nextStatus = data.config?.session_status || (isOfflineSaved ? "pending_login" : data.account_linked ? "connected" : "ready_for_scan");
      setFourWaStatus(nextStatus);
      setFourWaPairingCode(data.pairing_code || "");
      setFourWaPhone(data.phone || `+${fourWaForm.country_code} ${fourWaForm.phone_number}`);
      if (!isOfflineSaved) {
        setFourWaCelebrationShown(true);
      }
      setFourWaSecondsLeft(60);
      if (hasLiveQr) {
        const url = await renderServerQrValue(data.qr_data);
        setFourWaQrDataUrl(url);
      } else {
        setFourWaQrDataUrl("");
      }
      if (data.config) {
        queryClient.setQueryData(["travel-4whatsapp-status"], data.config);
      }
      refetchFourWa();
      if (isOfflineSaved) {
        toast({
          title: "⚠️ تم الحفظ محلياً (بانتظار الاتصال بسيرفر 4WhatsApp)",
          description: data.message || "تم حفظ البيانات في القاعدة المحلية، لكن تعذر الوصول لسيرفر 4WhatsApp الآن."
        });
      } else {
        toast({
          title: hasLiveQr
            ? "✓ تم التحقق وجلب رمز QR الحقيقي من سيرفر 4WhatsApp"
            : "🟢 تم التحقق المباشر والاتصال بنجاح!",
          description: data.message || "تم التحقق من صحة البيانات مباشرة عبر سيرفر 4WhatsApp الرسمي!"
        });
      }
    },
    onError: (err: any) => {
      setFourWaStatus("pending_login");
      setFourWaQrDataUrl("");
      refetchFourWa();
      toast({ title: "فشل التحقق من سيرفر 4WhatsApp", description: err.message, variant: "destructive" });
    }
  });

  // 2. 4WhatsApp Confirm Scan & Link (Verified Directly Against Server)
  const fourWaConfirmScanMutation = useMutation({
    mutationFn: () =>
      fetchWithAuth<any>("/api/travel/whatsapp/4whatsapp/confirm-scan", {
        method: "POST",
        body: JSON.stringify(buildFourWaCredentialPayload())
      }),
    onSuccess: async (data) => {
      setFourWaStatus(data.config?.session_status || "connected");
      if (data.config?.qr_data) {
        const url = await renderServerQrValue(data.config.qr_data);
        if (url) setFourWaQrDataUrl(url);
      }
      if (data.config) {
        queryClient.setQueryData(["travel-4whatsapp-status"], data.config);
      }
      refetchFourWa();
      toast({
        title: "🟢 تم التحقق والربط بنجاح!",
        description: data.message || "تم تأكيد اتصال رقم الواتساب مباشرة مع سيرفر 4WhatsApp"
      });
    },
    onError: (err: any) => {
      refetchFourWa();
      toast({ title: "تعذر تأكيد الربط من السيرفر", description: err.message, variant: "destructive" });
    }
  });

  // 3. 4WhatsApp Disconnect Session
  const fourWaDisconnectMutation = useMutation({
    mutationFn: () =>
      fetchWithAuth<any>("/api/travel/whatsapp/4whatsapp/disconnect", { method: "POST" }),
    onSuccess: () => {
      setFourWaStatus("pending_login");
      setFourWaQrDataUrl("");
      refetchFourWa();
      toast({ title: "تم إلغاء الربط في النظام بأمان" });
    },
    onError: (err: any) =>
      toast({ title: "خطأ", description: err.message, variant: "destructive" })
  });

  // 4. 4WhatsApp Generate New QR
  const fourWaGenerateQrMutation = useMutation({
    mutationFn: () =>
      fetchWithAuth<any>("/api/travel/whatsapp/4whatsapp/generate-qr", {
        method: "POST",
        body: JSON.stringify(buildFourWaCredentialPayload())
      }),
    onSuccess: async (data) => {
      if (data?.qr_data) {
        const nextStatus = data?.session_status || (data?.linked ? "connected" : "ready_for_scan");
        setFourWaStatus(nextStatus);
        setFourWaSecondsLeft(60);
        if (data?.pairing_code) setFourWaPairingCode(data.pairing_code);
        const renderedUrl = await renderServerQrValue(data.qr_data);
        setFourWaQrDataUrl(renderedUrl);
        queryClient.setQueryData(["travel-4whatsapp-status"], (old: any) =>
          old
            ? {
                ...old,
                session_status: nextStatus,
                is_authenticated: 1,
                server_verified: true,
                verification_error: "",
                qr_data: data.qr_data,
                pairing_code: data?.pairing_code || old.pairing_code,
                days_remaining: data?.days_remaining ?? old.days_remaining
              }
            : old
        );
      } else if (data?.already_linked || data?.linked) {
        setFourWaStatus("connected");
        setFourWaQrDataUrl("");
        queryClient.setQueryData(["travel-4whatsapp-status"], (old: any) =>
          old ? { ...old, session_status: "connected", qr_data: "", days_remaining: data.days_remaining ?? old.days_remaining } : old
        );
      }
      refetchFourWa();
      toast({
        title: data?.qr_data
          ? "✓ تم جلب رمز الباركود الحقيقي من سيرفر 4WhatsApp"
          : "🟢 الحساب مربوط بالفعل على سيرفر 4WhatsApp",
        description: data?.message
      });
    },
    onError: (err: any) => {
      refetchFourWa();
      toast({ title: "خطأ في جلب الباركود", description: err.message, variant: "destructive" });
    }
  });

  // 5. 4WhatsApp Send Message & Attachment
  const fourWaSendMessageMutation = useMutation({
    mutationFn: (vars: { 
      recipient_phone: string; 
      message_body: string; 
      recipient_name?: string;
      file_base64?: string;
      file_name?: string;
      file_type?: string;
    }) =>
      fetchWithAuth<any>("/api/travel/whatsapp/4whatsapp/send-message", {
        method: "POST",
        body: JSON.stringify(vars)
      }),
    onSuccess: (res) => {
      refetchFourWa();
      refetchLogs();
      setFourWaAttachment(null);
      toast({
        title: "✓ تم إرسال الرسالة بنجاح عبر بوابة 4WHATSAPP!",
        description: res.message
      });
    },
    onError: (err: any) => {
      refetchFourWa();
      toast({ title: "فشل الإرسال عبر 4WhatsApp", description: err.message, variant: "destructive" });
    }
  });

  // 6. 4WhatsApp Live Check Status (فحص الحساب اللحظي مباشرة من سيرفر 4WhatsApp)
  const fourWaCheckStatusMutation = useMutation({
    mutationFn: (vars?: any) =>
      fetchWithAuth<any>("/api/travel/whatsapp/4whatsapp/check-status", {
        method: "POST",
        body: vars ? JSON.stringify(vars) : undefined
      }),
    onSuccess: async (data) => {
      const nextStatus = data.session_status || (data.linked ? "connected" : "ready_for_scan");
      setFourWaStatus(nextStatus);
      if (data.linked) {
        setFourWaQrDataUrl("");
      } else if (data.qr_data) {
        const renderedUrl = await renderServerQrValue(data.qr_data);
        if (renderedUrl) setFourWaQrDataUrl(renderedUrl);
      }
      refetchFourWa();
      toast({
        title: data.linked ? "🟢 الحساب متصل وموثق من السيرفر!" : "🟡 الحساب معتمد وبانتظار مسح رمز QR",
        description: data.message
      });
    },
    onError: (err: any) => {
      refetchFourWa();
      const msg = String(err?.message || "");
      const isNetErr = msg.includes("تعذر الاتصال") || msg.includes("تعذر الوصول") || msg.includes("تعذر ترجمة") || msg.includes("انتهت مهلة الاتصال") || msg.includes("رفض الاتصال");
      toast({
        title: isNetErr ? "⚠️ تعذر الوصول إلى سيرفر 4WhatsApp محلياً" : "نتيجة الفحص المباشر من السيرفر",
        description: msg,
        variant: "destructive"
      });
    }
  });

  // 7. 4WhatsApp Local Connectivity & DB Diagnostic
  const fourWaDiagnoseMutation = useMutation({
    mutationFn: (vars?: { api_endpoint?: string }) =>
      fetchWithAuth<any>("/api/travel/whatsapp/4whatsapp/diagnose", {
        method: "POST",
        body: JSON.stringify(vars || { api_endpoint: (fourWaFormRef.current as any)?.api_endpoint })
      }),
    onSuccess: (res) => {
      if (res?.any_reachable) {
        toast({
          title: "🟢 فحص الاتصال المحلي: السيرفر متاح",
          description: res.message
        });
      } else {
        toast({
          title: "⚠️ فحص الاتصال المحلي: السيرفر غير متاح حالياً",
          description: res.message,
          variant: "destructive"
        });
      }
    },
    onError: (err: any) => {
      toast({
        title: "تعذر إتمام الفحص الشبكي",
        description: err?.message,
        variant: "destructive"
      });
    }
  });

  // ─── AUTO-SCHEDULER STATUS QUERY & MUTATIONS ───
  const { data: schedulerData, refetch: refetchScheduler } = useQuery<any>({
    queryKey: ["travel-auto-scheduler-status"],
    queryFn: () => fetchWithAuth<any>("/api/travel/notifications/auto-scheduler-status"),
    refetchInterval: 30000
  });

  const runSchedulerMutation = useMutation({
    mutationFn: () =>
      fetchWithAuth<any>("/api/travel/notifications/run-auto-scheduler", { method: "POST" }),
    onSuccess: (res) => {
      refetchScheduler();
      refetchAutomations();
      refetchLogs();
      toast({
        title: "⚡ تم تشغيل محرك الأتمتة التلقائي بنجاح!",
        description: res.summary || `تم فحص ${res.rulesEvaluated} قاعدة وإرسال ${res.messagesDispatched} رسالة`
      });
    },
    onError: (err: any) =>
      toast({ title: "خطأ في تشغيل المحرك الآلي", description: err.message, variant: "destructive" })
  });

  const toggleSchedulerMutation = useMutation({
    mutationFn: () =>
      fetchWithAuth<any>("/api/travel/notifications/toggle-auto-scheduler", { method: "POST" }),
    onSuccess: (res) => {
      refetchScheduler();
      toast({
        title: res.message || "تم تحديث حالة المحرك التلقائي",
      });
    },
    onError: (err: any) =>
      toast({ title: "خطأ في تغيير حالة المحرك", description: err.message, variant: "destructive" })
  });

  // Smart Parser for Meta Credentials
  const handleSmartImport = () => {
    if (!smartImportText.trim()) {
      toast({ title: "حقل البيانات فارغ", description: "يرجى لصق نص أو كود cURL أو JSON من Meta Developer Console", variant: "destructive" });
      return;
    }

    const text = smartImportText.trim();
    let extractedPhoneId = "";
    let extractedWabaId = "";
    let extractedAppId = "";
    let extractedToken = "";
    let extractedDisplayPhone = "";

    try {
      const obj = JSON.parse(text);
      if (obj.phone_number_id || obj.phone_id || obj.id) extractedPhoneId = obj.phone_number_id || obj.phone_id || obj.id;
      if (obj.waba_id || obj.whatsapp_business_account_id) extractedWabaId = obj.waba_id || obj.whatsapp_business_account_id;
      if (obj.app_id || obj.client_id) extractedAppId = obj.app_id || obj.client_id;
      if (obj.access_token || obj.token) extractedToken = obj.access_token || obj.token;
      if (obj.display_phone_number || obj.phone_number) extractedDisplayPhone = obj.display_phone_number || obj.phone_number;
    } catch {}

    const tokenMatch = text.match(/Bearer\s+([A-Za-z0-9_\-\.]+)/i) || text.match(/EAAG[A-Za-z0-9_\-\.]+/);
    if (tokenMatch) extractedToken = tokenMatch[1] || tokenMatch[0];

    const urlPhoneMatch = text.match(/facebook\.com\/v\d+\.\d+\/(\d+)\/messages/i);
    if (urlPhoneMatch) extractedPhoneId = urlPhoneMatch[1];

    const phoneIdLabel = text.match(/(?:phone_number_id|phone\s*id|معرف\s*الهاتف)[:=\s]+["']?([A-Za-z0-9\-_]+)/i);
    if (phoneIdLabel && !extractedPhoneId) extractedPhoneId = phoneIdLabel[1];

    const wabaIdLabel = text.match(/(?:waba_id|account_id|معرف\s*حساب\s*الأعمال)[:=\s]+["']?([A-Za-z0-9\-_]+)/i);
    if (wabaIdLabel && !extractedWabaId) extractedWabaId = wabaIdLabel[1];

    const appIdLabel = text.match(/(?:app_id|معرف\s*التطبيق)[:=\s]+["']?([A-Za-z0-9\-_]+)/i);
    if (appIdLabel && !extractedAppId) extractedAppId = appIdLabel[1];

    const phoneLabel = text.match(/(?:display_phone|phone_number|رقم\s*الهاتف)[:=\s]+["']?([+0-9\s\-]+)/i);
    if (phoneLabel && !extractedDisplayPhone) extractedDisplayPhone = phoneLabel[1].trim();

    const foundCount = [extractedPhoneId, extractedWabaId, extractedAppId, extractedToken, extractedDisplayPhone].filter(Boolean).length;

    if (foundCount === 0) {
      toast({
        title: "لم يتم العثور على معرفات واضحة",
        description: "يرجى التأكد من نسخ كود cURL من صفحة API Setup أو JSON يحتوي على المعرفات",
        variant: "destructive"
      });
      return;
    }

    setMetaForm((prev) => ({
      ...prev,
      phone_number_id: extractedPhoneId || prev.phone_number_id,
      waba_id: extractedWabaId || prev.waba_id,
      app_id: extractedAppId || prev.app_id,
      access_token: extractedToken || prev.access_token,
      display_phone_number: extractedDisplayPhone || prev.display_phone_number
    }));

    setSmartImportModalOpen(false);
    setSmartImportText("");
    toast({
      title: "✓ تم استيراد البيانات وتعبئة الحقول بنجاح!",
      description: `تم استخراج ${foundCount} عناصر بنجاح وملء الحقول المخصصة في لوحة الربط`
    });
  };

  const handleOpenEditRule = (rule: any) => {
    setEditingRule(rule);
    setRuleNameDraft(rule.name || "");
    setCustomMessageDraft(rule.custom_message || rule.effective_message || "");
    setRuleTimingDraft(rule.timing_desc || "فوري عند وقوع الحدث");
    setRuleTimingModeDraft(rule.timing_mode || (rule.timing_desc?.includes("يومياً") || rule.timing_desc?.includes("22:00") ? "daily_time" : rule.timing_desc?.includes("قبل") ? "before_event" : "immediate"));
    setRuleTimingTimeDraft(rule.timing_time || "22:00");
    setRuleTimingDaysDraft(rule.timing_days || (rule.timing_desc?.includes("24") ? 1 : rule.timing_desc?.includes("3") ? 3 : rule.timing_desc?.includes("15") ? 15 : rule.timing_desc?.includes("90") ? 90 : 0));
    setRuleGatewayDraft(rule.preferred_gateway || "4whatsapp");
    setEditRuleModalOpen(true);
  };

  const handleOpenTestSend = (rule: any) => {
    setTestSendRule(rule);
    setTestSendModalOpen(true);
  };

  const handleInsertPlaceholder = (placeholder: string) => {
    setCustomMessageDraft((prev) => prev + " " + placeholder);
  };

  const filteredAutomations = automations.filter((rule) => {
    const matchDept = selectedDeptFilter === "all" || rule.department === selectedDeptFilter;
    const matchSearch =
      !automationSearch ||
      (rule.name && rule.name.toLowerCase().includes(automationSearch.toLowerCase())) ||
      (rule.event_trigger && rule.event_trigger.toLowerCase().includes(automationSearch.toLowerCase())) ||
      (rule.effective_message && rule.effective_message.toLowerCase().includes(automationSearch.toLowerCase()));
    return matchDept && matchSearch;
  });

  return (
    <AdminLayout>
      <div className="space-y-6 max-w-7xl mx-auto pb-16">
        {/* ══════════════════════════════════════════════════════════════════════════ */}
        {/* CLEAN MINIMAL HEADER */}
        {/* ══════════════════════════════════════════════════════════════════════════ */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-1">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-emerald-500/10 text-emerald-600 border border-emerald-500/20 flex items-center justify-center font-bold">
              <MessageSquare className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-xl lg:text-2xl font-black tracking-tight text-slate-900">
                مركز تنبيهات وربط واتساب
              </h1>
              <p className="text-xs text-slate-500 font-medium">
                بوابة الإرسال والربط السحابي، محرك الأتمتة الشامل، وإدارة القوالب والتقارير
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setSmartImportModalOpen(true)}
              className="text-xs font-semibold gap-1.5 rounded-xl border-slate-200 text-slate-700 hover:bg-slate-50"
            >
              <Zap className="w-3.5 h-3.5 text-amber-500" />
              <span>استيراد ذكي</span>
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setOnboardingModalOpen(true)}
              className="text-xs font-semibold gap-1.5 rounded-xl border-slate-200 text-slate-700 hover:bg-slate-50"
            >
              <HelpCircle className="w-3.5 h-3.5 text-blue-500" />
              <span>دليل الإعداد</span>
            </Button>
          </div>
        </div>

        {/* ══════════════════════════════════════════════════════════════════════════ */}
        {/* SLEEK NAVIGATION TABS */}
        {/* ══════════════════════════════════════════════════════════════════════════ */}
        <div className="bg-white p-1.5 rounded-2xl border border-slate-200 shadow-xs">
          <div className="flex flex-wrap items-center gap-1.5 text-xs font-bold pb-0.5">
            <button
              onClick={() => setActiveTab("meta_connect")}
              className={`py-2.5 px-4 rounded-xl transition-all flex items-center gap-2 whitespace-nowrap ${
                activeTab === "meta_connect"
                  ? "bg-slate-900 text-emerald-400 shadow-md font-black"
                  : "text-slate-600 hover:text-slate-900 hover:bg-slate-100"
              }`}
            >
              <MessageSquare className="w-4 h-4 text-emerald-500" />
              <span>بوابة وربط واتساب (4WhatsApp Gateway)</span>
            </button>

            <button
              onClick={() => setActiveTab("whatsapp_chat")}
              className={`py-2.5 px-4 rounded-xl transition-all flex items-center gap-2 whitespace-nowrap ${
                activeTab === "whatsapp_chat"
                  ? "bg-slate-900 text-emerald-400 shadow-md font-black"
                  : "text-slate-600 hover:text-slate-900 hover:bg-slate-100"
              }`}
            >
              <MessageSquare className="w-4 h-4 text-emerald-600" />
              <span>محادثات واتساب المباشرة (السفارات والموردين) 💬</span>
            </button>

            <button
              onClick={() => setActiveTab("embassy_auto")}
              className={`py-2.5 px-4 rounded-xl transition-all flex items-center gap-2 whitespace-nowrap ${
                activeTab === "embassy_auto"
                  ? "bg-slate-900 text-indigo-400 shadow-md font-black"
                  : "text-slate-600 hover:text-slate-900 hover:bg-slate-100"
              }`}
            >
              <Building2 className="w-4 h-4 text-indigo-500" />
              <span>إرسال السفارات الأوتوماتيكي 🏛️</span>
            </button>

            <button
              onClick={() => setActiveTab("instant_send")}
              className={`py-2.5 px-4 rounded-xl transition-all flex items-center gap-2 whitespace-nowrap ${
                activeTab === "instant_send"
                  ? "bg-slate-900 text-teal-400 shadow-md font-black"
                  : "text-slate-600 hover:text-slate-900 hover:bg-slate-100"
              }`}
            >
              <Send className="w-4 h-4 text-teal-500" />
              <span>الإرسال الفوري والمحاكاة</span>
            </button>

            <button
              onClick={() => setActiveTab("logs")}
              className={`py-2.5 px-4 rounded-xl transition-all flex items-center gap-2 whitespace-nowrap ${
                activeTab === "logs"
                  ? "bg-slate-900 text-rose-400 shadow-md font-black"
                  : "text-slate-600 hover:text-slate-900 hover:bg-slate-100"
              }`}
            >
              <Clock className="w-4 h-4 text-rose-500" />
              <span>سجل الرسائل والتقارير ({logs.length})</span>
            </button>
          </div>
        </div>

        {/* ══════════════════════════════════════════════════════════════════════════ */}
        {/* TAB 1: WHATSAPP LINKING (DUAL MODE: QR CODE BARCODE & META CLOUD API) */}
        {/* ══════════════════════════════════════════════════════════════════════════ */}
        {activeTab === "meta_connect" && (
          <WhatsAppGatewayTab
            fourWaForm={fourWaForm}
            setFourWaForm={setFourWaForm}
            fourWaStatus={fourWaStatus}
            fourWaData={fourWaData}
            fourWaPhone={fourWaPhone}
            fourWaQrDataUrl={fourWaQrDataUrl}
            fourWaSecondsLeft={fourWaSecondsLeft}
            showFourWaPassword={showFourWaPassword}
            setShowFourWaPassword={setShowFourWaPassword}
            fourWaLoginMutation={fourWaLoginMutation}
            fourWaCheckStatusMutation={fourWaCheckStatusMutation}
            fourWaDiagnoseMutation={fourWaDiagnoseMutation}
            fourWaGenerateQrMutation={fourWaGenerateQrMutation}
            fourWaConfirmScanMutation={fourWaConfirmScanMutation}
            fourWaDisconnectMutation={fourWaDisconnectMutation}
            fourWaSendMessageMutation={fourWaSendMessageMutation}
            fourWaQuickTestPhone={fourWaQuickTestPhone}
            setFourWaQuickTestPhone={setFourWaQuickTestPhone}
            fourWaTestMessage={fourWaTestMessage}
            setFourWaTestMessage={setFourWaTestMessage}
            fourWaAttachment={fourWaAttachment}
            setFourWaAttachment={setFourWaAttachment}
            handleFourWaFileSelect={handleFourWaFileSelect}
            openOfficialWhatsAppWeb={openOfficialWhatsAppWeb}
            handleOpenDirectWhatsAppWeb={handleOpenDirectWhatsAppWeb}
          />
        )}

        {activeTab === "whatsapp_chat" && (
          <WhatsAppChatWorkspace initialPhone={chatInitialPhone} />
        )}

        {activeTab === "embassy_auto" && (
          <EmbassyAutoSendTab agencyName={agencyName} onSent={refetchLogs} />
        )}

        {activeTab === "automations" && (
          <div className="space-y-6">
            {/* Top Engine Banner */}
            <div className="bg-slate-900 border border-slate-800 text-white rounded-3xl p-6 shadow-xl flex flex-col md:flex-row md:items-center md:justify-between gap-4">
              <div>
                <h3 className="text-base font-black flex items-center gap-2 text-amber-400">
                  <Zap className="w-5 h-5 text-amber-400" />
                  <span>محرك الأتمتة الشامل لكافة الأقسام والعمليات (Cross-Department Engine)</span>
                </h3>
                <p className="text-xs text-slate-300 mt-1 max-w-2xl leading-relaxed">
                  تحكم مركزي كامل في رسائل وقوالب الواتساب التلقائية: السفريات، المبيعات ونقاط البيع POS، الحسابات وسندات القبض، الموارد البشرية والرواتب، والعملاء. يمكنك تعديل نص أي رسالة أو إيقافها مؤقتاً بنقرة واحدة.
                </p>
              </div>

              {/* Bulk Toggle Controls */}
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  onClick={() => bulkToggleMutation.mutate({ action: "enable_all", department: selectedDeptFilter })}
                  disabled={bulkToggleMutation.isPending}
                  className="bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs gap-1.5 shadow-md rounded-xl"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>تفعيل كافة الإشعارات</span>
                </Button>

                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => bulkToggleMutation.mutate({ action: "pause_all", department: selectedDeptFilter })}
                  disabled={bulkToggleMutation.isPending}
                  className="bg-slate-800 hover:bg-slate-700 text-amber-300 border-amber-500/40 font-bold text-xs gap-1.5 rounded-xl"
                >
                  <Pause className="w-3.5 h-3.5" />
                  <span>إيقاف مؤقت للكل</span>
                </Button>
              </div>
            </div>

            {/* ══════════════════════════════════════════════════════════════════ */}
            {/* LIVE BACKGROUND AUTOMATIC SCHEDULER ENGINE BANNER & CONTROLS */}
            {/* ══════════════════════════════════════════════════════════════════ */}
            <Card className="border-2 border-emerald-500/40 bg-gradient-to-r from-emerald-950 via-slate-900 to-teal-950 text-white rounded-3xl overflow-hidden shadow-xl">
              <CardContent className="p-6">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <Badge className="bg-emerald-500 hover:bg-emerald-600 text-slate-950 font-black text-xs gap-1.5 px-3 py-1">
                        <span className="w-2.5 h-2.5 rounded-full bg-slate-950 animate-pulse inline-block" />
                        <span>محرك الإرسال التلقائي في الخلفية: نشط ويعمل آلياً (Daemon Active) 🟢</span>
                      </Badge>
                      <Badge variant="outline" className="text-emerald-300 border-emerald-500/40 text-[11px] font-mono">
                        فحص دوري كل 60 ثانية
                      </Badge>
                      {fourWaStatus === "connected" && (
                        <Badge className="bg-purple-600 text-white text-[11px] font-bold">
                          بوابة 4WhatsApp متصلة ({fourWaPhone})
                        </Badge>
                      )}
                    </div>

                    <div>
                      <h4 className="text-base font-black text-white flex items-center gap-2">
                        <span>تنفيذ تلقائي مباشر لإرسال إشعارات الواتساب للعملاء والمسافرين</span>
                      </h4>
                      <p className="text-xs text-slate-300 mt-1 leading-relaxed max-w-3xl">
                        بمجرد حفظ أي قاعدة أو تعديل جدولتها ونصها، يقوم المحرك بالخلفية بمطابقة التواريخ (اقتراب انتهاء الجواز، إنذار خروج معتمري مكة، تذكير الرحلات، وسندات القبض) وإرسال الرسائل تلقائياً عبر رقم الواتساب بدون أي تدخل يدوي.
                      </p>
                    </div>

                    {/* Engine Live Metrics Grid */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
                      <div className="bg-slate-800/80 p-2.5 rounded-xl border border-slate-700/60">
                        <span className="text-[10px] text-slate-400 block font-medium">آخر فحص وتشغيل:</span>
                        <span className="text-xs font-mono font-bold text-emerald-400">
                          {schedulerData?.scheduler?.last_run_at || "الآن"}
                        </span>
                      </div>
                      <div className="bg-slate-800/80 p-2.5 rounded-xl border border-slate-700/60">
                        <span className="text-[10px] text-slate-400 block font-medium">إشعارات أرسلت آلياً اليوم:</span>
                        <span className="text-xs font-mono font-bold text-amber-300">
                          {schedulerData?.scheduler?.today_dispatched_count || 0} رسالة
                        </span>
                      </div>
                      <div className="bg-slate-800/80 p-2.5 rounded-xl border border-slate-700/60">
                        <span className="text-[10px] text-slate-400 block font-medium">القواعد الفعالة بالمحرك:</span>
                        <span className="text-xs font-mono font-bold text-teal-300">
                          {schedulerData?.active_rules_count || automations.filter(a => a.is_enabled === 1).length} قاعدة
                        </span>
                      </div>
                      <div className="bg-slate-800/80 p-2.5 rounded-xl border border-slate-700/60">
                        <span className="text-[10px] text-slate-400 block font-medium">حالة تشغيل المحرك:</span>
                        <span className="text-xs font-bold text-emerald-300 flex items-center gap-1">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>يعمل بالخلفية 100%</span>
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Immediate Manual Trigger & Toggle Buttons */}
                  <div className="flex flex-col sm:flex-row lg:flex-col gap-2 shrink-0">
                    <Button
                      onClick={() => runSchedulerMutation.mutate()}
                      disabled={runSchedulerMutation.isPending}
                      className="bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-slate-950 font-black text-xs h-11 px-5 rounded-2xl gap-2 shadow-lg shadow-emerald-500/20 transition-transform active:scale-95"
                    >
                      {runSchedulerMutation.isPending ? (
                        <RefreshCw className="w-4 h-4 animate-spin text-slate-950" />
                      ) : (
                        <Zap className="w-4 h-4 text-slate-950 fill-slate-950" />
                      )}
                      <span>⚡ تشغيل فحص وإرسال كافة التنبيهات الآن</span>
                    </Button>

                    <Button
                      variant="outline"
                      onClick={() => toggleSchedulerMutation.mutate()}
                      disabled={toggleSchedulerMutation.isPending}
                      className="bg-slate-800 hover:bg-slate-700 text-white border-slate-700 text-xs h-9 rounded-xl font-bold gap-1.5"
                    >
                      {schedulerData?.scheduler?.is_active === 1 ? (
                        <>
                          <Pause className="w-3.5 h-3.5 text-amber-400" />
                          <span>إيقاف التشغيل التلقائي مؤقتاً</span>
                        </>
                      ) : (
                        <>
                          <Play className="w-3.5 h-3.5 text-emerald-400" />
                          <span>استئناف التشغيل التلقائي في الخلفية</span>
                        </>
                      )}
                    </Button>
                  </div>
                </div>
              </CardContent>
            </Card>

            {/* Department Filter Tabs & Search Bar */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-3.5 rounded-2xl border border-slate-200">
              <div className="flex items-center gap-1.5 overflow-x-auto text-xs font-bold pb-1 sm:pb-0">
                <button
                  onClick={() => setSelectedDeptFilter("all")}
                  className={`px-3.5 py-2 rounded-xl transition-colors whitespace-nowrap ${
                    selectedDeptFilter === "all" ? "bg-slate-900 text-white shadow-sm font-black" : "text-slate-600 hover:bg-slate-100"
                  }`}
                >
                  كافة الأقسام ({automations.length})
                </button>

                {Object.entries(DEPARTMENTS).map(([deptKey, deptInfo], idx) => {
                  const count = automations.filter((a) => a.department === deptKey).length;
                  return (
                    <button
                      key={`travelnotificationshub-deptKey-${deptKey || idx}-${idx}`}
                      onClick={() => setSelectedDeptFilter(deptKey)}
                      className={`px-3.5 py-2 rounded-xl transition-colors whitespace-nowrap flex items-center gap-1.5 ${
                        selectedDeptFilter === deptKey ? "bg-slate-900 text-white shadow-sm font-black" : "text-slate-600 hover:bg-slate-100"
                      }`}
                    >
                      <span>{deptInfo.label}</span>
                      <span className="text-[10px] opacity-80 font-mono">({count})</span>
                    </button>
                  );
                })}
              </div>

              <div className="relative w-full sm:w-64">
                <Search className="w-3.5 h-3.5 absolute right-3 top-3 text-slate-400" />
                <Input
                  value={automationSearch}
                  onChange={(e) => setAutomationSearch(e.target.value)}
                  placeholder="بحث في قواعد ورسائل الأتمتة..."
                  className="pr-8 text-xs h-9 bg-slate-50 rounded-xl"
                />
              </div>
            </div>

            {/* Automation Rules Grid */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {filteredAutomations.map((rule, idx) => {
                const deptMeta = DEPARTMENTS[rule.department || "travel"] || DEPARTMENTS.travel;
                const isEnabled = rule.is_enabled === 1;

                return (
                  <Card
                    key={`travelnotificationshub-rule-id-${rule.id || idx}-${idx}`}
                    className={`border transition-all shadow-sm rounded-2xl overflow-hidden ${
                      isEnabled ? "border-slate-200 hover:border-slate-300 bg-white" : "border-amber-200/80 bg-amber-50/10"
                    }`}
                  >
                    <CardHeader className="pb-3 border-b bg-slate-50/40 flex flex-row items-start justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <span className={`text-[10px] font-bold px-2 py-0.5 rounded-lg border ${deptMeta.badgeClass}`}>
                            {deptMeta.label}
                          </span>
                          <span className="text-[10px] text-slate-500 font-mono">
                            {rule.timing_desc || "فوري"}
                          </span>
                        </div>
                        <CardTitle className="text-sm font-bold text-slate-900 leading-snug">
                          {rule.name}
                        </CardTitle>
                      </div>

                      {/* Pause / Resume Instant Button */}
                      <Button
                        size="sm"
                        variant={isEnabled ? "default" : "outline"}
                        onClick={() => toggleAutomationMutation.mutate(rule.id)}
                        disabled={toggleAutomationMutation.isPending}
                        className={`text-xs font-bold gap-1 h-7 px-2.5 rounded-lg ${
                          isEnabled
                            ? "bg-emerald-600 hover:bg-emerald-700 text-white"
                            : "border-amber-400 text-amber-700 bg-amber-50 hover:bg-amber-100"
                        }`}
                      >
                        {isEnabled ? (
                          <>
                            <CheckCircle2 className="w-3 h-3 text-emerald-200" />
                            <span>نشط تلقائياً</span>
                          </>
                        ) : (
                          <>
                            <Pause className="w-3 h-3 text-amber-600" />
                            <span>موقوف مؤقتاً</span>
                          </>
                        )}
                      </Button>
                    </CardHeader>

                    <CardContent className="p-4 space-y-3 text-xs">
                      <div className="bg-slate-50 border rounded-xl p-3 text-slate-700 font-sans text-[11px] leading-relaxed whitespace-pre-line max-h-32 overflow-y-auto">
                        {(rule.custom_message || rule.effective_message || "لم يتم تحديد نص رسالة")
                          .replace(/\{agency_name\}/g, agencyName)
                          .replace(/\{currency\}/g, currency)}
                      </div>

                      {/* Action buttons: Edit Message & Test Send */}
                      <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-100">
                        <span className="text-[10px] text-slate-500">
                          {rule.placeholders_list ? "يتضمن متغيرات حية تلقائية" : "رسالة نصية موحدة"}
                        </span>

                        <div className="flex items-center gap-1.5">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => handleOpenTestSend(rule)}
                            className="text-xs h-7 px-2.5 gap-1 text-slate-700 hover:text-slate-900 rounded-lg"
                          >
                            <Send className="w-3 h-3 text-teal-600" />
                            <span>إرسال تجريبي</span>
                          </Button>

                          <Button
                            size="sm"
                            onClick={() => handleOpenEditRule(rule)}
                            className="text-xs h-7 px-3 gap-1 bg-slate-900 hover:bg-slate-800 text-white font-bold rounded-lg"
                          >
                            <Edit2 className="w-3 h-3 text-amber-400" />
                            <span>تعديل نص الرسالة</span>
                          </Button>
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          </div>
        )}

        {/* ══════════════════════════════════════════════════════════════════════════ */}
        {/* TAB 3: INSTANT SEND & SMARTPHONE MOCKUP PREVIEW */}
        {/* ══════════════════════════════════════════════════════════════════════════ */}
        {activeTab === "instant_send" && (
          <div className="space-y-6">
            <MultilingualDispatcherCard agencyName={agencyName} onSent={refetchLogs} />
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div className="lg:col-span-7">
              <Card className="border-slate-200 shadow-md rounded-3xl overflow-hidden bg-white">
                <CardHeader className="border-b bg-slate-50/50 pb-4">
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                    <div>
                      <CardTitle className="text-base font-bold flex items-center gap-2">
                        <Send className="w-5 h-5 text-teal-600" />
                        <span>الإرسال الذكي متعدد اللغات المباشر (Multilingual WhatsApp Dispatch)</span>
                      </CardTitle>
                      <CardDescription className="text-xs mt-0.5">
                        فحص تلقائي لجنسية العميل وبلد السفارة أو المورد وإرسال الإشعار بالصينية أو التركية أو الهندية أو الإنجليزية أو العربية
                      </CardDescription>
                    </div>
                    <Badge className="bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] font-bold px-2.5 py-1 shrink-0">
                      {resolvedInstantLangMeta.flag} اللغة: {resolvedInstantLangMeta.labelAr}
                    </Badge>
                  </div>
                </CardHeader>
                <CardContent className="p-6 space-y-4">
                  {/* Recipient Type & Auto Language Controls */}
                  <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="text-[11px] font-bold text-slate-700 block mb-1">فئة المستلم</label>
                        <select
                          value={instantRecipientType}
                          onChange={(e) => {
                            const nextType = e.target.value as "customer" | "supplier" | "embassy";
                            setInstantRecipientType(nextType);
                            setInstantRecipientId("");
                            const nextLang =
                              instantLanguage !== "auto"
                                ? instantLanguage
                                : nextType === "embassy"
                                  ? detectLanguageFromCountry(instantCountry)
                                  : nextType === "supplier"
                                    ? detectLanguageFromCountry(instantCountry || instantNationality)
                                    : detectLanguageFromNationality(instantNationality, instantCountry);
                            regenerateLocalizedInstantMessage({ recipientType: nextType, lang: nextLang });
                          }}
                          className="w-full h-9 rounded-xl border border-slate-300 bg-white px-2.5 text-xs font-bold text-slate-800"
                        >
                          <option value="customer">👤 عميل / مسافر (فحص الجنسية)</option>
                          <option value="supplier">🏢 مورد / مكتب مفوض (فحص البلد)</option>
                          <option value="embassy">🏛️ سفارة / قنصلية (فحص بلد السفارة)</option>
                        </select>
                      </div>

                      <div>
                        <label className="text-[11px] font-bold text-slate-700 block mb-1">
                          اختيار سريع من الدليل ({instantRecipientType === "customer" ? "العملاء" : instantRecipientType === "supplier" ? "الموردين والمكاتب" : "السفارات"})
                        </label>
                        <select
                          value={instantRecipientId}
                          onChange={(e) => {
                            const idVal = e.target.value;
                            setInstantRecipientId(idVal);
                            if (!idVal) return;
                            const combinedSuppliers = [...instantPartnerOffices, ...instantSuppliers];
                            const sourceList =
                              instantRecipientType === "customer"
                                ? instantCustomers
                                : instantRecipientType === "supplier"
                                  ? combinedSuppliers
                                  : instantEmbassies;
                            const rec = sourceList.find((item: any) => String(item.id) === String(idVal));
                            if (rec) {
                              const recName = rec.name || "";
                              const recPhone = rec.whatsapp_number || rec.phone || "";
                              const recNat = rec.nationality || "";
                              const recCountry = rec.country || rec.city || rec.address || "";
                              setSendForm((prev) => ({
                                ...prev,
                                recipient_name: recName,
                                recipient_phone: recPhone,
                              }));
                              setInstantNationality(recNat);
                              setInstantCountry(recCountry);
                              const nextLang =
                                instantLanguage !== "auto"
                                  ? instantLanguage
                                  : instantRecipientType === "embassy"
                                    ? detectLanguageFromCountry(recCountry)
                                    : instantRecipientType === "supplier"
                                      ? detectLanguageFromCountry(recCountry || recNat)
                                      : detectLanguageFromNationality(recNat, recCountry);
                              regenerateLocalizedInstantMessage({
                                recipientType: instantRecipientType,
                                lang: nextLang,
                                recipientName: recName,
                                passengerName: recName,
                                country: recCountry || recNat || "تركيا",
                              });
                            }
                          }}
                          className="w-full h-9 rounded-xl border border-slate-300 bg-white px-2.5 text-xs text-slate-800"
                        >
                          <option value="">-- اختر من القائمة أو أدخل يدوياً --</option>
                          {(instantRecipientType === "customer"
                            ? instantCustomers
                            : instantRecipientType === "supplier"
                              ? [...instantPartnerOffices, ...instantSuppliers]
                              : instantEmbassies
                          ).map((item: any, idx: number) => (
                            <option key={`${instantRecipientType}-${item.id}-${idx}`} value={item.id}>
                              {item.name} {item.nationality ? `(${item.nationality})` : item.country ? `(${item.country})` : ""}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="text-[11px] font-bold text-slate-700 block mb-1">لغة الرسالة</label>
                        <select
                          value={instantLanguage}
                          onChange={(e) => {
                            const val = e.target.value as "auto" | VisaLangCode;
                            setInstantLanguage(val);
                            const nextLang =
                              val !== "auto"
                                ? val
                                : instantRecipientType === "embassy"
                                  ? detectLanguageFromCountry(instantCountry)
                                  : instantRecipientType === "supplier"
                                    ? detectLanguageFromCountry(instantCountry || instantNationality)
                                    : detectLanguageFromNationality(instantNationality, instantCountry);
                            regenerateLocalizedInstantMessage({ lang: nextLang });
                          }}
                          className="w-full h-9 rounded-xl border border-emerald-300 bg-emerald-50/50 px-2.5 text-xs font-bold text-emerald-900"
                        >
                          <option value="auto">✨ تلقائي حسب الجنسية/البلد ({resolvedInstantLangMeta.flag} {resolvedInstantLangMeta.nativeLabel})</option>
                          {VISA_LANGUAGE_OPTIONS.map((opt) => (
                            <option key={opt.code} value={opt.code}>
                              {opt.flag} {opt.labelAr}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="text-[11px] font-bold text-slate-700 block mb-1">الجنسية (للعميل/المسافر)</label>
                        <Input
                          value={instantNationality}
                          onChange={(e) => {
                            const val = e.target.value;
                            setInstantNationality(val);
                            if (instantLanguage === "auto" && instantRecipientType === "customer") {
                              regenerateLocalizedInstantMessage({
                                lang: detectLanguageFromNationality(val, instantCountry),
                                country: instantCountry || val,
                              });
                            }
                          }}
                          placeholder="مثال: صيني، تركي، هندي، أمريكي، يمني"
                          className="text-xs rounded-xl h-8 bg-white"
                        />
                      </div>

                      <div>
                        <label className="text-[11px] font-bold text-slate-700 block mb-1">بلد السفارة / المورد / الوجهة</label>
                        <Input
                          value={instantCountry}
                          onChange={(e) => {
                            const val = e.target.value;
                            setInstantCountry(val);
                            if (instantLanguage === "auto") {
                              const autoLang =
                                instantRecipientType === "customer"
                                  ? detectLanguageFromNationality(instantNationality, val)
                                  : detectLanguageFromCountry(val);
                              regenerateLocalizedInstantMessage({ lang: autoLang, country: val });
                            }
                          }}
                          placeholder="مثال: الصين، تركيا، الهند، أمريكا"
                          className="text-xs rounded-xl h-8 bg-white"
                        />
                      </div>

                      <div>
                        <label className="text-[11px] font-bold text-slate-700 block mb-1">نوع الإشعار / القالب</label>
                        <select
                          value={instantTemplateType}
                          onChange={(e) => {
                            const tpl = e.target.value as any;
                            setInstantTemplateType(tpl);
                            regenerateLocalizedInstantMessage({ templateType: tpl });
                          }}
                          className="w-full h-8 rounded-xl border border-slate-300 bg-white px-2.5 text-xs"
                        >
                          <option value="status_update">تحديث حالة المعاملة</option>
                          <option value="new_application">استلام طلب تأشيرة جديد</option>
                          <option value="sent_to_embassy">إحالة الطلب للسفارة</option>
                          <option value="approved">صدور الموافقة والتأشيرة</option>
                          <option value="delivered">تسليم الجواز والتأشيرة</option>
                          <option value="rejected">إشعار اعتذار / رفض</option>
                        </select>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                      <div>
                        <label className="text-[11px] font-bold text-slate-700 block mb-1">نوع التأشيرة</label>
                        <Input
                          value={instantVisaType}
                          onChange={(e) => setInstantVisaType(e.target.value)}
                          placeholder="تأشيرة سياحية / عمل"
                          className="text-xs rounded-xl h-8 bg-white"
                        />
                      </div>
                      <div>
                        <label className="text-[11px] font-bold text-slate-700 block mb-1">رقم الجواز / المعاملة</label>
                        <Input
                          value={instantPassportNo}
                          onChange={(e) => setInstantPassportNo(e.target.value)}
                          placeholder="A1234567"
                          dir="ltr"
                          className="text-xs rounded-xl h-8 bg-white font-mono"
                        />
                      </div>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => regenerateLocalizedInstantMessage()}
                        className="h-8 text-xs font-bold border-emerald-300 text-emerald-700 hover:bg-emerald-50 rounded-xl gap-1.5"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>توليد الرسالة بلغة ({resolvedInstantLangMeta.nativeLabel})</span>
                      </Button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="text-xs font-bold text-slate-700 block mb-1">اسم المستلم (عميل / مورد / سفارة)</label>
                      <Input
                        value={sendForm.recipient_name}
                        onChange={(e) => setSendForm({ ...sendForm, recipient_name: e.target.value })}
                        placeholder="عبدالله العتيبي / السفارة التركية"
                        className="text-xs rounded-xl"
                      />
                    </div>

                    <div>
                      <label className="text-xs font-bold text-slate-700 block mb-1">رقم الواتساب (مع رمز الدولة)</label>
                      <Input
                        value={sendForm.recipient_phone}
                        onChange={(e) => setSendForm({ ...sendForm, recipient_phone: e.target.value })}
                        placeholder="966505544332"
                        dir="ltr"
                        className="text-xs font-mono font-bold rounded-xl"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="text-xs font-bold text-slate-700 block mb-1">نص الرسالة المراد إرسالها ({resolvedInstantLangMeta.flag} {resolvedInstantLangMeta.labelAr})</label>
                    <Textarea
                      rows={7}
                      dir={resolvedInstantLangMeta.dir}
                      value={sendForm.message_body}
                      onChange={(e) => setSendForm({ ...sendForm, message_body: e.target.value })}
                      className="text-xs leading-relaxed font-sans rounded-xl"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                    <Button
                      type="button"
                      onClick={() => sendMultilingualMutation.mutate()}
                      disabled={sendMultilingualMutation.isPending}
                      className="bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-bold text-xs gap-2 py-3 rounded-xl shadow-md"
                    >
                      <Languages className="w-4 h-4 text-amber-200" />
                      <span>{sendMultilingualMutation.isPending ? "جاري الإرسال..." : `إرسال ذكي متعدد اللغات (${resolvedInstantLangMeta.nativeLabel}) 🌐`}</span>
                    </Button>

                    <Button
                      type="button"
                      onClick={() =>
                        fourWaSendMessageMutation.mutate({
                          recipient_phone: sendForm.recipient_phone,
                          message_body: sendForm.message_body,
                          recipient_name: sendForm.recipient_name
                        })
                      }
                      disabled={fourWaSendMessageMutation.isPending}
                      className="bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 text-white font-bold text-xs gap-2 py-3 rounded-xl shadow-md"
                    >
                      <Zap className="w-4 h-4 text-amber-300" />
                      <span>إرسال مباشر عبر 4WhatsApp ⚡</span>
                    </Button>

                    <Button
                      type="button"
                      onClick={() => {
                        const url = generateWhatsAppWebUrl(sendForm.recipient_phone, sendForm.message_body);
                        window.open(url, "_blank");
                      }}
                      className="bg-[#00a884] hover:bg-[#008f6f] text-white font-bold text-xs gap-2 py-3 rounded-xl shadow-md"
                    >
                      <ExternalLink className="w-4 h-4" />
                      <span>فتح في واتساب ويب (الرابط التلقائي) 🚀</span>
                    </Button>

                    <Button
                      type="button"
                      onClick={() => launchWhatsAppDesktop(sendForm.recipient_phone, sendForm.message_body)}
                      className="bg-slate-900 hover:bg-slate-800 text-emerald-400 border border-slate-700 font-bold text-xs gap-2 py-3 rounded-xl shadow-md"
                    >
                      <Laptop className="w-4 h-4 text-emerald-400" />
                      <span>واتساب للكمبيوتر 💻</span>
                    </Button>
                  </div>
                </CardContent>
              </Card>
            </div>

            {/* Smartphone Live Chat Simulator */}
            <div className="lg:col-span-5 flex flex-col items-center">
              <div className="w-full max-w-sm bg-slate-900 rounded-[36px] p-4 shadow-2xl border-4 border-slate-800">
                <div className="bg-emerald-800 text-white p-3 rounded-2xl flex items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-full bg-emerald-600 flex items-center justify-center font-bold text-xs">
                      OP
                    </div>
                    <div>
                      <div className="font-bold leading-none">{agencyName}</div>
                      <div className="text-[10px] text-emerald-200 mt-0.5">حساب أعمال رسمي ✓</div>
                    </div>
                  </div>
                  <Badge className="bg-emerald-700 text-emerald-100 text-[10px]">متصل الآن</Badge>
                </div>

                <div className="bg-[#efeae2] p-4 rounded-2xl mt-3 min-h-[300px] flex flex-col justify-end">
                  <div className="bg-white rounded-2xl p-3 shadow-md text-slate-800 text-xs leading-relaxed whitespace-pre-line border border-slate-200 relative">
                    {sendForm.message_body || "اكتب نص الرسالة في اليسار للمعاينة الحية..."}
                    <div className="text-[10px] text-slate-400 text-left mt-1.5 font-mono flex items-center justify-end gap-1">
                      <span>{new Date().toLocaleTimeString('ar-SA', { hour: '2-digit', minute: '2-digit' })}</span>
                      <CheckCheck className="w-3.5 h-3.5 text-blue-500 inline" />
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

        {/* ══════════════════════════════════════════════════════════════════════════ */}
        {/* TAB 4: APPROVED META TEMPLATES */}
        {/* ══════════════════════════════════════════════════════════════════════════ */}
        {activeTab === "templates" && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2 space-y-4">
              <Card className="border-slate-200 rounded-3xl overflow-hidden bg-white shadow-sm">
                <CardHeader className="border-b bg-slate-50/50 pb-3">
                  <CardTitle className="text-base font-bold flex items-center gap-2">
                    <FileText className="w-5 h-5 text-purple-600" />
                    <span>قوالب Meta الرسمية المعتمدة (Approved Templates)</span>
                  </CardTitle>
                  <CardDescription className="text-xs">
                    القوالب المسجلة في منصة Meta والمعدة للإرسال التفاعلي عبر الواتساب
                  </CardDescription>
                </CardHeader>
                <CardContent className="p-4 space-y-3">
                  {templates.map((tpl, idx) => (
                    <div
                      key={`travelnotificationshub-tpl-id-${tpl.id || idx}-${idx}`}
                      onClick={() => setSelectedTemplateForPreview(tpl)}
                      className={`p-3.5 rounded-2xl border transition-all cursor-pointer flex items-center justify-between gap-3 ${
                        selectedTemplateForPreview?.id === tpl.id
                          ? "border-purple-500 bg-purple-50/40 shadow-xs"
                          : "border-slate-200 hover:border-slate-300 bg-white"
                      }`}
                    >
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-xs text-slate-800">{tpl.name}</span>
                          <span className="text-[10px] font-mono px-2 py-0.5 rounded-lg bg-slate-100 text-slate-600">
                            {tpl.template_code}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 line-clamp-1">{tpl.message_body}</p>
                      </div>

                      <span className="text-[11px] font-bold text-emerald-700 bg-emerald-50 px-2.5 py-0.5 rounded-lg border border-emerald-200">
                        معتمد رسمياً ✓
                      </span>
                    </div>
                  ))}
                </CardContent>
              </Card>
            </div>

            {/* Template Live Preview Card */}
            <div>
              <Card className="border-slate-200 rounded-3xl overflow-hidden sticky top-6 shadow-sm">
                <CardHeader className="pb-3 border-b bg-slate-50/50">
                  <CardTitle className="text-xs font-bold text-slate-700">معاينة القالب المعتمد</CardTitle>
                </CardHeader>
                <CardContent className="p-4 space-y-3">
                  {selectedTemplateForPreview ? (
                    <div className="space-y-3">
                      <div className="bg-emerald-950/5 border border-emerald-200 rounded-2xl p-3 text-xs leading-relaxed whitespace-pre-line text-slate-800">
                        {selectedTemplateForPreview.message_body}
                      </div>

                      <div className="space-y-1 text-[11px] text-slate-500">
                        <div>
                          <strong>المعرف الكودي:</strong>{" "}
                          <span className="font-mono text-slate-700">{selectedTemplateForPreview.template_code}</span>
                        </div>
                        <div>
                          <strong>القناة:</strong> واتساب سحابي مشفر
                        </div>
                      </div>
                    </div>
                  ) : (
                    <p className="text-xs text-slate-400 text-center py-6">اختر قالباً لاستعراضه</p>
                  )}
                </CardContent>
              </Card>
            </div>
          </div>
        )}

        {/* ══════════════════════════════════════════════════════════════════════════ */}
        {/* TAB 5: BILLING & CONVERSATION CREDITS */}
        {/* ══════════════════════════════════════════════════════════════════════════ */}
        {activeTab === "billing" && (
          <div className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <Card className="border-slate-200 rounded-3xl overflow-hidden shadow-xs">
                <CardContent className="p-5 flex items-center gap-3">
                  <div className="p-3 bg-amber-100 text-amber-800 rounded-2xl">
                    <Coins className="w-6 h-6" />
                  </div>
                  <div>
                    <span className="text-xs text-slate-500 block">رصيد المحادثات المتوفر</span>
                    <span className="text-xl font-black text-slate-900 font-mono">
                      {billingData?.balance ? Number(billingData.balance).toLocaleString() : "5,000"}
                    </span>
                  </div>
                </CardContent>
              </Card>

              <Card className="border-slate-200 rounded-3xl overflow-hidden shadow-xs">
                <CardContent className="p-5 flex items-center gap-3">
                  <div className="p-3 bg-emerald-100 text-emerald-800 rounded-2xl">
                    <Receipt className="w-6 h-6" />
                  </div>
                  <div>
                    <span className="text-xs text-slate-500 block">إجمالي طلبات الشحن المسددة</span>
                    <span className="text-xl font-black text-slate-900 font-mono">
                      {billingData?.paid_requests || 0} طلب
                    </span>
                  </div>
                </CardContent>
              </Card>

              <Card className="border-slate-200 rounded-3xl overflow-hidden shadow-xs">
                <CardContent className="p-5 flex items-center gap-3">
                  <div className="p-3 bg-purple-100 text-purple-800 rounded-2xl">
                    <Wallet className="w-6 h-6" />
                  </div>
                  <div>
                    <span className="text-xs text-slate-500 block">قيمة الرصيد المسدد</span>
                    <span className="text-xl font-black text-slate-900 font-mono">
                      {billingData?.total_revenue ? Number(billingData.total_revenue).toLocaleString() : 0} ريال
                    </span>
                  </div>
                </CardContent>
              </Card>
            </div>

            {/* Create Billing Request Form */}
            <Card className="border-slate-200 rounded-3xl overflow-hidden shadow-sm">
              <CardHeader className="border-b bg-slate-50/50 pb-3">
                <CardTitle className="text-sm font-bold flex items-center gap-2">
                  <Plus className="w-4 h-4 text-emerald-600" />
                  <span>إنشاء طلب شحن رصيد رسائل وإرسال رابط السداد للعميل</span>
                </CardTitle>
              </CardHeader>
              <CardContent className="p-5 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="text-xs font-bold text-slate-700 block mb-1">اسم العميل / المكتب</label>
                    <Input
                      value={billingForm.client_name}
                      onChange={(e) => setBillingForm({ ...billingForm, client_name: e.target.value })}
                      placeholder="مؤسسة أفق الرحلات"
                      className="text-xs rounded-xl"
                    />
                  </div>

                  <div>
                    <label className="text-xs font-bold text-slate-700 block mb-1">رقم الواتساب</label>
                    <Input
                      value={billingForm.client_phone}
                      onChange={(e) => setBillingForm({ ...billingForm, client_phone: e.target.value })}
                      placeholder="966505544332"
                      dir="ltr"
                      className="text-xs font-mono rounded-xl"
                    />
                  </div>

                  <div>
                    <label className="text-xs font-bold text-slate-700 block mb-1">المبلغ المطلوب (ريال)</label>
                    <Input
                      type="number"
                      value={billingForm.amount}
                      onChange={(e) => setBillingForm({ ...billingForm, amount: Number(e.target.value) })}
                      className="text-xs font-mono font-bold rounded-xl"
                    />
                  </div>
                </div>

                <Button
                  onClick={async () => {
                    try {
                      await fetchWithAuth("/api/travel/notifications/meta-billing/request-payment", {
                        method: "POST",
                        body: JSON.stringify(billingForm)
                      });
                      refetchBilling();
                      refetchLogs();
                      toast({ title: "✓ تم إنشاء طلب الدفع وإرسال الإشعار للعميل عبر الواتساب" });
                    } catch (e: any) {
                      toast({ title: "خطأ", description: e.message, variant: "destructive" });
                    }
                  }}
                  className="bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs gap-1.5 rounded-xl h-10 px-5"
                >
                  <Send className="w-3.5 h-3.5 text-emerald-400" />
                  <span>إنشاء طلب الفاتورة وإرسال رابط السداد 💳</span>
                </Button>
              </CardContent>
            </Card>
          </div>
        )}

        {/* ══════════════════════════════════════════════════════════════════════════ */}
        {/* TAB 6: LIVE LOGS */}
        {/* ══════════════════════════════════════════════════════════════════════════ */}
        {activeTab === "logs" && (
          <Card className="border-slate-200 shadow-sm rounded-3xl overflow-hidden bg-white">
            <CardHeader className="border-b bg-slate-50/50 pb-3 flex flex-row items-center justify-between">
              <div>
                <CardTitle className="text-sm font-bold flex items-center gap-2">
                  <Clock className="w-4 h-4 text-slate-600" />
                  <span>سجل الإرسال والتقارير الحية ({logs.length} سجل)</span>
                </CardTitle>
                <CardDescription className="text-xs">
                  توثيق كافة الرسائل الصادرة من محرك الأتمتة لكافة أقسام النظام
                </CardDescription>
              </div>

              <Button
                variant="outline"
                size="sm"
                onClick={() => refetchLogs()}
                className="text-xs h-8 gap-1.5 rounded-xl"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>تحديث السجل</span>
              </Button>
            </CardHeader>
            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-right border-collapse">
                  <thead>
                    <tr className="bg-slate-100/60 border-b border-slate-200 text-slate-600">
                      <th className="p-3 font-bold">#</th>
                      <th className="p-3 font-bold">المستلم</th>
                      <th className="p-3 font-bold">رقم الهاتف</th>
                      <th className="p-3 font-bold">نوع الإشعار</th>
                      <th className="p-3 font-bold">محتوى الرسالة</th>
                      <th className="p-3 font-bold">الحالة</th>
                      <th className="p-3 font-bold">التوقيت</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {logs.map((log, idx) => (
                      <tr key={`travelnotificationshub-log-id-${log.id || idx}-${idx}`} className="hover:bg-slate-50/70 transition-colors">
                        <td className="p-3 font-mono text-slate-400">{log.id}</td>
                        <td className="p-3 font-bold text-slate-800">{log.recipient_name || "عميل"}</td>
                        <td className="p-3 font-mono text-slate-600" dir="ltr">
                          +{log.recipient_phone}
                        </td>
                        <td className="p-3">
                          <span className="px-2 py-0.5 rounded-lg bg-slate-100 font-mono text-[10px] text-slate-700">
                            {log.template_code || "AUTOMATION"}
                          </span>
                        </td>
                        <td className="p-3 max-w-xs truncate text-slate-600" title={log.message_body}>
                          {log.message_body}
                        </td>
                        <td className="p-3">
                          <span className="font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-lg text-[10px] border border-emerald-200">
                            تم التسليم ✓
                          </span>
                        </td>
                        <td className="p-3 text-slate-500 font-mono text-[11px] whitespace-nowrap">
                          {log.sent_at || log.created_at || "الآن"}
                        </td>
                      </tr>
                    ))}
                    {logs.length === 0 && (
                      <tr>
                        <td colSpan={7} className="text-center py-8 text-slate-400 text-xs">
                          لا توجد سجلات إرسال حالياً
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        )}

        {/* ══════════════════════════════════════════════════════════════════════════ */}
        {/* MODAL 1: STEP-BY-STEP META ONBOARDING WIZARD */}
        {/* ══════════════════════════════════════════════════════════════════════════ */}
        <Dialog open={onboardingModalOpen} onOpenChange={setOnboardingModalOpen}>
          <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto rounded-3xl" dir="rtl">
            <DialogHeader>
              <DialogTitle className="text-base font-bold flex items-center gap-2 text-slate-900">
                <HelpCircle className="w-5 h-5 text-blue-600" />
                <span>دليل إنشاء حساب مطور واستخراج بيانات الربط من Meta</span>
              </DialogTitle>
              <DialogDescription className="text-xs">
                خطوات واضحة وسريعة لربط تطبيق الواتساب السحابي الرسمي بدون أي أخطاء
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-4 py-2 text-xs text-slate-700">
              <div className="p-3.5 rounded-2xl border border-blue-100 bg-blue-50/40 space-y-1.5">
                <div className="font-bold text-blue-900 flex items-center justify-between">
                  <span>الخطوة 1: تسجيل الدخول إلى منصة مطوري Meta</span>
                  <a
                    href="https://developers.facebook.com"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-blue-600 hover:underline flex items-center gap-1 font-bold text-[11px]"
                  >
                    فتح الموقع ↗
                  </a>
                </div>
                <p className="text-[11px] text-slate-600 leading-relaxed">
                  توجه إلى <strong>developers.facebook.com</strong> وسجل الدخول باستخدام حساب فيسبوك الخاص بنشاطك التجاري.
                </p>
              </div>

              <div className="p-3.5 rounded-2xl border border-slate-200 bg-slate-50/50 space-y-1.5">
                <div className="font-bold text-slate-900">الخطوة 2: إنشاء تطبيق من نوع Business وإضافة WhatsApp</div>
                <p className="text-[11px] text-slate-600 leading-relaxed">
                  من القائمة العلوية اضغط على <strong>My Apps &gt; Create App</strong>، واختر نوع التطبيق <strong>Business</strong>. ثم اضغط على <strong>Set Up</strong> بجانب منتج WhatsApp.
                </p>
              </div>

              <div className="p-3.5 rounded-2xl border border-slate-200 bg-slate-50/50 space-y-1.5">
                <div className="font-bold text-slate-900">الخطوة 3: استخراج المعرفات الأساسية (API Setup)</div>
                <ul className="list-disc list-inside space-y-1 text-[11px] text-slate-600 pr-2">
                  <li><strong>Phone number ID:</strong> معرف رقم الهاتف الخاص بالإرسال السحابي.</li>
                  <li><strong>WhatsApp Business Account ID:</strong> معرف حساب الأعمال (WABA ID).</li>
                  <li><strong>App ID:</strong> يظهر في أعلى الشريط العلوي للمنصة.</li>
                  <li><strong>Permanent Token:</strong> انسخ مفتاح الوصول.</li>
                </ul>
              </div>

              <div className="p-3.5 rounded-2xl border border-emerald-100 bg-emerald-50/40 space-y-1.5">
                <div className="font-bold text-emerald-900">الخطوة 4: الاستيراد الذكي التلقائي</div>
                <p className="text-[11px] text-slate-600 leading-relaxed">
                  يمكنك نسخ كود الـ cURL بالكامل واستخدام زر <strong>الاستيراد الذكي</strong> داخل نظامنا لملء كافة الحقول بضغطة زر واحدة!
                </p>
              </div>
            </div>

            <DialogFooter className="gap-2">
              <a
                href="https://developers.facebook.com/apps"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs px-4 py-2 rounded-xl"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>فتح Meta Developer Console الآن</span>
              </a>
              <Button variant="outline" size="sm" onClick={() => setOnboardingModalOpen(false)} className="text-xs rounded-xl">
                إغلاق
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* ══════════════════════════════════════════════════════════════════════════ */}
        {/* MODAL 2: SMART CREDENTIALS IMPORTER (cURL / JSON) */}
        {/* ══════════════════════════════════════════════════════════════════════════ */}
        <Dialog open={smartImportModalOpen} onOpenChange={setSmartImportModalOpen}>
          <DialogContent className="max-w-xl rounded-3xl" dir="rtl">
            <DialogHeader>
              <DialogTitle className="text-base font-bold flex items-center gap-2 text-slate-900">
                <Zap className="w-5 h-5 text-amber-500" />
                <span>مستورد بيانات Meta الذكي (Auto-Extract & Populate)</span>
              </DialogTitle>
              <DialogDescription className="text-xs">
                الصق كود cURL أو استجابة JSON أو النص المنسوخ من Meta، وسيقوم النظام باستخراج المعرفات وملء الحقول فورياً
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-3 py-2 text-xs">
              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">
                  الصق الكود أو النص هنا (cURL / JSON / Text):
                </label>
                <Textarea
                  rows={7}
                  value={smartImportText}
                  onChange={(e) => setSmartImportText(e.target.value)}
                  placeholder={`مثال:
curl -i -X POST "https://graph.facebook.com/v21.0/105544332211000/messages" \\
-H "Authorization: Bearer EAAG_EXAMPLE_TOKEN..." \\
-d '{"messaging_product": "whatsapp"}'`}
                  dir="ltr"
                  className="font-mono text-xs leading-relaxed rounded-xl"
                />
              </div>

              <div className="p-3 bg-slate-50 border rounded-xl text-[11px] text-slate-600">
                💡 <strong>نصيحة:</strong> انسخ كود الـ cURL من صفحة <strong>API Setup</strong> والصقه هنا مباشرة.
              </div>
            </div>

            <DialogFooter className="gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setSmartImportText(`curl -i -X POST "https://graph.facebook.com/v21.0/105544332211000/messages" \\
-H "Authorization: Bearer EAAG_OMNIFLY_META_CLOUD_API_TOKEN_2026" \\
-d '{"messaging_product": "whatsapp", "to": "966505544332"}'`);
                }}
                className="text-xs rounded-xl"
              >
                تجربة نص نموذجي
              </Button>

              <Button
                onClick={handleSmartImport}
                className="bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs gap-1.5 rounded-xl"
              >
                <Zap className="w-4 h-4" />
                <span>تحليل واستيراد البيانات للحقول تلقائياً ⚡</span>
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* ══════════════════════════════════════════════════════════════════════════ */}
        {/* MODAL 3: EDIT AUTOMATION MESSAGE TEMPLATE & SMARTPHONE PREVIEW */}
        {/* ══════════════════════════════════════════════════════════════════════════ */}
        <Dialog open={editRuleModalOpen} onOpenChange={setEditRuleModalOpen}>
          <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto rounded-3xl" dir="rtl">
            <DialogHeader>
              <DialogTitle className="text-base font-bold flex items-center gap-2 text-slate-900">
                <Edit2 className="w-5 h-5 text-amber-500" />
                <span>تعديل نص ورسالة الأتمتة: {editingRule?.name}</span>
              </DialogTitle>
              <DialogDescription className="text-xs">
                خصص صياغة الرسالة، أضف المتغيرات الديناميكية الحية، وشاهد المعاينة اللحظية
              </DialogDescription>
            </DialogHeader>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 py-2 text-xs">
              {/* Form Side */}
              <div className="space-y-4">
                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1">عنوان قاعدة الأتمتة</label>
                  <Input
                    value={ruleNameDraft}
                    onChange={(e) => setRuleNameDraft(e.target.value)}
                    className="text-xs font-bold rounded-xl"
                  />
                </div>

                {/* Comprehensive Custom Timing Controls */}
                <div className="bg-amber-50/70 p-3.5 rounded-2xl border border-amber-200/80 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-amber-950 flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 text-amber-600" />
                      <span>التحكم في وقت الإرسال والجدولة المخصصة:</span>
                    </span>
                    <Badge className="bg-amber-100 text-amber-900 border-amber-300 text-[10px]">
                      جدولة ذكية
                    </Badge>
                  </div>

                  {/* Timing Mode Selector */}
                  <div className="space-y-1">
                    <label className="text-[11px] font-bold text-slate-600">نمط توقيت الإرسال:</label>
                    <select
                      value={ruleTimingModeDraft}
                      onChange={(e) => setRuleTimingModeDraft(e.target.value)}
                      className="w-full h-9 px-3 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-800 focus:outline-none focus:border-amber-500"
                    >
                      <option value="immediate">⚡ فوري لحظي (عند تسجيل العملية أو وقوع الحدث مباشرة)</option>
                      <option value="daily_time">⏰ يومياً في توقيت محدد (صباحاً أو مساءً)</option>
                      <option value="before_travel_exit">✈️ قبل موعد السفر أو المغادرة بعدد أيام محدد</option>
                      <option value="before_passport_expiry">🛂 قبل تاريخ انتهاء صلاحية الجواز بعدد أيام محدد</option>
                    </select>
                  </div>

                  {/* Conditional Timing Inputs based on Mode */}
                  {ruleTimingModeDraft === "daily_time" && (
                    <div className="space-y-1">
                      <label className="text-[11px] font-bold text-slate-600">الوقت المحدد للإرسال يومياً:</label>
                      <Input
                        type="time"
                        value={ruleTimingTimeDraft}
                        onChange={(e) => setRuleTimingTimeDraft(e.target.value)}
                        className="h-9 text-xs font-mono font-bold bg-white rounded-xl"
                      />
                      <span className="text-[10px] text-slate-500 block">
                        يتم تشغيل محرك الفحص في الخلفية وإرسال كافة الرسائل المستحقة في هذا التوقيت
                      </span>
                    </div>
                  )}

                  {(ruleTimingModeDraft === "before_travel_exit" || ruleTimingModeDraft === "before_passport_expiry") && (
                    <div className="grid grid-cols-2 gap-2">
                      <div className="space-y-1">
                        <label className="text-[11px] font-bold text-slate-600">عدد الأيام المسبقة:</label>
                        <Input
                          type="number"
                          min="1"
                          max="365"
                          value={ruleTimingDaysDraft}
                          onChange={(e) => setRuleTimingDaysDraft(parseInt(e.target.value) || 1)}
                          className="h-9 text-xs font-mono font-bold bg-white rounded-xl"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-[11px] font-bold text-slate-600">ساعة الإرسال باليوم المستهدف:</label>
                        <Input
                          type="time"
                          value={ruleTimingTimeDraft}
                          onChange={(e) => setRuleTimingTimeDraft(e.target.value)}
                          className="h-9 text-xs font-mono font-bold bg-white rounded-xl"
                        />
                      </div>
                    </div>
                  )}

                  {/* Preferred Gateway Selector */}
                  <div className="space-y-1 pt-1 border-t border-amber-200/50">
                    <label className="text-[11px] font-bold text-slate-600">بوابة الإرسال المعتمدة لهذه القاعدة:</label>
                    <select
                      value={ruleGatewayDraft}
                      onChange={(e) => setRuleGatewayDraft(e.target.value)}
                      className="w-full h-9 px-3 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-800 focus:outline-none focus:border-amber-500"
                    >
                      <option value="4whatsapp">🌐 بوابة 4WhatsApp السحابية (إرسال آلي صامت بالخلفية عبر رقمك)</option>
                      <option value="whatsapp_web">🔗 واتساب ويب الرسمي (رابط مباشر ديناميكي web.whatsapp.com)</option>
                      <option value="desktop_app">💻 تطبيق واتساب للكمبيوتر (بروتوكول رسمي whatsapp://)</option>
                      <option value="meta_cloud">☁️ Meta WhatsApp Cloud API (قوالب تجارية موثقة)</option>
                    </select>
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-bold text-slate-700">نص الرسالة المرسلة للعميل</label>
                    <span className="text-[10px] text-slate-400">يدعم تنسيقات واتساب (*عريض*، _مائل_) والرموز التعبيرية</span>
                  </div>
                  <Textarea
                    rows={8}
                    value={customMessageDraft}
                    onChange={(e) => setCustomMessageDraft(e.target.value)}
                    className="text-xs leading-relaxed font-sans rounded-xl"
                    dir="rtl"
                  />
                </div>

                {/* Placeholders quick insertion chips */}
                <div>
                  <span className="text-[11px] font-bold text-slate-700 block mb-1.5">
                    انقر لإدراج متغير ديناميكي في نص الرسالة (المسافرين، الجوازات، والرحلات):
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {[
                      "{passenger_name}",
                      "{passport_no}",
                      "{nationality}",
                      "{expiry_date}",
                      "{days_left}",
                      "{makkah_exit_date}",
                      "{stay_duration}",
                      "{package_name}",
                      "{visa_no}",
                      "{phone_number}",
                      "{customer_name}",
                      "{agency_name}",
                      "{invoice_no}",
                      "{amount}",
                      "{currency}",
                      "{pnr}",
                      "{flight_no}",
                      "{departure_date}",
                      "{hotel_name}",
                      "{voucher_no}",
                      "{portal_url}"
                    ].map((placeholder, idx) => (
                      <button
                        key={`travelnotificationshub-placeholder-${placeholder || idx}-${idx}`}
                        type="button"
                        onClick={() => handleInsertPlaceholder(placeholder)}
                        className="text-[10px] font-mono font-bold px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 transition-colors"
                      >
                        + {placeholder}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Smartphone Simulator Preview Side */}
              <div className="flex flex-col items-center">
                <span className="text-xs font-bold text-slate-500 mb-2">معاينة الرسالة الحية على شاشة WhatsApp</span>
                <div className="w-full max-w-[290px] bg-slate-900 rounded-[32px] p-3.5 shadow-xl border-4 border-slate-800">
                  <div className="bg-emerald-800 text-white p-2.5 rounded-t-xl flex items-center gap-2 text-[11px]">
                    <div className="w-7 h-7 rounded-full bg-emerald-600 flex items-center justify-center font-bold text-[10px] shrink-0">
                      WA
                    </div>
                    <div className="truncate">
                      <div className="font-bold leading-none truncate">{agencyName}</div>
                      <div className="text-[9px] text-emerald-200">
                        {ruleGatewayDraft === "4whatsapp" ? "4WhatsApp Cloud Connected ✓" : "واتساب الرسمي ✓"}
                      </div>
                    </div>
                  </div>

                  <div className="bg-[#efeae2] p-3 rounded-b-xl min-h-[300px] max-h-[380px] overflow-y-auto flex flex-col justify-end">
                    <div className="bg-white rounded-xl p-3 shadow-sm text-slate-800 text-[11px] leading-relaxed whitespace-pre-line border border-slate-200 relative">
                      {customMessageDraft
                        ? customMessageDraft
                            .replace(/\{passenger_name\}|\{customer_name\}/g, "سالم مسعد اليمني")
                            .replace(/\{passport_no\}/g, "08945621")
                            .replace(/\{nationality\}/g, "يمني")
                            .replace(/\{expiry_date\}/g, "18 ديسمبر 2026")
                            .replace(/\{days_left\}/g, "42")
                            .replace(/\{makkah_exit_date\}/g, "20 نوفمبر 2026")
                            .replace(/\{stay_duration\}/g, "14 يوماً")
                            .replace(/\{package_name\}/g, "باقة العمرة الذهبية VIP")
                            .replace(/\{visa_no\}/g, "UMR-88492")
                            .replace(/\{agency_name\}/g, agencyName)
                            .replace(/\{invoice_no\}/g, "INV-2026-1049")
                            .replace(/\{amount\}/g, "1,850")
                            .replace(/\{currency\}/g, currency)
                            .replace(/\{pnr\}/g, "6X9ZKL")
                            .replace(/\{flight_no\}/g, "SV 112")
                            .replace(/\{departure_date\}/g, "15 نوفمبر 2026")
                            .replace(/\{hotel_name\}/g, "سويس أوتيل المقام مكة")
                            .replace(/\{voucher_no\}/g, "HTL-8842")
                            .replace(/\{ticket_url\}|\{portal_url\}/g, "https://omnifly.app/t/preview")
                        : "معاينة الرسالة ستظهر هنا..."}
                      <div className="text-[9px] text-slate-400 text-left mt-1.5 font-mono flex items-center justify-end gap-1">
                        <span>{ruleTimingTimeDraft || "10:45"} م</span>
                        <CheckCheck className="w-3 h-3 text-blue-500 inline" />
                      </div>
                    </div>
                  </div>
                </div>

                <div className="mt-3 text-center">
                  <Badge variant="outline" className="text-[10px] text-slate-600 bg-slate-50 font-mono">
                    بوابة الإرسال: {ruleGatewayDraft} | النمط: {ruleTimingModeDraft}
                  </Badge>
                </div>
              </div>
            </div>

            <DialogFooter className="gap-2">
              <Button variant="outline" size="sm" onClick={() => setEditRuleModalOpen(false)} className="text-xs rounded-xl">
                إلغاء
              </Button>

              <Button
                onClick={() => {
                  if (editingRule) {
                    updateRuleMutation.mutate({
                      id: editingRule.id,
                      name: ruleNameDraft,
                      custom_message: customMessageDraft,
                      timing_desc: ruleTimingDraft,
                      timing_mode: ruleTimingModeDraft,
                      timing_time: ruleTimingTimeDraft,
                      timing_days: ruleTimingDaysDraft,
                      preferred_gateway: ruleGatewayDraft
                    });
                  }
                }}
                disabled={updateRuleMutation.isPending}
                className="bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs gap-1.5 rounded-xl shadow-md shadow-emerald-600/20"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>حفظ واعتماد التعديل والجدولة 💾</span>
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* ══════════════════════════════════════════════════════════════════════════ */}
        {/* MODAL 4: TEST SEND TO ANY PHONE NUMBER */}
        {/* ══════════════════════════════════════════════════════════════════════════ */}
        <Dialog open={testSendModalOpen} onOpenChange={setTestSendModalOpen}>
          <DialogContent className="max-w-md rounded-3xl" dir="rtl">
            <DialogHeader>
              <DialogTitle className="text-base font-bold flex items-center gap-2 text-slate-900">
                <Send className="w-5 h-5 text-teal-600" />
                <span>إرسال تجريبي فوري لقاعدة الأتمتة</span>
              </DialogTitle>
              <DialogDescription className="text-xs">
                أدخل رقم الهاتف لتجربة إرسال هذه الرسالة والتحقق من وصولها عبر الواتساب
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-4 py-2 text-xs">
              <div>
                <span className="text-slate-500 block text-[11px] mb-1">اسم القاعدة المختارة:</span>
                <span className="font-bold text-slate-800 text-xs">{testSendRule?.name}</span>
              </div>

              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">
                  رقم هاتف الواتساب التجريبي (مع رمز الدولة)
                </label>
                <Input
                  value={testSendPhone}
                  onChange={(e) => setTestSendPhone(e.target.value)}
                  placeholder="966505544332"
                  dir="ltr"
                  className="font-mono text-xs font-bold rounded-xl"
                />
              </div>

              <div className="bg-slate-50 border rounded-2xl p-3 text-[11px] text-slate-700 max-h-36 overflow-y-auto whitespace-pre-line leading-relaxed">
                {testSendRule?.custom_message || testSendRule?.effective_message}
              </div>
            </div>

            <DialogFooter className="gap-2">
              <Button variant="outline" size="sm" onClick={() => setTestSendModalOpen(false)} className="text-xs rounded-xl">
                إلغاء
              </Button>

              <Button
                onClick={() => {
                  if (testSendRule) {
                    testSendMutation.mutate({
                      rule_id: testSendRule.id,
                      recipient_phone: testSendPhone
                    });
                  }
                }}
                disabled={testSendMutation.isPending}
                className="bg-teal-600 hover:bg-teal-500 text-white font-bold text-xs gap-1.5 rounded-xl"
              >
                <Send className="w-4 h-4" />
                <span>إرسال تجريبي الآن 🚀</span>
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </AdminLayout>
  );
}
