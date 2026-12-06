import React, { useEffect, useRef, useState } from "react";
import { useLocation } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/components/auth-provider";
import { useToast } from "@/hooks/use-toast";
import { getStoredAuthToken } from "@/lib/safe-storage";
import {
  buildLanApiUrl,
  getStoredLanClientConfig,
  lanFetch,
  markLastConnectedAt,
  saveLanClientConfig,
  type LanConnectionState,
} from "@/lib/lan-client";
import { isFullAdminUser, isBranchManagerRole } from "@/lib/permissions";
import { Button } from "@/components/ui/button";
import {
  WifiOff,
  RefreshCw,
  ShieldAlert,
  Laptop,
  CheckCircle2,
  XCircle,
  Wrench,
  Server,
} from "lucide-react";

interface PendingJoinAlert {
  deviceId: string;
  deviceName: string;
  ipAddress: string;
  osPlatform: string;
  clientVersion: string;
  requestedAt: string;
}

export function LanClientMonitor() {
  const { user, logout } = useAuth();
  const [location, setLocation] = useLocation();
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const [connectionState, setConnectionState] = useState<LanConnectionState>("connected");
  const [statusMessage, setStatusMessage] = useState<string>("");
  const [reconnecting, setReconnecting] = useState(false);
  const [joinAlerts, setJoinAlerts] = useState<PendingJoinAlert[]>([]);
  const [actingDeviceId, setActingDeviceId] = useState<string | null>(null);

  const lastInvalidateRef = useRef<number>(0);

  const isManager = Boolean(
    user && (isFullAdminUser(user) || isBranchManagerRole(user) || (user as any).perm_admin_settings)
  );

  // 1. Subscribe to SSE real-time events (/api/lan/events)
  useEffect(() => {
    if (typeof window === "undefined") return;
    const cfg = getStoredLanClientConfig();
    const token = getStoredAuthToken();

    // Only connect SSE if authenticated or paired as a LAN client
    if (!token && !cfg?.deviceId) return;

    const params = new URLSearchParams();
    params.set("role", isManager ? "admin" : "client");
    if (cfg?.deviceId) params.set("deviceId", cfg.deviceId);
    if (token) params.set("token", token);

    const sseUrl = buildLanApiUrl(`/api/lan/events?${params.toString()}`);
    let es: EventSource | null = null;
    let closed = false;

    const connectSse = () => {
      if (closed) return;
      try {
        es = new EventSource(sseUrl);

        es.addEventListener("connected", () => {
          setConnectionState((prev) =>
            prev === "connection_lost" || prev === "server_offline" ? "connected" : prev
          );
          setStatusMessage("");
        });

        es.addEventListener("data_sync", () => {
          const now = Date.now();
          if (now - lastInvalidateRef.current > 800) {
            lastInvalidateRef.current = now;
            queryClient.invalidateQueries({
              predicate: (q) => {
                const k = String(q.queryKey?.[0] || "");
                return !k.includes("auth") && !k.includes("getMe");
              },
            });
          }
        });

        es.addEventListener("device_join_request", (ev: MessageEvent) => {
          if (!isManager) return;
          try {
            const payload = JSON.parse(ev.data || "{}");
            if (payload?.deviceId) {
              setJoinAlerts((prev) => {
                if (prev.some((x) => x.deviceId === payload.deviceId)) return prev;
                return [
                  {
                    deviceId: payload.deviceId,
                    deviceName: payload.deviceName || "جهاز جديد",
                    ipAddress: payload.ipAddress || "",
                    osPlatform: payload.osPlatform || "Desktop",
                    clientVersion: payload.clientVersion || "2.0.0-LAN",
                    requestedAt: payload.requestedAt || new Date().toISOString(),
                  },
                  ...prev,
                ];
              });
              queryClient.invalidateQueries({ queryKey: ["lan-devices"] });
              queryClient.invalidateQueries({ queryKey: ["lan-logs"] });
            }
          } catch {}
        });

        es.addEventListener("device_online", () => {
          if (isManager) queryClient.invalidateQueries({ queryKey: ["lan-devices"] });
        });
        es.addEventListener("device_offline", () => {
          if (isManager) queryClient.invalidateQueries({ queryKey: ["lan-devices"] });
        });

        es.addEventListener("server_maintenance", (ev: MessageEvent) => {
          try {
            const payload = JSON.parse(ev.data || "{}");
            if (payload.maintenanceMode) {
              if (!isManager) {
                setConnectionState("server_maintenance");
                setStatusMessage(payload.message || "الخادم الرئيسي في وضع الصيانة حالياً.");
              }
            } else {
              setConnectionState("connected");
              setStatusMessage("");
            }
          } catch {}
        });

        es.addEventListener("session_revoked", () => {
          if (cfg?.deviceId) {
            setConnectionState("authentication_required");
            setStatusMessage("تم إنهاء جلستك عن بُعد بواسطة مدير النظام.");
            logout();
          }
        });

        es.addEventListener("device_disabled", () => {
          if (cfg?.deviceId) {
            setConnectionState("device_not_approved");
            setStatusMessage("تم تعطيل هذا الجهاز من قِبل مدير النظام.");
            logout();
          }
        });

        es.addEventListener("device_revoked", () => {
          if (cfg?.deviceId) {
            setConnectionState("device_revoked");
            setStatusMessage("تم إلغاء اعتماد هذا الجهاز من قِبل مدير النظام.");
            logout();
          }
        });

        es.onerror = () => {
          if (cfg?.mode === "client" && cfg?.deviceId) {
            setConnectionState((prev) =>
              prev === "device_revoked" || prev === "device_not_approved" || prev === "server_maintenance"
                ? prev
                : "connection_lost"
            );
          }
        };
      } catch {}
    };

    connectSse();
    return () => {
      closed = true;
      if (es) es.close();
    };
  }, [user?.id, isManager, queryClient, logout]);

  // 2. Listen for security / network events dispatched by fetch interceptor
  useEffect(() => {
    const onSecurity = (ev: Event) => {
      const detail = (ev as CustomEvent)?.detail || {};
      const st = detail.state;
      if (st === "session_revoked") {
        setConnectionState("authentication_required");
        setStatusMessage(detail.message || "تم إنهاء جلستك من الخادم الرئيسي.");
        toast({
          variant: "destructive",
          title: "انتهاء الجلسة",
          description: detail.message || "تم إنهاء الجلسة عن بُعد من المدير.",
        });
        logout();
      } else if (st === "device_disabled" || st === "device_not_approved") {
        setConnectionState("device_not_approved");
        setStatusMessage(detail.message || "هذا الجهاز غير معتمد أو معطل حالياً.");
        logout();
        if (!location.startsWith("/client")) setLocation("/client");
      } else if (st === "device_revoked") {
        setConnectionState("device_revoked");
        setStatusMessage(detail.message || "تم إلغاء اعتماد هذا الجهاز.");
        const cfg = getStoredLanClientConfig();
        if (cfg) saveLanClientConfig({ ...cfg, deviceSecret: "", lastKnownStatus: "revoked" });
        logout();
        if (!location.startsWith("/client")) setLocation("/client");
      }
    };

    const onNetError = () => {
      const cfg = getStoredLanClientConfig();
      if (cfg?.mode === "client") {
        setConnectionState((prev) => (prev === "connected" ? "connection_lost" : prev));
        setStatusMessage("تعذر الوصول إلى الخادم الرئيسي (OmniFly Pro Server) على الشبكة المحلية.");
      }
    };

    window.addEventListener("omnifly:lan-security-state", onSecurity);
    window.addEventListener("omnifly:lan-network-error", onNetError);
    return () => {
      window.removeEventListener("omnifly:lan-security-state", onSecurity);
      window.removeEventListener("omnifly:lan-network-error", onNetError);
    };
  }, [logout, location, setLocation, toast]);

  // 3. Periodic Client Heartbeat (every 15s when configured as Client Device)
  const sendHeartbeat = async () => {
    const cfg = getStoredLanClientConfig();
    if (!cfg || !cfg.deviceId) return;
    try {
      const token = getStoredAuthToken();
      const res = await lanFetch("/api/lan/devices/heartbeat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          device_id: cfg.deviceId,
          device_secret: cfg.deviceSecret,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (data?.connectionState === "device_revoked") {
          setConnectionState("device_revoked");
          setStatusMessage(data.error || "تم إلغاء اعتماد الجهاز");
        } else if (data?.connectionState === "device_not_approved") {
          setConnectionState("device_not_approved");
          setStatusMessage(data.error || "الجهاز بانتظار الموافقة أو معطل");
        }
        return;
      }
      if (data.sessionRevoked && token) {
        setConnectionState("authentication_required");
        setStatusMessage("تم إنهاء جلستك عن بُعد");
        logout();
        return;
      }
      if (data.maintenanceMode && !isManager) {
        setConnectionState("server_maintenance");
        setStatusMessage("الخادم الرئيسي في وضع الصيانة حالياً");
        return;
      }
      markLastConnectedAt(false);
      setConnectionState("connected");
      setStatusMessage("");
    } catch {
      setConnectionState("server_offline");
      setStatusMessage("الخادم الرئيسي (Main Server) غير متصل حالياً أو متوقف عن التشغيل.");
    }
  };

  useEffect(() => {
    const cfg = getStoredLanClientConfig();
    if (!cfg?.deviceId) return;
    void sendHeartbeat();
    const timer = setInterval(() => {
      if (typeof document === "undefined" || !document.hidden) {
        void sendHeartbeat();
      }
    }, 15000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  const handleManualReconnect = async () => {
    setReconnecting(true);
    try {
      await sendHeartbeat();
      queryClient.invalidateQueries();
    } finally {
      setReconnecting(false);
    }
  };

  const handleQuickApprove = async (alert: PendingJoinAlert) => {
    setActingDeviceId(alert.deviceId);
    try {
      const token = getStoredAuthToken();
      const res = await lanFetch(`/api/lan/devices/${encodeURIComponent(alert.deviceId)}/approve`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "تعذر الموافقة على الجهاز");
      setJoinAlerts((prev) => prev.filter((x) => x.deviceId !== alert.deviceId));
      queryClient.invalidateQueries({ queryKey: ["lan-devices"] });
      toast({
        title: "تمت الموافقة على انضمام الجهاز ✅",
        description: `تم اعتماد (${alert.deviceName}) وإصدار رمز اقتران مؤقت آمن.`,
      });
    } catch (err: any) {
      toast({ variant: "destructive", title: "خطأ", description: err.message });
    } finally {
      setActingDeviceId(null);
    }
  };

  const handleQuickReject = async (alert: PendingJoinAlert) => {
    setActingDeviceId(alert.deviceId);
    try {
      const token = getStoredAuthToken();
      const res = await lanFetch(`/api/lan/devices/${encodeURIComponent(alert.deviceId)}/reject`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ reason: "تم رفض الطلب من نافذة التنبيه المباشر" }),
      });
      if (!res.ok) throw new Error("تعذر رفض الطلب");
      setJoinAlerts((prev) => prev.filter((x) => x.deviceId !== alert.deviceId));
      queryClient.invalidateQueries({ queryKey: ["lan-devices"] });
      toast({ title: "تم رفض طلب الجهاز" });
    } catch (err: any) {
      toast({ variant: "destructive", title: "خطأ", description: err.message });
    } finally {
      setActingDeviceId(null);
    }
  };

  const showOfflineBanner =
    !location.startsWith("/client") &&
    (connectionState === "server_offline" ||
      connectionState === "connection_lost" ||
      connectionState === "server_maintenance" ||
      connectionState === "device_revoked" ||
      connectionState === "device_not_approved");

  return (
    <>
      {/* Non-destructive mid-session LAN disconnect / maintenance banner (preserves open forms) */}
      {showOfflineBanner && (
        <div
          dir="rtl"
          className="fixed bottom-4 left-4 right-4 md:left-auto md:right-6 md:max-w-lg z-[9990] bg-slate-950/95 backdrop-blur-md text-white border-2 border-amber-500/70 rounded-2xl p-4 shadow-2xl animate-in fade-in slide-in-from-bottom-4"
        >
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-500/20 text-amber-400 flex items-center justify-center shrink-0">
              {connectionState === "server_maintenance" ? (
                <Wrench className="w-5 h-5" />
              ) : connectionState === "device_revoked" || connectionState === "device_not_approved" ? (
                <ShieldAlert className="w-5 h-5 text-red-400" />
              ) : (
                <WifiOff className="w-5 h-5" />
              )}
            </div>
            <div className="flex-1 min-w-0 space-y-1">
              <h4 className="text-sm font-black text-amber-300">
                {connectionState === "server_maintenance"
                  ? "الخادم الرئيسي في وضع الصيانة"
                  : connectionState === "device_revoked"
                  ? "تم إلغاء اعتماد هذا الجهاز"
                  : connectionState === "device_not_approved"
                  ? "الجهاز بانتظار الموافقة أو معطل"
                  : "انقطع الاتصال بالخادم الرئيسي (Main Server)"}
              </h4>
              <p className="text-xs text-slate-200 leading-relaxed">
                {statusMessage ||
                  "تعذر الاتصال بخادم OmniFly Pro. تأكد من تشغيل الجهاز الرئيسي ومن اتصالك بنفس الشبكة المحلية، ثم حاول مرة أخرى. بياناتك المدخلة في الشاشة الحالية محفوظة مؤقتاً دون فقد."}
              </p>
              <div className="flex items-center gap-2 pt-2">
                <Button
                  size="sm"
                  onClick={handleManualReconnect}
                  disabled={reconnecting}
                  className="bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs h-8 gap-1.5"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${reconnecting ? "animate-spin" : ""}`} />
                  <span>{reconnecting ? "جاري الفحص..." : "إعادة المحاولة"}</span>
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setLocation("/client")}
                  className="border-slate-700 text-slate-200 hover:bg-slate-800 text-xs h-8 gap-1"
                >
                  <Server className="w-3.5 h-3.5" />
                  <span>حالة الاتصال</span>
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Real-time Admin Notification Popup when a new Client Device requests to join LAN */}
      {isManager && joinAlerts.length > 0 && (
        <div
          dir="rtl"
          className="fixed top-16 left-4 z-[9995] w-[92vw] max-w-md space-y-2 animate-in fade-in slide-in-from-top-4"
        >
          {joinAlerts.slice(0, 2).map((alert) => (
            <div
              key={alert.deviceId}
              className="bg-white border-2 border-blue-600 rounded-2xl shadow-2xl p-4 text-right space-y-3"
            >
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0">
                  <Laptop className="w-5 h-5" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-black text-blue-700">طلب انضمام جهاز فرعي جديد على الشبكة</span>
                    <span className="font-mono text-[10px] bg-blue-50 text-blue-800 px-2 py-0.5 rounded font-bold">
                      {alert.deviceId}
                    </span>
                  </div>
                  <p className="text-sm font-black text-slate-900 mt-0.5 truncate">{alert.deviceName}</p>
                  <p className="text-[11px] text-slate-600 mt-0.5 font-mono" dir="ltr">
                    IP: {alert.ipAddress} • {alert.osPlatform} • v{alert.clientVersion}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 pt-1 border-t border-slate-100">
                <Button
                  size="sm"
                  disabled={actingDeviceId === alert.deviceId}
                  onClick={() => handleQuickApprove(alert)}
                  className="flex-1 bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs h-8 gap-1"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>موافقة وربط</span>
                </Button>
                <Button
                  size="sm"
                  variant="destructive"
                  disabled={actingDeviceId === alert.deviceId}
                  onClick={() => handleQuickReject(alert)}
                  className="bg-red-600 hover:bg-red-700 text-white font-bold text-xs h-8 gap-1"
                >
                  <XCircle className="w-3.5 h-3.5" />
                  <span>رفض</span>
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setJoinAlerts((prev) => prev.filter((x) => x.deviceId !== alert.deviceId));
                    setLocation("/device-management");
                  }}
                  className="text-xs h-8 font-bold"
                >
                  إدارة الأجهزة
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
