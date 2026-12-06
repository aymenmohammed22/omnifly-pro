import React, { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "wouter";
import { AdminLayout } from "@/components/admin-layout";
import { fetchAuth } from "@/lib/api";
import { useToast } from "@/hooks/use-toast";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import {
  Laptop,
  Wifi,
  WifiOff,
  CheckCircle2,
  XCircle,
  Ban,
  ShieldAlert,
  RefreshCw,
  Search,
  Plus,
  Download,
  Eye,
  Edit3,
  Power,
  LogOut,
  Server,
  Clock,
  Activity,
  ShieldCheck,
  Terminal,
  Copy,
  Check,
  FileText,
} from "lucide-react";

export default function DeviceManagementPage() {
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [activeTab, setActiveTab] = useState("devices");
  const [searchTerm, setSearchTerm] = useState("");
  const [autoRefreshDiscovery, setAutoRefreshDiscovery] = useState(false);
  const [scanningLan, setScanningLan] = useState(false);

  // Modals State
  const [detailsDeviceId, setDetailsDeviceId] = useState<string | null>(null);
  const [renameTarget, setRenameTarget] = useState<{ deviceId: string; currentName: string } | null>(null);
  const [renameInput, setRenameInput] = useState("");
  const [manualModalOpen, setManualModalOpen] = useState(false);
  const [manualHost, setManualHost] = useState("");
  const [manualName, setManualName] = useState("");
  const [manualPort, setManualPort] = useState("34567");
  const [probingManual, setProbingManual] = useState(false);
  const [manualResult, setManualResult] = useState<any>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [logSeverityFilter, setLogSeverityFilter] = useState("all");

  // 1. Registered Devices Query
  const { data: devicesData, isLoading: loadingDevices, refetch: refetchDevices } = useQuery({
    queryKey: ["lan-devices"],
    queryFn: async () => {
      const r = await fetchAuth("/api/lan/devices");
      if (!r.ok) throw new Error("تعذر جلب قائمة الأجهزة");
      return r.json();
    },
    refetchInterval: 10000,
  });

  // 2. Discovered LAN Nodes Query
  const { data: discoveryData, isLoading: loadingDiscovery, refetch: refetchDiscovery } = useQuery({
    queryKey: ["lan-discovery-nodes"],
    queryFn: async () => {
      const r = await fetchAuth("/api/lan/discovery/scan?quick=1");
      if (!r.ok) throw new Error("تعذر مسح الشبكة المحلية");
      return r.json();
    },
    refetchInterval: autoRefreshDiscovery ? 15000 : false,
  });

  // 3. Server Settings / Client Portal Info
  const { data: serverSettings } = useQuery({
    queryKey: ["lan-server-settings"],
    queryFn: async () => {
      const r = await fetchAuth("/api/lan/server-settings");
      if (!r.ok) return null;
      return r.json();
    },
  });

  // 4. Device Logs Query
  const { data: logsData, refetch: refetchLogs } = useQuery({
    queryKey: ["lan-logs", logSeverityFilter],
    queryFn: async () => {
      const r = await fetchAuth(`/api/lan/logs?severity=${encodeURIComponent(logSeverityFilter)}`);
      if (!r.ok) return [];
      return r.json();
    },
    refetchInterval: 15000,
  });

  // 5. Device Details Modal Query
  const { data: deviceDetails, isLoading: loadingDetails } = useQuery({
    queryKey: ["lan-device-details", detailsDeviceId],
    enabled: Boolean(detailsDeviceId),
    queryFn: async () => {
      const r = await fetchAuth(`/api/lan/devices/${encodeURIComponent(detailsDeviceId!)}/details`);
      if (!r.ok) throw new Error("تعذر تحميل تفاصيل الجهاز");
      return r.json();
    },
  });

  const stats = devicesData?.stats || {};
  const devices: any[] = devicesData?.devices || [];
  const pendingDevices = devices.filter((d) => d.status === "pending");
  const discoveredNodes: any[] = discoveryData?.nodes || [];

  const filteredDevices = devices.filter((d) => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return true;
    return (
      String(d.device_id || "").toLowerCase().includes(q) ||
      String(d.device_name || "").toLowerCase().includes(q) ||
      String(d.custom_name || "").toLowerCase().includes(q) ||
      String(d.ip_address || "").toLowerCase().includes(q) ||
      String(d.current_user_name || d.current_username || "").toLowerCase().includes(q) ||
      String(d.os_platform || "").toLowerCase().includes(q)
    );
  });

  const runFullScan = async () => {
    setScanningLan(true);
    try {
      const res = await fetchAuth("/api/lan/discovery/scan", { method: "POST" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "فشل فحص الشبكة");
      queryClient.setQueryData(["lan-discovery-nodes"], json);
      toast({
        title: "اكتمل فحص الشبكة المحلية ✅",
        description: `تم رصد ${json.nodes?.length || 0} جهاز / عقدة متصلة بالشبكة.`,
      });
    } catch (err: any) {
      toast({ variant: "destructive", title: "خطأ في الفحص", description: err.message });
    } finally {
      setScanningLan(false);
    }
  };

  const handleManualProbe = async (e: React.FormEvent) => {
    e.preventDefault();
    setProbingManual(true);
    setManualResult(null);
    try {
      const res = await fetchAuth("/api/lan/discovery/manual", {
        method: "POST",
        body: JSON.stringify({
          host_or_ip: manualHost.trim(),
          device_name: manualName.trim() || undefined,
          port: Number(manualPort || 34567),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "فشل الفحص اليدوي");
      setManualResult(json.probe);
      await refetchDiscovery();
    } catch (err: any) {
      toast({ variant: "destructive", title: "خطأ", description: err.message });
    } finally {
      setProbingManual(false);
    }
  };

  const handleSendJoinInviteFromDiscovery = async (node: { hostname?: string; ip_address: string; mac_address?: string; os_platform?: string; os_user?: string; client_version?: string }) => {
    try {
      const res = await fetch("/api/lan/devices/join-request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          device_fingerprint: node.mac_address || `${node.hostname || node.ip_address}|${node.ip_address}`,
          device_name: node.hostname || node.ip_address,
          hostname: node.hostname || node.ip_address,
          mac_address: node.mac_address || undefined,
          os_platform: node.os_platform || "Desktop",
          os_user: node.os_user || undefined,
          client_version: node.client_version || "2.0.0-LAN",
          notes: "تمت الإضافة عبر مكتشف الشبكة المحلية",
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "تعذر تسجيل الجهاز");
      toast({
        title: data.status === "approved" ? "تم تسجيل واعتماد الجهاز ✅" : "تم تسجيل طلب الربط ✅",
        description: data.message,
      });
      await Promise.all([refetchDevices(), refetchDiscovery()]);
      setActiveTab("pending");
    } catch (err: any) {
      toast({ variant: "destructive", title: "خطأ", description: err.message });
    }
  };

  const runDeviceAction = async (
    deviceId: string,
    endpoint: string,
    successTitle: string,
    body?: any
  ) => {
    try {
      const res = await fetchAuth(`/api/lan/devices/${encodeURIComponent(deviceId)}/${endpoint}`, {
        method: endpoint === "rename" ? "PUT" : "POST",
        body: body ? JSON.stringify(body) : undefined,
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || "فشل تنفيذ العملية");
      toast({
        title: successTitle,
        description: json.message || (json.pairingToken ? `رمز الاقتران المؤقت: ${json.pairingToken}` : undefined),
      });
      await refetchDevices();
      queryClient.invalidateQueries({ queryKey: ["lan-logs"] });
    } catch (err: any) {
      toast({ variant: "destructive", title: "خطأ", description: err.message });
    }
  };

  const copyText = (txt: string) => {
    navigator.clipboard.writeText(txt);
    setCopiedId(txt);
    toast({ title: "تم النسخ ✅", description: txt });
    setTimeout(() => setCopiedId(null), 2000);
  };

  const renderStatusBadge = (dev: any) => {
    if (dev.status === "pending") {
      return <Badge className="bg-amber-100 text-amber-900 border border-amber-300 font-black">بانتظار الموافقة</Badge>;
    }
    if (dev.status === "rejected") {
      return <Badge className="bg-red-100 text-red-900 border border-red-300 font-bold">مرفوض</Badge>;
    }
    if (dev.status === "disabled") {
      return <Badge className="bg-slate-200 text-slate-800 border border-slate-300 font-bold">معطل</Badge>;
    }
    if (dev.status === "revoked") {
      return <Badge className="bg-rose-900 text-white font-bold">ملغى الاعتماد</Badge>;
    }
    if (dev.connection_status === "online") {
      return (
        <Badge className="bg-emerald-100 text-emerald-900 border border-emerald-300 font-black gap-1">
          <span className="w-2 h-2 rounded-full bg-emerald-600 animate-pulse" />
          متصل الآن
        </Badge>
      );
    }
    return <Badge variant="outline" className="text-slate-600 font-bold">غير متصل</Badge>;
  };

  const rt = serverSettings?.runtime || {};
  const primaryLanUrl = `http://${rt.primaryIp || window.location.hostname}:${rt.port || window.location.port || 3000}`;

  return (
    <AdminLayout>
      <div className="max-w-7xl mx-auto space-y-6" dir="rtl">
        {/* Top Banner */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-gradient-to-l from-slate-900 via-indigo-950 to-slate-900 text-white p-6 rounded-3xl shadow-xl border border-indigo-800/40">
          <div className="flex items-start gap-4">
            <div className="w-14 h-14 rounded-2xl bg-indigo-500/20 border border-indigo-400/40 flex items-center justify-center shrink-0">
              <Laptop className="w-7 h-7 text-indigo-300" />
            </div>
            <div>
              <h1 className="text-xl md:text-2xl font-black">إدارة الأجهزة المتصلة واكتشاف الشبكة (LAN Hub)</h1>
              <p className="text-xs md:text-sm text-indigo-100/90 mt-1 font-medium">
                مراقبة الأجهزة الفرعية، فحص الشبكة المحلية، الموافقة على طلبات الانضمام، توزيع تطبيق العميل، والتحكم الفوري بالجلسات
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              onClick={runFullScan}
              disabled={scanningLan}
              className="bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs gap-1.5"
            >
              <Wifi className={`w-4 h-4 ${scanningLan ? "animate-ping" : ""}`} />
              <span>{scanningLan ? "جاري مسح الشبكة..." : "مسح الشبكة الآن"}</span>
            </Button>
            <Button
              variant="outline"
              onClick={() => setManualModalOpen(true)}
              className="bg-white/10 hover:bg-white/20 border-white/25 text-white text-xs font-bold gap-1.5"
            >
              <Plus className="w-4 h-4" />
              <span>إضافة جهاز يدوياً</span>
            </Button>
            <Link href="/main-server-settings">
              <Button className="bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold gap-1.5">
                <Server className="w-4 h-4" />
                <span>إعدادات الرئيسي</span>
              </Button>
            </Link>
          </div>
        </div>

        {/* 6 KPI Stat Cards */}
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
          <Card className="border-slate-200">
            <CardContent className="p-4">
              <div className="text-[11px] font-bold text-slate-500">الأجهزة المسجلة</div>
              <div className="text-2xl font-black text-slate-900 mt-1">{stats.totalRegistered ?? 0}</div>
            </CardContent>
          </Card>
          <Card className="border-emerald-200 bg-emerald-50/40">
            <CardContent className="p-4">
              <div className="text-[11px] font-bold text-emerald-700">متصلة الآن</div>
              <div className="text-2xl font-black text-emerald-700 mt-1">{stats.onlineNow ?? 0}</div>
            </CardContent>
          </Card>
          <Card className="border-slate-200">
            <CardContent className="p-4">
              <div className="text-[11px] font-bold text-slate-500">غير متصلة</div>
              <div className="text-2xl font-black text-slate-600 mt-1">{stats.offlineCount ?? 0}</div>
            </CardContent>
          </Card>
          <Card className="border-amber-200 bg-amber-50/50">
            <CardContent className="p-4">
              <div className="text-[11px] font-bold text-amber-800">بانتظار الموافقة</div>
              <div className="text-2xl font-black text-amber-700 mt-1">{stats.pendingApproval ?? 0}</div>
            </CardContent>
          </Card>
          <Card className="border-rose-200 bg-rose-50/40">
            <CardContent className="p-4">
              <div className="text-[11px] font-bold text-rose-700">معطلة / ملغاة</div>
              <div className="text-2xl font-black text-rose-700 mt-1">{stats.disabledCount ?? 0}</div>
            </CardContent>
          </Card>
          <Card className="border-blue-200 bg-blue-50/40">
            <CardContent className="p-4">
              <div className="text-[11px] font-bold text-blue-700">جلسات المستخدمين</div>
              <div className="text-2xl font-black text-blue-700 mt-1">{stats.activeSessions ?? 0}</div>
            </CardContent>
          </Card>
        </div>

        {/* Main Workspace Tabs */}
        <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4">
          <TabsList className="flex flex-wrap h-auto gap-1 bg-slate-200/70 p-1.5 rounded-2xl">
            <TabsTrigger value="devices" className="text-xs font-black px-4 py-2 rounded-xl data-[state=active]:bg-white">
              الأجهزة المسجلة ({devices.length})
            </TabsTrigger>
            <TabsTrigger value="discovery" className="text-xs font-black px-4 py-2 rounded-xl data-[state=active]:bg-white">
              اكتشاف أجهزة الشبكة ({discoveredNodes.length})
            </TabsTrigger>
            <TabsTrigger value="pending" className="text-xs font-black px-4 py-2 rounded-xl data-[state=active]:bg-white">
              طلبات الانضمام ({pendingDevices.length})
            </TabsTrigger>
            <TabsTrigger value="client-dist" className="text-xs font-black px-4 py-2 rounded-xl data-[state=active]:bg-white">
              توزيع وتثبيت تطبيق العميل
            </TabsTrigger>
            <TabsTrigger value="logs" className="text-xs font-black px-4 py-2 rounded-xl data-[state=active]:bg-white">
              سجل العمليات والأمان
            </TabsTrigger>
          </TabsList>

          {/* TAB 1: REGISTERED DEVICES */}
          <TabsContent value="devices" className="space-y-4">
            <Card>
              <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <CardTitle className="text-base font-black">قائمة الأجهزة الفرعية المسجلة</CardTitle>
                  <CardDescription className="text-xs">
                    تحديث حي لحالة الاتصال والمستخدم الحالي — كافة الأجهزة تعمل على قاعدة البيانات المركزية الواحدة
                  </CardDescription>
                </div>
                <div className="flex items-center gap-2">
                  <div className="relative w-64">
                    <Search className="w-4 h-4 absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" />
                    <Input
                      value={searchTerm}
                      onChange={(e) => setSearchTerm(e.target.value)}
                      placeholder="بحث بالاسم أو IP أو المستخدم..."
                      className="pr-9 h-9 text-xs"
                    />
                  </div>
                  <Button variant="outline" size="sm" onClick={() => refetchDevices()} className="h-9 text-xs gap-1">
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>تحديث</span>
                  </Button>
                </div>
              </CardHeader>
              <CardContent className="overflow-x-auto">
                {loadingDevices ? (
                  <div className="py-10 text-center text-xs text-slate-500">جاري تحميل بيانات الأجهزة...</div>
                ) : filteredDevices.length === 0 ? (
                  <div className="py-10 text-center text-xs text-slate-500 space-y-2">
                    <p className="font-bold">لا توجد أجهزة فرعية مسجلة حالياً.</p>
                    <p>افتح بوابة العميل من أي جهاز على الشبكة أو استخدم تبويب "اكتشاف أجهزة الشبكة".</p>
                  </div>
                ) : (
                  <table className="w-full text-xs text-right border-collapse">
                    <thead>
                      <tr className="bg-slate-100 border-b border-slate-200 text-slate-700 font-black">
                        <th className="p-3">اسم الجهاز</th>
                        <th className="p-3">المعرف</th>
                        <th className="p-3">IP / MAC</th>
                        <th className="p-3">النظام والإصدار</th>
                        <th className="p-3">الحالة</th>
                        <th className="p-3">المستخدم الحالي</th>
                        <th className="p-3">آخر نشاط</th>
                        <th className="p-3 text-center">إجراءات الإدارة</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredDevices.map((dev) => (
                        <tr key={dev.device_id} className="hover:bg-slate-50/70">
                          <td className="p-3">
                            <div className="font-black text-slate-900">{dev.custom_name || dev.device_name}</div>
                            {dev.custom_name && (
                              <div className="text-[10px] text-slate-500">{dev.device_name}</div>
                            )}
                          </td>
                          <td className="p-3 font-mono font-bold text-indigo-700">{dev.device_id}</td>
                          <td className="p-3 font-mono text-[11px]" dir="ltr">
                            <div>{dev.ip_address || dev.last_ip || "-"}</div>
                            {dev.mac_address && <div className="text-[10px] text-slate-400">{dev.mac_address}</div>}
                          </td>
                          <td className="p-3">
                            <div className="font-bold text-slate-700">{dev.os_platform || "Desktop"}</div>
                            <div className="text-[10px] text-slate-500 font-mono">v{dev.client_version || "2.0.0"}</div>
                          </td>
                          <td className="p-3">{renderStatusBadge(dev)}</td>
                          <td className="p-3">
                            {dev.current_user_name || dev.current_username ? (
                              <span className="font-bold text-blue-700">
                                {dev.current_user_name || dev.current_username}
                              </span>
                            ) : (
                              <span className="text-slate-400">بدون جلسة</span>
                            )}
                          </td>
                          <td className="p-3 font-mono text-[10px] text-slate-500">
                            {dev.last_seen_at || dev.registered_at || "-"}
                          </td>
                          <td className="p-3">
                            <div className="flex flex-wrap items-center justify-center gap-1">
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => setDetailsDeviceId(dev.device_id)}
                                className="h-7 px-2 text-[11px]"
                                title="عرض التفاصيل"
                              >
                                <Eye className="w-3.5 h-3.5" />
                              </Button>

                              {dev.status === "pending" && (
                                <>
                                  <Button
                                    size="sm"
                                    onClick={() => runDeviceAction(dev.device_id, "approve", "تمت الموافقة على الجهاز ✅")}
                                    className="h-7 px-2 text-[11px] bg-emerald-600 hover:bg-emerald-700 text-white font-bold gap-1"
                                  >
                                    <CheckCircle2 className="w-3.5 h-3.5" />
                                    <span>موافقة</span>
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="destructive"
                                    onClick={() => runDeviceAction(dev.device_id, "reject", "تم رفض الجهاز")}
                                    className="h-7 px-2 text-[11px] gap-1"
                                  >
                                    <XCircle className="w-3.5 h-3.5" />
                                    <span>رفض</span>
                                  </Button>
                                </>
                              )}

                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => {
                                  setRenameTarget({ deviceId: dev.device_id, currentName: dev.custom_name || dev.device_name });
                                  setRenameInput(dev.custom_name || dev.device_name);
                                }}
                                className="h-7 px-2 text-[11px]"
                                title="تعديل الاسم / الوصف"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </Button>

                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => runDeviceAction(dev.device_id, "ping", "اكتمل فحص الاتصال بالشبكة")}
                                className="h-7 px-2 text-[11px]"
                                title="إعادة فحص الاتصال"
                              >
                                <Activity className="w-3.5 h-3.5" />
                              </Button>

                              {dev.status === "approved" && (
                                <>
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() => runDeviceAction(dev.device_id, "terminate-session", "تم إنهاء جلسة المستخدم عن بُعد")}
                                    className="h-7 px-2 text-[11px] text-amber-700 border-amber-300 hover:bg-amber-50"
                                    title="إنهاء جلسة المستخدم"
                                  >
                                    <LogOut className="w-3.5 h-3.5" />
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() => runDeviceAction(dev.device_id, "disable", "تم تعطيل الجهاز")}
                                    className="h-7 px-2 text-[11px] text-slate-700"
                                    title="تعطيل الجهاز"
                                  >
                                    <Power className="w-3.5 h-3.5" />
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="destructive"
                                    onClick={() => runDeviceAction(dev.device_id, "revoke", "تم إلغاء اعتماد الجهاز")}
                                    className="h-7 px-2 text-[11px]"
                                    title="إلغاء اعتماد الجهاز"
                                  >
                                    <Ban className="w-3.5 h-3.5" />
                                  </Button>
                                </>
                              )}

                              {(dev.status === "disabled" || dev.status === "revoked" || dev.status === "rejected") && (
                                <Button
                                  size="sm"
                                  onClick={() => runDeviceAction(dev.device_id, "enable", "تمت إعادة تفعيل الجهاز ✅")}
                                  className="h-7 px-2 text-[11px] bg-blue-600 hover:bg-blue-700 text-white font-bold gap-1"
                                >
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                  <span>تفعيل</span>
                                </Button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          {/* TAB 2: NETWORK DEVICE DISCOVERY */}
          <TabsContent value="discovery" className="space-y-4">
            <Card>
              <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <CardTitle className="text-base font-black flex items-center gap-2">
                    <Wifi className="w-5 h-5 text-emerald-600" />
                    <span>مكتشف أجهزة الشبكة المحلية (Network Device Discovery)</span>
                  </CardTitle>
                  <CardDescription className="text-xs">
                    فحص حقيقي للأجهزة المتصلة على شبكة LAN عبر ARP & UDP & TCP بدون أي اختراق أو وصول قسري
                  </CardDescription>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <div className="flex items-center gap-2 bg-slate-100 px-3 py-1.5 rounded-xl border border-slate-200">
                    <span className="text-xs font-bold text-slate-700">تحديث تلقائي كل 15ث</span>
                    <Switch checked={autoRefreshDiscovery} onCheckedChange={setAutoRefreshDiscovery} />
                  </div>
                  <Button
                    onClick={runFullScan}
                    disabled={scanningLan}
                    className="bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs gap-1.5"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${scanningLan ? "animate-spin" : ""}`} />
                    <span>إعادة الفحص الآن</span>
                  </Button>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 text-xs text-blue-900 font-medium flex items-center justify-between gap-2 flex-wrap">
                  <span>
                    ملاحظة فنية: قد تحجب بعض الجدران النارية أو الموجهات استجابة المسح التلقائي لبعض الأجهزة، يمكنك دائماً استخدام الإضافة اليدوية عبر IP أو اسم الجهاز.
                  </span>
                  <Button size="sm" variant="outline" onClick={() => setManualModalOpen(true)} className="bg-white text-xs font-bold">
                    إضافة جهاز يدوياً
                  </Button>
                </div>

                {loadingDiscovery ? (
                  <div className="py-10 text-center text-xs text-slate-500">جاري فحص الشبكة المحلية...</div>
                ) : discoveredNodes.length === 0 ? (
                  <div className="py-10 text-center text-xs text-slate-500">لم يتم رصد أجهزة إضافية حتى الآن. اضغط "إعادة الفحص الآن".</div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs text-right border-collapse">
                      <thead>
                        <tr className="bg-slate-100 border-b border-slate-200 text-slate-700 font-black">
                          <th className="p-3">اسم الجهاز</th>
                          <th className="p-3">عنوان IP</th>
                          <th className="p-3">MAC Address</th>
                          <th className="p-3">نظام التشغيل / المستخدم</th>
                          <th className="p-3">إصدار العميل</th>
                          <th className="p-3">الحالة</th>
                          <th className="p-3">الربط بالنظام</th>
                          <th className="p-3 text-center">إجراء</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {discoveredNodes.map((node) => (
                          <tr key={node.node_key} className="hover:bg-slate-50">
                            <td className="p-3 font-black text-slate-900">{node.hostname}</td>
                            <td className="p-3 font-mono text-slate-700" dir="ltr">{node.ip_address}</td>
                            <td className="p-3 font-mono text-[11px] text-slate-500" dir="ltr">{node.mac_address || "-"}</td>
                            <td className="p-3">
                              <div>{node.os_platform}</div>
                              {node.os_user && <div className="text-[10px] text-slate-500">{node.os_user}</div>}
                            </td>
                            <td className="p-3">
                              <Badge variant={node.has_client_app ? "default" : "outline"} className="text-[10px]">
                                {node.client_status || node.client_version}
                              </Badge>
                            </td>
                            <td className="p-3">
                              {node.status === "online" ? (
                                <Badge className="bg-emerald-100 text-emerald-900 font-bold">متاح</Badge>
                              ) : (
                                <Badge variant="outline" className="text-slate-500">غير مستجيب</Badge>
                              )}
                            </td>
                            <td className="p-3">
                              {node.is_registered ? (
                                <Badge className="bg-blue-100 text-blue-900 border border-blue-300 font-bold">
                                  مسجل ({node.registered_device_id})
                                </Badge>
                              ) : (
                                <Badge className="bg-amber-100 text-amber-900 border border-amber-300 font-bold">جهاز جديد</Badge>
                              )}
                            </td>
                            <td className="p-3 text-center">
                              {!node.is_registered ? (
                                <Button
                                  size="sm"
                                  onClick={() => handleSendJoinInviteFromDiscovery(node)}
                                  className="h-7 px-3 text-[11px] bg-indigo-600 hover:bg-indigo-700 text-white font-bold gap-1"
                                >
                                  <Plus className="w-3.5 h-3.5" />
                                  <span>تسجيل / طلب ربط</span>
                                </Button>
                              ) : (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => setDetailsDeviceId(node.registered_device_id)}
                                  className="h-7 px-2.5 text-[11px]"
                                >
                                  عرض الجهاز
                                </Button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          {/* TAB 3: PENDING APPROVAL QUEUE */}
          <TabsContent value="pending" className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-base font-black">طلبات الانضمام المعلقة بانتظار موافقة المدير</CardTitle>
                <CardDescription className="text-xs">
                  لا يُسمح لأي جهاز فرعي بالدخول إلى النظام أو شاشة تسجيل الدخول إلا بعد اعتماد المدير وإصدار رمز الاقتران الآمن
                </CardDescription>
              </CardHeader>
              <CardContent>
                {pendingDevices.length === 0 ? (
                  <div className="py-12 text-center text-xs text-slate-500 font-bold">
                    لا توجد طلبات انضمام معلقة حالياً ✅
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {pendingDevices.map((dev) => (
                      <div key={dev.device_id} className="p-4 rounded-2xl border-2 border-amber-300 bg-amber-50/40 space-y-3">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="text-sm font-black text-slate-900">{dev.device_name}</div>
                            <div className="text-[11px] text-slate-600 font-mono mt-0.5" dir="ltr">
                              {dev.device_id} • IP: {dev.ip_address} • {dev.os_platform}
                            </div>
                          </div>
                          <Badge className="bg-amber-500 text-slate-950 font-black">معلق</Badge>
                        </div>
                        <div className="flex items-center gap-2 pt-2 border-t border-amber-200/70">
                          <Button
                            size="sm"
                            onClick={() => runDeviceAction(dev.device_id, "approve", "تمت الموافقة وإصدار رمز الاقتران ✅")}
                            className="flex-1 bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs gap-1"
                          >
                            <CheckCircle2 className="w-4 h-4" />
                            <span>موافقة وإصدار رمز الربط</span>
                          </Button>
                          <Button
                            size="sm"
                            variant="destructive"
                            onClick={() => runDeviceAction(dev.device_id, "reject", "تم رفض طلب الانضمام")}
                            className="font-bold text-xs gap-1"
                          >
                            <XCircle className="w-4 h-4" />
                            <span>رفض</span>
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          {/* TAB 4: CLIENT APP DISTRIBUTION */}
          <TabsContent value="client-dist" className="space-y-4">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <Card className="border-blue-200">
                <CardHeader>
                  <CardTitle className="text-base font-black flex items-center gap-2">
                    <Download className="w-5 h-5 text-blue-600" />
                    <span>توزيع تطبيق العميل الخفيف (OmniFly Pro Client)</span>
                  </CardTitle>
                  <CardDescription className="text-xs">
                    تطبيق خفيف مخصص للأجهزة الفرعية فقط — لا يحتوي على قاعدة بيانات أو ملفات تشغيل النظام
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="p-4 rounded-2xl bg-slate-900 text-white space-y-2">
                    <div className="text-xs font-bold text-blue-300">رابط اتصال الأجهزة الفرعية بالخادم الرئيسي:</div>
                    <div className="flex items-center justify-between gap-2 bg-slate-950 p-2.5 rounded-xl border border-slate-800">
                      <span className="font-mono text-xs text-emerald-300 truncate" dir="ltr">
                        {primaryLanUrl}/client
                      </span>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => copyText(`${primaryLanUrl}/client`)}
                        className="h-7 text-xs text-white hover:bg-slate-800 gap-1 shrink-0"
                      >
                        {copiedId === `${primaryLanUrl}/client` ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>نسخ</span>
                      </Button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <a
                      href="/api/lan/client/download-package?format=bat"
                      className="flex flex-col items-center justify-center p-4 rounded-2xl border-2 border-blue-200 bg-blue-50/70 hover:bg-blue-100 transition-colors text-center gap-1.5"
                    >
                      <Download className="w-5 h-5 text-blue-700" />
                      <span className="text-xs font-black text-blue-950">مشغل Windows (.bat)</span>
                      <span className="text-[10px] text-blue-700">تثبيت / تشغيل بموافقة المستخدم</span>
                    </a>

                    <a
                      href="/api/lan/client/download-package?format=sh"
                      className="flex flex-col items-center justify-center p-4 rounded-2xl border-2 border-slate-200 bg-slate-50 hover:bg-slate-100 transition-colors text-center gap-1.5"
                    >
                      <Terminal className="w-5 h-5 text-slate-700" />
                      <span className="text-xs font-black text-slate-900">مشغل Linux/Mac (.sh)</span>
                      <span className="text-[10px] text-slate-600">تشغيل خفيف للشبكة</span>
                    </a>

                    <a
                      href="/api/lan/client/download-package?format=json&download=1"
                      className="flex flex-col items-center justify-center p-4 rounded-2xl border-2 border-indigo-200 bg-indigo-50/70 hover:bg-indigo-100 transition-colors text-center gap-1.5"
                    >
                      <FileText className="w-5 h-5 text-indigo-700" />
                      <span className="text-xs font-black text-indigo-950">ملف الإعداد (.json)</span>
                      <span className="text-[10px] text-indigo-700">إعدادات Electron Client</span>
                    </a>
                  </div>
                </CardContent>
              </Card>

              <Card className="border-emerald-200 bg-emerald-50/40">
                <CardHeader>
                  <CardTitle className="text-base font-black flex items-center gap-2 text-emerald-950">
                    <ShieldCheck className="w-5 h-5 text-emerald-600" />
                    <span>ضمانات الأمان والخصوصية في وضع العميل (Client Mode)</span>
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-2.5 text-xs text-slate-800 leading-relaxed font-medium">
                  <p>1. لا يتم تثبيت أي ملف أو تطبيق على الأجهزة الفرعية بشكل خفي — التثبيت يتم صراحةً بموافقة المستخدم.</p>
                  <p>2. لا تُنسخ قاعدة البيانات المركزية ولا خادم النظام ولا المفاتيح السرية إلى الأجهزة الفرعية.</p>
                  <p>3. عند تشغيل تطبيق سطح المكتب على الجهاز الفرعي (`--client --server=...`) لا يُنشئ SQLite محلي ولا يشغل خادماً خلفياً.</p>
                  <p>4. يتصل العميل مباشرةً بالخادم الرئيسي لعرض الواجهة وإرسال طلب الانضمام واستلام موافقة المدير ورمز الاقتران المؤقت.</p>
                  <p>5. كافة العمليات (الحجوزات، التأشيرات، العملاء، المحاسبة، الطباعة) تُنفّذ وتُحفظ مباشرةً على الخادم الرئيسي وتنعكس لحظياً على بقية الأجهزة.</p>
                </CardContent>
              </Card>
            </div>
          </TabsContent>

          {/* TAB 5: MONITORING & SECURITY LOGS */}
          <TabsContent value="logs" className="space-y-4">
            <Card>
              <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <CardTitle className="text-base font-black flex items-center gap-2">
                    <ShieldAlert className="w-5 h-5 text-indigo-600" />
                    <span>سجل أحداث الشبكة والأمان والمراقبة الحية</span>
                  </CardTitle>
                  <CardDescription className="text-xs">
                    توثيق طلبات الانضمام، الموافقات، الاقتران الآمن، محاولات التحقق، والانقطاعات
                  </CardDescription>
                </div>
                <div className="flex items-center gap-2">
                  <select
                    value={logSeverityFilter}
                    onChange={(e) => setLogSeverityFilter(e.target.value)}
                    className="h-9 px-3 rounded-xl border border-slate-300 text-xs font-bold bg-white"
                  >
                    <option value="all">كل الأحداث</option>
                    <option value="info">معلوماتية (Info)</option>
                    <option value="warning">تحذيرات (Warning)</option>
                    <option value="security">تنبيهات أمنية (Security)</option>
                  </select>
                  <Button variant="outline" size="sm" onClick={() => refetchLogs()} className="h-9 text-xs gap-1">
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>تحديث</span>
                  </Button>
                </div>
              </CardHeader>
              <CardContent className="overflow-x-auto">
                <table className="w-full text-xs text-right border-collapse">
                  <thead>
                    <tr className="bg-slate-100 border-b border-slate-200 font-black text-slate-700">
                      <th className="p-2.5">الوقت</th>
                      <th className="p-2.5">النوع</th>
                      <th className="p-2.5">الجهاز</th>
                      <th className="p-2.5">IP / المستخدم</th>
                      <th className="p-2.5">التفاصيل</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(Array.isArray(logsData) ? logsData : []).map((log: any) => (
                      <tr key={log.id} className="hover:bg-slate-50">
                        <td className="p-2.5 font-mono text-[10px] text-slate-500 whitespace-nowrap">{log.created_at}</td>
                        <td className="p-2.5">
                          <Badge
                            className={
                              log.severity === "security"
                                ? "bg-rose-600 text-white text-[10px]"
                                : log.severity === "warning"
                                ? "bg-amber-100 text-amber-900 text-[10px]"
                                : "bg-blue-50 text-blue-800 text-[10px]"
                            }
                          >
                            {log.event_type}
                          </Badge>
                        </td>
                        <td className="p-2.5 font-bold text-slate-900">
                          {log.device_name || log.device_id || "Main Server"}
                        </td>
                        <td className="p-2.5 font-mono text-[11px] text-slate-600" dir="ltr">
                          {log.ip_address || "-"} {log.username ? `• ${log.username}` : ""}
                        </td>
                        <td className="p-2.5 text-slate-700 font-medium">{log.message}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>

        {/* Manual Add / Probe Dialog */}
        <Dialog open={manualModalOpen} onOpenChange={setManualModalOpen}>
          <DialogContent dir="rtl" className="max-w-md">
            <DialogHeader>
              <DialogTitle className="font-black">إضافة / فحص جهاز فرعي يدوياً عبر الشبكة</DialogTitle>
            </DialogHeader>
            <form onSubmit={handleManualProbe} className="space-y-4">
              <div className="space-y-1.5">
                <Label className="text-xs font-bold">عنوان IP أو اسم الجهاز (Hostname) *</Label>
                <Input
                  value={manualHost}
                  onChange={(e) => setManualHost(e.target.value)}
                  placeholder="مثال: 192.168.1.45"
                  dir="ltr"
                  className="font-mono text-left"
                  required
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label className="text-xs font-bold">اسم وصفي للجهاز (اختياري)</Label>
                  <Input
                    value={manualName}
                    onChange={(e) => setManualName(e.target.value)}
                    placeholder="مثال: جهاز المبيعات 2"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs font-bold">منفذ وكيل العميل</Label>
                  <Input
                    value={manualPort}
                    onChange={(e) => setManualPort(e.target.value)}
                    dir="ltr"
                    className="font-mono text-left"
                  />
                </div>
              </div>

              {manualResult && (
                <div className="p-3 rounded-xl border bg-slate-50 text-xs space-y-2">
                  <div className="font-black text-slate-900">
                    نتيجة الفحص: {manualResult.reachable ? "الجهاز قابل للوصول ✅" : "لم يستجب للفحص المباشر ⚠️"}
                  </div>
                  <div className="text-slate-600 font-mono text-[11px]" dir="ltr">
                    {manualResult.hostname} ({manualResult.ip_address}) • Client: {manualResult.client_version}
                  </div>
                  {!manualResult.is_registered && (
                    <Button
                      type="button"
                      size="sm"
                      onClick={async () => {
                        await handleSendJoinInviteFromDiscovery({
                          hostname: manualName.trim() || manualResult.hostname,
                          ip_address: manualResult.ip_address,
                          os_platform: manualResult.os_platform,
                          client_version: manualResult.client_version,
                        });
                        setManualModalOpen(false);
                      }}
                      className="w-full bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs"
                    >
                      تسجيل الجهاز وإضافته لقائمة الاعتماد
                    </Button>
                  )}
                </div>
              )}

              <DialogFooter className="gap-2">
                <Button type="button" variant="outline" onClick={() => setManualModalOpen(false)}>
                  إغلاق
                </Button>
                <Button type="submit" disabled={probingManual} className="bg-blue-700 hover:bg-blue-800 font-black">
                  {probingManual ? "جاري الفحص..." : "فحص الوصول بالشبكة"}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>

        {/* Rename Device Dialog */}
        <Dialog open={Boolean(renameTarget)} onOpenChange={(o) => !o && setRenameTarget(null)}>
          <DialogContent dir="rtl" className="max-w-sm">
            <DialogHeader>
              <DialogTitle className="font-black">تعديل اسم ووصف الجهاز الفرعي</DialogTitle>
            </DialogHeader>
            <div className="space-y-3">
              <Label className="text-xs font-bold">الاسم المخصص للعرض في الشاشات والسجلات</Label>
              <Input
                value={renameInput}
                onChange={(e) => setRenameInput(e.target.value)}
                placeholder="مثال: جهاز قسم التأشيرات - كاونتر 1"
              />
            </div>
            <DialogFooter className="gap-2">
              <Button variant="outline" onClick={() => setRenameTarget(null)}>
                إلغاء
              </Button>
              <Button
                onClick={async () => {
                  if (!renameTarget || !renameInput.trim()) return;
                  await runDeviceAction(renameTarget.deviceId, "rename", "تم تحديث اسم الجهاز ✅", {
                    custom_name: renameInput.trim(),
                  });
                  setRenameTarget(null);
                }}
                className="bg-blue-700 hover:bg-blue-800 font-black"
              >
                حفظ الاسم
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Device Details Modal */}
        <Dialog open={Boolean(detailsDeviceId)} onOpenChange={(o) => !o && setDetailsDeviceId(null)}>
          <DialogContent dir="rtl" className="max-w-2xl max-h-[85vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle className="font-black flex items-center gap-2">
                <Laptop className="w-5 h-5 text-blue-600" />
                <span>تفاصيل الجهاز وسجل الجلسات</span>
              </DialogTitle>
            </DialogHeader>
            {loadingDetails ? (
              <div className="py-8 text-center text-xs text-slate-500">جاري تحميل التفاصيل...</div>
            ) : deviceDetails?.device ? (
              <div className="space-y-4 text-xs">
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 p-4 rounded-2xl bg-slate-50 border border-slate-200">
                  <div>
                    <div className="text-slate-500">الاسم</div>
                    <div className="font-black text-slate-900">{deviceDetails.device.custom_name || deviceDetails.device.device_name}</div>
                  </div>
                  <div>
                    <div className="text-slate-500">المعرف</div>
                    <div className="font-mono font-bold text-indigo-700">{deviceDetails.device.device_id}</div>
                  </div>
                  <div>
                    <div className="text-slate-500">IP</div>
                    <div className="font-mono" dir="ltr">{deviceDetails.device.ip_address}</div>
                  </div>
                  <div>
                    <div className="text-slate-500">MAC</div>
                    <div className="font-mono" dir="ltr">{deviceDetails.device.mac_address || "-"}</div>
                  </div>
                  <div>
                    <div className="text-slate-500">المستخدم الحالي</div>
                    <div className="font-bold text-blue-700">{deviceDetails.device.current_user_name || "لا يوجد"}</div>
                  </div>
                  <div>
                    <div className="text-slate-500">اعتمد بواسطة</div>
                    <div className="font-bold">{deviceDetails.device.approved_by || "-"}</div>
                  </div>
                </div>

                <div>
                  <h4 className="font-black text-slate-800 mb-2 flex items-center gap-1.5">
                    <Clock className="w-4 h-4 text-blue-600" />
                    <span>سجل جلسات المستخدمين على هذا الجهاز</span>
                  </h4>
                  <div className="border rounded-xl overflow-hidden">
                    <table className="w-full text-[11px] text-right">
                      <thead className="bg-slate-100 font-bold">
                        <tr>
                          <th className="p-2">المستخدم</th>
                          <th className="p-2">وقت الدخول</th>
                          <th className="p-2">الحالة</th>
                          <th className="p-2">IP</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {(deviceDetails.sessionsHistory || []).length === 0 ? (
                          <tr>
                            <td colSpan={4} className="p-3 text-center text-slate-400">لا توجد جلسات مسجلة بعد</td>
                          </tr>
                        ) : (
                          deviceDetails.sessionsHistory.map((s: any) => (
                            <tr key={s.id}>
                              <td className="p-2 font-bold">{s.user_name || s.username}</td>
                              <td className="p-2 font-mono">{s.login_at}</td>
                              <td className="p-2">{s.status}</td>
                              <td className="p-2 font-mono" dir="ltr">{s.ip_address}</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            ) : null}
          </DialogContent>
        </Dialog>
      </div>
    </AdminLayout>
  );
}
