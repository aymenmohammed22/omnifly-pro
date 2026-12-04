import React, { useState, useEffect, useRef } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import {
  MessageSquare,
  Send,
  Search,
  RefreshCw,
  CheckCheck,
  Check,
  Clock,
  Paperclip,
  Plus,
  Landmark,
  Building2,
  Users,
  UserCheck,
  Zap,
  Hand,
  Sparkles,
  FileText,
  X,
  Phone,
  BellRing,
  ArrowRight,
  ArrowLeft,
  ChevronLeft,
  Video,
  MoreVertical,
  Smile,
  Mic,
  Camera,
  CheckCircle2,
  Copy,
  SlidersHorizontal,
  ExternalLink,
  ShieldCheck,
  Info,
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

const CONTACT_BADGE: Record<string, { label: string; className: string; icon: string }> = {
  embassy: { label: "سفارة / قنصلية", className: "bg-indigo-100 text-indigo-800 border-indigo-200", icon: "🏛️" },
  supplier: { label: "مورد / مكتب معتمد", className: "bg-amber-100 text-amber-800 border-amber-200", icon: "🏢" },
  customer: { label: "عميل", className: "bg-emerald-100 text-emerald-800 border-emerald-200", icon: "👤" },
  passenger: { label: "مسافر", className: "bg-sky-100 text-sky-800 border-sky-200", icon: "✈️" },
  other: { label: "جهة اتصال", className: "bg-slate-100 text-slate-700 border-slate-200", icon: "💬" },
};

export function WhatsAppChatWorkspace({ initialPhone }: { initialPhone?: string }) {
  const qc = useQueryClient();
  const { toast } = useToast();

  const [filterType, setFilterType] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [selectedPhone, setSelectedPhone] = useState<string>(initialPhone || "");
  const [mobileShowChat, setMobileShowChat] = useState<boolean>(Boolean(initialPhone));
  const [messageText, setMessageText] = useState("");
  const [attachment, setAttachment] = useState<{ name: string; base64: string; type: string } | null>(null);

  // Modals
  const [newChatOpen, setNewChatOpen] = useState(false);
  const [newChatPhone, setNewChatPhone] = useState("");
  const [newChatName, setNewChatName] = useState("");
  const [newChatType, setNewChatType] = useState<"embassy" | "supplier" | "customer" | "passenger" | "other">("embassy");

  // Visa Transaction Link Modal
  const [transactionModalOpen, setTransactionModalOpen] = useState(false);
  const [transactionSearch, setTransactionSearch] = useState("");
  const [selectedVisaId, setSelectedVisaId] = useState<number | null>(null);

  // Template Modal
  const [templateModalOpen, setTemplateModalOpen] = useState(false);
  const [selectedTemplateCategory, setSelectedTemplateCategory] = useState<string>("all");

  // Inbound Simulation
  const [simInboundOpen, setSimInboundOpen] = useState(false);
  const [simBody, setSimBody] = useState("تم استلام المعاملة في السفارة وتأكيد مراجعة الجواز بنجاح.");
  const [simPhone, setSimPhone] = useState("");
  const [simName, setSimName] = useState("");
  const [simType, setSimType] = useState<"embassy" | "supplier" | "customer">("embassy");

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const sp = new URLSearchParams(window.location.search);
      const urlPhone = sp.get("phone");
      if (urlPhone) {
        const cleaned = urlPhone.replace(/\D/g, "").replace(/^00+/, "");
        setSelectedPhone(cleaned);
        setMobileShowChat(true);
        fetchWithAuth("/api/whatsapp/chat/mark-read", {
          method: "POST",
          body: JSON.stringify({ phone: cleaned }),
        }).catch(() => {});
      }
    }
  }, []);

  useEffect(() => {
    if (initialPhone) {
      const cleaned = initialPhone.replace(/\D/g, "").replace(/^00+/, "");
      setSelectedPhone(cleaned);
      setMobileShowChat(true);
      fetchWithAuth("/api/whatsapp/chat/mark-read", {
        method: "POST",
        body: JSON.stringify({ phone: cleaned }),
      }).catch(() => {});
      qc.invalidateQueries({ queryKey: ["whatsapp-chat-conversations"] });
      qc.invalidateQueries({ queryKey: ["admin-notifications"] });
    }
  }, [initialPhone, qc]);

  useEffect(() => {
    const handleNav = (e: any) => {
      const p = e?.detail?.phone;
      if (p) {
        const cleaned = String(p).replace(/\D/g, "").replace(/^00+/, "");
        setSelectedPhone(cleaned);
        setMobileShowChat(true);
        fetchWithAuth("/api/whatsapp/chat/mark-read", {
          method: "POST",
          body: JSON.stringify({ phone: cleaned }),
        }).catch(() => {});
        qc.invalidateQueries({ queryKey: ["whatsapp-chat-conversations"] });
        qc.invalidateQueries({ queryKey: ["admin-notifications"] });
      }
    };
    window.addEventListener("omnifly:notification-navigate", handleNav);
    return () => window.removeEventListener("omnifly:notification-navigate", handleNav);
  }, [qc]);

  // Status & Mode Query
  const { data: fourWaStatus } = useQuery<any>({
    queryKey: ["travel-4whatsapp-status"],
    queryFn: () => fetchWithAuth("/api/travel/whatsapp/4whatsapp/status"),
    staleTime: 15000,
  });

  const dispatchMode: "auto" | "manual" = fourWaStatus?.config?.dispatch_mode === "manual" ? "manual" : "auto";
  const is4WaConnected = fourWaStatus?.linked || fourWaStatus?.config?.session_status === "connected";

  // Conversations Query
  const {
    data: convData,
    isLoading: convLoading,
    refetch: refetchConversations,
  } = useQuery<{
    conversations: any[];
    counts: { all: number; unreadTotal: number; pendingTotal: number; embassy: number; supplier: number; customer: number; passenger: number };
    dispatchMode: "auto" | "manual";
  }>({
    queryKey: ["whatsapp-chat-conversations", filterType, search],
    queryFn: () => {
      const q = new URLSearchParams();
      if (filterType !== "all") q.set("category", filterType);
      if (search.trim()) q.set("search", search.trim());
      return fetchWithAuth(`/api/whatsapp/chat/conversations?${q.toString()}`);
    },
    refetchInterval: 10000,
  });

  const conversations = convData?.conversations || [];

  useEffect(() => {
    if (!selectedPhone && conversations.length > 0 && typeof window !== "undefined" && window.innerWidth >= 1024) {
      setSelectedPhone(conversations[0].phone);
    }
  }, [conversations, selectedPhone]);

  const activeConversation = conversations.find((c) => c.phone === selectedPhone) || null;

  // Real Context Data: Real Embassies, Suppliers, Visas & Templates
  const { data: contextData } = useQuery<{
    embassies: any[];
    suppliers: any[];
    visaTransactions: any[];
    customers: any[];
    passengers: any[];
    templates: any[];
  }>({
    queryKey: ["whatsapp-chat-context-data"],
    queryFn: () => fetchWithAuth("/api/whatsapp/chat/context-data"),
    staleTime: 30000,
  });

  // Messages Thread Query
  const {
    data: threadData,
    isLoading: threadLoading,
    refetch: refetchThread,
  } = useQuery<{
    phone: string;
    contact: any;
    messages: any[];
    dispatchMode: "auto" | "manual";
  }>({
    queryKey: ["whatsapp-chat-messages", selectedPhone],
    enabled: Boolean(selectedPhone),
    queryFn: () => fetchWithAuth(`/api/whatsapp/chat/messages/${encodeURIComponent(selectedPhone)}`),
    refetchInterval: 7000,
  });

  // Mark thread read
  useEffect(() => {
    if (!selectedPhone) return;
    if (activeConversation && Number(activeConversation.unread_count || 0) > 0) {
      fetchWithAuth("/api/whatsapp/chat/mark-read", {
        method: "POST",
        body: JSON.stringify({ phone: selectedPhone }),
      })
        .then(() => {
          qc.invalidateQueries({ queryKey: ["whatsapp-chat-conversations"] });
          qc.invalidateQueries({ queryKey: ["admin-notifications"] });
        })
        .catch(() => {});
    }
  }, [selectedPhone, activeConversation?.unread_count]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [threadData?.messages?.length, selectedPhone]);

  // Mode Toggle
  const toggleModeMutation = useMutation({
    mutationFn: (mode: "auto" | "manual") =>
      fetchWithAuth("/api/travel/whatsapp/4whatsapp/dispatch-mode", {
        method: "POST",
        body: JSON.stringify({ dispatch_mode: mode }),
      }),
    onSuccess: (res: any) => {
      qc.invalidateQueries({ queryKey: ["travel-4whatsapp-status"] });
      qc.invalidateQueries({ queryKey: ["whatsapp-chat-conversations"] });
      toast({
        title: res?.dispatch_mode === "manual" ? "تم التحويل إلى الوضع اليدوي ✋" : "تم تفعيل الإرسال الأوتوماتيكي ⚡",
        description:
          res?.dispatch_mode === "manual"
            ? "ستتوقف الرسائل التلقائية وتُحفظ في قائمة الانتظار لتراجعها وتتحكم فيها قبل الإرسال."
            : "سيتم إرسال كافة رسائل السفارات والموردين والعملاء تلقائياً وبشكل فوري عبر 4WhatsApp.",
      });
    },
  });

  // Send Message Mutation
  const sendMessageMutation = useMutation({
    mutationFn: (payload: any) =>
      fetchWithAuth("/api/whatsapp/chat/send", {
        method: "POST",
        body: JSON.stringify(payload),
      }),
    onSuccess: (res: any) => {
      setMessageText("");
      setAttachment(null);
      qc.invalidateQueries({ queryKey: ["whatsapp-chat-messages", selectedPhone] });
      qc.invalidateQueries({ queryKey: ["whatsapp-chat-conversations"] });
      if (res?.status === "pending_manual") {
        toast({
          title: "حُفظت في قائمة الإرسال اليدوي ⏳",
          description: "النظام في الوضع اليدوي؛ يمكنك مراجعة الرسالة وإرسالها متى شئت بنقرة زر.",
        });
      } else {
        toast({
          title: "تم الإرسال بنجاح 🚀",
          description: "تم تسليم الرسالة عبر بوابة 4WhatsApp المتصلة.",
        });
      }
    },
    onError: (err: any) => {
      toast({ variant: "destructive", title: "تعذر إرسال الرسالة", description: err?.message });
    },
  });

  // Send Pending Manual Message Mutation
  const sendPendingMutation = useMutation({
    mutationFn: (id: number) => fetchWithAuth(`/api/whatsapp/chat/send-pending/${id}`, { method: "POST" }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["whatsapp-chat-messages", selectedPhone] });
      qc.invalidateQueries({ queryKey: ["whatsapp-chat-conversations"] });
      toast({ title: "تم إرسال الرسالة المعلقة بنجاح عبر 4WhatsApp ✅" });
    },
    onError: (err: any) => {
      toast({ variant: "destructive", title: "فشل إرسال الرسالة", description: err?.message });
    },
  });

  // Poll Inbound
  const pollInboundMutation = useMutation({
    mutationFn: () => fetchWithAuth<any>("/api/whatsapp/chat/poll-4whatsapp", { method: "POST" }),
    onSuccess: (res: any) => {
      qc.invalidateQueries({ queryKey: ["whatsapp-chat-conversations"] });
      qc.invalidateQueries({ queryKey: ["whatsapp-chat-messages"] });
      qc.invalidateQueries({ queryKey: ["admin-notifications"] });
      toast({
        title: "تمت مزامنة رسائل 4WhatsApp",
        description: res?.imported > 0 ? `تم استيراد ${res.imported} رسالة واردة جديدة.` : "لا توجد رسائل واردة جديدة حالياً.",
      });
    },
    onError: (err: any) => {
      toast({ variant: "destructive", title: "ملاحظة المزامنة", description: err?.message });
    },
  });

  // Sim Inbound
  const simInboundMutation = useMutation({
    mutationFn: () =>
      fetchWithAuth("/api/whatsapp/chat/receive-inbound", {
        method: "POST",
        body: JSON.stringify({
          phone: simPhone || selectedPhone || "966500001122",
          contact_name: simName || undefined,
          contact_type: simType,
          message_body: simBody,
        }),
      }),
    onSuccess: (res: any) => {
      setSimInboundOpen(false);
      if (res?.contact?.phoneNormalized) setSelectedPhone(res.contact.phoneNormalized);
      qc.invalidateQueries({ queryKey: ["whatsapp-chat-conversations"] });
      qc.invalidateQueries({ queryKey: ["whatsapp-chat-messages"] });
      qc.invalidateQueries({ queryKey: ["admin-notifications"] });
      toast({
        title: "وصلت رسالة واردة جديدة 🔔",
        description: "تم تسجيل الرد الوارد وأُضيف تنبيه فوري في جرس التنبيهات بالشريط العلوي.",
      });
    },
  });

  const handleSend = (force = false) => {
    if (!selectedPhone) return;
    if (!messageText.trim() && !attachment) return;

    sendMessageMutation.mutate({
      phone: selectedPhone,
      contact_name: threadData?.contact?.contactName || activeConversation?.contact_name,
      contact_type: threadData?.contact?.contactType || activeConversation?.contact_type || "other",
      message_body: messageText,
      file_base64: attachment?.base64,
      file_name: attachment?.name,
      file_type: attachment?.type,
      force_send: force || dispatchMode === "auto",
    });
  };

  const handleFilePick = (file?: File | null) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setAttachment({
        name: file.name,
        base64: String(reader.result),
        type: file.type || "application/octet-stream",
      });
    };
    reader.readAsDataURL(file);
  };

  // Helper to inject real transaction into composer
  const handleSelectVisaTransaction = (visa: any) => {
    const isEmb = activeConversation?.contact_type === "embassy";
    const isSupp = activeConversation?.contact_type === "supplier";

    let text = "";
    if (isEmb) {
      text = `سعادة مسؤولي شؤون التأشيرات والقنصلية المحترمين،\nتحية طيبة وبعد،،\nنرفق لسعادتكم بيانات المعاملة رقم ${visa.visa_number || visa.id} الخاصة بالعميل/المسافر ${visa.customer_name} (جواز سفر رقم: ${visa.passport_number || "-"}).\nنوع التأشيرة: ${visa.visa_type || "تأشيرة سياحية"} - الحالة: ${visa.status || "قيد المعالجة"}.\nشاكرين ومقدرين حسن تعاونكم الدائم.\nوكالة أومني فلاي للسفريات والسياحة`;
    } else if (isSupp) {
      text = `الأخوة الشركاء الكرام،\nتحية طيبة،،\nيرجى اعتماد وإصدار المعاملة رقم ${visa.visa_number || visa.id} باسم العميل ${visa.customer_name} (جواز: ${visa.passport_number || "-"}). تم استكمال كافة الإجراءات.\nخالص التحايا والتقدير.`;
    } else {
      text = `عزيزنا العميل ${visa.customer_name} المحترم،\nنفيدكم بتحديث معاملتكم رقم ${visa.visa_number || visa.id} (جواز: ${visa.passport_number || "-"}). الحالة الحالية: ${visa.status || "قيد المعالجة"}.\nوكالة أومني فلاي للسفريات والسياحة ✈️`;
    }

    setMessageText(text);
    setTransactionModalOpen(false);
    toast({
      title: "تم ربط المعاملة بنجاح 📋",
      description: "تم إدراج بيانات المعاملة الحقيقية في مربع الرسالة، يمكنك مراجعتها وتعديلها بحرية قبل الإرسال.",
    });
  };

  const activeContact = threadData?.contact || activeConversation;
  const activeBadge = CONTACT_BADGE[activeContact?.contactType || activeContact?.contact_type] || CONTACT_BADGE.other;

  return (
    <div className="space-y-4 font-sans" dir="rtl">
      {/* ══════════════════════════════════════════════════════════════════ */}
      {/* TOP BRANDING & WORKSPACE CONTROL BAR (Itqan Soft + OmniFly Pro) */}
      {/* ══════════════════════════════════════════════════════════════════ */}
      <div className="bg-gradient-to-r from-slate-950 via-slate-900 to-emerald-950 border border-slate-800 text-white rounded-3xl p-4 sm:p-5 shadow-2xl">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          {/* Logo pairing & title */}
          <div className="flex items-center gap-3.5">
            <div className="flex items-center gap-2 bg-white/10 backdrop-blur-md p-1.5 sm:p-2 rounded-2xl border border-white/15 shrink-0 shadow-inner">
              <img
                src="/assets/aistudio/itqanlogo_804ee922.png"
                alt="Itqan Soft"
                className="h-8 sm:h-9 w-auto object-contain"
              />
              <div className="h-6 w-px bg-white/20" />
              <img
                src="/assets/aistudio/omnifly_pro__8dbf6d99.png"
                alt="OmniFly Pro"
                className="h-8 sm:h-9 w-auto object-contain"
              />
            </div>
            <div className="space-y-0.5">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-base sm:text-lg font-black tracking-tight text-white flex items-center gap-2">
                  <span>محادثات واتساب المباشرة (4WhatsApp Workspace)</span>
                  <span className="text-xs px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 font-bold">
                    v1.1.0 Pro
                  </span>
                </h2>
              </div>
              <p className="text-xs text-slate-300 hidden sm:block leading-relaxed">
                التواصل المباشر مع السفارات والقنصليات، الموردين المعتمدين، العملاء والمسافرين مع إدراج بيانات المعاملات الحقيقية والتحكم في النص المرسل.
              </p>
            </div>
          </div>

          {/* Controls & Mode Switch */}
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {/* Status indicator */}
            <div className="flex items-center gap-2 bg-slate-900/80 border border-slate-800 px-3 py-1.5 rounded-2xl text-xs">
              <span className={`w-2.5 h-2.5 rounded-full ${is4WaConnected ? "bg-emerald-500 animate-pulse" : "bg-amber-400"}`} />
              <span className="font-bold text-slate-200">
                {is4WaConnected ? "4WhatsApp: متصل 🟢" : "4WhatsApp: محلي/جاهز 🟡"}
              </span>
            </div>

            {/* Auto vs Manual toggle */}
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => toggleModeMutation.mutate(dispatchMode === "auto" ? "manual" : "auto")}
              disabled={toggleModeMutation.isPending}
              className={`rounded-2xl text-xs font-bold gap-1.5 transition-all shadow-sm ${
                dispatchMode === "manual"
                  ? "bg-amber-500/20 border-amber-400/50 text-amber-300 hover:bg-amber-500/30"
                  : "bg-emerald-600 border-emerald-500 text-white hover:bg-emerald-500"
              }`}
            >
              {dispatchMode === "manual" ? (
                <>
                  <Hand className="w-3.5 h-3.5 text-amber-300" />
                  <span>الوضع اليدوي (قائمة المراجعة)</span>
                </>
              ) : (
                <>
                  <Zap className="w-3.5 h-3.5 text-amber-300" />
                  <span>الإرسال الأوتوماتيكي الفوري</span>
                </>
              )}
            </Button>

            {/* Inbound Simulator Modal Trigger */}
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                const firstEmb = contextData?.embassies?.[0];
                setSimPhone(selectedPhone || firstEmb?.whatsapp_number || firstEmb?.phone || "966500001122");
                setSimName(firstEmb?.name || "");
                setSimInboundOpen(true);
              }}
              className="bg-indigo-600/30 border-indigo-400/40 text-indigo-200 hover:bg-indigo-600/50 rounded-2xl text-xs font-bold gap-1.5"
            >
              <BellRing className="w-3.5 h-3.5 text-indigo-300" />
              <span>استقبال رد تجريبي</span>
            </Button>

            {/* Fast Poll Sync */}
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => pollInboundMutation.mutate()}
              disabled={pollInboundMutation.isPending}
              className="text-slate-300 hover:text-white hover:bg-slate-800 rounded-2xl h-8 w-8 p-0"
              title="مزامنة الرسائل الواردة"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${pollInboundMutation.isPending ? "animate-spin" : ""}`} />
            </Button>
          </div>
        </div>
      </div>

      {/* ══════════════════════════════════════════════════════════════════ */}
      {/* WHATSAPP MAIN CONTAINER (Mobile Responsive matching image_679e5867) */}
      {/* ══════════════════════════════════════════════════════════════════ */}
      <div className="bg-[#f0f2f5] border border-slate-300 rounded-3xl shadow-xl overflow-hidden grid grid-cols-1 lg:grid-cols-12 h-[700px] max-h-[85vh]">
        {/* ─── COLUMN 1: CONTACTS & CHATS LIST ─── */}
        <div
          className={`lg:col-span-4 border-l border-slate-200 flex flex-col bg-white h-full overflow-hidden ${
            mobileShowChat ? "hidden lg:flex" : "flex"
          }`}
        >
          {/* WhatsApp Header bar (Green theme like mobile screenshot) */}
          <div className="bg-[#008069] text-white p-3.5 shadow-md space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="text-lg font-black tracking-wide">WhatsApp</span>
                <span className="text-[11px] bg-white/20 text-white font-bold px-2 py-0.5 rounded-full">
                  OmniFly
                </span>
              </div>
              <div className="flex items-center gap-1">
                <Button
                  type="button"
                  size="sm"
                  onClick={() => setNewChatOpen(true)}
                  className="h-8 w-8 p-0 bg-white/15 hover:bg-white/25 text-white rounded-full"
                  title="بدء محادثة جديدة"
                >
                  <Plus className="w-4 h-4" />
                </Button>
              </div>
            </div>

            {/* Navigation Tabs (Chats, Embassies, Suppliers, Manual) */}
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar text-xs font-bold pt-1">
              {[
                { id: "all", label: "الدردشات", count: convData?.counts?.all },
                { id: "embassy", label: "السفارات 🏛️", count: convData?.counts?.embassy },
                { id: "supplier", label: "الموردين 🏢", count: convData?.counts?.supplier },
                { id: "customer", label: "العملاء 👤", count: convData?.counts?.customer },
                { id: "pending", label: "قائمة الانتظار ⏳", count: convData?.counts?.pendingTotal },
              ].map((tab, idx) => (
                <button
                  key={tab.id || `tab-${idx}`}
                  type="button"
                  onClick={() => setFilterType(tab.id)}
                  className={`pb-1 px-2.5 rounded-lg whitespace-nowrap transition-all cursor-pointer flex items-center gap-1 text-[11px] ${
                    filterType === tab.id
                      ? "bg-white text-[#008069] shadow-xs font-black"
                      : "text-white/80 hover:text-white hover:bg-white/10"
                  }`}
                >
                  <span>{tab.label}</span>
                  {Number(tab.count || 0) > 0 && (
                    <span
                      className={`text-[10px] px-1.5 py-0.2 rounded-full font-black ${
                        filterType === tab.id ? "bg-[#008069] text-white" : "bg-white/25 text-white"
                      }`}
                    >
                      {tab.count}
                    </span>
                  )}
                </button>
              ))}
            </div>
          </div>

          {/* Search bar inside contacts list */}
          <div className="p-2.5 border-b border-slate-100 bg-[#f0f2f5]">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-2.5" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="بحث باسم السفارة، المورد، العميل، أو الرقم..."
                className="pr-8 h-8 text-xs bg-white rounded-xl border-slate-200"
              />
            </div>
          </div>

          {/* Contacts list scroll area */}
          <div className="flex-1 overflow-y-auto divide-y divide-slate-100 bg-white">
            {convLoading ? (
              <div className="p-8 text-center text-xs text-slate-400">جاري تحميل المحادثات...</div>
            ) : conversations.length === 0 ? (
              <div className="p-8 text-center space-y-3">
                <div className="w-12 h-12 rounded-full bg-slate-100 flex items-center justify-center mx-auto text-slate-400">
                  <MessageSquare className="w-6 h-6" />
                </div>
                <div className="text-xs font-bold text-slate-600">لا توجد محادثات في هذا التصنيف بعد</div>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => setNewChatOpen(true)}
                  className="bg-emerald-600 hover:bg-emerald-700 text-white text-xs rounded-xl"
                >
                  <Plus className="w-3.5 h-3.5 ml-1" /> بدء محادثة جديدة
                </Button>
              </div>
            ) : (
              conversations.map((conv: any, idx: number) => {
                const isActive = conv.phone === selectedPhone;
                const badge = CONTACT_BADGE[conv.contact_type] || CONTACT_BADGE.other;
                return (
                  <button
                    key={conv.phone || `conv-${idx}`}
                    type="button"
                    onClick={() => {
                      setSelectedPhone(conv.phone);
                      setMobileShowChat(true);
                    }}
                    className={`w-full text-right p-3 transition-all flex items-start gap-3 cursor-pointer ${
                      isActive ? "bg-[#e9edef] border-r-4 border-[#008069]" : "hover:bg-slate-50"
                    }`}
                  >
                    {/* Circle Avatar with Category Badge Icon */}
                    <div className="relative shrink-0">
                      <div
                        className={`w-11 h-11 rounded-full flex items-center justify-center font-black text-sm shadow-xs ${
                          conv.contact_type === "embassy"
                            ? "bg-indigo-100 text-indigo-700"
                            : conv.contact_type === "supplier"
                            ? "bg-amber-100 text-amber-700"
                            : "bg-emerald-100 text-emerald-700"
                        }`}
                      >
                        {conv.contact_type === "embassy" ? (
                          <Landmark className="w-5 h-5" />
                        ) : conv.contact_type === "supplier" ? (
                          <Building2 className="w-5 h-5" />
                        ) : (
                          <Users className="w-5 h-5" />
                        )}
                      </div>
                      <span className="absolute bottom-0 right-0 w-3 h-3 rounded-full bg-emerald-500 border-2 border-white" />
                    </div>

                    {/* Contact Details */}
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-xs font-black text-slate-900 truncate">
                          {conv.contact_name || `+${conv.phone}`}
                        </span>
                        <span className="text-[10px] text-slate-400 font-mono shrink-0">
                          {String(conv.last_at || "").slice(11, 16)}
                        </span>
                      </div>

                      <div className="flex items-center justify-between gap-1">
                        <p className="text-[11px] text-slate-600 truncate flex items-center gap-1">
                          {conv.last_direction === "outbound" && (
                            <CheckCheck className="w-3.5 h-3.5 text-sky-600 inline shrink-0" />
                          )}
                          <span className="truncate">{conv.last_message || "اضغط للمحادثة"}</span>
                        </p>
                        <div className="flex items-center gap-1 shrink-0">
                          {Number(conv.pending_manual_count || 0) > 0 && (
                            <span className="px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[9px] font-black border border-amber-200">
                              {conv.pending_manual_count} يدوي
                            </span>
                          )}
                          {Number(conv.unread_count || 0) > 0 && (
                            <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-[#25d366] text-white text-[10px] font-black flex items-center justify-center shadow-xs">
                              {conv.unread_count}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 pt-0.5">
                        <span className={`text-[9px] px-1.5 py-0.2 rounded-md font-bold border ${badge.className}`}>
                          {badge.icon} {badge.label}
                        </span>
                        <span className="text-[10px] font-mono text-slate-400" dir="ltr">
                          +{conv.phone}
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* ─── COLUMN 2: ACTIVE CHAT SCREEN (Authentic WhatsApp Look & Feel) ─── */}
        <div
          className={`lg:col-span-8 flex flex-col h-full bg-[#efeae2] overflow-hidden ${
            !mobileShowChat ? "hidden lg:flex" : "flex"
          }`}
        >
          {!selectedPhone ? (
            /* Empty State */
            <div className="flex-1 flex flex-col items-center justify-center text-center p-8 bg-[#efeae2] space-y-4">
              <div className="w-20 h-20 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center shadow-md">
                <MessageSquare className="w-10 h-10" />
              </div>
              <div className="space-y-1">
                <h3 className="text-base font-black text-slate-800">OmniFly WhatsApp Workspace</h3>
                <p className="text-xs text-slate-500 max-w-sm leading-relaxed">
                  اختر سفارة أو مورداً أو عميلاً من القائمة لبدء المحادثة، أو اربط رسالتك بمعاملة تأشيرة حقيقية من قاعدة البيانات.
                </p>
              </div>
              <Button
                type="button"
                onClick={() => setNewChatOpen(true)}
                className="bg-[#008069] hover:bg-[#00705c] text-white font-bold text-xs rounded-xl shadow-md gap-1.5"
              >
                <Plus className="w-4 h-4" /> محادثة جديدة
              </Button>
            </div>
          ) : (
            <>
              {/* WhatsApp Chat Top Header */}
              <div className="px-3 sm:px-4 py-2.5 bg-[#f0f2f5] border-b border-slate-300 flex items-center justify-between gap-2 shadow-xs shrink-0">
                <div className="flex items-center gap-2 min-w-0">
                  {/* Mobile Back Arrow to return to contacts list */}
                  <button
                    type="button"
                    onClick={() => setMobileShowChat(false)}
                    className="lg:hidden p-1.5 rounded-full hover:bg-slate-200 text-slate-700 shrink-0"
                    title="الرجوع لقائمة المحادثات"
                  >
                    <ArrowRight className="w-5 h-5" />
                  </button>

                  <div className="relative shrink-0">
                    <div className="w-9 h-9 rounded-full bg-[#008069] text-white flex items-center justify-center font-black text-xs shadow-xs">
                      {(activeContact?.contactName || activeContact?.contact_name || "WA").slice(0, 2)}
                    </div>
                    <span className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-emerald-500 border-2 border-white" />
                  </div>

                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-black text-slate-900 truncate">
                        {activeContact?.contactName || activeContact?.contact_name || `+${selectedPhone}`}
                      </span>
                      <span className={`text-[9px] px-1.5 py-0.2 rounded font-bold border ${activeBadge.className}`}>
                        {activeBadge.icon} {activeBadge.label}
                      </span>
                    </div>
                    <div className="text-[10px] text-slate-500 font-mono flex items-center gap-1" dir="ltr">
                      <span>+{selectedPhone}</span>
                      <span className="text-emerald-700 font-bold">• نشط عبر 4WhatsApp</span>
                    </div>
                  </div>
                </div>

                {/* Top Action Icons */}
                <div className="flex items-center gap-1">
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => setTransactionModalOpen(true)}
                    className="bg-indigo-50 border border-indigo-200 text-indigo-700 hover:bg-indigo-100 text-xs font-bold gap-1 rounded-xl px-2.5 h-8"
                  >
                    <Landmark className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">ربط بمعاملة حقيقية</span>
                  </Button>

                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => setTemplateModalOpen(true)}
                    className="bg-amber-50 border border-amber-200 text-amber-800 hover:bg-amber-100 text-xs font-bold gap-1 rounded-xl px-2.5 h-8"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">قوالب ذكية</span>
                  </Button>

                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    onClick={() => refetchThread()}
                    className="h-8 w-8 text-slate-600 hover:bg-slate-200 rounded-full"
                    title="تحديث المحادثة"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                  </Button>
                </div>
              </div>

              {/* Transaction & Contact Quick Info Strip */}
              <div className="px-3 py-1.5 bg-[#e2f7cb]/70 border-b border-emerald-200 flex items-center justify-between text-[11px] text-emerald-950 font-bold shrink-0">
                <div className="flex items-center gap-1.5 overflow-x-auto">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                  <span>
                    التحكم في نص الإرسال متاح 100%: يمكنك التعديل المباشر على الرسالة قبل الضغط على زر الإرسال.
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setTransactionModalOpen(true)}
                  className="text-emerald-800 hover:underline shrink-0 font-black cursor-pointer"
                >
                  اختيار معاملة 🏛️
                </button>
              </div>

              {/* Messages Canvas */}
              <div
                className="flex-1 overflow-y-auto p-4 space-y-3 bg-[#efeae2]"
                style={{
                  backgroundImage: "radial-gradient(#00000008 1px, transparent 1px)",
                  backgroundSize: "16px 16px",
                }}
              >
                {/* Date Pill */}
                <div className="text-center my-1">
                  <span className="bg-white/85 text-slate-600 font-bold text-[10px] px-3 py-1 rounded-full shadow-xs">
                    اليوم
                  </span>
                </div>

                {threadLoading ? (
                  <div className="py-12 text-center text-xs text-slate-500 font-bold">جاري تحميل المحادثة...</div>
                ) : (threadData?.messages || []).length === 0 ? (
                  <div className="py-12 text-center">
                    <span className="bg-white/90 px-4 py-2 rounded-2xl text-xs text-slate-600 font-bold shadow-xs">
                      لا توجد رسائل سابقة مع هذا الرقم — استخدم القوالب أو اكتب رسالتك بالأسفل
                    </span>
                  </div>
                ) : (
                  (threadData?.messages || []).map((msg: any, idx: number) => {
                    const isOutbound = msg.direction === "outbound";
                    const isPendingManual = msg.status === "pending_manual";

                    return (
                      <div
                        key={msg.id || `msg-${idx}`}
                        className={`flex ${isOutbound ? "justify-start" : "justify-end"}`}
                      >
                        <div
                          className={`max-w-[85%] sm:max-w-[75%] rounded-2xl p-3 shadow-xs text-xs space-y-1.5 relative ${
                            isOutbound
                              ? isPendingManual
                                ? "bg-amber-50 border-2 border-amber-300 text-slate-900 rounded-tr-none"
                                : "bg-[#d9fdd3] text-slate-900 rounded-tr-none border border-emerald-200/50"
                              : "bg-white text-slate-900 rounded-tl-none border border-slate-200"
                          }`}
                        >
                          {/* Attached Document / Image */}
                          {msg.media_url && (
                            <div className="p-2 rounded-xl bg-white/90 border border-slate-200 flex items-center gap-2 text-[11px] shadow-xs">
                              <FileText className="w-4 h-4 text-[#008069] shrink-0" />
                              <a
                                href={msg.media_url}
                                target="_blank"
                                rel="noreferrer"
                                className="font-black text-blue-700 hover:underline truncate"
                              >
                                {msg.media_name || "مستند مرفق"}
                              </a>
                            </div>
                          )}

                          {/* Message Body */}
                          <div className="whitespace-pre-line leading-relaxed text-slate-800 font-medium">
                            {msg.body}
                          </div>

                          {/* Manual Pending Banner with 1-Click Send Button */}
                          {isPendingManual && (
                            <div className="pt-1.5 flex items-center justify-between gap-2 border-t border-amber-200">
                              <span className="text-[10px] font-black text-amber-800 flex items-center gap-1">
                                <Clock className="w-3.5 h-3.5" /> بانتظار إرسالك اليدوي
                              </span>
                              <Button
                                type="button"
                                size="sm"
                                onClick={() => sendPendingMutation.mutate(msg.id)}
                                disabled={sendPendingMutation.isPending}
                                className="h-6 px-2.5 bg-[#008069] hover:bg-[#00705c] text-white text-[10px] font-black gap-1 rounded-lg"
                              >
                                <Send className="w-3 h-3" /> إرسال الآن عبر 4WhatsApp
                              </Button>
                            </div>
                          )}

                          {/* Footer: Time & Double Checkmark */}
                          <div className="flex items-center justify-between gap-3 text-[9px] text-slate-400 font-mono pt-0.5">
                            <span className="font-bold text-slate-500">
                              {msg.sent_by || (isOutbound ? "النظام" : activeContact?.contactName || "وارد")}
                            </span>
                            <span className="flex items-center gap-1">
                              <span>{String(msg.created_at || "").slice(11, 16)}</span>
                              {isOutbound && (
                                msg.status === "delivered" ? (
                                  <CheckCheck className="w-3.5 h-3.5 text-[#53bdeb]" />
                                ) : msg.status === "pending_manual" ? (
                                  <Clock className="w-3 h-3 text-amber-600" />
                                ) : (
                                  <Check className="w-3.5 h-3.5 text-slate-400" />
                                )
                              )}
                            </span>
                          </div>

                          {/* Quick Emoji Reaction Pill */}
                          <div className="flex items-center gap-1 pt-0.5 opacity-60 hover:opacity-100 transition-opacity">
                            {["❤️", "👍", "🏛️", "👏"].map((emoji, eIdx) => (
                              <button
                                key={`emoji-${msg.id}-${eIdx}`}
                                type="button"
                                onClick={() => setMessageText((prev) => `${prev} ${emoji}`)}
                                className="text-[11px] hover:scale-125 transition-transform cursor-pointer"
                              >
                                {emoji}
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
                <div ref={messagesEndRef} />
              </div>

              {/* Attachment Preview Chip */}
              {attachment && (
                <div className="px-4 py-2 bg-emerald-50 border-t border-emerald-200 flex items-center justify-between text-xs shrink-0">
                  <div className="flex items-center gap-2 font-bold text-emerald-900 truncate">
                    <Paperclip className="w-3.5 h-3.5" />
                    <span className="truncate">{attachment.name}</span>
                  </div>
                  <button type="button" onClick={() => setAttachment(null)} className="text-red-600 hover:text-red-800">
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}

              {/* Bottom WhatsApp Message Composer */}
              <div className="p-2.5 sm:p-3 bg-[#f0f2f5] border-t border-slate-300 flex items-end gap-2 shrink-0">
                <input
                  ref={fileInputRef}
                  type="file"
                  className="hidden"
                  onChange={(e) => handleFilePick(e.target.files?.[0])}
                />

                {/* Attach File Button */}
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  onClick={() => fileInputRef.current?.click()}
                  className="h-10 w-10 text-slate-600 hover:bg-slate-200 rounded-full shrink-0"
                  title="إرفاق ملف أو تأشيرة"
                >
                  <Paperclip className="w-5 h-5" />
                </Button>

                {/* Textarea Input */}
                <Textarea
                  value={messageText}
                  onChange={(e) => setMessageText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      handleSend();
                    }
                  }}
                  placeholder={
                    dispatchMode === "manual"
                      ? "اكتب الرسالة (الوضع اليدوي نشط: يمكنك الإرسال الفوري أو الحفظ في قائمة المراجعة)..."
                      : "اكتب رسالتك للسفارة أو العميل واضغط Enter للإرسال المباشر عبر 4WhatsApp..."
                  }
                  rows={1}
                  className="flex-1 min-h-[42px] max-h-32 resize-none bg-white text-xs rounded-2xl py-2.5 px-3.5 border-slate-300 focus:border-[#008069] shadow-inner font-medium"
                />

                {/* Send Button Group */}
                {dispatchMode === "manual" ? (
                  <div className="flex items-center gap-1 shrink-0">
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => handleSend(false)}
                      disabled={sendMessageMutation.isPending || (!messageText.trim() && !attachment)}
                      className="h-10 px-3 bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold rounded-2xl"
                      title="حفظ في قائمة الانتظار للمراجعة اليدوية"
                    >
                      <Clock className="w-3.5 h-3.5 ml-1" /> حفظ يدوي
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => handleSend(true)}
                      disabled={sendMessageMutation.isPending || (!messageText.trim() && !attachment)}
                      className="h-10 px-3.5 bg-[#008069] hover:bg-[#00705c] text-white text-xs font-bold rounded-2xl shadow-md"
                      title="إرسال فوري الآن عبر 4WhatsApp"
                    >
                      <Send className="w-3.5 h-3.5 ml-1" /> إرسال فوري
                    </Button>
                  </div>
                ) : (
                  <Button
                    type="button"
                    size="icon"
                    onClick={() => handleSend(true)}
                    disabled={sendMessageMutation.isPending || (!messageText.trim() && !attachment)}
                    className="h-10 w-10 bg-[#008069] hover:bg-[#00705c] text-white rounded-full shrink-0 shadow-md flex items-center justify-center cursor-pointer"
                    title="إرسال عبر 4WhatsApp"
                  >
                    <Send className="w-4 h-4 ml-0.5" />
                  </Button>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {/* ══════════════════════════════════════════════════════════════════ */}
      {/* MODAL 1: REAL VISA TRANSACTION LINKER & TEXT INJECTOR */}
      {/* ══════════════════════════════════════════════════════════════════ */}
      <Dialog open={transactionModalOpen} onOpenChange={setTransactionModalOpen}>
        <DialogContent className="max-w-2xl max-h-[85vh] flex flex-col font-sans" dir="rtl">
          <DialogHeader>
            <DialogTitle className="font-black text-base flex items-center gap-2 text-indigo-700">
              <Landmark className="w-5 h-5 text-indigo-600" />
              <span>ربط المحادثة بمعاملة تأشيرة حقيقية (سفارات / مكاتب / عملاء)</span>
            </DialogTitle>
            <DialogDescription className="text-xs">
              اختر معاملة من قاعدة البيانات لإدراج تفاصيلها الحقيقية تلقائياً في نص الرسالة مع إمكانية التعديل الكامل.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 flex-1 overflow-hidden flex flex-col">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-3" />
              <Input
                value={transactionSearch}
                onChange={(e) => setTransactionSearch(e.target.value)}
                placeholder="ابحث برقم المعاملة، اسم العميل، رقم الجواز، أو الدولة..."
                className="pr-9 text-xs rounded-xl"
              />
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-xl bg-slate-50/50 max-h-72">
              {(contextData?.visaTransactions || [])
                .filter((v: any) => {
                  if (!transactionSearch.trim()) return true;
                  const q = transactionSearch.toLowerCase();
                  return (
                    String(v.visa_number || "").toLowerCase().includes(q) ||
                    String(v.customer_name || "").toLowerCase().includes(q) ||
                    String(v.passport_number || "").toLowerCase().includes(q) ||
                    String(v.country || "").toLowerCase().includes(q)
                  );
                })
                .map((visa: any, idx: number) => (
                  <div
                    key={visa.id || `vt-${idx}`}
                    className="p-3 bg-white hover:bg-indigo-50/60 transition-colors flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-black text-slate-900">
                          معاملة #{visa.visa_number || visa.id}
                        </span>
                        <Badge variant="outline" className="text-[10px] bg-slate-100 font-bold">
                          {visa.visa_type || "تأشيرة"}
                        </Badge>
                        <Badge
                          variant="outline"
                          className="text-[10px] bg-emerald-50 text-emerald-800 border-emerald-200 font-bold"
                        >
                          {visa.status || "قيد المعالجة"}
                        </Badge>
                      </div>
                      <div className="text-[11px] text-slate-600 flex items-center gap-3">
                        <span>العميل: <strong className="text-slate-900">{visa.customer_name}</strong></span>
                        <span>جواز سفر: <strong className="font-mono text-slate-900">{visa.passport_number || "-"}</strong></span>
                        {visa.country && <span>الوجهة: {visa.country}</span>}
                      </div>
                    </div>

                    <Button
                      type="button"
                      size="sm"
                      onClick={() => handleSelectVisaTransaction(visa)}
                      className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs rounded-xl shrink-0 gap-1"
                    >
                      <span>إدراج في الرسالة</span>
                      <ArrowLeft className="w-3.5 h-3.5" />
                    </Button>
                  </div>
                ))}
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setTransactionModalOpen(false)} className="text-xs rounded-xl">
              إغلاق
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ══════════════════════════════════════════════════════════════════ */}
      {/* MODAL 2: SMART TEMPLATES DIALOG */}
      {/* ══════════════════════════════════════════════════════════════════ */}
      <Dialog open={templateModalOpen} onOpenChange={setTemplateModalOpen}>
        <DialogContent className="max-w-2xl max-h-[85vh] flex flex-col font-sans" dir="rtl">
          <DialogHeader>
            <DialogTitle className="font-black text-base flex items-center gap-2 text-amber-700">
              <Sparkles className="w-5 h-5 text-amber-600" />
              <span>قوالب الرسائل المعتمدة (السفارات، الموردين، العملاء والمسافرين)</span>
            </DialogTitle>
            <DialogDescription className="text-xs">
              اختر أي قالب جاهز ليتم وضعه في صندوق الرسالة، حيث يمكنك تعديله بالكامل قبل الإرسال.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 flex-1 overflow-y-auto">
            <div className="flex items-center gap-1.5 overflow-x-auto text-xs font-bold">
              {[
                { id: "all", label: "كافة القوالب" },
                { id: "embassy", label: "قوالب السفارات 🏛️" },
                { id: "supplier", label: "قوالب الموردين 🏢" },
                { id: "customer", label: "قوالب العملاء 👤" },
                { id: "passenger", label: "قوالب المسافرين ✈️" },
              ].map((c, idx) => (
                <button
                  key={c.id || `tc-${idx}`}
                  type="button"
                  onClick={() => setSelectedTemplateCategory(c.id)}
                  className={`px-3 py-1.5 rounded-xl whitespace-nowrap transition-all ${
                    selectedTemplateCategory === c.id
                      ? "bg-slate-900 text-amber-400 font-black shadow-xs"
                      : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                  }`}
                >
                  {c.label}
                </button>
              ))}
            </div>

            <div className="space-y-2.5 max-h-80 overflow-y-auto">
              {(contextData?.templates || [])
                .filter((tpl: any) =>
                  selectedTemplateCategory === "all" ? true : tpl.category === selectedTemplateCategory
                )
                .map((tpl: any, idx: number) => (
                  <div
                    key={`tpl-${idx}`}
                    className="p-3 border border-slate-200 rounded-2xl bg-white hover:border-amber-400 transition-colors space-y-2"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-black text-xs text-slate-900">{tpl.name}</span>
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => {
                          setMessageText(tpl.template);
                          setTemplateModalOpen(false);
                          toast({
                            title: "تم اختيار القالب بنجاح ✓",
                            description: "يمكنك الآن تعديل الرسالة وتعبئة أية تفاصيل إضافية قبل الإرسال.",
                          });
                        }}
                        className="bg-amber-500 hover:bg-amber-600 text-white font-bold text-xs h-7 rounded-xl"
                      >
                        استخدام القالب
                      </Button>
                    </div>
                    <div className="text-[11px] text-slate-600 whitespace-pre-line bg-slate-50 p-2.5 rounded-xl border border-slate-100 font-mono">
                      {tpl.template}
                    </div>
                  </div>
                ))}
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setTemplateModalOpen(false)} className="text-xs rounded-xl">
              إغلاق
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ══════════════════════════════════════════════════════════════════ */}
      {/* MODAL 3: START NEW CHAT DIALOG */}
      {/* ══════════════════════════════════════════════════════════════════ */}
      <Dialog open={newChatOpen} onOpenChange={setNewChatOpen}>
        <DialogContent className="max-w-md font-sans" dir="rtl">
          <DialogHeader>
            <DialogTitle className="font-black text-base flex items-center gap-2">
              <Phone className="w-4 h-4 text-emerald-600" />
              <span>بدء محادثة واتساب جديدة</span>
            </DialogTitle>
            <DialogDescription className="text-xs">
              اختر سفارة أو مورداً مسجلاً أو أدخل رقم الواتساب مباشرة للتواصل الفوري.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 text-xs">
            {/* Quick Embassies List */}
            {(contextData?.embassies || []).length > 0 && (
              <div className="space-y-1">
                <label className="font-bold text-slate-700">اختيار سريع من دليل السفارات والقنصليات:</label>
                <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
                  {(contextData?.embassies || []).slice(0, 10).map((e: any, idx: number) => (
                    <button
                      key={`emb-quick-${e.id || idx}`}
                      type="button"
                      onClick={() => {
                        setNewChatPhone(e.whatsapp_number || e.phone || "");
                        setNewChatName(e.name);
                        setNewChatType("embassy");
                      }}
                      className="px-2.5 py-1 rounded-lg bg-indigo-50 border border-indigo-200 text-indigo-800 font-bold text-[11px] hover:bg-indigo-100 cursor-pointer"
                    >
                      🏛️ {e.name}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Quick Suppliers List */}
            {(contextData?.suppliers || []).length > 0 && (
              <div className="space-y-1">
                <label className="font-bold text-slate-700">اختيار سريع من الموردين والمكاتب:</label>
                <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
                  {(contextData?.suppliers || []).slice(0, 10).map((s: any, idx: number) => (
                    <button
                      key={`supp-quick-${s.id || idx}`}
                      type="button"
                      onClick={() => {
                        setNewChatPhone(s.whatsapp_number || s.phone || "");
                        setNewChatName(s.name);
                        setNewChatType("supplier");
                      }}
                      className="px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 font-bold text-[11px] hover:bg-amber-100 cursor-pointer"
                    >
                      🏢 {s.name}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <label className="font-bold">رقم الهاتف (مع رمز الدولة) *</label>
                <Input
                  value={newChatPhone}
                  onChange={(e) => setNewChatPhone(e.target.value)}
                  placeholder="966505544332"
                  dir="ltr"
                  className="font-mono text-xs rounded-xl"
                />
              </div>
              <div className="space-y-1">
                <label className="font-bold">اسم جهة الاتصال</label>
                <Input
                  value={newChatName}
                  onChange={(e) => setNewChatName(e.target.value)}
                  placeholder="مثال: سفارة الرياض"
                  className="text-xs rounded-xl"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="font-bold">تصنيف المحادثة</label>
              <select
                value={newChatType}
                onChange={(e: any) => setNewChatType(e.target.value)}
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs"
              >
                <option value="embassy">🏛️ سفارة / قنصلية معتمدة</option>
                <option value="supplier">🏢 مورد / مكتب مفوض</option>
                <option value="customer">👤 عميل</option>
                <option value="passenger">✈️ مسافر</option>
                <option value="other">💬 جهة اتصال عامة</option>
              </select>
            </div>
          </div>

          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setNewChatOpen(false)} className="text-xs rounded-xl">
              إلغاء
            </Button>
            <Button
              type="button"
              onClick={() => {
                const clean = newChatPhone.replace(/\D/g, "").replace(/^00+/, "");
                if (!clean) {
                  toast({ variant: "destructive", title: "يرجى إدخال رقم هاتف صالح" });
                  return;
                }
                setSelectedPhone(clean);
                setMobileShowChat(true);
                setNewChatOpen(false);
                toast({ title: `تم فتح محادثة مع: ${newChatName || clean} ✓` });
              }}
              className="bg-[#008069] hover:bg-[#00705c] text-white font-bold text-xs rounded-xl"
            >
              فتح المحادثة الآن
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ══════════════════════════════════════════════════════════════════ */}
      {/* MODAL 4: SIMULATE INBOUND EMBASSY/SUPPLIER REPLY */}
      {/* ══════════════════════════════════════════════════════════════════ */}
      <Dialog open={simInboundOpen} onOpenChange={setSimInboundOpen}>
        <DialogContent className="max-w-md font-sans" dir="rtl">
          <DialogHeader>
            <DialogTitle className="font-black text-base flex items-center gap-2 text-indigo-700">
              <BellRing className="w-5 h-5 text-indigo-600" />
              <span>استقبال رد تجريبي من سفارة أو مورد</span>
            </DialogTitle>
            <DialogDescription className="text-xs">
              محاكاة وصول رد حقيقي عبر 4WhatsApp للتحقق من التنبيهات الفورية وظهور الرسالة في الجرس العلوي.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 text-xs">
            <div className="space-y-1">
              <label className="font-bold">نوع جهة الاتصال الواردة</label>
              <select
                value={simType}
                onChange={(e: any) => setSimType(e.target.value)}
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs"
              >
                <option value="embassy">🏛️ سفارة / قنصلية (تحديث تأشيرة)</option>
                <option value="supplier">🏢 مورد / مكتب معتمد (تأكيد حجز)</option>
                <option value="customer">👤 عميل (استفسار)</option>
              </select>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <label className="font-bold">رقم الهاتف المرسل</label>
                <Input
                  value={simPhone}
                  onChange={(e) => setSimPhone(e.target.value)}
                  dir="ltr"
                  className="font-mono text-xs rounded-xl"
                />
              </div>
              <div className="space-y-1">
                <label className="font-bold">اسم الجهة المرسلة</label>
                <Input
                  value={simName}
                  onChange={(e) => setSimName(e.target.value)}
                  className="text-xs rounded-xl"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="font-bold">نص الرسالة الواردة</label>
              <Textarea
                value={simBody}
                onChange={(e) => setSimBody(e.target.value)}
                rows={3}
                className="text-xs rounded-xl"
              />
            </div>
          </div>

          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setSimInboundOpen(false)} className="text-xs rounded-xl">
              إلغاء
            </Button>
            <Button
              type="button"
              onClick={() => simInboundMutation.mutate()}
              disabled={simInboundMutation.isPending}
              className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs rounded-xl"
            >
              استقبال الرسالة الآن 🔔
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
