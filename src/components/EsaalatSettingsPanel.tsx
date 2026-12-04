import React, { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CreditCard,
  ShieldCheck,
  RefreshCw,
  Save,
  Plus,
  Trash2,
  CheckCircle2,
  XCircle,
  Wallet,
  KeyRound,
  Activity,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { useToast } from "@/hooks/use-toast";
import { apiDelete, apiGet, apiPost, apiPut } from "@/lib/api";

export function EsaalatSettingsPanel() {
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const { data, isLoading } = useQuery<any>({
    queryKey: ["admin-esaalat-config"],
    queryFn: () => apiGet("/api/admin/esaalat/config"),
  });

  const { data: txData, refetch: refetchTx } = useQuery<any>({
    queryKey: ["admin-esaalat-transactions"],
    queryFn: () => apiGet("/api/admin/esaalat/transactions"),
  });

  const [isEnabled, setIsEnabled] = useState(false);
  const [showTestingWallet, setShowTestingWallet] = useState(false);
  const [autoVerification, setAutoVerification] = useState(true);
  const [customDisplayName, setCustomDisplayName] = useState("الدفع الإلكتروني عبر إيصالات (Esaalat)");
  const [presentationMode, setPresentationMode] = useState("modal");
  const [minAmount, setMinAmount] = useState("0");
  const [maxAmount, setMaxAmount] = useState("0");

  const [accountIdentifier, setAccountIdentifier] = useState("");
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [publishableKey, setPublishableKey] = useState("");
  const [webhookSecret, setWebhookSecret] = useState("");
  const [baseUrl, setBaseUrl] = useState("https://api.esaalat.com/api/v1");

  const [newAccName, setNewAccName] = useState("");
  const [newAccService, setNewAccService] = useState("");
  const [newAccType, setNewAccType] = useState("wallet");
  const [newAccNumber, setNewAccNumber] = useState("");
  const [newAccCurrency, setNewAccCurrency] = useState("YER");
  const [newAccDefault, setNewAccDefault] = useState(false);

  useEffect(() => {
    if (!data) return;
    const s = data.settings || {};
    const c = data.connection || {};
    setIsEnabled(Boolean(s.is_enabled));
    setShowTestingWallet(Boolean(s.show_testing_wallet));
    setAutoVerification(s.auto_verification !== false);
    setCustomDisplayName(s.custom_display_name || "الدفع الإلكتروني عبر إيصالات (Esaalat)");
    setPresentationMode(s.presentation_mode || "modal");
    setMinAmount(String(s.min_amount ?? 0));
    setMaxAmount(String(s.max_amount ?? 0));
    setAccountIdentifier(c.account_identifier || "");
    setClientId(c.client_id || "");
    setClientSecret("");
    setPublishableKey(c.publishable_key || "");
    setWebhookSecret("");
    setBaseUrl(c.base_url || "https://api.esaalat.com/api/v1");
  }, [data]);

  const saveConfigMutation = useMutation({
    mutationFn: () =>
      apiPut("/api/admin/esaalat/config", {
        settings: {
          is_enabled: isEnabled,
          show_testing_wallet: showTestingWallet,
          auto_verification: autoVerification,
          custom_display_name: customDisplayName,
          presentation_mode: presentationMode,
          min_amount: Number(minAmount || 0),
          max_amount: Number(maxAmount || 0),
        },
        connection: {
          account_identifier: accountIdentifier,
          client_id: clientId,
          ...(clientSecret.trim() ? { client_secret: clientSecret.trim() } : {}),
          publishable_key: publishableKey,
          ...(webhookSecret.trim() ? { webhook_secret: webhookSecret.trim() } : {}),
          base_url: baseUrl,
        },
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin-esaalat-config"] });
      queryClient.invalidateQueries({ queryKey: ["public-esaalat-methods"] });
      setClientSecret("");
      setWebhookSecret("");
      toast({
        title: "تم حفظ إعدادات بوابة Esaalat",
        description: "تم تشفير المفاتيح السرية وتحديث حالة البوابة بنجاح",
      });
    },
    onError: (err: any) => {
      toast({
        title: "تعذر حفظ الإعدادات",
        description: err?.message || "حدث خطأ أثناء الحفظ",
        variant: "destructive",
      });
    },
  });

  const testConnMutation = useMutation({
    mutationFn: () => apiPost("/api/admin/esaalat/test-connection", {}),
    onSuccess: (res: any) => {
      queryClient.invalidateQueries({ queryKey: ["admin-esaalat-config"] });
      toast({
        title: res?.connected ? "تم التحقق من الاتصال ببوابة Esaalat" : "فشل اختبار الاتصال",
        description: res?.message || "",
        variant: res?.connected ? "default" : "destructive",
      });
    },
    onError: (err: any) => {
      queryClient.invalidateQueries({ queryKey: ["admin-esaalat-config"] });
      toast({
        title: "تعذر الاتصال بخادم Esaalat",
        description: err?.message || "تحقق من مفاتيح الربط ورابط الخدمة",
        variant: "destructive",
      });
    },
  });

  const addAccountMutation = useMutation({
    mutationFn: () =>
      apiPost("/api/admin/esaalat/accounts", {
        account_name: newAccName,
        service_name: newAccService,
        account_type: newAccType,
        account_number: newAccNumber,
        currency: newAccCurrency,
        is_default: newAccDefault ? 1 : 0,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin-esaalat-config"] });
      queryClient.invalidateQueries({ queryKey: ["public-esaalat-methods"] });
      setNewAccName("");
      setNewAccService("");
      setNewAccNumber("");
      setNewAccDefault(false);
      toast({ title: "تمت إضافة حساب التحصيل بنجاح" });
    },
    onError: (err: any) => {
      toast({ title: "تعذر إضافة الحساب", description: err?.message, variant: "destructive" });
    },
  });

  const deleteAccountMutation = useMutation({
    mutationFn: (id: number) => apiDelete(`/api/admin/esaalat/accounts/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin-esaalat-config"] });
      queryClient.invalidateQueries({ queryKey: ["public-esaalat-methods"] });
      toast({ title: "تم حذف الحساب بنجاح" });
    },
  });

  const connStatus = data?.connection?.connection_status || "disconnected";
  const accounts: any[] = data?.accounts || [];
  const transactions: any[] = txData?.transactions || [];

  return (
    <Card className="rounded-2xl border-emerald-200 bg-emerald-50/30 shadow-xs">
      <CardContent className="p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-emerald-200/70 pb-4">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center shadow-xs">
              <CreditCard className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm sm:text-base font-black text-slate-900">
                بوابة الدفع الإلكتروني (Esaalat)
              </h3>
              <p className="text-xs text-slate-600">
                ربط وتشغيل الدفع الإلكتروني الفوري مع تشفير المفاتيح والتحقق من السداد على الخادم
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Badge
              variant="outline"
              className={
                connStatus === "connected" || connStatus === "sandbox"
                  ? "bg-emerald-100 text-emerald-800 border-emerald-300 font-bold"
                  : "bg-slate-100 text-slate-700 border-slate-300 font-bold"
              }
            >
              {connStatus === "connected"
                ? "متصل (Live)"
                : connStatus === "sandbox"
                ? "جاهز (وضع الاختبار)"
                : connStatus === "error"
                ? "خطأ في الاتصال"
                : "غير متصل"}
            </Badge>

            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={testConnMutation.isPending || isLoading}
              onClick={() => testConnMutation.mutate()}
              className="h-9 text-xs font-bold gap-1.5 bg-white"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${testConnMutation.isPending ? "animate-spin" : ""}`} />
              اختبار الاتصال
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <label className="flex items-center justify-between gap-3 p-3.5 rounded-xl bg-white border border-slate-200 cursor-pointer">
            <div>
              <span className="font-bold text-slate-900 text-xs block">تفعيل بوابة Esaalat</span>
              <span className="text-[11px] text-slate-500">إظهار الدفع عبر البوابة في نموذج الحجز</span>
            </div>
            <Switch checked={isEnabled} onCheckedChange={setIsEnabled} />
          </label>

          <label className="flex items-center justify-between gap-3 p-3.5 rounded-xl bg-white border border-slate-200 cursor-pointer">
            <div>
              <span className="font-bold text-slate-900 text-xs block">وضع المحفظة التجريبية (Sandbox)</span>
              <span className="text-[11px] text-slate-500">للاختبار الداخلي بدون بوابة خارجية حية</span>
            </div>
            <Switch checked={showTestingWallet} onCheckedChange={setShowTestingWallet} />
          </label>

          <label className="flex items-center justify-between gap-3 p-3.5 rounded-xl bg-white border border-slate-200 cursor-pointer">
            <div>
              <span className="font-bold text-slate-900 text-xs block">التحقق التلقائي من الفواتير</span>
              <span className="text-[11px] text-slate-500">مطابقة المبالغ تلقائياً عند استلام التأكيد</span>
            </div>
            <Switch checked={autoVerification} onCheckedChange={setAutoVerification} />
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs bg-white p-4 rounded-xl border border-slate-200">
          <div>
            <label className="font-bold text-slate-700 block mb-1">الاسم الظاهر للعملاء</label>
            <Input
              value={customDisplayName}
              onChange={(e) => setCustomDisplayName(e.target.value)}
              className="h-9 text-xs"
            />
          </div>

          <div>
            <label className="font-bold text-slate-700 block mb-1">طريقة عرض نافذة الدفع</label>
            <select
              value={presentationMode}
              onChange={(e) => setPresentationMode(e.target.value)}
              className="h-9 w-full rounded-lg border border-slate-300 px-2.5 font-bold bg-white"
            >
              <option value="modal">نافذة منبثقة داخل الموقع (Modal)</option>
              <option value="redirect">فتح في صفحة خارجية (Redirect)</option>
            </select>
          </div>

          <div>
            <label className="font-bold text-slate-700 block mb-1">رابط الخادم (Base API URL)</label>
            <Input
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              dir="ltr"
              className="h-9 text-xs font-mono"
            />
          </div>

          <div>
            <label className="font-bold text-slate-700 block mb-1">معرف التاجر (Merchant Identifier)</label>
            <Input
              value={accountIdentifier}
              onChange={(e) => setAccountIdentifier(e.target.value)}
              dir="ltr"
              placeholder="MERCH-001"
              className="h-9 text-xs font-mono"
            />
          </div>

          <div>
            <label className="font-bold text-slate-700 block mb-1">معرف العميل (Client ID)</label>
            <Input
              value={clientId}
              onChange={(e) => setClientId(e.target.value)}
              dir="ltr"
              placeholder="esaalat_client_..."
              className="h-9 text-xs font-mono"
            />
          </div>

          <div>
            <label className="font-bold text-slate-700 block mb-1 flex items-center justify-between">
              <span>المفتاح السري (Client Secret)</span>
              {data?.connection?.has_client_secret && (
                <span className="text-[10px] text-emerald-700 font-bold flex items-center gap-0.5">
                  <KeyRound className="w-3 h-3" /> محفوظ ومشفر
                </span>
              )}
            </label>
            <Input
              type="password"
              value={clientSecret}
              onChange={(e) => setClientSecret(e.target.value)}
              dir="ltr"
              placeholder={data?.connection?.has_client_secret ? "اتركه فارغاً للإبقاء على المفتاح الحالي" : "أدخل Client Secret"}
              className="h-9 text-xs font-mono"
            />
          </div>

          <div>
            <label className="font-bold text-slate-700 block mb-1">المفتاح العام (Publishable Key)</label>
            <Input
              value={publishableKey}
              onChange={(e) => setPublishableKey(e.target.value)}
              dir="ltr"
              placeholder="pk_live_..."
              className="h-9 text-xs font-mono"
            />
          </div>

          <div>
            <label className="font-bold text-slate-700 block mb-1 flex items-center justify-between">
              <span>مفتاح توقيع Webhook Secret</span>
              {data?.connection?.has_webhook_secret && (
                <span className="text-[10px] text-emerald-700 font-bold flex items-center gap-0.5">
                  <ShieldCheck className="w-3 h-3" /> محفوظ ومشفر
                </span>
              )}
            </label>
            <Input
              type="password"
              value={webhookSecret}
              onChange={(e) => setWebhookSecret(e.target.value)}
              dir="ltr"
              placeholder={data?.connection?.has_webhook_secret ? "اتركه فارغاً للإبقاء على المفتاح الحالي" : "أدخل Webhook Secret"}
              className="h-9 text-xs font-mono"
            />
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="font-bold text-slate-700 block mb-1">الحد الأدنى</label>
              <Input
                type="number"
                min={0}
                value={minAmount}
                onChange={(e) => setMinAmount(e.target.value)}
                className="h-9 text-xs font-mono"
              />
            </div>
            <div>
              <label className="font-bold text-slate-700 block mb-1">الحد الأقصى (0 = غير مقيد)</label>
              <Input
                type="number"
                min={0}
                value={maxAmount}
                onChange={(e) => setMaxAmount(e.target.value)}
                className="h-9 text-xs font-mono"
              />
            </div>
          </div>
        </div>

        <div className="flex justify-end">
          <Button
            type="button"
            disabled={saveConfigMutation.isPending}
            onClick={() => saveConfigMutation.mutate()}
            className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs gap-1.5 h-9 px-4"
          >
            <Save className="w-3.5 h-3.5" />
            {saveConfigMutation.isPending ? "جارٍ الحفظ..." : "حفظ إعدادات Esaalat"}
          </Button>
        </div>

        {/* Sub-accounts / Wallets */}
        <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
          <div className="flex items-center gap-2">
            <Wallet className="w-4 h-4 text-emerald-600" />
            <h4 className="text-xs font-black text-slate-900">المحافظ والحسابات المرتبطة ببوابة Esaalat</h4>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-6 gap-2 text-xs">
            <Input
              placeholder="اسم الحساب (مثال: محفظة جوالي)"
              value={newAccName}
              onChange={(e) => setNewAccName(e.target.value)}
              className="h-9 text-xs sm:col-span-2"
            />
            <Input
              placeholder="المزود / الخدمة (مثال: Jawali)"
              value={newAccService}
              onChange={(e) => setNewAccService(e.target.value)}
              className="h-9 text-xs"
            />
            <Input
              placeholder="رقم الحساب / المحفظة"
              value={newAccNumber}
              onChange={(e) => setNewAccNumber(e.target.value)}
              className="h-9 text-xs font-mono"
            />
            <select
              value={newAccCurrency}
              onChange={(e) => setNewAccCurrency(e.target.value)}
              className="h-9 rounded-lg border border-slate-300 px-2 font-bold bg-white"
            >
              <option value="YER">YER</option>
              <option value="SAR">SAR</option>
              <option value="USD">USD</option>
            </select>
            <Button
              type="button"
              size="sm"
              disabled={addAccountMutation.isPending || !newAccName.trim() || !newAccService.trim()}
              onClick={() => addAccountMutation.mutate()}
              className="h-9 text-xs font-bold gap-1"
            >
              <Plus className="w-3.5 h-3.5" /> إضافة حساب
            </Button>
          </div>

          {accounts.length > 0 && (
            <div className="divide-y divide-slate-100 border border-slate-100 rounded-lg">
              {accounts.map((acc) => (
                <div key={acc.id} className="flex items-center justify-between px-3 py-2 text-xs">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-slate-900">{acc.account_name}</span>
                    <Badge variant="outline" className="text-[10px]">{acc.service_name}</Badge>
                    <span className="font-mono text-slate-500">{acc.currency}</span>
                    {acc.account_number && <span className="font-mono text-slate-500">({acc.account_number})</span>}
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => deleteAccountMutation.mutate(acc.id)}
                    className="h-7 w-7 p-0 text-rose-600 hover:bg-rose-50"
                    aria-label="حذف حساب الدفع"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </Button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Recent Transactions */}
        <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-slate-700" />
              <h4 className="text-xs font-black text-slate-900">سجل عمليات الدفع والتحقق الأخيرة</h4>
            </div>
            <Button type="button" size="sm" variant="ghost" onClick={() => refetchTx()} className="h-7 text-xs gap-1">
              <RefreshCw className="w-3 h-3" /> تحديث
            </Button>
          </div>

          {transactions.length === 0 ? (
            <p className="text-xs text-slate-500 py-3 text-center">لا توجد عمليات دفع مسجلة عبر Esaalat بعد</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-right">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 px-2 font-bold">رقم المعاملة</th>
                    <th className="py-2 px-2 font-bold">الحجز / العميل</th>
                    <th className="py-2 px-2 font-bold">المبلغ</th>
                    <th className="py-2 px-2 font-bold">الحالة</th>
                    <th className="py-2 px-2 font-bold">المصدر</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {transactions.slice(0, 10).map((t) => (
                    <tr key={t.id}>
                      <td className="py-2 px-2 font-mono">{t.external_order_id}</td>
                      <td className="py-2 px-2">
                        {t.booking_ref ? `${t.booking_ref} — ${t.customer_name || ""}` : `#${t.order_id}`}
                      </td>
                      <td className="py-2 px-2 font-mono font-bold">
                        {t.amount} {t.currency}
                      </td>
                      <td className="py-2 px-2">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            t.payment_status === "paid"
                              ? "bg-emerald-100 text-emerald-800"
                              : t.payment_status === "pending"
                              ? "bg-amber-100 text-amber-800"
                              : "bg-rose-100 text-rose-800"
                          }`}
                        >
                          {t.payment_status === "paid" ? (
                            <CheckCircle2 className="w-3 h-3" />
                          ) : (
                            <XCircle className="w-3 h-3" />
                          )}
                          {t.payment_status}
                        </span>
                      </td>
                      <td className="py-2 px-2 text-slate-500">{t.verification_source || "-"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
export default EsaalatSettingsPanel;
