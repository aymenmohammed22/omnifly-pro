import React, { useState, useEffect } from "react";
import { useLocation } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { useLogin } from "@workspace/api-client-react";
import { useAuth } from "@/components/auth-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent } from "@/components/ui/card";
import { useToast } from "@/hooks/use-toast";
import { safeRemoveSessionItem } from "@/lib/safe-storage";
import { 
  Loader2, Info, HelpCircle, Shield, Star, Lightbulb, Mail, 
  BookOpen, Layers, FileText, Users, Tag, Settings, Shuffle, 
  BarChart3, TrendingUp, PieChart, Key, Phone, Laptop, Lock, User,
  Cloud, ShieldCheck, Sparkles, Copy, Check, Fingerprint, AlertOctagon, Wrench, Search
} from "lucide-react";
import { AppLogo, AppIcon } from "@/components/AppLogo";
import { getDefaultLandingRoute } from "@/lib/permissions";
import { getStoredLanClientConfig, isRunningAsLanClient } from "@/lib/lan-client";

export default function Login() {
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const { user, login } = useAuth();
  const loginMutation = useLogin();

  // If already authenticated, go directly to permitted landing route
  useEffect(() => {
    if (user) {
      setLocation(getDefaultLandingRoute(user));
    }
  }, [user, setLocation]);

  const { data: settings, refetch: refetchSettings } = useQuery({
    queryKey: ["settings"],
    queryFn: () => fetch("/api/settings").then(r => r.json()).catch(() => ({})),
  });

  const { data: deviceInfo } = useQuery({
    queryKey: ["device-info"],
    queryFn: () => fetch("/api/licenses/device-info").then(r => r.json()).catch(() => ({})),
  });

  const { data: syncConfig } = useQuery({
    queryKey: ["sync-config-public"],
    queryFn: () => fetch("/api/sync/config-public").then(r => r.json()).catch(() => ({})),
  });

  const licenseeName = settings?.businessName || syncConfig?.companyName || "مؤسسة إتقان المعتمدة للتجارة والخدمات";

  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [activeForm, setActiveForm] = useState<"login" | "branch_code" | "password">("login");
  const [oldPassword, setOldPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [isFromBlockedSystem, setIsFromBlockedSystem] = useState(false);
  const [cloudUrlInput, setCloudUrlInput] = useState("");
  const [showCloudConfig, setShowCloudConfig] = useState(false);
  const [isHybridSubmitting, setIsHybridSubmitting] = useState(false);

  // Branch Connect Code Login State
  const [branchCodeInput, setBranchCodeInput] = useState("");
  const [isInspectingBranchCode, setIsInspectingBranchCode] = useState(false);
  const [inspectedBranchData, setInspectedBranchData] = useState<{
    valid: boolean;
    branch_id: number;
    branch_name: string;
    branch_code: string;
    city: string;
    manager_username: string;
    manager_password?: string;
    tenant_id?: number;
    message?: string;
  } | null>(null);
  const [branchUsernameInput, setBranchUsernameInput] = useState("");
  const [branchPasswordInput, setBranchPasswordInput] = useState("");

  useEffect(() => {
    if (syncConfig?.cloudServerUrl && !cloudUrlInput) {
      setCloudUrlInput(syncConfig.cloudServerUrl);
    }
    if (syncConfig?.mode === "local" && !syncConfig?.isBootstrapped) {
      setShowCloudConfig(true);
    }
  }, [syncConfig]);

  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get("role") === "developer" || params.get("blocked") === "true") {
        setUsername("developer");
        setIsFromBlockedSystem(true);
      }
    } catch (e) {}
  }, []);

  const [showLicenseModal, setShowLicenseModal] = useState(false);
  const [licenseModalTitle, setLicenseModalTitle] = useState("");
  const [licenseModalMessage, setLicenseModalMessage] = useState("");
  const [licenseModalType, setLicenseModalType] = useState<"expired" | "unauthorized" | "version_upgrade" | "local_disabled" | "generic">("generic");
  const [licenseRetentionInfo, setLicenseRetentionInfo] = useState<{
    retentionDaysLeft?: number | null;
    warningMessage?: string;
  } | null>(null);
  const [isChangingPassword, setIsChangingPassword] = useState(false);
  
  // Quick in-modal device activation state
  const [activationCodeInput, setActivationCodeInput] = useState("");
  const [isActivatingCode, setIsActivatingCode] = useState(false);
  const [copiedHwid, setCopiedHwid] = useState(false);
  const [inspectedCodeInfo, setInspectedCodeInfo] = useState<any>(null);

  useEffect(() => {
    const code = activationCodeInput.trim();
    if (!code || code.length < 8) {
      setInspectedCodeInfo(null);
      return;
    }
    const timer = setTimeout(() => {
      fetch("/api/licenses/inspect-code", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          activation_code: code,
          device_id: deviceInfo?.deviceId
        })
      })
        .then(r => r.json())
        .then(d => {
          if (d && d.valid) setInspectedCodeInfo(d);
          else setInspectedCodeInfo(null);
        })
        .catch(() => setInspectedCodeInfo(null));
    }, 200);
    return () => clearTimeout(timer);
  }, [activationCodeInput, deviceInfo?.deviceId]);

  // Success Celebration Modal State
  const [showSuccessModal, setShowSuccessModal] = useState(false);
  const [activationSuccessData, setActivationSuccessData] = useState<any>(null);

  const [promoIndex, setPromoIndex] = useState(0);
  const promoSlides = [
    {
      title: "إصدار وإدارة التذاكر الذكي",
      desc: "شاشة حجز سريعة وسلسة تدعم حجز وإصدار تذاكر الطيران، الفنادق، التأشيرات والبرامج السياحية مع فحص الائتمان اللحظي.",
      image: "/assets/travel_hero_default.jpg",
      icon: Laptop,
      iconColor: "text-blue-300",
    },
    {
      title: "تقارير مالية ومحاسبية دقيقة",
      desc: "راقب أرباحك، مبيعاتك وعمولات شركات الطيران والفنادق لحظة بلحظة مع ربط آلي بدفتر الأستاذ المزدوج وشجرة الحسابات.",
      image: "/assets/travel_hero_default.jpg",
      icon: BarChart3,
      iconColor: "text-amber-300",
    },
    {
      title: "إدارة متكاملة للسفريات والمؤسسات",
      desc: "نظام OmniFly Pro يوفر إدارة دقيقة للفروع، الصناديق، المسافرين، ومطابقة وثائق السفر والجوازات وفق أعلى المعايير.",
      image: "/assets/travel_hero_default.jpg",
      icon: ShieldCheck,
      iconColor: "text-emerald-300",
    }
  ];

  useEffect(() => {
    const timer = setInterval(() => {
      setPromoIndex((prev) => (prev + 1) % promoSlides.length);
    }, 5000);
    return () => clearInterval(timer);
  }, [promoSlides.length]);

  const handleActivateWithCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activationCodeInput.trim()) {
      toast({ variant: "destructive", title: "تنبيه", description: "يرجى إدخال كود التفعيل الممنوح لك" });
      return;
    }
    try {
      setIsActivatingCode(true);
      const res = await fetch("/api/licenses/activate-with-code", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          activation_code: activationCodeInput.trim(),
          device_id: deviceInfo?.deviceId
        })
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "فشل التفعيل بكود الترخيص");
      }

      setActivationSuccessData(data);
      setShowLicenseModal(false);
      setShowSuccessModal(true);
      setUsername("admin");
      setPassword("admin123");
      setActivationCodeInput("");
      refetchSettings();

      toast({
        title: "ألف مبروك تم الترخيص! 🎉✅",
        description: "قم بتسجيل الدخول للنظام باسم المستخدم admin وكلمة السر admin123"
      });
    } catch (err: any) {
      toast({
        variant: "destructive",
        title: "خطأ في التفعيل",
        description: err.message || "كود التفعيل غير صحيح أو غير متوافق مع بصمة هذا الجهاز"
      });
    } finally {
      setIsActivatingCode(false);
    }
  };

  const handleCopyDeviceId = (devId?: string) => {
    const idToCopy = devId || deviceInfo?.deviceId || "";
    if (!idToCopy) return;
    navigator.clipboard.writeText(idToCopy);
    setCopiedHwid(true);
    toast({ title: "تم نسخ بصمة الجهاز 📋", description: idToCopy });
    setTimeout(() => setCopiedHwid(false), 3000);
  };

  const handleInspectBranchCode = async (rawCode?: string) => {
    const codeToInspect = (rawCode || branchCodeInput).trim();
    if (!codeToInspect) {
      toast({ variant: "destructive", title: "تنبيه", description: "يرجى لصق كود ربط الفرع المشفر أولاً" });
      return;
    }
    setIsInspectingBranchCode(true);
    try {
      const res = await fetch("/api/branches/inspect-branch-code", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: codeToInspect })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || "كود ربط الفرع غير صالح");
      }
      setInspectedBranchData(data);
      const mgrUser = String(data.manager_username || "").trim();
      setBranchUsernameInput(mgrUser);
      if (mgrUser) {
        setUsername(mgrUser);
      }
      if (data.manager_password) {
        setPassword(data.manager_password);
        setBranchPasswordInput(data.manager_password);
      } else {
        setBranchPasswordInput("");
      }
      toast({
        title: "تم التحقق من كود الفرع بنجاح ✅",
        description: mgrUser
          ? `فرع: ${data.branch_name} (${data.branch_code}) - المستخدم: ${mgrUser}`
          : `فرع: ${data.branch_name} (${data.branch_code})`,
      });
    } catch (err: any) {
      setInspectedBranchData(null);
      setBranchUsernameInput("");
      toast({
        variant: "destructive",
        title: "خطأ في كود الفرع",
        description: err.message || "كود الربط غير صالح أو تم التعديل عليه"
      });
    } finally {
      setIsInspectingBranchCode(false);
    }
  };

  useEffect(() => {
    const trimmed = branchCodeInput.trim();
    if (trimmed.toUpperCase().startsWith("OMNI-BRANCH.") && trimmed.length > 25) {
      const tm = setTimeout(() => {
        handleInspectBranchCode(trimmed);
      }, 300);
      return () => clearTimeout(tm);
    }
  }, [branchCodeInput]);

  const handleBranchLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inspectedBranchData) {
      await handleInspectBranchCode();
      return;
    }
    const finalUser = (branchUsernameInput || inspectedBranchData.manager_username || "").trim();
    const finalPass = branchPasswordInput || inspectedBranchData.manager_password || "";
    if (!finalUser || !finalPass) {
      toast({ variant: "destructive", title: "تنبيه", description: "يرجى إدخال اسم المستخدم وكلمة المرور للفرع" });
      return;
    }
    setUsername(finalUser);
    setPassword(finalPass);
    await performLoginWithCredentials(
      finalUser,
      finalPass,
      inspectedBranchData.branch_name,
      branchCodeInput.trim(),
      inspectedBranchData.tenant_id
    );
  };

  const performLogin = async () => {
    await performLoginWithCredentials(username, password);
  };

  const performLoginWithCredentials = async (
    userToLog: string,
    passToLog: string,
    branchName?: string,
    branchConnectCode?: string,
    tenantId?: number
  ) => {
    setIsHybridSubmitting(true);
    try {
      const electronIdent =
        typeof window !== "undefined" && (window as any).electronAPI?.getDeviceIdentity
          ? await (window as any).electronAPI.getDeviceIdentity().catch(() => null)
          : null;

      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: userToLog,
          password: passToLog,
          branch_connect_code: branchConnectCode || undefined,
          tenant_id: tenantId || undefined,
          cloud_url: cloudUrlInput.trim() || syncConfig?.cloudServerUrl || undefined,
          installation_id: electronIdent?.installationId || syncConfig?.installationId || undefined,
          device_id: deviceInfo?.deviceId || syncConfig?.deviceId || undefined,
          device_name: electronIdent?.hostname || (branchName ? `جهاز فرع (${branchName})` : undefined),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const code = data?.code || data?.error || "";
        const msg = data?.message || data?.error || data?.reason || "تأكد من اسم المستخدم وكلمة المرور.";

        if (code === "cloud_url_required" || code === "cloud_connection_required") {
          setShowCloudConfig(true);
          toast({
            variant: "destructive",
            title: "مطلوب رابط الخادم السحابي",
            description: msg,
          });
          return;
        }

        if (
          code === "tenant_mismatch" ||
          code === "invalid_credentials" ||
          res.status === 401 ||
          res.status === 409 ||
          res.status === 503
        ) {
          toast({
            variant: "destructive",
            title: code === "tenant_mismatch" ? "تعارض ربط المؤسسة المحلية" : "تعذر تسجيل الدخول",
            description: msg,
          });
          return;
        }

        let modalType: "expired" | "unauthorized" | "version_upgrade" | "local_disabled" | "generic" = "expired";
        let modalTitle = "تنبيه ترخيص النظام";
        if (code === "local_disabled") {
          modalType = "local_disabled";
          modalTitle = "مطلوب تفعيل الدخول للنسخة المحلية";
        } else if (code === "version_upgrade_required") {
          modalType = "version_upgrade";
          modalTitle = "تنبيه: يلزم ترخيص الإصدار الجديد للنظام";
        } else if (
          code === "device_unauthorized" ||
          code === "device_blocked" ||
          code === "device_revoked" ||
          code === "device_limit_reached" ||
          code === "no_authorized_devices"
        ) {
          modalType = "unauthorized";
          modalTitle = code === "device_limit_reached" ? "تنبيه: يجب ترخيص استخدام هذا الجهاز من الإدارة والمطور" : "جهاز غير مرخص أو محظور";
        } else if (code === "license_not_started") {
          modalType = "generic";
          modalTitle = data?.licenseStartDate
            ? `لم يبدأ سريان اشتراك الحساب بعد (${data.licenseStartDate})`
            : "لم يبدأ سريان اشتراك الحساب بعد";
        } else if (code === "license_expired" || code === "offline_grace_exceeded") {
          modalType = "expired";
          modalTitle = code === "offline_grace_exceeded" ? "انتهت مهلة العمل دون اتصال" : "تنبيه: انتهاء فترة ترخيص النظام";
        } else if (code === "license_suspended" || code === "license_blocked") {
          modalType = "expired";
          modalTitle = "تنبيه: ترخيص أو تشغيل المؤسسة موقوف";
        }

        setLicenseModalTitle(modalTitle);
        setLicenseModalMessage(
          code === "local_disabled"
            ? msg || "تم التحقق من بيانات حسابك بنجاح، لكن الدخول عبر النسخة المحلية غير مفعّل لهذا الحساب بعد. يرجى التواصل مع الإدارة/المطور لتفعيل الدخول المحلي لحسابك، ثم النقر على زر إعادة المحاولة أدناه للمتابعة ومزامنة كامل بياناتك تلقائياً."
            : msg
        );
        setLicenseModalType(modalType);
        setLicenseRetentionInfo(
          code !== "local_disabled" && (data?.retentionDaysLeft !== undefined || data?.warningMessage || data?.isRetentionWarning)
            ? {
                retentionDaysLeft: data.retentionDaysLeft ?? null,
                warningMessage: data.warningMessage || "",
              }
            : null
        );
        setShowLicenseModal(true);
        return;
      }

      setShowLicenseModal(false);
      if (data?.licenseStatus?.isGracePeriod || data?.licenseStatus?.isRetentionWarning) {
        safeRemoveSessionItem("omni_expiry_popup_shown");
      }
      login(data.token, data.user);
      toast({
        title: data.bootstrapped
          ? "تم تنزيل بيانات المؤسسة من السحابة وتسجيل الدخول"
          : data.offline
          ? "تم تسجيل الدخول بالوضع المحلي (بدون اتصال)"
          : "تم تسجيل الدخول بنجاح",
        description: branchName
          ? `تم ترخيص جهاز الفرع (${branchName}) بنجاح وجاري مزامنة بيانات الفرع لحظياً مع الفرع الرئيسي ⚡`
          : (data?.licenseStatus?.warningMessage || `أهلاً بك ${data.user?.name || data.user?.username || ""}`),
      });
      setLocation(getDefaultLandingRoute(data.user || null));
    } catch (err: any) {
      toast({
        variant: "destructive",
        title: "خطأ في الاتصال",
        description: err?.message || "تعذر الاتصال بالخادم.",
      });
    } finally {
      setIsHybridSubmitting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await performLogin();
  };

  const handlePasswordChangeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim()) {
      toast({
        variant: "destructive",
        title: "خطأ في البيانات",
        description: "يرجى إدخال اسم الحساب / المستخدم أولاً.",
      });
      return;
    }
    if (!oldPassword) {
      toast({
        variant: "destructive",
        title: "خطأ في البيانات",
        description: "يرجى إدخال كلمة المرور الحالية.",
      });
      return;
    }
    if (!newPassword || newPassword.trim().length < 6) {
      toast({
        variant: "destructive",
        title: "خطأ في البيانات",
        description: "كلمة المرور الجديدة يجب أن تتكون من 6 أرقام أو أحرف على الأقل.",
      });
      return;
    }
    if (newPassword !== confirmPassword) {
      toast({
        variant: "destructive",
        title: "خطأ في البيانات",
        description: "كلمة المرور الجديدة وتأكيد كلمة المرور غير متطابقين.",
      });
      return;
    }

    setIsChangingPassword(true);
    try {
      const res = await fetch("/api/auth/change-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: username.trim(),
          oldPassword,
          newPassword,
        }),
      });

      let data: any = {};
      try {
        data = await res.json();
      } catch (e) {
        data = { error: "خطأ في استجابة الخادم" };
      }

      if (!res.ok) {
        throw new Error(data.error || "فشل تغيير كلمة المرور");
      }

      toast({
        title: "تم تغيير كلمة المرور بنجاح",
        description: "تم اعتماد كلمة المرور الجديدة. يمكنك الآن تسجيل الدخول مباشرة بها.",
      });

      setPassword(newPassword);
      setOldPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setActiveForm("login");
    } catch (err: any) {
      toast({
        variant: "destructive",
        title: "خطأ في تغيير كلمة المرور",
        description: err.message || "حدث خطأ أثناء تعديل كلمة المرور",
      });
    } finally {
      setIsChangingPassword(false);
    }
  };

  return (
    <div className="min-h-screen w-full bg-[#cbd5e1] flex flex-col font-sans select-none" dir="rtl">
      {/* ─── Top Windows Title Bar (إطار النافذة العلوي) ─── */}
      <div className="h-12 bg-gradient-to-r from-[#1e3a8a] to-[#0f172a] text-white flex items-center justify-between px-4 shadow-md border-b border-blue-900">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-white/10 p-1 flex items-center justify-center overflow-hidden border border-white/20">
            <AppIcon alt="OmniFly Pro" className="w-full h-full object-contain" />
          </div>
          <span className="font-extrabold text-sm sm:text-base tracking-wide">OmniFly Pro - نظام إدارة الطيران والسياحة والمؤسسات المتكامل</span>
        </div>
        
        {/* الترخيص لـ اسم المرخص له في المنتصف */}
        <div className="hidden md:block bg-yellow-500/10 border border-yellow-500/30 px-4 py-1 rounded text-xs text-yellow-300 font-bold">
          هذا النظام مرخص لـ: <span className="text-white font-black text-sm">{licenseeName}</span>
        </div>

        {/* أزرار تفاعلية ملونة مثل الصورة */}
        <div className="flex items-center gap-2">
          <button className="p-1 hover:bg-white/10 rounded transition-colors text-blue-300" title="معلومات النظام">
            <Info className="w-5 h-5" />
          </button>
          <button className="p-1 hover:bg-white/10 rounded transition-colors text-cyan-300" title="المساعدة والدعم">
            <HelpCircle className="w-5 h-5" />
          </button>
          <button className="p-1 hover:bg-white/10 rounded transition-colors text-emerald-300" title="حالة الأمان">
            <Shield className="w-5 h-5" />
          </button>
          <button className="p-1 hover:bg-white/10 rounded transition-colors text-yellow-300" title="المفضلة">
            <Star className="w-5 h-5" />
          </button>
          <button className="p-1 hover:bg-white/10 rounded transition-colors text-orange-400" title="المقترحات">
            <Lightbulb className="w-5 h-5" />
          </button>
          <button className="p-1 hover:bg-white/10 rounded transition-colors text-indigo-300" title="اتصل بنا">
            <Mail className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* ─── Main Application Body Layout ─── */}
      <div className="flex-1 flex overflow-y-auto">
        {/* 1. Left Sidebar: Promotional Showcase (Hidden on screens < lg) */}
        <aside className="hidden lg:flex w-80 bg-gradient-to-b from-[#f8fafc] to-[#e2e8f0] border-l border-slate-300 flex-col py-6 shadow-inner relative overflow-y-auto custom-scrollbar">
          {/* Decorative geometric background */}
          <div className="absolute inset-0 bg-grid-pattern opacity-[0.03] pointer-events-none" />
          
          <div className="relative z-10 px-5 space-y-6">
            <div className="text-center space-y-2 mb-6">
              <div className="inline-flex items-center justify-center p-3 bg-blue-600 rounded-2xl shadow-lg mb-2">
                <Sparkles className="w-7 h-7 text-white" />
              </div>
              <h3 className="text-2xl font-black text-slate-900 tracking-tight">OmniFly Pro</h3>
              <p className="text-sm font-bold text-blue-700">مستقبلك في إدارة الطيران والسياحة</p>
            </div>

            {/* Dynamic Promo Slider */}
            <div className="bg-white rounded-2xl overflow-hidden shadow-md border border-slate-200 group relative transition-all duration-500 min-h-[220px] flex flex-col">
              <div className="h-32 w-full overflow-hidden relative">
                <img 
                  src={promoSlides[promoIndex].image}
                  alt={promoSlides[promoIndex].title}
                  className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-700"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-slate-900/80 to-transparent" />
                
                {/* Dots indicator */}
                <div className="absolute top-3 left-0 right-0 flex justify-center gap-1.5 z-20">
                  {promoSlides.map((slide, idx) => (
                    <button
                      key={`promo-dot-${idx}`}
                      onClick={() => setPromoIndex(idx)}
                      className={`w-1.5 h-1.5 rounded-full transition-all duration-300 ${promoIndex === idx ? 'w-4 bg-white' : 'bg-white/50 hover:bg-white/80'}`}
                    />
                  ))}
                </div>

                <h4 className="absolute bottom-3 right-4 text-white font-bold text-sm flex items-center gap-2">
                  {React.createElement(promoSlides[promoIndex].icon, { className: `w-4 h-4 ${promoSlides[promoIndex].iconColor}` })}
                  {promoSlides[promoIndex].title}
                </h4>
              </div>
              <div className="p-4 flex-1">
                <p className="text-xs text-slate-600 leading-relaxed font-medium transition-opacity duration-500 min-h-[48px]">
                  {promoSlides[promoIndex].desc}
                </p>
              </div>
            </div>

            {/* Feature Badges */}
            <div className="grid grid-cols-2 gap-3 pt-2">
              <div className="bg-emerald-50 border border-emerald-100 p-3 rounded-xl flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-emerald-600 shrink-0" />
                <span className="text-[11px] font-bold text-emerald-900 leading-tight">أمان ونسخ احتياطي مجدول</span>
              </div>
              <div className="bg-indigo-50 border border-indigo-100 p-3 rounded-xl flex items-center gap-2">
                <Cloud className="w-5 h-5 text-indigo-600 shrink-0" />
                <span className="text-[11px] font-bold text-indigo-900 leading-tight">قاعدة بيانات سحابية متزامنة</span>
              </div>
            </div>
            
            {/* Trust Banner */}
            <div className="p-4 bg-gradient-to-l from-amber-100 to-amber-50 border border-amber-200 rounded-xl text-center shadow-sm">
              <div className="flex items-center justify-center gap-1 mb-2">
                {[1,2,3,4,5].map((i, idx: number) => (
                  <Star key={`trust-star-${idx}`} className="w-4 h-4 text-amber-500 fill-amber-500" />
                ))}
              </div>
              <p className="text-xs font-extrabold text-amber-900">أكثر من 5000 فرع ومكتب سفر يثقون في أنظمتنا</p>
            </div>
          </div>
        </aside>

        {/* 2. Center Branding Workspace (Hidden on small screens to focus on Login) */}
        <section className="hidden md:flex flex-1 bg-gradient-to-br from-[#f8fafc] to-[#e2e8f0] flex-col justify-between p-6 relative">
          {/* خلفية هندسية مميزة */}
          <div className="absolute inset-0 bg-grid-pattern opacity-[0.03] pointer-events-none" />
          
          <div className="flex-1 flex flex-col items-center justify-center text-center z-10 my-auto">
            {/* الشعار المعتمد OmniFly Pro من public */}
            <div className="w-64 h-44 sm:w-80 sm:h-52 bg-white p-4 rounded-3xl shadow-xl border border-slate-200 mb-6 flex items-center justify-center transform hover:scale-105 transition-transform duration-300 overflow-hidden">
              <AppLogo src="/assets/aistudio/omnifly_pro__8dbf6d99.png" alt="OmniFly Pro Logo" className="w-full h-full object-contain" />
            </div>
            
            <h2 className="text-3xl sm:text-4xl font-black text-[#0f172a] tracking-tight mb-2">
              OmniFly Pro
            </h2>
            <p className="text-sm sm:text-base font-semibold text-blue-800 bg-blue-50 border border-blue-200 px-4 py-1.5 rounded-full shadow-sm">
              نظام إدارة الطيران، السياحة، الحسابات والعمليات المركزية المتكامل
            </p>

            {/* التواصل ومعلومات الدعم */}
            <div className="mt-8 bg-white/70 backdrop-blur-sm border border-slate-300/50 rounded-xl p-4 shadow-md max-w-sm w-full">
              <div className="flex items-center justify-center gap-2 text-slate-700 font-extrabold mb-1">
                <Phone className="w-4 h-4 text-green-600" />
                <span>التواصل مع الدعم الفني والترخيص:</span>
              </div>
              <p className="text-xl font-black text-blue-900 tracking-widest"><Num>777146387</Num></p>
            </div>
          </div>

          {/* تذييل واجهة العمل */}
          <div className="text-center text-slate-500 font-bold text-xs border-t border-slate-300/60 pt-4 z-10">
            OmniFly Pro Enterprise ERP Solutions &copy; {new Date().getFullYear()}
          </div>
        </section>

        {/* 3. Right Sidebar Control Panel (Main focus on Mobile) */}
        <aside className="w-full md:w-[400px] bg-white border-r border-slate-300 flex flex-col p-4 sm:p-8 shadow-2xl justify-center z-20 overflow-y-auto">
          {/* Mobile-only compact branding */}
          <div className="md:hidden flex flex-col items-center mb-8">
             <div className="w-36 h-24 bg-white p-2.5 rounded-2xl shadow-lg border border-slate-100 mb-4 flex items-center justify-center overflow-hidden">
               <AppLogo src="/assets/aistudio/omnifly_pro__8dbf6d99.png" alt="OmniFly Pro Logo" className="w-full h-full object-contain" />
             </div>
             <h2 className="text-2xl font-black text-[#0f172a] mb-1">OmniFly Pro</h2>
             <p className="text-xs font-bold text-blue-700 text-center">نظام إدارة الطيران والسياحة المتكامل</p>
          </div>

          {isRunningAsLanClient() && (() => {
            const lanCfg = getStoredLanClientConfig();
            return (
              <div className="mb-4 rounded-xl bg-emerald-50 border border-emerald-200 p-2.5 flex items-center justify-between gap-2 text-[11px]">
                <div className="min-w-0">
                  <div className="font-black text-emerald-900 truncate">
                    متصل بالخادم الرئيسي: {lanCfg?.serverName || "OmniFly Pro Server"}
                  </div>
                  <div className="font-mono text-emerald-700 truncate" dir="ltr">
                    {lanCfg?.deviceId || "LAN Client"} • {lanCfg?.serverUrl || window.location.origin}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setLocation("/client")}
                  className="shrink-0 bg-emerald-600 hover:bg-emerald-700 text-white font-bold px-2.5 py-1 rounded-lg"
                >
                  حالة الشبكة
                </button>
              </div>
            );
          })()}

          <div className="mb-6 text-center">
            <h3 className="text-2xl font-black text-slate-800 mb-1">تسجيل الدخول</h3>
            <p className="text-xs font-bold text-slate-500">اختر العملية المطلوبة للبدء في استخدام النظام</p>
          </div>

          {/* تبديل التبويبات التفاعلية */}
          <div className="grid grid-cols-3 gap-1.5 mb-6 bg-slate-100 p-1 rounded-lg border border-slate-200">
            <button 
              onClick={() => setActiveForm("login")}
              className={`py-2 px-1 rounded-md text-[11px] font-extrabold flex items-center justify-center gap-1 transition-all ${
                activeForm === "login" 
                  ? "bg-blue-900 text-white shadow-md" 
                  : "text-slate-600 hover:bg-slate-200"
              }`}
            >
              <Laptop className="w-3.5 h-3.5" />
              <span>دخول النظام</span>
            </button>
            <button 
              onClick={() => setActiveForm("branch_code")}
              className={`py-2 px-1 rounded-md text-[11px] font-extrabold flex items-center justify-center gap-1 transition-all ${
                activeForm === "branch_code" 
                  ? "bg-indigo-900 text-white shadow-md" 
                  : "text-slate-600 hover:bg-slate-200"
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>كود الفرع 🔑</span>
            </button>
            <button 
              onClick={() => setActiveForm("password")}
              className={`py-2 px-1 rounded-md text-[11px] font-extrabold flex items-center justify-center gap-1 transition-all ${
                activeForm === "password" 
                  ? "bg-blue-900 text-white shadow-md" 
                  : "text-slate-600 hover:bg-slate-200"
              }`}
            >
              <Key className="w-3.5 h-3.5" />
              <span>تغيير السر</span>
            </button>
          </div>

          {/* نموذج الدخول بكود الفرع المشفر */}
          {activeForm === "branch_code" && (
            <Card className="border-indigo-200 shadow-xl bg-gradient-to-b from-white to-indigo-50/20">
              <CardContent className="p-4 sm:p-6 space-y-4">
                <div className="bg-indigo-50/80 border-r-4 border-indigo-700 p-3 rounded-xl text-right">
                  <div className="flex items-center gap-1.5 text-xs font-black text-indigo-950 mb-1">
                    <ShieldCheck className="w-4 h-4 text-indigo-700" />
                    <span>الدخول المباشر بكود الفرع المشفر 🔑🏢</span>
                  </div>
                  <p className="text-[11px] font-bold text-slate-600 leading-relaxed">
                    ألصق كود الفرع المشفر (OMNI-BRANCH...) الذي استلمته من الفرع الرئيسي لفحص البيانات وتسجيل الدخول اللحظي.
                  </p>
                </div>

                <form onSubmit={handleBranchLoginSubmit} className="space-y-4">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <Label htmlFor="branch_code" className="text-xs font-black text-slate-800 flex items-center gap-1.5">
                        <Key className="w-3.5 h-3.5 text-indigo-700" />
                        <span>كود الفرع المشفر</span>
                      </Label>
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            const clip = await navigator.clipboard.readText();
                            if (clip && clip.trim()) {
                              setInspectedBranchData(null);
                              setBranchCodeInput(clip.trim());
                              toast({ title: "تم لصق كود الفرع 📋" });
                            }
                          } catch {
                            toast({ variant: "destructive", title: "استخدم Ctrl+V للصق الكود" });
                          }
                        }}
                        className="text-[11px] font-bold text-indigo-700 hover:text-indigo-900 bg-indigo-100 hover:bg-indigo-200 px-2 py-0.5 rounded transition-colors"
                      >
                        لصق من الحافظة 📋
                      </button>
                    </div>
                    <Input
                      id="branch_code"
                      value={branchCodeInput}
                      onChange={(e) => {
                        setBranchCodeInput(e.target.value);
                        if (inspectedBranchData) {
                          setInspectedBranchData(null);
                          setBranchUsernameInput("");
                          setBranchPasswordInput("");
                        }
                      }}
                      placeholder="OMNI-BRANCH.XXXXX..."
                      className="font-mono text-xs font-bold bg-white text-left dir-ltr"
                      disabled={isInspectingBranchCode || isHybridSubmitting}
                    />
                  </div>

                  {/* Inspected Branch Information Badge */}
                  {inspectedBranchData ? (
                    <div className="bg-emerald-50 border border-emerald-300 rounded-xl p-3.5 space-y-2 text-right animate-in fade-in">
                      <div className="flex items-center justify-between border-b border-emerald-200 pb-1.5">
                        <span className="text-xs font-black text-emerald-950 flex items-center gap-1.5">
                          <Check className="w-4 h-4 text-emerald-600" />
                          <span>تم فحص واستخراج بيانات الفرع بنجاح</span>
                        </span>
                        <span className="text-[10px] bg-emerald-600 text-white font-bold px-2 py-0.5 rounded-full">
                          {inspectedBranchData.branch_code}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-2 text-[11px] font-bold text-slate-700">
                        <div>اسم الفرع: <span className="font-black text-slate-900">{inspectedBranchData.branch_name}</span></div>
                        <div>المدينة: <span className="font-black text-slate-900">{inspectedBranchData.city || "المركز"}</span></div>
                        {inspectedBranchData.manager_username ? (
                          <div className="col-span-2">المستخدم: <span className="font-mono font-black text-indigo-700">{inspectedBranchData.manager_username}</span></div>
                        ) : null}
                      </div>

                      {!inspectedBranchData.manager_username && (
                        <div className="space-y-1.5 pt-2 border-t border-emerald-200">
                          <Label className="text-[11px] font-black text-slate-800">اسم المستخدم لحساب الفرع</Label>
                          <Input
                            value={branchUsernameInput}
                            onChange={(e) => setBranchUsernameInput(e.target.value)}
                            placeholder="أدخل اسم المستخدم"
                            className="h-10 text-xs bg-white font-bold"
                          />
                        </div>
                      )}

                      {/* Password Field (pre-filled if bundled or customizable) */}
                      <div className="space-y-1.5 pt-2 border-t border-emerald-200">
                        <Label className="text-[11px] font-black text-slate-800">كلمة المرور لحساب مدير الفرع</Label>
                        <Input
                          type="password"
                          value={branchPasswordInput}
                          onChange={(e) => setBranchPasswordInput(e.target.value)}
                          placeholder="أدخل كلمة المرور"
                          className="h-10 text-xs bg-white font-bold"
                        />
                      </div>
                    </div>
                  ) : (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => handleInspectBranchCode()}
                      disabled={!branchCodeInput.trim() || isInspectingBranchCode}
                      className="w-full border-indigo-300 text-indigo-900 hover:bg-indigo-50 font-bold text-xs py-2 gap-2"
                    >
                      {isInspectingBranchCode ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
                      <span>فحص واستخراج بيانات الفرع</span>
                    </Button>
                  )}

                  <Button
                    type="submit"
                    disabled={!inspectedBranchData || isHybridSubmitting}
                    className="w-full bg-indigo-900 hover:bg-indigo-950 text-white font-black text-xs py-6 shadow-md flex items-center justify-center gap-2"
                  >
                    {isHybridSubmitting ? (
                      <Loader2 className="w-5 h-5 animate-spin" />
                    ) : (
                      <>
                        <Sparkles className="w-4 h-4 text-yellow-300" />
                        <span>تسجيل الدخول وربط جهاز الفرع 🚀</span>
                      </>
                    )}
                  </Button>
                </form>
              </CardContent>
            </Card>
          )}

          {/* نموذج تسجيل الدخول لنقطة البيع */}
          {activeForm === "login" && (
            <Card className="border-slate-200 shadow-lg">
              <CardContent className="p-4 sm:p-6">
                {isFromBlockedSystem || username.toLowerCase() === "developer" ? (
                  <div className="mb-4 bg-amber-500/10 border-r-4 border-amber-600 p-3 rounded space-y-1 text-right">
                    <div className="flex items-center gap-1.5 text-xs font-black text-amber-900">
                      <Shield className="w-4 h-4 text-amber-700" />
                      <span>بوابة دخول مطور / مالك النظام 🔐</span>
                    </div>
                    <p className="text-[11px] font-bold text-slate-700 leading-relaxed">
                      سجّل الدخول بحساب المطور لاعتماد وتجديد ترخيص النظام.
                    </p>
                  </div>
                ) : (
                  <div className="mb-4 bg-blue-50 border-r-4 border-blue-900 p-3 rounded">
                    <p className="text-xs font-bold text-blue-900">أدخل بيانات الموظف أو مدير النظام للبدء في إدارة الحجوزات والعمليات.</p>
                  </div>
                )}

                <form onSubmit={handleSubmit} className="space-y-5">
                  <div className="space-y-2">
                    <Label htmlFor="username" className="text-xs font-black text-slate-700 flex items-center gap-1.5">
                      <User className="w-3.5 h-3.5 text-blue-800" />
                      اسم المستخدم
                    </Label>
                    <Input
                      id="username"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="أدخل اسم المستخدم"
                      required
                      disabled={loginMutation.isPending || isHybridSubmitting}
                      className="text-right border-slate-300 font-bold focus:ring-blue-800 focus:border-blue-800 h-12"
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="password" className="text-xs font-black text-slate-700 flex items-center gap-1.5">
                      <Lock className="w-3.5 h-3.5 text-blue-800" />
                      كلمة المرور
                    </Label>
                    <Input
                      id="password"
                      type="password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="أدخل كلمة المرور الخاصة بك"
                      required
                      disabled={loginMutation.isPending || isHybridSubmitting}
                      className="text-right border-slate-300 font-bold focus:ring-blue-800 focus:border-blue-800 h-12"
                    />
                  </div>

                  {(syncConfig?.mode === "local" || !syncConfig?.isBootstrapped) && (
                    <div className="border border-slate-200 rounded-xl p-3 bg-slate-50 space-y-2">
                      <button
                        type="button"
                        onClick={() => setShowCloudConfig((v) => !v)}
                        className="w-full flex items-center justify-between text-xs font-bold text-slate-800 cursor-pointer"
                      >
                        <span className="flex items-center gap-1.5">
                          <Cloud className="w-4 h-4 text-blue-700" />
                          <span>إعدادات الربط السحابي (النسخة المحلية)</span>
                        </span>
                        <span className="text-[11px] text-blue-700">
                          {showCloudConfig ? "إخفاء" : "ربط بالسحابة"}
                        </span>
                      </button>
                      {showCloudConfig && (
                        <div className="space-y-1.5 pt-1">
                          <Input
                            value={cloudUrlInput}
                            onChange={(e) => setCloudUrlInput(e.target.value)}
                            placeholder="https://your-cloud-server.com"
                            className="h-9 text-xs font-mono dir-ltr text-left bg-white"
                          />
                          <p className="text-[11px] text-slate-500">
                            {syncConfig?.isBootstrapped
                              ? `مرتبط بمؤسسة: ${syncConfig.companyName || syncConfig.tenantCode}`
                              : "أدخل رابط النسخة السحابية للدخول بنفس حسابك السحابي وتنزيل بيانات مؤسستك تلقائياً."}
                          </p>
                        </div>
                      )}
                    </div>
                  )}

                  <Button 
                    type="submit" 
                    className="w-full bg-[#1e3a8a] hover:bg-blue-950 text-white font-extrabold text-sm py-6 shadow-md flex items-center justify-center gap-2 mt-4" 
                    disabled={loginMutation.isPending || isHybridSubmitting}
                  >
                    {loginMutation.isPending || isHybridSubmitting ? (
                      <Loader2 className="h-5 w-5 animate-spin text-white" />
                    ) : (
                      <>
                        <Laptop className="w-5 h-5" />
                        <span>
                          {syncConfig?.mode === "local" && !syncConfig?.isBootstrapped
                            ? "دخول وتنزيل بيانات المؤسسة من السحابة"
                            : "تسجيل الدخول للنظام"}
                        </span>
                      </>
                    )}
                  </Button>
                </form>
              </CardContent>
            </Card>
          )}

          {/* نموذج تغيير كلمة السر المعتمد والمربوط بالأمان */}
          {activeForm === "password" && (
            <Card className="border-slate-200 shadow-lg">
              <CardContent className="p-4 sm:p-6">
                <div className="mb-4 bg-amber-50 border-r-4 border-amber-600 p-3 rounded">
                  <p className="text-xs font-bold text-amber-900 leading-relaxed">
                    أدخل الحساب، كلمة السر الحالية، وكلمة السر الجديدة لاعتماد التغيير.
                  </p>
                </div>

                <form onSubmit={handlePasswordChangeSubmit} className="space-y-4">
                  <div className="space-y-2">
                    <Label htmlFor="pass-username" className="text-xs font-black text-slate-700 flex items-center gap-1.5">
                      <User className="w-3.5 h-3.5 text-amber-700" />
                      الحساب / اسم المستخدم
                    </Label>
                    <Input
                      id="pass-username"
                      type="text"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="أدخل اسم المستخدم (مثال: admin)"
                      required
                      className="text-right border-slate-300 font-bold focus:ring-amber-600 focus:border-amber-600 h-12"
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="old-pass" className="text-xs font-black text-slate-700 flex items-center gap-1.5">
                      <Lock className="w-3.5 h-3.5 text-amber-700" />
                      كلمة السر الحالية
                    </Label>
                    <Input
                      id="old-pass"
                      type="password"
                      value={oldPassword}
                      onChange={(e) => setOldPassword(e.target.value)}
                      placeholder="أدخل كلمة السر الحالية"
                      required
                      className="text-right border-slate-300 font-bold focus:ring-amber-600 focus:border-amber-600 h-12"
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="new-pass" className="text-xs font-black text-slate-700 flex items-center gap-1.5">
                      <Key className="w-3.5 h-3.5 text-amber-700" />
                      كلمة السر الجديدة
                    </Label>
                    <Input
                      id="new-pass"
                      type="password"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="أدخل كلمة السر الجديدة"
                      required
                      className="text-right border-slate-300 font-bold focus:ring-amber-600 focus:border-amber-600 h-12"
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="confirm-pass" className="text-xs font-black text-slate-700 flex items-center gap-1.5">
                      <Shield className="w-3.5 h-3.5 text-amber-700" />
                      تأكيد كلمة السر الجديدة
                    </Label>
                    <Input
                      id="confirm-pass"
                      type="password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="أعد إدخال كلمة السر الجديدة لتأكيدها"
                      required
                      className="text-right border-slate-300 font-bold focus:ring-amber-600 focus:border-amber-600 h-12"
                    />
                  </div>

                  <Button 
                    type="submit" 
                    disabled={isChangingPassword}
                    className="w-full bg-slate-800 hover:bg-slate-900 text-white font-extrabold text-sm py-6 shadow-md flex items-center justify-center gap-2 disabled:opacity-50 mt-2"
                  >
                    {isChangingPassword ? (
                      <Loader2 className="w-5 h-5 animate-spin text-white" />
                    ) : (
                      <Key className="w-5 h-5" />
                    )}
                    <span>{isChangingPassword ? "جاري التغيير..." : "اعتماد كلمة السر الجديدة"}</span>
                  </Button>
                </form>
              </CardContent>
            </Card>
          )}

          <div className="mt-6 flex flex-col items-center gap-3 w-full">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setLicenseModalTitle("تفعيل وترخيص هذا الجهاز");
                setLicenseModalMessage("أدخل كود التفعيل الممنوح لك من إدارة ومطور النظام لتفعيل وترخيص هذا الجهاز.");
                setLicenseModalType("generic");
                setShowLicenseModal(true);
              }}
              className="w-full border-2 border-amber-500/40 bg-amber-50/80 hover:bg-amber-100 text-amber-950 font-black text-[11px] py-6 shadow-xs flex items-center justify-center gap-1.5 rounded-xl"
            >
              <Key className="w-4 h-4 text-amber-600" />
              <span>تفعيل ترخيص الجهاز / إدخال كود الترخيص</span>
            </Button>

            {deviceInfo?.deviceId && (
              <div className="inline-flex flex-wrap items-center justify-center gap-2 px-3 py-2 rounded-xl bg-slate-100 border border-slate-200 text-slate-700 text-[10px] font-bold shadow-xs">
                <Fingerprint className="w-3.5 h-3.5 text-amber-700" />
                <span>بصمة الجهاز:</span>
                <span className="font-mono text-slate-900 dir-ltr select-all">{deviceInfo.deviceId}</span>
                <button
                  type="button"
                  onClick={() => handleCopyDeviceId(deviceInfo.deviceId)}
                  className="p-1.5 hover:bg-slate-200 rounded-lg text-slate-600 transition-colors"
                  title="نسخ بصمة الجهاز"
                >
                  {copiedHwid ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                </button>
              </div>
            )}
            <div className="text-center text-[10px] text-slate-400 font-extrabold pb-4">
              تصميم وتطوير بواسطة إتقان سوفت للحلول البرمجية المتكاملة
            </div>
          </div>
        </aside>
      </div>

      {showLicenseModal && (
        <div className="fixed inset-0 bg-slate-950/85 backdrop-blur-md flex items-center justify-center z-50 p-4 font-sans" dir="rtl">
          <div className={`bg-white rounded-3xl border-4 shadow-2xl max-w-lg w-full overflow-hidden transform animate-in fade-in-50 zoom-in-95 duration-200 ${
            licenseModalType === "local_disabled" ? "border-amber-500" : "border-red-600"
          }`}>
            {/* Header */}
            <div className={`text-white p-5 flex items-center gap-4 ${
              licenseModalType === "local_disabled"
                ? "bg-gradient-to-r from-amber-600 via-blue-800 to-slate-900"
                : licenseModalType === "expired"
                ? "bg-gradient-to-r from-amber-600 via-red-600 to-red-800"
                : licenseModalType === "version_upgrade"
                ? "bg-gradient-to-r from-blue-700 via-indigo-700 to-slate-900"
                : "bg-gradient-to-r from-red-600 via-red-700 to-slate-950"
            }`}>
              <div className="p-3 bg-white/15 rounded-2xl shadow-inner">
                {licenseModalType === "local_disabled" ? (
                  <Laptop className="w-8 h-8 text-amber-200" />
                ) : licenseModalType === "version_upgrade" ? (
                  <AlertOctagon className="w-8 h-8 text-blue-200" />
                ) : (
                  <Shield className="w-8 h-8 text-yellow-300" />
                )}
              </div>
              <div className="flex-1 text-right">
                <h4 className="font-black text-lg">
                  {licenseModalTitle || (licenseModalType === "expired" ? "تنبيه: انتهاء ترخيص النظام" : "تحذير أمني: يمنع استخدام النظام بدون ترخيص")}
                </h4>
                <p className="text-xs text-white/80 font-bold">إتقان سوفت للحلول البرمجية المتكاملة (OmniFly Pro)</p>
              </div>
            </div>

            {/* Content */}
            <div className="p-6 space-y-4 max-h-[75vh] overflow-y-auto">
              <div className={`p-4 rounded-2xl border-r-4 ${
                licenseModalType === "local_disabled"
                  ? "bg-amber-50 border-amber-500 text-amber-950"
                  : licenseModalType === "expired"
                  ? "bg-amber-50 border-amber-600 text-amber-950"
                  : licenseModalType === "version_upgrade"
                  ? "bg-blue-50 border-blue-600 text-blue-950"
                  : "bg-red-50 border-red-600 text-red-950"
              }`}>
                <p className="font-black text-sm leading-relaxed text-right">
                  {licenseModalMessage || "يمنع منعاً باتاً استخدام أو نسخ ملفات النظام إلى هذا الجهاز دون ترخيص معتمد من المطور."}
                </p>
              </div>

              {licenseModalType === "local_disabled" && (
                <div className="bg-blue-50 border border-blue-200 text-blue-950 rounded-2xl p-3.5 text-xs font-bold leading-relaxed text-right space-y-1.5">
                  <div>✓ حسابك ({username || "العميل"}) مؤكد ونشط على السحابة وجميع بياناتك محفوظة بالكامل.</div>
                  <div>✓ تواصل مع الإدارة لتفعيل زر «تفعيل الدخول المحلي» لحسابك، ثم انقر زر إعادة المحاولة بالأسفل للدخول ومزامنة بياناتك فوراً.</div>
                </div>
              )}

              {licenseModalType !== "local_disabled" && (licenseModalType === "expired" || licenseRetentionInfo) && (
                <div className="bg-emerald-50 border border-emerald-300 text-emerald-950 rounded-2xl p-3.5 text-xs font-bold leading-relaxed text-right space-y-1.5">
                  <div>
                    ✓ جميع بيانات مؤسستك ومعاملات العملاء والموردين محفوظة حالياً بالكامل ولن يتم حذفها أثناء فترة الاحتفاظ، وعند تجديد الاشتراك يعود الحساب للعمل فوراً بكامل بياناته.
                  </div>
                  {typeof licenseRetentionInfo?.retentionDaysLeft === "number" ? (
                    <div className="text-red-700 font-black">
                      ⚠️ سوف يتم حذف بيانات هذا الحساب بعد {licenseRetentionInfo.retentionDaysLeft} يوم إذا لم يتم التجديد. تواصل مع المطور للتجديد واستعادة الدخول فوراً.
                    </div>
                  ) : licenseRetentionInfo?.warningMessage ? (
                    <div className="text-red-700 font-black">
                      ⚠️ {licenseRetentionInfo.warningMessage}
                    </div>
                  ) : null}
                </div>
              )}

              {/* Hardware Device Fingerprint Card */}
              <div className="bg-slate-900 text-white rounded-2xl p-4 border border-slate-800 space-y-2 text-right">
                <div className="flex items-center justify-between text-xs text-slate-400 font-bold">
                  <span>بصمة هذا الجهاز المادية (Hardware Device ID)</span>
                  <Fingerprint className="w-4 h-4 text-amber-400" />
                </div>
                <div className="flex items-center justify-between gap-2 bg-slate-950 p-2.5 rounded-xl border border-slate-800">
                  <span className="font-mono text-xs text-amber-400 font-black tracking-wider dir-ltr truncate">
                    {deviceInfo?.deviceId || "جاري قراءة بصمة الجهاز..."}
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => handleCopyDeviceId(deviceInfo?.deviceId)}
                    className="bg-amber-500 hover:bg-amber-600 text-slate-950 font-black text-xs h-7 px-2.5 gap-1 shrink-0"
                  >
                    {copiedHwid ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedHwid ? "تم النسخ" : "نسخ البصمة"}</span>
                  </Button>
                </div>
                <p className="text-[11px] text-slate-400">
                  قم بإرسال هذه البصمة إلى مطور النظام للحصول على كود التفعيل والترخيص الخاص بجهازك.
                </p>
              </div>

              {licenseModalType !== "local_disabled" && (
                /* Instant Activation with Code Form */
                <form onSubmit={handleActivateWithCode} className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-3 text-right">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-xs font-black text-slate-800 flex items-center gap-1.5">
                      <Key className="w-4 h-4 text-red-600" />
                      <span>تفعيل فوري بكود الترخيص الرقمي المشفر (Encrypted Activation Code)</span>
                    </label>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          const text = await navigator.clipboard.readText();
                          if (text && text.trim()) {
                            setActivationCodeInput(text.trim());
                            toast({ title: "تم لصق كود التفعيل 📋" });
                          }
                        } catch {
                          toast({ variant: "destructive", title: "استخدم Ctrl+V للصق الكود" });
                        }
                      }}
                      className="text-[11px] font-bold bg-amber-100 hover:bg-amber-200 text-amber-950 px-2.5 py-1 rounded-lg border border-amber-300 transition-colors"
                    >
                      لصق الكود 📋
                    </button>
                  </div>
                  <div className="flex items-center gap-2">
                    <Input
                      type="text"
                      value={activationCodeInput}
                      onChange={(e) => setActivationCodeInput(e.target.value)}
                      placeholder="ألصق كود الترخيص الرقمي المشفر هنا (OMNI-LIC... أو ACT-...)"
                      className="font-mono text-center text-xs h-9 bg-white border-slate-300 font-black tracking-wider text-slate-900"
                    />
                    <Button
                      type="submit"
                      disabled={!activationCodeInput.trim() || isActivatingCode}
                      className="bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs h-9 px-4 shrink-0 shadow-sm"
                    >
                      {isActivatingCode ? <Loader2 className="w-4 h-4 animate-spin" /> : "اعتماد وتفعيل"}
                    </Button>
                  </div>

                  {inspectedCodeInfo && (
                    <div className={`p-3 rounded-xl border text-xs space-y-1.5 animate-in fade-in duration-200 ${
                      inspectedCodeInfo.isDeviceMatch && !inspectedCodeInfo.isExpired
                        ? "bg-emerald-50 border-emerald-300 text-emerald-950"
                        : "bg-red-50 border-red-300 text-red-950"
                    }`}>
                      <div className="font-black flex items-center justify-between border-b border-current/15 pb-1">
                        <span>🔓 تم فك تشفير كود الترخيص الرقمي بنجاح:</span>
                        <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-600 text-white font-bold">
                          {inspectedCodeInfo.isDeviceMatch ? "مطابق لبصمة جهازك ✅" : "بصمة مختلفة ⚠️"}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-1.5 pt-1 text-[11px] font-bold">
                        <div>العميل المرخص له: <span className="font-black">{inspectedCodeInfo.clientName}</span></div>
                        <div>تاريخ الانتهاء: <span className="font-mono font-black">{inspectedCodeInfo.expiresAt}</span></div>
                        <div>عدد الأجهزة المسموحة: <span className="font-black">{inspectedCodeInfo.devicesLimit} جهاز</span></div>
                        <div>البصمة المضمنة: <span className="font-mono font-black dir-ltr">{inspectedCodeInfo.hwid}</span></div>
                      </div>
                    </div>
                  )}
                </form>
              )}

              {/* Developer Contact Card */}
              <div className="space-y-3 pt-1">
                <div className="flex items-start gap-3 text-slate-700">
                  <Phone className="w-5 h-5 text-green-600 shrink-0 mt-0.5" />
                  <div className="text-xs font-bold text-right">
                    <p className="text-slate-500 mb-0.5">للحصول على ترخيص جديد أو تجديد الاشتراك تواصل مع المطور:</p>
                    <p className="text-sm font-black text-blue-900">إدارة إتقان سوفت للحلول البرمجية (المهندس علاء)</p>
                  </div>
                </div>

                <div className="bg-slate-100 border border-slate-200 rounded-2xl p-3 text-center shadow-inner">
                  <p className="text-[11px] text-slate-500 font-extrabold mb-1">هاتف / واتساب المطور المعتمد</p>
                  <a href="tel:777146387" className="text-2xl sm:text-3xl font-black text-red-600 tracking-wider tabular-nums font-mono hover:underline">
                    777146387
                  </a>
                </div>
              </div>
            </div>

            {/* Footer */}
            <div className="bg-slate-50 px-6 py-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100">
              {licenseModalType === "local_disabled" ? (
                <Button
                  type="button"
                  disabled={isHybridSubmitting}
                  onClick={() => performLogin()}
                  className="bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs gap-1.5 rounded-xl py-2 flex-1"
                >
                  {isHybridSubmitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Laptop className="w-3.5 h-3.5" />}
                  <span>تم التفعيل من الإدارة — إعادة محاولة الدخول الآن</span>
                </Button>
              ) : (
                <Button
                  type="button"
                  onClick={() => {
                    setShowLicenseModal(false);
                    setUsername("developer");
                    setPassword("");
                  }}
                  className="bg-slate-900 hover:bg-slate-800 text-white font-black text-xs gap-1.5 rounded-xl py-2"
                >
                  <Wrench className="w-3.5 h-3.5 text-amber-400" />
                  <span>دخول المطور لترخيص الجهاز</span>
                </Button>
              )}

              <Button
                type="button"
                onClick={() => setShowLicenseModal(false)}
                variant="outline"
                className="border-slate-300 text-slate-700 font-extrabold px-5 py-2 rounded-xl text-xs"
              >
                إغلاق التنبيه
              </Button>
            </div>
          </div>
        </div>
      )}
      {/* ── CELEBRATION SUCCESS MODAL ON LICENSE ACTIVATION ── */}
      {showSuccessModal && (
        <div className="fixed inset-0 bg-slate-950/85 backdrop-blur-md flex items-center justify-center z-50 p-4 font-sans" dir="rtl">
          <div className="bg-white rounded-3xl border-4 border-emerald-500 shadow-2xl max-w-lg w-full overflow-hidden transform animate-in fade-in-50 zoom-in-95 duration-200">
            {/* Header */}
            <div className="bg-gradient-to-r from-emerald-600 via-teal-600 to-slate-900 text-white p-6 flex items-center gap-4 text-right">
              <div className="p-3 bg-white/20 rounded-2xl shadow-inner animate-bounce">
                <ShieldCheck className="w-10 h-10 text-yellow-300" />
              </div>
              <div>
                <h3 className="text-xl font-black">ألف مبروك تم الترخيص! 🎉✅</h3>
                <p className="text-xs text-white/95 font-bold mt-1">
                  قم بتسجيل الدخول للنظام باسم المستخدم <span className="font-mono bg-white/20 px-1.5 py-0.5 rounded text-yellow-200">admin</span> وكلمة السر <span className="font-mono bg-white/20 px-1.5 py-0.5 rounded text-yellow-200">admin123</span>
                </p>
              </div>
            </div>

            {/* Body */}
            <div className="p-6 space-y-4 text-right">
              <div className="bg-emerald-50 border border-emerald-200 p-4 rounded-2xl space-y-2">
                <div className="flex items-center justify-between text-xs font-bold text-slate-600">
                  <span>المنشأة المرخص لها:</span>
                  <span className="font-black text-slate-900 text-sm">{activationSuccessData?.clientName || "شركة أومني لسفريات والسياحة"}</span>
                </div>
                <div className="flex items-center justify-between text-xs font-bold text-slate-600 border-t border-emerald-100 pt-1.5">
                  <span>تاريخ انتهاء الصلاحية:</span>
                  <span className="font-mono font-black text-emerald-800">{activationSuccessData?.expiresAt || "2027-12-31"}</span>
                </div>
                <div className="flex items-center justify-between text-xs font-bold text-slate-600 border-t border-emerald-100 pt-1.5">
                  <span>عدد الأجهزة المعتمدة:</span>
                  <span className="font-black text-emerald-800">{activationSuccessData?.devicesLimit || 1} أجهزة</span>
                </div>
                <div className="flex items-center justify-between text-xs font-bold text-slate-600 border-t border-emerald-100 pt-1.5">
                  <span>بصمة هذا الجهاز:</span>
                  <span className="font-mono text-[11px] font-black text-slate-700 dir-ltr">{activationSuccessData?.deviceId || deviceInfo?.deviceId}</span>
                </div>
              </div>

              {/* Login Credentials Guide */}
              <div className="bg-slate-900 text-white p-4 rounded-2xl border border-slate-800 space-y-3">
                <div className="flex items-center gap-2 text-yellow-400 font-black text-xs">
                  <Key className="w-4 h-4" />
                  <span>بيانات تسجيل الدخول الافتراضية للنظام:</span>
                </div>

                <div className="grid grid-cols-2 gap-3 bg-slate-950 p-3 rounded-xl border border-slate-800 text-center">
                  <div>
                    <span className="text-[11px] text-slate-400 block mb-0.5">اسم المستخدم</span>
                    <span className="font-mono text-sm font-black text-yellow-300">admin</span>
                  </div>
                  <div className="border-r border-slate-800">
                    <span className="text-[11px] text-slate-400 block mb-0.5">كلمة السر</span>
                    <span className="font-mono text-sm font-black text-yellow-300">admin123</span>
                  </div>
                </div>

                <p className="text-[11px] text-slate-300 leading-relaxed">
                  تمت تعبئة بيانات الدخول في النموذج تلقائياً، يمكنك الآن النقر على الزر أدناه للدخول إلى لوحة التحكم فوراً.
                </p>
              </div>
            </div>

            {/* Footer */}
            <div className="bg-slate-50 px-6 py-4 flex items-center justify-between gap-3 border-t">
              <Button
                type="button"
                variant="outline"
                onClick={() => setShowSuccessModal(false)}
                className="text-xs font-bold"
              >
                إغلاق
              </Button>

              <Button
                type="button"
                onClick={(e) => {
                  setShowSuccessModal(false);
                  setUsername("admin");
                  setPassword("admin123");
                  loginMutation.mutate(
                    { data: { username: "admin", password: "admin123" } },
                    {
                      onSuccess: (data) => {
                        login(data.token, data.user);
                        toast({
                          title: "تم تسجيل الدخول بنجاح",
                          description: `أهلاً بك ${data.user?.name || data.user?.username || ""}`,
                        });
                        setLocation("/travel-dashboard");
                      }
                    }
                  );
                }}
                className="flex-1 bg-emerald-600 hover:bg-emerald-700 text-white font-black text-sm h-11 px-6 rounded-xl shadow-lg gap-2"
              >
                <Sparkles className="w-4 h-4 text-yellow-300" />
                <span>تسجيل الدخول للنظام الآن 🚀</span>
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// مكون بسيط لعرض الأرقام بالإنجليزية دائماً لتطابق الفواتير المطبوعة
function Num({ children }: { children: React.ReactNode }) {
  return <span className="tabular-nums font-bold font-mono">{children}</span>;
}
