import React, { useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Landmark, Phone, Globe, DollarSign, Clock, Building2 } from "lucide-react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "@/hooks/use-toast";

interface QuickEmbassyModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSuccess?: (newEmbassy: any) => void;
  fetchWithAuth: <T>(url: string, options?: RequestInit) => Promise<T>;
}

export function QuickEmbassyModal({ open, onOpenChange, onSuccess, fetchWithAuth }: QuickEmbassyModalProps) {
  const qc = useQueryClient();
  const [form, setForm] = useState({
    name: "",
    country: "المملكة العربية السعودية",
    city: "الرياض",
    phone: "",
    whatsapp_number: "",
    portal_url: "",
    visa_fees: "0",
    processing_days: "3",
    notes: ""
  });

  const mutation = useMutation({
    mutationFn: (data: typeof form) =>
      fetchWithAuth("/api/travel/embassies", {
        method: "POST",
        body: JSON.stringify({
          ...data,
          visa_fees: Number(data.visa_fees || 0),
          processing_days: Number(data.processing_days || 3)
        })
      }),
    onSuccess: (newEmb: any) => {
      qc.invalidateQueries({ queryKey: ["travel-embassies-list"] });
      toast({
        title: "تم حفظ السفارة / القنصلية بنجاح! 🏛️✅",
        description: `تم تسجيل (${newEmb.name}) ويمكن الآن ربط المعاملات بها والتواصل المباشر عبر واتساب.`
      });
      onSuccess?.(newEmb);
      onOpenChange(false);
      setForm({
        name: "",
        country: "المملكة العربية السعودية",
        city: "الرياض",
        phone: "",
        whatsapp_number: "",
        portal_url: "",
        visa_fees: "0",
        processing_days: "3",
        notes: ""
      });
    },
    onError: (err: any) => {
      toast({
        variant: "destructive",
        title: "فشل حفظ السفارة",
        description: err.message || "حدث خطأ أثناء حفظ بيانات السفارة."
      });
    }
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) {
      toast({ variant: "destructive", title: "تنبيه", description: "يرجى كتابة اسم السفارة أو البعثة الدبلوماسية." });
      return;
    }
    mutation.mutate(form);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md p-0 overflow-hidden" dir="rtl">
        <DialogHeader className="bg-gradient-to-r from-emerald-900 via-teal-900 to-slate-900 text-white p-4">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-emerald-500/20 border border-emerald-400/30 flex items-center justify-center text-emerald-300">
              <Landmark className="w-5 h-5" />
            </div>
            <div>
              <DialogTitle className="text-base font-bold text-white">
                إضافة سفارة / قنصلية معتمدة جديدة
              </DialogTitle>
              <DialogDescription className="text-emerald-200/80 text-[11px]">
                تسجيل بيانات البعثة الدبلوماسية ورقم الواتساب النشط والرسوم القنصلية
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="p-4 space-y-3 bg-slate-50 text-xs">
          <div className="space-y-1">
            <label className="font-bold text-slate-800">
              اسم السفارة أو القنصلية *
            </label>
            <Input
              required
              placeholder="مثال: سفارة المملكة العربية السعودية - القسم القنصلي"
              value={form.name}
              onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
              className="bg-white text-xs h-9"
            />
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div className="space-y-1">
              <label className="font-bold text-slate-700">الدولة التابعة لها *</label>
              <Input
                required
                placeholder="السعودية / مصر / عُمان..."
                value={form.country}
                onChange={e => setForm(f => ({ ...f, country: e.target.value }))}
                className="bg-white text-xs h-9"
              />
            </div>
            <div className="space-y-1">
              <label className="font-bold text-slate-700">المدينة / المقر</label>
              <Input
                placeholder="الرياض / صنعاء / القاهرة..."
                value={form.city}
                onChange={e => setForm(f => ({ ...f, city: e.target.value }))}
                className="bg-white text-xs h-9"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div className="space-y-1">
              <label className="font-bold text-slate-700">رقم الهاتف الرسمي</label>
              <div className="relative">
                <Phone className="w-3.5 h-3.5 absolute right-2.5 top-2.5 text-slate-400" />
                <Input
                  placeholder="+966..."
                  value={form.phone}
                  onChange={e => setForm(f => ({ ...f, phone: e.target.value }))}
                  className="bg-white text-xs h-9 pr-8 font-mono text-left"
                  dir="ltr"
                />
              </div>
            </div>
            <div className="space-y-1">
              <label className="font-bold text-emerald-900 flex items-center gap-1">
                <span>رقم الواتساب النشط 📱</span>
              </label>
              <Input
                placeholder="+9665..."
                value={form.whatsapp_number}
                onChange={e => setForm(f => ({ ...f, whatsapp_number: e.target.value }))}
                className="bg-emerald-50/50 border-emerald-300 text-xs h-9 font-mono text-left"
                dir="ltr"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div className="space-y-1">
              <label className="font-bold text-slate-700">الرسوم القنصلية الافتراضية (SAR)</label>
              <Input
                type="number"
                min="0"
                step="any"
                value={form.visa_fees}
                onChange={e => setForm(f => ({ ...f, visa_fees: e.target.value }))}
                className="bg-white text-xs h-9 font-mono font-bold text-emerald-800"
              />
            </div>
            <div className="space-y-1">
              <label className="font-bold text-slate-700">مدة الإنجاز المتوقعة (أيام)</label>
              <Input
                type="number"
                min="1"
                value={form.processing_days}
                onChange={e => setForm(f => ({ ...f, processing_days: e.target.value }))}
                className="bg-white text-xs h-9 font-mono"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="font-bold text-slate-700">رابط البوابة الإلكترونية / منصة التأشيرات</label>
            <Input
              placeholder="https://visa.mofa.gov.sa"
              value={form.portal_url}
              onChange={e => setForm(f => ({ ...f, portal_url: e.target.value }))}
              className="bg-white text-xs h-9 font-mono text-left"
              dir="ltr"
            />
          </div>

          <DialogFooter className="pt-2 gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={mutation.isPending}
              className="text-xs"
            >
              إلغاء
            </Button>
            <Button
              type="submit"
              disabled={mutation.isPending}
              className="bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-xs gap-1.5"
            >
              {mutation.isPending ? "جاري الحفظ..." : "حفظ السفارة / القنصلية 🏛️"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
