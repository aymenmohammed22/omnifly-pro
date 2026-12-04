import React, { useState, useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { ToastAction } from "@/components/ui/toast";
import { useToast } from "@/hooks/use-toast";
import {
  AlertTriangle,
  Trash2,
  RotateCcw,
  ShieldAlert,
  Loader2,
  BookOpen,
  Link2,
  Wallet,
  Clock,
  Info,
  CheckCircle2,
} from "lucide-react";

export type RecycleEntityType =
  | "visa"
  | "customer"
  | "hotel"
  | "booking"
  | "bus_booking"
  | "transport"
  | "passenger";

interface ImpactReason {
  severity: "high" | "medium" | "info";
  title: string;
  description: string;
}

interface ImpactResponse {
  entityType: RecycleEntityType;
  labelAr: string;
  entityId: number;
  title: string;
  subtitle: string;
  referenceNo: string;
  impactReasons: ImpactReason[];
  summaryStats: {
    sellingPrice: number;
    costPrice: number;
    paidAmount: number;
    remainingBalance: number;
    journalCount: number;
    linkedRecordsCount: number;
    linkedBreakdown: Record<string, number>;
  };
}

function getAuthHeaders(): Record<string, string> {
  const token =
    (typeof window !== "undefined"
      ? sessionStorage.getItem("pos_token") || localStorage.getItem("pos_token")
      : "") ?? "";
  return {
    "Content-Type": "application/json",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

function getDefaultDeleteUrl(entityType: RecycleEntityType, entityId: number): string {
  switch (entityType) {
    case "visa":
      return `/api/travel/visas/${entityId}`;
    case "customer":
      return `/api/customers/${entityId}`;
    case "hotel":
      return `/api/travel/hotels/${entityId}`;
    case "booking":
      return `/api/travel/bookings/${entityId}`;
    case "bus_booking":
      return `/api/travel/bus-bookings/${entityId}`;
    case "transport":
      return `/api/travel/transports/${entityId}`;
    case "passenger":
      return `/api/travel/passengers/${entityId}`;
  }
}

export interface SmartDeleteDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  entityType: RecycleEntityType | null;
  entityId: number | null;
  displayLabel?: string;
  deleteEndpoint?: string;
  invalidateQueryKeys?: Array<readonly unknown[]>;
  onDeleted?: (result: { recycle_bin_id: number; expires_at?: string | null }) => void;
  onRestored?: () => void;
}

export function SmartDeleteDialog({
  open,
  onOpenChange,
  entityType,
  entityId,
  displayLabel,
  deleteEndpoint,
  invalidateQueryKeys = [],
  onDeleted,
  onRestored,
}: SmartDeleteDialogProps) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [reason, setReason] = useState("");
  const [isDeleting, setIsDeleting] = useState(false);

  useEffect(() => {
    if (open) {
      setReason("");
    }
  }, [open, entityType, entityId]);

  const { data: impact, isLoading, error } = useQuery<ImpactResponse>({
    queryKey: ["recycle-bin-impact", entityType, entityId],
    enabled: Boolean(open && entityType && entityId),
    queryFn: async () => {
      const res = await fetch(`/api/recycle-bin/impact/${entityType}/${entityId}`, {
        headers: getAuthHeaders(),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || "تعذر تحليل آثار الحذف لهذا السجل");
      }
      return res.json();
    },
    staleTime: 0,
  });

  const invalidateAllCaches = () => {
    qc.invalidateQueries({ queryKey: ["recycle-bin"] });
    qc.invalidateQueries({ queryKey: ["travel-visas"] });
    qc.invalidateQueries({ queryKey: ["customers-list"] });
    qc.invalidateQueries({ queryKey: ["travel-hotels"] });
    qc.invalidateQueries({ queryKey: ["travel-bookings"] });
    qc.invalidateQueries({ queryKey: ["travel-bus-bookings"] });
    qc.invalidateQueries({ queryKey: ["travel-bus-bookings-stats"] });
    qc.invalidateQueries({ queryKey: ["travel-transports"] });
    qc.invalidateQueries({ queryKey: ["travel-passengers"] });
    qc.invalidateQueries({ queryKey: ["travel-passengers-list"] });
    for (const k of invalidateQueryKeys) {
      qc.invalidateQueries({ queryKey: k as any });
    }
  };

  const handleRestoreBinItem = async (recycleBinId: number) => {
    try {
      const res = await fetch(`/api/recycle-bin/${recycleBinId}/restore`, {
        method: "POST",
        headers: getAuthHeaders(),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || "تعذر استعادة السجل");
      }
      invalidateAllCaches();
      onRestored?.();
      toast({
        title: "تم التراجع والاستعادة بنجاح ↩️✅",
        description: "تمت استعادة البيانات والروابط والقيود المحاسبية كما كانت قبل الحذف.",
      });
    } catch (err: any) {
      toast({
        variant: "destructive",
        title: "فشل التراجع",
        description: err?.message || "حدث خطأ أثناء استعادة البيانات",
      });
    }
  };

  const handleConfirmDelete = async () => {
    if (!entityType || !entityId) return;
    setIsDeleting(true);
    try {
      const url = deleteEndpoint || getDefaultDeleteUrl(entityType, entityId);
      const res = await fetch(url, {
        method: "DELETE",
        headers: getAuthHeaders(),
        body: JSON.stringify({ reason: reason.trim() || undefined }),
      });
      const data = res.status === 204 ? {} : await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || "تعذر إتمام عملية الحذف");
      }

      invalidateAllCaches();
      onOpenChange(false);

      const binId = Number(data?.recycle_bin_id || 0);
      onDeleted?.({
        recycle_bin_id: binId,
        expires_at: data?.expires_at || null,
      });

      toast({
        title: `تم نقل ${impact?.labelAr || "السجل"} إلى سلة المحذوفات 🗑️`,
        description: binId
          ? "تم عكس القيود المرتبطة وأرشفة البيانات في سلة المحذوفات. يمكنك التراجع الآن أو استعادتها لاحقاً."
          : "تم نقل السجل بنجاح.",
        action: binId ? (
          <ToastAction
            altText="تراجع واستعادة"
            onClick={() => handleRestoreBinItem(binId)}
            className="bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-500 font-bold text-xs gap-1"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            تراجع (Undo)
          </ToastAction>
        ) : undefined,
      });
    } catch (err: any) {
      toast({
        variant: "destructive",
        title: "تعذر تنفيذ الحذف",
        description: err?.message || "حدث خطأ غير متوقع",
      });
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent dir="rtl" className="max-w-2xl p-0 overflow-hidden rounded-2xl border-red-200 shadow-2xl">
        <div className="bg-gradient-to-l from-rose-950 via-red-900 to-slate-900 text-white px-5 py-4 flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-red-500/20 border border-red-400/40 flex items-center justify-center shrink-0">
            <ShieldAlert className="w-5 h-5 text-red-300" />
          </div>
          <div className="min-w-0 flex-1">
            <DialogTitle className="text-base font-black text-white flex items-center gap-2">
              <span>تأكيد الحذف وتوضيح المشاكل والآثار المترتبة</span>
            </DialogTitle>
            <DialogDescription className="text-[11px] text-rose-200 mt-0.5 truncate">
              {displayLabel || impact?.title || "مراجعة شاملة قبل نقل البيانات إلى سلة المحذوفات"}
            </DialogDescription>
          </div>
        </div>

        <div className="p-5 space-y-4 max-h-[75dvh] overflow-y-auto bg-slate-50/60">
          {/* Explanation Banner */}
          <div className="bg-amber-50 border border-amber-300 rounded-xl p-3.5 flex items-start gap-2.5 text-xs text-amber-950">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div className="space-y-1 leading-relaxed">
              <div className="font-black">سيتم حذف هذه البيانات ونقلها إلى سلة المحذوفات:</div>
              <p className="text-[11px] text-amber-900">
                عند المتابعة سيتم نقل السجل من الشاشة النشطة إلى{" "}
                <strong className="underline">سلة المحذوفات</strong> مع أرشفة نسخة كاملة منه، وفك الارتباطات وعكس القيود الموضحة أدناه. يمكنك الضغط على{" "}
                <strong>تراجع (Undo)</strong> مباشرة أو استعادته لاحقاً قبل انتهاء مؤقت الحذف التلقائي.
              </p>
            </div>
          </div>

          {isLoading ? (
            <div className="py-10 flex flex-col items-center justify-center gap-2 text-slate-500 text-xs">
              <Loader2 className="w-6 h-6 animate-spin text-red-600" />
              <span>جاري فحص السجلات والقيود المرتبطة وتقدير الآثار المترتبة...</span>
            </div>
          ) : error ? (
            <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs font-bold">
              {(error as Error).message}
            </div>
          ) : impact ? (
            <>
              {/* Record Summary Card */}
              <div className="bg-white border border-slate-200 rounded-xl p-3.5 shadow-xs space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
                  <div>
                    <div className="text-xs font-black text-slate-900">{impact.title}</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">{impact.subtitle}</div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Badge variant="outline" className="text-[10px] font-bold bg-slate-50">
                      {impact.labelAr}
                    </Badge>
                    <Badge className="bg-slate-900 text-white font-mono text-[10px]">
                      {impact.referenceNo}
                    </Badge>
                  </div>
                </div>

                {/* Stats Grid */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
                  <div className="bg-slate-50 rounded-lg p-2 border border-slate-100">
                    <div className="text-[10px] text-slate-500 flex items-center justify-center gap-1">
                      <Wallet className="w-3 h-3 text-emerald-600" /> القيمة / البيع
                    </div>
                    <div className="text-xs font-black font-mono text-slate-900 mt-0.5">
                      {impact.summaryStats.sellingPrice.toLocaleString()}
                    </div>
                  </div>
                  <div className="bg-slate-50 rounded-lg p-2 border border-slate-100">
                    <div className="text-[10px] text-slate-500 flex items-center justify-center gap-1">
                      <CheckCircle2 className="w-3 h-3 text-blue-600" /> المبلغ المسدد
                    </div>
                    <div className="text-xs font-black font-mono text-blue-700 mt-0.5">
                      {impact.summaryStats.paidAmount.toLocaleString()}
                    </div>
                  </div>
                  <div className="bg-slate-50 rounded-lg p-2 border border-slate-100">
                    <div className="text-[10px] text-slate-500 flex items-center justify-center gap-1">
                      <BookOpen className="w-3 h-3 text-purple-600" /> قيود محاسبية
                    </div>
                    <div className="text-xs font-black font-mono text-purple-700 mt-0.5">
                      {impact.summaryStats.journalCount}
                    </div>
                  </div>
                  <div className="bg-slate-50 rounded-lg p-2 border border-slate-100">
                    <div className="text-[10px] text-slate-500 flex items-center justify-center gap-1">
                      <Link2 className="w-3 h-3 text-amber-600" /> سجلات مرتبطة
                    </div>
                    <div className="text-xs font-black font-mono text-amber-700 mt-0.5">
                      {impact.summaryStats.linkedRecordsCount}
                    </div>
                  </div>
                </div>
              </div>

              {/* Impact Reasons / Problems List */}
              <div className="space-y-2">
                <div className="text-xs font-black text-slate-800 flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4 text-rose-600" />
                  <span>المشاكل والآثار المترتبة عند الحذف ({impact.impactReasons.length}):</span>
                </div>

                <div className="space-y-2">
                  {impact.impactReasons.map((r, idx) => {
                    const isHigh = r.severity === "high";
                    const isMedium = r.severity === "medium";
                    return (
                      <div
                        key={`impact-reason-${idx}`}
                        className={`rounded-xl border p-3 text-xs flex items-start gap-2.5 ${
                          isHigh
                            ? "bg-rose-50 border-rose-200 text-rose-950"
                            : isMedium
                            ? "bg-amber-50/70 border-amber-200 text-amber-950"
                            : "bg-blue-50/60 border-blue-200 text-blue-950"
                        }`}
                      >
                        <div className="mt-0.5 shrink-0">
                          {isHigh ? (
                            <ShieldAlert className="w-4 h-4 text-rose-600" />
                          ) : isMedium ? (
                            <AlertTriangle className="w-4 h-4 text-amber-600" />
                          ) : (
                            <Info className="w-4 h-4 text-blue-600" />
                          )}
                        </div>
                        <div className="space-y-0.5 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-black">{r.title}</span>
                            <Badge
                              variant="outline"
                              className={`text-[9px] font-bold ${
                                isHigh
                                  ? "border-rose-300 bg-rose-100 text-rose-800"
                                  : isMedium
                                  ? "border-amber-300 bg-amber-100 text-amber-800"
                                  : "border-blue-300 bg-blue-100 text-blue-800"
                              }`}
                            >
                              {isHigh ? "أثر مالي / حرج" : isMedium ? "تنبيه ارتباط" : "معلومة نظامية"}
                            </Badge>
                          </div>
                          <p className="text-[11px] opacity-90 leading-relaxed">{r.description}</p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Reason Input */}
              <div className="space-y-1.5 pt-1">
                <label className="text-[11px] font-bold text-slate-700 flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-slate-500" />
                  <span>سبب الحذف للتوثيق في سلة المحذوفات وسجل الرقابة (اختياري):</span>
                </label>
                <Input
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="مثال: خطأ في الإدخال، إلغاء من العميل، تكرار سجل..."
                  className="bg-white text-xs h-9"
                />
              </div>
            </>
          ) : null}
        </div>

        <DialogFooter className="px-5 py-3.5 bg-white border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={isDeleting}
            className="text-xs font-bold h-9"
          >
            إلغاء وتراجع
          </Button>
          <Button
            type="button"
            variant="destructive"
            onClick={handleConfirmDelete}
            disabled={isDeleting || isLoading || Boolean(error)}
            className="text-xs font-black h-9 gap-1.5 px-5 shadow-md"
          >
            {isDeleting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                جاري النقل إلى السلة...
              </>
            ) : (
              <>
                <Trash2 className="w-4 h-4" />
                تأكيد الحذف والنقل إلى سلة المحذوفات
              </>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
