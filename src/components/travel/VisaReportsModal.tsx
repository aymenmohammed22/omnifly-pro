import React, { useState, useMemo } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import {
  FileSpreadsheet, Download, Printer, Search, Calendar, Landmark, Building2,
  DollarSign, TrendingUp, AlertTriangle, CheckCircle2, Clock, Globe,
  FileText, Coins, ArrowUpDown, Filter, X
} from "lucide-react";
import { printA4Html } from "@/lib/printUtils";
import { toast } from "@/hooks/use-toast";

interface VisaReportsModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  visas: any[];
  partnerOffices?: any[];
  embassies?: any[];
  agencyName?: string;
}

const REPORT_DEFINITIONS = [
  { id: "daily_monthly_movement", name: "1. حركة المعاملات اليومية والشهرية", icon: "📅", group: "operational" },
  { id: "by_status", name: "2. المعاملات حسب مراحل دورة العمل (الحالات)", icon: "🔄", group: "operational" },
  { id: "by_visa_type", name: "3. المعاملات حسب نوع التأشيرة", icon: "📑", group: "operational" },
  { id: "by_country", name: "4. المعاملات حسب الدولة والوجهة", icon: "🌍", group: "operational" },
  { id: "by_embassy", name: "5. المعاملات حسب السفارة / القنصلية", icon: "🏛️", group: "diplomatic" },
  { id: "by_partner_office", name: "6. المعاملات حسب المكتب المعتمد والوكلاء", icon: "🏢", group: "partners" },
  { id: "commissions_profits", name: "7. عمولات وأرباح المعاملات والمكاتب", icon: "💰", group: "financial" },
  { id: "office_statement", name: "8. كشف الحساب التفصيلي لكل مكتب معتمد", icon: "📊", group: "financial" },
  { id: "by_customer", name: "9. المعاملات حسب العميل (الشركات والأفراد)", icon: "👤", group: "customers" },
  { id: "customer_statement", name: "10. كشف حساب عميل تأشيرات وأرصدة السداد", icon: "💳", group: "financial" },
  { id: "revenue_cost_profit", name: "11. تقرير الإيرادات والتكاليف وصافي الأرباح", icon: "📈", group: "financial" },
  { id: "receivables_aging", name: "12. المقبوضات والمدفوعات والذمم المدينة", icon: "📥", group: "financial" },
  { id: "payables_aging", name: "13. مستحقات المكاتب المعتمدة والذمم الدائنة", icon: "📤", group: "financial" },
  { id: "overdue_sla", name: "14. المعاملات المتأخرة والمتجاوزة للمدة (SLA Alert)", icon: "⏳", group: "alerts" },
  { id: "rejections", name: "15. المعاملات المرفوضة وأسباب الرفض", icon: "❌", group: "alerts" },
  { id: "passport_expiry", name: "16. صلاحيات الجوازات المشرفة على الانتهاء (< 6 أشهر)", icon: "⚠️", group: "alerts" },
  { id: "courier_logistics", name: "17. حركة السندات والطرود واللوجستيات", icon: "📦", group: "operational" },
  { id: "multi_currency_summary", name: "18. التقرير المالي والإحصائي الشامل للعملات (SAR, USD, YER)", icon: "🌐", group: "financial" }
];

