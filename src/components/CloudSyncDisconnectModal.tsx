import React, { useState, useEffect, useCallback } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  WifiOff,
  CloudOff,
  Database,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  ArrowUpRight,
  ShieldCheck,
  Radio,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { apiGet, apiPost } from "@/lib/api";
import { safeGetSessionItem, safeSetSessionItem } from "@/lib/safe-storage";

export function CloudSyncDisconnectModal() {
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [isBrowserOnline, setIsBrowserOnline] = useState<boolean>(() => {
    return typeof navigator !== "undefined" ? navigator.onLine : true;
  });
  const [acceptedOfflineMode, setAcceptedOfflineMode] = useState<boolean>(() => {
    return safeGetSessionItem("omni_offline_mode_accepted") === "true";
  });
  const [isTestingConnection, setIsTestingConnection] = useState<boolean>(false);
  const [lastCheckError, setLastCheckError] = useState<string>("");

  // Query sync status from local server
  const { data: syncStatus } = useQuery({
    queryKey: ["hybrid-sync-status"],
    queryFn: () => apiGet("/api/sync/status").catch(() => null),
    refetchInterval: (query) => {
      const data = query.state.data;
      // Refetch faster if offline or syncing
      if (!isBrowserOnline || data?.status === "Offline" || data?.status === "Syncing") {
        return 6000;
      }
      return 15000;
    },
    staleTime: 4000,
  });

  const isConfiguredWithCloud = Boolean(
    syncStatus &&
      syncStatus.mode === "local" &&
      syncStatus.cloudServerUrl &&
      syncStatus.isBootstrapped
  );

  const isCloudDisconnected = Boolean(
    isConfiguredWithCloud &&
      (!isBrowserOnline ||
        syncStatus?.status === "Offline" ||
        syncStatus?.connectionOnline === false ||
        syncStatus?.status === "Sync Failed")
  );

  // Sync execution helper
  const triggerSyncNow = useCallback(async (notifyOnSuccess = true) => {
    try {
      const res = await apiPost("/api/sync/now", {});
      if (res && (res.ok || res.status === "Connected")) {
        queryClient.invalidateQueries({ queryKey: ["hybrid-sync-status"] });
        if (notifyOnSuccess) {
          toast({
            title: "🟢 تم استعادة الاتصال بالإنترنت ومزامنة البيانات!",
            description: `تم رفع (${res.uploadedCount || 0}) سجل وتنزيل (${res.downloadedCount || 0}) سجل إلى الخادم السحابي تلقائياً.`,
          });
        }
        safeSetSessionItem("omni_offline_mode_accepted", "false");
        setAcceptedOfflineMode(false);
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }, [queryClient, toast]);

  // Listen to browser network changes
  useEffect(() => {
    const handleOnline = async () => {
      setIsBrowserOnline(true);
      setLastCheckError("");
      toast({
        title: "جاري التحقق من الخادم السحابي...",
        description: "تم استشعار عودة اتصال الإنترنت، جاري فحص الاتصال ورفع البيانات المتراكمة.",
      });
      await triggerSyncNow(true);
    };

    const handleOffline = () => {
      setIsBrowserOnline(false);
    };

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);

    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, [triggerSyncNow, toast]);

  // When connection to cloud is restored while working offline, automatically sync & reset
  useEffect(() => {
    if (isConfiguredWithCloud && isBrowserOnline && syncStatus?.connectionOnline && syncStatus?.status === "Connected") {
      if (acceptedOfflineMode) {
        safeSetSessionItem("omni_offline_mode_accepted", "false");
        setAcceptedOfflineMode(false);
        toast({
          title: "🟢 عادت السحابة للعمل بنجاح",
          description: "تمت العودة التلقائية إلى وضع المزامنة السحابية المباشرة وحفظ البيانات بنجاح.",
        });
      }
    }
  }, [isConfiguredWithCloud, isBrowserOnline, syncStatus, acceptedOfflineMode, toast]);

  // Handle user approving temporary local database work
  const handleApproveLocalMode = () => {
    safeSetSessionItem("omni_offline_mode_accepted", "true");
    setAcceptedOfflineMode(true);
    toast({
      title: "✅ تم تفعيل العمل على قاعدة البيانات المحلية مؤقتاً",
      description: "يمكنك الآن إكمال كافة الحجوزات والمبيعات والحسابات بأمان، وسيتم رفعها للسحابة فور توفر الإنترنت.",
    });
  };

  // Handle testing connection
  const handleTestConnection = async () => {
    setIsTestingConnection(true);
    setLastCheckError("");
    try {
      const testRes = await apiGet("/api/sync/test-connection");
      if (testRes?.online) {
        // Trigger push/pull
        await triggerSyncNow(true);
      } else {
        setLastCheckError(testRes?.error || "الخادم السحابي ما زال غير متاح أو لا يوجد اتصال بالإنترنت حالياً.");
        toast({
          variant: "destructive",
          title: "تعذر الاتصال بالخادم السحابي",
          description: testRes?.error || "يرجى التحقق من كابل الشبكة أو اتصال الإنترنت والمحاولة مجدداً.",
        });
      }
    } catch (err: any) {
      setLastCheckError(err?.message || "فشل الاتصال بالخادم السحابي.");
      toast({
        variant: "destructive",
        title: "فشل الاتصال",
        description: err?.message || "تعذر الوصول إلى الخادم السحابي في الوقت الحالي.",
      });
    } finally {
      setIsTestingConnection(false);
      queryClient.invalidateQueries({ queryKey: ["hybrid-sync-status"] });
    }
  };

  if (!isConfiguredWithCloud) {
    return null;
  }

  const showModal = isCloudDisconnected && !acceptedOfflineMode;

  return (
    <>
      {/* 1. Discreet Sticky Amber Banner when user is working in approved local mode awaiting reconnect */}
      {isCloudDisconnected && acceptedOfflineMode && (
        <div
          dir="rtl"
          className="w-full bg-gradient-to-r from-amber-600 via-amber-700 to-orange-700 text-white text-xs font-bold py-2 px-4 shadow-md flex items-center justify-between flex-wrap gap-2 transition-all duration-300 z-40 relative font-sans"
        >
          <div className="flex items-center gap-2">
            <div className="p-1 bg-white/20 rounded-md shrink-0 animate-pulse">
              <Database className="w-4 h-4 text-yellow-300" />
            </div>
            <span>
              ⚠️ <b>وضع العمل في قاعدة البيانات المحلية (مؤقتاً):</b> تعذر الاتصال بالسحابة — جميع بياناتك وحجوزاتك تُحفظ محلياً بأمان، وسيرفعها النظام تلقائياً للسحابة فور عودة الإنترنت.
            </span>
          </div>

          <div className="flex items-center gap-2">
            <Button
              size="sm"
              onClick={handleTestConnection}
              disabled={isTestingConnection}
              className="bg-white hover:bg-yellow-50 text-slate-900 font-black text-xs h-7 px-3 gap-1 shadow-xs rounded-lg"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-amber-700 ${isTestingConnection ? "animate-spin" : ""}`} />
              <span>{isTestingConnection ? "جاري الفحص..." : "فحص الاتصال والرفع الآن"}</span>
            </Button>
          </div>
        </div>
      )}

      {/* 2. Urgent Confirmation Modal when Cloud Connection Drops */}
      <Dialog open={showModal}>
        <DialogContent
          className="max-w-lg w-full dir-rtl rounded-3xl p-6 font-sans border-2 border-amber-500 bg-white shadow-2xl [&>button]:hidden"
          dir="rtl"
        >
          <DialogHeader className="text-right space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="p-2.5 bg-amber-100 rounded-2xl border border-amber-200">
                  <CloudOff className="w-6 h-6 text-amber-700" />
                </div>
                <div>
                  <DialogTitle className="text-base font-black text-slate-900">
                    تنبيه: تعذر الاتصال بقاعدة البيانات السحابية
                  </DialogTitle>
                  <p className="text-[11px] text-amber-800 font-bold mt-0.5">
                    انقطاع الاتصال بالإنترنت أو عدم استجابة الخادم السحابي
                  </p>
                </div>
              </div>
            </div>

            <DialogDescription asChild>
              <div className="text-xs text-slate-700 font-medium leading-relaxed pt-2 space-y-3">
                <div className="bg-amber-50/80 border border-amber-200 p-3.5 rounded-2xl space-y-2">
                  <div className="text-slate-800 font-bold leading-normal">
                    أنت تعمل حالياً في وضع الربط السحابي المباشر، ولكن تعذر الاتصال بالخادم السحابي أو انقطع اتصال الإنترنت لإكمال العمليات السحابية المباشرة.
                  </div>
                  <div className="text-slate-800 font-bold leading-normal">
                    هل ترغب في الاستمرار والعمل على <span className="text-amber-900 underline font-black">قاعدة البيانات المحلية مؤقتاً</span>؟
                  </div>
                </div>

                {/* Data Safety Assurance Box */}
                <div className="bg-emerald-50 border border-emerald-200 p-3 rounded-2xl flex items-start gap-2.5">
                  <ShieldCheck className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
                  <div className="text-[11px] text-emerald-900 space-y-1">
                    <span className="font-black block">ضمان الحفاظ على البيانات بنسبة 100%:</span>
                    <span>
                      جميع العمليات والفواتير والحجوزات والقيود التي تنشئها الآن سيتم حفظها محلياً بأعلى درجات الأمان، وبمجرد عودة الاتصال بالإنترنت سيقوم النظام تلقائياً برفعها وتحديث الخادم السحابي لحظياً دون أي فقدان أو تعارض.
                    </span>
                  </div>
                </div>

                {lastCheckError && (
                  <div className="p-2.5 bg-red-50 border border-red-200 text-red-800 text-[11px] font-bold rounded-xl flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
                    <span>{lastCheckError}</span>
                  </div>
                )}
              </div>
            </DialogDescription>
          </DialogHeader>

          {/* Action Buttons: 2 Distinct Options as Requested */}
          <DialogFooter className="pt-4 border-t border-slate-100 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5">
            <Button
              type="button"
              onClick={handleApproveLocalMode}
              className="bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs h-10 px-4 rounded-xl shadow-md gap-1.5 flex-1"
            >
              <Database className="w-4 h-4" />
              <span>الموافقة على استخدام قاعدة البيانات المحلية مؤقتاً</span>
            </Button>

            <Button
              type="button"
              variant="outline"
              disabled={isTestingConnection}
              onClick={handleTestConnection}
              className="border-slate-300 hover:bg-slate-100 text-slate-800 font-bold text-xs h-10 px-4 rounded-xl gap-1.5"
            >
              <RefreshCw className={`w-4 h-4 ${isTestingConnection ? "animate-spin text-amber-600" : ""}`} />
              <span>{isTestingConnection ? "جاري فحص الاتصال..." : "انتظار إعادة فحص الاتصال بالإنترنت"}</span>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
