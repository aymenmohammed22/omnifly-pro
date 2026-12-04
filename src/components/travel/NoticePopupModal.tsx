import React, { useEffect } from "react";
import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from "lucide-react";
import { toast } from "@/hooks/use-toast";

export interface NoticePopupModalProps {
  isOpen: boolean;
  onClose: () => void;
  title?: string;
  message: string | null | undefined;
  type?: "error" | "warning" | "info" | "success";
  autoCloseDuration?: number; // In ms, default 7000, 0 to disable
}

export function NoticePopupModal({
  isOpen,
  onClose,
  title,
  message,
  type = "warning",
  autoCloseDuration = 7000,
}: NoticePopupModalProps) {
  useEffect(() => {
    if (isOpen && message) {
      // Also notify via toast for peripheral awareness
      toast({
        variant: type === "error" || type === "warning" ? "destructive" : "default",
        title: title || (type === "error" ? "تنبيه خطأ" : "تنبيه في المعاملة"),
        description: message,
      });

      if (autoCloseDuration > 0) {
        const timer = setTimeout(() => {
          onClose();
        }, autoCloseDuration);
        return () => clearTimeout(timer);
      }
    }
  }, [isOpen, message, type, title, autoCloseDuration, onClose]);

  // Handle escape key
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && isOpen) {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen || !message) return null;

  const resolvedTitle =
    title ||
    (type === "error"
      ? "تنبيه في المعاملة"
      : type === "warning"
      ? "يرجى التحقق من البيانات"
      : type === "success"
      ? "تمت العملية بنجاح"
      : "معلومات النظام");

  const iconConfig = {
    error: {
      icon: AlertCircle,
      iconBg: "bg-rose-100 text-rose-600 border-rose-200",
      accentBorder: "border-rose-200",
      btnBg: "bg-rose-600 hover:bg-rose-700 text-white",
    },
    warning: {
      icon: AlertTriangle,
      iconBg: "bg-amber-100 text-amber-700 border-amber-200",
      accentBorder: "border-amber-200",
      btnBg: "bg-amber-600 hover:bg-amber-700 text-white",
    },
    info: {
      icon: Info,
      iconBg: "bg-blue-100 text-blue-700 border-blue-200",
      accentBorder: "border-blue-200",
      btnBg: "bg-blue-600 hover:bg-blue-700 text-white",
    },
    success: {
      icon: CheckCircle2,
      iconBg: "bg-emerald-100 text-emerald-700 border-emerald-200",
      accentBorder: "border-emerald-200",
      btnBg: "bg-emerald-600 hover:bg-emerald-700 text-white",
    },
  }[type];

  const IconComponent = iconConfig.icon;

  return (
    <div
      className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-slate-950/40 backdrop-blur-xs animate-in fade-in duration-150"
      dir="rtl"
      onClick={onClose}
    >
      <div
        className={`relative w-full max-w-md bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border ${iconConfig.accentBorder} dark:border-slate-800 p-5 overflow-hidden transition-all duration-200 animate-in zoom-in-95`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top subtle glow line */}
        <div
          className={`absolute top-0 right-0 left-0 h-1.5 ${
            type === "error"
              ? "bg-rose-500"
              : type === "warning"
              ? "bg-amber-500"
              : type === "success"
              ? "bg-emerald-500"
              : "bg-blue-500"
          }`}
        />

        {/* Close "X" Button */}
        <button
          type="button"
          onClick={onClose}
          className="absolute top-3 left-3 p-1.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          aria-label="إغلاق"
        >
          <X className="w-4 h-4" />
        </button>

        <div className="flex items-start gap-3.5 pt-1">
          {/* Icon Badge */}
          <div
            className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 border ${iconConfig.iconBg}`}
          >
            <IconComponent className="w-5 h-5" />
          </div>

          {/* Text Content */}
          <div className="flex-1 min-w-0 pr-1">
            <h3 className="text-sm font-black text-slate-900 dark:text-white mb-1.5">
              {resolvedTitle}
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-300 font-medium leading-relaxed select-text">
              {message}
            </p>
          </div>
        </div>

        {/* Action Button */}
        <div className="mt-5 pt-3 border-t border-slate-100 dark:border-slate-800 flex justify-end items-center gap-2">
          <button
            type="button"
            onClick={onClose}
            autoFocus
            className={`px-4 py-2 rounded-xl text-xs font-bold transition-colors shadow-xs ${iconConfig.btnBg}`}
          >
            حسناً، فهمت
          </button>
        </div>
      </div>
    </div>
  );
}