export function VisaReportsModal({
  open,
  onOpenChange,
  visas = [],
  partnerOffices = [],
  embassies = [],
  agencyName = "وكالة أومني فلاي للسفريات"
}: VisaReportsModalProps) {
  const [selectedReportId, setSelectedReportId] = useState("daily_monthly_movement");
  const [search, setSearch] = useState("");
  const [startDate, setStartDate] = useState(new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString().slice(0, 10));
  const [endDate, setEndDate] = useState(new Date().toISOString().slice(0, 10));
  const [currencyFilter, setCurrencyFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [officeFilter, setOfficeFilter] = useState("all");
  const [embassyFilter, setEmbassyFilter] = useState("all");

  const activeReportDef = useMemo(() => {
    return REPORT_DEFINITIONS.find(r => r.id === selectedReportId) || REPORT_DEFINITIONS[0];
  }, [selectedReportId]);

  // Filtered dataset
  const filteredData = useMemo(() => {
    return visas.filter(v => {
      // Date filter (application date or issue date)
      const d = v.application_date || "";
      if (startDate && d && d < startDate) return false;
      if (endDate && d && d > endDate) return false;

      // Currency
      if (currencyFilter !== "all") {
        if (v.customer_currency !== currencyFilter && v.supplier_currency !== currencyFilter) return false;
      }

      // Status
      if (statusFilter !== "all" && v.status !== statusFilter) return false;

      // Office
      if (officeFilter !== "all" && String(v.supplier_office_id) !== String(officeFilter)) return false;

      // Embassy
      if (embassyFilter !== "all" && String(v.embassy_id) !== String(embassyFilter)) return false;

      // Search query
      if (search) {
        const q = search.toLowerCase();
        const text = `${v.visa_number || ""} ${v.customer_name || ""} ${v.passenger_name_ar || ""} ${v.passenger_name_en || ""} ${v.passport_number || ""} ${v.country || ""} ${v.supplier_office_name || ""} ${v.embassy_name || ""} ${v.service_voucher_no || ""}`.toLowerCase();
        if (!text.includes(q)) return false;
      }

      // Specific report constraints
      if (selectedReportId === "rejections") {
        return v.status === "rejected" || Boolean(v.rejection_reason);
      }

      if (selectedReportId === "passport_expiry") {
        if (!v.passenger_expiry_date) return false;
        const exp = new Date(v.passenger_expiry_date);
        if (isNaN(exp.getTime())) return false;
        const diffDays = Math.ceil((exp.getTime() - new Date().getTime()) / (1000 * 60 * 60 * 24));
        return diffDays <= 180; // less than 6 months
      }

      if (selectedReportId === "overdue_sla") {
        // Under process for more than 7 days without completion
        if (v.status !== "under_process" && v.status !== "in_office") return false;
        if (!v.application_date) return false;
        const appDate = new Date(v.application_date);
        const daysPassed = Math.ceil((new Date().getTime() - appDate.getTime()) / (1000 * 60 * 60 * 24));
        return daysPassed > (Number(v.duration_days || 7));
      }

      if (selectedReportId === "receivables_aging") {
        return Number(v.remaining_balance || 0) > 0;
      }

      if (selectedReportId === "payables_aging") {
        return Number(v.supplier_remaining_balance || 0) > 0;
      }

      return true;
    });
  }, [visas, startDate, endDate, currencyFilter, statusFilter, officeFilter, embassyFilter, search, selectedReportId]);

  // Aggregated KPI Totals
  const kpiTotals = useMemo(() => {
    let sales = 0;
    let cost = 0;
    let profit = 0;
    let paid = 0;
    let remaining = 0;
    let suppPaid = 0;
    let suppRemaining = 0;

    filteredData.forEach(v => {
      sales += Number(v.selling_price || 0);
      cost += Number(v.cost_price || 0) + Number(v.embassy_fees || 0) + Number(v.extra_services_fees || 0) + Number(v.other_expenses || 0);
      profit += Number(v.agency_commission ?? ((v.selling_price || 0) - (v.cost_price || 0)));
      paid += Number(v.paid_amount || 0);
      remaining += Number(v.remaining_balance || 0);
      suppPaid += Number(v.supplier_paid_amount || 0);
      suppRemaining += Number(v.supplier_remaining_balance || 0);
    });

    return {
      count: filteredData.length,
      sales,
      cost,
      profit,
      paid,
      remaining,
      suppPaid,
      suppRemaining
    };
  }, [filteredData]);

  // Multi-Currency Breakdown
  const multiCurrencyBreakdown = useMemo(() => {
    const map: Record<string, { count: number; sales: number; cost: number; profit: number; paid: number; remaining: number }> = {
      SAR: { count: 0, sales: 0, cost: 0, profit: 0, paid: 0, remaining: 0 },
      USD: { count: 0, sales: 0, cost: 0, profit: 0, paid: 0, remaining: 0 },
      YER: { count: 0, sales: 0, cost: 0, profit: 0, paid: 0, remaining: 0 }
    };

    filteredData.forEach(v => {
      const cur = v.customer_currency || "SAR";
      if (!map[cur]) {
        map[cur] = { count: 0, sales: 0, cost: 0, profit: 0, paid: 0, remaining: 0 };
      }
      map[cur].count += 1;
      map[cur].sales += Number(v.selling_price || 0);
      map[cur].cost += Number(v.cost_price || 0);
      map[cur].profit += Number(v.agency_commission ?? ((v.selling_price || 0) - (v.cost_price || 0)));
      map[cur].paid += Number(v.paid_amount || 0);
      map[cur].remaining += Number(v.remaining_balance || 0);
    });

    return map;
  }, [filteredData]);

  // Export to CSV
  const handleExportCSV = () => {
    if (filteredData.length === 0) {
      toast({ variant: "destructive", title: "تنبيه", description: "لا توجد بيانات مطابقة لتصديرها." });
      return;
    }

    const headers = [
      "رقم المعاملة",
      "رقم السند/المرجع",
      "العميل الدافع",
      "المسافر",
      "رقم الجواز",
      "تاريخ انتهاء الجواز",
      "نوع التأشيرة",
      "الدولة",
      "السفارة/القنصلية",
      "المكتب المعتمد",
      "سعر البيع",
      "عملة البيع",
      "سعر التكلفة",
      "رسوم السفارة",
      "صافي الربح",
      "المدفوع",
      "المتبقي (ذمة)",
      "حالة المعاملة",
      "تاريخ التقديم"
    ];

    const rows = filteredData.map(v => [
      v.visa_number || "",
      v.service_voucher_no || "",
      `"${v.customer_name || 'عميل عام'}"`,
      `"${v.passenger_name_ar || v.passenger_name_en || v.customer_name || ''}"`,
      v.passport_number || "",
      v.passenger_expiry_date || "",
      `"${v.visa_type || ''}"`,
      `"${v.country || ''}"`,
      `"${v.embassy_name || ''}"`,
      `"${v.supplier_office_official_name || v.supplier_office_name || ''}"`,
      v.selling_price || 0,
      v.customer_currency || "SAR",
      v.cost_price || 0,
      v.embassy_fees || 0,
      v.agency_commission || ((v.selling_price || 0) - (v.cost_price || 0)),
      v.paid_amount || 0,
      v.remaining_balance || 0,
      `"${v.status || ''}"`,
      v.application_date || ""
    ]);

    const csvContent = "\uFEFF" + [headers.join(","), ...rows.map(r => r.join(","))].join("\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `تقرير-${activeReportDef.name.replace(/[^\w\s-]/gi, "")}-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    toast({ title: "تم تصدير التقرير بنجاح! 📊" });
  };

  // Print Report Handler
  const handlePrintReport = () => {
    const reportHtml = `
      <!DOCTYPE html>
      <html dir="rtl" lang="ar">
      <head>
        <meta charset="utf-8">
        <title>${activeReportDef.name} - ${agencyName}</title>
        <style>
          body { font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; font-size: 11px; margin: 20px; color: #1e293b; }
          .header { text-align: center; border-bottom: 2px solid #0f172a; padding-bottom: 12px; margin-bottom: 15px; }
          .header h1 { font-size: 18px; margin: 0; color: #0f172a; }
          .header h2 { font-size: 14px; margin: 5px 0; color: #4338ca; }
          .meta-bar { display: flex; justify-content: space-between; font-size: 10px; margin-bottom: 15px; background: #f8fafc; padding: 8px; border-radius: 6px; border: 1px solid #e2e8f0; }
          .kpis { display: flex; gap: 10px; margin-bottom: 15px; }
          .kpi-box { flex: 1; border: 1px solid #cbd5e1; border-radius: 6px; padding: 8px; text-align: center; background: #f1f5f9; }
          .kpi-title { font-size: 9px; color: #64748b; font-weight: bold; }
          .kpi-val { font-size: 13px; font-weight: bold; color: #0f172a; margin-top: 4px; }
          table { width: 100%; border-collapse: collapse; margin-top: 10px; }
          th { background: #1e293b; color: white; padding: 6px; font-size: 10px; text-align: right; border: 1px solid #334155; }
          td { padding: 6px; border: 1px solid #e2e8f0; font-size: 10px; text-align: right; }
          tr:nth-child(even) { background: #f8fafc; }
          .footer { margin-top: 30px; display: flex; justify-content: space-between; font-size: 10px; border-top: 1px solid #cbd5e1; padding-top: 15px; }
          @media print {
            body { margin: 0; }
          }
        </style>
      </head>
      <body>
        <div class="header">
          <h1>${agencyName}</h1>
          <h2>${activeReportDef.name}</h2>
          <div style="font-size: 10px; color: #64748b; margin-top: 4px;">نظام إدارة وتتبع التأشيرات والمكاتب المعتمدة (OmniFly Pro)</div>
        </div>

        <div class="meta-bar">
          <div>الفترة: من <strong>${startDate || 'البداية'}</strong> إلى <strong>${endDate || 'اليوم'}</strong></div>
          <div>العملة: <strong>${currencyFilter === 'all' ? 'جميع العملات' : currencyFilter}</strong></div>
          <div>تاريخ الطباعة: <strong>${new Date().toLocaleDateString('ar-SA')}</strong></div>
          <div>عدد المعاملات: <strong>${filteredData.length}</strong></div>
        </div>

        <div class="kpis">
          <div class="kpi-box"><div class="kpi-title">إجمالي المبيعات</div><div class="kpi-val">${kpiTotals.sales.toLocaleString()} SAR</div></div>
          <div class="kpi-box"><div class="kpi-title">إجمالي التكاليف</div><div class="kpi-val">${kpiTotals.cost.toLocaleString()} SAR</div></div>
          <div class="kpi-box"><div class="kpi-title">صافي الأرباح</div><div class="kpi-val" style="color: #047857;">${kpiTotals.profit.toLocaleString()} SAR</div></div>
          <div class="kpi-box"><div class="kpi-title">المبالغ المحصلة</div><div class="kpi-val">${kpiTotals.paid.toLocaleString()} SAR</div></div>
          <div class="kpi-box"><div class="kpi-title">الذمم المدينة المتبقية</div><div class="kpi-val" style="color: #b45309;">${kpiTotals.remaining.toLocaleString()} SAR</div></div>
        </div>

        <table>
          <thead>
            <tr>
              <th>#</th>
              <th>رقم المعاملة</th>
              <th>العميل الدافع</th>
              <th>المسافر</th>
              <th>رقم الجواز</th>
              <th>نوع التأشيرة والدولة</th>
              <th>السفارة / المكتب</th>
              <th>سعر البيع</th>
              <th>التكلفة</th>
              <th>الربح</th>
              <th>الذمة المتبقية</th>
              <th>الحالة</th>
            </tr>
          </thead>
          <tbody>
            ${filteredData.map((v, i) => `
              <tr>
                <td>${i + 1}</td>
                <td style="font-family: monospace; font-weight: bold;">${v.service_voucher_no || v.visa_number}</td>
                <td>${v.customer_name || 'عميل عام'}</td>
                <td>${v.passenger_name_ar || v.passenger_name_en || v.customer_name}</td>
                <td style="font-family: monospace;">${v.passport_number || '-'}</td>
                <td>${v.visa_type} - ${v.country}</td>
                <td>${v.embassy_name || v.supplier_office_name || 'مباشر'}</td>
                <td style="font-family: monospace; font-weight: bold;">${Number(v.selling_price || 0).toLocaleString()} ${v.customer_currency || 'SAR'}</td>
                <td style="font-family: monospace;">${Number(v.cost_price || 0).toLocaleString()} ${v.supplier_currency || 'SAR'}</td>
                <td style="font-family: monospace; color: #047857; font-weight: bold;">${Number(v.agency_commission ?? ((v.selling_price || 0) - (v.cost_price || 0))).toLocaleString()}</td>
                <td style="font-family: monospace; color: #b45309;">${Number(v.remaining_balance || 0).toLocaleString()}</td>
                <td>${v.status}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>

        <div class="footer">
          <div>المسؤول المالي: ___________________</div>
          <div>مدير قسم التأشيرات: ___________________</div>
          <div>الختم المعتمد: ___________________</div>
        </div>
      </body>
      </html>
    `;
    printA4Html(reportHtml, `تقرير-${activeReportDef.name}`);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[95vw] lg:max-w-7xl h-[94vh] p-0 flex flex-col gap-0 overflow-hidden bg-slate-50" dir="rtl">
        {/* Modal Header */}
        <DialogHeader className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white px-5 py-3.5 shrink-0 flex items-center justify-between border-b border-indigo-900/60">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-indigo-500/20 border border-indigo-400/30 flex items-center justify-center text-indigo-300">
              <FileSpreadsheet className="w-6 h-6" />
            </div>
            <div>
              <DialogTitle className="text-base sm:text-lg font-black text-white flex items-center gap-2">
                <span>منظومة تقارير وإحصائيات التأشيرات المعتمدة الشاملة (18 تقريراً)</span>
              </DialogTitle>
              <DialogDescription className="text-slate-300 text-[11px]">
                تتبع دورات العمل، المحاسبة المزدوجة، السفارات والقنصليات، كشوف حسابات المكاتب والعملاء، ودعم متعدد العملات
              </DialogDescription>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              onClick={handleExportCSV}
              className="bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-xs gap-1.5 h-8 shadow"
            >
              <Download className="w-3.5 h-3.5" />
              تصدير إكسل (CSV)
            </Button>
            <Button
              size="sm"
              onClick={handlePrintReport}
              className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs gap-1.5 h-8 shadow"
            >
              <Printer className="w-3.5 h-3.5" />
              طباعة التقرير (A4)
            </Button>
          </div>
        </DialogHeader>

        {/* Content Layout: Sidebar + Main Content */}
        <div className="flex-1 flex flex-col md:flex-row min-h-0 overflow-hidden">
          {/* Sidebar: 18 Report Navigation */}
          <div className="w-full md:w-72 bg-white border-l border-slate-200 p-3 overflow-y-auto shrink-0 space-y-1">
            <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block px-2 mb-2">
              اختر نوع التقرير المطلوب:
            </span>
            {REPORT_DEFINITIONS.map(rep => {
              const isSelected = rep.id === selectedReportId;
              return (
                <button
                  key={rep.id}
                  onClick={() => setSelectedReportId(rep.id)}
                  className={`w-full text-right px-2.5 py-2 rounded-lg text-xs font-bold transition-all flex items-center justify-between border ${
                    isSelected
                      ? "bg-indigo-600 text-white border-indigo-700 shadow-sm"
                      : "bg-slate-50/70 text-slate-700 border-slate-200/80 hover:bg-slate-100"
                  }`}
                >
                  <span className="flex items-center gap-2 truncate">
                    <span>{rep.icon}</span>
                    <span className="truncate">{rep.name}</span>
                  </span>
                </button>
              );
            })}
          </div>

          {/* Main Content Area */}
          <div className="flex-1 flex flex-col min-h-0 overflow-hidden p-4 space-y-3 bg-slate-100/60">
            {/* Filter Controls Bar */}
            <div className="bg-white p-3 rounded-xl border border-slate-200 shadow-xs grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
              <div className="space-y-1">
                <label className="text-[10px] font-bold text-slate-600 flex items-center gap-1">
                  <Calendar className="w-3 h-3 text-indigo-500" />
                  من تاريخ:
                </label>
                <Input
                  type="date"
                  value={startDate}
                  onChange={e => setStartDate(e.target.value)}
                  className="h-8 text-xs bg-slate-50"
                />
              </div>

              <div className="space-y-1">
                <label className="text-[10px] font-bold text-slate-600 flex items-center gap-1">
                  <Calendar className="w-3 h-3 text-indigo-500" />
                  إلى تاريخ:
                </label>
                <Input
                  type="date"
                  value={endDate}
                  onChange={e => setEndDate(e.target.value)}
                  className="h-8 text-xs bg-slate-50"
                />
              </div>

              <div className="space-y-1">
                <label className="text-[10px] font-bold text-slate-600 flex items-center gap-1">
                  <Coins className="w-3 h-3 text-amber-500" />
                  العملة:
                </label>
                <select
                  value={currencyFilter}
                  onChange={e => setCurrencyFilter(e.target.value)}
                  className="h-8 w-full rounded-md border border-input bg-slate-50 px-2 text-xs font-bold text-slate-800"
                >
                  <option value="all">جميع العملات (الكل)</option>
                  <option value="SAR">🇸🇦 ريال سعودي (SAR)</option>
                  <option value="USD">🇺🇸 دولار أمريكي (USD)</option>
                  <option value="YER">🇾🇪 ريال يمني (YER)</option>
                </select>
              </div>

              <div className="space-y-1">
                <label className="text-[10px] font-bold text-slate-600">حالة المعاملة:</label>
                <select
                  value={statusFilter}
                  onChange={e => setStatusFilter(e.target.value)}
                  className="h-8 w-full rounded-md border border-input bg-slate-50 px-2 text-xs font-bold text-slate-800"
                >
                  <option value="all">جميع الحالات</option>
                  <option value="in_office">🏢 في المكتب</option>
                  <option value="under_process">⏳ قيد المعالجة (سفارة)</option>
                  <option value="approved">✅ مؤشرة وناجحة</option>
                  <option value="delivered">🤝 مسلّمة للعميل</option>
                  <option value="rejected">❌ مرفوضة</option>
                </select>
              </div>

              <div className="space-y-1">
                <label className="text-[10px] font-bold text-slate-600">المكتب المعتمد:</label>
                <select
                  value={officeFilter}
                  onChange={e => setOfficeFilter(e.target.value)}
                  className="h-8 w-full rounded-md border border-input bg-slate-50 px-2 text-xs font-bold text-slate-800"
                >
                  <option value="all">جميع المكاتب المعتمدة</option>
                  {partnerOffices.map((po: any) => (
                    <option key={`po-opt-${po.id}`} value={po.id}>{po.name}</option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label className="text-[10px] font-bold text-slate-600">السفارة / القنصلية:</label>
                <select
                  value={embassyFilter}
                  onChange={e => setEmbassyFilter(e.target.value)}
                  className="h-8 w-full rounded-md border border-input bg-slate-50 px-2 text-xs font-bold text-slate-800"
                >
                  <option value="all">جميع السفارات</option>
                  {embassies.map((em: any) => (
                    <option key={`em-opt-${em.id}`} value={em.id}>{em.name}</option>
                  ))}
                </select>
              </div>
            </div>

            {/* Quick Search */}
            <div className="relative">
              <Search className="w-4 h-4 absolute right-3 top-2.5 text-slate-400" />
              <Input
                placeholder="بحث سريع داخل التقرير بالاسم، رقم الجواز، رقم التأشيرة، الدولة، أو المرجع..."
                value={search}
                onChange={e => setSearch(e.target.value)}
                className="h-9 pr-9 bg-white text-xs border-slate-300"
              />
            </div>

            {/* Top KPI Cards */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 shrink-0">
              <Card className="p-2.5 bg-white border-slate-200">
                <span className="text-[10px] text-slate-500 block font-bold">عدد المعاملات</span>
                <span className="text-base font-black font-mono text-slate-900">{kpiTotals.count}</span>
              </Card>
              <Card className="p-2.5 bg-blue-50/50 border-blue-200">
                <span className="text-[10px] text-blue-700 block font-bold">إجمالي المبيعات</span>
                <span className="text-base font-black font-mono text-blue-900">{kpiTotals.sales.toLocaleString()}</span>
              </Card>
              <Card className="p-2.5 bg-slate-50 border-slate-200">
                <span className="text-[10px] text-slate-600 block font-bold">إجمالي التكاليف والرسوم</span>
                <span className="text-base font-black font-mono text-slate-800">{kpiTotals.cost.toLocaleString()}</span>
              </Card>
              <Card className="p-2.5 bg-emerald-50 border-emerald-200">
                <span className="text-[10px] text-emerald-700 block font-bold">صافي الأرباح</span>
                <span className="text-base font-black font-mono text-emerald-800">{kpiTotals.profit.toLocaleString()}</span>
              </Card>
              <Card className="p-2.5 bg-teal-50 border-teal-200">
                <span className="text-[10px] text-teal-700 block font-bold">المبالغ المحصلة</span>
                <span className="text-base font-black font-mono text-teal-900">{kpiTotals.paid.toLocaleString()}</span>
              </Card>
              <Card className="p-2.5 bg-amber-50 border-amber-200">
                <span className="text-[10px] text-amber-700 block font-bold">الذمم المدينة المتبقية</span>
                <span className="text-base font-black font-mono text-amber-900">{kpiTotals.remaining.toLocaleString()}</span>
              </Card>
            </div>

            {/* If Multi-Currency report is chosen: show Currency KPI Row */}
            {selectedReportId === "multi_currency_summary" && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-2 shrink-0">
                {Object.entries(multiCurrencyBreakdown).map(([cur, vals]) => (
                  <div key={cur} className="bg-white p-3 rounded-xl border border-slate-200 text-xs shadow-xs space-y-1.5">
                    <div className="flex justify-between items-center border-b pb-1">
                      <span className="font-bold text-slate-900">
                        {cur === "SAR" ? "🇸🇦 ريال سعودي (SAR)" : cur === "USD" ? "🇺🇸 دولار أمريكي (USD)" : "🇾🇪 ريال يمني (YER)"}
                      </span>
                      <span className="font-mono font-bold bg-slate-100 text-slate-800 px-2 py-0.5 rounded text-[10px]">
                        {vals.count} معاملة
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-1 text-[11px] font-mono">
                      <div>المبيعات: <strong className="text-slate-900">{vals.sales.toLocaleString()}</strong></div>
                      <div>التكلفة: <strong className="text-slate-700">{vals.cost.toLocaleString()}</strong></div>
                      <div>الأرباح: <strong className="text-emerald-700">{vals.profit.toLocaleString()}</strong></div>
                      <div>الذمم: <strong className="text-amber-700">{vals.remaining.toLocaleString()}</strong></div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Data Table */}
            <div className="flex-1 min-h-0 bg-white rounded-xl border border-slate-200 overflow-y-auto shadow-xs">
              {filteredData.length === 0 ? (
                <div className="p-12 text-center text-slate-500">
                  <FileText className="w-10 h-10 mx-auto text-slate-300 mb-2" />
                  <p className="font-bold text-sm">لا توجد سجلات مطابقة لهذا التقرير والمعايير المحددة</p>
                  <p className="text-xs text-slate-400 mt-1">جرّب تغيير نطاق التواريخ أو تصفية العملة أو البحث</p>
                </div>
              ) : (
                <table className="w-full text-right text-xs border-collapse">
                  <thead className="bg-slate-900 text-white sticky top-0 z-10 text-[11px]">
                    <tr>
                      <th className="p-2.5">#</th>
                      <th className="p-2.5">رقم المعاملة / السند</th>
                      <th className="p-2.5">العميل الدافع</th>
                      <th className="p-2.5">المسافر المتقدم</th>
                      <th className="p-2.5">الجواز والصلاحية</th>
                      <th className="p-2.5">نوع التأشيرة والوجهة</th>
                      <th className="p-2.5">السفارة / المكتب المفوض</th>
                      <th className="p-2.5">سعر البيع</th>
                      <th className="p-2.5">إجمالي التكلفة</th>
                      <th className="p-2.5">صافي الربح</th>
                      <th className="p-2.5">المدفوع / المتبقي</th>
                      <th className="p-2.5">الحالة</th>
                      <th className="p-2.5">التاريخ</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredData.map((v, idx) => {
                      const paxExp = v.passenger_expiry_date ? new Date(v.passenger_expiry_date) : null;
                      const daysToExp = paxExp ? Math.ceil((paxExp.getTime() - new Date().getTime()) / (1000 * 60 * 60 * 24)) : null;
                      const isExpiringSoon = daysToExp !== null && daysToExp <= 180;

                      return (
                        <tr key={`rep-row-${v.id || idx}`} className="hover:bg-slate-50/80 transition-colors">
                          <td className="p-2.5 font-mono text-slate-400 text-[10px]">{idx + 1}</td>
                          <td className="p-2.5 font-mono">
                            <span className="font-bold text-indigo-700 block">{v.visa_number}</span>
                            {v.service_voucher_no && (
                              <span className="text-[10px] text-slate-500 font-semibold">{v.service_voucher_no}</span>
                            )}
                          </td>
                          <td className="p-2.5 font-bold text-slate-900">
                            {v.customer_name || "عميل عام"}
                            {v.customer_phone && <span className="block text-[10px] font-mono text-slate-500">📱 {v.customer_phone}</span>}
                          </td>
                          <td className="p-2.5 font-bold text-slate-800">
                            {v.passenger_name_ar || v.passenger_name_en || v.customer_name || "نفس العميل"}
                          </td>
                          <td className="p-2.5">
                            <span className="font-mono font-bold text-slate-700 block">{v.passport_number || "-"}</span>
                            {isExpiringSoon && (
                              <span className="inline-block text-[9px] font-bold bg-amber-100 text-amber-900 px-1 py-0.5 rounded border border-amber-300 mt-0.5">
                                ⚠️ ينتهي: {v.passenger_expiry_date}
                              </span>
                            )}
                          </td>
                          <td className="p-2.5">
                            <span className="font-bold text-slate-900 block">{v.visa_type}</span>
                            <span className="text-[10px] text-slate-500">🌍 {v.country}</span>
                          </td>
                          <td className="p-2.5">
                            {v.embassy_name && (
                              <div className="text-[10px] text-emerald-800 font-bold">🏛️ {v.embassy_name}</div>
                            )}
                            <div className="text-[10px] text-slate-700">🏢 {v.supplier_office_official_name || v.supplier_office_name || "مباشر"}</div>
                          </td>
                          <td className="p-2.5 font-mono font-bold text-slate-900">
                            {Number(v.selling_price || 0).toLocaleString()} {v.customer_currency || "SAR"}
                          </td>
                          <td className="p-2.5 font-mono text-slate-700">
                            {Number(v.cost_price || 0).toLocaleString()} {v.supplier_currency || "SAR"}
                            {Number(v.embassy_fees || 0) > 0 && (
                              <span className="block text-[9px] text-slate-500">+ رسوم سفارة: {v.embassy_fees}</span>
                            )}
                          </td>
                          <td className="p-2.5 font-mono font-bold text-emerald-700">
                            {Number(v.agency_commission ?? ((v.selling_price || 0) - (v.cost_price || 0))).toLocaleString()}
                          </td>
                          <td className="p-2.5 font-mono text-[11px]">
                            <div className="text-slate-900">مدفوع: {Number(v.paid_amount || 0).toLocaleString()}</div>
                            {Number(v.remaining_balance || 0) > 0 ? (
                              <div className="text-amber-800 font-bold">متبقي: {Number(v.remaining_balance).toLocaleString()}</div>
                            ) : (
                              <div className="text-emerald-700 text-[10px] font-bold">مسدد بالكامل ✅</div>
                            )}
                          </td>
                          <td className="p-2.5">
                            <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-slate-100 text-slate-800 border">
                              {v.status}
                            </span>
                            {v.is_reversed === 1 && (
                              <span className="block mt-0.5 text-[9px] font-bold text-purple-700 bg-purple-50 rounded px-1">
                                معكوس قيداً ↩️
                              </span>
                            )}
                          </td>
                          <td className="p-2.5 font-mono text-slate-500 text-[10px]">
                            {v.application_date || "-"}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>

        <DialogFooter className="p-3 bg-white border-t border-slate-200 flex justify-between items-center">
          <div className="text-xs text-slate-500">
            تم استخراج البيانات بدقة وحساب الأرباح المحاسبية المزدوجة لـ <strong>{filteredData.length}</strong> معاملة
          </div>
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            className="text-xs"
          >
            إغلاق
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
