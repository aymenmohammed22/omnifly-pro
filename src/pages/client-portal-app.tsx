import React, { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { AppIcon } from "@/components/AppLogo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import {
  clearLanClientConfig,
  getLastConnectedAt,
  getOrCreateClientFingerprint,
  getStoredLanClientConfig,
  markLastConnectedAt,
  saveLanClientConfig,
  type LanConnectionState,
} from "@/lib/lan-client";
import { useAuth } from "@/components/auth-provider";
import { isFullAdminUser, hasUserPermission } from "@/lib/permissions";
import {
  Server,
  Wifi,
  WifiOff,
  RefreshCw,
  CheckCircle2,
  Clock,
  ShieldAlert,
  Wrench,
  Laptop,
  LogIn,
  Settings,
  Database,
  ShieldCheck,
} from "lucide-react";

const CONNECTION_STATE_LABELS: Record<LanConnectionState, { title: string; color: string; desc: string }> = {
  connected: {
    title: "متصل ومربوط بالخادم الرئيسي",
    color: "bg-emerald-500 text-slate-950",
    desc: "تم التحقق من اعتماد الجهاز والاتصال بقاعدة البيانات المركزية بنجاح.",
  },
  connecting: {
    title: "جاري الاتصال واكتشاف الخادم...",
    color: "bg-blue-500 text-white",
    desc: "يتم فحص التوافر والاتصال بالخادم الرئيسي عبر الشبكة المحلية.",
  },
  server_offline: {
    title: "الخادم الرئيسي متوقف عن التشغيل",
    color: "bg-red-600 text-white",
    desc: "تعذر الاتصال بخادم OmniFly Pro. يرجى التأكد من تشغيل الجهاز الرئيسي ومن اتصالك بنفس الشبكة المحلية.",
  },
  network_unavailable: {
    title: "الشبكة المحلية غير متوفرة",
    color: "bg-orange-600 text-white",
    desc: "تحقق من كابل الشبكة أو اتصال الواي فاي بالشبكة الداخلية للمؤسسة.",
  },
  authentication_required: {
    title: "مطلوب تسجيل دخول المستخدم",
    color: "bg-indigo-600 text-white",
    desc: "الجهاز معتمد وجاهز — أدخل بيانات الموظف لفتح واجهة OmniFly Pro.",
  },
  device_not_approved: {
    title: "الجهاز بانتظار موافقة المدير / معطل",
    color: "bg-amber-500 text-slate-950",
    desc: "تم إرسال طلب الانضمام بنجاح. يرجى التواصل مع مدير النظام لاعتماد هذا الجهاز من لوحة إدارة الأجهزة.",
  },
  device_revoked: {
    title: "تم إلغاء اعتماد هذا الجهاز",
    color: "bg-rose-700 text-white",
    desc: "تم إلغاء ترخيص ارتباط هذا الجهاز بالخادم الرئيسي من قِبل المدير.",
  },
  connection_lost: {
    title: "فقدان الاتصال المؤقت بالخادم",
    color: "bg-amber-600 text-white",
    desc: "انقطع الاتصال لحظياً بالخادم الرئيسي وتعمل محاولة إعادة الاتصال التلقائي.",
  },
  server_maintenance: {
    title: "الخادم الرئيسي في وضع الصيانة",
    color: "bg-yellow-500 text-slate-950",
    desc: "يجري حالياً تنفيذ صيانة أو نسخ احتياطي على الجهاز الرئيسي.",
  },
};

