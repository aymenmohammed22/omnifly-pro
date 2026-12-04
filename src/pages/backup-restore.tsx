import React, { useState, useEffect } from "react";
import { AdminLayout } from "@/components/admin-layout";
import { useAuth } from "@/components/auth-provider";
import { isFullAdminUser, hasUserPermission, isModuleAllowed } from "@/lib/permissions";
import { Link } from "wouter";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle, CardContent, CardDescription } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { toast } from "@/hooks/use-toast";
import { 
  Database, 
  Download, 
  Upload, 
  RotateCcw, 
  ShieldCheck, 
  Clock, 
  Trash2, 
  HardDrive, 
  Sparkles,
  CheckCircle2,
  FolderOpen,
  Folder,
  AlertTriangle,
  Eye,
  ArrowRightLeft,
  Users,
  Receipt,
  BookOpen,
  Layers,
  ShieldAlert,
  X,
  FileSearch,
  Check,
  RefreshCw,
  GitMerge,
  AlertOctagon,
  Plane,
  Building2,
  FileSpreadsheet,
  MessageSquare,
  Phone,
  FileArchive,
  Send,
  Link2,
  ArrowUp,
  Loader2
} from "lucide-react";

type WhatsappPreset = "30m" | "daily" | "monthly" | "bimonthly" | "custom";

