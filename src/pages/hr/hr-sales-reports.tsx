import { useState, useEffect } from "react";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Printer, FileText, Search, Calendar, Users, ShoppingBag, Landmark, ArrowLeftRight, HelpCircle, ChevronDown } from "lucide-react";
import { fmt } from "./api";

export function SalesReportsTab({ initialReport }: { initialReport?: string }) {
  const { toast } = useToast();
  const [selectedReport, setSelectedReport] = useState<string>(initialReport || "general_sales");
  const [startDate, setStartDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [endDate, setEndDate] = useState(() => new Date().toISOString().slice(0, 10));

  useEffect(() => {
    if (initialReport) {
      setSelectedReport(initialReport);
    }
  }, [initialReport]);

  const reportTypes = [
    { id: "general_sales", label: "تقارير المبيعات العامة", description: "إجمالي المبيعات، الضرائب، والربحية" },
    { id: "cashier_sales", label: "تقارير مبيعات الكاشيرات", description: "أداء الكاشيرات ومبيعات كل مستخدم" },
    { id: "control_sales", label: "تقارير رقابية للمبيعات", description: "تعديلات الأسعار، الفواتير الملغية والمرتجعة" },
    { id: "returns_sales", label: "تقارير مرتجع المبيعات", description: "تفاصيل المرتجعات والمبالغ المستردة" },
    { id: "print_menu", label: "طباعة المنيو وقوائم الأصناف", description: "قوائم الأصناف والأسعار النشطة" },
    { id: "delegates_orders", label: "طباعة الطلبيات والمندوبين", description: "إحصائيات المناديب وتسليم الطلبات" },
    { id: "reservations", label: "تقارير حجوزات الصالات", description: "حجوزات الطاولات والمناسبات" },
    { id: "tools_insurance", label: "تقرير تأمين الأدوات", description: "تأمين الأدوات المستردة وغير المستردة" },
    { id: "delivery_sales", label: "تقرير مبيعات التوصيل", description: "مبيعات التوصيل ومناطق التوزيع" },
  ];

  const handlePrint = () => {
    toast({ title: "جاري توليد ملف PDF للتقرير للطباعة المباشرة" });
    window.print();
  };

  const renderEmptyReportState = (title: string) => (
    <div className="bg-card border rounded-lg p-8 text-center text-muted-foreground space-y-2">
      <p className="text-sm font-bold text-foreground">{title}</p>
      <p className="text-xs">لا توجد سجلات حقيقية مسجلة خلال الفترة المحددة ({startDate} — {endDate}).</p>
    </div>
  );

  const renderReportContent = () => {
    switch (selectedReport) {
      case "general_sales":
        return (
          <div className="space-y-4">
            <div className="grid grid-cols-3 gap-4">
              <div className="p-3 bg-indigo-50 dark:bg-slate-900 border border-indigo-100 rounded-lg">
                <span className="text-xs text-muted-foreground">إجمالي المبيعات الإجمالية</span>
                <div className="text-xl font-bold font-mono text-indigo-700 mt-1">{fmt(0)} ر.س</div>
              </div>
              <div className="p-3 bg-green-50 dark:bg-slate-900 border border-green-100 rounded-lg">
                <span className="text-xs text-muted-foreground">الضرائب المحصلة</span>
                <div className="text-xl font-bold font-mono text-green-700 mt-1">{fmt(0)} ر.س</div>
              </div>
              <div className="p-3 bg-emerald-50 dark:bg-slate-900 border border-emerald-100 rounded-lg">
                <span className="text-xs text-muted-foreground">صافي الأرباح</span>
                <div className="text-xl font-bold font-mono text-emerald-700 mt-1">{fmt(0)} ر.س</div>
              </div>
            </div>
            {renderEmptyReportState("تقرير المبيعات العامة")}
          </div>
        );

      case "cashier_sales":
        return renderEmptyReportState("مبيعات الكاشيرات النشطة");

      case "control_sales":
        return (
          <div className="space-y-4">
            <div className="bg-red-50 border border-red-200 text-red-800 p-3 rounded-lg text-xs font-bold">
              ⚠ تقرير الرقابة مخصص لرصد الفواتير الملغاة يدوياً وتعديلات الأسعار المعتمدة.
            </div>
            {renderEmptyReportState("التقرير الرقابي للمبيعات")}
          </div>
        );

      case "returns_sales":
        return renderEmptyReportState("سجل مرتجع المبيعات");

      case "print_menu":
        return (
          <div className="space-y-4">
            <div className="flex justify-between items-center bg-muted/40 p-3 rounded-lg border">
              <span className="text-xs font-bold">قوائم الأصناف النشطة حالياً</span>
              <Button size="sm" onClick={handlePrint} className="gap-2 text-xs bg-indigo-600 hover:bg-indigo-700 text-white"><Printer className="w-4 h-4" /> طباعة القائمة</Button>
            </div>
            {renderEmptyReportState("قائمة الأصناف والأسعار")}
          </div>
        );

      case "delegates_orders":
        return renderEmptyReportState("كشف مبيعات وتوصيل المناديب");

      case "reservations":
        return renderEmptyReportState("حجوزات الصالات والطاولات");

      case "tools_insurance":
        return renderEmptyReportState("تقرير تأمينات الأدوات غير المستردة");

      case "delivery_sales":
        return renderEmptyReportState("توزيع مبيعات التوصيل والرسوم المحصلة");

      default:
        return <div>جاري اختيار التقرير...</div>;
    }
  };

  return (
    <div className="space-y-6" dir="rtl">
      {/* Top Header & Dropdown Report Selector */}
      <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4 bg-slate-900 text-white p-4 rounded-xl shadow-md border border-slate-800">
        <div className="space-y-1">
          <h2 className="text-lg font-black flex items-center gap-2 text-amber-400">
            <FileText className="w-5 h-5" /> {reportTypes.find(r => r.id === selectedReport)?.label}
          </h2>
          <p className="text-xs text-slate-300">
            {reportTypes.find(r => r.id === selectedReport)?.description} — اختر التقرير المطلوب من القائمة المنسدلة للتحكم والمراجعة والطباعة المباشرة
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 w-full md:w-auto shrink-0">
          <div className="relative w-full md:w-72">
            <select
              value={selectedReport}
              onChange={(e) => setSelectedReport(e.target.value)}
              className="bg-slate-800 border border-slate-700 text-slate-100 rounded-lg px-3 py-2 text-xs font-bold w-full cursor-pointer focus:ring-2 focus:ring-amber-500 focus:outline-hidden appearance-none pl-8"
            >
              {reportTypes.map((rep, idx) => (
                <option key={`hrsalesreports-rep-id-${rep.id || idx}-${idx}`} value={rep.id} className="bg-slate-900 text-white py-1">
                  {rep.label}
                </option>
              ))}
            </select>
            <ChevronDown className="w-4 h-4 text-slate-400 absolute left-2.5 top-2.5 pointer-events-none" />
          </div>

          <Button onClick={handlePrint} className="bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold gap-2 text-xs shrink-0">
            <Printer className="w-4 h-4" /> طباعة هذا التقرير
          </Button>
        </div>
      </div>

      {/* Main Full-Width Report Content Card */}
      <Card className="border border-border shadow-md w-full">
        <CardHeader className="border-b pb-3 bg-muted/30">
          <div className="flex flex-wrap justify-between items-center gap-2">
            <CardTitle className="text-base font-bold flex items-center gap-2 text-primary">
              <FileText className="w-4 h-4" /> {reportTypes.find(r => r.id === selectedReport)?.label}
            </CardTitle>
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <Calendar className="w-4 h-4 text-slate-400" />
              <span>الفترة من:</span>
              <input type="date" value={startDate} onChange={e => setStartDate(e.target.value)} className="border rounded px-2 py-1 font-mono text-xs bg-background" />
              <span>إلى:</span>
              <input type="date" value={endDate} onChange={e => setEndDate(e.target.value)} className="border rounded px-2 py-1 font-mono text-xs bg-background" />
            </div>
          </div>
        </CardHeader>
        <CardContent className="pt-6">
          {renderReportContent()}
        </CardContent>
      </Card>
    </div>
  );
}
