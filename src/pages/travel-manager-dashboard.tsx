import { useState } from "react";
import { AdminLayout } from "@/components/admin-layout";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { 
  BarChart3, TrendingUp, Users, Ticket, Hotel, Globe, 
  Calendar, ShieldAlert, Award, FileText, Printer, ArrowDownRight, 
  ArrowUpRight, DollarSign, PieChart as PieIcon, Filter, Layers, Clock, Eye, X
} from "lucide-react";
import { printA4Html } from "@/lib/printUtils";

function fetchWithAuth<T>(url: string, options?: RequestInit): Promise<T> {
  const token = (typeof window !== "undefined" ? (sessionStorage.getItem("pos_token") || localStorage.getItem("pos_token")) : null) ?? "";
  return fetch(url, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      ...(options?.headers || {})
    }
  }).then(async res => {
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || "حدث خطأ أثناء العملية");
    }
    if (res.status === 204) return {} as T;
    return res.json();
  });
}

export default function TravelManagerDashboardPage() {
  const [period, setPeriod] = useState("month"); // today, week, month, year
  const [branchFilter, setBranchFilter] = useState("");

  const [previewModalOpen, setPreviewModalOpen] = useState(false);
  const [previewHtml, setPreviewHtml] = useState("");

  const handlePreviewDashboard = () => {
    const html = `
      <div dir="rtl" style="font-family: Arial, sans-serif; padding: 24px; color: #1e293b;">
        <div style="text-align: center; border-bottom: 2px solid #312e81; padding-bottom: 15px; margin-bottom: 20px;">
          <h2 style="margin: 0; color: #312e81; font-size: 22px;">التقرير التنفيذي الشامل لمؤشرات الإدارة والرقابة</h2>
          <p style="margin: 5px 0 0; color: #64748b; font-size: 12px;">فترة التقرير: ${period} | تاريخ الإصدار: ${new Date().toLocaleDateString('ar-SA')}</p>
        </div>
        <div style="display: grid; grid-template-columns: repeat(2, 1fr); gap: 15px; margin-bottom: 20px;">
          <div style="padding: 15px; border: 1px solid #cbd5e1; border-radius: 8px; background: #f8fafc;">
            <div style="font-size: 12px; color: #64748b;">إجمالي حجم المبيعات</div>
            <div style="font-size: 20px; font-weight: bold; color: #0f172a; margin-top: 5px;">${Number(stats?.total_sales || 0).toLocaleString()} ريال</div>
          </div>
          <div style="padding: 15px; border: 1px solid #cbd5e1; border-radius: 8px; background: #f8fafc;">
            <div style="font-size: 12px; color: #64748b;">صافي أرباح وعمولات المكتب</div>
            <div style="font-size: 20px; font-weight: bold; color: #059669; margin-top: 5px;">${Number(stats?.total_profit || 0).toLocaleString()} ريال</div>
          </div>
          <div style="padding: 15px; border: 1px solid #cbd5e1; border-radius: 8px; background: #f8fafc;">
            <div style="font-size: 12px; color: #64748b;">التذاكر المصدرة</div>
            <div style="font-size: 20px; font-weight: bold; color: #0f172a; margin-top: 5px;">${Number(stats?.total_tickets || 0)} تذكرة</div>
          </div>
          <div style="padding: 15px; border: 1px solid #cbd5e1; border-radius: 8px; background: #f8fafc;">
            <div style="font-size: 12px; color: #64748b;">الإلغاءات والاسترجاعات</div>
            <div style="font-size: 20px; font-weight: bold; color: #dc2626; margin-top: 5px;">${Number(stats?.total_refunds || 0)} تذاكر</div>
          </div>
        </div>
        <div style="margin-top: 40px; display: flex; justify-content: space-between; font-size: 11px; color: #475569;">
          <div>توقيع المدير العام التنفيذي: ........................</div>
          <div>ختم الإدارة المالية والرقابة: ........................</div>
        </div>
      </div>
    `;
    setPreviewHtml(html);
    setPreviewModalOpen(true);
  };

  const { data: stats, isLoading } = useQuery<any>({
    queryKey: ["travel-manager-stats", period, branchFilter],
    queryFn: () => fetchWithAuth(`/api/travel/dashboard-stats?period=${period}`)
  });

  const { data: dailyOps } = useQuery<any>({
    queryKey: ["travel-daily-ops-summary"],
    queryFn: () => fetchWithAuth("/api/travel/daily-operations")
  });

  return (
    <AdminLayout>
      <div className="space-y-6 max-w-7xl mx-auto pb-12">
        {/* Top Header */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b pb-4">
          <div>
            <h1 className="text-2xl font-bold flex items-center gap-2 text-slate-800">
              <BarChart3 className="w-7 h-7 text-primary" />
              لوحة مؤشرات الإدارة والرقابة المالية (Executive Travel Dashboard)
            </h1>
            <p className="text-sm text-muted-foreground mt-1">
              متابعة الأداء اللحظي: المبيعات، هوامش الأرباح، تذاكر الطيران، حجوزات الفنادق، التأشيرات وأداء الموظفين
            </p>
          </div>

          <div className="flex items-center gap-3">
            <select
              value={period}
              onChange={e => setPeriod(e.target.value)}
              className="h-10 rounded-lg border border-input bg-background px-3 text-xs font-bold shadow-sm"
            >
              <option value="today">اليوم الحالي (Today)</option>
              <option value="week">الأسبوع الحالي (This Week)</option>
              <option value="month">الشهر الحالي (This Month)</option>
              <option value="year">العام الحالي (This Year)</option>
            </select>

            <Button
              variant="outline"
              onClick={handlePreviewDashboard}
              className="gap-1.5 font-bold text-xs h-10 border-indigo-200 bg-indigo-50/50 hover:bg-indigo-100 text-indigo-900"
            >
              <Eye className="w-4 h-4" /> استعراض التقرير (شاشة كاملة)
            </Button>

            <Button
              variant="outline"
              onClick={() => window.print()}
              className="gap-2 font-bold text-xs h-10"
            >
              <Printer className="w-4 h-4" /> طباعة
            </Button>
          </div>
        </div>

        {/* 4 Big Executive KPI Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {/* Card 1: Total Sales */}
          <Card className="border shadow-sm bg-gradient-to-br from-white to-blue-50/30">
            <CardContent className="p-5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-600">إجمالي حجم المبيعات</span>
                <div className="w-9 h-9 rounded-lg bg-blue-100 text-blue-700 flex items-center justify-center">
                  <TrendingUp className="w-5 h-5" />
                </div>
              </div>
              <div className="mt-3">
                <div className="text-2xl font-bold font-mono text-slate-900">
                  {Number(stats?.total_sales || 0).toLocaleString()} <span className="text-xs font-sans font-normal text-muted-foreground">ريال</span>
                </div>
                <div className="flex items-center gap-1.5 text-xs text-muted-foreground font-bold mt-1">
                  <ArrowUpRight className="w-4 h-4" /> احتساب مباشر من العمليات المسجلة
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Card 2: Net Profit */}
          <Card className="border shadow-sm bg-gradient-to-br from-white to-emerald-50/30">
            <CardContent className="p-5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-600">صافي أرباح وعمولات المكتب</span>
                <div className="w-9 h-9 rounded-lg bg-emerald-100 text-emerald-700 flex items-center justify-center">
                  <DollarSign className="w-5 h-5" />
                </div>
              </div>
              <div className="mt-3">
                <div className="text-2xl font-bold font-mono text-emerald-700">
                  {Number(stats?.total_profit || 0).toLocaleString()} <span className="text-xs font-sans font-normal text-muted-foreground">ريال</span>
                </div>
                <div className="text-xs text-slate-500 font-medium mt-1">
                  متوسط هامش الربح المحقق: <span className="font-bold text-slate-800">{Number(stats?.total_sales || 0) > 0 ? ((Number(stats?.total_profit || 0) / Number(stats?.total_sales || 1)) * 100).toFixed(1) : "0"}%</span>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Card 3: Tickets Count */}
          <Card className="border shadow-sm bg-gradient-to-br from-white to-amber-50/30">
            <CardContent className="p-5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-600">التذاكر المصدرة (Tickets)</span>
                <div className="w-9 h-9 rounded-lg bg-amber-100 text-amber-700 flex items-center justify-center">
                  <Ticket className="w-5 h-5" />
                </div>
              </div>
              <div className="mt-3">
                <div className="text-2xl font-bold font-mono text-slate-900">
                  {Number(stats?.total_tickets || 0)} <span className="text-xs font-sans font-normal text-muted-foreground">تذكرة</span>
                </div>
                <div className="text-xs text-slate-500 font-medium mt-1">
                  إلغاء واسترجاع: <span className="font-bold text-red-600">{Number(stats?.total_refunds || 0)} تذاكر</span>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Card 4: Non-Air (Hotels & Visas) */}
          <Card className="border shadow-sm bg-gradient-to-br from-white to-purple-50/30">
            <CardContent className="p-5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-600">خدمات الفنادق والتأشيرات</span>
                <div className="w-9 h-9 rounded-lg bg-purple-100 text-purple-700 flex items-center justify-center">
                  <Globe className="w-5 h-5" />
                </div>
              </div>
              <div className="mt-3">
                <div className="text-2xl font-bold font-mono text-purple-900">
                  {Number(stats?.total_hotels || 0) + Number(stats?.total_visas || 0)} <span className="text-xs font-sans font-normal text-muted-foreground">معاملة</span>
                </div>
                <div className="text-xs text-slate-500 font-medium mt-1">
                  فنادق: {Number(stats?.total_hotels || 0)} | تأشيرات: {Number(stats?.total_visas || 0)}
                </div>
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Operational Section: Top Airlines, Employees & Revenue Breakdown */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Top Selling Airlines */}
          <Card className="lg:col-span-1">
            <CardHeader className="pb-3 border-b">
              <CardTitle className="text-sm font-bold flex items-center gap-2">
                <Award className="w-4 h-4 text-amber-500" />
                أعلى شركات الطيران مبيعاً
              </CardTitle>
            </CardHeader>
            <CardContent className="p-4 space-y-3">
              {(stats?.top_airlines || []).length === 0 ? (
                <p className="text-xs text-muted-foreground text-center py-6">لا توجد مبيعات طيران مسجلة في هذه الفترة</p>
              ) : (
                (stats?.top_airlines || []).map((item: any, idx: number) => (
                  <div key={idx} className="flex items-center justify-between text-xs border-b pb-2 last:border-0 last:pb-0">
                    <div>
                      <div className="font-bold text-slate-800">{item.name}</div>
                      <div className="text-muted-foreground text-[10px]">{item.count} • حصة {item.share}</div>
                    </div>
                    <div className="font-mono font-bold text-slate-900">{item.amount}</div>
                  </div>
                ))
              )}
            </CardContent>
          </Card>

          {/* Top Staff Performance */}
          <Card className="lg:col-span-1">
            <CardHeader className="pb-3 border-b">
              <CardTitle className="text-sm font-bold flex items-center gap-2">
                <Users className="w-4 h-4 text-primary" />
                إنتاجية وأداء موظفي الحجز والمبيعات
              </CardTitle>
            </CardHeader>
            <CardContent className="p-4 space-y-3">
              {(stats?.top_staff || []).length === 0 ? (
                <p className="text-xs text-muted-foreground text-center py-6">لا توجد بيانات مبيعات للموظفين في هذه الفترة</p>
              ) : (
                (stats?.top_staff || []).map((staff: any, idx: number) => (
                  <div key={idx} className="flex items-center justify-between text-xs border-b pb-2 last:border-0 last:pb-0">
                    <div>
                      <div className="font-bold text-slate-800">{staff.name}</div>
                      <div className="text-muted-foreground text-[10px]">{staff.tickets} مصدرة</div>
                    </div>
                    <div className="text-right">
                      <div className="font-mono font-bold text-slate-900">{staff.revenue}</div>
                      <div className="font-mono text-[10px] font-bold text-emerald-600">{staff.profit}</div>
                    </div>
                  </div>
                ))
              )}
            </CardContent>
          </Card>

          {/* Real-time Alerts & Business Rules */}
          <Card className="lg:col-span-1">
            <CardHeader className="pb-3 border-b">
              <CardTitle className="text-sm font-bold flex items-center gap-2 text-red-600">
                <ShieldAlert className="w-4 h-4" />
                تنبيهات التدقيق والرقابة المالية
              </CardTitle>
            </CardHeader>
            <CardContent className="p-4 space-y-3">
              {(dailyOps?.alerts || []).length === 0 ? (
                <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs space-y-1">
                  <div className="font-bold text-emerald-900">النظام جاهز بدون تنبيهات معلقة</div>
                  <p className="text-emerald-800 text-[11px]">ستظهر تنبيهات التذاكر والجوازات وإغلاقات الصناديق تلقائياً عند وجود عمليات حقيقية.</p>
                </div>
              ) : (
                (dailyOps?.alerts || []).map((al: any, idx: number) => (
                  <div key={idx} className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs space-y-1">
                    <div className="font-bold text-amber-900">{al.title}</div>
                    <p className="text-amber-800 text-[11px]">{al.message}</p>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </div>

        {/* Modal: Full Screen Preview Report */}
        <Dialog open={previewModalOpen} onOpenChange={setPreviewModalOpen}>
          <DialogContent dir="rtl" className="w-[calc(100%-0.75rem)] sm:w-full max-w-[98vw] sm:max-w-[95vw] h-[94dvh] max-h-[94dvh] flex flex-col p-0 overflow-hidden rounded-2xl [&>button]:hidden">
            <div className="bg-indigo-950 text-white p-3 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 shrink-0 border-b border-indigo-800">
              <div className="flex items-center justify-between gap-2 min-w-0">
                <DialogTitle className="flex items-center gap-2 text-xs sm:text-base font-black text-white leading-snug truncate">
                  <Printer className="w-4 h-4 sm:w-5 sm:h-5 text-indigo-300 shrink-0" />
                  <span className="truncate">استعراض التقرير التنفيذي لمؤشرات الإدارة</span>
                </DialogTitle>
                <Button
                  size="sm"
                  onClick={() => setPreviewModalOpen(false)}
                  className="sm:hidden bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs h-9 px-3 rounded-xl gap-1 shrink-0"
                >
                  <X className="w-4 h-4" />
                  <span>خروج</span>
                </Button>
              </div>
              <div className="flex items-center gap-2 flex-wrap justify-end">
                <Button
                  size="sm"
                  onClick={() => printA4Html(previewHtml, "التقرير التنفيذي لمؤشرات الإدارة والرقابة")}
                  className="bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold gap-1.5 h-9 px-3 rounded-xl"
                >
                  <Printer className="w-4 h-4" />
                  طباعة التقرير الرسمي
                </Button>
                <Button
                  size="sm"
                  onClick={() => setPreviewModalOpen(false)}
                  className="hidden sm:inline-flex bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold gap-1 h-9 px-3.5 rounded-xl"
                >
                  <X className="w-4 h-4" />
                  <span>إغلاق</span>
                </Button>
              </div>
            </div>

            <div className="flex-1 bg-slate-100 p-2 sm:p-6 overflow-y-auto overflow-x-hidden">
              <div className="w-full flex justify-center">
                <div
                  className="bg-white shadow-xl sm:shadow-2xl rounded-xl w-full max-w-4xl p-3 sm:p-8 border overflow-x-auto"
                  dangerouslySetInnerHTML={{ __html: previewHtml }}
                />
              </div>
            </div>
          </DialogContent>
        </Dialog>
      </div>
    </AdminLayout>
  );
}