export default function BackupRestorePage() {
  const { user } = useAuth();
  const role = (user?.role as string) || "";
  const isDeveloper = role === "developer" || user?.username === "developer";
  const canAccessBackup =
    isDeveloper ||
    isFullAdminUser(user) ||
    (hasUserPermission(user, "perm_admin_backup") && isModuleAllowed(user, "sys_admin"));
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const queryClient = useQueryClient();

  // Settings State (Local Auto-Backup Engine)
  const [autoEnabled, setAutoEnabled] = useState(true);
  const [intervalMins, setIntervalMins] = useState("30");
  const [maxBackups, setMaxBackups] = useState("50");
  const [customPath, setCustomPath] = useState("");

  // Settings State (4WhatsApp Scheduled Compressed Backup)
  const [waBackupEnabled, setWaBackupEnabled] = useState(false);
  const [waRecipientPhone, setWaRecipientPhone] = useState("");
  const [waIntervalPreset, setWaIntervalPreset] = useState<WhatsappPreset>("daily");
  const [waCustomMins, setWaCustomMins] = useState("1440");
  const [isVerifyingWa, setIsVerifyingWa] = useState(false);
  const [isSendingWaNow, setIsSendingWaNow] = useState(false);
  const [waVerifyBanner, setWaVerifyBanner] = useState<{ ok: boolean; text: string } | null>(null);

  // Web Folder Browser Modal State (fallback when outside Electron desktop shell)
  const [showFolderBrowserModal, setShowFolderBrowserModal] = useState(false);
  const [folderBrowserLoading, setFolderBrowserLoading] = useState(false);
  const [folderBrowserCurrentPath, setFolderBrowserCurrentPath] = useState("");
  const [folderBrowserParentPath, setFolderBrowserParentPath] = useState<string | null>(null);
  const [folderBrowserFolders, setFolderBrowserFolders] = useState<Array<{ name: string; path: string }>>([]);
  const [folderBrowserQuickPaths, setFolderBrowserQuickPaths] = useState<Array<{ label: string; path: string }>>([]);

  // Inspection Modal State
  const [inspectionData, setInspectionData] = useState<any>(null);
  const [showInspectionModal, setShowInspectionModal] = useState(false);
  const [isInspecting, setIsInspecting] = useState(false);

  // Factory Reset Modal State
  const [showResetModal, setShowResetModal] = useState(false);
  const [resetConfirmText, setResetConfirmText] = useState("");
  const [isResetting, setIsResetting] = useState(false);

  // Action status
  const [actionInProgress, setActionInProgress] = useState<string | null>(null);

  const { data: backups, refetch: refetchBackups, isLoading: loadingBackups } = useQuery({
    queryKey: ["backups"],
    queryFn: async () => {
      const token = (typeof window !== "undefined" ? (sessionStorage.getItem("pos_token") || localStorage.getItem("pos_token")) : null) ?? "";
      const res = await fetch("/api/system/backups", {
        headers: { "Authorization": `Bearer ${token}` }
      });
      if (!res.ok) throw new Error(await res.text());
      return res.json();
    },
    enabled: canAccessBackup
  });

  const { data: settingsData, refetch: refetchSettings } = useQuery({
    queryKey: ["backup-settings"],
    queryFn: async () => {
      const token = (typeof window !== "undefined" ? (sessionStorage.getItem("pos_token") || localStorage.getItem("pos_token")) : null) ?? "";
      const res = await fetch("/api/system/backup/settings", {
        headers: { "Authorization": `Bearer ${token}` }
      });
      if (!res.ok) throw new Error(await res.text());
      return res.json();
    },
    enabled: canAccessBackup
  });

  useEffect(() => {
    if (settingsData) {
      setAutoEnabled(settingsData.autoBackupEnabled ?? true);
      setIntervalMins(String(settingsData.autoBackupIntervalMinutes ?? 30));
      setMaxBackups(String(settingsData.maxRetainedBackups ?? 50));
      setCustomPath(settingsData.backupDir ?? "");
      setWaBackupEnabled(Boolean(settingsData.whatsappBackupEnabled));
      setWaRecipientPhone(settingsData.whatsappRecipientPhone ?? "");
      setWaIntervalPreset((settingsData.whatsappIntervalPreset as WhatsappPreset) || "daily");
      setWaCustomMins(String(settingsData.whatsappIntervalMinutes ?? 1440));
    }
  }, [settingsData]);

  // Helper: parse API error cleanly
  const extractApiError = async (res: Response, fallback: string) => {
    const raw = await res.text();
    try {
      const parsed = JSON.parse(raw);
      return parsed?.error || parsed?.message || fallback;
    } catch {
      return raw || fallback;
    }
  };

  // Folder Picker: Native Electron dialog first, Web Host Folder Browser fallback
  const loadServerFolders = async (targetPath?: string) => {
    setFolderBrowserLoading(true);
    try {
      const token = (typeof window !== "undefined" ? (sessionStorage.getItem("pos_token") || localStorage.getItem("pos_token")) : null) ?? "";
      const res = await fetch("/api/system/backup/browse-folders", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${token}`
        },
        body: JSON.stringify({ path: targetPath || "" })
      });
      if (!res.ok) {
        throw new Error(await extractApiError(res, "تعذر قراءة المجلدات"));
      }
      const data = await res.json();
      setFolderBrowserCurrentPath(data.currentPath || "");
      setFolderBrowserParentPath(data.parentPath || null);
      setFolderBrowserFolders(Array.isArray(data.folders) ? data.folders : []);
      setFolderBrowserQuickPaths(Array.isArray(data.quickPaths) ? data.quickPaths : []);
    } catch (err: any) {
      toast({ variant: "destructive", title: "خطأ في استعراض المجلدات", description: err.message });
    } finally {
      setFolderBrowserLoading(false);
    }
  };

  const handleChooseBackupFolder = async () => {
    const electronApi = typeof window !== "undefined" ? (window as any).electronAPI : null;
    if (electronApi && typeof electronApi.selectBackupFolder === "function") {
      try {
        const res = await electronApi.selectBackupFolder(customPath.trim() || undefined);
        if (res && !res.canceled && res.folderPath) {
          setCustomPath(res.folderPath);
          toast({
            title: "تم تحديد مجلد النسخ الاحتياطي",
            description: `المسار المختار: ${res.folderPath} — اضغط على "حفظ وضبط المحرك" لاعتماده.`
          });
          return;
        }
        if (res?.canceled) return;
      } catch {
        // Fallback to web browser modal below
      }
    }
    setShowFolderBrowserModal(true);
    await loadServerFolders(customPath.trim() || undefined);
  };

  // Verify live 4WhatsApp connection & API credentials
  const verify4WhatsAppConnection = async (silentOnSuccess = false): Promise<boolean> => {
    setIsVerifyingWa(true);
    try {
      const token = (typeof window !== "undefined" ? (sessionStorage.getItem("pos_token") || localStorage.getItem("pos_token")) : null) ?? "";
      const res = await fetch("/api/system/backup/whatsapp/verify", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${token}`
        }
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        const errMsg = data?.error || "بيانات حساب 4WhatsApp غير مكتملة أو غير متصلة حالياً.";
        setWaVerifyBanner({ ok: false, text: errMsg });
        toast({ variant: "destructive", title: "فشل التحقق من ربط 4WhatsApp", description: errMsg });
        return false;
      }

      const okMsg = `متصل ومعتمد بنجاح عبر 4WhatsApp (${data.senderPhone}) — متبقي ${data.daysRemaining ?? 0} يوماً في الصلاحية.`;
      setWaVerifyBanner({ ok: true, text: okMsg });
      if (!silentOnSuccess) {
        toast({ title: "تم التحقق من بوابة 4WhatsApp بنجاح ✅", description: okMsg });
      }
      refetchSettings();
      return true;
    } catch (err: any) {
      const errMsg = err?.message || "تعذر الاتصال بالسيرفر للتحقق من 4WhatsApp";
      setWaVerifyBanner({ ok: false, text: errMsg });
      toast({ variant: "destructive", title: "خطأ في التحقق", description: errMsg });
      return false;
    } finally {
      setIsVerifyingWa(false);
    }
  };

  const handleToggleWhatsappBackup = async (checked: boolean) => {
    if (!checked) {
      setWaBackupEnabled(false);
      setWaVerifyBanner(null);
      return;
    }
    const ok = await verify4WhatsAppConnection(true);
    if (ok) {
      setWaBackupEnabled(true);
      toast({
        title: "تم التحقق من الربط مع 4WhatsApp ✅",
        description: "مفاتيح الربط والاعتماد فعالة. أدخل رقم المستلم ثم اضغط حفظ لتفعيل الإرسال التلقائي."
      });
    } else {
      setWaBackupEnabled(false);
    }
  };

  const handleSendWhatsappBackupNow = async () => {
    if (!waRecipientPhone.trim()) {
      toast({ variant: "destructive", title: "رقم الهاتف مطلوب", description: "يرجى إدخال رقم الواتساب المستلم لنسخة قاعدة البيانات أولاً." });
      return;
    }
    setIsSendingWaNow(true);
    try {
      const token = (typeof window !== "undefined" ? (sessionStorage.getItem("pos_token") || localStorage.getItem("pos_token")) : null) ?? "";
      const res = await fetch("/api/system/backup/whatsapp/send-now", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${token}`
        },
        body: JSON.stringify({ recipientPhone: waRecipientPhone.trim() })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data?.error || "تعذر إرسال نسخة قاعدة البيانات (.db) عبر 4WhatsApp");
      }
      toast({
        title: "تم إرسال نسخة قاعدة البيانات بنجاح ✅",
        description: data.message
      });
      refetchSettings();
    } catch (err: any) {
      toast({ variant: "destructive", title: "تعذر الإرسال عبر واتساب", description: err.message });
      refetchSettings();
    } finally {
      setIsSendingWaNow(false);
    }
  };

  // 1. Settings mutation
  const updateSettingsMutation = useMutation({
    mutationFn: async () => {
      const token = (typeof window !== "undefined" ? (sessionStorage.getItem("pos_token") || localStorage.getItem("pos_token")) : null) ?? "";
      const res = await fetch("/api/system/backup/settings", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${token}`
        },
        body: JSON.stringify({
          enabled: autoEnabled,
          intervalMinutes: Number(intervalMins) || 30,
          maxBackups: Number(maxBackups) || 50,
          customPath: customPath.trim(),
          whatsappBackupEnabled: waBackupEnabled,
          whatsappRecipientPhone: waRecipientPhone.trim(),
          whatsappIntervalPreset: waIntervalPreset,
          whatsappIntervalMinutes: waIntervalPreset === "custom" ? (Number(waCustomMins) || 1440) : undefined
        })
      });
      if (!res.ok) {
        throw new Error(await extractApiError(res, "تعذر حفظ إعدادات النسخ الاحتياطي"));
      }
      return res.json();
    },
    onSuccess: (res: any) => {
      toast({ title: "تم حفظ الإعدادات", description: res.message });
      if (res?.settings?.whatsappBackupEnabled) {
        setWaVerifyBanner({
          ok: true,
          text: "الخدمة مفعلة وتعمل تلقائياً في الخلفية عبر 4WhatsApp."
        });
      }
      refetchSettings();
      refetchBackups();
    },
    onError: (err: any) => {
      toast({ variant: "destructive", title: "خطأ في الحفظ", description: err.message });
    }
  });

  // 2. Instant backup mutation
  const createInstantBackupMutation = useMutation({
    mutationFn: async () => {
      const token = (typeof window !== "undefined" ? (sessionStorage.getItem("pos_token") || localStorage.getItem("pos_token")) : null) ?? "";
      const res = await fetch("/api/system/backup", { 
        method: "POST",
        headers: { "Authorization": `Bearer ${token}` }
      });
      if (!res.ok) throw new Error(await res.text());
      return res.json();
    },
    onSuccess: (res) => {
      toast({ 
        title: "تم إنشاء النسخة الاحتياطية اللحظية بنجاح 🛡️", 
        description: `تم حفظ الملف بأمان: ${res.name}` 
      });
      refetchBackups();
      refetchSettings();
    },
    onError: (err: any) => {
      toast({ variant: "destructive", title: "خطأ في النسخ", description: err.message });
    }
  });

  // 3. Delete backup mutation
  const deleteBackupMutation = useMutation({
    mutationFn: async (filename: string) => {
      const token = (typeof window !== "undefined" ? (sessionStorage.getItem("pos_token") || localStorage.getItem("pos_token")) : null) ?? "";
      const res = await fetch(`/api/system/backup/${encodeURIComponent(filename)}`, {
        method: "DELETE",
        headers: { "Authorization": `Bearer ${token}` }
      });
      if (!res.ok) throw new Error(await res.text());
      return res.json();
    },
    onSuccess: (res) => {
      toast({ title: "تم الحذف", description: res.message });
      refetchBackups();
    },
    onError: (err: any) => {
      toast({ variant: "destructive", title: "خطأ في الحذف", description: err.message });
    }
  });

  // 4. Inspect file (Upload or Local)
  const handleInspectFile = async (file?: File, filename?: string) => {
    try {
      setIsInspecting(true);
      const token = (typeof window !== "undefined" ? (sessionStorage.getItem("pos_token") || localStorage.getItem("pos_token")) : null) ?? "";
      let res: Response;

      if (file) {
        const formData = new FormData();
        formData.append("dbFile", file);
        res = await fetch("/api/system/backup/inspect", {
          method: "POST",
          headers: { "Authorization": `Bearer ${token}` },
          body: formData
        });
      } else if (filename) {
        res = await fetch("/api/system/backup/inspect", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${token}`
          },
          body: JSON.stringify({ filename })
        });
      } else {
        toast({ variant: "destructive", title: "تنبيه", description: "يرجى اختيار ملف قاعدة بيانات أولاً" });
        return;
      }

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "فشل فحص محتوى قاعدة البيانات");

      setInspectionData(data);
      setShowInspectionModal(true);
      toast({ title: "تم فحص محتوى قاعدة البيانات بنجاح 📋", description: `تم استخراج محتويات (${data.fileInfo?.name})` });
    } catch (err: any) {
      toast({ variant: "destructive", title: "خطأ في فحص الملف", description: err.message });
    } finally {
      setIsInspecting(false);
    }
  };

  // 5. Execute Full Restore
  const handleExecuteFullRestore = async () => {
    if (!inspectionData?.tempKey) return;
    try {
      setActionInProgress("restore");
      const token = (typeof window !== "undefined" ? (sessionStorage.getItem("pos_token") || localStorage.getItem("pos_token")) : null) ?? "";
      const res = await fetch("/api/system/backup/confirm-restore", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${token}`
        },
        body: JSON.stringify({ tempKey: inspectionData.tempKey })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "فشل استبدال قاعدة البيانات");

      toast({ 
        title: "تمت الاستعادة وتطبيق البيانات بنجاح! 🎉", 
        description: data.message 
      });
      setShowInspectionModal(false);

      setTimeout(() => {
        window.location.href = "/";
      }, 2000);
    } catch (err: any) {
      toast({ variant: "destructive", title: "فشل الاستعادة", description: err.message });
    } finally {
      setActionInProgress(null);
    }
  };

  // 6. Execute Smart Merge
  const handleExecuteMerge = async () => {
    if (!inspectionData?.tempKey) return;
    try {
      setActionInProgress("merge");
      const token = (typeof window !== "undefined" ? (sessionStorage.getItem("pos_token") || localStorage.getItem("pos_token")) : null) ?? "";
      const res = await fetch("/api/system/backup/merge", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${token}`
        },
        body: JSON.stringify({ tempKey: inspectionData.tempKey })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "فشل دمج البيانات");

      const stats = data.statsMerged;
      const desc = stats 
        ? `تم إضافة: ${stats.passengers || 0} مسافر، ${stats.customers || 0} عميل، ${stats.travelGroups || 0} مجموعة، ${stats.suppliers || 0} مورد.`
        : data.message;

      toast({ 
        title: "تم دمج واستيراد البيانات بنجاح! ✨", 
        description: desc 
      });
      setShowInspectionModal(false);
      refetchBackups();
    } catch (err: any) {
      toast({ variant: "destructive", title: "فشل الدمج", description: err.message });
    } finally {
      setActionInProgress(null);
    }
  };

  // 7. Execute Factory Reset
  const handleExecuteFactoryReset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (resetConfirmText.trim() !== "تصفير") {
      toast({ variant: "destructive", title: "تنبيه أمني", description: 'يرجى كتابة كلمة "تصفير" للتأكيد.' });
      return;
    }
    try {
      setIsResetting(true);
      const token = (typeof window !== "undefined" ? (sessionStorage.getItem("pos_token") || localStorage.getItem("pos_token")) : null) ?? "";
      const res = await fetch("/api/system/reset-database", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${token}`
        },
        body: JSON.stringify({ confirmText: resetConfirmText.trim() })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "فشل تصفير قاعدة البيانات");

      toast({
        title: "تم تصفير ومحو كافة البيانات بنجاح 🧹",
        description: "تم أخذ نسخة أمان قبل التصفير وإعادة تهيئة النظام نظيفاً."
      });
      setShowResetModal(false);
      setResetConfirmText("");
      refetchBackups();
      queryClient.invalidateQueries();

      setTimeout(() => {
        window.location.reload();
      }, 1500);
    } catch (err: any) {
      toast({ variant: "destructive", title: "خطأ في التصفير", description: err.message });
    } finally {
      setIsResetting(false);
    }
  };

  const handleDownloadBackup = (filename?: string) => {
    const token = (typeof window !== "undefined" ? (sessionStorage.getItem("pos_token") || localStorage.getItem("pos_token")) : null) ?? "";
    const url = filename 
      ? `/api/system/backup/download/${encodeURIComponent(filename)}`
      : `/api/system/backup/download/latest`;
    
    fetch(url, { headers: { "Authorization": `Bearer ${token}` } })
      .then(async (response) => {
        if (!response.ok) throw new Error("تعذر تحميل ملف النسخة الاحتياطية");
        const blob = await response.blob();
        const downloadUrl = window.URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = downloadUrl;
        a.download = filename || `pos_backup_${new Date().toISOString().slice(0, 10)}.db`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.URL.revokeObjectURL(downloadUrl);
        toast({ title: "تم التنزيل", description: "تم حفظ ملف قاعدة البيانات على جهازك بنجاح" });
      })
      .catch((err) => {
        toast({ variant: "destructive", title: "خطأ", description: err.message });
      });
  };

  if (!canAccessBackup) {
    return (
      <AdminLayout>
        <div className="flex h-full items-center justify-center p-8 text-center" dir="rtl">
          <div className="bg-red-50 text-red-700 p-6 rounded-2xl border border-red-200 space-y-2">
            <ShieldAlert className="w-10 h-10 mx-auto text-red-600" />
            <p className="text-lg font-bold">غير مصرح لك بالوصول لمركز النسخ الاحتياطي</p>
            <p className="text-xs text-red-600">هذه الشاشة مخصصة لإدارة النظام ومطوري النظام فقط.</p>
          </div>
        </div>
      </AdminLayout>
    );
  }

  return (
    <AdminLayout>
      <div className="p-4 sm:p-6 space-y-6 max-w-7xl mx-auto" dir="rtl">
        
        {/* Top Hero Banner */}
        <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4 bg-gradient-to-r from-slate-950 via-indigo-950 to-slate-900 p-6 sm:p-8 rounded-3xl text-white shadow-xl border border-indigo-900/50">
          <div className="flex items-center gap-4">
            <div className="p-3.5 bg-indigo-600/30 border border-indigo-500/40 rounded-2xl shadow-inner">
              <Database className="w-10 h-10 text-indigo-300" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-2xl sm:text-3xl font-black tracking-tight">نظام النسخ الاحتياطي والحماية الشاملة</h1>
                <Badge className="bg-emerald-500/20 text-emerald-300 border-emerald-500/40 font-mono text-xs">
                  SQLite v3 + Engine
                </Badge>
              </div>
              <p className="text-slate-300 text-xs sm:text-sm mt-1 leading-relaxed">
                حفظ لحظي، فحص واستعراض محتويات قواعد البيانات القديمة، دمج ذكي للسجلات، وحماية تامة ضد فقدان البيانات.
              </p>
            </div>
          </div>
          
          <div className="flex items-center gap-2.5 flex-wrap">
            <Button
              onClick={() => createInstantBackupMutation.mutate()}
              disabled={createInstantBackupMutation.isPending}
              className="bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs sm:text-sm h-10 px-4 gap-2 shadow-md rounded-xl"
            >
              <Sparkles className="w-4 h-4" />
              {createInstantBackupMutation.isPending ? "جاري الحفظ..." : "إنشاء نسخة احتياطية الآن"}
            </Button>
            <Button
              variant="outline"
              onClick={() => handleDownloadBackup()}
              className="bg-white/10 hover:bg-white/20 text-white border-white/20 font-bold text-xs sm:text-sm h-10 px-4 gap-2 rounded-xl"
            >
              <Download className="w-4 h-4" />
              تنزيل ملف .db
            </Button>
          </div>
        </div>

        {/* 2 Main Action Cards: Inspection & File Selection */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          
          {/* Card 1: Select & Inspect File */}
          <Card className="border-2 border-indigo-200/80 bg-gradient-to-br from-indigo-50/40 via-white to-sky-50/30 rounded-3xl shadow-md overflow-hidden">
            <CardHeader className="bg-indigo-100/50 border-b border-indigo-100 pb-3">
              <div className="flex items-center justify-between">
                <CardTitle className="text-base font-black text-indigo-950 flex items-center gap-2">
                  <FileSearch className="w-5 h-5 text-indigo-600" />
                  <span>فحص واستعراض قاعدة بيانات من الجهاز (Inspect & Preview)</span>
                </CardTitle>
                <Badge variant="outline" className="bg-indigo-50 text-indigo-800 border-indigo-300 text-[10px] font-bold">
                  فحص مسبق آمن 🔍
                </Badge>
              </div>
              <CardDescription className="text-indigo-900/80 text-xs font-medium">
                اختر أي ملف قاعدة بيانات قديم (<code className="font-mono text-indigo-700 bg-white px-1 py-0.5 rounded">.db</code> أو <code className="font-mono text-indigo-700 bg-white px-1 py-0.5 rounded">.sqlite</code>) لفحص محتوياته، وعرض إحصائياته في شاشة استعراض كبرى قبل إقرار الاستعادة أو الدمج.
              </CardDescription>
            </CardHeader>
            <CardContent className="p-5 space-y-4">
              <div className="border-2 border-dashed border-indigo-200 hover:border-indigo-400 bg-white p-4 rounded-2xl transition-colors space-y-3">
                <input 
                  type="file" 
                  accept=".db,.sqlite,.sqlite3" 
                  id="db-file-upload"
                  onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)} 
                  className="w-full text-xs text-slate-700 file:mr-0 file:ml-3 file:py-2 file:px-4 file:rounded-xl file:border-0 file:text-xs file:font-black file:bg-indigo-600 file:text-white hover:file:bg-indigo-700 cursor-pointer"
                />
                {selectedFile && (
                  <div className="flex items-center justify-between text-xs bg-indigo-50/80 p-2.5 rounded-xl border border-indigo-100 font-bold text-indigo-900">
                    <span className="truncate">{selectedFile.name}</span>
                    <span className="font-mono text-indigo-700">{(selectedFile.size / 1024).toFixed(1)} KB</span>
                  </div>
                )}
              </div>

              <div className="flex items-center gap-2 pt-1">
                <Button
                  onClick={() => handleInspectFile(selectedFile || undefined)}
                  disabled={!selectedFile || isInspecting}
                  className="flex-1 bg-indigo-600 hover:bg-indigo-700 text-white font-black text-xs h-10 gap-2 rounded-xl shadow-md"
                >
                  <Eye className="w-4 h-4" />
                  {isInspecting ? "جاري قراءة وفحص محتويات الملف..." : "فحص واستعراض محتويات الملف بشاشة كبرى"}
                </Button>
              </div>
            </CardContent>
          </Card>

          {/* Card 2: Active Database Stats & Engine Health */}
          <Card className="border-slate-200 bg-white rounded-3xl shadow-md overflow-hidden">
            <CardHeader className="bg-slate-50 border-b pb-3">
              <div className="flex items-center justify-between">
                <CardTitle className="text-base font-black text-slate-900 flex items-center gap-2">
                  <HardDrive className="w-5 h-5 text-emerald-600" />
                  <span>حالة قاعدة البيانات النشطة على هذا الجهاز</span>
                </CardTitle>
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300">
                  <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
                  متصل وجاهز
                </span>
              </div>
            </CardHeader>
            <CardContent className="p-5 space-y-3.5 text-xs">
              <div className="bg-slate-50 p-3 rounded-2xl border border-slate-200 space-y-1.5">
                <div className="flex items-center justify-between font-bold text-slate-500 text-[11px]">
                  <span>مسار ملف قاعدة البيانات النشط حالياً:</span>
                  <span className="font-mono text-emerald-700 font-black">Active DB</span>
                </div>
                <p className="font-mono text-[11px] text-slate-900 bg-white p-2 rounded-xl border border-slate-200 dir-ltr break-all font-bold">
                  {settingsData?.activeDbPath || "جاري التحديد..."}
                </p>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="bg-slate-50 p-3 rounded-2xl border border-slate-200">
                  <span className="text-slate-500 block text-[10px] font-bold">حجم ملف القاعدة:</span>
                  <span className="text-sm font-black text-slate-900 font-mono">
                    {settingsData?.dbSize ? `${(settingsData.dbSize / 1024).toFixed(1)} KB` : "---"}
                  </span>
                </div>
                <div className="bg-slate-50 p-3 rounded-2xl border border-slate-200">
                  <span className="text-slate-500 block text-[10px] font-bold">محرك الحفظ التلقائي:</span>
                  <span className="text-sm font-black text-emerald-700">
                    {settingsData?.autoBackupEnabled ? `كل ${settingsData.autoBackupIntervalMinutes} دقيقة` : "معطل"}
                  </span>
                </div>
              </div>
            </CardContent>
          </Card>

        </div>

        {/* Automated Backup Settings Card */}
        <Card className="border-slate-200 shadow-sm rounded-3xl overflow-hidden">
          <CardHeader className="bg-slate-50/70 border-b pb-3">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <CardTitle className="text-sm sm:text-base font-black flex items-center gap-2 text-slate-800">
                <Clock className="w-4 h-4 text-indigo-600" />
                محرك النسخ الاحتياطي التلقائي المجدول (Auto-Backup Engine)
              </CardTitle>
              <Badge variant="outline" className="bg-white text-slate-700 border-slate-300 text-xs">
                حفظ في الخلفية دون مقاطعة العمل
              </Badge>
            </div>
          </CardHeader>
          <CardContent className="p-5 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4">
              <div className="space-y-1.5">
                <Label className="text-xs font-bold text-slate-700">تفعيل الحماية التلقائية</Label>
                <div className="flex items-center gap-3 p-2.5 bg-slate-50 border rounded-xl">
                  <Switch checked={autoEnabled} onCheckedChange={setAutoEnabled} />
                  <span className="text-xs font-bold text-slate-700">{autoEnabled ? "مفعّل تلقائياً" : "معطّل"}</span>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-bold text-slate-700">فترة التكرار (دقيقة)</Label>
                <select
                  value={intervalMins}
                  onChange={(e) => setIntervalMins(e.target.value)}
                  className="w-full h-10 px-3 border rounded-xl text-xs font-bold bg-white text-slate-800 shadow-xs"
                >
                  <option value="5">كل 5 دقائق (لحظي مشدد)</option>
                  <option value="15">كل 15 دقيقة</option>
                  <option value="30">كل 30 دقيقة (موصى به)</option>
                  <option value="60">كل ساعة</option>
                  <option value="360">كل 6 ساعات</option>
                  <option value="1440">يومياً (كل 24 ساعة)</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-bold text-slate-700">أقصى عدد نسخ محفوظة</Label>
                <Input
                  type="number"
                  min="5"
                  max="500"
                  value={maxBackups}
                  onChange={(e) => setMaxBackups(e.target.value)}
                  className="h-10 text-xs font-mono font-bold rounded-xl"
                />
              </div>

              <div className="flex items-end">
                <Button
                  onClick={() => updateSettingsMutation.mutate()}
                  disabled={updateSettingsMutation.isPending}
                  className="w-full h-10 bg-indigo-600 hover:bg-indigo-700 text-white font-black text-xs rounded-xl shadow-sm"
                >
                  {updateSettingsMutation.isPending ? "جاري الحفظ..." : "حفظ وضبط المحرك"}
                </Button>
              </div>
            </div>

            <div className="space-y-1.5 pt-1">
              <Label className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                <FolderOpen className="w-4 h-4 text-indigo-600" />
                مجلد حفظ النسخ الاحتياطية على جهاز الكمبيوتر:
              </Label>
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                <Input
                  value={customPath}
                  onChange={(e) => setCustomPath(e.target.value)}
                  placeholder="مثال: C:\OmniSystem_Backups أو /home/user/OmniSystem_Backups"
                  className="font-mono text-xs bg-slate-50 rounded-xl flex-1"
                  dir="ltr"
                />
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleChooseBackupFolder}
                  className="h-10 px-4 text-xs font-black text-indigo-700 border-indigo-200 bg-indigo-50/70 hover:bg-indigo-100 rounded-xl gap-1.5 shrink-0"
                >
                  <FolderOpen className="w-4 h-4" />
                  <span>اختيار مجلد من الكمبيوتر</span>
                </Button>
              </div>
              <p className="text-[11px] text-slate-500">
                اختر المجلد المفضل على جهازك لحفظ النسخ الاحتياطية المحلية التلقائية واللحظية داخله، ثم اضغط حفظ وضبط المحرك.
              </p>
            </div>
          </CardContent>
        </Card>

        {/* 4WhatsApp Scheduled Compressed Database Backup Card */}
        <Card className="border-2 border-emerald-200/90 bg-gradient-to-br from-emerald-50/35 via-white to-teal-50/25 shadow-sm rounded-3xl overflow-hidden">
          <CardHeader className="bg-emerald-100/50 border-b border-emerald-200/70 pb-3">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-emerald-600 text-white shadow-xs">
                  <MessageSquare className="w-4 h-4" />
                </div>
                <div>
                  <CardTitle className="text-sm sm:text-base font-black text-emerald-950 flex items-center gap-2 flex-wrap">
                    <span>إعدادات رفع وإرسال النسخة الاحتياطية لقاعدة البيانات عبر 4WhatsApp</span>
                    <Badge className="bg-emerald-600 text-white text-[10px] font-mono">
                      DB Auto-Dispatch
                    </Badge>
                  </CardTitle>
                  <CardDescription className="text-xs text-emerald-900/80 font-medium mt-0.5">
                    إرسال نسخة احتياطية مضغوطة من قاعدة البيانات (<code className="font-mono bg-white px-1 rounded">OmniFly_Backup.zip</code>) بشكل آلي تماماً في الخلفية إلى رقم الواتساب المحدد عبر بوابة 4WhatsApp المرتبطة في مركز التنبيهات.
                  </CardDescription>
                </div>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                {settingsData?.whatsappConnection?.ok ? (
                  <Badge className="bg-emerald-100 text-emerald-800 border border-emerald-300 text-xs font-bold gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                    بوابة 4WhatsApp متصلة ({settingsData.whatsappConnection.senderPhone})
                  </Badge>
                ) : (
                  <Badge variant="outline" className="bg-amber-50 text-amber-800 border-amber-300 text-xs font-bold gap-1">
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                    تأكد من ربط 4WhatsApp أولاً
                  </Badge>
                )}

                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => verify4WhatsAppConnection(false)}
                  disabled={isVerifyingWa}
                  className="text-xs font-bold bg-white border-emerald-200 text-emerald-800 hover:bg-emerald-50 rounded-xl gap-1.5 h-8"
                >
                  {isVerifyingWa ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ShieldCheck className="w-3.5 h-3.5" />}
                  <span>فحص مفاتيح وربط 4WhatsApp</span>
                </Button>

                <Link href="/travel-notifications-hub">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="text-xs font-bold bg-white border-slate-200 text-slate-700 hover:bg-slate-50 rounded-xl gap-1 h-8"
                  >
                    <Link2 className="w-3.5 h-3.5" />
                    <span>مركز التنبيهات وربط واتساب</span>
                  </Button>
                </Link>
              </div>
            </div>
          </CardHeader>

          <CardContent className="p-5 space-y-4">
            {waVerifyBanner && (
              <div
                className={`p-3 rounded-2xl border text-xs font-bold flex items-center justify-between gap-3 ${
                  waVerifyBanner.ok
                    ? "bg-emerald-50 text-emerald-900 border-emerald-200"
                    : "bg-red-50 text-red-800 border-red-200"
                }`}
              >
                <div className="flex items-center gap-2">
                  {waVerifyBanner.ok ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  ) : (
                    <ShieldAlert className="w-4 h-4 text-red-600 shrink-0" />
                  )}
                  <span>{waVerifyBanner.text}</span>
                </div>
                {!waVerifyBanner.ok && (
                  <Link href="/travel-notifications-hub">
                    <Button size="sm" variant="outline" className="text-[11px] h-7 bg-white border-red-200 text-red-700 font-bold">
                      ضبط 4WhatsApp
                    </Button>
                  </Link>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {/* Toggle Enable / Disable */}
              <div className="space-y-1.5">
                <Label className="text-xs font-bold text-slate-700">تفعيل الإرسال التلقائي عبر 4WhatsApp</Label>
                <div className="flex items-center justify-between gap-3 p-2.5 bg-white border border-emerald-200/80 rounded-xl h-10">
                  <div className="flex items-center gap-2.5">
                    <Switch
                      checked={waBackupEnabled}
                      disabled={isVerifyingWa}
                      onCheckedChange={handleToggleWhatsappBackup}
                    />
                    <span className={`text-xs font-black ${waBackupEnabled ? "text-emerald-700" : "text-slate-500"}`}>
                      {isVerifyingWa ? "جاري التحقق..." : waBackupEnabled ? "مفعّل تلقائياً" : "معطّل"}
                    </span>
                  </div>
                </div>
              </div>

              {/* Recipient WhatsApp Phone */}
              <div className="space-y-1.5">
                <Label className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                  <Phone className="w-3.5 h-3.5 text-emerald-600" />
                  رقم الواتساب المستلم للنسخة:
                </Label>
                <Input
                  type="text"
                  value={waRecipientPhone}
                  onChange={(e) => setWaRecipientPhone(e.target.value)}
                  placeholder="مثال: 967770000000"
                  dir="ltr"
                  className="h-10 font-mono text-xs font-bold bg-white border-emerald-200/80 rounded-xl"
                />
              </div>

              {/* Schedule Interval Preset */}
              <div className="space-y-1.5">
                <Label className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-emerald-600" />
                  توقيت إرسال النسخة المضغوطة (.zip):
                </Label>
                <select
                  value={waIntervalPreset}
                  onChange={(e) => setWaIntervalPreset(e.target.value as WhatsappPreset)}
                  className="w-full h-10 px-3 border border-emerald-200/80 rounded-xl text-xs font-bold bg-white text-slate-800 shadow-xs"
                >
                  <option value="30m">بعد كل نصف ساعة — 30 دقيقة (للاختبار)</option>
                  <option value="daily">كل يوم — يومياً (كل 24 ساعة)</option>
                  <option value="monthly">كل شهر — شهرياً (كل 30 يوماً)</option>
                  <option value="bimonthly">كل شهرين (كل 60 يوماً)</option>
                  <option value="custom">تخصيص المدة يدوياً (بالدقائق)</option>
                </select>
              </div>

              {/* Action Buttons */}
              <div className="flex items-end gap-2">
                <Button
                  type="button"
                  onClick={() => updateSettingsMutation.mutate()}
                  disabled={updateSettingsMutation.isPending || isVerifyingWa}
                  className="flex-1 h-10 bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs rounded-xl shadow-sm gap-1.5"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>{updateSettingsMutation.isPending ? "جاري الحفظ..." : "حفظ وتفعيل الجدولة"}</span>
                </Button>
              </div>
            </div>

            {waIntervalPreset === "custom" && (
              <div className="bg-white p-3 rounded-2xl border border-emerald-200/70 flex flex-col sm:flex-row sm:items-center gap-3">
                <Label className="text-xs font-bold text-slate-700 shrink-0">تحديد المدة بالدقائق (الحد الأدنى 5 دقائق):</Label>
                <Input
                  type="number"
                  min="5"
                  max="525600"
                  value={waCustomMins}
                  onChange={(e) => setWaCustomMins(e.target.value)}
                  className="h-9 w-full sm:w-44 font-mono text-xs font-bold rounded-xl"
                />
                <span className="text-[11px] text-slate-500">
                  (مثال: 60 = ساعة، 1440 = يوم، 43200 = شهر، 86400 = شهران)
                </span>
              </div>
            )}

            {/* Status Summary & Instant Test Send */}
            <div className="bg-white/90 border border-emerald-200/70 rounded-2xl p-3.5 flex flex-col md:flex-row items-start md:items-center justify-between gap-3">
              <div className="space-y-1 text-xs">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-black text-slate-800 flex items-center gap-1.5">
                    <FileArchive className="w-4 h-4 text-emerald-600" />
                    حالة الإرسال التلقائي:
                  </span>
                  {settingsData?.whatsappBackupEnabled ? (
                    <Badge className="bg-emerald-100 text-emerald-800 border-emerald-300 text-[11px]">
                      نشط في الخلفية ({settingsData.whatsappIntervalPreset === "30m"
                        ? "كل 30 دقيقة"
                        : settingsData.whatsappIntervalPreset === "daily"
                        ? "كل يوم"
                        : settingsData.whatsappIntervalPreset === "monthly"
                        ? "كل شهر"
                        : settingsData.whatsappIntervalPreset === "bimonthly"
                        ? "كل شهرين"
                        : `كل ${settingsData.whatsappIntervalMinutes} دقيقة`})
                    </Badge>
                  ) : (
                    <Badge variant="outline" className="text-[11px] text-slate-500">متوقف حالياً</Badge>
                  )}

                  {settingsData?.lastWhatsappBackupStatus === "sent" && (
                    <span className="text-[11px] font-bold text-emerald-700">
                      • آخر إرسال ناجح: {settingsData.lastWhatsappBackupAt ? new Date(settingsData.lastWhatsappBackupAt).toLocaleString("ar-SA") : "---"} ({settingsData.lastWhatsappBackupFile})
                    </span>
                  )}
                  {settingsData?.lastWhatsappBackupStatus === "failed" && settingsData?.lastWhatsappBackupError && (
                    <span className="text-[11px] font-bold text-red-600">
                      • آخر محاولة: {settingsData.lastWhatsappBackupError}
                    </span>
                  )}
                </div>

                {settingsData?.nextWhatsappBackupAt && settingsData?.whatsappBackupEnabled && (
                  <p className="text-[11px] text-slate-500">
                    موعد الإرسال التلقائي القادم: <span className="font-mono font-bold text-slate-700">{new Date(settingsData.nextWhatsappBackupAt).toLocaleString("ar-SA")}</span>
                  </p>
                )}
              </div>

              <Button
                type="button"
                variant="outline"
                onClick={handleSendWhatsappBackupNow}
                disabled={isSendingWaNow || !waRecipientPhone.trim()}
                className="bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border-emerald-300 font-black text-xs h-9 px-4 rounded-xl gap-1.5 shrink-0"
              >
                {isSendingWaNow ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                <span>{isSendingWaNow ? "جاري الضغط والإرسال..." : "اختبار إرسال نسخة قاعدة البيانات المضغوطة الآن (.zip)"}</span>
              </Button>
            </div>
          </CardContent>
        </Card>

        {/* Available Backups List */}
        <Card className="shadow-md border-slate-200 rounded-3xl overflow-hidden">
          <CardHeader className="bg-slate-50 border-b pb-3">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <CardTitle className="text-base font-black flex items-center gap-2 text-slate-900">
                <HardDrive className="w-5 h-5 text-indigo-600" />
                النسخ الاحتياطية المحفوظة محلياً على الجهاز ({backups?.length || 0})
              </CardTitle>
              <Button
                variant="outline"
                size="sm"
                onClick={() => refetchBackups()}
                className="text-xs font-bold gap-1 rounded-xl"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                تحديث القائمة
              </Button>
            </div>
          </CardHeader>
          <CardContent className="p-4 sm:p-5">
            {loadingBackups ? (
              <div className="text-center py-8 text-slate-500 font-bold text-xs">جاري فحص النسخ المتوفرة...</div>
            ) : backups?.length === 0 ? (
              <div className="text-center py-10 text-slate-500">
                <Database className="w-12 h-12 mx-auto text-slate-300 mb-2" />
                <p className="font-bold text-sm">لا توجد نسخ احتياطية مسجلة في المجلد حتى الآن.</p>
                <p className="text-xs text-slate-400 mt-1">انقر على "إنشاء نسخة احتياطية الآن" لحفظ أول نسخة من قاعدة البيانات.</p>
              </div>
            ) : (
              <div className="space-y-3">
                {backups?.map((b: any, idx: number) => (
                  <div key={`backuprestore-b-name-${b.name || idx}-${idx}`} className="flex flex-col md:flex-row justify-between items-start md:items-center gap-3 p-4 bg-slate-50/80 hover:bg-indigo-50/40 transition-colors border rounded-2xl">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="font-bold text-sm text-slate-800 truncate" dir="ltr">{b.name}</p>
                        {b.isAuto ? (
                          <span className="px-2 py-0.5 bg-sky-100 text-sky-800 text-[10px] font-bold rounded-full border border-sky-200">تلقائي مجدول</span>
                        ) : (
                          <span className="px-2 py-0.5 bg-emerald-100 text-emerald-800 text-[10px] font-bold rounded-full border border-emerald-200">يدوي لحظي</span>
                        )}
                        <span className="text-xs font-mono font-bold text-slate-600 bg-white px-2 py-0.5 border rounded-lg whitespace-nowrap">
                          {(b.size / 1024).toFixed(1)} KB
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 mt-1">تاريخ الحفظ: {new Date(b.createdAt).toLocaleString("ar-SA")}</p>
                    </div>

                    <div className="flex items-center gap-2 w-full md:w-auto justify-between md:justify-end shrink-0 flex-wrap">
                      <Button
                        size="sm"
                        onClick={() => handleInspectFile(undefined, b.name)}
                        className="bg-indigo-600 hover:bg-indigo-700 text-white font-black text-xs h-8 px-3 gap-1 rounded-xl shadow-xs"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>فحص واستعراض المحتوى</span>
                      </Button>

                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleDownloadBackup(b.name)}
                        title="تنزيل الملف"
                        className="text-xs h-8 px-2.5 rounded-xl border-slate-200"
                      >
                        <Download className="w-3.5 h-3.5" />
                      </Button>

                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          if (confirm(`هل أنت متأكد من رغبتك في حذف النسخة الاحتياطية "${b.name}"؟`)) {
                            deleteBackupMutation.mutate(b.name);
                          }
                        }}
                        disabled={deleteBackupMutation.isPending}
                        title="حذف من القرص"
                        className="text-xs h-8 px-2 text-red-500 hover:bg-red-50 hover:text-red-700 rounded-xl"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        {/* ── DANGER ZONE: Factory Reset Section ── */}
        <Card className="border-2 border-red-500/40 bg-gradient-to-br from-red-50/50 via-white to-rose-50/40 rounded-3xl shadow-md overflow-hidden">
          <CardHeader className="bg-red-100/50 border-b border-red-200/60 pb-3">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <CardTitle className="text-base font-black text-red-950 flex items-center gap-2">
                <AlertOctagon className="w-5 h-5 text-red-600" />
                <span>منطقة العمليات الحساسة: تصفير قاعدة البيانات بالكامل (Factory Reset)</span>
              </CardTitle>
              <Badge className="bg-red-600 text-white font-black text-[10px]">
                شديد الحساسية ⚠️
              </Badge>
            </div>
            <CardDescription className="text-red-900/90 text-xs font-medium">
              يتيح لك هذا الخيار محو وتصفير كافة البيانات والعمليات والفواتير والمسافرين والقيود للبدء بسجل نظيف وجديد كلياً.
            </CardDescription>
          </CardHeader>
          <CardContent className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <p className="text-xs font-bold text-slate-800">
                سيقوم النظام تلقائياً بأخذ نسخة أمان احتياطية كاملة قبل التصفير لحفظ بياناتك في حال رغبت باستعادتها لاحقاً.
              </p>
              <p className="text-[11px] text-slate-500">
                يتم الإبقاء حصرياً على حسابات المدير والمطور والتراخيص وإعدادات النظام الأساسية.
              </p>
            </div>
            <Button
              type="button"
              variant="destructive"
              onClick={() => {
                setResetConfirmText("");
                setShowResetModal(true);
              }}
              className="bg-red-600 hover:bg-red-700 text-white font-black text-xs sm:text-sm h-10 px-5 gap-2 rounded-xl shadow-md shrink-0"
            >
              <Trash2 className="w-4 h-4" />
              <span>تصفير ومحو كافة بيانات قاعدة البيانات</span>
            </Button>
          </CardContent>
        </Card>

      </div>

      {/* ── MODAL 1: Comprehensive Database Inspection & Preview Modal ── */}
      <Dialog open={showInspectionModal} onOpenChange={setShowInspectionModal}>
        <DialogContent className="max-w-4xl w-full max-h-[90vh] overflow-y-auto dir-rtl rounded-3xl p-6 font-sans border-2 border-indigo-500">
          <DialogHeader className="text-right space-y-2 border-b pb-3">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <DialogTitle className="text-lg font-black text-slate-900 flex items-center gap-2">
                <FileSearch className="w-6 h-6 text-indigo-600" />
                <span>شاشة فحص واستعراض محتويات قاعدة البيانات بالتفصيل</span>
              </DialogTitle>
              <Badge className="bg-indigo-100 text-indigo-900 font-mono text-xs">
                {inspectionData?.fileInfo?.sizeFormatted}
              </Badge>
            </div>
            <DialogDescription className="text-xs text-slate-600 font-medium">
              تم فحص الملف: <b className="text-indigo-900 font-mono">{inspectionData?.fileInfo?.name}</b>. يرجى مراجعة إحصائيات وعينات البيانات أدناه، ثم اختيار الإجراء المطلوب (استبدال شامل أو دمج ذكي).
            </DialogDescription>
          </DialogHeader>

          {inspectionData && (
            <div className="space-y-5 py-2">
              
              {/* Comparative Stats Grid */}
              <div className="space-y-2">
                <h4 className="text-xs font-black text-slate-800 flex items-center gap-1.5">
                  <ArrowRightLeft className="w-4 h-4 text-indigo-600" />
                  مقارنة البيانات بين الملف المفحوص والقاعدة الحالية:
                </h4>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  {[
                    { label: "المسافرين والمعتمرين", icon: Plane, incoming: inspectionData.statistics?.passengers, current: inspectionData.currentDatabaseStats?.passengers, color: "emerald" },
                    { label: "المجموعات والرحلات", icon: Users, incoming: inspectionData.statistics?.travelGroups, current: inspectionData.currentDatabaseStats?.travelGroups, color: "sky" },
                    { label: "العملاء المسجلين", icon: Users, incoming: inspectionData.statistics?.customers, current: inspectionData.currentDatabaseStats?.customers, color: "blue" },
                    { label: "فواتير المبيعات", icon: Receipt, incoming: inspectionData.statistics?.orders, current: inspectionData.currentDatabaseStats?.orders, color: "purple" },
                    { label: "سندات الصرف والقبض", icon: Receipt, incoming: inspectionData.statistics?.vouchers, current: inspectionData.currentDatabaseStats?.vouchers, color: "amber" },
                    { label: "قيود اليومية العامة", icon: BookOpen, incoming: inspectionData.statistics?.journals, current: inspectionData.currentDatabaseStats?.journals, color: "indigo" },
                    { label: "الموردين والشركات", icon: Building2, incoming: inspectionData.statistics?.suppliers, current: inspectionData.currentDatabaseStats?.suppliers, color: "teal" },
                    { label: "الخدمات والمنتجات", icon: Layers, incoming: inspectionData.statistics?.products, current: inspectionData.currentDatabaseStats?.products, color: "rose" },
                  ].map((stat, idx) => {
                    const Icon = stat.icon;
                    return (
                      <div key={idx} className="bg-slate-50 p-3 rounded-2xl border border-slate-200 space-y-1">
                        <div className="flex items-center justify-between text-[11px] font-bold text-slate-600">
                          <span className="truncate">{stat.label}</span>
                          <Icon className="w-3.5 h-3.5 text-slate-400" />
                        </div>
                        <div className="flex items-baseline justify-between pt-1">
                          <div className="space-y-0.5">
                            <span className="text-[10px] text-slate-400 block font-bold">في الملف:</span>
                            <span className="text-sm font-black text-indigo-700 font-mono">{stat.incoming ?? 0}</span>
                          </div>
                          <div className="text-left space-y-0.5">
                            <span className="text-[10px] text-slate-400 block font-bold">الحالي:</span>
                            <span className="text-xs font-bold text-slate-700 font-mono">{stat.current ?? 0}</span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Sample Data Tabs */}
              <div className="space-y-2">
                <h4 className="text-xs font-black text-slate-800 flex items-center gap-1.5">
                  <FileSpreadsheet className="w-4 h-4 text-indigo-600" />
                  معاينة عينات حية من السجلات داخل الملف:
                </h4>

                <Tabs defaultValue="passengers" className="w-full">
                  <TabsList className="bg-slate-100 p-1 rounded-xl h-auto flex flex-wrap">
                    <TabsTrigger value="passengers" className="text-xs font-bold rounded-lg py-1.5">
                      عينة المسافرين ({inspectionData.samples?.passengers?.length || 0})
                    </TabsTrigger>
                    <TabsTrigger value="customers" className="text-xs font-bold rounded-lg py-1.5">
                      عينة العملاء ({inspectionData.samples?.customers?.length || 0})
                    </TabsTrigger>
                    <TabsTrigger value="orders" className="text-xs font-bold rounded-lg py-1.5">
                      عينة الفواتير ({inspectionData.samples?.orders?.length || 0})
                    </TabsTrigger>
                    <TabsTrigger value="vouchers" className="text-xs font-bold rounded-lg py-1.5">
                      عينة السندات ({inspectionData.samples?.vouchers?.length || 0})
                    </TabsTrigger>
                  </TabsList>

                  {/* Tab: Passengers Sample */}
                  <TabsContent value="passengers" className="mt-2 border rounded-2xl overflow-hidden">
                    <div className="max-h-52 overflow-y-auto">
                      <table className="w-full text-right text-xs">
                        <thead className="bg-slate-100 text-slate-700 font-bold border-b sticky top-0">
                          <tr>
                            <th className="p-2.5">الاسم</th>
                            <th className="p-2.5">رقم الجواز</th>
                            <th className="p-2.5">تاريخ السفر</th>
                            <th className="p-2.5">رقم التأشيرة</th>
                            <th className="p-2.5">نوع الرحلة</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {inspectionData.samples?.passengers?.map((p: any, idx) => (
                            <tr key={`backuprestore-p-id-${p.id || idx}-${idx}`} className="hover:bg-slate-50">
                              <td className="p-2.5 font-bold text-slate-900">{p.name}</td>
                              <td className="p-2.5 font-mono text-indigo-700 font-bold">{p.passport_number}</td>
                              <td className="p-2.5 font-mono text-slate-600">{p.travel_date || "---"}</td>
                              <td className="p-2.5 font-mono text-slate-600">{p.visa_number || "---"}</td>
                              <td className="p-2.5">{p.trip_type || "بر"}</td>
                            </tr>
                          ))}
                          {(!inspectionData.samples?.passengers || inspectionData.samples.passengers.length === 0) && (
                            <tr><td colSpan={5} className="text-center py-4 text-slate-400">لا توجد سجلات مسافرين في هذا الملف</td></tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  </TabsContent>

                  {/* Tab: Customers Sample */}
                  <TabsContent value="customers" className="mt-2 border rounded-2xl overflow-hidden">
                    <div className="max-h-52 overflow-y-auto">
                      <table className="w-full text-right text-xs">
                        <thead className="bg-slate-100 text-slate-700 font-bold border-b sticky top-0">
                          <tr>
                            <th className="p-2.5">اسم العميل</th>
                            <th className="p-2.5">الهاتف</th>
                            <th className="p-2.5">الرصيد</th>
                            <th className="p-2.5">النوع</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {inspectionData.samples?.customers?.map((c: any, idx: number) => (
                            <tr key={`backuprestore-c-id-${c.id || idx}-${idx}`} className="hover:bg-slate-50">
                              <td className="p-2.5 font-bold text-slate-900">{c.name}</td>
                              <td className="p-2.5 font-mono text-slate-600">{c.phone || "---"}</td>
                              <td className="p-2.5 font-mono font-bold text-emerald-700">{c.balance || 0}</td>
                              <td className="p-2.5">{c.customer_type || "فردي"}</td>
                            </tr>
                          ))}
                          {(!inspectionData.samples?.customers || inspectionData.samples.customers.length === 0) && (
                            <tr><td colSpan={4} className="text-center py-4 text-slate-400">لا توجد سجلات عملاء</td></tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  </TabsContent>

                  {/* Tab: Orders Sample */}
                  <TabsContent value="orders" className="mt-2 border rounded-2xl overflow-hidden">
                    <div className="max-h-52 overflow-y-auto">
                      <table className="w-full text-right text-xs">
                        <thead className="bg-slate-100 text-slate-700 font-bold border-b sticky top-0">
                          <tr>
                            <th className="p-2.5">رقم الفاتورة</th>
                            <th className="p-2.5">العميل</th>
                            <th className="p-2.5">الإجمالي</th>
                            <th className="p-2.5">التاريخ</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {inspectionData.samples?.orders?.map((o: any, idx) => (
                            <tr key={`backuprestore-o-id-${o.id || idx}-${idx}`} className="hover:bg-slate-50">
                              <td className="p-2.5 font-mono font-bold text-indigo-700">#{o.id}</td>
                              <td className="p-2.5 font-bold text-slate-900">{o.customer_name || "عميل عام"}</td>
                              <td className="p-2.5 font-mono font-bold text-emerald-700">{o.total || 0}</td>
                              <td className="p-2.5 text-slate-500 font-mono">{o.created_at}</td>
                            </tr>
                          ))}
                          {(!inspectionData.samples?.orders || inspectionData.samples.orders.length === 0) && (
                            <tr><td colSpan={4} className="text-center py-4 text-slate-400">لا توجد فواتير</td></tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  </TabsContent>

                  {/* Tab: Vouchers Sample */}
                  <TabsContent value="vouchers" className="mt-2 border rounded-2xl overflow-hidden">
                    <div className="max-h-52 overflow-y-auto">
                      <table className="w-full text-right text-xs">
                        <thead className="bg-slate-100 text-slate-700 font-bold border-b sticky top-0">
                          <tr>
                            <th className="p-2.5">النوع</th>
                            <th className="p-2.5">المبلغ</th>
                            <th className="p-2.5">المستفيد / الحساب</th>
                            <th className="p-2.5">التاريخ</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {inspectionData.samples?.vouchers?.map((v: any, idx: number) => (
                            <tr key={`backuprestore-v-id-${v.id || idx}-${idx}`} className="hover:bg-slate-50">
                              <td className="p-2.5 font-bold">{v.type === "receipt" ? "قبض" : "صرف"}</td>
                              <td className="p-2.5 font-mono font-bold text-indigo-700">{v.amount}</td>
                              <td className="p-2.5">{v.beneficiary || v.notes || "---"}</td>
                              <td className="p-2.5 font-mono text-slate-500">{v.created_at}</td>
                            </tr>
                          ))}
                          {(!inspectionData.samples?.vouchers || inspectionData.samples.vouchers.length === 0) && (
                            <tr><td colSpan={4} className="text-center py-4 text-slate-400">لا توجد سندات</td></tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  </TabsContent>
                </Tabs>
              </div>

            </div>
          )}

          <DialogFooter className="pt-4 border-t flex flex-col sm:flex-row items-center justify-between gap-3">
            <Button
              type="button"
              variant="outline"
              onClick={() => setShowInspectionModal(false)}
              className="w-full sm:w-auto text-xs font-bold"
            >
              إلغاء وإغلاق
            </Button>

            <div className="flex items-center gap-2 w-full sm:w-auto">
              {/* Button: Smart Merge */}
              <Button
                type="button"
                onClick={handleExecuteMerge}
                disabled={actionInProgress !== null}
                className="flex-1 sm:flex-initial bg-indigo-600 hover:bg-indigo-700 text-white font-black text-xs h-10 px-4 gap-1.5 shadow-md rounded-xl"
              >
                <GitMerge className="w-4 h-4" />
                <span>{actionInProgress === "merge" ? "جاري الدمج..." : "✨ دمج واستيراد البيانات (Smart Merge)"}</span>
              </Button>

              {/* Button: Full Replace */}
              <Button
                type="button"
                onClick={() => {
                  if (confirm(`تحذير أمني هام:\nهل أنت متأكد من رغبتك في استبدال قاعدة البيانات الحالية بالكامل وتطبيق ملف (${inspectionData?.fileInfo?.name})؟\n\nسيتم حفظ نسخة احتياطية من الحالة الحالية تلقائياً أولاً.`)) {
                    handleExecuteFullRestore();
                  }
                }}
                disabled={actionInProgress !== null}
                className="flex-1 sm:flex-initial bg-amber-600 hover:bg-amber-700 text-white font-black text-xs h-10 px-4 gap-1.5 shadow-md rounded-xl"
              >
                <RotateCcw className="w-4 h-4" />
                <span>{actionInProgress === "restore" ? "جاري الاستبدال..." : "🔄 استبدال شامل لقاعدة البيانات (Full Restore)"}</span>
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── MODAL 2: Factory Reset Confirmation Modal ── */}
      <Dialog open={showResetModal} onOpenChange={setShowResetModal}>
        <DialogContent className="max-w-md w-full dir-rtl rounded-3xl p-6 font-sans border-2 border-red-600">
          <DialogHeader className="text-right space-y-2 border-b pb-3">
            <div className="flex items-center gap-2 text-red-600 font-black text-base">
              <AlertOctagon className="w-6 h-6" />
              <span>تأكيد تصفير ومحو بيانات قاعدة البيانات</span>
            </div>
            <DialogDescription className="text-xs text-red-700 font-bold leading-relaxed bg-red-50 p-3 rounded-2xl border border-red-200">
              ⚠️ تحذير شديد الخطورة: سيتم حذف كافة السجلات والمسافرين والعملاء والفواتير والسندات والقيود والعمليات بشكل نهائي. سيتم إنشاء نسخة احتياطية أمان تلقائياً قبل التصفير في مجلد النسخ.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleExecuteFactoryReset} className="space-y-4 pt-2">
            <div className="space-y-1.5 text-right">
              <label className="block text-xs font-black text-slate-800">
                للمتابعة وتأكيد العملية، يرجى كتابة كلمة <span className="text-red-600 font-black underline">تصفير</span> أدناه:
              </label>
              <Input
                type="text"
                value={resetConfirmText}
                onChange={(e) => setResetConfirmText(e.target.value)}
                placeholder='اكتب: تصفير'
                className="text-center font-black text-sm h-10 border-red-300 focus:border-red-600 bg-white"
              />
            </div>

            <DialogFooter className="pt-3 border-t flex items-center justify-between gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setShowResetModal(false)}
                className="text-xs font-bold"
              >
                تراجع وإلغاء
              </Button>
              <Button
                type="submit"
                disabled={resetConfirmText.trim() !== "تصفير" || isResetting}
                className="bg-red-600 hover:bg-red-700 text-white font-black text-xs h-10 px-5 gap-1.5 shadow-lg rounded-xl"
              >
                <Trash2 className="w-4 h-4" />
                <span>{isResetting ? "جاري التصفير..." : "تأكيد محو وتصفير البيانات"}</span>
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* ── MODAL 3: Host Computer Folder Browser (Web Browser Mode) ── */}
      <Dialog open={showFolderBrowserModal} onOpenChange={setShowFolderBrowserModal}>
        <DialogContent className="max-w-xl w-full dir-rtl rounded-3xl p-6 font-sans border-2 border-indigo-400">
          <DialogHeader className="text-right space-y-1.5 border-b pb-3">
            <DialogTitle className="text-base font-black text-slate-900 flex items-center gap-2">
              <FolderOpen className="w-5 h-5 text-indigo-600" />
              <span>اختيار مجلد حفظ النسخ الاحتياطية على الكمبيوتر</span>
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-600">
              تصفح المجلدات المتوفرة على الجهاز واختر المجلد المطلوب ثم اضغط على اعتماد هذا المجلد.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-1">
            {/* Quick Access Paths */}
            {folderBrowserQuickPaths.length > 0 && (
              <div className="flex items-center gap-1.5 flex-wrap">
                {folderBrowserQuickPaths.map((q) => (
                  <Button
                    key={q.path}
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => loadServerFolders(q.path)}
                    className="h-7 px-2.5 text-[11px] font-bold rounded-lg bg-slate-50 hover:bg-indigo-50 border-slate-200"
                  >
                    {q.label}
                  </Button>
                ))}
              </div>
            )}

            {/* Current Path & Up Button */}
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!folderBrowserParentPath || folderBrowserLoading}
                onClick={() => folderBrowserParentPath && loadServerFolders(folderBrowserParentPath)}
                className="h-9 px-3 text-xs font-bold rounded-xl gap-1 shrink-0"
              >
                <ArrowUp className="w-3.5 h-3.5" />
                <span>للأعلى</span>
              </Button>
              <Input
                value={folderBrowserCurrentPath}
                readOnly
                dir="ltr"
                className="h-9 font-mono text-xs bg-slate-50 font-bold text-slate-800 rounded-xl"
              />
            </div>

            {/* Subfolders List */}
            <div className="border rounded-2xl bg-white max-h-64 overflow-y-auto divide-y divide-slate-100">
              {folderBrowserLoading ? (
                <div className="py-10 text-center text-xs text-slate-500 font-bold flex items-center justify-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin text-indigo-600" />
                  <span>جاري قراءة المجلدات...</span>
                </div>
              ) : folderBrowserFolders.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-400 font-bold">
                  لا توجد مجلدات فرعية داخل هذا المسار
                </div>
              ) : (
                folderBrowserFolders.map((f) => (
                  <button
                    key={f.path}
                    type="button"
                    onClick={() => loadServerFolders(f.path)}
                    className="w-full px-3.5 py-2.5 flex items-center justify-between text-right hover:bg-indigo-50/70 transition-colors text-xs font-bold text-slate-800"
                  >
                    <span className="flex items-center gap-2 truncate" dir="ltr">
                      <Folder className="w-4 h-4 text-amber-500 shrink-0" />
                      <span className="truncate">{f.name}</span>
                    </span>
                    <span className="text-[10px] text-indigo-600 font-bold shrink-0">فتح</span>
                  </button>
                ))
              )}
            </div>
          </div>

          <DialogFooter className="pt-3 border-t flex items-center justify-between gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setShowFolderBrowserModal(false)}
              className="text-xs font-bold rounded-xl"
            >
              إلغاء
            </Button>
            <Button
              type="button"
              onClick={() => {
                if (folderBrowserCurrentPath) {
                  setCustomPath(folderBrowserCurrentPath);
                  toast({
                    title: "تم تحديد المجلد",
                    description: `${folderBrowserCurrentPath} — اضغط على "حفظ وضبط المحرك" لتطبيق المسار.`
                  });
                }
                setShowFolderBrowserModal(false);
              }}
              className="bg-indigo-600 hover:bg-indigo-700 text-white font-black text-xs h-9 px-4 rounded-xl gap-1.5"
            >
              <Check className="w-4 h-4" />
              <span>اعتماد هذا المجلد</span>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AdminLayout>
  );
}