export default function ClientPortalAppPage() {
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const { user } = useAuth();

  const existingCfg = getStoredLanClientConfig();
  const [serverUrlInput, setServerUrlInput] = useState<string>(
    existingCfg?.serverUrl || (typeof window !== "undefined" ? window.location.origin : "")
  );
  const [deviceNameInput, setDeviceNameInput] = useState<string>(
    existingCfg?.deviceName || `محطة عمل فرعية (${typeof navigator !== "undefined" ? navigator.platform : "Desktop"})`
  );
  const [autoReconnect, setAutoReconnect] = useState<boolean>(existingCfg?.autoReconnect !== false);
  const [deviceId, setDeviceId] = useState<string>(existingCfg?.deviceId || "");
  const [deviceSecret, setDeviceSecret] = useState<string>(existingCfg?.deviceSecret || "");
  const [lastConnectedAt, setLastConnectedAt] = useState<string>(() => getLastConnectedAt());
  const [allowUrlEdit, setAllowUrlEdit] = useState<boolean>(() => !existingCfg?.deviceId);
  const [discoveringServers, setDiscoveringServers] = useState(false);

  const [connState, setConnState] = useState<LanConnectionState>("connecting");
  const [serverInfo, setServerInfo] = useState<any>(null);
  const [pairingStatus, setPairingStatus] = useState<any>(null);
  const [submittingJoin, setSubmittingJoin] = useState(false);
  const [checking, setChecking] = useState(false);

  const canModifyServerUrl = !user || isFullAdminUser(user) || hasUserPermission(user, "perm_admin_settings");

  const normalizeBaseUrl = (raw: string) => {
    const clean = String(raw || "").trim().replace(/\/+$/, "");
    if (!clean && typeof window !== "undefined") return window.location.origin;
    if (!clean.startsWith("http://") && !clean.startsWith("https://")) return `http://${clean}`;
    return clean;
  };

  // Pick up query params (?server=...&deviceId=...) when opened from downloaded Client Launcher
  useEffect(() => {
    try {
      const qs = new URLSearchParams(window.location.search);
      const qsServer = qs.get("server");
      const qsDevId = qs.get("deviceId");
      if (qsServer) setServerUrlInput(qsServer);
      if (qsDevId) setDeviceId(qsDevId.toUpperCase());
    } catch {}
  }, []);

  const probeServerAndDevice = async (overrideBase?: string) => {
    const base = normalizeBaseUrl(overrideBase ?? serverUrlInput);
    setChecking(true);
    try {
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        setConnState("network_unavailable");
        return;
      }

      const infoRes = await fetch(`${base}/api/lan/server-info`);
      if (!infoRes.ok) {
        setConnState("server_offline");
        return;
      }
      const infoJson = await infoRes.json();
      setServerInfo(infoJson);
      const tsNow = markLastConnectedAt(true);
      setLastConnectedAt(tsNow);

      if (infoJson.maintenanceMode) {
        setConnState("server_maintenance");
        return;
      }

      const activeDevId = deviceId || existingCfg?.deviceId || "";
      if (!activeDevId) {
        setConnState("device_not_approved");
        return;
      }

      // Check pairing / approval status with client fingerprint binding
      const fp = getOrCreateClientFingerprint();
      const stRes = await fetch(
        `${base}/api/lan/devices/pairing-status?deviceId=${encodeURIComponent(activeDevId)}&fingerprint=${encodeURIComponent(fp)}`
      );
      if (!stRes.ok) {
        setConnState("device_not_approved");
        return;
      }
      const stJson = await stRes.json();
      setPairingStatus(stJson);

      // Automatically complete one-time pairing token exchange when manager approved!
      if (stJson.status === "approved" && stJson.canCompletePairing && stJson.pairingToken) {
        const pairRes = await fetch(`${base}/api/lan/devices/verify-pair`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            device_id: activeDevId,
            pairing_token: stJson.pairingToken,
            device_fingerprint: fp,
          }),
        });
        const pairJson = await pairRes.json().catch(() => ({}));
        if (pairRes.ok && pairJson.deviceSecret) {
          setDeviceSecret(pairJson.deviceSecret);
          const pairedTs = markLastConnectedAt(true);
          setLastConnectedAt(pairedTs);
          saveLanClientConfig({
            mode: "client",
            serverUrl: base,
            serverName: infoJson.serverName,
            serverUuid: infoJson.serverUuid,
            deviceId: activeDevId,
            deviceSecret: pairJson.deviceSecret,
            deviceName: pairJson.deviceName || deviceNameInput,
            autoReconnect,
            lastKnownStatus: "approved",
            pairedAt: pairedTs,
            lastConnectedAt: pairedTs,
          });
          setConnState("connected");
          toast({
            title: "تم ربط الجهاز بالخادم الرئيسي بنجاح ✅",
            description: "الرمز المؤقت أُلغي تلقائياً وأصبح هذا الجهاز معتمداً للدخول.",
          });
          return;
        }
      }

      if (stJson.status === "approved" && (deviceSecret || existingCfg?.deviceSecret)) {
        setConnState("connected");
      } else if (stJson.status === "revoked") {
        setConnState("device_revoked");
      } else if (stJson.status === "disabled" || stJson.status === "pending" || stJson.status === "rejected") {
        setConnState("device_not_approved");
      } else {
        setConnState("authentication_required");
      }
    } catch {
      setConnState("server_offline");
    } finally {
      setChecking(false);
    }
  };

  useEffect(() => {
    void probeServerAndDevice();
    const timer = setInterval(() => {
      if (autoReconnect) {
        void probeServerAndDevice();
      }
    }, 8000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deviceId, autoReconnect]);

  const handleRequestJoin = async () => {
    const base = normalizeBaseUrl(serverUrlInput);
    setSubmittingJoin(true);
    try {
      const res = await fetch(`${base}/api/lan/devices/join-request`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          device_fingerprint: getOrCreateClientFingerprint(),
          device_name: deviceNameInput.trim() || "جهاز عميل جديد",
          hostname: deviceNameInput.trim() || "OmniFly-Workstation",
          os_platform: typeof navigator !== "undefined" ? navigator.platform : "Desktop",
          client_version: "2.0.0-LAN",
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || "تعذر إرسال طلب الانضمام");
      }
      setDeviceId(data.deviceId);
      saveLanClientConfig({
        mode: "client",
        serverUrl: base,
        serverName: serverInfo?.serverName,
        serverUuid: serverInfo?.serverUuid,
        deviceId: data.deviceId,
        deviceName: deviceNameInput.trim(),
        autoReconnect,
        lastKnownStatus: data.status,
      });
      toast({
        title: "تم إرسال طلب الانضمام ✅",
        description: data.message,
      });
      await probeServerAndDevice(base);
    } catch (err: any) {
      toast({ variant: "destructive", title: "خطأ", description: err.message });
    } finally {
      setSubmittingJoin(false);
    }
  };

  const stateMeta = CONNECTION_STATE_LABELS[connState];

  return (
    <div
      className="min-h-screen w-full bg-gradient-to-br from-slate-950 via-blue-950 to-slate-900 flex flex-col items-center justify-center p-4 font-sans"
      dir="rtl"
    >
      <div className="max-w-2xl w-full bg-white rounded-3xl shadow-2xl border border-slate-200 overflow-hidden">
        {/* Top Client Brand Header */}
        <div className="bg-gradient-to-l from-slate-900 via-blue-900 to-slate-900 text-white p-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="w-12 h-12 rounded-2xl bg-white p-1.5 shadow-lg shrink-0">
              <AppIcon className="w-full h-full object-contain" />
            </div>
            <div>
              <h1 className="text-lg sm:text-xl font-black">OmniFly Pro Client</h1>
              <p className="text-xs text-blue-200 font-bold">
                تطبيق الطرفية الخفيف — اتصال مركزي بالخادم الرئيسي عبر الشبكة المحلية
              </p>
            </div>
          </div>
          <Badge className={`${stateMeta.color} font-black px-3 py-1 text-[11px]`}>
            {stateMeta.title}
          </Badge>
        </div>

        <Tabs defaultValue="status" className="p-6 space-y-5">
          <TabsList className="grid grid-cols-2 w-full bg-slate-100 p-1 rounded-xl">
            <TabsTrigger value="status" className="text-xs font-black rounded-lg">
              حالة الاتصال بالخادم الرئيسي
            </TabsTrigger>
            <TabsTrigger value="settings" className="text-xs font-black rounded-lg">
              إعدادات الاتصال والشبكة
            </TabsTrigger>
          </TabsList>

          {/* TAB 1: CONNECTION STATUS & JOIN PROMPT */}
          <TabsContent value="status" className="space-y-4">
            {/* Offline Fallback Card */}
            {(connState === "server_offline" || connState === "network_unavailable") && (
              <div className="p-5 rounded-2xl bg-red-50 border-2 border-red-300 space-y-3 text-right">
                <div className="flex items-start gap-3">
                  <div className="w-11 h-11 rounded-xl bg-red-600 text-white flex items-center justify-center shrink-0">
                    <WifiOff className="w-6 h-6" />
                  </div>
                  <div className="space-y-1">
                    <h3 className="text-sm font-black text-red-950">{stateMeta.title}</h3>
                    <p className="text-xs text-red-900 leading-relaxed font-medium">
                      تعذر الاتصال بخادم OmniFly Pro. يرجى التأكد من تشغيل الجهاز الرئيسي ومن اتصالك بنفس الشبكة المحلية، ثم حاول مرة أخرى.
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2 pt-1">
                  <Button
                    onClick={() => probeServerAndDevice()}
                    disabled={checking}
                    className="bg-red-700 hover:bg-red-800 text-white font-black text-xs gap-1.5"
                  >
                    <RefreshCw className={`w-4 h-4 ${checking ? "animate-spin" : ""}`} />
                    <span>إعادة المحاولة الآن</span>
                  </Button>
                </div>
              </div>
            )}

            {/* Main Server Summary */}
            {serverInfo && (
              <Card className="border-blue-200 bg-blue-50/40">
                <CardContent className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                  <div className="flex items-center gap-2">
                    <Server className="w-4 h-4 text-blue-700 shrink-0" />
                    <div>
                      <div className="text-slate-500">الخادم الرئيسي المكتشف</div>
                      <div className="font-black text-slate-900">{serverInfo.serverName}</div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Wifi className="w-4 h-4 text-emerald-700 shrink-0" />
                    <div>
                      <div className="text-slate-500">عنوان الشبكة والمنفذ</div>
                      <div className="font-mono font-bold text-slate-900" dir="ltr">
                        {serverInfo.localIp}:{serverInfo.listenPort}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Database className="w-4 h-4 text-indigo-700 shrink-0" />
                    <div>
                      <div className="text-slate-500">قاعدة البيانات</div>
                      <div className="font-bold text-indigo-900">مركزية على الرئيسي فقط</div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Clock className="w-4 h-4 text-amber-700 shrink-0" />
                    <div>
                      <div className="text-slate-500">آخر اتصال ناجح</div>
                      <div className="font-bold text-slate-900">
                        {lastConnectedAt ? new Date(lastConnectedAt).toLocaleString("ar-SA") : "الآن"}
                      </div>
                    </div>
                  </div>
                </CardContent>
              </Card>
            )}

            {/* Discovery & Join Prompt */}
            {connState !== "server_offline" && connState !== "network_unavailable" && !deviceId && serverInfo && (
              <div className="p-5 rounded-2xl bg-indigo-50 border-2 border-indigo-300 space-y-4">
                <div className="flex items-start gap-3">
                  <div className="w-11 h-11 rounded-xl bg-indigo-600 text-white flex items-center justify-center shrink-0">
                    <Laptop className="w-6 h-6" />
                  </div>
                  <div className="space-y-1">
                    <h3 className="text-sm font-black text-indigo-950">
                      تم اكتشاف خادم OmniFly Pro على الشبكة المحلية
                    </h3>
                    <p className="text-xs text-indigo-900 font-medium leading-relaxed">
                      هل ترغب في طلب الانضمام إلى النظام؟ لن يتم تثبيت أو حفظ قاعدة بيانات على هذا الجهاز، وسيتم الربط بعد موافقة مدير النظام.
                    </p>
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs font-bold text-slate-800">اسم هذا الجهاز الفرعي</Label>
                  <Input
                    value={deviceNameInput}
                    onChange={(e) => setDeviceNameInput(e.target.value)}
                    placeholder="مثال: جهاز الكاشير / موظف الحجوزات 1"
                    className="bg-white"
                  />
                </div>
                <Button
                  onClick={handleRequestJoin}
                  disabled={submittingJoin}
                  className="w-full bg-indigo-700 hover:bg-indigo-800 text-white font-black text-sm h-11 gap-2"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>{submittingJoin ? "جاري إرسال طلب الانضمام..." : "طلب الانضمام والربط بالخادم الرئيسي"}</span>
                </Button>
              </div>
            )}

            {/* Pending / Waiting for Approval */}
            {deviceId && (connState === "device_not_approved" || connState === "device_revoked") && (
              <div className="p-5 rounded-2xl bg-amber-50 border-2 border-amber-300 space-y-3">
                <div className="flex items-start gap-3">
                  <div className="w-11 h-11 rounded-xl bg-amber-500 text-slate-950 flex items-center justify-center shrink-0">
                    {connState === "device_revoked" ? <ShieldAlert className="w-6 h-6" /> : <Clock className="w-6 h-6 animate-pulse" />}
                  </div>
                  <div className="space-y-1">
                    <h3 className="text-sm font-black text-amber-950">{stateMeta.title}</h3>
                    <p className="text-xs text-amber-900 font-medium leading-relaxed">{stateMeta.desc}</p>
                    <p className="text-[11px] font-mono font-bold text-slate-700 pt-1">
                      معرف الجهاز المسجل: {deviceId} • الحالة الحالية: {pairingStatus?.status || "pending"}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 pt-1">
                  <Button
                    size="sm"
                    onClick={() => probeServerAndDevice()}
                    disabled={checking}
                    className="bg-amber-600 hover:bg-amber-700 text-white font-black text-xs gap-1.5"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${checking ? "animate-spin" : ""}`} />
                    <span>التحقق من موافقة المدير</span>
                  </Button>
                  {connState === "device_revoked" && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={handleRequestJoin}
                      className="text-xs font-bold"
                    >
                      إعادة إرسال طلب انضمام
                    </Button>
                  )}
                </div>
              </div>
            )}

            {/* Connected & Ready */}
            {(connState === "connected" || connState === "authentication_required") && (
              <div className="p-5 rounded-2xl bg-emerald-50 border-2 border-emerald-400 space-y-4">
                <div className="flex items-start gap-3">
                  <div className="w-11 h-11 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
                    <ShieldCheck className="w-6 h-6" />
                  </div>
                  <div>
                    <h3 className="text-sm font-black text-emerald-950">الجهاز معتمد ومتصل بالخادم الرئيسي ✅</h3>
                    <p className="text-xs text-emerald-900 font-medium mt-0.5">
                      معرف الجهاز: <span className="font-mono font-black">{deviceId}</span> — كافة البيانات محمية وتُحفظ مباشرة على الجهاز الرئيسي.
                    </p>
                  </div>
                </div>

                <Button
                  onClick={() => setLocation("/login")}
                  className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-black text-sm h-11 gap-2 shadow-lg"
                >
                  <LogIn className="w-4 h-4" />
                  <span>فتح نظام OmniFly Pro وتسجيل الدخول بحساب الموظف</span>
                </Button>
              </div>
            )}

            {connState === "server_maintenance" && (
              <div className="p-5 rounded-2xl bg-yellow-50 border-2 border-yellow-300 flex items-center gap-3">
                <Wrench className="w-6 h-6 text-yellow-700 shrink-0" />
                <div className="text-xs">
                  <div className="font-black text-yellow-950">الخادم الرئيسي في وضع الصيانة حالياً</div>
                  <div className="text-yellow-800 mt-0.5">{stateMeta.desc}</div>
                </div>
              </div>
            )}
          </TabsContent>

          {/* TAB 2: CONNECTION SETTINGS */}
          <TabsContent value="settings" className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-sm font-black flex items-center gap-2">
                  <Settings className="w-4 h-4 text-blue-600" />
                  <span>إعدادات عنوان الخادم الرئيسي والاتصال</span>
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <Label className="text-xs font-bold">عنوان الخادم الرئيسي (Main Server URL)</Label>
                    <div className="flex items-center gap-2">
                      {typeof window !== "undefined" && (window as any).electronAPI?.discoverLanServers && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={discoveringServers || !canModifyServerUrl}
                          onClick={async () => {
                            setDiscoveringServers(true);
                            try {
                              const found = await (window as any).electronAPI.discoverLanServers();
                              if (Array.isArray(found) && found.length > 0) {
                                const srv = found[0];
                                const url = `http://${srv.ip || srv.remoteAddress}:${srv.port || 3000}`;
                                setAllowUrlEdit(true);
                                setServerUrlInput(url);
                                toast({
                                  title: "تم اكتشاف الخادم الرئيسي تلقائياً",
                                  description: `${srv.serverName || "OmniFly Pro"} (${url})`,
                                });
                              } else {
                                toast({ variant: "destructive", title: "لم يتم العثور على خادم عبر البث التلقائي" });
                              }
                            } finally {
                              setDiscoveringServers(false);
                            }
                          }}
                          className="h-7 text-[11px] font-bold"
                        >
                          {discoveringServers ? "جاري البحث..." : "اكتشاف تلقائي LAN"}
                        </Button>
                      )}
                      {!allowUrlEdit && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={!canModifyServerUrl}
                          onClick={() => setAllowUrlEdit(true)}
                          className="h-7 text-[11px] font-bold"
                        >
                          تعديل العنوان
                        </Button>
                      )}
                    </div>
                  </div>
                  <Input
                    value={serverUrlInput}
                    disabled={!allowUrlEdit || !canModifyServerUrl}
                    onChange={(e) => setServerUrlInput(e.target.value)}
                    placeholder="http://192.168.1.10:3000"
                    dir="ltr"
                    className="font-mono text-left"
                  />
                  {!canModifyServerUrl && (
                    <p className="text-[11px] text-amber-700 font-bold">
                      تعديل عنوان الخادم الرئيسي مقصور على مدير النظام أو أصحاب صلاحية إعدادات النظام.
                    </p>
                  )}
                </div>

                <div className="flex items-center justify-between p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <div>
                    <div className="text-xs font-black text-slate-900">إعادة الاتصال التلقائي (Auto-Reconnect)</div>
                    <div className="text-[11px] text-slate-500">محاولة فحص عودة الخادم الرئيسي تلقائياً كل عدة ثوانٍ</div>
                  </div>
                  <Switch
                    checked={autoReconnect}
                    onCheckedChange={(v) => {
                      setAutoReconnect(v);
                      if (existingCfg) saveLanClientConfig({ ...existingCfg, autoReconnect: v });
                    }}
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={!canModifyServerUrl}
                    onClick={() => {
                      clearLanClientConfig();
                      setDeviceId("");
                      setDeviceSecret("");
                      setAllowUrlEdit(true);
                      toast({ title: "تم مسح إعدادات الربط المحلية لهذا الجهاز" });
                    }}
                    className="text-xs text-red-700 border-red-200 hover:bg-red-50 font-bold"
                  >
                    إعادة تعيين ربط هذا الجهاز
                  </Button>
                  <Button
                    type="button"
                    onClick={() => probeServerAndDevice()}
                    disabled={checking}
                    className="bg-blue-700 hover:bg-blue-800 text-white font-black text-xs gap-1.5"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${checking ? "animate-spin" : ""}`} />
                    <span>{deviceId ? "حفظ واختبار الاتصال بالخادم" : "اتصال بالخادم الرئيسي"}</span>
                  </Button>
                </div>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>

        <div className="bg-slate-50 border-t border-slate-200 px-6 py-3 flex items-center justify-between text-[11px] text-slate-500 font-medium">
          <span>بنية العميل الخفيف: قاعدة بيانات مركزية 100%</span>
          <span className="font-mono">OmniFly Pro LAN v2.0</span>
        </div>
      </div>
    </div>
  );
}
