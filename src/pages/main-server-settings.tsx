import React, { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "wouter";
import { AdminLayout } from "@/components/admin-layout";
import { fetchAuth } from "@/lib/api";
import { useToast } from "@/hooks/use-toast";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import {
  Server,
  Network,
  Database,
  Activity,
  ShieldCheck,
  RefreshCw,
  Save,
  CheckCircle2,
  Copy,
  Check,
  Laptop,
  Wrench,
  Clock,
  Wifi,
  AlertTriangle,
  ExternalLink,
} from "lucide-react";

export default function MainServerSettingsPage() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [saving, setSaving] = useState(false);
  const [testingConn, setTestingConn] = useState(false);
  const [restartingSvc, setRestartingSvc] = useState(false);
  const [copiedText, setCopiedText] = useState<string | null>(null);
  const [connDiagnostics, setConnDiagnostics] = useState<any>(null);

  const [form, setForm] = useState({
    server_name: "",
    listen_port: 3000,
    advertised_ip: "",
    require_device_approval: true,
    auto_discover_enabled: true,
    maintenance_mode: false,
    heartbeat_interval_sec: 15,
    max_client_devices: 50,
    allow_http_lan: true,
    use_https_lan: false,
  });

  const { data, isLoading, refetch } = useQuery({
    queryKey: ["lan-server-settings"],
    queryFn: async () => {
      const r = await fetchAuth("/api/lan/server-settings");
      if (!r.ok) throw new Error("تعذر جلب إعدادات الجهاز الرئيسي");
      return r.json();
    },
    refetchInterval: 15000,
  });

  useEffect(() => {
    if (data?.config) {
      setForm({
        server_name: data.config.server_name || "OmniFly Pro Main Server",
        listen_port: Number(data.config.listen_port || 3000),
        advertised_ip: data.config.advertised_ip || "",
        require_device_approval: Boolean(data.config.require_device_approval),
        auto_discover_enabled: Boolean(data.config.auto_discover_enabled),
        maintenance_mode: Boolean(data.config.maintenance_mode),
        heartbeat_interval_sec: Number(data.config.heartbeat_interval_sec || 15),
        max_client_devices: Number(data.config.max_client_devices || 50),
        allow_http_lan: Boolean(data.config.allow_http_lan),
        use_https_lan: Boolean(data.config.use_https_lan),
      });
    }
  }, [data]);

  const handleCopy = (val: string) => {
    navigator.clipboard.writeText(val);
    setCopiedText(val);
    toast({ title: "تم النسخ إلى الحافظة", description: val });
    setTimeout(() => setCopiedText(null), 2000);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await fetchAuth("/api/lan/server-settings", {
        method: "PUT",
        body: JSON.stringify(form),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || "فشل حفظ الإعدادات");
      toast({
        title: "تم حفظ إعدادات الجهاز الرئيسي ✅",
        description: "تم تطبيق سياسات الشبكة والأجهزة بنجاح.",
      });
      await refetch();
    } catch (err: any) {
      toast({ variant: "destructive", title: "خطأ", description: err.message });
    } finally {
      setSaving(false);
    }
  };

  const handleTestConnectivity = async () => {
    setTestingConn(true);
    try {
      const res = await fetchAuth("/api/lan/server/check-connectivity", {
        method: "POST",
      });
      const json = await res.json();
      setConnDiagnostics(json);
      toast({
        title: json.ok ? "فحص الاتصال ناجح ✅" : "توجد ملاحظة في الاتصال ⚠️",
        description: `المنفذ ${json.checks?.port} على ${json.checks?.primaryIp}`,
      });
    } catch (err: any) {
      toast({ variant: "destructive", title: "فشل الفحص", description: err.message });
    } finally {
      setTestingConn(false);
    }
  };

  const handleRestartService = async () => {
    setRestartingSvc(true);
    try {
      const res = await fetchAuth("/api/lan/server/restart-service", {
        method: "POST",
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "تعذر إنعاش الخدمة");
      toast({
        title: "تم تنفيذ Checkpoint وإنعاش خدمات الشبكة ✅",
        description: json.message,
      });
      await refetch();
      queryClient.invalidateQueries({ queryKey: ["lan-devices"] });
    } catch (err: any) {
      toast({ variant: "destructive", title: "خطأ", description: err.message });
    } finally {
      setRestartingSvc(false);
    }
  };

  const rt = data?.runtime || {};
  const cfg = data?.config || {};
  const stats = rt.stats || {};
  const serverLanUrl = `http://${rt.primaryIp || "127.0.0.1"}:${rt.port || 3000}`;

  return (
    <AdminLayout>
      <div className="max-w-7xl mx-auto space-y-6" dir="rtl">
        {/* Header */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-gradient-to-l from-slate-900 via-blue-950 to-slate-900 text-white p-6 rounded-3xl shadow-xl border border-blue-800/40">
          <div className="flex items-start gap-4">
            <div className="w-14 h-14 rounded-2xl bg-blue-500/20 border border-blue-400/40 flex items-center justify-center shrink-0">
              <Server className="w-7 h-7 text-blue-300" />
            </div>
            <div className="space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-xl md:text-2xl font-black">إعدادات الجهاز الرئيسي (Main Server)</h1>
                <Badge
                  className={
                    rt.serverStatus === "maintenance"
                      ? "bg-amber-500 text-slate-950 font-black"
                      : "bg-emerald-500 text-slate-950 font-black"
                  }
                >
                  {rt.serverStatus === "maintenance" ? "وضع الصيانة" : "نشط ويعمل"}
                </Badge>
              </div>
              <p className="text-xs md:text-sm text-blue-100/90 font-medium">
                الخادم المركزي الوحيد لنظام OmniFly Pro وقاعدة البيانات المركزية والملفات — إدارة الشبكة المحلية LAN
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              onClick={handleTestConnectivity}
              disabled={testingConn}
              className="bg-white/10 hover:bg-white/20 border border-white/20 text-white text-xs font-bold gap-1.5"
            >
              <Activity className={`w-4 h-4 ${testingConn ? "animate-pulse" : ""}`} />
              <span>{testingConn ? "جاري الفحص..." : "فحص الاتصال"}</span>
            </Button>
            <Button
              type="button"
              onClick={handleRestartService}
              disabled={restartingSvc}
              className="bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-black gap-1.5"
            >
              <RefreshCw className={`w-4 h-4 ${restartingSvc ? "animate-spin" : ""}`} />
              <span>إعادة تشغيل الخدمة / حفظ WAL</span>
            </Button>
            <Link href="/device-management">
              <Button className="bg-blue-600 hover:bg-blue-500 text-white text-xs font-black gap-1.5">
                <Laptop className="w-4 h-4" />
                <span>إدارة الأجهزة والشبكة</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </Button>
            </Link>
          </div>
        </div>

        {/* Live Telemetry Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <Card className="border-slate-200 shadow-sm">
            <CardContent className="p-4 flex items-center gap-3">
              <div className="w-11 h-11 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
                <Network className="w-5 h-5" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-[11px] font-bold text-slate-500">عنوان الخادم في الشبكة المحلية</div>
                <div className="flex items-center gap-1.5 mt-0.5">
                  <span className="font-mono text-sm font-black text-slate-900 truncate" dir="ltr">
                    {serverLanUrl}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleCopy(serverLanUrl)}
                    className="text-slate-400 hover:text-blue-600"
                    title="نسخ رابط الخادم"
                  >
                    {copiedText === serverLanUrl ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                  </button>
                </div>
                <div className="text-[10px] text-slate-500 font-medium mt-0.5 truncate">
                  الجهاز: {rt.hostname || "Main Host"} • {rt.networkStatus || "LAN"}
                </div>
              </div>
            </CardContent>
          </Card>

          <Card className="border-slate-200 shadow-sm">
            <CardContent className="p-4 flex items-center gap-3">
              <div className="w-11 h-11 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
                <Database className="w-5 h-5" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-[11px] font-bold text-slate-500">حالة قاعدة البيانات المركزية</div>
                <div className="text-sm font-black text-emerald-700 mt-0.5">
                  {rt.databaseStatus || "متصلة وسليمة"}
                </div>
                <div className="text-[10px] text-slate-500 font-mono mt-0.5 truncate">
                  {rt.databaseEngine || "SQLite WAL"} • TLS: {rt.httpsEnabled ? `HTTPS:${rt.httpsPort || 3443}` : "HTTP LAN"}
                </div>
              </div>
            </CardContent>
          </Card>

          <Card className="border-slate-200 shadow-sm">
            <CardContent className="p-4 flex items-center gap-3">
              <div className="w-11 h-11 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
                <Laptop className="w-5 h-5" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-[11px] font-bold text-slate-500">الأجهزة المتصلة والمسجلة</div>
                <div className="text-sm font-black text-slate-900 mt-0.5">
                  {stats.onlineDevices || 0} متصل الآن / {stats.totalDevices || 0} مسجل
                </div>
                <div className="text-[10px] text-slate-500 font-medium mt-0.5">
                  {stats.activeSessions || 0} جلسة عمل • {stats.pendingDevices || 0} بانتظار الموافقة
                </div>
              </div>
            </CardContent>
          </Card>

          <Card className="border-slate-200 shadow-sm">
            <CardContent className="p-4 flex items-center gap-3">
              <div className="w-11 h-11 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
                <Clock className="w-5 h-5" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-[11px] font-bold text-slate-500">وقت التشغيل والتشغيل المستمر</div>
                <div className="text-xs font-black text-slate-900 mt-0.5 truncate">
                  {rt.uptimeFormatted || "قيد الحساب..."}
                </div>
                <div className="text-[10px] text-slate-500 font-mono mt-0.5 truncate">
                  بدء التشغيل: {rt.startedAt ? new Date(rt.startedAt).toLocaleString("ar-SA") : "-"} • v{cfg.system_version || "2.0.0-LAN"}
                </div>
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Connectivity Check Results Banner */}
        {connDiagnostics?.checks && (
          <Card className="border-emerald-300 bg-emerald-50/70">
            <CardContent className="p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2 font-black text-emerald-950">
                <CheckCircle2 className="w-5 h-5 text-emerald-600" />
                <span>نتائج فحص جاهزية الخادم الرئيسي:</span>
              </div>
              <div className="flex flex-wrap items-center gap-3 font-bold">
                <Badge variant="outline" className="bg-white border-emerald-300 text-emerald-900">
                  API Loopback: {connDiagnostics.checks.apiLoopback ? "يعمل ✅" : "غير متاح ❌"}
                </Badge>
                <Badge variant="outline" className="bg-white border-emerald-300 text-emerald-900">
                  منفذ الشبكة ({connDiagnostics.checks.primaryIp}:{connDiagnostics.checks.port}):{" "}
                  {connDiagnostics.checks.lanInterfaceReachable ? "متاح للأجهزة الفرعية ✅" : "تحقق من جدار الحماية ⚠️"}
                </Badge>
                <Badge variant="outline" className="bg-white border-emerald-300 text-emerald-900">
                  قاعدة البيانات المركزية: {connDiagnostics.checks.databaseCentralOk ? "سليمة ✅" : "خطأ ❌"}
                </Badge>
              </div>
            </CardContent>
          </Card>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Configuration Form */}
          <Card className="lg:col-span-2 border-slate-200 shadow-sm">
            <CardHeader>
              <CardTitle className="text-base font-black flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-blue-600" />
                <span>تكوين الخادم الرئيسي وسياسات الاتصال والأمان</span>
              </CardTitle>
              <CardDescription className="text-xs">
                تحديد اسم الخادم، المنفذ، عنوان الشبكة المعلن للأجهزة الفرعية، وسياسات اعتماد الأجهزة
              </CardDescription>
            </CardHeader>
            <CardContent>
              {isLoading ? (
                <div className="py-8 text-center text-xs text-slate-500">جاري تحميل إعدادات الخادم...</div>
              ) : (
                <form onSubmit={handleSave} className="space-y-5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <Label className="text-xs font-bold">اسم الجهاز الرئيسي (Server Name)</Label>
                      <Input
                        value={form.server_name}
                        onChange={(e) => setForm({ ...form, server_name: e.target.value })}
                        placeholder="مثال: السيرفر الرئيسي - الإدارة العامة"
                        required
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-xs font-bold">عنوان IP المعلن يدوياً (اختياري)</Label>
                      <Input
                        value={form.advertised_ip}
                        onChange={(e) => setForm({ ...form, advertised_ip: e.target.value })}
                        placeholder={rt.primaryIp || "تلقائي من الشبكة المحلية"}
                        dir="ltr"
                        className="font-mono text-left"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div className="space-y-1.5">
                      <Label className="text-xs font-bold">منفذ التشغيل (Port)</Label>
                      <Input
                        type="number"
                        min={1024}
                        max={65535}
                        value={form.listen_port}
                        onChange={(e) => setForm({ ...form, listen_port: Number(e.target.value || 3000) })}
                        dir="ltr"
                        className="font-mono text-left"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-xs font-bold">فترة نبض الاتصال (ثانية)</Label>
                      <Input
                        type="number"
                        min={5}
                        max={120}
                        value={form.heartbeat_interval_sec}
                        onChange={(e) => setForm({ ...form, heartbeat_interval_sec: Number(e.target.value || 15) })}
                        dir="ltr"
                        className="font-mono text-left"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-xs font-bold">الحد الأقصى للأجهزة الفرعية</Label>
                      <Input
                        type="number"
                        min={1}
                        max={500}
                        value={form.max_client_devices}
                        onChange={(e) => setForm({ ...form, max_client_devices: Number(e.target.value || 50) })}
                        dir="ltr"
                        className="font-mono text-left"
                      />
                    </div>
                  </div>

                  <div className="space-y-3 pt-2 border-t border-slate-100">
                    <div className="flex items-center justify-between p-3 rounded-xl bg-slate-50 border border-slate-200">
                      <div>
                        <div className="text-xs font-black text-slate-900">موافقة المدير الإلزامية قبل ربط أي جهاز فرعي</div>
                        <div className="text-[11px] text-slate-500">
                          يمنع دخول أي جهاز جديد قبل اعتماد المدير وإصدار رمز الاقتران الآمن
                        </div>
                      </div>
                      <Switch
                        checked={form.require_device_approval}
                        onCheckedChange={(v) => setForm({ ...form, require_device_approval: v })}
                      />
                    </div>

                    <div className="flex items-center justify-between p-3 rounded-xl bg-slate-50 border border-slate-200">
                      <div>
                        <div className="text-xs font-black text-slate-900">تفعيل الاكتشاف التلقائي للخادم (UDP LAN Discovery)</div>
                        <div className="text-[11px] text-slate-500">
                          يسمح لأجهزة OmniFly Pro Client باكتشاف الخادم الرئيسي تلقائياً داخل الشبكة المحلية (منفذ 41234)
                        </div>
                      </div>
                      <Switch
                        checked={form.auto_discover_enabled}
                        onCheckedChange={(v) => setForm({ ...form, auto_discover_enabled: v })}
                      />
                    </div>

                    <div className="flex items-center justify-between p-3 rounded-xl bg-amber-50/70 border border-amber-200">
                      <div className="flex items-start gap-2.5">
                        <Wrench className="w-4 h-4 text-amber-600 mt-0.5 shrink-0" />
                        <div>
                          <div className="text-xs font-black text-amber-950">تفعيل وضع الصيانة (Server Maintenance Mode)</div>
                          <div className="text-[11px] text-amber-800">
                            يعرض رسالة صيانة واضحة للأجهزة الفرعية أثناء أعمال النسخ الاحتياطي أو التحديث دون فصل قاعدة البيانات
                          </div>
                        </div>
                      </div>
                      <Switch
                        checked={form.maintenance_mode}
                        onCheckedChange={(v) => setForm({ ...form, maintenance_mode: v })}
                      />
                    </div>
                  </div>

                  <div className="flex justify-end pt-2">
                    <Button type="submit" disabled={saving} className="bg-blue-700 hover:bg-blue-800 font-black gap-2 px-6">
                      <Save className="w-4 h-4" />
                      <span>{saving ? "جاري الحفظ..." : "حفظ إعدادات الخادم الرئيسي"}</span>
                    </Button>
                  </div>
                </form>
              )}
            </CardContent>
          </Card>

          {/* Network Interfaces & Static IP Guidance */}
          <div className="space-y-6">
            <Card className="border-slate-200 shadow-sm">
              <CardHeader>
                <CardTitle className="text-sm font-black flex items-center gap-2">
                  <Wifi className="w-4 h-4 text-blue-600" />
                  <span>واجهات الشبكة المتوفرة على الخادم</span>
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2.5">
                {(rt.interfaces || []).length === 0 ? (
                  <div className="text-xs text-slate-500">تعمل الواجهة حالياً على النطاق المحلي (127.0.0.1).</div>
                ) : (
                  (rt.interfaces || []).map((iface: any, idx: number) => (
                    <div
                      key={`${iface.address}-${idx}`}
                      className={`p-3 rounded-xl border text-xs ${
                        iface.isPrimaryCandidate
                          ? "bg-blue-50/80 border-blue-200"
                          : "bg-slate-50 border-slate-200"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-black text-slate-900 truncate">{iface.name}</span>
                        {iface.isPrimaryCandidate && (
                          <Badge className="bg-blue-600 text-white text-[10px]">الشبكة الرئيسية LAN</Badge>
                        )}
                        {iface.isVirtual && (
                          <Badge variant="outline" className="text-[10px] text-slate-500">افتراضية</Badge>
                        )}
                      </div>
                      <div className="flex items-center justify-between mt-1.5 font-mono text-[11px] text-slate-700" dir="ltr">
                        <span>http://{iface.address}:{rt.port || 3000}</span>
                        <button
                          type="button"
                          onClick={() => handleCopy(`http://${iface.address}:${rt.port || 3000}`)}
                          className="text-blue-600 hover:underline font-sans text-[10px] font-bold"
                        >
                          نسخ
                        </button>
                      </div>
                      <div className="text-[10px] text-slate-500 font-mono mt-1" dir="ltr">
                        MAC: {iface.mac || "N/A"} • Mask: {iface.netmask}
                      </div>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>

            <Card className="border-amber-200 bg-amber-50/60 shadow-sm">
              <CardContent className="p-4 space-y-2 text-right">
                <div className="flex items-center gap-2 text-xs font-black text-amber-950">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                  <span>توصية استقرار عنوان IP (Static IP / DHCP)</span>
                </div>
                <p className="text-[11px] text-amber-900 leading-relaxed font-medium">
                  {rt.ipRecommendation?.staticIpGuidance ||
                    "يوصى بتعيين عنوان IP ثابت للجهاز الرئيسي أو حجز العنوان (DHCP Reservation) في جهاز التوجيه (Router) لضمان عدم انقطاع الأجهزة الفرعية عند إعادة التشغيل."}
                </p>
                <div className="pt-1 text-[11px] font-bold text-slate-700 border-t border-amber-200/70 space-y-1">
                  <div>• منفذ الخدمة (HTTP/SSE API): <span className="font-mono font-black">{rt.port || 3000}</span></div>
                  <div>• منفذ الاكتشاف التلقائي (UDP Beacon): <span className="font-mono font-black">41234</span></div>
                  <div>• منفذ وكيل العميل (Client Agent): <span className="font-mono font-black">34567</span></div>
                </div>
              </CardContent>
            </Card>
          </div>
        </div>
      </div>
    </AdminLayout>
  );
}
